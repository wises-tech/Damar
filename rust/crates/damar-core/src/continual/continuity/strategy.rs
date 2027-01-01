// Persist only scope and trial statistics. Neither labels nor coefficients
// are available to the next trial from this record.
#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Strategy {
    scope: String,
    last_turn: String,
    observed: usize,
    failed: u16,
    refuted: u16,
    searches: u16,
    depth: usize,
    resampled: bool,
    reused_policy: bool,
}
impl Strategy {
    fn report(&self) -> Value {
        json!({"failed":self.failed,"refuted":self.refuted,"searches":self.searches,"depth":self.depth,"resampled":self.resampled,"policy_transfer":self.reused_policy})
    }
    fn scope_for(&mut self, key: &str, table: &Table) {
        let scope = fingerprint(key, &json!([table.names, table.target]));
        if scope != self.scope {
            *self = Self {
                scope,
                ..Self::default()
            };
        }
    }
    fn retry(
        &mut self,
        key: &str,
        rows: &[Value],
        turn: &str,
        probe: &mut Option<usize>,
        hints: &BTreeSet<Basis>,
        prefer_diversity: bool,
    ) -> Option<(Table, Vec<i128>)> {
        let mut table = target_table(rows)?;
        self.scope_for(key, &table);
        // A repeated read, reordering, or a simulated label cannot buy
        // extra search. Never pay for the larger tree on a first exposure.
        let count = table.examples.len();
        if count <= self.observed || self.last_turn == turn {
            return None;
        }
        let previous = self.observed;
        self.observed = count;
        self.last_turn = turn.into();
        self.failed = self.failed.saturating_add(1);
        if probe.is_some() || count < 27 {
            return None;
        }
        let diversify = Screen::new(&table.examples, table.names.len()).is_none();
        let cold = previous == 0 && self.refuted == 0;
        if cold && !(prefer_diversity && diversify) {
            return None;
        }
        self.searches = self.searches.saturating_add(1);
        if diversify {
            table.diversify()?;
            if let Some((candidate, w)) = table.clone().select(hints, probe) {
                let model = candidate.verify(w)?;
                self.resampled = true;
                self.reused_policy = cold;
                return Some(model);
            }
            if cold || probe.is_some() {
                return None;
            }
        }
        let screen = Screen::new(&table.examples, table.names.len())?;
        for depth in 4..=5 {
            let mut chosen: Option<(Basis, Vec<i128>)> = None;
            let mut conflict = false;
            synthesis::explore(table.names.len(), depth, |term| {
                if !screen.possible(term) {
                    return true;
                }
                table.basis = vec![term.clone()];
                let Some(w) = table.fit_prefix() else {
                    return true;
                };
                if let Some((basis, old)) = &chosen {
                    if matches!((synthesis::normal(basis,old),synthesis::normal(&table.basis,&w)),(Some(a),Some(b)) if a==b)
                    {
                        return true;
                    }
                    conflict = true;
                    *probe = table.distinguish(basis, old, &w);
                    return false;
                }
                chosen = Some((table.basis.clone(), w));
                true
            });
            if conflict {
                return None;
            }
            if let Some((basis, w)) = chosen {
                table.basis = basis;
                let model = table.verify(w)?;
                self.depth = depth;
                self.resampled = diversify;
                return Some(model);
            }
        }
        None
    }
}

// A different file can teach a sampling policy even when it supplies
// no reusable formula. Count only approved, independent experiments.
// A later refutation withdraws its vote and contributes negative evidence.
pub(super) fn prefer_diversity(state: &Value, key: &str) -> bool {
    let c = &state["core_v8"]["mind"]["continuity"];
    let Some(entries) = c["repairs"].as_object() else {
        return false;
    };
    let mut score = 0i64;
    for (id, r) in entries {
        if id == key
            || r["strategy"]["resampled"] != true
            || r["strategy"]["policy_transfer"] == true
            || r["borrowed"] == true
        {
            continue;
        }
        if c["blocked"]
            .as_array()
            .is_some_and(|a| a.iter().any(|x| x == id))
        {
            continue;
        }
        if r["ready"] == true {
            score += 1;
        }
        if r["strategy"]["refuted"].as_u64().unwrap_or(0) > 0 {
            score -= 1;
        }
    }
    score > 0
}

impl Table {
    // Select independent input rows by elimination. Never inspect labels or
    // move any of the four veto rows into the training set.
    fn diversify(&mut self) -> Option<()> {
        let end = self.examples.len() - 4;
        let mut a = self.examples[..end]
            .iter()
            .map(|r| r.0.clone())
            .collect::<Vec<_>>();
        let n = self.names.len() + 1;
        for k in 0..n {
            let pivot = (k..end).find(|&i| a[i][k] != 0)?;
            a.swap(k, pivot);
            self.examples.swap(k, pivot);
            for i in k + 1..end {
                let factor = a[i][k];
                if factor == 0 {
                    continue;
                }
                for j in k + 1..n {
                    a[i][j] = a[i][j]
                        .checked_mul(a[k][k])?
                        .checked_sub(factor.checked_mul(a[k][j])?)?;
                }
            }
        }
        Some(())
    }

    fn replay(mut self, basis: &Basis) -> Option<(Self, Vec<i128>)> {
        if self.examples.len() < 27 || !matches!(basis.as_slice(), [Term::Program(_)]) {
            return None;
        }
        self.basis = basis.clone();
        let w = self.fit_prefix()?;
        self.verify(w)
    }
    fn distinguish(&self, other: &Basis, weights: &[i128], w: &[i128]) -> Option<usize> {
        let forecast = |b: &Basis, c: &[i128], x: &[i128]| {
            eval(c, x)?.checked_add(c.last()?.checked_mul(b[0].value(x)?)?)
        };
        self.missing.iter().find_map(|(i, x)| {
            let a = forecast(other, weights, x)?;
            let b = forecast(&self.basis, w, x)?;
            (a != b).then_some(*i)
        })
    }
}

// A signed linear combination of the first n+2 rows cancels intercept
// and all n raw inputs. For y = Xw + k*f, the residual must be k times
// the residual of f. This cheap necessary test never certifies a model.
struct Screen {
    samples: Vec<(Vec<i128>, i128)>,
    factors: Vec<i128>,
    residual: i128,
}
impl Screen {
    fn new(examples: &[(Vec<i128>, i128)], n: usize) -> Option<Self> {
        fn det(rows: &[&[i128]], col: usize) -> Option<i128> {
            if rows.is_empty() {
                return Some(1);
            }
            let mut sum = 0i128;
            for (i, r) in rows.iter().enumerate() {
                let mut rest = rows.to_vec();
                rest.remove(i);
                let v = r[col].checked_mul(det(&rest, col + 1)?)?;
                sum = if i % 2 == 0 {
                    sum.checked_add(v)?
                } else {
                    sum.checked_sub(v)?
                };
            }
            Some(sum)
        }
        let samples = examples.get(..n + 2)?;
        let rows = samples.iter().map(|r| r.0.as_slice()).collect::<Vec<_>>();
        let mut factors = vec![];
        let mut residual = 0i128;
        for (i, (_, y)) in samples.iter().enumerate() {
            let mut rest = rows.clone();
            rest.remove(i);
            let v = det(&rest, 0)?;
            let c = if i % 2 == 0 { v } else { v.checked_neg()? };
            residual = residual.checked_add(c.checked_mul(*y)?)?;
            factors.push(c);
        }
        if factors.iter().all(|v| *v == 0) {
            return None;
        }
        Some(Self {
            samples: samples.to_vec(),
            factors,
            residual,
        })
    }
    fn possible(&self, term: &Term) -> bool {
        let r = self
            .samples
            .iter()
            .zip(&self.factors)
            .try_fold(0i128, |a, ((x, _), c)| {
                a.checked_add(c.checked_mul(term.value(x)?)?)
            });
        match r {
            None => true,
            Some(0) => self.residual == 0,
            Some(v) => {
                self.residual.checked_rem(v) == Some(0)
                    && self
                        .residual
                        .checked_div(v)
                        .is_some_and(|w| w != 0 && w.unsigned_abs() <= 1_000_000)
            }
        }
    }
}

// Test for an equally supported explanation at a different depth.
// The challenger can veto a prediction but cannot replace it.
fn disagreements(table: &Table, w: &[i128]) -> BTreeSet<usize> {
    let mut disputed = BTreeSet::new();
    if table.examples.len() < 27 || table.missing.is_empty() {
        return disputed;
    }
    let mut raw = table.clone();
    let n = raw.names.len();
    for (x, _) in &mut raw.examples {
        x.truncate(n + 1);
    }
    for (_, x) in &mut raw.missing {
        x.truncate(n + 1);
    }
    let Some(screen) = Screen::new(&raw.examples, n) else {
        return disputed;
    };
    for depth in 4..=5 {
        synthesis::explore(n, depth, |term| {
            if !screen.possible(term) {
                return true;
            }
            raw.basis = vec![term.clone()];
            let Some(weights) = raw.fit_prefix() else {
                return true;
            };
            if !raw.examples.iter().rev().take(4).all(|(x, y)| {
                eval(&weights, x)
                    .and_then(|v| v.checked_add(weights.last()?.checked_mul(term.value(x)?)?))
                    == Some(*y)
            }) {
                return true;
            }
            for ((row, x), (_, original)) in raw.missing.iter().zip(&table.missing) {
                let alternative = eval(&weights, x)
                    .and_then(|v| v.checked_add(weights.last()?.checked_mul(term.value(x)?)?));
                if alternative.is_some() && alternative != eval(w, original) {
                    disputed.insert(*row);
                    if disputed.len() == table.missing.len() {
                        return false;
                    }
                }
            }
            true
        });
        if disputed.len() == table.missing.len() {
            break;
        }
    }
    disputed
}

// Only split at an observed, approved boundary. Never choose a cut by
// scanning for one that fits. Retain a fingerprint, not a copy of the file.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct Boundary {
    count: usize,
    stamp: String,
}
impl Boundary {
    fn capture(key: &str, rows: &[Value], count: usize) -> Option<Self> {
        let prefix = rows.get(..count)?;
        if count < 10
            || prefix.iter().any(|row| {
                row.as_object()
                    .is_none_or(|o| o.values().any(Value::is_null))
            })
        {
            return None;
        }
        Some(Self {
            count,
            stamp: fingerprint(key, &json!(prefix)),
        })
    }
    fn restrict(&self, key: &str, rows: &[Value], table: &mut Table) -> Option<()> {
        if self.count.checked_add(10)? > table.examples.len()
            || Self::capture(key, rows, self.count)?.stamp != self.stamp
        {
            return None;
        }
        table.examples.drain(..self.count);
        Some(())
    }
}
impl Trial {
    fn replacement(&self, key: &str, rows: &[Value]) -> Option<(Boundary, Table, Vec<i128>)> {
        if (!self.ready() && !self.waiting_for_tail) || self.segment.is_some() {
            return None;
        }
        let anchor = self.anchor.as_ref()?;
        let mut tail = target_table(rows)?;
        anchor.restrict(key, rows, &mut tail)?;
        let mut old = Table::parse(&rows[..anchor.count], &tail.target)?;
        if self.strategy.resampled {
            old.diversify()?;
        }
        old.basis = self.basis.clone();
        let w = old.fit_prefix()?;
        if old.model(key, &w) != self.model {
            return None;
        }
        // Every new training row must contradict the incumbent. Four final
        // examples remain veto-only, and new commitments start from zero.
        for (x, y) in &tail.examples[..tail.examples.len() - 4] {
            let mut extended = x.clone();
            for term in &self.basis {
                extended.push(term.value(x)?);
            }
            if eval(&w, &extended)? == *y {
                return None;
            }
        }
        let (table, w) = tail.fit(&BTreeSet::new())?;
        Some((anchor.clone(), table, w))
    }
}

impl Trial {
    // A streaming file may reveal only one new label per turn. Preserve
    // the boundary, but no confirmations, suggestions or donor authority.
    fn defer_tail(&mut self, key: &str, rows: &[Value]) -> bool {
        if !(self.ready() || self.waiting_for_tail) {
            return false;
        }
        let Some(anchor) = &self.anchor else {
            return false;
        };
        if Boundary::capture(key, rows, anchor.count).is_none_or(|a| a.stamp != anchor.stamp) {
            return false;
        }
        let Some(target) = rows[0].as_object().and_then(|obj| {
            obj.keys()
                .find(|k| fingerprint(key, &json!(k)) == self.target_hash)
        }) else {
            return false;
        };
        let Some(table) = Table::parse(rows, target) else {
            return false;
        };
        let count = table.examples.len() - anchor.count;
        if count == 0 || (count >= 10 && !table.missing.is_empty()) {
            return false;
        }
        self.waiting_for_tail = true;
        self.checked.clear();
        self.pending.clear();
        self.turns.clear();
        self.seen.clear();
        true
    }
    pub(super) fn after_miss(mut self, key: &str, observation: &Value, turn: &str) -> Self {
        let mut next = Self::default();
        let Some(data) = rows(observation) else {
            return next;
        };
        if self.defer_tail(key, &data) {
            return self;
        }
        if let Some((boundary, table, w)) = self.replacement(key, &data) {
            next.issue(key, table, w, turn);
            next.strategy.refuted = 1;
            next.segment = Some(boundary);
        }
        next
    }
}

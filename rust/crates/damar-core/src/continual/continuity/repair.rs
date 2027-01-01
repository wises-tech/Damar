//! Shadow evaluation after file-level contradictions. No learned values are
//! persisted. Reconstruct the candidate on each read and compare its identity.
use super::*;
use synthesis::{Basis, Term};
include!("strategy.rs");

#[derive(Default, serde::Serialize, serde::Deserialize)]
pub(super) struct Trial {
    model: String,
    #[serde(default)]
    strategy: Strategy,
    #[serde(default)]
    anchor: Option<Boundary>,
    #[serde(default)]
    waiting_for_tail: bool,
    #[serde(default)]
    segment: Option<Boundary>,
    #[serde(default)]
    probe: Option<usize>,
    #[serde(default)]
    target_hash: String,
    #[serde(default)]
    basis: Basis,
    #[serde(default)]
    borrowed: bool,
    #[serde(default)]
    seen: BTreeSet<String>,
    pending: BTreeMap<String, String>,
    checked: BTreeSet<String>,
    turns: BTreeSet<String>,
    issued_in: String,
}

#[derive(Default, serde::Serialize, serde::Deserialize)]
pub(super) struct Batch {
    pub tickets: Vec<Ticket>,
    pub trial: Trial,
}

impl Batch {
    pub fn load(raw: &str) -> Fallible<Self> {
        if raw.trim_start().starts_with('[') {
            Ok(Self {
                tickets: serde_json::from_str(raw)?,
                ..Self::default()
            })
        } else {
            Ok(serde_json::from_str(raw)?)
        }
    }
}

#[derive(Clone)]
struct Table {
    basis: Basis,
    borrowed: bool,
    names: Vec<String>,
    target: String,
    examples: Vec<(Vec<i128>, i128)>,
    missing: Vec<(usize, Vec<i128>)>,
}
fn rows(r: &Value) -> Option<Vec<Value>> {
    let text = r["content"].as_str().filter(|s| s.len() <= 200_000)?;
    if r["truncated"] != false || r["sha256"] != hash(text.as_bytes()) {
        return None;
    }
    let rows = if text.trim_start().starts_with('[') {
        serde_json::from_str::<Vec<Value>>(text).ok()?
    } else {
        crate::dnoi::csv_rows(text.as_bytes())?
    };
    (rows.len() <= 512).then_some(rows)
}

impl Table {
    fn parse(rows: &[Value], target: &str) -> Option<Self> {
        let mut names = rows
            .first()?
            .as_object()?
            .keys()
            .filter(|s| s.as_str() != target)
            .cloned()
            .collect::<Vec<_>>();
        names.sort();
        if !(2..=3).contains(&names.len()) {
            return None;
        }
        let mut seen = BTreeSet::new();
        let mut examples = vec![];
        let mut missing = vec![];
        for (i, row) in rows.iter().enumerate() {
            if row.as_object()?.len() != names.len() + 1 {
                return None;
            }
            let mut x = vec![1];
            for k in &names {
                x.push(row.get(k)?.as_i64()? as i128);
            }
            if !seen.insert(x.clone()) {
                return None;
            }
            let y = row.get(target)?;
            if y.is_null() {
                missing.push((i, x));
            } else {
                examples.push((x, y.as_i64()? as i128));
            }
        }
        if examples.len() < 10 || missing.len() > 16 {
            return None;
        }
        Some(Self {
            basis: vec![],
            borrowed: false,
            names,
            target: target.into(),
            examples,
            missing,
        })
    }
    // Checked fraction-free elimination. The four final rows can veto
    // a proposal, but cannot fix a rank-deficient training prefix.
    fn fit(self, hints: &BTreeSet<Basis>) -> Option<(Self, Vec<i128>)> {
        let (table, w) = self.select(hints, &mut None)?;
        table.verify(w)
    }
    fn verify(self, w: Vec<i128>) -> Option<(Self, Vec<i128>)> {
        let mut table = self;
        // The prefix alone chooses a program. The unseen suffix can only veto it.
        for (x, _) in &mut table.examples {
            for term in &table.basis {
                x.push(term.value(x)?);
            }
        }
        for (_, x) in &mut table.missing {
            for term in &table.basis {
                x.push(term.value(x)?);
            }
        }
        if table
            .examples
            .iter()
            .rev()
            .take(4)
            .any(|(x, y)| eval(&w, x) != Some(*y))
        {
            return None;
        }
        Some((table, w))
    }
    fn select(
        mut self,
        hints: &BTreeSet<Basis>,
        probe: &mut Option<usize>,
    ) -> Option<(Self, Vec<i128>)> {
        if let Some(w) = self.fit_prefix() {
            return Some((self, w));
        }
        let n = self.names.len();
        let terms = synthesis::grammar(n);
        let inherited = synthesis::bindings(n, hints);
        for size in 1..=2 {
            // Heuristic complexity budget. A broader search consumes one
            // additional training observation per bit of candidate choice.
            // Never count the four veto rows toward the search budget.
            let training = self.examples.len() - 4;
            let supports = |count: usize| {
                count != 0
                    && training >= n + 1 + size + 2 + (count.next_power_of_two().ilog2() as usize)
            };
            let breadth = if size == 1 {
                terms.len()
            } else {
                terms.len() * (terms.len() - 1) / 2
            };
            let full = supports(breadth);
            let mut pool = BTreeSet::new();
            if full {
                for (i, a) in terms.iter().enumerate() {
                    if size == 1 {
                        pool.insert(vec![a.clone()]);
                    } else {
                        for b in &terms[i + 1..] {
                            pool.insert(vec![a.clone(), b.clone()]);
                        }
                    }
                }
            } else {
                let bindings = inherited.iter().filter(|b| {
                    b.len() == size && !b.iter().any(|t| matches!(t, Term::Program(_)))
                });
                if supports(bindings.clone().count()) {
                    pool.extend(bindings.cloned());
                }
                // Preserve V12's single cross-product baseline.
                if size == 1 {
                    for i in 1..=n {
                        for j in i + 1..=n {
                            pool.insert(vec![Term::Product(vec![i, j])]);
                        }
                    }
                }
            }
            let mut choice = None;
            for basis in pool.iter().filter(|b| b.len() == size) {
                self.basis = basis.clone();
                if let Some(w) = self.fit_prefix() {
                    if choice.is_some() {
                        return None;
                    }
                    choice = Some((basis.clone(), w));
                }
            }
            if let Some((basis, w)) = choice {
                self.borrowed = !full
                    && !matches!(basis.as_slice(),[Term::Product(ids)] if ids.len()==2 && ids[0]!=ids[1]);
                self.basis = basis;
                return Some((self, w));
            }
        }
        let screen = Screen::new(&self.examples, n);
        for (borrowed, pool) in synthesis::programs(n, &inherited, self.examples.len() - 4) {
            let mut winner: Option<(Basis, Vec<i128>)> = None;
            for basis in pool {
                if screen
                    .as_ref()
                    .is_some_and(|test| !test.possible(&basis[0]))
                {
                    continue;
                }
                self.basis = basis;
                let Some(w) = self.fit_prefix() else { continue };
                if let Some((other, weights)) = &winner {
                    if let (Some(a), Some(b)) = (
                        synthesis::normal(other, weights),
                        synthesis::normal(&self.basis, &w),
                    ) {
                        if a == b {
                            continue;
                        }
                    }
                    // The labels of reserved rows never decide a tie. Compare
                    // forecasts only on still-unlabelled rows. Record an index,
                    // never a value, and wait for an ordinary new observation.
                    *probe = self.distinguish(other, weights, &w);
                    return None;
                }
                winner = Some((self.basis.clone(), w));
            }
            if let Some((basis, w)) = winner {
                self.basis = basis;
                self.borrowed = borrowed;
                return Some((self, w));
            }
        }
        None
    }
    fn fit_prefix(&self) -> Option<Vec<i128>> {
        let n = self.names.len() + 1 + self.basis.len();
        let mut a: Vec<_> = self.examples[..self.examples.len() - 4]
            .iter()
            .take(16)
            .map(|(x, y)| {
                let mut row = x.clone();
                for term in &self.basis {
                    row.push(term.value(x)?);
                }
                row.push(*y);
                Some(row)
            })
            .collect::<Option<Vec<_>>>()?;
        for k in 0..n {
            let pivot = (k..a.len()).find(|&i| a[i][k] != 0)?;
            a.swap(k, pivot);
            for i in k + 1..a.len() {
                let scale = a[i][k];
                if scale == 0 {
                    continue;
                }
                // Divide out common factors to keep exact integer elimination bounded.
                let (mut u, mut v) = (scale.checked_abs()?, a[k][k].checked_abs()?);
                while v != 0 {
                    (u, v) = (v, u % v);
                }
                let factor = a[k][k] / u;
                let scale = scale / u;
                for j in k..=n {
                    a[i][j] = a[i][j]
                        .checked_mul(factor)?
                        .checked_sub(scale.checked_mul(a[k][j])?)?;
                }
            }
        }
        let mut w = vec![0i128; n];
        for i in (0..n).rev() {
            let mut value = a[i][n];
            for j in i + 1..n {
                value = value.checked_sub(w[j].checked_mul(a[i][j])?)?;
            }
            if value.checked_rem(a[i][i])? != 0 {
                return None;
            }
            w[i] = value.checked_div(a[i][i])?;
            if w[i].unsigned_abs() > 1000000 {
                return None;
            }
        }
        if w[self.names.len() + 1..].contains(&0) {
            return None;
        }
        if self.basis.is_empty() && w[1..].iter().filter(|&&v| v != 0).count() < 2 {
            return None;
        }
        if !self.examples[..self.examples.len() - 4]
            .iter()
            .all(|(x, y)| {
                let Some(base) = eval(&w, x) else {
                    return false;
                };
                self.basis
                    .iter()
                    .zip(&w[x.len()..])
                    .try_fold(base, |sum, (term, c)| {
                        sum.checked_add(c.checked_mul(term.value(x)?)?)
                    })
                    == Some(*y)
            })
        {
            return None;
        }
        Some(w)
    }
    fn model(&self, key: &str, w: &[i128]) -> String {
        if let [Term::Product(ids)] = self.basis.as_slice() {
            if ids.len() == 2 && ids[0] != ids[1] {
                let pair = (ids[0], ids[1]);
                return fingerprint(key, &json!([self.target, self.names, pair, w]));
            }
        }
        if !self.basis.is_empty() {
            return fingerprint(key, &json!(["v13", self.target, self.names, self.basis, w]));
        }
        fingerprint(key, &json!([self.target, self.names, w]))
    }
}

fn eval(w: &[i128], x: &[i128]) -> Option<i128> {
    w.iter()
        .zip(x)
        .try_fold(0i128, |s, (v, z)| s.checked_add(v.checked_mul(*z)?))
}

#[cfg(test)]
fn candidate(rows: &[Value]) -> Option<(Table, Vec<i128>)> {
    target_table(rows)?.fit(&BTreeSet::new())
}
fn target_table(rows: &[Value]) -> Option<Table> {
    let field = rows
        .iter()
        .filter_map(Value::as_object)
        .flat_map(|o| o.iter())
        .find_map(|(k, v)| v.is_null().then_some(k))?;
    Table::parse(rows, field)
}

impl Trial {
    #[cfg(test)]
    pub fn advance(&mut self, key: &str, r: &Value, turn: &str) {
        self.learn(key, r, turn, BTreeSet::new())
    }
    #[cfg(test)]
    pub fn learn(&mut self, key: &str, r: &Value, turn: &str, hints: BTreeSet<Basis>) {
        self.observe(key, r, turn, hints, false);
    }
    pub fn observe(
        &mut self,
        key: &str,
        r: &Value,
        turn: &str,
        mut hints: BTreeSet<Basis>,
        prefer_diversity: bool,
    ) {
        // A pending local hypothesis can reconstruct its own forecast, but
        // cannot bootstrap a deeper search once that hypothesis is falsified.
        let local_only = !self.basis.is_empty() && hints.insert(self.basis.clone());
        let Some(rows) = rows(r) else { return };
        if self.waiting_for_tail {
            if self.defer_tail(key, &rows) {
                return;
            }
            let old = std::mem::take(self);
            *self = old.after_miss(key, r, turn);
            return;
        }
        // Resolve prior commitments before attempting to fit anything new.
        if !self.model.is_empty() {
            let Some(first) = rows
                .first()
                .and_then(Value::as_object)
                .filter(|o| (3..=4).contains(&o.len()))
            else {
                *self = Self::default();
                return;
            };
            let current = first.keys().find_map(|target| {
                if !self.target_hash.is_empty()
                    && self.target_hash != fingerprint(key, &json!(target))
                {
                    return None;
                }
                let mut t = Table::parse(&rows, target)?;
                if let Some(start) = &self.segment {
                    start.restrict(key, &rows, &mut t)?;
                }
                if self.strategy.resampled {
                    t.diversify()?;
                }
                let (t, w) = if self.strategy.depth > 0 {
                    t.replay(&self.basis)?
                } else {
                    t.fit(&hints)?
                };
                (t.model(key, &w) == self.model).then_some((t, w))
            });
            if let Some((t, w)) = current {
                for (x, y) in &t.examples {
                    let context = fingerprint(key, &json!(x));
                    if self.seen.len() < 1024 {
                        self.seen.insert(context.clone());
                    }
                    if let Some(expected) = self.pending.remove(&context) {
                        if self.issued_in == turn {
                            continue;
                        }
                        if expected != fingerprint(key, &json!(y)) {
                            *self = Self::default();
                            return;
                        }
                        if self.checked.len() < 32
                            && self.checked.insert(context)
                            && self.turns.len() < 2
                        {
                            self.turns.insert(turn.to_owned());
                        }
                    }
                }
                if self.ready() && self.segment.is_none() {
                    self.anchor = Boundary::capture(key, &rows, t.examples.len());
                }
                // Reuse a checked model instead of enumerating the same pool twice.
                if !t.missing.is_empty() {
                    self.issue(key, t, w, turn);
                }
                return;
            } else {
                if local_only {
                    hints.remove(&self.basis);
                }
                if self.defer_tail(key, &rows) {
                    return;
                }
                let replacement = self.replacement(key, &rows);
                let mut history = std::mem::take(&mut self.strategy);
                history.refuted = history.refuted.saturating_add(1);
                history.depth = 0;
                history.resampled = false;
                history.reused_policy = false;
                *self = Self {
                    strategy: history,
                    ..Self::default()
                };
                if let Some((segment, table, w)) = replacement {
                    self.issue(key, table, w, turn);
                    self.segment = Some(segment);
                    return;
                }
            }
        }
        self.probe = None;
        let Some(table) = target_table(&rows) else {
            return;
        };
        // Changing a reserved label may veto a candidate. It must never
        // open another search on the same observation.
        let proposal = match table.select(&hints, &mut self.probe) {
            Some((candidate, w)) => candidate.verify(w),
            None => {
                self.strategy
                    .retry(key, &rows, turn, &mut self.probe, &hints, prefer_diversity)
            }
        };
        let Some((t, w)) = proposal else { return };
        self.issue(key, t, w, turn);
    }
    fn issue(&mut self, key: &str, t: Table, w: Vec<i128>, turn: &str) {
        let model = t.model(key, &w);
        self.strategy.scope_for(key, &t);
        if model != self.model {
            *self = Self {
                model,
                strategy: std::mem::take(&mut self.strategy),
                target_hash: fingerprint(key, &json!(t.target)),
                basis: t.basis.clone(),
                borrowed: t.borrowed,
                ..Self::default()
            };
        }
        if self.ready() {
            return;
        }
        for (x, _) in &t.examples {
            if self.seen.len() < 1024 {
                self.seen.insert(fingerprint(key, &json!(x)));
            }
        }
        self.pending.clear();
        self.issued_in = turn.to_owned();
        for (_, x) in t.missing {
            let context = fingerprint(key, &json!(x));
            if self.seen.len() >= 1024
                || self.seen.contains(&context)
                || self.checked.contains(&context)
            {
                continue;
            }
            if let Some(value) = eval(&w, &x).and_then(|v| i64::try_from(v).ok()) {
                self.pending
                    .insert(context, fingerprint(key, &json!(value)));
            }
        }
    }
    fn ready(&self) -> bool {
        self.checked.len() >= 3 && self.turns.len() >= 2
    }
    pub fn status(&self) -> Option<Value> {
        if self.waiting_for_tail {
            return None;
        }
        if let Some(row) = self.probe {
            return Some(json!({"ready":false,"probe_row":row,"pending":0}));
        }
        (!self.model.is_empty()).then(|| {
            json!({"model":self.model,"strategy":self.strategy.report(),"segment":self.segment,"basis":self.basis,"borrowed":self.borrowed,"confirmed":self.checked.len(),
            "unseen_budget_exhausted":self.seen.len()>=1024,"observations":self.turns.len(),"pending":self.pending.len(),"ready":self.ready()})
        })
    }
}

pub(super) fn restore(key: &str, r: &Value, approved: &Value) -> Option<Value> {
    if approved["ready"] != true {
        return None;
    }
    let mut hints = BTreeSet::new();
    if let Ok(basis) = serde_json::from_value::<Basis>(approved["basis"].clone()) {
        if !basis.is_empty() {
            hints.insert(basis);
        }
    }
    let data = rows(r)?;
    let mut table = target_table(&data)?;
    if !approved["segment"].is_null() {
        let start: Boundary = serde_json::from_value(approved["segment"].clone()).ok()?;
        start.restrict(key, &data, &mut table)?;
    }
    if approved["strategy"]["resampled"] == true {
        table.diversify()?;
    }
    let (t, w) = if approved["strategy"]["depth"]
        .as_u64()
        .is_some_and(|d| d > 0)
    {
        table.replay(hints.first()?)?
    } else {
        table.fit(&hints)?
    };
    if approved["model"] != t.model(key, &w) {
        return None;
    }
    let disputed = disagreements(&t, &w);
    let mut guesses = vec![];
    for (i, x) in &t.missing {
        if disputed.contains(i) {
            continue;
        }
        let value = i64::try_from(eval(&w, x)?).ok()?;
        guesses.push(json!({"row":i,"field":t.target,"candidate":value}));
    }
    if !t.basis.is_empty()
        && !matches!(t.basis.as_slice(),[Term::Product(ids)] if ids.len()==2 && ids[0]!=ids[1])
    {
        let features = t
            .basis
            .iter()
            .zip(&w[t.names.len() + 1..])
            .map(|(term, weight)| json!({"expression":term.describe(&t.names),"weight":weight}))
            .collect::<Vec<_>>();
        return Some(
            json!({"scope":"validated_composition","inputs":t.names,"intercept":w[0],
            "weights":w[1..=t.names.len()].to_vec(),"features":features,"transferred":approved["borrowed"]==true,
            "suggestions":guesses,"abstained":disputed.len(),"disputed_rows":disputed,"modified":false}),
        );
    }
    if let [Term::Product(ids)] = t.basis.as_slice() {
        let (i, j) = (ids[0], ids[1]);
        return Some(
            json!({"scope":"validated_local_interaction","inputs":t.names,"intercept":w[0],
            "weights":w[1..=t.names.len()].to_vec(),
            "product":{"left":t.names[i-1],"right":t.names[j-1],"weight":w.last()},
            "suggestions":guesses,"abstained":disputed.len(),"disputed_rows":disputed,"modified":false}),
        );
    }
    Some(
        json!({"scope":"validated_local_affine","inputs":t.names,"intercept":w[0],
        "weights":w[1..].to_vec(),"suggestions":guesses,"abstained":disputed.len(),"disputed_rows":disputed,"modified":false}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unseen_coefficients_and_unseen_rows() {
        let mut solved = 0;
        for seed in 1..=50i64 {
            let (a, b, c, d) = (seed * 3 + 1, 7 - seed, 2 * seed - 7, seed * seed - 90);
            let mut truth = vec![];
            let rows: Vec<_> = (0..26i64)
                .map(|i| {
                    let (x, z, v) = (i - 11, i * i % 17, i * i * i % 31);
                    let y = a * x + b * z + c * v + d;
                    truth.push(y);
                    json!({"v":v,"x":x,"z":z,"y":(i<16).then_some(y)})
                })
                .collect();
            let (t, w) = candidate(&rows).unwrap();
            for (i, x) in t.missing {
                assert_eq!(eval(&w, &x), Some(truth[i] as i128));
                solved += 1;
            }
        }
        println!("Affine exact: {solved}/500");
        assert_eq!(solved, 500);
    }
    #[test]
    fn refuse_rank_deficiency_noise_and_nonintegral_solutions() {
        for kind in 0..4 {
            let rows: Vec<_> = (0..15i64)
                .map(|i| {
                    let z = if kind == 0 { i * 2 } else { i * i };
                    let y = match kind {
                        1 => z + i + if i == 13 { 1 } else { 0 },
                        2 => (z + i) / 2,
                        3 => i * 1_000_001 + z,
                        _ => z + i,
                    };
                    json!({"x":i,"z":z,"y":(i<14).then_some(y)})
                })
                .collect();
            assert!(candidate(&rows).is_none());
        }
    }
}

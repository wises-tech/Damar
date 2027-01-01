//! Shadow evaluation after file-level contradictions. No learned values are
//! persisted. Reconstruct the candidate on each read and compare its identity.
use super::*;

#[derive(Default, serde::Serialize, serde::Deserialize)]
pub(super) struct Trial {
    model: String,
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
    product: Option<(usize, usize)>,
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
            product: None,
            names,
            target: target.into(),
            examples,
            missing,
        })
    }
    // Checked fraction-free elimination. The four final rows can veto
    // a proposal, but cannot fix a rank-deficient training prefix.
    fn fit(mut self) -> Option<(Self, Vec<i128>)> {
        // Fit a single extra interaction only if no affine rule fits the prefix.
        // Never try another candidate in response to a holdout failure.
        let mut best = self.fit_prefix();
        if best.is_none() {
            let mut choice = None;
            for i in 1..=self.names.len() {
                for j in i + 1..=self.names.len() {
                    let mut t = self.clone();
                    t.product = Some((i, j));
                    for (x, _) in &mut t.examples {
                        x.push(x[i].checked_mul(x[j])?);
                    }
                    for (_, x) in &mut t.missing {
                        x.push(x[i].checked_mul(x[j])?);
                    }
                    if let Some(w) = t.fit_prefix() {
                        if choice.is_some() {
                            return None;
                        }
                        choice = Some((t, w));
                    }
                }
            }
            let (t, w) = choice?;
            self = t;
            best = Some(w);
        }
        let w = best?;
        if self
            .examples
            .iter()
            .rev()
            .take(4)
            .any(|(x, y)| eval(&w, x) != Some(*y))
        {
            return None;
        }
        Some((self, w))
    }
    fn fit_prefix(&self) -> Option<Vec<i128>> {
        let n = self.names.len() + 1 + usize::from(self.product.is_some());
        let mut a: Vec<_> = self.examples[..self.examples.len() - 4]
            .iter()
            .map(|(x, y)| {
                let mut row = x.clone();
                row.push(*y);
                row
            })
            .collect();
        for k in 0..n {
            let pivot = (k..a.len()).find(|&i| a[i][k] != 0)?;
            a.swap(k, pivot);
            for i in k + 1..a.len() {
                let scale = a[i][k];
                if scale == 0 {
                    continue;
                }
                for j in k..=n {
                    a[i][j] = a[i][j]
                        .checked_mul(a[k][k])?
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
        if self.product.is_some() && w[n - 1] == 0 {
            return None;
        }
        if self.product.is_none() && w[1..].iter().filter(|&&v| v != 0).count() < 2 {
            return None;
        }
        if !self.examples[..self.examples.len() - 4]
            .iter()
            .all(|(x, y)| eval(&w, x) == Some(*y))
        {
            return None;
        }
        Some(w)
    }
    fn model(&self, key: &str, w: &[i128]) -> String {
        if let Some(pair) = self.product {
            return fingerprint(key, &json!([self.target, self.names, pair, w]));
        }
        fingerprint(key, &json!([self.target, self.names, w]))
    }
}

fn eval(w: &[i128], x: &[i128]) -> Option<i128> {
    w.iter()
        .zip(x)
        .try_fold(0i128, |s, (v, z)| s.checked_add(v.checked_mul(*z)?))
}

fn candidate(rows: &[Value]) -> Option<(Table, Vec<i128>)> {
    let field = rows
        .iter()
        .filter_map(Value::as_object)
        .flat_map(|o| o.iter())
        .find_map(|(k, v)| v.is_null().then_some(k))?;
    let table = Table::parse(rows, field)?;
    table.fit()
}

impl Trial {
    pub fn advance(&mut self, key: &str, r: &Value, turn: &str) {
        let Some(rows) = rows(r) else { return };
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
                let t = Table::parse(&rows, target)?;
                let (t, w) = t.fit()?;
                (t.model(key, &w) == self.model).then_some(t)
            });
            if let Some(t) = current {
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
            } else {
                *self = Self::default();
            }
        }
        let Some((t, w)) = candidate(&rows) else {
            return;
        };
        let model = t.model(key, &w);
        if model != self.model {
            *self = Self {
                model,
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
        (!self.model.is_empty()).then(|| {
            json!({"model":self.model,"confirmed":self.checked.len(),
            "unseen_budget_exhausted":self.seen.len()>=1024,"observations":self.turns.len(),"pending":self.pending.len(),"ready":self.ready()})
        })
    }
}

pub(super) fn restore(key: &str, r: &Value, approved: &Value) -> Option<Value> {
    if approved["ready"] != true {
        return None;
    }
    let (t, w) = candidate(&rows(r)?)?;
    if approved["model"] != t.model(key, &w) {
        return None;
    }
    let mut guesses = vec![];
    for (i, x) in &t.missing {
        let value = i64::try_from(eval(&w, x)?).ok()?;
        guesses.push(json!({"row":i,"field":t.target,"candidate":value}));
    }
    if let Some((i, j)) = t.product {
        return Some(
            json!({"scope":"validated_local_interaction","inputs":t.names,"intercept":w[0],
            "weights":w[1..=t.names.len()].to_vec(),
            "product":{"left":t.names[i-1],"right":t.names[j-1],"weight":w.last()},
            "suggestions":guesses,"abstained":0,"modified":false}),
        );
    }
    Some(
        json!({"scope":"validated_local_affine","inputs":t.names,"intercept":w[0],
        "weights":w[1..].to_vec(),"suggestions":guesses,"abstained":0,"modified":false}),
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

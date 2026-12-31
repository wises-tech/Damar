//! Synthesize two-part identifiers. Programs cannot contain literal examples.
use super::*;

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
enum Case {
    Keep,
    Lower,
    Upper,
}
impl Case {
    fn apply(self, s: &str) -> String {
        match self {
            Self::Keep => s.into(),
            Self::Lower => s.to_lowercase(),
            Self::Upper => s.to_uppercase(),
        }
    }
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Pattern(Case, u8, Case);
type Record = [Option<String>; 3];
const SEPARATORS: [&str; 6] = ["-", "_", ".", "/", " ", ""];
impl Pattern {
    fn run(self, r: &Record, a: usize, b: usize) -> Option<String> {
        let left = self.0.apply(r[a].as_deref()?);
        let right = self.2.apply(r[b].as_deref()?);
        Some(format!("{left}{}{right}", SEPARATORS.get(self.1 as usize)?))
    }
}
fn bindings(y: usize) -> [(usize, usize); 2] {
    let (a, b) = ((y + 1) % 3, (y + 2) % 3);
    [(a, b), (b, a)]
}

pub(super) fn process(
    bytes: &[u8],
    donors: &BTreeSet<Pattern>,
) -> Option<(BTreeSet<Pattern>, Option<Value>)> {
    if bytes.len() > 200_000 {
        return None;
    }
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let rows = v.as_array()?;
    if !(4..=512).contains(&rows.len()) {
        return None;
    }
    let keys: Vec<_> = rows[0].as_object()?.keys().collect();
    if keys.len() != 3 || keys.iter().any(|k| k.len() > 128) {
        return None;
    }
    let mut examples = vec![];
    let mut seen = BTreeSet::new();
    let mut missing = vec![];
    for (i, row) in rows.iter().enumerate() {
        let obj = row.as_object()?;
        if obj.len() != 3 {
            return None;
        }
        let mut r: Record = Default::default();
        let mut hole = None;
        for (j, k) in keys.iter().enumerate() {
            let x = obj.get(*k)?;
            if x.is_null() {
                if hole.replace(j).is_some() {
                    return None;
                }
            } else {
                let s = x.as_str()?;
                if s.is_empty()
                    || s.len() > 100
                    || !s
                        .chars()
                        .all(|c| c.is_alphanumeric() || "-_./ ".contains(c))
                {
                    return None;
                }
                r[j] = Some(s.to_owned());
            }
        }
        if let Some(y) = hole {
            if missing.len() >= 16 {
                return None;
            }
            missing.push((i, y, r));
        } else if seen.insert(r.clone()) {
            examples.push(r);
        }
    }
    if examples.len() < 4
        || (0..3).any(|k| {
            examples
                .iter()
                .map(|r| &r[k])
                .collect::<BTreeSet<_>>()
                .len()
                < 3
        })
    {
        return None;
    }
    let matches = |p: Pattern, y, a, b| examples.iter().all(|r| p.run(r, a, b) == r[y]);
    let mut learned = BTreeSet::new();
    if missing.is_empty() {
        if examples.len() < 12 {
            return None;
        }
        let cases = [Case::Keep, Case::Upper, Case::Lower];
        for y in 0..3 {
            for (a, b) in bindings(y) {
                for x in cases {
                    for z in cases {
                        for sep in 0..SEPARATORS.len() {
                            let p = Pattern(x, sep as u8, z);
                            if matches(p, y, a, b) {
                                learned.insert(p);
                            }
                        }
                    }
                }
            }
        }
        return Some((learned, None));
    }
    let mut suggestions = vec![];
    for (i, y, r) in &missing {
        let mut answers = BTreeSet::new();
        for (a, b) in bindings(*y) {
            for &p in donors {
                if matches(p, *y, a, b) {
                    answers.insert(p.run(r, a, b)?);
                }
            }
        }
        if answers.len() == 1 {
            suggestions.push(json!({"row":i,"field":keys[*y],"candidate":answers.first()}));
        }
    }
    Some((
        learned,
        Some(
            json!({"scope":"advisory_identifier","complete_rows":examples.len(),
        "abstained":missing.len()-suggestions.len(),"suggestions":suggestions,"modified":false}),
        ),
    ))
}

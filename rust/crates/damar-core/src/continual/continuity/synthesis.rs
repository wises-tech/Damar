//! Bounded symbolic regression. Only feature topology survives a restart.
//! No learned code is evaluated and no coefficient crosses an artifact boundary.
use super::*;

#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd, serde::Serialize, serde::Deserialize)]
pub(super) enum Term {
    Product(Vec<usize>),
    Distance(usize, usize),
    Program(Program),
}

impl Term {
    pub(super) fn value(&self, x: &[i128]) -> Option<i128> {
        match self {
            Self::Program(p) => p.eval(x),
            Self::Product(ids) => ids
                .iter()
                .try_fold(1i128, |a, &i| a.checked_mul(*x.get(i)?)),
            Self::Distance(a, b) => x.get(*a)?.checked_sub(*x.get(*b)?)?.checked_abs(),
        }
    }
    fn rename(&self, permutation: &[usize]) -> Option<Self> {
        let map = |i: usize| permutation.get(i.checked_sub(1)?).copied();
        Some(match self {
            Self::Product(ids) if (2..=3).contains(&ids.len()) => {
                let mut ids = ids.iter().copied().map(map).collect::<Option<Vec<_>>>()?;
                ids.sort_unstable();
                Self::Product(ids)
            }
            Self::Distance(a, b) if a != b => {
                let (a, b) = (map(*a)?, map(*b)?);
                Self::Distance(a.min(b), a.max(b))
            }
            Self::Program(p) => Self::Program(p.rename(permutation)?),
            _ => return None,
        })
    }
    pub(super) fn describe(&self, names: &[String]) -> Value {
        match self {
            Self::Program(p) => p.describe(names),
            Self::Product(ids) => {
                json!({"multiply":ids.iter().map(|i| &names[i-1]).collect::<Vec<_>>()})
            }
            Self::Distance(a, b) => json!({"absolute_difference":[names[a-1],names[b-1]]}),
        }
    }
}

pub(super) type Basis = Vec<Term>;

pub(super) fn library(state: &Value, key: &str) -> BTreeSet<Basis> {
    let mut learned = BTreeSet::new();
    let continuity = &state["core_v8"]["mind"]["continuity"];
    if let Some(entries) = continuity["repairs"].as_object() {
        for (id, trial) in entries {
            if id == key
                || trial["ready"] != true
                || trial["borrowed"] == true
                || continuity["blocked"]
                    .as_array()
                    .is_some_and(|ids| ids.iter().any(|v| v == id))
            {
                continue;
            }
            if let Ok(terms) = serde_json::from_value::<Basis>(trial["basis"].clone()) {
                if (1..=2).contains(&terms.len()) {
                    learned.insert(terms);
                }
            }
            if learned.len() >= 16 {
                break;
            }
        }
    }
    learned
}

// Enumerate variable bindings without looking at labels or relying on names.
pub(super) fn bindings(n: usize, library: &BTreeSet<Basis>) -> BTreeSet<Basis> {
    let mut out = BTreeSet::new();
    for p in [
        [1, 2, 3],
        [2, 1, 3],
        [1, 3, 2],
        [2, 3, 1],
        [3, 1, 2],
        [3, 2, 1],
    ] {
        if p[..n].iter().any(|&i| i > n) {
            continue;
        }
        for shape in library {
            if let Some(mut basis) = shape
                .iter()
                .map(|t| t.rename(&p[..n]))
                .collect::<Option<Basis>>()
            {
                basis.sort();
                out.insert(basis);
            }
        }
    }
    out
}

pub(super) fn grammar(n: usize) -> Basis {
    let mut terms = vec![];
    for i in 1..=n {
        for j in i..=n {
            terms.push(Term::Product(vec![i, j]));
            if i != j {
                terms.push(Term::Distance(i, j))
            }
            for k in j..=n {
                terms.push(Term::Product(vec![i, j, k]));
            }
        }
    }
    terms.sort();
    terms
}

// Straight-line programs over column roles only. There is no dispatch to
// native code, embedded label, literal, path or access to other rows.
#[derive(
    Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, serde::Serialize, serde::Deserialize,
)]
enum Op {
    Sum,
    Gap,
    Multiply,
}

#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd, serde::Serialize, serde::Deserialize)]
pub(super) struct Program {
    start: usize,
    steps: Vec<(Op, usize)>,
}
impl Program {
    fn eval(&self, row: &[i128]) -> Option<i128> {
        if !(2..=5).contains(&self.steps.len()) {
            return None;
        }
        let arg = |i: usize| row.get(i).copied().filter(|_| i != 0);
        self.steps
            .iter()
            .try_fold(arg(self.start)?, |acc, &(op, i)| {
                let b = arg(i)?;
                match op {
                    Op::Sum => acc.checked_add(b),
                    Op::Gap => acc.checked_sub(b)?.checked_abs(),
                    Op::Multiply => acc.checked_mul(b),
                }
            })
    }
    fn rename(&self, roles: &[usize]) -> Option<Self> {
        if !(2..=5).contains(&self.steps.len()) {
            return None;
        }
        let role = |i: usize| roles.get(i.checked_sub(1)?).copied();
        let mut out = Self {
            start: role(self.start)?,
            steps: vec![],
        };
        for &(op, i) in &self.steps {
            out.steps.push((op, role(i)?));
        }
        // All first operations are commutative.
        if out.start > out.steps[0].1 {
            std::mem::swap(&mut out.start, &mut out.steps[0].1);
        }
        Some(out)
    }
    fn describe(&self, names: &[String]) -> Value {
        json!({"start":names[self.start-1],"steps":self.steps.iter().map(|(op,i)|json!({"op":op,"column":names[i-1]})).collect::<Vec<_>>()})
    }
    fn extend(&self, n: usize) -> Vec<Self> {
        let mut next = vec![];
        if self.steps.len() >= 5 {
            return next;
        }
        for i in 1..=n {
            for op in [Op::Sum, Op::Gap, Op::Multiply] {
                if self.steps.is_empty() && (i < self.start || (i == self.start && op == Op::Gap)) {
                    continue;
                }
                let mut p = self.clone();
                p.steps.push((op, i));
                next.push(p)
            }
        }
        next
    }
}

// Only a validated prior can open a search beyond three operations.
// Keep reconstruction possible even when the original donor expires.
pub(super) fn programs(
    n: usize,
    inherited: &BTreeSet<Basis>,
    training: usize,
) -> Vec<(bool, BTreeSet<Basis>)> {
    // With no donor, even the smallest two-step pool needs five
    // additional bits of evidence. Skip allocation on small tables.
    if training < n + 4 || (inherited.is_empty() && training < n + 9) {
        return vec![];
    }
    let mut levels = vec![];
    let prior = inherited
        .iter()
        .filter_map(|b| match b.as_slice() {
            [Term::Program(p)] => Some(p.clone()),
            _ => None,
        })
        .collect::<Vec<_>>();
    let mut frontier = (1..=n)
        .map(|start| Program {
            start,
            steps: vec![],
        })
        .collect::<Vec<_>>();
    for depth in 2..=5 {
        if depth <= 3 && training >= n + 9 {
            if depth == 2 {
                frontier = frontier.iter().flat_map(|p| p.extend(n)).collect();
            }
            frontier = frontier.iter().flat_map(|p| p.extend(n)).collect();
        } else {
            frontier.clear()
        }
        let mut borrowed = BTreeSet::new();
        for p in &prior {
            if p.steps.len() == depth {
                borrowed.insert(vec![Term::Program(p.clone())]);
            }
            if p.steps.len() + 2 == depth {
                for q in p.extend(n).iter().flat_map(|a| a.extend(n)) {
                    if q.steps.last().unwrap().0 != Op::Sum {
                        borrowed.insert(vec![Term::Program(q)]);
                    }
                }
            }
            if p.steps.len() + 1 == depth {
                for q in p.extend(n) {
                    if q.steps.last().unwrap().0 != Op::Sum {
                        borrowed.insert(vec![Term::Program(q)]);
                    }
                }
            }
        }
        // A trailing sum is already represented by linear coefficients.
        let pool = frontier
            .iter()
            .filter(|p| p.steps.last().unwrap().0 != Op::Sum)
            .map(|p| vec![Term::Program(p.clone())])
            .collect::<BTreeSet<_>>();
        let supports =
            |size: usize| size > 0 && training >= n + 4 + size.next_power_of_two().ilog2() as usize;
        if supports(pool.len()) {
            levels.push((false, pool));
        } else if supports(borrowed.len()) {
            levels.push((true, borrowed));
        }
    }
    levels
}

#[cfg(test)]
mod program_tests {
    use super::*;
    #[test]
    fn overflow_bad_roles_and_oversized_programs_abstain() {
        let mut p = Program {
            start: 1,
            steps: vec![(Op::Multiply, 2), (Op::Gap, 1)],
        };
        assert!(p.eval(&[1, i128::MAX, 2]).is_none());
        assert!(p.rename(&[1]).is_none());
        p.steps.resize(6, (Op::Sum, 1));
        assert!(p.eval(&[1, 2, 3]).is_none());
        assert!(p.rename(&[1, 2]).is_none());
        p.steps.truncate(2);
        p.start = 0;
        assert!(p.eval(&[1, 2, 3]).is_none());
        assert!(p.rename(&[1, 2]).is_none());
    }
}

// Exact identities only. A sorted product of factors is a monomial.
// Normalize the sign inside each absolute value, then treat it as an
// opaque factor. Equal forms imply equal results over mathematical integers.
// Runtime evaluation still rejects overflowing intermediate values.
type Form = BTreeMap<Vec<String>, i128>;

fn add(form: &mut Form, key: Vec<String>, value: i128) -> Option<()> {
    let sum = form.get(&key).copied().unwrap_or(0).checked_add(value)?;
    if sum == 0 {
        form.remove(&key);
    } else {
        form.insert(key, sum);
    }
    Some(())
}
pub(super) fn normal(basis: &Basis, w: &[i128]) -> Option<Form> {
    let [Term::Program(program)] = basis.as_slice() else {
        return None;
    };
    let var = |i: usize| format!("x{i}");
    let mut form = Form::from([(vec![var(program.start)], 1)]);
    for &(op, i) in &program.steps {
        match op {
            Op::Sum => add(&mut form, vec![var(i)], 1)?,
            Op::Multiply => {
                form = form
                    .into_iter()
                    .map(|(mut key, v)| {
                        key.push(var(i));
                        key.sort();
                        (key, v)
                    })
                    .collect();
            }
            Op::Gap => {
                add(&mut form, vec![var(i)], -1)?;
                if form.is_empty() {
                    continue;
                }
                if *form.values().next()? < 0 {
                    for value in form.values_mut() {
                        *value = value.checked_neg()?;
                    }
                }
                form = Form::from([(vec![format!("abs({form:?})")], 1)]);
            }
        }
    }
    let (&scale, linear) = w.split_last()?;
    for value in form.values_mut() {
        *value = value.checked_mul(scale)?;
    }
    for (i, &c) in linear.iter().enumerate() {
        add(&mut form, if i == 0 { vec![] } else { vec![var(i)] }, c)?;
    }
    Some(form)
}

#[cfg(test)]
#[test]
fn commute_products_but_not_absolute_branches() {
    let term = |a, b| {
        vec![Term::Program(Program {
            start: 1,
            steps: vec![(Op::Gap, 2), (Op::Multiply, a), (Op::Multiply, b)],
        })]
    };
    let w = [1, 2, 3, 4, 5];
    assert_eq!(
        normal(&term(1, 3), &w).unwrap(),
        normal(&term(3, 1), &w).unwrap()
    );
    assert_ne!(normal(&term(1, 3), &w), normal(&term(1, 2), &w));
    assert_ne!(
        normal(&term(1, 3), &w),
        normal(&term(3, 1), &[1, 2, 3, 4, -5])
    );
}

// Search only when ordinary transfer failed and the trial earned a wider
// budget. Stream the tree, never materialize a five-step candidate pool.
pub(super) fn explore(n: usize, depth: usize, mut visit: impl FnMut(&Term) -> bool) {
    fn walk(
        n: usize,
        depth: usize,
        term: &mut Term,
        visit: &mut impl FnMut(&Term) -> bool,
    ) -> bool {
        if depth == 0 {
            return visit(term);
        }
        for role in 1..=n {
            for op in [Op::Sum, Op::Gap, Op::Multiply] {
                if depth == 1 && op == Op::Sum {
                    continue;
                }
                let Term::Program(p) = term else { return false };
                if p.steps.is_empty() && (role < p.start || (role == p.start && op == Op::Gap)) {
                    continue;
                }
                p.steps.push((op, role));
                if !walk(n, depth - 1, term, visit) {
                    return false;
                }
                if let Term::Program(p) = term {
                    p.steps.pop();
                }
            }
        }
        true
    }
    if !(2..=3).contains(&n) || !(4..=5).contains(&depth) {
        return;
    }
    for start in 1..=n {
        let mut t = Term::Program(Program {
            start,
            steps: Vec::with_capacity(depth),
        });
        if !walk(n, depth, &mut t, &mut visit) {
            break;
        }
    }
}

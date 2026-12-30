// Learn a relation between a cell at the block level and one inside its tile.
// The size of the output depends on the input, never a stored target.
use super::*;
fn product(xs: &[Grid], ys: &[Grid], test: &Grid, roles: bool, axes: usize) -> Option<Grid> {
    let mut table = BTreeMap::new();
    for (i, g) in xs.iter().chain([test]).enumerate() {
        let (h, w) = (g.len(), g[0].len());
        if h * h > 30 || w * w > 30 {
            return None;
        }
        let target = ys.get(i);
        if target.is_some_and(|t| t.len() != h * h || t[0].len() != w * w) {
            return None;
        }
        let (enc, dec) = normalize(g);
        let code = |v: u8| if roles { enc[v as usize] } else { v };
        let mut out = vec![vec![0; w * w]; h * h];
        for y in 0..h * h {
            for x in 0..w * w {
                let (a, b) = match axes {
                    0 => (g[y / h][x / w], g[y % h][x % w]),
                    1 => (g[y / h][x % w], g[y % h][x / w]),
                    _ => (g[y % h][x % w], g[y % h][x % w]),
                };
                let key = (code(a), code(b));
                if let Some(t) = target {
                    let k = code(t[y][x]);
                    if k == 10 || table.insert(key, k).is_some_and(|old| old != k) {
                        return None;
                    }
                } else {
                    let v = *table.get(&key)?;
                    out[y][x] = if roles { dec[v as usize] } else { v };
                    if out[y][x] > 9 {
                        return None;
                    }
                }
            }
        }
        if target.is_none() {
            return Some(out);
        }
    }
    None
}

// Derive constraints on layer priority from visible overlaps, without
// inventing a tie breaker when a test overlap remains underdetermined.
fn panel_cells(g: &Grid, vertical: bool, num: usize, gap: usize) -> Option<Vec<Vec<Vec<u8>>>> {
    let (h, w) = (g.len(), g[0].len());
    let side = if vertical { h } else { w };
    if (side + gap) % num != 0 || (side + gap) / num <= gap {
        return None;
    }
    let stride = (side + gap) / num;
    let (a, b) = if vertical {
        (stride - gap, w)
    } else {
        (h, stride - gap)
    };
    Some(
        (0..a)
            .map(|y| {
                (0..b)
                    .map(|x| {
                        (0..num)
                            .map(|k| {
                                if vertical {
                                    g[y + k * stride][x]
                                } else {
                                    g[y][x + k * stride]
                                }
                            })
                            .collect()
                    })
                    .collect()
            })
            .collect(),
    )
}
fn panels(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
    vertical: bool,
    num: usize,
    gap: usize,
) -> Vec<(&'static str, Grid)> {
    let mut above = [[false; 5]; 5];
    let mut order = true;
    let mut logic = true;
    let mut lookup = [None; 32];
    let mask = |row: &[u8]| {
        row.iter()
            .fold(0usize, |bits, &v| bits * 2 + usize::from(v != 0))
    };
    for (x, y) in xs.iter().zip(ys) {
        let Some(z) = panel_cells(x, vertical, num, gap) else {
            return vec![];
        };
        if z.len() != y.len() || z[0].len() != y[0].len() {
            return vec![];
        }
        for (values, &v) in z.iter().flatten().zip(y.iter().flatten()) {
            if lookup[mask(values)]
                .replace(v)
                .is_some_and(|prev| prev != v)
            {
                logic = false
            }
            let mut matching = values.iter().enumerate().filter(|(_, c)| **c == v);
            if let Some((i, _)) = matching.next() {
                if matching.next().is_none() {
                    for (j, &c) in values.iter().enumerate() {
                        if c != 0 && c != v {
                            above[i][j] = true
                        }
                    }
                }
            } else {
                order = false
            }
            if v == 0 && values.iter().any(|&c| c != 0) {
                order = false
            }
            if !logic && !order {
                return vec![];
            }
        }
    }
    for k in 0..num {
        for i in 0..num {
            for j in 0..num {
                above[i][j] |= above[i][k] && above[k][j];
            }
        }
    }
    if (0..num).any(|i| above[i][i]) {
        order = false
    }
    let Some(z) = panel_cells(test, vertical, num, gap) else {
        return vec![];
    };
    let choose = |values: &[u8]| {
        let mut answer = None;
        for (i, &c) in values.iter().enumerate() {
            if c == 0 || (0..num).any(|j| values[j] != 0 && above[j][i]) {
                continue;
            }
            if answer.replace(c).is_some_and(|old| old != c) {
                return None;
            }
        }
        Some(answer.unwrap_or(0))
    };
    if order {
        for (x, y) in xs.iter().zip(ys) {
            let cells = panel_cells(x, vertical, num, gap).unwrap();
            order &= cells
                .iter()
                .flatten()
                .zip(y.iter().flatten())
                .all(|(v, &t)| choose(v) == Some(t))
        }
    }
    let mut result = vec![];
    for (use_order, name) in [(true, "layer_order"), (false, "panel_logic")] {
        if (use_order && !order) || (!use_order && !logic) {
            continue;
        }
        if let Some(grid) = z
            .iter()
            .map(|r| {
                r.iter()
                    .map(|v| {
                        if use_order {
                            choose(v)
                        } else {
                            lookup[mask(v)]
                        }
                    })
                    .collect()
            })
            .collect::<Option<Grid>>()
        {
            result.push((name, grid))
        }
    }
    result
}

fn latin(g: &Grid, blank: u8) -> Option<Grid> {
    latin_with_symbol(g, blank, None)
}

fn latin_with_symbol(g: &Grid, blank: u8, extra: Option<u8>) -> Option<Grid> {
    let n = g.len();
    if n != g[0].len() || n > 9 {
        return None;
    }
    let mut z = g.clone();
    let mut symbols = g
        .iter()
        .flatten()
        .copied()
        .filter(|&v| v != blank)
        .collect::<BTreeSet<_>>();
    if let Some(v) = extra {
        if v == blank || !symbols.insert(v) {
            return None;
        }
    }
    if symbols.len() != n {
        return None;
    }
    loop {
        let mut progress = false;
        for i in 0..n {
            for j in 0..n {
                if z[i][j] != blank {
                    continue;
                }
                let mut choices = symbols
                    .iter()
                    .filter(|&&v| !z[i].contains(&v) && z.iter().all(|r| r[j] != v));
                let &first = choices.next()?;
                if choices.next().is_none() {
                    z[i][j] = first;
                    progress = true
                }
            }
        }
        if !progress {
            break;
        }
    }
    (0..n)
        .all(|i| {
            z[i].iter().copied().collect::<BTreeSet<_>>() == symbols
                && z.iter().map(|r| r[i]).collect::<BTreeSet<_>>() == symbols
        })
        .then_some(z)
}

// A lattice is described by the horizontal period and a per-row phase shift.
fn lattice(g: &Grid, blank: u8, transpose: bool) -> Option<Grid> {
    let g = if transpose {
        apply(g, "transpose")?
    } else {
        g.clone()
    };
    let (h, w) = (g.len(), g[0].len());
    for period in 1..=w {
        'shift: for shift in 0..period {
            let mut pattern = [blank; 30];
            for y in 0..h {
                for x in 0..w {
                    let c = g[y][x];
                    if c == blank {
                        continue;
                    }
                    let index = (x + y * shift) % period;
                    if pattern[index] != blank && pattern[index] != c {
                        continue 'shift;
                    }
                    pattern[index] = c;
                }
            }
            if pattern[..period].contains(&blank) {
                continue;
            }
            let z = (0..h)
                .map(|y| (0..w).map(|x| pattern[(x + y * shift) % period]).collect())
                .collect();
            return if transpose {
                apply(&z, "transpose")
            } else {
                Some(z)
            };
        }
    }
    None
}
pub(super) fn proposals(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
    same: bool,
) -> (usize, Vec<(&'static str, Grid)>) {
    let mut n = 0;
    let mut out = vec![];
    if !same {
        for vertical in [true, false] {
            for num in 2..=5 {
                for gap in 0..=1 {
                    n += 2;
                    out.extend(panels(xs, ys, test, vertical, num, gap))
                }
            }
        }
        for roles in [true, false] {
            for axes in 0..3 {
                n += 1;
                if let Some(g) = product(xs, ys, test, roles, axes) {
                    out.push(("cell_product", g))
                }
            }
        }
    } else {
        let changed = xs
            .iter()
            .zip(ys)
            .flat_map(|(x, y)| x.iter().flatten().zip(y.iter().flatten()))
            .filter_map(|(&a, &b)| (a != b).then_some(a))
            .collect::<BTreeSet<_>>();
        for &mask in &changed {
            for vertical in [true, false] {
                for erase in [false, true] {
                    n += 1;
                    if xs
                        .iter()
                        .zip(ys)
                        .all(|(x, y)| project(x, mask, vertical, erase).as_ref() == Some(y))
                    {
                        if let Some(g) = project(test, mask, vertical, erase) {
                            out.push(("marker_projection", g))
                        }
                    }
                }
            }
        }
        if changed.len() == 1 {
            let blank = *changed.first().unwrap();
            for op in 0..3 {
                n += 1;
                let f = |g: &Grid| {
                    if op == 0 {
                        latin(g, blank)
                    } else {
                        lattice(g, blank, op == 2)
                    }
                };
                // A demonstration may hide a whole symbol. Existentially
                // quantify that symbol only while checking demonstrations.
                // No missing test symbol is guessed or taken from a target.
                if xs.iter().zip(ys).all(|(x, y)| {
                    f(x).as_ref() == Some(y)
                        || (op == 0
                            && (0..10)
                                .any(|c| latin_with_symbol(x, blank, Some(c)).as_ref() == Some(y)))
                }) {
                    if let Some(g) = f(test) {
                        out.push((
                            if op == 0 {
                                "latin_completion"
                            } else {
                                "phase_lattice"
                            },
                            g,
                        ))
                    }
                }
            }
        }
    }
    (n, out)
}
#[test]
fn constraints_generalize() {
    let missing = vec![vec![0, 1], vec![1, 0]];
    assert!(latin(&missing, 0).is_none());
    assert_eq!(
        latin_with_symbol(&missing, 0, Some(5)),
        Some(vec![vec![5, 1], vec![1, 5]])
    );
    assert_eq!(
        latin(&vec![vec![1, 0, 3], vec![2, 3, 0], vec![0, 1, 2]], 0),
        Some(vec![vec![1, 2, 3], vec![2, 3, 1], vec![3, 1, 2]])
    );
    assert_eq!(
        lattice(&vec![vec![2, 4, 3, 2], vec![4, 0, 2, 4]], 0, false).unwrap()[1],
        vec![4, 3, 2, 4]
    );
    let x = vec![vec![1, 0], vec![2, 2], vec![0, 3]];
    let t = vec![vec![0, 7], vec![6, 0], vec![5, 5]];
    assert!(panels(&[x], &[vec![vec![1, 2]]], &t, true, 3, 0)
        .contains(&("layer_order", vec![vec![6, 7]])));
    assert_eq!(
        product(
            &[vec![vec![1, 0]]],
            &[vec![vec![0, 1, 0, 0]]],
            &vec![vec![0, 5]],
            true,
            0
        ),
        Some(vec![vec![0, 0, 5, 0]])
    );
}

// Project a unique marker onto a mask. Direction and marker preservation
// are learned from the demonstrations, not the query palette.
fn project(g: &Grid, mask: u8, vertical: bool, erase: bool) -> Option<Grid> {
    let mut z = g.clone();
    let (h, w) = (g.len(), g[0].len());
    let mut found = false;
    for i in 0..if vertical { w } else { h } {
        let mut marker = None;
        let mut targets = vec![];
        for j in 0..if vertical { h } else { w } {
            let (y, x) = if vertical { (j, i) } else { (i, j) };
            let c = g[y][x];
            if c == mask {
                targets.push((y, x));
                continue;
            }
            if c == 0 {
                continue;
            }
            if marker.replace(c).is_some_and(|v| v != c) {
                marker = Some(10)
            }
            if erase {
                z[y][x] = 0
            }
        }
        if targets.is_empty() {
            continue;
        }
        if let Some(c) = marker {
            if c >= 10 {
                return None;
            }
            for (y, x) in targets {
                z[y][x] = c;
                found = true
            }
        }
    }
    found.then_some(z)
}

#[test]
fn projection_does_not_chain() {
    let g = vec![vec![3, 0, 2], vec![0, 0, 1], vec![1, 0, 0]];
    assert_eq!(
        project(&g, 1, true, false),
        Some(vec![vec![3, 0, 2], vec![0, 0, 2], vec![3, 0, 0]])
    );
    assert!(project(&vec![vec![3, 1, 4]], 1, false, false).is_none());
}

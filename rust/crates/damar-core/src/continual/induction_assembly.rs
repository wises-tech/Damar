// Rectangular panel programs. Solve the topmost visible layer first and
// ignore occluded cells only after a higher layer has explained them.
use super::*;
type Layout = (usize, usize, usize, usize);
const D4: [&str; 8] = [
    "identity",
    "mirror_x",
    "mirror_y",
    "rotate_180",
    "transpose",
    "anti_transpose",
    "rotate_90",
    "rotate_270",
];
fn split(g: &Grid, (rows, cols, dy, dx): Layout) -> Option<Vec<Grid>> {
    let (h, w) = (g.len(), g[0].len());
    if (h + dy) % rows != 0 || (w + dx) % cols != 0 {
        return None;
    }
    let (a, b) = ((h + dy) / rows, (w + dx) / cols);
    if a <= dy || b <= dx {
        return None;
    }
    let mut tiles = vec![];
    for i in 0..rows {
        for j in 0..cols {
            tiles.push(
                g[i * a..i * a + a - dy]
                    .iter()
                    .map(|r| r[j * b..j * b + b - dx].to_vec())
                    .collect(),
            );
        }
    }
    Some(tiles)
}

fn compose(parts: &[Grid], program: &[(usize, usize)]) -> Option<Grid> {
    let mut out = vec![vec![0; parts[0][0].len()]; parts[0].len()];
    for &(tile, op) in program {
        let g = if op == 0 {
            parts[tile].clone()
        } else {
            apply(&parts[tile], D4[op])?
        };
        if g.len() != out.len() || g[0].len() != out[0].len() {
            return None;
        }
        for (p, &c) in out.iter_mut().flatten().zip(g.iter().flatten()) {
            if *p == 0 {
                *p = c
            }
        }
    }
    Some(out)
}

fn order(
    tiles: &[Vec<Vec<u8>>],
    truth: &[u8],
    used: usize,
    covered: &[bool],
    path: &mut Vec<(usize, usize)>,
    solutions: &mut Vec<Vec<(usize, usize)>>,
    budget: &mut usize,
) {
    if path.len() == tiles.len() {
        if truth.iter().zip(covered).all(|(&v, &done)| done || v == 0) {
            solutions.push(path.clone())
        }
        return;
    }
    for (index, transforms) in tiles.iter().enumerate() {
        if used & (1 << index) != 0 {
            continue;
        }
        for (op, linear) in transforms.iter().enumerate() {
            if *budget == 0 || solutions.len() >= 24 {
                return;
            }
            if linear.is_empty() {
                continue;
            }
            *budget -= 1;
            let mut evidence = false;
            let good = linear.iter().enumerate().all(|(i, &c)| {
                if covered[i] || c == 0 {
                    return true;
                }
                evidence = true;
                c == truth[i]
            });
            if !good || !evidence {
                continue;
            }
            let next = covered
                .iter()
                .zip(linear)
                .map(|(&d, &v)| d || v != 0)
                .collect::<Vec<_>>();
            path.push((index, op));
            order(
                tiles,
                truth,
                used | (1 << index),
                &next,
                path,
                solutions,
                budget,
            );
            path.pop();
        }
    }
}
fn overlays(xs: &[Grid], ys: &[Grid], test: &Grid, layout: Layout) -> (usize, Vec<Grid>) {
    let Some(demos) = xs
        .iter()
        .map(|g| split(g, layout))
        .collect::<Option<Vec<_>>>()
    else {
        return (0, vec![]);
    };
    if demos
        .iter()
        .zip(ys)
        .any(|(d, y)| d[0].len() != y.len() || d[0][0].len() != y[0].len())
    {
        return (0, vec![]);
    }
    let truth = ys.iter().flatten().flatten().copied().collect::<Vec<_>>();
    let mut choices = vec![];
    for k in 0..demos[0].len() {
        let mut transforms = vec![];
        for (i, op) in D4.iter().enumerate() {
            if i >= 4 && demos.iter().any(|d| d[k].len() != d[k][0].len()) {
                break;
            }
            let mut v = vec![];
            for d in &demos {
                let g = if i == 0 {
                    d[k].clone()
                } else {
                    apply(&d[k], op).unwrap()
                };
                v.extend(g.into_iter().flatten());
            }
            if transforms.contains(&v) {
                v.clear()
            }
            transforms.push(v)
        }
        choices.push(transforms);
    }
    let mut budget = 1800;
    let mut programs = vec![];
    order(
        &choices,
        &truth,
        0,
        &vec![false; truth.len()],
        &mut vec![],
        &mut programs,
        &mut budget,
    );
    let mut out = vec![];
    if let Some(parts) = split(test, layout) {
        for program in programs {
            if let Some(g) = compose(&parts, &program) {
                if !out.contains(&g) {
                    out.push(g)
                }
            }
        }
    }
    (1800 - budget, out)
}

// Reassemble tight object crops by their relative placement and size.
fn stack(
    g: &Grid,
    group: usize,
    sort: usize,
    vertical: bool,
    spacing: usize,
    align: usize,
) -> Option<Grid> {
    let groups = if group == 4 {
        (1..10)
            .map(|c| super::scene::pixels(g, c))
            .filter(|v| !v.is_empty())
            .collect::<Vec<_>>()
    } else {
        parts(g, group & 1 != 0, group & 2 != 0, 0)
    };
    if !(2..=12).contains(&groups.len()) {
        return None;
    }
    let mut boxes = vec![];
    for points in groups {
        let (mut y, mut x, mut a, mut b) = (g.len(), g[0].len(), 0, 0);
        for &(i, j) in &points {
            y = y.min(i);
            x = x.min(j);
            a = a.max(i);
            b = b.max(j)
        }
        let mut patch = vec![vec![0; b - x + 1]; a - y + 1];
        for &(i, j) in &points {
            patch[i - y][j - x] = g[i][j]
        }
        let key = [
            y,
            x,
            points.len(),
            901 - points.len(),
            (a - y + 1) * (b - x + 1),
            g[points[0].0][points[0].1] as usize,
        ][sort];
        if !vertical {
            patch = apply(&patch, "transpose")?
        }
        boxes.push((key, patch))
    }
    boxes.sort_by_key(|p| p.0);
    let width = boxes.iter().map(|(_, p)| p[0].len()).max()?;
    let h = boxes.iter().map(|(_, p)| p.len()).sum::<usize>() + (boxes.len() - 1) * spacing;
    if h > 30 {
        return None;
    }
    let mut z = vec![vec![0; width]; h];
    let mut y = 0;
    for (_, p) in boxes {
        let offset = (width - p[0].len()) * align / 2;
        for row in p {
            z[y][offset..offset + row.len()].copy_from_slice(&row);
            y += 1
        }
        y += spacing
    }
    if vertical {
        Some(z)
    } else {
        apply(&z, "transpose")
    }
}
pub(super) fn proposals(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
) -> (usize, Vec<(&'static str, Grid)>) {
    let mut n = 0;
    let mut hits = vec![];
    if xs
        .iter()
        .zip(ys)
        .all(|(x, y)| x.len() <= y.len() && x[0].len() <= y[0].len())
    {
        n += 17;
        for z in stencils(xs, ys, test) {
            hits.push(("stencil_tiles", z))
        }
        for k in 0..7 {
            n += 1;
            if xs
                .iter()
                .zip(ys)
                .all(|(x, y)| variable_repeat(x, k).as_ref() == Some(y))
            {
                if let Some(z) = variable_repeat(test, k) {
                    hits.push(("variable_repeat", z))
                }
            }
        }
    }
    for (a, b) in [(2, 1), (1, 2), (2, 2), (1, 3), (3, 1), (1, 4), (4, 1)] {
        for i in 0..=usize::from(a > 1) {
            for j in 0..=usize::from(b > 1) {
                if !xs.iter().zip(ys).all(|(x, y)| {
                    x.len() == a * y.len() + (a - 1) * i
                        && x[0].len() == b * y[0].len() + (b - 1) * j
                }) {
                    continue;
                }
                let (count, grids) = overlays(xs, ys, test, (a, b, i, j));
                n += count;
                for z in grids {
                    hits.push(("oriented_layers", z))
                }
            }
        }
    }
    if xs
        .iter()
        .zip(ys)
        .all(|(x, y)| counts(x)[1..] == counts(y)[1..])
    {
        for group in 0..5 {
            for sort in 0..6 {
                for vertical in [true, false] {
                    for spacing in 0..2 {
                        for align in 0..3 {
                            n += 1;
                            let f = |g: &Grid| stack(g, group, sort, vertical, spacing, align);
                            if xs.iter().zip(ys).all(|(x, y)| f(x).as_ref() == Some(y)) {
                                if let Some(z) = f(test) {
                                    if !hits.contains(&("stack_objects", z.clone())) {
                                        hits.push(("stack_objects", z))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    (n, hits)
}
#[test]
fn overlay_and_stack() {
    let g = vec![vec![1, 0, 0, 2], vec![0, 1, 0, 2]];
    let y = vec![vec![1, 2], vec![0, 1]];
    let (_, hits) = overlays(&[g.clone()], &[y.clone()], &g, (1, 2, 0, 0));
    assert!(hits.contains(&y));
    let a = vec![vec![0, 3, 0], vec![0, 0, 0], vec![4, 4, 0]];
    assert_eq!(
        stack(&a, 0, 0, true, 0, 0),
        Some(vec![vec![3, 0], vec![4, 4]])
    );
}
// Infer where an input is repeated from abstract properties of its cells.
// A block that is neither empty nor a complete copy invalidates the grammar.
fn stencil_features(g: &Grid) -> Vec<Vec<usize>> {
    let f = counts(g);
    let mut rows = vec![];
    for (i, r) in g.iter().enumerate() {
        let row_unique = r.iter().copied().collect::<BTreeSet<_>>().len();
        for (j, &v) in r.iter().enumerate() {
            let n = f[v as usize];
            let row_count = r.iter().filter(|&&c| c == v).count();
            let col_count = g.iter().filter(|s| s[j] == v).count();
            let col_unique = g.iter().map(|s| s[j]).collect::<BTreeSet<_>>().len();
            rows.push(vec![
                v as usize,
                n,
                f.iter().filter(|&&k| k > n).count(),
                f.iter().filter(|&&k| k > 0 && k < n).count(),
                usize::from(v != 0),
                row_unique,
                col_unique,
                row_count,
                col_count,
                usize::from(row_unique == 1 || col_unique == 1),
                usize::from(row_count == 1 && col_count == 1),
                usize::from(r[j] == g[g.len() - 1 - i][r.len() - 1 - j]),
                usize::from(row_count == r.len() || col_count == g.len()),
                usize::from(row_count + col_count >= 4),
                usize::from(i == j),
                usize::from(i + j + 1 == r.len()),
                usize::from(i == 0 || i + 1 == g.len() || j == 0 || j + 1 == r.len()),
            ]);
        }
    }
    rows
}

fn stencils(xs: &[Grid], ys: &[Grid], test: &Grid) -> Vec<Grid> {
    let (h, w) = (test.len(), test[0].len());
    if h * h > 30 || w * w > 30 {
        return vec![];
    }
    let mut labels = vec![];
    let mut features = vec![];
    for (g, t) in xs.iter().zip(ys) {
        let (a, b) = (g.len(), g[0].len());
        if a * a != t.len() || b * b != t[0].len() || g.iter().flatten().all(|&c| c == 0) {
            return vec![];
        }
        features.extend(stencil_features(g));
        for i in 0..a {
            for j in 0..b {
                let tile = &t[i * a..i * a + a];
                if tile
                    .iter()
                    .zip(g)
                    .all(|(r, v)| &r[j * b..j * b + b] == v.as_slice())
                {
                    labels.push(true)
                } else if tile
                    .iter()
                    .all(|r| r[j * b..j * b + b].iter().all(|&c| c == 0))
                {
                    labels.push(false)
                } else {
                    return vec![];
                }
            }
        }
    }
    let query = stencil_features(test);
    let mut out = vec![];
    for attr in 0..features[0].len() {
        let mut table = BTreeMap::new();
        if !features
            .iter()
            .zip(&labels)
            .all(|(f, &label)| table.insert(f[attr], label).is_none_or(|old| old == label))
        {
            continue;
        }
        let Some(active) = query
            .iter()
            .map(|f| table.get(&f[attr]).copied())
            .collect::<Option<Vec<_>>>()
        else {
            continue;
        };
        let mut z = vec![vec![0; w * w]; h * h];
        for (p, copy) in active.into_iter().enumerate() {
            if !copy {
                continue;
            }
            let (a, b) = (p / w * h, p % w * w);
            for (i, row) in test.iter().enumerate() {
                z[a + i][b..b + w].copy_from_slice(row)
            }
        }
        if !out.contains(&z) {
            out.push(z)
        }
    }
    out
}
fn variable_repeat(g: &Grid, attr: usize) -> Option<Grid> {
    let n = counts(g);
    let k = match attr {
        0 => n[1..].iter().sum(),
        1 => n.iter().filter(|&&v| v > 0).count(),
        2 => n[1..].iter().filter(|&&v| v > 0).count(),
        3 => *n[1..].iter().max()?,
        4 => *n[1..].iter().filter(|&&v| v > 0).min()?,
        5 => parts(g, false, true, 0).len(),
        _ => parts(g, true, false, 0).len(),
    };
    if k == 0 || g.len() * k > 30 || g[0].len() * k > 30 {
        return None;
    }
    Some((0..k * g.len()).map(|i| g[i % g.len()].repeat(k)).collect())
}

#[test]
fn stencil_generalizes_to_unseen_ink() {
    let g = vec![vec![2, 2], vec![1, 2]];
    let y = vec![vec![0; 4], vec![0; 4], vec![2, 2, 0, 0], vec![1, 2, 0, 0]];
    let q = vec![vec![4, 6], vec![6, 6]];
    assert!(stencils(&[g], &[y], &q).contains(&vec![
        vec![4, 6, 0, 0],
        vec![6, 6, 0, 0],
        vec![0; 4],
        vec![0; 4]
    ]));
    assert_eq!(variable_repeat(&q, 1).unwrap().len(), 4);
}

// Induce region filling, recoloring from a spatial legend and marker routing.
// Operate on zero background, then re-use these rules through a palette swap.
use super::*;
fn marker_fill(g: &Grid, diag: bool, mode: usize) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = g.clone();
    let mut done = vec![vec![false; w]; h];
    for y in 0..h {
        for x in 0..w {
            if g[y][x] != 0 || done[y][x] {
                continue;
            }
            let mut q = vec![(y, x)];
            let mut hist = [0; 10];
            let mut edge = false;
            let mut i = 0;
            done[y][x] = true;
            while i < q.len() {
                let (u, v) = q[i];
                i += 1;
                edge |= u == 0 || u + 1 == h || v == 0 || v + 1 == w;
                for a in u.saturating_sub(1)..=(u + 1).min(h - 1) {
                    for b in v.saturating_sub(1)..=(v + 1).min(w - 1) {
                        if !diag && a != u && b != v {
                            continue;
                        }
                        if g[a][b] != 0 {
                            hist[g[a][b] as usize] += 1
                        } else if !done[a][b] {
                            done[a][b] = true;
                            q.push((a, b))
                        }
                    }
                }
            }
            if mode >= 4 && edge {
                continue;
            }
            let freq = counts(g);
            let mut ranks = (1..10)
                .filter(|&c| hist[c] != 0)
                .map(|c| {
                    (
                        match mode % 4 {
                            0 => hist[c],
                            1 => -hist[c],
                            2 => freq[c] as i32,
                            _ => -(freq[c] as i32),
                        },
                        c,
                    )
                })
                .collect::<Vec<_>>();
            ranks.sort();
            if let Some(&(score, c)) = ranks.first() {
                if ranks.get(1).is_some_and(|k| k.0 == score) {
                    continue;
                }
                for (u, v) in q {
                    z[u][v] = c as u8
                }
            }
        }
    }
    Some(z)
}

fn spatial_legend(g: &Grid, target: u8, diag: bool, erase: bool) -> Option<Grid> {
    let mut z = g.clone();
    let objects = parts(g, diag, true, 0)
        .into_iter()
        .filter(|q| g[q[0].0][q[0].1] == target)
        .collect::<Vec<_>>();
    if objects.len() < 2 {
        return None;
    }
    let mut legend = vec![];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v != 0 && v != target {
                legend.push((i, j, v));
                if erase {
                    z[i][j] = 0
                }
            }
        }
    }
    if legend.len() != objects.len() {
        return None;
    }
    let mut anchors = vec![];
    for q in &objects {
        anchors.push((q.iter().map(|p| p.0).min()?, q.iter().map(|p| p.1).min()?));
    }
    let rank = |mut coords: Vec<usize>, x: usize| {
        coords.sort();
        coords.dedup();
        coords.binary_search(&x).ok()
    };
    let mut colors = BTreeMap::new();
    for &(i, j, v) in &legend {
        colors.insert(
            (
                rank(legend.iter().map(|p| p.0).collect(), i)?,
                rank(legend.iter().map(|p| p.1).collect(), j)?,
            ),
            v,
        );
    }
    for (q, &(i, j)) in objects.iter().zip(&anchors) {
        let key = (
            rank(anchors.iter().map(|p| p.0).collect(), i)?,
            rank(anchors.iter().map(|p| p.1).collect(), j)?,
        );
        let color = colors.remove(&key)?;
        for &(a, b) in q {
            z[a][b] = color
        }
    }
    Some(z)
}

fn pull(g: &Grid, role: usize, mode: usize) -> Option<Grid> {
    let c = scene::layer(g, role)?;
    let mut z = g.clone();
    for (i, j) in scene::pixels(g, c) {
        let mut choices = vec![];
        for (dy, dx) in [(1isize, 0), (-1, 0), (0, 1), (0, -1)] {
            for step in 1..30isize {
                let y = i.wrapping_add_signed(step * dy);
                let x = j.wrapping_add_signed(step * dx);
                let Some(&v) = g.get(y).and_then(|r| r.get(x)) else {
                    break;
                };
                if v == 0 {
                    continue;
                }
                if v != c {
                    choices.push((step, dy, dx, v))
                }
                break;
            }
        }
        choices.sort();
        let Some(&(d, dy, dx, v)) = choices.first() else {
            continue;
        };
        if choices.get(1).is_some_and(|x| x.0 == d) {
            continue;
        }
        if mode == 0 {
            z[i][j] = 0
        }
        let start = if mode == 0 { d - 1 } else { 1 };
        for k in start..d {
            let a = i.wrapping_add_signed(k * dy);
            let b = j.wrapping_add_signed(k * dx);
            z[a][b] = if mode == 2 || mode == 3 && 2 * k >= d {
                v
            } else {
                c
            }
        }
    }
    Some(z)
}

fn box_markers(g: &Grid, c: u8, flip: bool, erase: bool) -> Option<Grid> {
    let mut z = g.clone();
    let mut matched = false;
    for cells in parts(g, false, true, 0) {
        // A marker may share the body ink. A single pixel cannot be the
        // quadrant-bearing body itself. Keep it unless consumed as a key.
        if cells.len() == 1 || g[cells[0].0][cells[0].1] != c {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&cells);
        if t == 0 || l == 0 || b + 1 >= g.len() || r + 1 >= g[0].len() || t == b || l == r {
            return None;
        }
        matched = true;
        for (y, x) in cells {
            let a = if (y - t <= b - y) ^ flip {
                t - 1
            } else {
                b + 1
            };
            let d = if (x - l <= r - x) ^ flip {
                l - 1
            } else {
                r + 1
            };
            if g[a][d] == 0 {
                return None;
            }
            z[y][x] = g[a][d];
            if erase {
                z[a][d] = 0
            }
        }
    }
    matched.then_some(z)
}

#[test]
fn marker_and_body_can_share_ink() {
    let g = vec![
        vec![5, 0, 0, 1],
        vec![0, 5, 5, 0],
        vec![0, 5, 5, 0],
        vec![2, 0, 0, 3],
    ];
    let z = box_markers(&g, 5, false, true).unwrap();
    assert_eq!(z[0], vec![0; 4]);
    assert_eq!(z[1], vec![0, 5, 1, 0]);
    assert_eq!(z[2], vec![0, 2, 3, 0]);
}

pub(super) fn solve_regions(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
) -> (usize, Vec<(&'static str, Grid)>) {
    let mut trials = 0;
    let mut out = vec![];
    let mut check = |name: &'static str, f: &dyn Fn(&Grid) -> Option<Grid>| {
        trials += 1;
        if xs.iter().zip(ys).all(|(x, y)| f(x).as_ref() == Some(y)) {
            if let Some(z) = f(test) {
                if !out.iter().any(|(k, g)| *k == name && *g == z) {
                    out.push((name, z))
                }
            }
        }
    };
    let mut changed = BTreeSet::new();
    for (x, y) in xs.iter().zip(ys) {
        for (&a, &b) in x.iter().flatten().zip(y.iter().flatten()) {
            if a != b {
                changed.insert(a);
            }
        }
    }
    if changed == BTreeSet::from([0]) {
        for diag in [true, false] {
            for mode in 0..8 {
                check("boundary_marker", &|g| marker_fill(g, diag, mode))
            }
        }
    }
    if !changed.contains(&0) {
        for &color in &changed {
            if !xs
                .iter()
                .chain([test])
                .all(|g| counts(g)[color as usize] > 0)
            {
                continue;
            }
            for flag in [false, true] {
                for erase in [false, true] {
                    check("position_legend", &|g| {
                        spatial_legend(g, color, flag, erase)
                    });
                    check("corner_legend", &|g| box_markers(g, color, flag, erase));
                }
            }
        }
    }
    for role in 0..13 {
        if xs.iter().all(|x| scene::layer(x, role).is_some()) {
            for k in 0..4 {
                check("pull_to_neighbor", &|g| pull(g, role, k))
            }
        }
    }
    let mut maps = vec![];
    let mut inputs = vec![];
    for g in xs.iter().chain([test]) {
        let f = counts(g);
        let k = (0..10).max_by_key(|&i| f[i]).unwrap();
        let mut m = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
        m.swap(0, k);
        maps.push(m);
        inputs.push(paint(g.clone(), &m))
    }
    if maps[..xs.len()].iter().any(|m| m[0] != 0) {
        let target = ys
            .iter()
            .zip(&maps)
            .map(|(t, m)| paint(t.clone(), m))
            .collect::<Vec<_>>();
        let query = inputs.pop().unwrap();
        let undo = maps.last().unwrap();
        let (n, programs) = scene::programs(&inputs, &target, &query);
        trials += n;
        for (_, z) in programs {
            let result = paint(z, undo);
            if !out.contains(&("background_roles", result.clone())) {
                out.push(("background_roles", result))
            }
        }
    }
    (trials, out)
}
#[test]
fn markers_follow_relative_positions() {
    let g = vec![
        vec![4, 0, 2, 0, 7],
        vec![0, 0, 0, 0, 0],
        vec![3, 0, 0, 0, 0],
        vec![0, 0, 0, 0, 0],
        vec![7, 0, 0, 0, 7],
    ];
    assert!(spatial_legend(&g, 7, false, false).is_none());
    let a = vec![
        vec![2, 3, 0, 0, 0],
        vec![0, 0, 0, 0, 0],
        vec![7, 0, 0, 7, 7],
    ];
    assert_eq!(
        spatial_legend(&a, 7, false, false).unwrap()[2],
        vec![2, 0, 0, 3, 3]
    );
}

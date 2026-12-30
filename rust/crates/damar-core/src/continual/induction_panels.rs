//! Infer layouts and assembly rules from panels and component shapes.
use super::*;

fn dim(g: &Grid) -> (usize, usize) {
    (g.len(), g[0].len())
}
fn crop_cells(g: &Grid, p: &[(usize, usize)]) -> Option<Grid> {
    if p.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(p);
    Some(g[t..=b].iter().map(|row| row[l..=r].to_vec()).collect())
}
fn ink(g: &Grid) -> Vec<(usize, usize)> {
    g.iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &c)| (c != 0).then_some((i, j)))
        })
        .collect()
}

fn split(g: &Grid, axis: bool) -> Option<(Grid, Grid)> {
    let (h, w) = dim(g);
    if axis {
        let k = h / 2;
        if k == 0 || h % 2 != 1 || g[k].iter().any(|&c| c != g[k][0]) {
            return None;
        }
        Some((g[..k].to_vec(), g[k + 1..].to_vec()))
    } else {
        let k = w / 2;
        if k == 0 || w % 2 != 1 || g.iter().any(|r| r[k] != g[0][k]) {
            return None;
        }
        Some((
            g.iter().map(|r| r[..k].to_vec()).collect(),
            g.iter().map(|r| r[k + 1..].to_vec()).collect(),
        ))
    }
}
fn compare(g: &Grid, axis: bool, mode: usize, left: u8, right: u8) -> Option<Grid> {
    let (a, b) = split(g, axis)?;
    let mut z = a.clone();
    let mut complete = true;
    for (i, row) in a.iter().enumerate() {
        for (j, &x) in row.iter().enumerate() {
            let y = b[i][j];
            if (x == 0) == (y == 0) {
                complete = false
            }
            z[i][j] = match mode {
                0 | 1 => {
                    if x == 0 {
                        y
                    } else {
                        x
                    }
                }
                _ => {
                    if x == y {
                        x
                    } else if x == 0 {
                        right
                    } else {
                        left
                    }
                }
            }
        }
    }
    Some(if mode < 2 && !complete {
        if mode == 0 {
            a
        } else {
            b
        }
    } else {
        z
    })
}

fn frame(g: &Grid, mode: usize) -> Option<Grid> {
    let mut best = None;
    let (h, w) = dim(g);
    for t in 0..h {
        for b in t + 2..h {
            let mut left = None;
            for r in 0..w {
                let c = g[t][r];
                if r == 0 || g[t][r - 1] != c {
                    left = None
                }
                if c == 0 || g[b][r] != c {
                    left = None;
                    continue;
                }
                if (t + 1..b).all(|i| g[i][r] == c) {
                    let l = *left.get_or_insert(r);
                    if r >= l + 2 {
                        best = best.max(Some(((b - t) * (r - l), t, l, b, r)))
                    }
                }
            }
        }
    }
    let (_, t, l, b, r) = best?;
    let mut inner = g[t + 1..b]
        .iter()
        .map(|row| row[l + 1..r].to_vec())
        .collect::<Grid>();
    match mode {
        0 => Some(inner),
        1 => Some(g[t..=b].iter().map(|row| row[l..=r].to_vec()).collect()),
        _ => {
            let p = ink(&inner);
            let tile = crop_cells(&inner, &p)?;
            let (h, w) = dim(&inner);
            let (a, d) = dim(&tile);
            if h % a != 0 || w % d != 0 {
                return None;
            }
            for i in 0..h {
                for j in 0..w {
                    inner[i][j] = tile[i * a / h][j * d / w]
                }
            }
            let mut z = vec![vec![g[t][l]; w + 2]; h + 2];
            for i in 0..h {
                z[1 + i][1..w + 1].copy_from_slice(&inner[i])
            }
            Some(z)
        }
    }
}
fn quadrants(g: &Grid, lines: bool, gap: usize) -> Option<Grid> {
    let (h, w) = dim(g);
    let mut tiles = vec![];
    if lines {
        let i = (1..h - 1).find(|&a| g[a][0] != 0 && g[a].iter().all(|&c| c == g[a][0]))?;
        let j = (1..w - 1).find(|&a| g[0][a] != 0 && g.iter().all(|row| row[a] == g[0][a]))?;
        for (t, b) in [(0, i), (i + 1, h)] {
            for (l, r) in [(0, j), (j + 1, w)] {
                let mut p = ink(g);
                p.retain(|&(y, x)| y >= t && y < b && x >= l && x < r);
                tiles.push(crop_cells(g, &p)?)
            }
        }
    } else {
        let mut list = parts(g, true, false, 0);
        if list.len() != 4 {
            return None;
        }
        list.sort_by_key(|p| p[0].0);
        for row in list.chunks_mut(2) {
            row.sort_by_key(|p| p.iter().map(|a| a.1).min());
            for p in row {
                tiles.push(crop_cells(g, p)?)
            }
        }
    }
    let (a, b) = dim(&tiles[0]);
    if tiles.iter().any(|t| dim(t) != (a, b)) || 2 * a + gap > 30 || 2 * b + gap > 30 {
        return None;
    }
    let mut z = vec![vec![0; 2 * b + gap]; 2 * a + gap];
    for (k, t) in tiles.iter().enumerate() {
        let (y, x) = (k / 2 * (a + gap), k % 2 * (b + gap));
        for i in 0..a {
            z[y + i][x..x + b].copy_from_slice(&t[i])
        }
    }
    Some(z)
}
fn frequency(g: &Grid, h: usize, w: usize, holes: bool, sort: usize) -> Option<Grid> {
    let freq = counts(g);
    let bg = (0..10).max_by_key(|&c| freq[c])? as u8;
    let mut values = vec![];
    if holes {
        for p in parts(g, false, true, 0) {
            let (_, l, _, _, _, n) = topology::anatomy(&p);
            values.push((l, g[p[0].0][p[0].1], n))
        }
    } else {
        for p in parts(g, false, true, bg) {
            let c = g[p[0].0][p[0].1];
            if !values.iter().any(|v| v.1 == c) {
                values.push((p[0].1, c, 0))
            }
            values.iter_mut().find(|v| v.1 == c)?.2 += 1;
        }
    }
    match sort {
        0 => values.sort_by_key(|v| v.0),
        1 => values.sort_by_key(|v| std::cmp::Reverse(v.1)),
        2 => values.sort_by_key(|v| v.1),
        _ => (),
    }
    let mut z = vec![vec![0; w]; h];
    let mut k = 0;
    for (_, c, n) in values {
        for _ in 0..n {
            if k >= h * w {
                return None;
            }
            z[k / w][k % w] = c;
            k += 1;
        }
        if holes {
            k = k.div_ceil(w) * w
        }
    }
    Some(z)
}
fn exact_pack(g: &Grid, h: usize, w: usize, diag: bool) -> Option<Grid> {
    let pieces = parts(g, diag, true, 0);
    if !(2..=7).contains(&pieces.len())
        || h * w > 64
        || pieces.iter().map(Vec::len).sum::<usize>() != h * w
    {
        return None;
    }
    let mut tiles = vec![];
    for p in pieces {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b - t >= h || r - l >= w {
            return None;
        }
        let mut moves = vec![];
        for i in 0..h - (b - t) {
            for j in 0..w - (r - l) {
                let mask = p.iter().fold(0u64, |m, &(a, d)| {
                    m | (1u64 << ((i + a - t) * w + j + d - l))
                });
                moves.push(mask);
            }
        }
        tiles.push((g[p[0].0][p[0].1], moves))
    }
    tiles.sort_by_key(|(_, choices)| choices.len());
    fn search(
        tiles: &[(u8, Vec<u64>)],
        taken: u64,
        budget: &mut usize,
        out: &mut Vec<(u8, u64)>,
    ) -> bool {
        let Some((c, moves)) = tiles.first() else {
            return true;
        };
        for &mask in moves {
            if *budget == 0 {
                return false;
            }
            *budget -= 1;
            if taken & mask != 0 {
                continue;
            }
            out.push((*c, mask));
            if search(&tiles[1..], taken | mask, budget, out) {
                return true;
            }
            out.pop();
        }
        false
    }
    let mut solution = vec![];
    if !search(&tiles, 0, &mut 20000, &mut solution) {
        return None;
    }
    let mut z = vec![vec![0; w]; h];
    for (c, mask) in solution {
        for k in 0..h * w {
            if mask & (1 << k) != 0 {
                z[k / w][k % w] = c
            }
        }
    }
    Some(z)
}

fn diagonal_samples(g: &Grid) -> Option<Grid> {
    let (h, w) = dim(g);
    if h != w || h % 2 == 0 {
        return None;
    }
    let n = h / 2 + 1;
    let mut z = vec![vec![0; n]; n];
    for i in 0..n {
        for j in 0..n {
            let ring = i.min(j).min(n - 1 - i).min(n - 1 - j);
            z[i][j] = if i == j || i + j + 1 == n {
                let a = if i * 2 < n {
                    2 * ring
                } else {
                    h - 1 - 2 * ring
                };
                let b = if j * 2 < n {
                    2 * ring
                } else {
                    w - 1 - 2 * ring
                };
                g[a][b]
            } else {
                let d = i.abs_diff(j);
                let k = d.min(n - 1 - d);
                let a = if i <= j {
                    2 * ring + k
                } else {
                    h - 1 - 2 * ring - k
                };
                let b = if i + j < n - 1 {
                    2 * ring + k
                } else {
                    w - 1 - 2 * ring - k
                };
                g[a][b]
            }
        }
    }
    Some(z)
}

fn excess(g: &Grid, h: usize, w: usize) -> Option<Grid> {
    let (a, b) = split(g, true)?;
    let (u, v) = (counts(&a), counts(&b));
    let c = (1..10)
        .filter(|&i| v[i] > u[i])
        .max_by_key(|&i| v[i] - u[i])?;
    Some(vec![vec![c as u8; w]; h])
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut hits = vec![];
    let mut trials = 0;
    if !xs
        .iter()
        .zip(ys)
        .all(|(g, y)| g.len() >= y.len() && g[0].len() >= y[0].len())
    {
        return (0, hits);
    }
    let (h, w) = dim(&ys[0]);
    let mut fit = |name: &'static str, op: &dyn Fn(&Grid) -> Option<Grid>| {
        trials += 1;
        if xs.iter().zip(ys).all(|(x, y)| op(x).as_ref() == Some(y)) {
            if let Some(z) = op(test) {
                if !hits.iter().any(|(k, g)| *k == name && *g == z) {
                    hits.push((name, z))
                }
            }
        }
    };
    for axis in [true, false] {
        if xs.iter().zip(ys).all(|(x, y)| {
            if axis {
                x.len() == 2 * y.len() + 1 && x[0].len() == y[0].len()
            } else {
                x.len() == y.len() && x[0].len() == 2 * y[0].len() + 1
            }
        }) {
            for k in 0..2 {
                fit("conditional_join", &|g| compare(g, axis, k, 0, 0))
            }
            let mut inks = [None, None];
            for (x, y) in xs.iter().zip(ys) {
                if let Some((a, b)) = split(x, axis) {
                    for (i, row) in y.iter().enumerate() {
                        for (j, &v) in row.iter().enumerate() {
                            if a[i][j] != b[i][j] {
                                inks[(a[i][j] == 0) as usize] = Some(v)
                            }
                        }
                    }
                }
            }
            if let [Some(a), Some(b)] = inks {
                fit("difference_map", &|g| compare(g, axis, 2, a, b))
            }
        }
        for gap in 0..2 {
            fit("quadrants", &|g| quadrants(g, axis, gap))
        }
    }
    for k in 0..3 {
        fit("frame_window", &|g| frame(g, k))
    }
    fit("diagonal_samples", &diagonal_samples);
    if ys.iter().all(|g| dim(g) == (h, w)) {
        fit("panel_excess", &|g| excess(g, h, w));
        for diag in [false, true] {
            fit("exact_pack", &|g| exact_pack(g, h, w, diag));
            for order in 0..4 {
                fit("count_layout", &|g| frequency(g, h, w, diag, order))
            }
        }
    }
    (trials, hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frame_ignores_attached_noise() {
        let g = vec![vec![3, 3, 3, 3], vec![0, 3, 8, 3], vec![0, 3, 3, 3]];
        assert_eq!(frame(&g, 0), Some(vec![vec![8]]));
        assert_eq!(frame(&vec![vec![0; 4]; 4], 0), None);
    }
    #[test]
    fn complementary_only() {
        let g = vec![vec![2, 0, 6, 0, 5]];
        assert_eq!(compare(&g, false, 0, 0, 0), Some(vec![vec![2, 5]]));
        let overlap = vec![vec![2, 0, 6, 5, 0]];
        assert_eq!(compare(&overlap, false, 0, 0, 0), Some(vec![vec![2, 0]]));
        assert!(learn(
            &[g.clone(), overlap],
            &[vec![vec![2, 5]], vec![vec![9, 9]]],
            &g
        )
        .1
        .is_empty());
    }
    #[test]
    fn holes_exclude_external_empty_cells() {
        let g = vec![vec![7, 7, 7, 0], vec![7, 0, 7, 0], vec![7, 7, 7, 7]];
        assert_eq!(frequency(&g, 1, 3, true, 0), Some(vec![vec![7, 0, 0]]));
    }
}

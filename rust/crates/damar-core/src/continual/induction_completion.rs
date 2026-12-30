//! Infer completion rules that preserve every cell outside one editable ink.
use super::*;

fn box_fill(g: &Grid, diag: bool, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, diag, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        for row in &mut z[t..=b] {
            for v in &mut row[l..=r] {
                if *v == 0 {
                    *v = c
                }
            }
        }
    }
    Some(z)
}

fn gaps(g: &Grid, c: u8, vertical: bool, both: bool) -> Option<Grid> {
    let mut z = g.clone();
    for transposed in [false, true] {
        if !both && transposed != vertical {
            continue;
        }
        let (n, w) = if transposed {
            (g[0].len(), g.len())
        } else {
            (g.len(), g[0].len())
        };
        let ink = |i: usize| {
            (0..w).any(|j| {
                if transposed {
                    g[j][i] != 0
                } else {
                    g[i][j] != 0
                }
            })
        };
        let first = (0..n).find(|&i| ink(i))?;
        let last = (0..n).rfind(|&i| ink(i))?;
        for i in first..last {
            if ink(i) {
                continue;
            }
            for j in 0..w {
                if transposed {
                    z[j][i] = c
                } else {
                    z[i][j] = c
                }
            }
        }
    }
    Some(z)
}

fn sequence(g: &Grid, accelerate: bool) -> Option<Grid> {
    let mut z = g.clone();
    for row in &mut z {
        let seq = row.iter().copied().filter(|&c| c != 0).collect::<Vec<_>>();
        if seq.is_empty() {
            continue;
        }
        if seq.len() < 2 {
            return None;
        }
        let mut pos = row.iter().position(|&c| c != 0)?;
        let mut i = 0;
        while pos < row.len() {
            let v = seq[i % seq.len()];
            if row[pos] != 0 && row[pos] != v {
                return None;
            }
            row[pos] = v;
            i += 1;
            pos += if accelerate { i } else { 1 }
        }
    }
    Some(z)
}

fn extend_border(g: &Grid, reverse: bool) -> Option<Grid> {
    let mut z = g.clone();
    for row in &mut z {
        if reverse {
            row.reverse()
        }
        let n = row.iter().position(|&c| c == 0).unwrap_or(row.len());
        if n > 0 && n < row.len() {
            if row[n..].iter().any(|&c| c != 0) {
                return None;
            }
            let edge = row[1..n].to_vec();
            let end = row.len() - edge.len();
            if end < n {
                return None;
            }
            let ink = row[n - 1];
            row[n..end].fill(ink);
            row[end..].copy_from_slice(&edge);
        }
        if reverse {
            row.reverse()
        }
    }
    Some(z)
}

fn frame(g: &Grid, mode: usize) -> Option<Grid> {
    let mut z = g.clone();
    let components = parts(g, false, true, 0);
    let body = components.iter().max_by_key(|p| p.len())?;
    let (t, l, b, r, _, _) = topology::anatomy(body);
    if t == 0 || l == 0 || b + 1 >= g.len() || r + 1 >= g[0].len() || b < t + 2 || r < l + 2 {
        return None;
    }
    let mut legend = vec![];
    let corners = [
        (t - 1, l - 1),
        (t - 1, r + 1),
        (b + 1, l - 1),
        (b + 1, r + 1),
    ];
    if mode == 0 {
        for i in (1..=t.min(l)).rev() {
            let c = g[t - i][l - i];
            if c != 0 {
                legend.push(c)
            }
        }
    }
    for y in t + 1..b {
        for x in l + 1..r {
            if g[y][x] != 0 {
                continue;
            }
            z[y][x] = if mode == 0 {
                *legend
                    .get((y - t).min(b - y).min(x - l).min(r - x) - 1)
                    .or_else(|| legend.last())?
            } else {
                let k = 2 * usize::from(y - t > b - y) + usize::from(x - l > r - x);
                let (a, d) = corners[k];
                let (e, f) = corners[3 - k];
                if g[a][d] != 0 {
                    g[a][d]
                } else {
                    g[e][f]
                }
            }
        }
    }
    Some(z)
}

fn clear_diagonals(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let (h, w) = (g.len(), g[0].len());
    let mut longest = 0;
    let mut cells = vec![];
    for dx in [1isize, -1] {
        for y in 0..h {
            for x in 0..w {
                if g[y][x] != 0 {
                    continue;
                }
                let prior = x.wrapping_add_signed(-dx);
                if y > 0 && prior < w && g[y - 1][prior] == 0 {
                    continue;
                }
                let mut line = vec![];
                let (mut i, mut j) = (y, x);
                while i < h && j < w && g[i][j] == 0 {
                    line.push((i, j));
                    i += 1;
                    j = j.wrapping_add_signed(dx);
                }
                if line.len() > longest {
                    longest = line.len();
                    cells.clear()
                }
                if line.len() == longest {
                    cells.extend(line)
                }
            }
        }
    }
    if longest < 2 {
        return None;
    }
    for (y, x) in cells {
        z[y][x] = c
    }
    Some(z)
}

fn flood(g: &Grid, wall: u8) -> Option<Grid> {
    let mut z = g.clone();
    for cells in parts(g, false, false, wall) {
        let mut colors = cells.iter().map(|&(i, j)| g[i][j]).filter(|&v| v != 0);
        let Some(c) = colors.next() else { continue };
        if colors.any(|x| x != c) {
            continue;
        }
        for (y, x) in cells {
            z[y][x] = c
        }
    }
    Some(z)
}

fn rank_lines(g: &Grid, vertical: bool) -> Option<Grid> {
    let mut z = g.clone();
    let mut color = 0;
    for j in 0..if vertical { g[0].len() } else { g.len() } {
        let mut changed = false;
        for i in 0..if vertical { g.len() } else { g[0].len() } {
            let v = if vertical { &mut z[i][j] } else { &mut z[j][i] };
            if *v == 0 {
                if !changed {
                    color += 1;
                    changed = true;
                    if color > 9 {
                        return None;
                    }
                }
                *v = color
            }
        }
    }
    Some(z)
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    // A grid's border may be a wall. Infer the editable role independently,
    // using only changed cells in the demonstrations in this fold.
    let mut source = None;
    let mut adds = BTreeSet::new();
    for (g, y) in xs.iter().zip(ys) {
        for (&a, &b) in g.iter().flatten().zip(y.iter().flatten()) {
            if a == b {
                continue;
            }
            if source.is_some_and(|c| c != a) {
                return (0, vec![]);
            }
            source = Some(a);
            adds.insert(b);
        }
    }
    let Some(ink) = source else {
        return (0, vec![]);
    };
    if ink == 0 {
        return fit(xs, ys, test, &adds);
    }
    let mut map = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    map.swap(0, ink as usize);
    let swap = |g: &Grid| paint(g.clone(), &map);
    let inputs = xs.iter().map(swap).collect::<Vec<_>>();
    let targets = ys.iter().map(swap).collect::<Vec<_>>();
    let outputs = adds.iter().map(|&c| map[c as usize]).collect();
    let (n, mut hits) = fit(&inputs, &targets, &swap(test), &outputs);
    for (_, grid) in &mut hits {
        *grid = swap(grid)
    }
    (n, hits)
}

fn fit(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
    adds: &BTreeSet<u8>,
) -> (usize, Vec<(&'static str, Grid)>) {
    let mut n = 0;
    let mut hits = vec![];
    let mut check = |name: &'static str, op: &dyn Fn(&Grid) -> Option<Grid>| {
        n += 1;
        if xs.iter().zip(ys).all(|(x, y)| op(x).as_ref() == Some(y)) {
            if let Some(z) = op(test) {
                if !hits.iter().any(|(k, g)| *k == name && *g == z) {
                    hits.push((name, z))
                }
            }
        }
    };
    for flag in [false, true] {
        check("progression", &|g| sequence(g, flag));
        check("extend_border", &|g| extend_border(g, flag));
        check("frame_legend", &|g| frame(g, flag as usize));
        check("ordinal_lines", &|g| rank_lines(g, flag));
    }
    for wall in 1..10 {
        if xs.iter().all(|x| x.iter().flatten().any(|&c| c == wall)) {
            check("seeded_flood", &|g| flood(g, wall));
        }
    }
    if adds.len() == 1 {
        let c = *adds.first().unwrap();
        for diag in [false, true] {
            check("fill_extent", &|g| box_fill(g, diag, c));
            check("internal_gaps", &|g| gaps(g, c, diag, false));
        }
        check("internal_gaps", &|g| gaps(g, c, false, true));
        check("clear_diagonals", &|g| clear_diagonals(g, c));
    }
    (n, hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn editable_role_can_differ_from_border() {
        let x = vec![
            vec![0, 0, 0, 0, 0],
            vec![0, 1, 6, 6, 0],
            vec![0, 0, 0, 0, 0],
        ];
        let y = vec![
            vec![0, 0, 0, 0, 0],
            vec![0, 1, 1, 1, 0],
            vec![0, 0, 0, 0, 0],
        ];
        let test = vec![vec![0, 3, 6, 0, 6, 4, 0]];
        let expected = vec![vec![0, 3, 3, 0, 4, 4, 0]];
        let (_, hits) = learn(&[x], &[y], &test);
        assert!(hits.contains(&("seeded_flood", expected)));
    }
    #[test]
    fn freeze_input_and_reject_overwrites() {
        let g = vec![vec![2, 8, 0, 0, 0, 0, 0, 0]];
        assert_eq!(sequence(&g, true).unwrap()[0], vec![2, 8, 0, 2, 0, 0, 8, 0]);
        assert!(learn(&[g.clone()], &[vec![vec![1; 8]]], &g).1.is_empty());
    }
    #[test]
    fn barriers_prevent_bleeding() {
        let g = vec![vec![2, 0, 4, 0, 7], vec![0, 0, 4, 0, 0]];
        assert_eq!(flood(&g, 4).unwrap()[1], vec![2, 2, 4, 7, 7]);
        let conflict = vec![vec![1, 0, 3]];
        assert_eq!(flood(&conflict, 4), Some(conflict));
    }
    #[test]
    fn narrow_grids_do_not_wrap() {
        let g = vec![vec![0], vec![1], vec![0]];
        assert!(clear_diagonals(&g, 3).is_none());
        assert!(frame(&g, 0).is_none());
        assert!(extend_border(&vec![vec![1, 2, 3, 0]], false).is_none());
    }
}

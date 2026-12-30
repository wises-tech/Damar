//! Transfer motifs between regions with corresponding local coordinates.
use super::*;
fn tr(g: &Grid) -> Grid {
    (0..g[0].len())
        .map(|j| g.iter().map(|r| r[j]).collect())
        .collect()
}
fn badge(g: &Grid) -> Option<Grid> {
    let groups = parts(g, false, false, 0);
    let boxes = groups
        .iter()
        .filter(|p| p.len() >= 4)
        .map(|p| topology::anatomy(p))
        .collect::<Vec<_>>();
    let mut z = g.clone();
    for &(t, l, b, r, _, _) in &boxes {
        if b <= t + 1 || r <= l + 1 {
            continue;
        }
        for &(i, j, y, x, _, _) in &boxes {
            if y - i == b - t && x - j == r - l && g[i][j] == g[t][l] && g[i][j] != 0 {
                for a in 1..b - t {
                    for d in 1..r - l {
                        if g[i + a][j + d] != 0 {
                            z[t + a][l + d] = g[i + a][j + d]
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn fold(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        if g[p[0].0][p[0].1] != c {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let horizontal =
            p.iter().filter(|&&(i, _)| i == t).count() < p.iter().filter(|&&(_, j)| j == l).count();
        for i in t + 1..b {
            for j in l + 1..r {
                if g[i][j] == 0 {
                    z[i][j] = if horizontal {
                        g[t + b - i][j]
                    } else {
                        g[i][l + r - j]
                    }
                }
            }
        }
    }
    Some(z)
}
fn lattice(g: &Grid, base: u8) -> Option<Grid> {
    let f = counts(g);
    let c = (1..10).find(|&v| f[v] == 1)? as u8;
    let i = g.iter().position(|r| r.contains(&c))?;
    let j = g[i].iter().position(|&v| v == c)?;
    let mut z = g.clone();
    for y in (i % 2..g.len()).step_by(2) {
        for x in (j % 2..g[0].len()).step_by(2) {
            if g[y][x] == base {
                z[y][x] = c
            }
        }
    }
    Some(z)
}
fn paste(grid: &Grid) -> Option<Grid> {
    let mut m = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    let f = counts(grid);
    m.swap(0, (0..10).max_by_key(|&v| f[v])?);
    let g = &paint(grid.clone(), &m);
    let mut groups = parts(g, false, false, 0);
    if groups.len() != 2 {
        return None;
    }
    let mut z = g.clone();
    if groups[0]
        .iter()
        .all(|&(i, j)| g[i][j] == g[groups[0][0].0][groups[0][0].1])
    {
        groups.reverse()
    }
    let (t, l, b, r, _, _) = topology::anatomy(&groups[0]);
    let (a, d, e, f, _, _) = topology::anatomy(&groups[1]);
    if e - a != b - t || f - d != r - l {
        return None;
    }
    for i in a..=e {
        for j in d..=f {
            z[i][j] = g[t + i - a][l + f - j]
        }
    }
    Some(paint(z, &m))
}
fn wall_fill(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        if g[p[0].0][p[0].1] != c || p.len() < 2 {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if r != l {
            return None;
        }
        let mut key = None;
        for i in t..=b {
            for j in 0..l {
                let x = 2 * l - j;
                if x >= g[0].len() {
                    continue;
                }
                if g[i][j] != 0 && g[i][x] != 0 {
                    key = Some((g[i][j], g[i][x]))
                }
            }
        }
        let (a, d) = key?;
        for i in t..=b {
            for j in 0..l {
                let x = 2 * l - j;
                if x >= g[0].len() {
                    continue;
                }
                if g[i][j] == a && g[i][x] == 0 {
                    z[i][x] = d
                }
                if g[i][x] == d && g[i][j] == 0 {
                    z[i][j] = a
                }
            }
        }
    }
    Some(z)
}
fn row_word(g: &Grid) -> Option<Grid> {
    let mut groups = parts(g, true, true, 0);
    groups.sort_by_key(Vec::len);
    let p = groups.pop()?;
    if p.len() < 3 || groups.len() < 2 || groups.iter().any(|q| q.len() != 1) {
        return None;
    }
    let mut keys = groups.iter().map(|q| q[0]).collect::<Vec<_>>();
    keys.sort();
    if keys.iter().any(|q| q.0 != keys[0].0) {
        return None;
    }
    let c = g[p[0].0][p[0].1];
    let (_, l, _, r, _, _) = topology::anatomy(&p);
    if g[keys[0].0][keys[0].1] != c {
        keys.reverse()
    }
    if g[keys[0].0][keys[0].1] != c {
        return None;
    }
    let mut z = g.clone();
    for (k, &(i, j)) in keys.iter().enumerate().skip(1) {
        let shift = k * (r - l) + keys[0].1.abs_diff(j);
        for &(a, d) in &p {
            let x = if j < keys[0].1 {
                d.checked_sub(shift)?
            } else {
                d + shift
            };
            *z[a].get_mut(x)? = g[i][j]
        }
    }
    Some(z)
}
fn boundary(g: &Grid, c: u8, a: u8, b: u8) -> Option<Grid> {
    let h = g.len();
    let w = g[0].len();
    let mut z = g.clone();
    let mut seen = vec![vec![false; w]; h];
    let mut q = vec![];
    for i in 0..h {
        for j in 0..w {
            if (i == 0 || j == 0 || i + 1 == h || j + 1 == w) && g[i][j] != c {
                seen[i][j] = true;
                q.push((i, j))
            }
        }
    }
    while let Some((i, j)) = q.pop() {
        for (y, x) in [
            (i + 1, j),
            (i.wrapping_sub(1), j),
            (i, j + 1),
            (i, j.wrapping_sub(1)),
        ] {
            if y < h && x < w && !seen[y][x] && g[y][x] != c {
                seen[y][x] = true;
                q.push((y, x))
            }
        }
    }
    for p in parts(g, false, true, 0) {
        if g[p[0].0][p[0].1] != c || p.len() < 4 {
            continue;
        }
        let (t, l, bottom, right, _, _) = topology::anatomy(&p);
        let mut closed = false;
        let mut border = vec![];
        for (i, j) in p {
            for y in i.saturating_sub(1)..=(i + 1).min(h - 1) {
                for x in j.saturating_sub(1)..=(j + 1).min(w - 1) {
                    if g[y][x] == 0 {
                        border.push((y, x));
                        closed |= !seen[y][x]
                    }
                }
            }
        }
        if closed {
            for i in [t, bottom] {
                for j in [l, right] {
                    if t < bottom
                        && l < right
                        && g[i][j] == 0
                        && g[if i == t { i + 1 } else { i - 1 }][j] == c
                        && g[i][if j == l { j + 1 } else { j - 1 }] == c
                    {
                        if let Some((a, b)) = i
                            .checked_add_signed(if i == t { -1 } else { 1 })
                            .zip(j.checked_add_signed(if j == l { -1 } else { 1 }))
                        {
                            if a < h && b < w && g[a][b] == 0 {
                                border.push((a, b))
                            }
                        }
                    }
                }
            }
            for (y, x) in border {
                z[y][x] = if seen[y][x] { a } else { b }
            }
        }
    }
    Some(z)
}
fn vote(g: &Grid, base: u8) -> Option<Grid> {
    let mut f = counts(g);
    f[base as usize] = 0;
    let wall = (0..10).max_by_key(|&c| f[c])? as u8;
    let (h, w) = (g.len(), g[0].len());
    let mut z = g.clone();
    for i in 0..h {
        for j in 0..w {
            if z[i][j] != base {
                continue;
            }
            if wall == base {
                return None;
            }
            let mut q = vec![(i, j)];
            let mut k = 0;
            z[i][j] = wall;
            let mut scores = [0; 10];
            while k < q.len() {
                let (y, x) = q[k];
                k += 1;
                for (a, b) in [
                    (y + 1, x),
                    (y.wrapping_sub(1), x),
                    (y, x + 1),
                    (y, x.wrapping_sub(1)),
                ] {
                    if a >= h || b >= w {
                        continue;
                    }
                    if g[a][b] == base {
                        if z[a][b] == base {
                            z[a][b] = wall;
                            q.push((a, b))
                        }
                    } else if g[a][b] != wall {
                        scores[g[a][b] as usize] += 1
                    }
                }
            }
            let c = (0..10).max_by_key(|&v| scores[v])?;
            if scores[c] == 0 {
                return None;
            }
            for (a, b) in q {
                z[a][b] = c as u8
            }
        }
    }
    Some(z)
}
pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut hits = vec![];
    let mut trials = 0;
    let mut fit = |name, op: &dyn Fn(&Grid) -> Option<Grid>| {
        trials += 1;
        if xs.iter().zip(ys).all(|(x, y)| op(x).as_ref() == Some(y)) {
            if let Some(z) = op(test) {
                if !hits.iter().any(|(_, v)| *v == z) {
                    hits.push((name, z))
                }
            }
        }
    };

    fit("badge_copy", &badge);
    fit("hole_reflection", &paste);
    for base in 0..10 {
        fit("seed_lattice", &|g| lattice(g, base))
    }
    fit("symbol_interval", &|g| {
        row_word(g).or_else(|| row_word(&tr(g)).map(|z| tr(&z)))
    });
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for base in 0..10 {
        if f[base] > h[base] {
            fit("region_vote", &|g| vote(g, base as u8))
        }
    }
    for c in 1..10 {
        if f[c] == 0 {
            continue;
        }
        fit("axis_arms", &|g| fold(g, c as u8));
        fit("axis_colors", &|g| wall_fill(g, c as u8));
        for a in 1..10 {
            if h[a] <= f[a] {
                continue;
            }
            for b in 1..10 {
                if a != b && h[b] > f[b] && f[a] == 0 && f[b] == 0 {
                    fit("closed_borders", &|g| {
                        boundary(g, c as u8, a as u8, b as u8)
                    })
                }
            }
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn label_majority_excludes_the_wall() {
        let x = vec![vec![4, 7, 4, 4], vec![7, 0, 0, 5], vec![4, 4, 4, 4]];
        assert_eq!(vote(&x, 0).unwrap()[1], vec![7, 7, 7, 5]);
        assert!(vote(&vec![vec![0; 4]; 4], 0).is_none());
    }
    #[test]
    fn open_outline_does_not_create_two_regions() {
        let mut x = vec![vec![0; 5]; 5];
        for j in 1..4 {
            x[1][j] = 1;
            x[3][j] = 1
        }
        x[2][1] = 1;
        assert_eq!(boundary(&x, 1, 7, 3), Some(x.clone()));
        x[2][3] = 1;
        let y = boundary(&x, 1, 7, 3).unwrap();
        assert_eq!((y[0][0], y[2][2]), (7, 3));
    }
}

//! Composition of local patterns, repeated stamps, and drawing instructions.
use super::*;
fn edges(g: &Grid) -> Option<Grid> {
    let cells = parts(g, true, false, 0)
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
    if cells.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&cells);
    let h = b - t + 1;
    let w = r - l + 1;
    let n = h + 2 * w;
    if n > 30 {
        return None;
    }
    let mut z = vec![vec![0; n]; n];
    for (y, x) in cells {
        let (i, j) = (y - t, x - l);
        let c = g[y][x];
        z[w + i][j] = c;
        z[w + i][n - 1 - j] = c;
        z[j][w + h - 1 - i] = c;
        z[n - 1 - j][w + i] = c
    }
    Some(z)
}
fn stencil(g: &Grid) -> Option<Grid> {
    let n = g.len();
    if n != g[0].len() || n * (n + 2) > 30 {
        return None;
    }
    let mut z = vec![vec![0; n * (n + 2)]; n * (n + 2)];
    for (i, row) in g.iter().enumerate() {
        for (j, &c) in row.iter().enumerate() {
            if c == 0 {
                continue;
            }
            let a = (i + 1) * n;
            let b = (j + 1) * n;
            for r in &mut z[a..a + n] {
                r[b..b + n].fill(c)
            }
            for (y, x) in [(a - n, b), (a + n, b), (a, b - n), (a, b + n)] {
                if y == 0 || x == 0 || y + n == z.len() || x + n == z.len() {
                    for (k, line) in g.iter().enumerate() {
                        z[y + k][x..x + n].copy_from_slice(line)
                    }
                }
            }
        }
    }
    Some(z)
}
fn spiral(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    if h > 10 || w > 10 {
        return None;
    }
    let mut p = vec![];
    for (y, row) in g.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if c != 0 {
                p.push((4 * y as i32, 4 * x as i32, c))
            }
        }
    }
    if p.len() != 1 {
        return None;
    }
    let (mut y, mut x, c) = p[0];
    let mut z = vec![vec![0; 3 * w]; 3 * h];
    *z.get_mut(y as usize)?.get_mut(x as usize)? = c;
    for i in 0..6 * h.max(w) {
        let (dy, dx) = [(-1, 0), (0, 1), (1, 0), (0, -1)][i % 4];
        for _ in 0..2 * (i / 2 + 1) {
            y += dy;
            x += dx;
            if let Some(cell) = z.get_mut(y as usize).and_then(|r| r.get_mut(x as usize)) {
                *cell = c
            }
        }
    }
    Some(z)
}
fn rays(g: &Grid, c: u8) -> Option<Grid> {
    let n = g[0].len();
    if g.len() != 1 {
        return None;
    }
    let x = g[0].iter().position(|&v| v != 0)?;
    let mut z = vec![vec![0; n]; n];
    for i in 0..n {
        for j in 0..n {
            if j.abs_diff(x) == i {
                z[i][j] = g[0][x]
            } else if j + i > x && j < x + i && (j + 4 * n - i) % 4 == x % 4 {
                z[i][j] = c
            }
        }
    }
    Some(z)
}
fn equalize(g: &Grid, n: usize) -> Option<Grid> {
    let c = *g.iter().flatten().find(|&&v| v != 0)?;
    let total = counts(g)[c as usize];
    if total % 4 != 0 || total > 4 * n * n || n == 0 || 2 * n + 1 > 30 {
        return None;
    }
    let mut z = vec![vec![0; 2 * n + 1]; 2 * n + 1];
    for k in 0..total / 4 {
        for i in [0, n + 1] {
            for j in [0, n + 1] {
                z[i + n - 1 - k / n][j + n - 1 - k % n] = c
            }
        }
    }
    Some(z)
}
fn glyph(g: &Grid) -> Option<(usize, Grid)> {
    let (h, w) = (g.len(), g[0].len());
    if h < 3 || w < 7 || w % 2 == 0 {
        return None;
    }
    let n = w / 2 - 1;
    if h != n + 2 {
        return None;
    }
    let key = g[1..=n].iter().map(|r| r[1..=n].to_vec()).collect::<Grid>();
    let lead = key[0].iter().filter(|&&v| v != 0).count();
    let feature = if lead == n {
        0
    } else if key[0][0] != 0 {
        1
    } else {
        2
    };
    Some((
        feature,
        g[1..=n]
            .iter()
            .map(|r| r[w / 2 + 1..w - 1].to_vec())
            .collect(),
    ))
}
fn symbol(g: &Grid, scale: usize) -> Option<Grid> {
    let w = g[0].len();
    if g.len() != 2 * w + 1
        || w % scale != 0
        || w * (w / scale) > 30
        || !g[w].iter().all(|&v| v == g[w][0])
    {
        return None;
    }
    let n = w / scale;
    let mut z = vec![vec![0; w * n]; w * n];
    for i in 0..w {
        for j in 0..w {
            if g[w + 1 + i][j] != 0 {
                for a in 0..n {
                    for b in 0..n {
                        z[i * n + a][j * n + b] = g[a * scale][b * scale]
                    }
                }
            }
        }
    }
    Some(z)
}
fn copies(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, true, true, 0);
    cells.sort_by_key(Vec::len);
    let p = cells.pop()?;
    if p.len() < 2 || cells.is_empty() || cells.iter().any(|a| a.len() != 1) {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    let n = (b - t + 1).max(r - l + 1);
    if n * cells.len() > 30 {
        return None;
    }
    let mut z = vec![vec![0; n * cells.len()]; n];
    for (y, x) in p {
        for j in 0..cells.len() {
            z[n - 1 - (b - y)][j * n + x - l] = g[y][x]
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
    for k in 1..=4 {
        fit("scaled_symbol", &|g| symbol(g, k))
    }
    fit("repeat_by_count", &copies);
    fit("radial_stamps", &edges);
    fit("border_stamps", &stencil);
    fit("seed_spiral", &spiral);
    let mut colors = [None; 3];
    for (x, y) in xs.iter().zip(ys) {
        if let Some((k, _)) = glyph(x) {
            colors[k] = y.iter().flatten().copied().find(|&c| c != 0)
        }
    }
    fit("glyph_role", &|g| {
        let (k, mut z) = glyph(g)?;
        for v in z.iter_mut().flatten() {
            if *v != 0 {
                *v = colors[k]?
            }
        }
        Some(z)
    });
    let n = ys[0].len() / 2;
    fit("equal_quarters", &|g| equalize(g, n));
    for c in 1..10 {
        fit("ray_trail", &|g| rays(g, c))
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn equal_quarters_conserves_mass() {
        let g = vec![vec![3, 3, 3]; 4];
        let z = equalize(&g, 2).unwrap();
        assert_eq!(counts(&z)[3], 12);
        assert_eq!(z[2], vec![0; 5]);
        assert!(equalize(&vec![vec![3; 7]], 2).is_none());
    }
    #[test]
    fn small_stencil_scales() {
        let g = vec![vec![1, 1], vec![1, 1], vec![5, 5], vec![3, 0], vec![0, 3]];
        assert_eq!(symbol(&g, 2), Some(vec![vec![1, 0], vec![0, 1]]));
    }
    #[test]
    fn stamp_rotation_preserves_ink() {
        let g = vec![vec![1, 1, 0, 0], vec![1, 0, 0, 0]];
        let z = edges(&g).unwrap();
        assert_eq!(counts(&z)[1], 12);
        assert!(spiral(&g).is_none());
    }
}

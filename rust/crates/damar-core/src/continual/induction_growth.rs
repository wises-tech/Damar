//! Learn expansion factors, tile annotations and periodic continuation.
use super::*;

fn resize(g: &Grid, h: usize, w: usize) -> Option<Grid> {
    if h > 30 || w > 30 {
        return None;
    }
    Some(
        (0..h)
            .map(|i| {
                (0..w)
                    .map(|j| g[i * g.len() / h][j * g[0].len() / w])
                    .collect()
            })
            .collect(),
    )
}

fn mirror_negative(g: &Grid, c: u8) -> Option<Grid> {
    let w = g[0].len();
    if w > 15 {
        return None;
    }
    let mut z = vec![];
    let score = |j: usize| g.iter().filter(|r| r[j] != 0).count();
    let right = score(w - 1) > score(0);
    for row in g {
        let neg = row.iter().rev().map(|&x| if x == 0 { c } else { 0 });
        z.push(if right {
            row.iter().copied().chain(neg).collect()
        } else {
            neg.chain(row.iter().copied()).collect()
        });
    }
    Some(z)
}
fn expand(g: &Grid, k: usize, c: u8) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let s = if k == 0 { 3 } else { 2 };
    if h * s > 30 || w * s > 30 {
        return None;
    }
    let mut z = vec![vec![0; w * s]; h * s];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == 0 {
                continue;
            }
            match k {
                0 => {
                    for a in 0..s {
                        for b in 0..s {
                            z[a * h + i][b * w + j] = v;
                            let (r, q) = ((i + h - 1) % h, (j + w - 1) % w);
                            if g[r][q] == 0 {
                                z[a * h + r][b * w + q] = c
                            }
                        }
                    }
                }
                1 => {
                    for a in 0..s {
                        for b in 0..s {
                            z[s * i + a][s * j + b] = v
                        }
                    }
                    for y in 0..h {
                        if let Some(x) = j.checked_add_signed(y as isize - i as isize) {
                            if x < w && g[y][x] == 0 {
                                for a in 0..s {
                                    z[s * y + a][s * x + a] = c
                                }
                            }
                        }
                    }
                }
                _ => {
                    for a in 0..s {
                        z[a * h + i][a * w + j] = v;
                        if i + 2 < h && g[i + 1][j] == 0 && g[i + 2][j] == v {
                            z[a * h + i + 1].fill(c)
                        }
                    }
                }
            }
        }
    }
    Some(z)
}

fn extend(g: &Grid) -> Option<Grid> {
    let n = g.len();
    if n != g[0].len() || n > 15 {
        return None;
    }
    let back = g[0][0] == 0 && g[0][n - 1] != 0;
    let mut g = g.clone();
    if back {
        for row in &mut g {
            row.reverse()
        }
    }
    let d = (1..=n / 2).find(|&d| (d..n).all(|i| (d..n).all(|j| g[i][j] == g[i - d][j - d])))?;
    let mut z = vec![vec![0; 2 * n]; 2 * n];
    for i in 0..2 * n {
        for j in 0..2 * n {
            if i < n && j < n {
                z[i][j] = g[i][j]
            } else if i >= d && j >= d {
                z[i][j] = z[i - d][j - d]
            }
        }
    }
    if back {
        for row in &mut z {
            row.reverse()
        }
    }
    Some(z)
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut hits = vec![];
    let mut trials = 0;
    if !xs
        .iter()
        .zip(ys)
        .all(|(x, y)| x.len() <= y.len() && x[0].len() <= y[0].len())
    {
        return (0, hits);
    }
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
    fit("palette_scale", &|g| {
        let n = counts(g).iter().filter(|&&x| x > 0).count();
        resize(g, n * g.len(), n * g[0].len())
    });
    fit("center_sample", &|g| {
        let (h, w) = (2 * g.len() - 1, 2 * g[0].len() - 1);
        let mut z = resize(g, h, w)?;
        for i in 0..h {
            for j in 0..w {
                z[i][j] = g[(2 * i + 1) * g.len() / (2 * h)][(2 * j + 1) * g[0].len() / (2 * w)]
            }
        }
        Some(z)
    });
    fit("diagonal_period", &extend);
    let (h, w) = (ys[0].len(), ys[0][0].len());
    if ys.iter().all(|g| g.len() == h && g[0].len() == w) {
        fit("grid_spacing", &|g| {
            let c = g[0][0];
            if !g.iter().flatten().all(|&v| v == c) {
                return None;
            }
            Some(
                (0..h)
                    .map(|i| {
                        (0..w)
                            .map(|j| {
                                if (i + 1) % (g.len() + 1) == 0 || (j + 1) % (g[0].len() + 1) == 0 {
                                    c
                                } else {
                                    0
                                }
                            })
                            .collect()
                    })
                    .collect(),
            )
        })
    }
    for c in 1..10 {
        if !ys[0].iter().flatten().any(|&v| v == c) {
            continue;
        }
        fit("negative_reflection", &|g| mirror_negative(g, c));
        for k in 0..3 {
            fit("annotated_tiles", &|g| expand(g, k, c))
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unseen_palette_size() {
        let xs = vec![vec![vec![1, 2]], vec![vec![1, 2, 3]]];
        let ys = vec![resize(&xs[0], 2, 4).unwrap(), resize(&xs[1], 3, 9).unwrap()];
        let g = vec![vec![2, 3, 4, 5]];
        assert!(learn(&xs, &ys, &g)
            .1
            .contains(&("palette_scale", resize(&g, 4, 16).unwrap())));
        assert!(learn(&xs, &ys, &vec![vec![2, 3, 4, 5, 6, 7]]).1.is_empty());
    }
    #[test]
    fn diagonal_period_preserves_direction() {
        let g = vec![
            vec![0, 0, 0, 2],
            vec![0, 0, 4, 0],
            vec![0, 2, 0, 0],
            vec![4, 0, 0, 0],
        ];
        let z = extend(&g).unwrap();
        for i in 0..8 {
            assert_eq!(z[i][7 - i], if i % 2 == 0 { 2 } else { 4 })
        }
    }
}

//! Transport signals across barriers and nested surfaces.
use super::*;
fn rings(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if p.len() != (b - t + 1) * (r - l + 1) {
            return None;
        }
        for (i, j) in p {
            let d = (i - t).min(b - i).min(j - l).min(r - j);
            let mut layers = vec![];
            let mut at = 0;
            for k in 0..=(b - t).min(r - l) / 2 {
                let c = g[t + k][l + k];
                if layers.last() != Some(&c) {
                    layers.push(c)
                }
                if k == d {
                    at = layers.len() - 1
                }
            }
            z[i][j] = layers[layers.len() - 1 - at]
        }
    }
    Some(z)
}
fn rise(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for mut j in 0..g[0].len() {
        if g.last()?[j] != c {
            continue;
        }
        for i in (1..g.len()).rev() {
            while g[i - 1][j] != 0 && j + 1 < g[0].len() && g[i][j + 1] == 0 {
                j += 1;
                z[i][j] = c
            }
            if g[i - 1][j] != 0 {
                break;
            }
            z[i - 1][j] = c;
        }
    }
    Some(z)
}
fn spread(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut queue = vec![];
    for i in 0..g.len() {
        if g[i][0] == c {
            queue.push((i, 0, g[0].len() - 1))
        }
    }
    let mut visited = std::collections::HashSet::new();
    while let Some((i, j, end)) = queue.pop() {
        if !visited.insert((i, j, end)) {
            continue;
        }
        for b in j..=end {
            if g[i][b] != 0 && g[i][b] != c {
                if b == 0 {
                    break;
                }
                if b < end
                    && b + 1 < g[0].len()
                    && i > 0
                    && i + 1 < g.len()
                    && g[i - 1][b + 1] != 0
                    && g[i + 1][b + 1] != 0
                {
                    for a in [i - 1, i + 1] {
                        queue.push((a, b + 2, (b + 4).min(g[0].len() - 1)))
                    }
                }
                for a in [i.wrapping_sub(1), i + 1] {
                    if a >= g.len() || g[a][b - 1] != 0 {
                        continue;
                    }
                    queue.push((a, b - 1, (b + 1).min(g[0].len() - 1)));
                    if b + 1 < g[0].len() && g[a][b + 1] == 0 && g[i][b + 1] == 0 {
                        queue.push((
                            i,
                            b + 1,
                            if end == b {
                                (b + 1
                                    + usize::from(
                                        (i > 0 && g[i - 1][b + 1] != 0)
                                            || (i + 1 < g.len() && g[i + 1][b + 1] != 0),
                                    ))
                                .min(g[0].len() - 1)
                            } else {
                                end
                            },
                        ))
                    }
                }
                break;
            }
            z[i][b] = c;
        }
    }
    Some(z)
}
fn cascade(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let w = g[0].len();
    let mut xs: Vec<_> = (0..w).filter(|&j| g[0][j] == c).collect();
    if xs.len() != 1 {
        return None;
    }
    for i in 1..g.len() {
        if g[i].iter().all(|&v| v == 0) {
            for &x in &xs {
                z[i][x] = c
            }
            continue;
        }
        let mut ys = vec![];
        for &x in &xs {
            if g[i][x] == 0 {
                ys.push(x);
                continue;
            }
            for d in [-1isize, 1] {
                let mut j = x as isize + d;
                while (0..w as isize).contains(&j) {
                    z[i - 1][j as usize] = c;
                    if g[i][j as usize] == 0 {
                        ys.push(j as usize);
                        break;
                    }
                    j += d;
                }
            }
        }
        ys.sort_unstable();
        ys.dedup();
        xs = ys;
        for &x in &xs {
            z[i][x] = c
        }
    }
    Some(z)
}
fn side(g: &Grid, c: u8, rev: bool) -> Option<Grid> {
    let trans = |g: &Grid| -> Grid {
        (0..g[0].len())
            .map(|j| g.iter().map(|r| r[j]).collect())
            .collect()
    };
    let mut x = trans(g);
    if rev {
        x.reverse()
    }
    let mut z = cascade(&x, c)?;
    if rev {
        z.reverse()
    }
    Some(trans(&z))
}
fn cone(g: &Grid, k: u8, ink: u8) -> Option<Grid> {
    let p = parts(g, false, true, 0)
        .into_iter()
        .find(|p| g[p[0].0][p[0].1] == k)?;
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    let mut z = g.clone();
    let vertical = g
        .iter()
        .skip(1)
        .take(g.len().saturating_sub(2))
        .any(|r| r.iter().all(|&c| c == 0));
    for (i, row) in z.iter_mut().enumerate() {
        for (j, v) in row.iter_mut().enumerate() {
            let y = t.saturating_sub(i) + i.saturating_sub(b);
            let x = l.saturating_sub(j) + j.saturating_sub(r);
            let (along, across, n, m) = if vertical {
                (x, y, r - l + 1, b - t + 2)
            } else {
                (y, x, b - t + 1, r - l + 2)
            };
            if *v != 0 && across > 0 && (across + m - 1) / m <= (along + n - 1) / n {
                *v = ink
            }
        }
    }
    Some(z)
}
pub(super) fn pattern(
    g: &Grid,
    c: u8,
    key: u8,
    negative: bool,
    exact: bool,
    mirror: bool,
    consume: bool,
) -> Option<Grid> {
    let mut z = g.clone();
    let p: Vec<_> = g
        .iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v == c).then_some((i, j)))
        })
        .collect();
    if p.len() < 3 || p.len() > 16 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    let mut mask: Vec<Vec<bool>> = (t..=b)
        .map(|i| (l..=r).map(|j| g[i][j] == c).collect())
        .collect();
    for k in 0..if mirror { 8 } else { 4 } {
        if k == 4 {
            mask.reverse()
        }
        let h = mask.len();
        let w = mask[0].len();
        for a in h..=g.len() + if negative { h - 1 } else { 0 } {
            for d in w..=g[0].len() + if negative { w - 1 } else { 0 } {
                if (0..h).all(|i| {
                    (0..w).all(|j| {
                        let source = if consume { &z } else { g };
                        let Some(&v) = source.get(a - h + i).and_then(|r| r.get(d - w + j)) else {
                            return mask[i][j];
                        };
                        if mask[i][j] != negative {
                            v == key
                        } else {
                            !exact || v != key
                        }
                    })
                }) {
                    for i in 0..h {
                        for j in 0..w {
                            if mask[i][j] {
                                if let Some(x) =
                                    z.get_mut(a - h + i).and_then(|r| r.get_mut(d - w + j))
                                {
                                    *x = c
                                }
                            }
                        }
                    }
                }
            }
        }
        mask = (0..w)
            .map(|j| (0..h).rev().map(|i| mask[i][j]).collect())
            .collect()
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

    fit("invert_nesting", &rings);
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for k in 1..10 {
        let c = k as u8;
        if h[k] > f[k] {
            for j in 1..10 {
                if f[j] > 0 && f[j] == h[j] {
                    fit("striped_cone", &|g| cone(g, j as u8, c))
                }
                if j != k && f[j] > 0 && f[k] >= 3 {
                    for neg in [false, true] {
                        for strict in [false, true] {
                            for mirror in [false, true] {
                                fit(if neg { "negative_mask" } else { "rotated_key" }, &|g| {
                                    pattern(g, c, j as u8, neg, strict, mirror, false)
                                })
                            }
                        }
                    }
                }
            }
        }
        if f[k] > 0 && h[k] > f[k] {
            fit("right_detour", &|g| rise(g, c));
            fit("forward_halo", &|g| spread(g, c));
            fit("gate_flow", &|g| {
                if g[0].contains(&c) {
                    cascade(g, c)
                } else {
                    side(g, c, g.iter().any(|r| r.last() == Some(&c)))
                }
            });
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested_rings_keep_layer_widths() {
        let x = vec![vec![7, 7, 7, 7], vec![7, 1, 1, 7], vec![7, 7, 7, 7]];
        let y = rings(&x).unwrap();
        assert_eq!(y[1], vec![1, 7, 7, 1]);
        assert_eq!(rings(&y), Some(x));
    }
    #[test]
    fn fork_passes_nearest_openings() {
        let g = vec![
            vec![0, 0, 4, 0, 0],
            vec![0; 5],
            vec![9, 0, 9, 0, 9],
            vec![0; 5],
        ];
        assert_eq!(cascade(&g, 4).unwrap()[3], vec![0, 4, 0, 4, 0]);
    }
    #[test]
    fn blocked_flow_stops_at_edge() {
        let g = vec![vec![9, 9], vec![0, 3]];
        assert_eq!(rise(&g, 3), Some(g));
    }
}

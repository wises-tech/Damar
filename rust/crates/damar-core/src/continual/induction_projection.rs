//! Infer ways of extending outlines, strokes and rays through a scene.
use super::*;
fn tr(g: &Grid) -> Grid {
    (0..g[0].len())
        .map(|j| g.iter().map(|r| r[j]).collect())
        .collect()
}
fn drain(g: &Grid) -> Option<Grid> {
    let k = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    if k != 0 && k + 1 != g.len() {
        return None;
    }
    let mut z = g.clone();
    let mut prev = vec![0; g[0].len()];
    for a in 0..g.len() - 1 {
        let i = if k == 0 { g.len() - 1 - a } else { a };
        for (j, c) in z[i].iter_mut().enumerate() {
            if *c == 0 {
                *c = prev[j]
            } else {
                prev[j] = *c
            }
        }
    }
    Some(z)
}
fn near_border(g: &Grid) -> Option<Grid> {
    let h = g.len();
    if h < 3 {
        return None;
    }
    if [0, h - 1]
        .iter()
        .any(|&i| g[i][0] == 0 || g[i].iter().any(|&v| v != g[i][0]))
    {
        return None;
    }
    let mut z = g.clone();
    for i in 1..h - 1 {
        for (j, &c) in g[i].iter().enumerate() {
            if c != 0 {
                if i * 2 < h {
                    z[i - 1][j] = g[0][j]
                } else {
                    z[i + 1][j] = g[h - 1][j]
                }
            }
        }
    }
    Some(z)
}
fn wall(g: &Grid, left: u8, right: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut x = g[0].iter().position(|&c| c != 0)?;
    let c = g[0][x];
    for i in 1..g.len() {
        if g[i][x] != 0 {
            let target = g[i][x];
            let d = if target == left {
                -1
            } else if target == right {
                1
            } else {
                return None;
            };
            while g[i][x] != 0 {
                x = x.checked_add_signed(d)?;
                if x >= g[0].len() || g[i - 1][x] != 0 {
                    return None;
                }
                z[i - 1][x] = c
            }
        }
        z[i][x] = c
    }
    Some(z)
}
fn shells(g: &Grid, c: u8, min_center: usize) -> Option<Grid> {
    let p = parts(g, false, false, 0);
    if p.len() != 1 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&p[0]);
    if b <= t + 2 || r <= l + 2 {
        return None;
    }
    let mut z = g.clone();
    for i in t..=b {
        for j in l..=r {
            let d = (i - t).min(b - i).min(j - l).min(r - j);
            if d * 2 == b - t && d * 2 == r - l && d % 4 == 0 && d < min_center {
                continue;
            }
            z[i][j] = match d % 4 {
                0 | 2 => g[t][l],
                1 => c,
                _ => 0,
            }
        }
    }
    Some(z)
}
fn bounding(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut groups = parts(g, false, true, 0);
    let singles = groups
        .iter()
        .filter(|p| p.len() == 1)
        .map(|p| p[0])
        .collect::<Vec<_>>();
    groups.retain(|p| p.len() > 1);
    for (y, x) in singles {
        let p = groups.iter_mut().find(|p| {
            p.iter()
                .any(|&(i, j)| i.abs_diff(y) <= 1 && j.abs_diff(x) <= 1)
        })?;
        p.push((y, x))
    }
    for p in groups {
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
fn outer(g: &Grid) -> Option<Grid> {
    let p = parts(g, false, false, 0);
    if p.len() != 1 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&p[0]);
    let core = parts(g, false, true, 0)
        .into_iter()
        .find(|p| p.iter().all(|&(i, j)| i > t && i < b && j > l && j < r))?;
    let (a, d, e, f, _, _) = topology::anatomy(&core);
    let thick = (e - a + 1)
        .min(f - d + 1)
        .min(t)
        .min(l)
        .min(g.len() - 1 - b)
        .min(g[0].len() - 1 - r);
    let (dy, dx) = (thick, thick);
    let mut z = g.clone();
    for i in t.saturating_sub(dy)..=(b + dy).min(g.len() - 1) {
        for j in l.saturating_sub(dx)..=(r + dx).min(g[0].len() - 1) {
            if g[i][j] == 0 {
                z[i][j] = g[a][d]
            }
        }
    }
    Some(z)
}
fn aperture(g: &Grid, edge_only: bool) -> Option<Grid> {
    let mut z = g.clone();
    for j in 1..g[0].len().saturating_sub(1) {
        let mut ink = 0;
        for i in (0..g.len()).rev() {
            if g[i][j] != 0 {
                if (!edge_only || i + 1 == g.len()) && g[i][j - 1] == 0 && g[i][j + 1] == 0 {
                    ink = g[i][j]
                }
                continue;
            }
            if ink == 0 {
                continue;
            }
            if g[i][j - 1] != 0 && g[i][j - 1] == g[i][j + 1] {
                ink = g[i][j - 1]
            }
            if ink != 0 {
                z[i][j] = ink
            }
        }
    }
    Some(z)
}
fn repeat(g: &Grid) -> Option<Grid> {
    let mut p = parts(g, true, true, 0);
    p.sort_by_key(Vec::len);
    let shape = p.pop()?;
    if shape.len() < 3 || p.len() < 2 || p.iter().any(|q| q.len() != 1) {
        return None;
    }
    let mut keys = p.into_iter().map(|q| q[0]).collect::<Vec<_>>();
    keys.sort();
    if keys.iter().any(|q| q.1 != keys[0].1) {
        return None;
    }
    let c = g[shape[0].0][shape[0].1];
    if g[keys[0].0][keys[0].1] != c {
        keys.reverse()
    }
    if g[keys[0].0][keys[0].1] != c {
        return None;
    }
    let (t, _, b, _, _, _) = topology::anatomy(&shape);
    let mut z = g.clone();
    for (k, &(i, j)) in keys.iter().enumerate().skip(1) {
        let d = k * (b - t) + i.abs_diff(keys[0].0);
        for &(y, x) in &shape {
            let a = if i > keys[0].0 {
                y + d
            } else {
                y.checked_sub(d)?
            };
            *z.get_mut(a)?.get_mut(x)? = g[i][j]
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
    let mut changes = vec![];
    let mut src = vec![];
    for (x, y) in xs.iter().zip(ys) {
        for (&a, &b) in x.iter().flatten().zip(y.iter().flatten()) {
            if a != b {
                if !changes.contains(&b) {
                    changes.push(b)
                }
                if !src.contains(&a) {
                    src.push(a)
                }
            }
        }
    }
    if changes.is_empty() || src.len() != 1 {
        return (0, hits);
    }
    fit("project_border", &|g| {
        drain(g).or_else(|| drain(&tr(g)).map(|z| tr(&z)))
    });
    fit("nearest_border", &|g| {
        near_border(g).or_else(|| near_border(&tr(g)).map(|z| tr(&z)))
    });
    fit("marker_sequence", &|g| {
        repeat(g).or_else(|| repeat(&tr(g)).map(|z| tr(&z)))
    });
    fit("gate_flow", &|g| aperture(g, true));
    fit("gate_flow", &|g| aperture(g, false));
    fit("outer_band", &outer);
    if changes.len() == 1 {
        let c = changes[0];
        fit("object_background", &|g| bounding(g, c));

        let f = counts(&xs[0]);
        for a in 1..10 {
            for b in 1..10 {
                if a != b && f[a] * f[b] > 0 {
                    fit("obstacle_turn", &|g| {
                        if g[0].contains(&c) {
                            wall(g, a as u8, b as u8)
                        } else {
                            wall(&tr(g), b as u8, a as u8).map(|z| tr(&z))
                        }
                    })
                }
            }
        }
    }
    // Infer when an isolated central pixel counts as a new ring.
    let max_depth = xs
        .iter()
        .map(|x| x.len().min(x[0].len()) / 2)
        .max()
        .unwrap_or(0);
    for c in changes {
        for min_center in (0..=max_depth + 4).step_by(4) {
            fit("nested_stroke", &|g| shells(g, c, min_center))
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn projection_infers_axis_and_stops_at_border() {
        let x = vec![vec![0, 3, 0], vec![0, 0, 0], vec![8, 8, 8]];
        let y = vec![vec![0, 3, 0], vec![0, 3, 0], vec![8, 8, 8]];
        let test = vec![vec![9, 0, 4, 0], vec![9, 0, 0, 6]];
        let (_, z) = learn(&[tr(&x)], &[tr(&y)], &test);
        assert!(z.contains(&("project_border", vec![vec![9, 4, 4, 0], vec![9, 6, 6, 6]])));
    }
    #[test]
    fn gate_transfers_color_and_rejects_conflicting_evidence() {
        let x = vec![vec![0; 3], vec![7, 0, 7], vec![0, 4, 0]];
        let y = vec![vec![0, 7, 0], vec![7; 3], vec![0, 4, 0]];
        assert_eq!(aperture(&x, true), Some(y.clone()));
        let close = vec![vec![0; 5], vec![7, 0, 7, 0, 7], vec![0, 2, 0, 4, 0]];
        assert_eq!(aperture(&close, true).unwrap()[0], vec![0, 7, 0, 7, 0]);
        assert!(learn(&[x.clone(), x.clone()], &[y, x.clone()], &x)
            .1
            .is_empty());
        assert!(wall(&vec![vec![1], vec![2]], 2, 3).is_none());
    }
}

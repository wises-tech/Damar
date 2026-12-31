//! Infer transformations with sparse annotation noise confined to demonstrations.
use super::*;
fn rings(g: &Grid) -> Option<Grid> {
    if g.len() < 3 || !g[1].iter().all(|&v| v == g[1][0]) || g[0][0] == 0 {
        return None;
    }
    let mut z = g.clone();
    let mut centers = g.iter().enumerate().skip(2).flat_map(|(i, r)| {
        r.iter()
            .enumerate()
            .filter_map(move |(j, &v)| (v != 0).then_some((i, j)))
    });
    let (a, b) = centers.next()?;
    if centers.next().is_some() || g[a][b] != g[0][0] {
        return None;
    }
    let n = g[0].iter().rposition(|&v| v != 0)?;
    for i in 2..g.len() {
        for j in 0..g[0].len() {
            let d = i.abs_diff(a).max(j.abs_diff(b));
            if d <= n {
                z[i][j] = g[0][d]
            }
        }
    }
    Some(z)
}
fn attract(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let ps = parts(g, false, true, 0);
    let poles: Vec<_> = ps
        .iter()
        .filter(|p| p.len() > 1)
        .flatten()
        .copied()
        .collect();
    if poles.len() < 2 || poles.len() > g.len() * 4 {
        return None;
    }
    for p in ps.iter().filter(|p| p.len() == 1) {
        let (i, j) = p[0];
        if let Some(&(a, b)) = poles
            .iter()
            .filter(|&&(a, b)| (a == i || b == j) && g[a][b] != g[i][j])
            .min_by_key(|&&(a, b)| a.abs_diff(i) + b.abs_diff(j))
        {
            let y = (a as isize + (i as isize - a as isize).signum()) as usize;
            let x = (b as isize + (j as isize - b as isize).signum()) as usize;
            z[i][j] = 0;
            z[y][x] = g[i][j]
        }
    }
    Some(z)
}
fn segmented(g: &Grid, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    let wall = g
        .iter()
        .find(|r| r[0] != ink && r[0] != g[0][0] && r.iter().all(|v| v == &r[0]))?[0];
    let spans = |v: Vec<bool>| {
        let mut start = 0;
        let mut ps = vec![];
        for (i, flag) in v.into_iter().chain([true]).enumerate() {
            if flag {
                if i > start {
                    ps.push((start, i))
                }
                start = i + 1
            }
        }
        ps
    };
    let cols = spans(
        (0..g[0].len())
            .map(|j| g.iter().all(|r| r[j] == wall))
            .collect(),
    );
    let mut items = vec![];
    let mut keys = vec![];
    for (a, b) in spans(g.iter().map(|r| r.iter().all(|&v| v == wall)).collect()) {
        for &(l, r) in &cols {
            let mut shape = vec![];
            let mut marked = false;
            for i in a..b {
                for j in l..r {
                    if g[i][j] != wall && g[i][j] != g[0][0] {
                        shape.push((i, j));
                        marked |= g[i][j] == ink
                    }
                }
            }
            if shape.is_empty() {
                continue;
            }
            let (i, j, _, _, _, _) = topology::anatomy(&shape);
            for (y, x) in &mut shape {
                *y -= i;
                *x -= j
            }
            if marked {
                keys.push(shape.clone())
            }
            items.push((i, j, shape));
        }
    }
    for (i, j, p) in items {
        if keys.contains(&p) {
            for (y, x) in p {
                z[i + y][j + x] = ink
            }
        }
    }
    Some(z)
}
fn turn(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b != t + 1 || r != l + 1 || g[t][l] != c || p.len() != 4 {
            continue;
        }
        if l == 0 || t == 0 || b + 1 >= g.len() || r + 1 >= g[0].len() {
            return None;
        }
        let corners = [
            (t - 1, l - 1),
            (t - 1, r + 1),
            (b + 1, r + 1),
            (b + 1, l - 1),
        ];
        for (k, &(i, j)) in corners.iter().enumerate() {
            let (y, x) = corners[(k + 3) % 4];
            let ink = g[y][x];
            if ink == 0 {
                return None;
            }
            for n in 0..g.len() {
                let a = if i < t { i.checked_sub(n) } else { Some(i + n) };
                let d = if j < l { j.checked_sub(n) } else { Some(j + n) };
                let Some((a, d)) = a.zip(d).filter(|&(u, v)| u < g.len() && v < g[0].len()) else {
                    break;
                };
                if n > 0 && g[a][d] != 0 {
                    break;
                }
                z[a][d] = ink
            }
        }
    }
    Some(z)
}

fn sockets(g: &Grid, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    let ps = parts(g, false, true, 0);
    let bar = ps.iter().find(|p| {
        let (_, l, _, r, _, _) = topology::anatomy(p);
        l == 0 && r + 1 == g[0].len()
    })?;
    let (t, _, b, _, _, _) = topology::anatomy(bar);
    let inv: Grid = g[t..=b]
        .iter()
        .map(|row| row.iter().map(|&v| u8::from(v == 0)).collect())
        .collect();
    let mut sockets = vec![];
    for s in parts(&inv, false, true, 0) {
        let (a, l, e, _, _, _) = topology::anatomy(&s);
        if e == b - t && a > 0 {
            sockets.push(
                s.into_iter()
                    .map(|(i, j)| (i - a, j - l))
                    .collect::<Vec<_>>(),
            )
        }
    }
    for p in ps {
        if p[0].0 <= b {
            continue;
        }
        if sockets.iter().any(|s| {
            let (_, _, bottom, right, _, _) = topology::anatomy(s);
            if right == 0 {
                // A narrow stem needs a grip outside the mouth.
                p.iter()
                    .any(|&(i, j)| (0..=bottom + 1).all(|dy| p.contains(&(i + dy, j))))
            } else {
                p.iter().any(|&(i, j)| {
                    let (a, b) = s[0];
                    // Both the contour and the empty cells inside it matter.
                    i >= a
                        && j >= b
                        && (0..=bottom).all(|y| {
                            (0..=right)
                                .all(|x| s.contains(&(y, x)) == p.contains(&(i - a + y, j - b + x)))
                        })
                })
            }
        }) {
            for (i, j) in p {
                z[i][j] = ink
            }
        }
    }
    Some(z)
}
fn tunnels(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let ps = parts(g, false, true, 0);
    if ps.len() > 24 {
        return None;
    }
    for p in &ps {
        let (t, l, b, r, _, _) = topology::anatomy(p);
        let c = g[t][l];
        if r - l < 2 || b - t < 2 || p.len() != 2 * (b - t + r - l) {
            return None;
        }
        for q in &ps {
            let (a, d, e, f, _, _) = topology::anatomy(q);
            if f - d < 2 || e - a < 2 {
                return None;
            }
            if r < d
                && d - r <= 8
                && t + b == a + e
                && !ps.iter().any(|m| {
                    let (y, x, u, _, _, _) = topology::anatomy(m);
                    y + u == a + e && x > r && x < d
                })
            {
                let lo = a.max(t) + 1;
                let hi = e.min(b) - 1;
                for i in lo..=hi {
                    for j in r..=d {
                        z[i][j] = if i == lo || i == hi { c } else { 0 }
                    }
                }
            }
            if b < a
                && a - b <= 8
                && l + r == d + f
                && !ps.iter().any(|m| {
                    let (y, x, _, v, _, _) = topology::anatomy(m);
                    x + v == d + f && y > b && y < a
                })
            {
                let lo = d.max(l) + 1;
                let hi = f.min(r) - 1;
                for i in b..=a {
                    for j in lo..=hi {
                        z[i][j] = if j == lo || j == hi { c } else { 0 }
                    }
                }
            }
        }
    }
    Some(z)
}
fn split(g: &Grid, c: u8, limit: usize) -> Option<Grid> {
    let mut z = g.clone();
    let i = g.iter().position(|r| r[0] == c)?;
    let mut q = vec![(i, 0usize, 0isize, 1isize, Vec::<(usize, usize)>::new())];
    let mut seen = std::collections::HashSet::new();
    let mut k = 0;
    while k < q.len() {
        let (mut a, mut b, u, v, mut history) = q[k].clone();
        k += 1;
        while seen.insert((a, b, u, v)) {
            let y = (a as isize + u) as usize;
            let x = (b as isize + v) as usize;
            let Some(&p) = g.get(y).and_then(|r| r.get(x)) else {
                break;
            };
            if p == 0 {
                z[y][x] = c;
                a = y;
                b = x;
                continue;
            }
            if history.len() >= limit || history.contains(&(y, x)) {
                break;
            }
            history.push((y, x));
            q.push((a, b, v, -u, history.clone()));
            q.push((a, b, -v, u, history));
            break;
        }
    }
    Some(z)
}
pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut hits = vec![];
    let mut trials = 0;
    let mut fit = |name, op: &dyn Fn(&Grid) -> Option<Grid>| {
        trials += 1;
        // Long paths can amplify one missed branch. Allow a single
        // outlying demonstration only with independent exact examples.
        let extended = name == "fork_extrapolation" && xs.len() >= 5;
        let mut errors = 0;
        let mut improvements = 0;
        let mut noisy = 0;
        for (x, y) in xs.iter().zip(ys) {
            let Some(z) = op(x) else { return };
            let before = errors;
            for ((&a, &b), &v) in x
                .iter()
                .flatten()
                .zip(y.iter().flatten())
                .zip(z.iter().flatten())
            {
                if b != v {
                    errors += 1;
                    if errors > if extended { 10 } else { 2 } {
                        return;
                    }
                } else if a != b {
                    improvements += 1
                }
            }
            if errors > before {
                noisy += 1
            }
        }
        if noisy > 0
            && !extended
            && !matches!(name, "corner_rays" | "legend_rings" | "magnetic_axis")
        {
            return;
        }
        if noisy > 1 || noisy >= xs.len() || improvements < errors * 8 || improvements == 0 {
            return;
        }
        if let Some(z) = op(test) {
            if !hits.iter().any(|(_, v)| *v == z) {
                hits.push((name, z))
            }
        }
    };
    fit("frame_tunnels", &tunnels);
    fit("legend_rings", &rings);
    fit("magnetic_axis", &attract);
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for k in 1..10 {
        if f[k] == 0 && h[k] > 0 {
            fit("socket_match", &|g| sockets(g, k as u8))
        }
        if f[k] > 0 && h[k] > f[k] {
            if f[k] >= 3 && f[k] <= 12 {
                for j in 1..10 {
                    if h[j] < f[j] {
                        fit("unused_glyph", &|g| {
                            orbit::pattern(g, k as u8, j as u8, false, false, true, true)
                        })
                    }
                }
            }
            // Prefer natural termination at an edge or a visited directed
            // state over a depth bound estimated from smaller examples.
            fit("fork_extrapolation", &|g| split(g, k as u8, usize::MAX));
            for n in 1..=8 {
                fit("fork_beam", &|g| split(g, k as u8, n))
            }
            fit("segment_identity", &|g| segmented(g, k as u8))
        }
        if f[k] >= 4 && h[k] == f[k] {
            fit("corner_rays", &|g| turn(g, k as u8))
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn socket_rejects_extra_cell_in_cutout() {
        let x = vec![
            vec![5, 5, 5, 5, 5, 5, 5],
            vec![5, 0, 5, 5, 5, 5, 5],
            vec![5, 0, 0, 5, 5, 5, 5],
            vec![0; 7],
            vec![7, 0, 0, 0, 7, 7, 0],
            vec![7, 7, 0, 0, 7, 7, 0],
        ];
        let z = sockets(&x, 8).unwrap();
        assert_eq!(z[5], vec![8, 8, 0, 0, 7, 7, 0]);
    }
    #[test]
    fn ring_legend_includes_background() {
        let mut x = vec![vec![0; 7]; 9];
        x[0][..3].copy_from_slice(&[2, 0, 4]);
        x[1].fill(7);
        x[5][3] = 2;
        let z = rings(&x).unwrap();
        assert_eq!(z[5], vec![0, 4, 0, 2, 0, 4, 0]);
    }
    #[test]
    fn reject_two_inconsistent_pairs() {
        let mut x = vec![vec![0; 7]; 9];
        x[0][..3].copy_from_slice(&[2, 1, 4]);
        x[1].fill(7);
        x[5][3] = 2;
        let mut y = rings(&x).unwrap();
        y[8][0] = 1;
        assert!(learn(&[x.clone(), x.clone()], &[y.clone(), y], &x)
            .1
            .iter()
            .all(|(s, _)| *s != "legend_rings"));
    }
    #[test]
    fn directed_beam_cycle_terminates() {
        let x = vec![
            vec![3; 5],
            vec![3, 0, 0, 0, 3],
            vec![2, 0, 0, 0, 3],
            vec![3, 0, 0, 0, 3],
            vec![3; 5],
        ];
        assert_eq!(split(&x, 2, 8).unwrap()[2], vec![2, 2, 2, 2, 3]);
    }
}

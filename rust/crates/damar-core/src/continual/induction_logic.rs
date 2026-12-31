//! Derive region labels, local neighborhoods and periodic lattices.
use super::*;
fn zones(g: &Grid, key: u8, bg: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut mask = vec![vec![0; g[0].len()]; g.len()];
    for (i, r) in g.iter().enumerate() {
        for (j, &c) in r.iter().enumerate() {
            let touch = [
                (i.wrapping_sub(1), j),
                (i + 1, j),
                (i, j.wrapping_sub(1)),
                (i, j + 1),
            ]
            .into_iter()
            .filter(|&(a, b)| g.get(a).and_then(|r| r.get(b)).is_some_and(|&v| v == key))
            .count();
            mask[i][j] = u8::from(
                c == key
                    || c != bg
                        && (touch >= 2
                            || touch == 1
                                && (i == 0 || i + 1 == g.len() || j == 0 || j + 1 == r.len())),
            )
        }
    }
    for bit in [0, 1] {
        for p in parts(&mask, false, true, bit) {
            let mut labels = p
                .iter()
                .map(|&(i, j)| g[i][j])
                .filter(|&v| v != bg && v != key);
            let c = labels.next()?;
            if labels.any(|v| v != c) {
                return None;
            }
            for (i, j) in p {
                z[i][j] = c
            }
        }
    }
    Some(z)
}
fn lattice(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let d = 1 + g
        .iter()
        .position(|r| r[0] > 0 && r.iter().all(|&v| v == r[0]))?;
    let wall = g[d - 1][0];
    if d < 2 || d > g[0].len() || g.iter().any(|r| r[d - 1] != wall) {
        return None;
    }
    for (i, r) in g.iter().enumerate() {
        for (j, &v) in r.iter().enumerate() {
            if v == 0 || v == wall {
                continue;
            }
            for a in (i % (2 * d)..g.len()).step_by(2 * d) {
                for b in (j % (2 * d)..r.len()).step_by(2 * d) {
                    z[a][b] = v
                }
            }
        }
    }
    Some(z)
}
fn halos(g: &Grid, seed: u8, ink: u8, overwrite: bool) -> Option<Grid> {
    let mut z = g.clone();
    let mut active = vec![];
    for (i, r) in g.iter().enumerate() {
        for (j, &v) in r.iter().enumerate() {
            if v != seed {
                continue;
            }
            if [
                (i.wrapping_sub(1), j),
                (i + 1, j),
                (i, j.wrapping_sub(1)),
                (i, j + 1),
            ]
            .into_iter()
            .filter(|&(a, b)| {
                g.get(a)
                    .and_then(|r| r.get(b))
                    .is_some_and(|&c| c > 0 && c != seed)
            })
            .count()
                < 2
            {
                continue;
            }
            active.push((i, j));
            for a in i.saturating_sub(1)..=(i + 1).min(g.len() - 1) {
                for b in j.saturating_sub(1)..=(j + 1).min(r.len() - 1) {
                    if (i, j) != (a, b) && (overwrite || g[a][b] != seed) {
                        z[a][b] = ink
                    }
                }
            }
        }
    }
    for (i, j) in active {
        z[i][j] = seed
    }
    Some(z)
}
fn pinwheel(g: &Grid, mode: usize) -> Option<Grid> {
    let mut z = g.clone();
    let p: Vec<_> = g
        .iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v != 0).then_some((i, j)))
        })
        .collect();
    if p.len() < 4 || p.len() % 4 != 0 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    let n = p.len() / 4;
    if b - t != 2 * n || r - l != 2 * n || p.iter().any(|&(i, j)| i != t + n && j != l + n) {
        return None;
    }
    for (mut u, mut v) in [(1isize, 0isize), (0, 1), (-1, 0), (0, -1)] {
        let (mut i, mut j) = ((t + n) as isize, (l + n) as isize);
        let c = g[(i + u) as usize][(j + v) as usize];
        if c == 0 {
            return None;
        }
        let mut segments = vec![(2.max(n), true)];
        for k in 0..32 {
            if n < 3 {
                segments.push((4 * (k + 1), true))
            } else {
                segments.push(((if mode == 1 { 2 } else { n - 1 }) + 4 * k, true));
                segments.push((n - 2, false));
                segments.push((if mode == 2 { 3 } else { n }, true))
            }
        }
        for (len, cw) in segments {
            for _ in 0..len {
                i += u;
                j += v;
                if let Some(cell) = z.get_mut(i as usize).and_then(|r| r.get_mut(j as usize)) {
                    *cell = c;
                }
            }
            (u, v) = if cw { (v, -u) } else { (-v, u) };
        }
    }
    Some(z)
}
fn corners(g: &Grid, key: u8) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let mut ps = vec![];
    for p in parts(g, false, true, 0) {
        if g[p[0].0][p[0].1] != key {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b != t + 1 || r != l + 1 || p.len() != 3 {
            return None;
        }
        for (i, j) in p {
            z[i][j] = key
        }
        ps.push((t, l));
    }
    if ps.len() % 4 != 0 || ps.len() > 40 {
        return None;
    }
    for &(i, j) in &ps {
        if g[i][j] != key || g[i][j + 1] != key || g[i + 1][j] != key {
            continue;
        }
        let &(b, r) = ps
            .iter()
            .filter(|&&(y, x)| y > i && x > j && ps.contains(&(y, j)) && ps.contains(&(i, x)))
            .min_by_key(|&&(y, x)| (y - i) * (x - j))?;
        for a in i..=b + 1 {
            for d in j..=r + 1 {
                if g[a][d] == 0 || g[a][d] == key {
                    continue;
                }
                z[a][d] = g[a][d];
                if b - i > r - j {
                    z[b + 1 + i - a][d] = g[a][d]
                } else {
                    z[a][r + 1 + j - d] = g[a][d]
                }
            }
        }
    }
    Some(z)
}
fn fractal(g: &Grid, ink: u8) -> Option<Grid> {
    let n = g.len();
    if g[0].len() != n {
        return None;
    }
    let d = (2..=6).find(|&d| d * (d + 1) == n + 1)?;
    let mut stamps = vec![];
    for i in 0..d {
        for j in 0..d {
            let tile: Grid = g[i * (d + 1)..i * (d + 1) + d]
                .iter()
                .map(|r| r[j * (d + 1)..j * (d + 1) + d].to_vec())
                .collect();
            if tile.iter().flatten().any(|&v| v != 0) && tile.iter().flatten().any(|&v| v == 0) {
                stamps.push(tile)
            }
        }
    }
    let stamp = stamps
        .iter()
        .max_by_key(|s| stamps.iter().filter(|v| v == s).count())?;
    let mut z = vec![vec![0; n]; n];
    for i in 0..d {
        for j in 0..d {
            if stamp[i][j] != 0 {
                for a in 0..d {
                    for b in 0..d {
                        z[i * (d + 1) + a][j * (d + 1) + b] =
                            if i == a && j == b { ink } else { stamp[a][b] }
                    }
                }
            }
        }
    }
    Some(z)
}
fn corridors(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let f = counts(g);
    let mut order: Vec<_> = (1..10).collect();
    order.sort_by_key(|&v| std::cmp::Reverse(f[v]));
    for &c in &order[2..] {
        if f[c] == 0 {
            break;
        }
        for i in 0..g.len() {
            let r = &g[i];
            if let (Some(a), Some(b)) = (
                r.iter().position(|&v| v == c as u8),
                r.iter().rposition(|&v| v == c as u8),
            ) {
                for j in a..b {
                    if g[i][j] == 0 {
                        z[i][j] = c as u8
                    }
                }
            }
        }
        for j in 0..g[0].len() {
            if let (Some(a), Some(b)) = (
                g.iter().position(|r| r[j] == c as u8),
                g.iter().rposition(|r| r[j] == c as u8),
            ) {
                for i in a..b {
                    if g[i][j] == 0 {
                        z[i][j] = c as u8
                    }
                }
            }
        }
    }
    Some(z)
}
fn emit(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut corners = vec![];
    for p in parts(g, false, true, 0) {
        if p.len() == 3 {
            let (t, l, b, r, _, _) = topology::anatomy(&p);
            if t + 1 == b && l + 1 == r {
                corners.extend(p)
            }
        }
    }
    if corners.len() != 12 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&corners);
    let mut f = [0; 10];
    for (i, j) in corners {
        f[g[i][j] as usize] += 1
    }
    let key = f.iter().position(|&v| v == 9)? as u8;
    let ink = f.iter().position(|&v| v == 3)? as u8;
    for i in 0..g.len() {
        for j in 0..g[0].len() {
            if i >= t && i <= b || j >= l && j <= r {
                z[i][j] = ink
            }
            if ((i == t || i == b) && j >= l && j <= r) || ((j == l || j == r) && i >= t && i <= b)
            {
                z[i][j] = key
            }
        }
    }
    for i in (0..t).rev().chain(t..g.len()) {
        for j in (0..l).rev().chain(l..g[0].len()) {
            let v = g[i][j];
            if v == 0 {
                continue;
            }
            if i >= t && i <= b {
                if j < l {
                    z[i][..=j].fill(v)
                } else if j > r {
                    z[i][j..].fill(v)
                }
            }
            if j >= l && j <= r {
                if i < t {
                    for a in 0..=i {
                        z[a][j] = v
                    }
                } else if i > b {
                    for a in i..g.len() {
                        z[a][j] = v
                    }
                }
            }
        }
    }
    Some(z)
}
fn votes(g: &Grid, wall: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mask: Grid = g
        .iter()
        .map(|r| r.iter().map(|&v| u8::from(v == 0)).collect())
        .collect();
    for p in parts(&mask, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let mut f = [0; 10];
        for row in &g[t.saturating_sub(1)..=(b + 1).min(g.len() - 1)] {
            for &v in &row[l.saturating_sub(1)..=(r + 1).min(row.len() - 1)] {
                if v != 0 && v != wall {
                    f[v as usize] += 1
                }
            }
        }
        let k = (1..10).max_by_key(|&i| f[i])?;
        if f[k] < 2 {
            continue;
        }
        for row in &mut z[t..=b] {
            for v in &mut row[l..=r] {
                if *v == wall {
                    *v = k as u8
                }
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

    fit("rare_corridors", &corridors);
    fit("corner_emitter", &emit);
    fit("alternate_cells", &lattice);
    for m in 0..3 {
        fit("pinwheel", &|g| pinwheel(g, m));
    }
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for k in 1..10 {
        if f[k] > h[k] {
            fit("partition_vote", &|g| votes(g, k as u8))
        }
        if f[k] >= 12 && f[k] == h[k] {
            fit("fold_frame", &|g| {
                let counts = counts(g);
                corners(g, (1..10).max_by_key(|&v| counts[v])? as u8)
            })
        }
        if f[k] > 0 && h[k] == 0 {
            let bg = (0..10).max_by_key(|&i| f[i]).unwrap();
            fit("wall_seeds", &|g| zones(g, k as u8, bg as u8))
        }
        if h[k] > f[k] {
            fit("recursive_cells", &|g| fractal(g, k as u8));
            for s in 1..10 {
                if s != k && f[s] > 0 {
                    for o in [false, true] {
                        fit("halo_support", &|g| halos(g, s as u8, k as u8, o))
                    }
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
    fn propagate_labels_on_both_sides() {
        let x = vec![
            vec![0, 0, 7, 0, 0],
            vec![3, 0, 2, 0, 4],
            vec![0, 0, 7, 0, 0],
        ];
        assert_eq!(zones(&x, 7, 0), Some(vec![vec![3, 3, 2, 4, 4]; 3]));
    }
    #[test]
    fn conflicting_labels_rejected() {
        let x = vec![vec![3, 0, 4], vec![0, 0, 0]];
        assert!(zones(&x, 7, 0).is_none());
    }
    #[test]
    fn partial_tiles_are_clipped() {
        let x = vec![
            vec![6, 1, 0, 1, 0],
            vec![1; 5],
            vec![0, 1, 0, 1, 0],
            vec![1; 5],
            vec![0, 1, 0, 1, 0],
        ];
        let z = lattice(&x).unwrap();
        assert_eq!(z[4], vec![6, 1, 0, 1, 6]);
        assert_eq!(z[2], x[2]);
    }
}

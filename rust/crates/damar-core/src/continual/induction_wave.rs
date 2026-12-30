//! Extrapolate fragment paths, diagonal runs and recurring color sequences.
use super::*;
fn surround(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let mut keys = p.iter().filter(|&&(i, j)| g[i][j] != g[t][l]);
        let &(a, d) = keys.next()?;
        let n = 1 + keys.count();
        if p.len() != (b - t + 1) * (r - l + 1) {
            return None;
        }
        for i in t.saturating_sub(n)..=(b + n).min(g.len() - 1) {
            for j in l.saturating_sub(n)..=(r + n).min(g[0].len() - 1) {
                if g[i][j] == 0 {
                    z[i][j] = g[a][d]
                }
            }
        }
    }
    Some(z)
}
fn beams(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for v in [false, true] {
        for i in 1..g.len().saturating_sub(1) {
            for j in 1..g[0].len().saturating_sub(1) {
                let c = g[i - 1][j];
                if c == 0
                    || g[i + 1][j] != c
                    || g[i][j - 1] != c
                    || g[i][j + 1] != c
                    || g[i][j] == c
                {
                    continue;
                }
                for dir in [-1, 1] {
                    for k in 2..g.len().max(g[0].len()) {
                        let a = if v {
                            i.checked_add_signed(dir * k as isize)
                        } else {
                            Some(i)
                        };
                        let d = if v {
                            Some(j)
                        } else {
                            j.checked_add_signed(dir * k as isize)
                        };
                        let Some((a, d)) = a.zip(d).filter(|&(a, d)| a < g.len() && d < g[0].len())
                        else {
                            break;
                        };
                        if g[a][d] != 0 {
                            break;
                        }
                        z[a][d] = g[i][j]
                    }
                }
            }
        }
    }
    Some(z)
}
fn diagonal_blocks(g: &Grid, other: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let c = g[t][l];
        let (h, w) = ((b - t + 1) as isize, (r - l + 1) as isize);
        if p.len() != (h * w) as usize {
            return None;
        }
        for dx in [-1, 1] {
            for dy in [-1, 1] {
                let (mut y, mut x) = (
                    if dy == 1 { b as isize + 1 } else { t as isize },
                    if dx == 1 { r as isize + 1 } else { l as isize },
                );
                let (mut a, mut d) = (h, w);
                for k in 1..=g.len().max(g[0].len()) {
                    std::mem::swap(&mut a, &mut d);
                    for u in 0..a {
                        for v in 0..d {
                            let i = y + dy * u - isize::from(dy < 0);
                            let j = x + dx * v - isize::from(dx < 0);
                            if let Some(q) =
                                z.get_mut(i as usize).and_then(|r| r.get_mut(j as usize))
                            {
                                *q = if k % 2 == 0 { c } else { other }
                            }
                        }
                    }
                    y += dy * a;
                    x += dx * d;
                    if y < 0 || x < 0 || y >= g.len() as isize || x >= g[0].len() as isize {
                        break;
                    }
                }
            }
        }
    }
    Some(z)
}
fn rain(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if p.len() != (b - t + 1) * (r - l + 1) {
            return None;
        }
        for i in b + 1..g.len() {
            let n = 1 + (i - b - 1) / (b - t + 1);
            let d = n * (r - l + 1);
            for j in l..=r {
                if j >= d {
                    z[i][j - d] = g[t][l]
                }
                if j + d < g[0].len() {
                    z[i][j + d] = g[t][l]
                }
            }
        }
    }
    Some(z)
}
fn repeated(g: &Grid, c: u8) -> Option<Grid> {
    let p = parts(g, true, false, 0);
    if p.len() != 1 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&p[0]);
    let (h, w) = (b - t + 2, r - l + 2);
    let mut z = g.clone();
    for (k, j) in (l..g[0].len()).step_by(w).enumerate() {
        let down = k % 3 == 2;
        for i in (t..g.len()).step_by(h) {
            for &(y, x) in &p[0] {
                if let Some(v) = z.get_mut(i + y - t).and_then(|row| row.get_mut(j + x - l)) {
                    *v = if down { c } else { g[y][x] }
                }
            }
            if !down {
                break;
            }
        }
    }
    Some(z)
}
fn diverge(g: &Grid, collision: u8) -> Option<Grid> {
    let mut z = g.clone();
    let f = counts(g);
    for c in 1..10 {
        if f[c] == 0 {
            continue;
        }
        let pts = g
            .iter()
            .enumerate()
            .flat_map(|(i, row)| {
                row.iter()
                    .enumerate()
                    .filter_map(move |(j, &v)| (v as usize == c).then_some((i, j)))
            })
            .collect::<Vec<_>>();
        let (t, l, b, r, _, _) = topology::anatomy(&pts);
        if r <= l + 1 || pts.len() != 2 * (b - t + 1) {
            return None;
        }
        for (i, row) in z.iter_mut().enumerate() {
            let d = if i < t {
                (t - i).div_ceil(b - t + 1)
            } else {
                i.saturating_sub(b).div_ceil(b - t + 1)
            };
            for j in [l.wrapping_sub(d), r + d] {
                if let Some(v) = row.get_mut(j) {
                    *v = if *v == 0 || *v as usize == c {
                        c as u8
                    } else {
                        collision
                    }
                }
            }
        }
    }
    Some(z)
}
fn connect(g: &Grid, start: u8, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut points = vec![];
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if p.len() != 4 || b != t + 1 || r != l + 1 {
            return None;
        }
        points.push((t, l))
    }
    let (mut i, mut j) = points.remove(points.iter().position(|&(a, d)| g[a][d] == start)?);
    let mut last = None;
    while let Some((k, _)) = points
        .iter()
        .enumerate()
        .filter(|&(_, &(a, d))| (a == i || d == j) && last != Some((a.cmp(&i), d.cmp(&j))))
        .min_by_key(|&(_, &(a, d))| a.abs_diff(i) + d.abs_diff(j))
    {
        let (a, d) = points.remove(k);
        for u in i.min(a)..=i.max(a) + 1 {
            for v in j.min(d)..=j.max(d) + 1 {
                if g[u][v] == 0 {
                    z[u][v] = c
                }
            }
        }
        last = Some((i.cmp(&a), j.cmp(&d)));
        i = a;
        j = d
    }
    Some(z)
}
fn triangular(g: &Grid, mask: u8, diag: bool) -> Option<Grid> {
    let n = g.len();
    if g[0].len() != n || n < 5 {
        return None;
    }
    for offset in 0..=if diag { n / 3 } else { 0 } {
        for period in 1..=n {
            let mut keys = vec![mask; 2 * n + 1];
            let index = |i: usize, j: usize| {
                if diag {
                    if i.min(j) < offset {
                        i.min(j)
                    } else {
                        let k = i + j - 2 * offset;
                        offset
                            + if k < offset {
                                k
                            } else {
                                offset + (k - offset) % period
                            }
                    }
                } else {
                    (j + usize::from(i > j)) % period
                }
            };
            let mut ok = true;
            'check: for (i, row) in g.iter().enumerate() {
                for (j, &v) in row.iter().enumerate() {
                    if v == mask || diag && i >= offset && j >= offset && i + j < offset * 3 {
                        continue;
                    }
                    let q = &mut keys[index(i, j)];
                    if *q != mask && *q != v {
                        ok = false;
                        break 'check;
                    }
                    *q = v
                }
            }
            if ok {
                let z = (0..n)
                    .map(|i| {
                        (0..n)
                            .map(|j| {
                                if g[i][j] != mask {
                                    g[i][j]
                                } else {
                                    keys[index(i, j)]
                                }
                            })
                            .collect()
                    })
                    .collect::<Grid>();
                if !z.iter().flatten().any(|&v| v == mask) {
                    return Some(z);
                }
            }
        }
    }
    None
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

    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    let mut alt = [None; 10];
    for (x, y) in xs.iter().zip(ys) {
        let a = counts(x);
        let b = counts(y);
        if let Some(k) = (1..10).find(|&v| a[v] > 0) {
            alt[k] = (1..10).find(|&v| a[v] == 0 && b[v] > 0).map(|v| v as u8)
        }
    }
    fit("alternate_blocks", &|g| {
        diagonal_blocks(g, alt[*g.iter().flatten().find(|&&v| v != 0)? as usize]?)
    });
    fit("thickness_count", &surround);
    fit("cross_beams", &beams);
    fit("falling_blocks", &rain);
    for c in 0..10 {
        if f[c] > 0 && h[c] == 0 {
            for d in [false, true] {
                fit("triangle_period", &|g| triangular(g, c as u8, d))
            }
        }
        if c == 0 || f[c] != 0 || h[c] == 0 {
            continue;
        }

        fit("branching_frieze", &|g| repeated(g, c as u8));
        fit("step_rays", &|g| diverge(g, c as u8));
        for s in 1..10 {
            if f[s] == 4 {
                fit("aligned_travel", &|g| connect(g, s as u8, c as u8))
            }
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rays_stop_at_obstacle() {
        let g = vec![
            vec![0, 1, 0, 0, 0, 0, 0],
            vec![1, 2, 1, 0, 0, 1, 0],
            vec![0, 1, 0, 0, 0, 0, 0],
        ];
        assert_eq!(beams(&g).unwrap()[1], vec![1, 2, 1, 2, 2, 1, 0]);
    }
    #[test]
    fn steps_cannot_double_back() {
        let mut g = vec![vec![0; 12]; 2];
        for row in &mut g {
            row[0..2].fill(3);
            row[6..8].fill(2);
            row[10..12].fill(3)
        }
        let z = connect(&g, 2, 5).unwrap();
        assert_eq!(z[0][8], 5);
        assert_eq!(z[0][3], 0);
    }
}

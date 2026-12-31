//! Match repeated symbols and landmarks under translation.
use super::*;
fn search(g: &Grid) -> Option<Grid> {
    for k in 1..g.len().min(g[0].len()) {
        let c = g[k][k];
        if c == 0 || g[k][..=k].iter().any(|&v| v != c) || g[..=k].iter().any(|r| r[k] != c) {
            continue;
        }
        for i in 1..g.len() - k {
            for j in 1..g[0].len() - k {
                if (0..k).all(|d| g[i + d][j..j + k] == g[d][..k]) {
                    let mut z = g.clone();
                    for a in i - 1..=i + k {
                        for b in j - 1..=j + k {
                            if a == i - 1 || a == i + k || b == j - 1 || b == j + k {
                                z[a][b] = c
                            }
                        }
                    }
                    return Some(z);
                }
            }
        }
    }
    None
}
fn spiral(g: &Grid) -> Option<Grid> {
    if g[0].len() < 2 || g[0][0] == 0 || g[0][1] == 0 {
        return None;
    }
    let i = (1..g.len()).find(|&i| g[i].iter().any(|&v| v != 0))?;
    let j = g[i].iter().position(|&v| v != 0)?;
    let mut z = g.clone();
    z[0].fill(0);
    let (mut a, mut b) = (i as isize, j as isize);
    for k in 0..g.len().max(g[0].len()) * 2 {
        let (dy, dx) = [(0, -1), (1, 0), (0, 1), (-1, 0)][k % 4];
        for _ in 0..k + 2 {
            a += dy;
            b += dx;
            let Some(v) = z.get_mut(a as usize).and_then(|r| r.get_mut(b as usize)) else {
                return Some(z);
            };
            *v = g[0][k % 2]
        }
    }
    Some(z)
}
fn bars(g: &Grid, c: u8, adjacent: bool) -> Option<Grid> {
    let mut z = g.clone();
    for i in 0..g.len() {
        if g[i][0] == c && g[i].last() == Some(&c) {
            z[i].fill(c)
        }
    }
    for j in 0..g[0].len() {
        if g[0][j] == c && g[g.len() - 1][j] == c {
            for row in &mut z {
                row[j] = c
            }
        }
    }
    // Use a snapshot so a captured object cannot seed the next one.
    let line = z.clone();
    for p in parts(g, false, true, 0) {
        if p.iter().any(|&(i, j)| {
            line[i][j] == c
                || adjacent
                    && [
                        (i.wrapping_sub(1), j),
                        (i + 1, j),
                        (i, j.wrapping_sub(1)),
                        (i, j + 1),
                    ]
                    .iter()
                    .any(|&(a, b)| line.get(a).and_then(|row| row.get(b)) == Some(&c))
        }) {
            for (i, j) in p {
                z[i][j] = c
            }
        }
    }
    Some(z)
}
fn radial(g: &Grid, c: u8) -> Option<Grid> {
    let y = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    let x = (0..g[0].len()).find(|&j| g.iter().all(|r| r[j] == g[y][0]))?;
    let mut z = g.clone();
    for (i, row) in z.iter_mut().enumerate() {
        for (j, v) in row.iter_mut().enumerate() {
            if *v == 0 && i.abs_diff(y).max(j.abs_diff(x)) % 2 == 0 {
                *v = c
            }
        }
    }
    Some(z)
}
fn center(g: &Grid, a: u8, b: u8) -> Option<Grid> {
    let p = parts(g, false, false, 0);
    let pts = p.into_iter().flatten().collect::<Vec<_>>();
    if pts.is_empty() {
        return None;
    }
    let (t, l, u, r, _, _) = topology::anatomy(&pts);
    let &(y, x) = pts
        .iter()
        .find(|&&(i, j)| i > t && i < u && j > l && j < r)?;
    let mut z = g.clone();
    for i in t + 1..u {
        for j in l + 1..r {
            if z[i][j] == 0 {
                z[i][j] = if i.abs_diff(y).max(j.abs_diff(x)) % 2 == 1 {
                    a
                } else {
                    b
                }
            }
        }
    }
    Some(z)
}
fn tile(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if p.len() != (b - t + 1) * (r - l + 1) {
            return None;
        }
        let mut freq = [0; 10];
        for &(i, j) in &p {
            freq[g[i][j] as usize] += 1
        }
        let bg = (0..10).max_by_key(|&v| freq[v])? as u8;
        let motif = p
            .iter()
            .copied()
            .filter(|&(i, j)| g[i][j] != bg)
            .collect::<Vec<_>>();
        if motif.is_empty() {
            continue;
        }
        let (y, x, u, v, _, _) = topology::anatomy(&motif);
        let (h, w) = (u - y + 1, v - x + 1);
        if (b - t + 1) % h != 0 || (r - l + 1) % w != 0 {
            return None;
        }
        for i in t..=b {
            for j in l..=r {
                z[i][j] = g[y + (i - t) % h][x + (j - l) % w]
            }
        }
    }
    Some(z)
}
fn zones(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let ys = (0..g.len())
        .filter(|&i| !g[i].contains(&c))
        .collect::<Vec<_>>();
    let xs = (0..g[0].len())
        .filter(|&j| g.iter().all(|r| r[j] != c))
        .collect::<Vec<_>>();
    if ys.len() < 2 || xs.len() < 2 {
        return None;
    }
    for v in 1..10 {
        if v == c {
            continue;
        }
        let pts = g
            .iter()
            .enumerate()
            .flat_map(|(i, r)| {
                r.iter()
                    .enumerate()
                    .filter_map(move |(j, &a)| (a == v).then_some((i, j)))
            })
            .collect::<Vec<_>>();
        if pts.len() < 2 {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&pts);
        let i = *ys.iter().rev().find(|&&a| a <= t)?;
        let y = *ys.iter().find(|&&a| a >= b)?;
        let j = *xs.iter().rev().find(|&&a| a <= l)?;
        let x = *xs.iter().find(|&&a| a >= r)?;
        for a in i..=y {
            for d in j..=x {
                if g[a][d] == 0
                    && (a == i
                        || a == y
                        || d == j
                        || d == x
                        || g[a - 1][d] == c
                            && g[a + 1][d] == c
                            && g[a][d - 1] == c
                            && g[a][d + 1] == c)
                {
                    z[a][d] = v
                }
            }
        }
    }
    Some(z)
}
fn glyph(g: &Grid, c: u8) -> Option<Vec<(usize, usize)>> {
    let p = g
        .iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v == c).then_some((i, j)))
        })
        .collect::<Vec<_>>();
    if p.is_empty() || p.len() > 32 {
        return None;
    }
    let (t, l, _, _, _, _) = topology::anatomy(&p);
    Some(p.into_iter().map(|(i, j)| (i - t, j - l)).collect())
}
fn legend(g: &Grid, c: u8, table: &[(Vec<(usize, usize)>, u8)]) -> Option<Grid> {
    let p = glyph(g, c)?;
    let v = table.iter().find(|(k, _)| *k == p)?.1;
    let mut z = g.clone();
    for a in z.iter_mut().flatten() {
        if *a == c {
            *a = 0
        } else if *a != 0 {
            *a = v
        }
    }
    Some(z)
}
fn quarters(g: &Grid, c: u8) -> Option<Grid> {
    let rows = (0..g.len())
        .filter(|&i| g[i].iter().all(|&v| v == c))
        .collect::<Vec<_>>();
    let cols = (0..g[0].len())
        .filter(|&j| g.iter().all(|r| r[j] == c))
        .collect::<Vec<_>>();
    if rows.is_empty() || cols.is_empty() {
        return None;
    }
    let mut z = g.clone();
    for &i in &rows {
        for &j in &cols {
            let h = rows
                .iter()
                .filter(|&&a| a != i)
                .map(|&a| a.abs_diff(i))
                .min()
                .unwrap_or(g.len())
                .min(i + 1)
                .min(g.len() - i);
            let w = cols
                .iter()
                .filter(|&&a| a != j)
                .map(|&a| a.abs_diff(j))
                .min()
                .unwrap_or(g[0].len())
                .min(j + 1)
                .min(g[0].len() - j);
            for a in 1..h {
                for b in 1..w {
                    let q = [
                        (i - a, j - b),
                        (i + a, j - b),
                        (i - a, j + b),
                        (i + a, j + b),
                    ];
                    for (u, v) in q {
                        let ink = g[u][v];
                        if ink == 0 || ink == c {
                            continue;
                        }
                        if q.iter().filter(|&&(y, x)| g[y][x] == ink).count() == 3 {
                            for (y, x) in q {
                                if g[y][x] == 0 {
                                    z[y][x] = ink
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn bound(g: &Grid, c: u8) -> Option<Grid> {
    let mut groups = parts(g, false, true, 0);
    let mut z = g.clone();
    while let Some(i) = groups.iter().position(|p| p.len() == 1) {
        let q = groups.remove(i);
        let (a, b) = q[0];
        let p = groups
            .iter_mut()
            .filter(|p| p.len() > 1)
            .filter(|p| {
                p.iter()
                    .any(|&(y, x)| y.abs_diff(a) <= 1 && x.abs_diff(b) <= 1)
            })
            .min_by_key(|p| {
                let (t, l, u, v, _, _) = topology::anatomy(p);
                (u.max(a) - t.min(a) + 1) * (v.max(b) - l.min(b) + 1) - (u - t + 1) * (v - l + 1)
            })?;
        p.push((a, b));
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
fn paths(g: &Grid, defs: &[(u8, isize, isize)], link: u8, collision: u8) -> Option<Grid> {
    let mut z = g.clone();
    for (i, row) in g.iter().enumerate() {
        for (j, &c) in row.iter().enumerate() {
            if c == 0 {
                continue;
            }
            let &(_, a, b) = defs.iter().find(|d| d.0 == c)?;
            let (y, x) = (i.checked_add_signed(a)?, j.checked_add_signed(b)?);
            *z.get_mut(y)?.get_mut(x)? = c;
            let mut u = i;
            let mut v = j;
            while (u, v) != (y, x) {
                if v != x {
                    v = v.checked_add_signed(b.signum())?
                } else {
                    u = u.checked_add_signed(a.signum())?
                }
                if (u, v) != (y, x) {
                    if z[u][v] == link {
                        let mut d = 0;
                        while u + d < g.len() && d <= v {
                            z[u + d][v - d] = collision;
                            d += 1
                        }
                    } else {
                        z[u][v] = link
                    }
                }
            }
        }
    }
    Some(z)
}
fn displacement(xs: &[Grid], ys: &[Grid]) -> Option<Vec<(u8, isize, isize)>> {
    let mut out = vec![];
    for (g, y) in xs.iter().zip(ys) {
        let f = counts(g);
        let h = counts(y);
        for c in 1..10 {
            if f[c] == 0 {
                continue;
            }
            if f[c] != 1 || h[c] != 2 {
                return None;
            }
            let a = g.iter().position(|r| r.contains(&(c as u8)))?;
            let b = g[a].iter().position(|&v| v == c as u8)?;
            for (i, row) in y.iter().enumerate() {
                for (j, &v) in row.iter().enumerate() {
                    if v == c as u8 && (i, j) != (a, b) {
                        let code = (v, i as isize - a as isize, j as isize - b as isize);
                        if !out.contains(&code) {
                            out.push(code)
                        }
                    }
                }
            }
        }
    }
    (!out.is_empty()).then_some(out)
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

    fit("quarter_copy", &|g| {
        quarters(
            g,
            g.iter()
                .find(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?[0],
        )
    });
    fit("patch_frame", &search);
    fit("spiral_key", &spiral);
    fit("tile_inside", &tile);
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for c in 1..10 {
        if f[c] > 0 {
            fit("line_contact", &|g| bars(g, c as u8, true));
            fit("cross_capture", &|g| bars(g, c as u8, false));
            fit("zone_outline", &|g| zones(g, c as u8));
            if h[c] == 0 {
                let map = xs
                    .iter()
                    .zip(ys)
                    .filter_map(|(x, y)| {
                        Some((glyph(x, c as u8)?, *y.iter().flatten().find(|&&v| v != 0)?))
                    })
                    .collect::<Vec<_>>();
                fit("glyph_label", &|g| legend(g, c as u8, &map));
            }
        }
        if f[c] == 0 && h[c] > 0 {
            fit("island_box", &|g| bound(g, c as u8));
            fit("cross_distance", &|g| radial(g, c as u8));
            for d in 1..10 {
                if d != c && h[d] > 0 && f[d] == 0 {
                    fit("interior_distance", &|g| center(g, c as u8, d as u8))
                }
            }
        }
    }
    if let Some(defs) = displacement(xs, ys) {
        let mut all = [false; 10];
        for y in ys {
            for &c in y.iter().flatten() {
                all[c as usize] = true
            }
        }
        for a in 1..10 {
            for b in 1..10 {
                if a != b
                    && all[a]
                    && all[b]
                    && !defs
                        .iter()
                        .any(|&(v, _, _)| a == v as usize || b == v as usize)
                {
                    fit("marker_path", &|g| paths(g, &defs, a as u8, b as u8))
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
    fn spiral_stops_at_boundary() {
        let x = vec![vec![8, 2, 0], vec![0, 1, 0], vec![0; 3]];
        assert_eq!(
            spiral(&x),
            Some(vec![vec![0; 3], vec![8, 1, 0], vec![0; 3]])
        );
    }
    #[test]
    fn collision_path_checks_bounds() {
        let g = vec![vec![1, 0, 2], vec![0; 3]];
        assert!(paths(&g, &[(1, -1, 1), (2, 0, -2)], 8, 9).is_none());
        assert!(paths(&g, &[(1, 0, 2)], 8, 9).is_none());
    }
    #[test]
    fn radial_uses_crossing_not_canvas_center() {
        let x = vec![vec![0, 3, 0, 0], vec![3; 4], vec![0, 3, 0, 0]];
        assert_eq!(radial(&x, 8).unwrap()[0], vec![0, 3, 0, 8]);
    }
}

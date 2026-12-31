//! Simulate directed motion constrained by barriers.
use super::*;
fn pressure(g: &Grid, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    let linear = |r: &[u8]| r[0] > 0 && r.iter().all(|&v| v == r[0]);
    if !g.iter().any(|r| linear(r)) {
        let transpose = |g: &Grid| -> Grid {
            (0..g[0].len())
                .map(|j| g.iter().map(|r| r[j]).collect())
                .collect()
        };
        let a = transpose(g);
        if !a.iter().any(|r| linear(r)) {
            return None;
        }
        return Some(transpose(&pressure(&a, ink)?));
    }
    let lines: Vec<_> = (0..g.len()).filter(|&i| linear(&g[i])).collect();
    if lines.len() != 2 {
        return None;
    }
    let (a, b) = (lines[0], lines[1]);
    if g[..a].iter().flatten().any(|&v| v != 0) && g[b + 1..].iter().flatten().any(|&v| v != 0) {
        return None;
    }
    if g[..a].iter().flatten().all(|&v| v == 0) {
        if g[b + 1..].iter().flatten().all(|&v| v == 0) {
            return None;
        }
        z.reverse();
        let mut y = pressure(&z, ink)?;
        y.reverse();
        return Some(y);
    }
    for j in 0..g[0].len() {
        let Some(i) = (0..a).find(|&i| g[i][j] != 0) else {
            continue;
        };
        let n = g.iter().filter(|r| r[j] == g[b][j]).count();
        for k in i..g.len() {
            z[k][j] = if k < a {
                if g[k][j] != 0 {
                    ink
                } else {
                    g[i][j]
                }
            } else if k < g.len() - n {
                g[a][j]
            } else {
                g[b][j]
            }
        }
    }
    Some(z)
}
fn spin(g: &Grid, key: u8, diag: u8, axial: u8) -> Option<Grid> {
    let mut z = g.clone();
    let p = parts(g, false, true, 0)
        .into_iter()
        .find(|p| p.len() == 9 && g[p[0].0][p[0].1] == key)?;
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    if b - t != 2 || r - l != 2 {
        return None;
    }
    for dy in -1isize..=1 {
        for dx in -1isize..=1 {
            if dx == 0 && dy == 0 {
                continue;
            }
            let (mut i, mut j) = (t as isize + 1 + dy, l as isize + 1 + dx);
            let diagonal = dx * dy != 0;
            for k in 0..g.len() + g[0].len() {
                let (u, v) = if diagonal || k % 4 < 2 {
                    (dy, dx)
                } else {
                    (dx, -dy)
                };
                if diagonal
                    && g.get((i + u) as usize).is_some_and(|r| r[j as usize] != 0)
                    && g[i as usize].get((j + v) as usize).is_some_and(|&v| v != 0)
                {
                    break;
                }
                i += u;
                j += v;
                let Some(x) = z.get_mut(i as usize).and_then(|r| r.get_mut(j as usize)) else {
                    break;
                };
                if *x != 0 {
                    break;
                }
                *x = if diagonal { diag } else { axial };
            }
        }
    }
    Some(z)
}
fn detour(g: &Grid, start: u8, path: u8, hit: u8, left: u8, right: u8) -> Option<Grid> {
    let mut z = g.clone();
    for mut j in 0..g[0].len() {
        let mut i = g.len() - 1;
        if g[i][j] != start {
            continue;
        }
        while i > 0 {
            if g[i - 1][j] == 0 {
                i -= 1;
                z[i][j] = path;
                continue;
            }
            let mut b = j;
            while b < g[0].len() && g[i - 1][b] != 0 {
                b += 1
            }
            if b == g[0].len() || (j + 1..=b).any(|k| g[i][k] != 0) {
                break;
            }
            z[i - 1][j] = hit;
            z[i][j] = left;
            z[i][j + 1..b].fill(path);
            z[i][b] = right;
            j = b;
        }
        z[i][j] = start;
    }
    Some(z)
}
fn alternate(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut ps = parts(g, false, true, 0);
    ps.sort_by_key(|p| std::cmp::Reverse(p[0].1));
    for p in ps.into_iter().step_by(2) {
        for (i, j) in p {
            z[i][j] = c
        }
    }
    Some(z)
}
fn interlock(g: &Grid) -> Option<Grid> {
    let transpose = |g: &Grid| -> Grid {
        (0..g[0].len())
            .map(|j| g.iter().map(|r| r[j]).collect())
            .collect()
    };
    let mut ps = parts(g, false, true, 0);
    if ps.len() < 2 || ps.len() > 20 {
        return None;
    }
    ps.sort_by_key(|p| p.len());
    let wall = ps.pop()?;
    if ps.last()?.len() == wall.len() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&wall);
    if l != 0 || r + 1 != g[0].len() {
        if t == 0 && b + 1 == g.len() {
            return Some(transpose(&interlock(&transpose(g))?));
        }
        return None;
    }
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for (i, j) in wall {
        z[i][j] = g[i][j]
    }
    let mut active = vec![];
    while !ps.is_empty() {
        let mut best = None;
        for (k, p) in ps.iter().enumerate() {
            let (a, d, e, f, _, _) = topology::anatomy(p);
            let w = f - d + 1;
            let h = e - a + 1;
            for rev in [false, true] {
                for x in 0..=g[0].len() - w {
                    let mut off = None;
                    let mut depth = 0;
                    for y in 0..w {
                        let start = if rev {
                            z.iter().position(|r| r[x + y] != 0)? as isize - 1
                        } else {
                            z.iter().rposition(|r| r[x + y] != 0)? as isize + 1
                        };
                        let side = p
                            .iter()
                            .filter(|&&(_, j)| j == d + y)
                            .map(|&(i, _)| if rev { e - i } else { i - a })
                            .min()? as isize;
                        depth += side;
                        let top = if rev {
                            start + side + 1 - h as isize
                        } else {
                            start - side
                        };
                        if top < 0 || top as usize + h > g.len() || off.is_some_and(|v| v != top) {
                            off = None;
                            break;
                        }
                        off = Some(top)
                    }
                    if let Some(i) = off {
                        let i = i as usize;
                        if depth == 0 {
                            continue;
                        }
                        let score = (active.contains(&(x, w, rev)), depth, k, i, x, rev);
                        if best.is_none_or(|v| score > v) {
                            best = Some(score)
                        }
                    }
                }
            }
        }
        let (_, _, k, i, j, rev) = best?;
        let p = ps.remove(k);
        let (a, d, _, f, _, _) = topology::anatomy(&p);
        active.push((j, f - d + 1, rev));
        for (y, x) in p {
            z[i + y - a][j + x - d] = g[y][x]
        }
    }
    Some(z)
}
fn union(g: &Grid, target: u8, source: u8, reverse: bool) -> Option<Grid> {
    let n = g.iter().skip(2).position(|r| r.iter().all(|&v| v == 0))? + 1;
    if n < 2 || g[0].len() <= n || g.len() % (n + 1) != 1 || g[0].len() % (n + 1) != 1 {
        return None;
    }
    let mut tiles = vec![];
    for i in (1..=g.len() - n).step_by(n + 1) {
        for j in (1..=g[0].len() - n).step_by(n + 1) {
            let cells: Vec<_> = (0..n * n)
                .filter(|&k| g[i + k / n][j + k % n] != 0)
                .collect();
            tiles.push((i, j, cells))
        }
    }
    if tiles.len() < 3 || tiles.len() > 25 {
        return None;
    }
    if reverse {
        tiles.reverse()
    }
    let mut z = g.clone();
    for (a, b, m) in &tiles {
        for (k, (i, j, p)) in tiles.iter().enumerate() {
            if p.len() >= m.len() {
                continue;
            }
            for (u, v, q) in &tiles[k + 1..] {
                if q.len() >= m.len()
                    || !m.iter().all(|x| p.contains(x) || q.contains(x))
                    || !p.iter().chain(q).all(|x| m.contains(x))
                {
                    continue;
                }
                for (y, x, cells, ink) in [(a, b, m, target), (i, j, p, source), (u, v, q, source)]
                {
                    for &d in cells {
                        z[y + d / n][x + d % n] = ink
                    }
                }
                return Some(z);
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

    fit("interlocking", &interlock);
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    let new: Vec<_> = (1..10)
        .filter(|&k| f[k] == 0 && h[k] > 0)
        .map(|k| k as u8)
        .collect();
    for &a in &new {
        fit("alternate_objects", &|g| alternate(g, a));
        fit("line_pressure", &|g| pressure(g, a))
    }
    if new.len() == 2 {
        for a in 0..2 {
            for rev in [false, true] {
                fit("tile_union", &|g| union(g, new[a], new[1 - a], rev))
            }
        }
        for c in 1..10 {
            if f[c] == 9 {
                for a in 0..2 {
                    fit("staircase_rays", &|g| spin(g, c as u8, new[a], new[1 - a]))
                }
            }
        }
    }
    if new.len() == 4 {
        for c in 1..10 {
            if f[c] == 0 || !xs[0].last().unwrap().contains(&(c as u8)) {
                continue;
            }
            for &a in &new {
                for &b in &new {
                    if a == b {
                        continue;
                    }
                    for &d in &new {
                        if d == a || d == b {
                            continue;
                        }
                        let e = new
                            .iter()
                            .copied()
                            .find(|&k| k != a && k != b && k != d)
                            .unwrap();
                        fit("right_bypass", &|g| detour(g, c as u8, a, b, d, e))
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
    fn object_count_is_right_aligned() {
        let x = vec![vec![0, 2, 0, 2, 0, 2, 0, 2]];
        assert_eq!(alternate(&x, 7).unwrap()[0], vec![0, 2, 0, 7, 0, 2, 0, 7]);
    }
    #[test]
    fn detour_keeps_boundary() {
        let x = vec![vec![0, 8], vec![0, 1]];
        assert_eq!(detour(&x, 1, 2, 3, 4, 5), Some(x));
    }
    #[test]
    fn stack_requires_a_matching_edge() {
        let x = vec![vec![2, 0, 0], vec![0; 3], vec![3; 3]];
        assert!(interlock(&x).is_none())
    }
}

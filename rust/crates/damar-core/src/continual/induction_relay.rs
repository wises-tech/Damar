//! Infer directed paths, block intersections and masked exemplars.
use super::*;
fn crawl(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let ps = parts(g, false, true, 0);
    for p in ps.iter().filter(|p| p.len() > 1) {
        let near = |(a, b): (usize, usize)| {
            p.iter()
                .copied()
                .filter(move |&(i, j)| i.abs_diff(a) + j.abs_diff(b) == 1)
        };
        let ends: Vec<_> = p
            .iter()
            .copied()
            .filter(|&v| near(v).count() == 1)
            .collect();
        if ends.len() != 2 {
            return None;
        }
        let mut opts = vec![];
        for (k, &(a, b)) in ends.iter().enumerate() {
            let (m, n) = near((a, b)).next()?;
            for q in ps.iter().filter(|p| p.len() == 1) {
                let (i, j) = q[0];
                let d = i.abs_diff(a) + j.abs_diff(b);
                if ((i == a && a == m) || (j == b && b == n))
                    && i.abs_diff(m) + j.abs_diff(n) == d + 1
                {
                    opts.push((d, k, i, j))
                }
            }
        }
        let (d, k, i, j) = opts.into_iter().min()?;
        let (a, b) = ends[k];
        let mut point = ends[1 - k];
        let mut prev = None;
        for h in 1..d {
            z[(a * (d - h) + i * h) / d][(b * (d - h) + j * h) / d] = g[a][b];
            z[point.0][point.1] = g[i][j];
            let next = near(point).find(|&v| Some(v) != prev)?;
            prev = Some(point);
            point = next;
        }
    }
    Some(z)
}
fn cross(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut n = vec![vec![0; g[0].len()]; g.len()];
    for i in 1..g.len().saturating_sub(1) {
        for j in 1..g[0].len().saturating_sub(1) {
            let c = g[i][j];
            if c == 0 || !(i - 1..=i + 1).all(|a| (j - 1..=j + 1).all(|b| g[a][b] == c)) {
                continue;
            }
            for a in 0..g.len() {
                z[a][j] = c;
                n[a][j] += 1
            }
            for b in 0..g[0].len() {
                if b != j {
                    z[i][b] = c;
                    n[i][b] += 1
                }
            }
        }
    }
    for i in 0..g.len() {
        for j in 0..g[0].len() {
            if n[i][j] > 1 {
                z[i][j] = 0
            }
        }
    }
    Some(z)
}
fn blocks(g: &Grid, over: u8) -> Option<Grid> {
    let mut z = g.clone();
    let wall = *g
        .iter()
        .find(|r| r[0] != 0 && r.iter().all(|v| v == &r[0]))?
        .first()?;
    let mut points = vec![];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v != 0 && v != wall {
                points.push((i, j, v))
            }
        }
    }
    for &(i, j, c) in &points {
        for &(a, b, v) in &points {
            if c != v || !(i == a && j < b || j == b && i < a) {
                continue;
            }
            let mut t = i;
            let mut l = j;
            let mut r = b;
            let mut u = a;
            while t > 0 && g[t - 1][j] != wall {
                t -= 1
            }
            while l > 0 && g[i][l - 1] != wall {
                l -= 1
            }
            while u + 1 < g.len() && g[u + 1][b] != wall {
                u += 1
            }
            while r + 1 < g[0].len() && g[a][r + 1] != wall {
                r += 1
            }
            for row in &mut z[t..=u] {
                for x in &mut row[l..=r] {
                    if *x != wall {
                        *x = if *x == 0 || *x == c { c } else { over }
                    }
                }
            }
        }
    }
    Some(z)
}
fn stencil(g: &Grid, ink: u8) -> Option<Grid> {
    let p: Vec<_> = g
        .iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v == ink).then_some((i, j)))
        })
        .collect();
    if p.len() < 2 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    let mut z = g.clone();
    for i in 0..g.len() - (b - t) {
        for j in 0..g[0].len() - (r - l) {
            if (t..=b).all(|a| {
                (l..=r).all(|d| g[i + a - t][j + d - l] == if g[a][d] == ink { 0 } else { g[a][d] })
            }) {
                for &(a, d) in &p {
                    z[i + a - t][j + d - l] = ink
                }
            }
        }
    }
    Some(z)
}
fn wedges(g: &Grid, c: u8, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut taken = vec![];
    for i in 0..g.len() {
        for j in 0..g[0].len() {
            if g[i][j] != c {
                continue;
            }
            for (u, v) in [(1isize, 0isize), (0, 1), (-1, 0), (0, -1)] {
                let pos = |d: isize, x: isize| {
                    (
                        (i as isize + u * d + v * x) as usize,
                        (j as isize + v * d - u * x) as usize,
                    )
                };
                let mark = |(a, b): (usize, usize)| g.get(a).and_then(|r| r.get(b)) == Some(&c);
                let mut extent = 0;
                let mut limbs = 0;
                for side in [-1, 1] {
                    let mut end = 0;
                    for d in 1..=g.len().max(g[0].len()) as isize {
                        if mark(pos(d, side * d)) {
                            end = d
                        } else if d - end >= 2 {
                            break;
                        }
                    }
                    if end > 0 {
                        limbs += 1;
                        extent = extent.max(end)
                    }
                }
                if limbs != 2 {
                    continue;
                }
                if taken.contains(&(i, j)) {
                    return None;
                }
                taken.push((i, j));
                for d in 1..=extent {
                    for x in -d..=d {
                        let (a, b) = pos(d, x);
                        if let Some(cell) = z.get_mut(a).and_then(|r| r.get_mut(b)) {
                            if *cell != c {
                                *cell = ink
                            }
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn turn_about(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let mut p = g.iter().enumerate().flat_map(|(i, r)| {
        r.iter()
            .enumerate()
            .filter_map(move |(j, &v)| (v == c).then_some((i, j)))
    });
    let (a, b) = p.next()?;
    if p.next().is_some() {
        return None;
    }
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v > 0 {
                *z.get_mut((2 * a).checked_sub(i)?)?
                    .get_mut((2 * b).checked_sub(j)?)? = v
            }
        }
    }
    Some(z)
}
fn pools(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut free = vec![vec![1; g[0].len()]; g.len()];
    for p in parts(g, false, true, 0) {
        let wall = p.len() > 3;
        for (i, j) in p {
            if wall {
                free[i][j] = 0
            } else {
                z[i][j] = 0
            }
        }
    }
    for p in parts(&free, false, true, 0) {
        if p.iter()
            .any(|&(i, j)| i == 0 || j == 0 || i + 1 == g.len() || j + 1 == g[0].len())
        {
            continue;
        }
        let mut f = [0; 10];
        for &(i, j) in &p {
            f[g[i][j] as usize] += 1
        }
        let k = (1..10).max_by_key(|&i| f[i])?;
        if f[k] > 0 {
            for (i, j) in p {
                z[i][j] = k as u8
            }
        }
    }
    Some(z)
}
fn magnified(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let (h, w) = (g.len(), g[0].len());
    let wall = g
        .iter()
        .find(|r| r[0] > 0 && r.iter().all(|&v| v == r[0]))?[0];
    let n = g
        .iter()
        .position(|r| r.iter().all(|&v| v == wall))?
        .min(g.iter().rev().position(|r| r.iter().all(|&v| v == wall))?);
    if n < 2 || 2 * n + 2 > h.min(w) {
        return None;
    }
    for a in [1, h - 1 - 2 * n] {
        for b in [1, w - 1 - 2 * n] {
            let mut mask = vec![];
            let mut ok = true;
            for i in 0..n {
                for j in 0..n {
                    let y = a + 2 * i;
                    let x = b + 2 * j;
                    let c = g[y][x];
                    if c == wall || c != g[y + 1][x] || c != g[y][x + 1] || c != g[y + 1][x + 1] {
                        ok = false;
                        break;
                    }
                    if c > 0 {
                        mask.push((i, j, c))
                    }
                }
            }
            if !ok || mask.is_empty() {
                continue;
            }
            for i in (0..=h - n).step_by(n + 1) {
                for j in (0..=w - n).step_by(n + 1) {
                    if mask
                        .iter()
                        .all(|&(y, x, _)| g[i + y][j + x] != wall && g[i + y][j + x] != 0)
                    {
                        for &(y, x, c) in &mask {
                            z[i + y][j + x] = c
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn chambers(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let mut f = [0; 10];
        for &(i, j) in &p {
            f[g[i][j] as usize] += 1
        }
        let c = (1..10).find(|&i| f[i] == 1)? as u8;
        for (i, j) in p {
            if i > 0
                && j > 0
                && i + 1 < g.len()
                && j + 1 < g[0].len()
                && (i - 1..=i + 1).all(|a| (j - 1..=j + 1).all(|b| g[a][b] != 0))
            {
                z[i][j] = c
            }
        }
    }
    Some(z)
}
fn solid(g: &Grid, ink: u8, n: usize) -> Option<Grid> {
    let mut z = g.clone();
    for i in n..=g.len() {
        for j in n..=g[0].len() {
            let c = g[i - 1][j - 1];
            if (i - n..i).all(|a| (j - n..j).all(|b| g[a][b] == c)) {
                for r in &mut z[i - n..i] {
                    r[j - n..j].fill(ink)
                }
            }
        }
    }
    Some(z)
}
fn pieces(g: &Grid, noise: u8) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let mut free = vec![vec![1; g[0].len()]; g.len()];
    let mut tiles = vec![];
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let c = g[t][l];
        if p.len() == (b - t + 1) * (r - l + 1) {
            if c != noise {
                tiles.push((b - t + 1, r - l + 1, c))
            }
        } else {
            for (i, j) in p {
                free[i][j] = 0;
                z[i][j] = c
            }
        }
    }
    let mut holes = vec![];
    for p in parts(&free, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if t == 0 || l == 0 || b + 1 == g.len() || r + 1 == g[0].len() {
            continue;
        }
        holes.extend(p);
    }
    if holes.is_empty()
        || tiles.len() > 20
        || holes.len() != tiles.iter().map(|&(a, b, _)| a * b).sum::<usize>()
    {
        return None;
    }
    holes.sort_unstable();
    tiles.sort_by_key(|&(h, w, _)| std::cmp::Reverse(h * w));
    for &(i, j) in &holes {
        z[i][j] = 10
    }
    fn search(
        z: &mut Grid,
        holes: &[(usize, usize)],
        tiles: &[(usize, usize, u8)],
        mut used: u32,
        budget: &mut usize,
    ) -> bool {
        if *budget == 0 {
            return false;
        }
        *budget -= 1;
        let Some(&(i, j)) = holes.iter().find(|&&(i, j)| z[i][j] == 10) else {
            return true;
        };
        let mut last = None;
        for (k, &(a, b, c)) in tiles.iter().enumerate() {
            if used & (1 << k) != 0 || last == Some((a, b)) || i + a > z.len() || j + b > z[0].len()
            {
                continue;
            }
            last = Some((a, b));
            if z[i..i + a]
                .iter()
                .all(|r| r[j..j + b].iter().all(|&v| v == 10))
            {
                for r in &mut z[i..i + a] {
                    r[j..j + b].fill(c)
                }
                used |= 1 << k;
                if search(z, holes, tiles, used, budget) {
                    return true;
                }
                used ^= 1 << k;
                for r in &mut z[i..i + a] {
                    r[j..j + b].fill(10)
                }
            }
        }
        false
    }
    search(&mut z, &holes, &tiles, 0, &mut 10000).then_some(z)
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

    fit("linked_rooms", &chambers);
    fit("seed_majority", &pools);
    fit("scaled_mask", &magnified);
    fit("tail_shift", &crawl);
    fit("cross_cancel", &cross);
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for k in 1..10 {
        if f[k] == 1 {
            fit("pivot_half_turn", &|g| turn_about(g, k as u8))
        }
        if f[k] > 0 && h[k] == 0 {
            fit("socket_tiles", &|g| pieces(g, k as u8))
        }
        if h[k] > f[k] {
            for n in 3..=6 {
                fit("solid_regions", &|g| solid(g, k as u8, n))
            }
            for c in 1..10 {
                if f[c] >= 3 && f[c] == h[c] {
                    fit("angle_fill", &|g| wedges(g, c as u8, k as u8))
                }
            }
            fit("wall_paths", &|g| blocks(g, k as u8));
            fit("masked_copy", &|g| stencil(g, k as u8))
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn moves_around_noncentral_anchor() {
        assert_eq!(
            turn_about(&vec![vec![1, 7, 0, 0]], 7),
            Some(vec![vec![0, 7, 1, 0]])
        );
        assert_eq!(turn_about(&vec![vec![7, 0, 1]], 7), None);
    }
    #[test]
    fn exact_cover_preserves_tile_inventory() {
        let mut g = vec![
            vec![9, 9, 9, 9, 9, 0, 6],
            vec![9, 0, 0, 0, 9, 0, 6],
            vec![9, 0, 0, 0, 9, 0, 0],
            vec![9, 9, 9, 9, 9, 0, 0],
            vec![0; 7],
            vec![3, 3, 0, 0, 0, 0, 0],
            vec![3, 3, 0, 0, 0, 0, 0],
        ];
        let y = pieces(&g, 5).unwrap();
        assert_eq!(y[1], vec![9, 3, 3, 6, 9, 0, 0]);
        assert_eq!(y[2], y[1]);
        g[0][6] = 0;
        assert!(pieces(&g, 5).is_none());
    }
    #[test]
    fn inconsistent_demonstrations_reject_pivot() {
        let x = vec![vec![0, 3, 7, 0, 0]];
        let y = turn_about(&x, 7).unwrap();
        assert!(!learn(&[x.clone(), x.clone()], &[y, x.clone()], &x)
            .1
            .iter()
            .any(|(s, _)| *s == "pivot_half_turn"));
    }
}

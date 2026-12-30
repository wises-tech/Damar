//! Learn which relations between sparse landmarks determine completed strokes.
use super::*;
type Point = (usize, usize);
fn points(g: &Grid) -> Vec<Point> {
    g.iter()
        .enumerate()
        .flat_map(|(i, row)| {
            row.iter()
                .enumerate()
                .filter_map(move |(j, &c)| (c != 0).then_some((i, j)))
        })
        .collect()
}

fn segment(z: &mut Grid, (i, j): Point, (a, b): Point, c: u8) -> Option<()> {
    let (dy, dx) = (a as isize - i as isize, b as isize - j as isize);
    if dx != 0 && dy != 0 && dx.abs() != dy.abs() {
        return None;
    }
    for k in 0..=dy.abs().max(dx.abs()) {
        let y = i.wrapping_add_signed(k * dy.signum());
        let x = j.wrapping_add_signed(k * dx.signum());
        let cell = z.get_mut(y)?.get_mut(x)?;
        if *cell == 0 {
            *cell = c
        }
    }
    Some(())
}

fn diagonal(z: &mut Grid, (i, j): Point, (y, x): Point, c: u8, inset: usize) -> Option<()> {
    let (dy, dx) = (y as isize - i as isize, x as isize - j as isize);
    let steps = dy.unsigned_abs().min(dx.unsigned_abs());
    if steps <= inset {
        return None;
    }
    let k = (steps - inset) as isize;
    let a = (
        i.wrapping_add_signed(dy.signum() * k),
        j.wrapping_add_signed(dx.signum() * k),
    );
    let b = if dy.abs() > dx.abs() {
        (y.wrapping_add_signed(-dy.signum() * inset as isize), a.1)
    } else {
        (a.0, x.wrapping_add_signed(-dx.signum() * inset as isize))
    };
    segment(z, (i, j), a, c)?;
    segment(z, a, b, c)?;
    segment(z, b, (y, x), c)
}
fn links(g: &Grid, p: &[Point], mode: usize, ink: u8) -> Option<Grid> {
    if p.len() != 2 {
        return None;
    }
    let (mut a, mut b) = (p[0], p[1]);
    if g[a.0][a.1] > g[b.0][b.1] {
        std::mem::swap(&mut a, &mut b)
    }
    let mut z = g.clone();
    if mode < 2 {
        diagonal(&mut z, a, b, ink, mode)?
    } else if mode < 4 {
        diagonal(&mut z, b, a, ink, mode - 2)?
    } else {
        diagonal(&mut z, a, b, ink, 0)?;
        diagonal(&mut z, b, a, ink, 0)?
    }
    Some(z)
}

fn elbow_chain(g: &Grid, p: &[Point], mode: usize, c: u8) -> Option<Grid> {
    if !(3..=8).contains(&p.len()) {
        return None;
    }
    let mut z = g.clone();
    let mut order = p.to_vec();
    order.sort_by_key(|&(i, j)| g[i][j]);
    let mid = order.remove(mode / 2);
    let prev = mid;
    for (idx, pt) in order.into_iter().enumerate() {
        let corner = if (mode % 2 == 0) ^ (idx % 2 == 1) {
            (pt.0, prev.1)
        } else {
            (prev.0, pt.1)
        };
        segment(&mut z, prev, corner, c)?;
        segment(&mut z, corner, pt, c)?;
    }
    Some(z)
}

fn nearest_edges(g: &Grid, p: &[Point]) -> Option<Grid> {
    let mut z = g.clone();
    for &(i, j) in p {
        let a = if 2 * i < g.len() { 0 } else { g.len() - 1 };
        let b = if 2 * j < g[0].len() {
            0
        } else {
            g[0].len() - 1
        };
        segment(&mut z, (i, j), (a, j), g[i][j])?;
        segment(&mut z, (i, j), (i, b), g[i][j])?;
    }
    Some(z)
}
fn pair_edges(g: &Grid, p: &[Point], vertical: bool) -> Option<Grid> {
    let mut z = g.clone();
    let mut linked = false;
    for &(i, j) in p {
        if if vertical {
            i != 0 && i + 1 != g.len()
        } else {
            j != 0 && j + 1 != g[0].len()
        } {
            continue;
        }
        let c = g[i][j];
        let mut other = p
            .iter()
            .copied()
            .filter(|&(a, b)| a != i && b != j && g[a][b] == c);
        let Some((a, b)) = other.next() else {
            let end = if vertical {
                (if i == 0 { g.len() - 1 } else { 0 }, j)
            } else {
                (i, if j == 0 { g[0].len() - 1 } else { 0 })
            };
            segment(&mut z, (i, j), end, c)?;
            continue;
        };
        if other.next().is_some() {
            return None;
        }
        let corner = if vertical { (a, j) } else { (i, b) };
        linked = true;
        segment(&mut z, (i, j), corner, c)?;
        segment(&mut z, corner, (a, b), c)?;
    }
    linked.then_some(z)
}

fn center(g: &Grid, p: &[Point], c: u8, frame: bool) -> Option<Grid> {
    if p.len() < 3 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(p);
    let mut z = g.clone();
    if !frame {
        let (i, j) = ((t + b) / 2, (l + r) / 2);
        z[i][j] = c;
        for &(a, d) in p {
            let y = i.wrapping_add_signed((a as isize - i as isize).signum());
            let x = j.wrapping_add_signed((d as isize - j as isize).signum());
            z[y][x] = g[a][d];
        }
    } else {
        for &(y, x) in p {
            let color = g[y][x];
            if y == t || y == b {
                segment(&mut z, (y, l), (y, r), color)?
            }
        }
        for &(y, x) in p {
            if x == l || x == r {
                segment(&mut z, (t, x), (b, x), g[y][x])?
            }
        }
        for &(y, x) in p {
            if y != t && y != b && x != l && x != r {
                segment(&mut z, (y, l), (y, r), c)?;
                segment(&mut z, (t, x), (b, x), c)?
            }
        }
    }
    Some(z)
}

fn continue_vector(g: &Grid, p: &[Point], ink: u8) -> Option<Grid> {
    if p.len() < 2 {
        return None;
    }
    let d = (
        p[1].0 as isize - p[0].0 as isize,
        p[1].1 as isize - p[0].1 as isize,
    );
    let mut z = g.clone();
    let mut a = p[0];
    let mut k = 1;
    loop {
        a = (a.0.wrapping_add_signed(d.0), a.1.wrapping_add_signed(d.1));
        if a.0 >= g.len() || a.1 >= g[0].len() {
            break;
        }
        if k < p.len() {
            if a != p[k] {
                return None;
            }
        } else {
            z[a.0][a.1] = ink
        }
        k += 1;
    }
    (k >= p.len()).then_some(z)
}

fn copy_strip(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut library = BTreeMap::new();
    for row in g {
        let mut j = 0;
        while j < row.len() {
            if row[j] == 0 {
                j += 1;
                continue;
            }
            let start = j;
            while j < row.len() && row[j] != 0 {
                j += 1
            }
            if j - start > 1 {
                for k in start..j {
                    if library
                        .insert(row[k], (k - start, &row[start..j]))
                        .is_some()
                    {
                        return None;
                    }
                }
            }
        }
    }
    if library.is_empty() {
        return None;
    }
    for (y, row) in g.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if c == 0 {
                continue;
            }
            let &(offset, run) = library.get(&c)?;
            for (i, &a) in run.iter().enumerate() {
                if let Some(j) = (x + i).checked_sub(offset).filter(|&j| j < row.len()) {
                    if z[y][j] != 0 && z[y][j] != a {
                        return None;
                    }
                    z[y][j] = a
                }
            }
        }
    }
    Some(z)
}

fn growing_tiles(g: &Grid, p: &[Point]) -> Option<Grid> {
    if p.len() < 2 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(p);
    let mut z = g.clone();
    let mut left = r + 1;
    let mut scale = 2;
    while left < g[0].len() {
        let top = (t + b + 1) as isize / 2 - ((b - t + 1) * scale / 2) as isize;
        for (y, row) in z.iter_mut().enumerate() {
            let rel = y as isize - top;
            if rel < 0 {
                continue;
            }
            let a = t + rel as usize / scale;
            if a > b {
                continue;
            }
            for j in left..row.len().min(left + (r - l + 1) * scale) {
                row[j] = g[a][l + (j - left) / scale]
            }
        }
        left += (r - l + 1) * scale;
        scale *= 2;
    }
    Some(z)
}

fn cross_stamp(g: &Grid, p: &[Point], a: u8, b: u8, c: u8, period: usize) -> Option<Grid> {
    if p.len() != 5 {
        return None;
    }
    let (t, l, last, r, _, _) = topology::anatomy(p);
    if last != t + 2 || r != l + 2 {
        return None;
    }
    let mut z = g.clone();
    for (i, row) in z.iter_mut().enumerate() {
        for (j, v) in row.iter_mut().enumerate() {
            if *v != 0 {
                continue;
            }
            let (dy, dx) = (i.abs_diff(t + 1), j.abs_diff(l + 1));
            if dy == dx {
                *v = a
            } else if dx == 0 || dy == 0 {
                *v = if dy.max(dx) % (period) == 1 { c } else { b }
            }
        }
    }
    Some(z)
}
fn stair(g: &Grid, ink: u8, vertical_first: bool) -> Option<Grid> {
    let src = scene::pixels(g, ink);
    if src.len() != 1 {
        return None;
    }
    let (mut i, mut j) = src[0];
    let mut z = g.clone();
    let mut up = vertical_first;
    for _ in 0..g.len() + g[0].len() {
        let (y, x) = if up {
            (i.wrapping_sub(1), j)
        } else {
            (i, j + 1)
        };
        if y >= g.len() || x >= g[0].len() {
            break;
        }
        if g[y][x] != 0 {
            if up {
                j += 1
            } else {
                i = i.wrapping_sub(1)
            }
            if i >= g.len() || j >= g[0].len() || g[i][j] != 0 {
                break;
            }
        } else {
            i = y;
            j = x;
            up = !up
        }
        z[i][j] = ink
    }
    Some(z)
}
fn spokes(g: &Grid, p: &[Point]) -> Option<Grid> {
    if p.len() < 2 {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(p);
    let mut z = g.clone();
    let (y, x) = ((t + b) / 2, (l + r) / 2);
    for &(i, j) in p {
        let (a, d) = (
            (i as isize - y as isize).signum(),
            (j as isize - x as isize).signum(),
        );
        if a == 0 && d == 0 {
            continue;
        }
        for k in 1..30 {
            let (u, v) = (i.wrapping_add_signed(k * a), j.wrapping_add_signed(k * d));
            if u >= g.len() || v >= g[0].len() {
                break;
            }
            if z[u][v] == 0 {
                z[u][v] = g[i][j]
            }
        }
    }
    Some(z)
}

fn spine(g: &Grid, p: &[Point], ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut best = None;
    for &a in p {
        for &b in p {
            if a >= b || a.0 != b.0 && a.1 != b.1 {
                continue;
            }
            let len = a.0.abs_diff(b.0) + a.1.abs_diff(b.1);
            best = best.max(Some((len, a, b)));
        }
    }
    let (_, a, b) = best?;
    segment(&mut z, a, b, ink)?;
    for &(i, j) in p {
        segment(
            &mut z,
            (i, j),
            if a.0 == b.0 { (a.0, j) } else { (i, a.1) },
            ink,
        )?
    }
    Some(z)
}

fn axis_backfill(g: &Grid, reverse: bool) -> Option<Grid> {
    let mut z = g.clone();
    let bottom = if reverse { 0 } else { g.len() - 1 };
    for j in 0..g[0].len() {
        let mut ink = g[bottom][j];
        if ink == 0 {
            continue;
        }
        for i in 0..g.len() {
            let y = if reverse { i } else { bottom - i };
            if g[y][j] != 0 {
                ink = g[y][j]
            }
            z[y][j] = ink;
        }
    }
    Some(z)
}
fn bands(g: &Grid, p: &[Point], tie: bool) -> Option<Grid> {
    let mut z = g.clone();
    let n = g.len();
    let w = g[0].len();
    for i in 0..n {
        let &(y, x) = p
            .iter()
            .min_by_key(|&&(a, _)| (i.abs_diff(a), if tie { n - a } else { a }))?;
        for j in 0..w {
            if i == 0 || i + 1 == n || i == y || j == 0 || j + 1 == w {
                z[i][j] = g[y][x]
            }
        }
    }
    Some(z)
}

fn central_bar(g: &Grid, ink: u8) -> Option<Grid> {
    let n = g.len();
    let mut z = g.clone();
    let k = (1..n - 1).find(|&i| g[i][0] != 0 && g[i].iter().all(|&c| c == g[i][0]))?;
    let count = |i: usize| g[i].iter().filter(|&&c| c != 0).count();
    let range = if count(0) > count(n - 1) {
        1..k
    } else {
        k + 1..n - 1
    };
    for j in 0..g[0].len() {
        if g[0][j] != 0 && g[0][j] == g[n - 1][j] {
            for i in range.clone() {
                if g[i][j] == 0 {
                    z[i][j] = ink
                }
            }
        }
    }
    Some(z)
}
fn falling(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let floor = (0..h).find(|&i| g[i][0] != 0 && g[i].iter().all(|&c| c == g[i][0]))?;
    let mut z = vec![vec![0; w]; h];
    z[floor] = g[floor].clone();
    for (i, row) in g.iter().enumerate() {
        if i == floor {
            continue;
        }
        for (j, &c) in row.iter().enumerate() {
            if c == 0 {
                continue;
            }
            if i.abs_diff(floor) == 1 {
                for k in 1..w {
                    let y = if i < floor { i.wrapping_sub(k) } else { i + k };
                    if y >= h {
                        break;
                    }
                    for x in [j.wrapping_sub(k), j + k] {
                        if x < w {
                            z[y][x] = c
                        }
                    }
                }
            } else {
                z[if i < floor { i + 1 } else { i - 1 }][j] = c
            }
        }
    }
    Some(z)
}
fn colored_spiral(g: &Grid, p: &[Point], cw: bool) -> Option<Grid> {
    if p.len() != 3 {
        return None;
    }
    let mut z = g.clone();
    let (mut i, mut j) = p[2];
    let palette = [g[p[0].0][p[0].1], g[p[1].0][p[1].1]];
    for &(y, x) in &p[..2] {
        z[y][x] = 0
    }
    let mut dir = 2;
    for n in 1..=30 {
        for _ in 0..2 {
            let (a, b) = [(0isize, 1isize), (1, 0), (0, -1), (-1, 0)][dir];
            for _ in 0..2 * n {
                i = i.wrapping_add_signed(a);
                j = j.wrapping_add_signed(b);
                if i >= g.len() || j >= g[0].len() {
                    return Some(z);
                }
                z[i][j] = palette[dir % 2];
            }
            dir = (dir + if cw { 1 } else { 3 }) % 4;
        }
    }
    None
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut adds = BTreeSet::new();
    for (x, y) in xs.iter().zip(ys) {
        for (&a, &b) in x.iter().flatten().zip(y.iter().flatten()) {
            if a != b {
                if a != 0 {
                    let mut hits = vec![];
                    for flag in [false, true] {
                        if xs
                            .iter()
                            .zip(ys)
                            .all(|(x, y)| colored_spiral(x, &points(x), flag).as_ref() == Some(y))
                        {
                            if let Some(z) = colored_spiral(test, &points(test), flag) {
                                hits.push(("colored_spiral", z))
                            }
                        }
                    }
                    return (2, hits);
                }
                adds.insert(b);
            }
        }
    }
    if adds.is_empty() {
        return (0, vec![]);
    }
    let landmarks = xs.iter().chain([test]).map(points).collect::<Vec<_>>();
    let mut n = 0;
    let mut hits = vec![];
    let mut fit = |name: &'static str, op: &dyn Fn(&Grid, &[Point]) -> Option<Grid>| {
        n += 1;
        if xs
            .iter()
            .zip(ys)
            .zip(&landmarks)
            .all(|((x, y), p)| op(x, p).as_ref() == Some(y))
        {
            if let Some(z) = op(test, landmarks.last().unwrap()) {
                if !hits.iter().any(|(k, g)| *k == name && *g == z) {
                    hits.push((name, z))
                }
            }
        }
    };
    fit("falling", &|g, _| falling(g));
    for flag in [true, false] {
        fit("edge_backfill", &|g, _| axis_backfill(g, flag))
    }
    fit("strip_legend", &|g, _| copy_strip(g));
    fit("growing_tiles", &growing_tiles);
    if landmarks.iter().any(|p| p.len() > 40) {
        return (n, hits);
    }
    fit("spokes", &spokes);
    for flag in [true, false] {
        fit("nearest_bands", &|g, p| bands(g, p, flag))
    }
    fit("nearest_edges", &nearest_edges);
    for axis in [true, false] {
        fit("paired_edges", &|g, p| pair_edges(g, p, axis))
    }
    for &c in &adds {
        fit("inner_landmarks", &|g, p| center(g, p, c, false));
        fit("extreme_frame", &|g, p| center(g, p, c, true));
        for up in [true, false] {
            fit("staircase", &|g, _| stair(g, c, up))
        }
    }
    if adds.len() == 1 {
        let c = *adds.first().unwrap();
        fit("spine", &|g, p| spine(g, p, c));
        fit("central_bar", &|g, _| central_bar(g, c));
        fit("vector_extension", &|g, p| continue_vector(g, p, c));
        for mode in 0..5 {
            fit("diagonal_link", &|g, p| links(g, p, mode, c))
        }
        for mode in 0..6 {
            fit("elbow_chain", &|g, p| elbow_chain(g, p, mode, c))
        }
    }
    if adds.len() == 3 && landmarks.iter().all(|p| p.len() == 5) {
        for &a in &adds {
            for &b in &adds {
                for &c in &adds {
                    if a != b && b != c && a != c {
                        for period in 2..=6 {
                            fit("radial_period", &|g, p| cross_stamp(g, p, a, b, c, period))
                        }
                    }
                }
            }
        }
    }
    (n, hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vector_generalizes_to_longer_grids() {
        let x = vec![vec![0, 5, 0, 5, 0, 5, 0, 0, 0, 0]];
        assert_eq!(
            continue_vector(&x, &points(&x), 3),
            Some(vec![vec![0, 5, 0, 5, 0, 5, 0, 3, 0, 3]])
        );
    }
    #[test]
    fn junction_routes_turn_at_the_inferred_corner() {
        let g = vec![vec![0, 0, 1], vec![0, 0, 0], vec![2, 0, 3]];
        assert_eq!(elbow_chain(&g, &points(&g), 5, 4).unwrap()[1][2], 4);
    }
    #[test]
    fn edge_cases_stay_bounded() {
        for (h, w) in [(1, 1), (1, 30), (30, 1), (30, 30), (8, 13)] {
            let mut x = vec![vec![0; w]; h];
            x[0][0] = 1;
            let mut y = x.clone();
            y[h - 1][w - 1] = 3;
            let (_, hits) = learn(&[x.clone()], &[y], &x);
            assert!(hits
                .iter()
                .all(|(_, g)| g.len() == h && g.iter().all(|row| row.len() == w)));
        }
    }
}

//! Reconstruct layered objects and partially observed symmetric fields.
use super::*;
fn inner(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut ps = parts(g, false, true, 0);
    ps.sort_by_key(|p| p.len());
    for p in ps {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if t == b
            || l == r
            || p.len() != 2 * (r - l + b - t)
            || p.iter().any(|&(i, j)| i != t && i != b && j != l && j != r)
        {
            continue;
        }
        for i in t + 1..b {
            for j in l + 1..r {
                if g[i][j] != 0 {
                    z[i][j] = g[t][l]
                }
            }
        }
    }
    Some(z)
}
fn bridge(g: &Grid, ink: u8, mode: usize) -> Option<Grid> {
    let mut z = g.clone();
    let ps = parts(g, false, true, 0);
    if ps.len() > 40 {
        return None;
    }
    for p in &ps {
        let (t, l, b, r, _, _) = topology::anatomy(p);
        if p.len() != (b - t + 1) * (r - l + 1) {
            return None;
        }
        for q in &ps {
            let (a, d, e, f, _, _) = topology::anatomy(q);
            if g[t][l] != g[a][d] {
                continue;
            }
            if (mode == 0
                || mode == 1 && l + r == d + f
                || mode == 2 && ((l >= d && r <= f) || (l <= d && r >= f)))
                && b < a
                && (b + 1..a).all(|i| (l.max(d)..=r.min(f)).all(|j| g[i][j] == 0))
            {
                for i in b + 1..a {
                    for j in l.max(d) + 1..r.min(f) {
                        if g[i][j] == 0 {
                            z[i][j] = ink
                        }
                    }
                }
            }
            if (mode == 0
                || mode == 1 && t + b == a + e
                || mode == 2 && ((t >= a && b <= e) || (t <= a && b >= e)))
                && r < d
                && (t.max(a)..=b.min(e)).all(|i| (r + 1..d).all(|j| g[i][j] == 0))
            {
                for i in t.max(a) + 1..b.min(e) {
                    for j in r + 1..d {
                        if g[i][j] == 0 {
                            z[i][j] = ink
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn cascade(g: &Grid, key: u8) -> Option<Grid> {
    let mut z = g.clone();
    let colors: Vec<_> = g
        .iter()
        .flatten()
        .copied()
        .filter(|&v| v != 0 && v != key)
        .collect();
    if colors.is_empty() {
        return None;
    }
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if g[p[0].0][p[0].1] != key {
            continue;
        }
        if b - t != r - l {
            return None;
        }
        let n = p.iter().filter(|&&(i, _)| i == t).count();
        let rev = g[t][l] != key;
        if n == 0 || t + n > b + 1 {
            return None;
        }
        for k in 0..=b + 1 - t - n {
            let j = if rev { r + 1 - n - k } else { l + k };
            for row in &mut z[t + k..t + k + n] {
                row[j..j + n].fill(colors[k % colors.len()])
            }
        }
    }
    Some(z)
}
fn tiled(g: &Grid, n: usize, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    let h = g.len();
    let w = g[0].len();
    let t = if h % n == 0 {
        0
    } else {
        g.iter().position(|r| r.iter().any(|&v| v != 0))?
    };
    let l = if w % n == 0 {
        0
    } else {
        (0..w).find(|&j| g.iter().any(|r| r[j] != 0))?
    };
    for a in (t + n..=h).step_by(n) {
        for d in (l + n..=w).step_by(n) {
            if (a - n..a).any(|i| (d - n..d).any(|j| g[i][j] != 0)) {
                for row in &mut z[a - n..a] {
                    for v in &mut row[d - n..d] {
                        if *v == 0 {
                            *v = ink
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn symmetry(g: &Grid, mask: u8) -> Option<Grid> {
    let n = g.len();
    if n != g[0].len() {
        return None;
    }
    let mut z = g.clone();
    for i in 0..n {
        for j in 0..n {
            if g[i][j] != mask {
                continue;
            }
            let mut done = false;
            for (a, b) in [
                (i, n.next_power_of_two() - 1 - j),
                (n.next_power_of_two() - 1 - i, j),
                (n.next_power_of_two() - 1 - i, n.next_power_of_two() - 1 - j),
            ] {
                if a < n && b < n && g[a][b] != mask {
                    z[i][j] = g[a][b];
                    done = true;
                    break;
                }
            }
            if !done {
                let y = i.min(n.next_power_of_two() - 1 - i);
                let x = j.min(n.next_power_of_two() - 1 - j);
                z[i][j] = g[x][y];
            }
        }
    }
    Some(z)
}
fn exemplars(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut legends = vec![];
    let mut items = vec![];
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b + 1 - t == g.len() || r + 1 - l == g[0].len() {
            let tile: Grid = g[t..=b].iter().map(|r0| r0[l..=r].to_vec()).collect();
            for q in parts(&tile, false, false, tile[0][0]) {
                let (a, d, e, f, _, _) = topology::anatomy(&q);
                legends.push(
                    tile[a..=e]
                        .iter()
                        .map(|row| {
                            row[d..=f]
                                .iter()
                                .map(|&v| if v == tile[0][0] { 0 } else { v })
                                .collect()
                        })
                        .collect::<Grid>(),
                )
            }
        } else {
            items.push((t, l, b, r))
        }
    }
    if legends.is_empty() || legends.len() > 12 {
        return None;
    }
    for (t, l, b, r) in items {
        let v = g[t][l];
        let mono = (t..=b).all(|i| (l..=r).all(|j| g[i][j] == v));
        'legends: for s in &legends {
            let mut offsets = vec![];
            if mono {
                let p: Vec<_> = s
                    .iter()
                    .enumerate()
                    .flat_map(|(i, row)| {
                        row.iter()
                            .enumerate()
                            .filter_map(move |(j, &w)| (w == v).then_some((i, j)))
                    })
                    .collect();
                if p.is_empty() {
                    continue;
                }
                let (a, d, e, f, _, _) = topology::anatomy(&p);
                if (s.len() == b - t + 1) == (s[0].len() == r - l + 1)
                    && e - a == b - t
                    && f - d == r - l
                {
                    offsets.push((a, d))
                }
            } else {
                for a in 0..s.len().saturating_sub(b - t) {
                    for d in 0..s[0].len().saturating_sub(r - l) {
                        if (t..=b).all(|i| (l..=r).all(|j| g[i][j] == s[i - t + a][j - l + d])) {
                            offsets.push((a, d))
                        }
                    }
                }
            }
            if offsets.len() != 1 {
                continue;
            }
            let (a, d) = offsets[0];
            if a > t || d > l || t - a + s.len() > g.len() || l - d + s[0].len() > g[0].len() {
                continue;
            }
            for (i, row) in s.iter().enumerate() {
                for (j, &v) in row.iter().enumerate() {
                    if v != 0 {
                        z[t - a + i][l - d + j] = v
                    }
                }
            }
            break 'legends;
        }
    }
    Some(z)
}
fn diamonds(g: &Grid, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        for (i, j) in p {
            let mut ray = |u: isize, v: isize, limit: usize| {
                for k in 1..=limit {
                    let Some(c) = z
                        .get_mut((i as isize + u * k as isize) as usize)
                        .and_then(|row| row.get_mut((j as isize + v * k as isize) as usize))
                    else {
                        break;
                    };
                    if *c == 0 {
                        *c = ink
                    }
                }
            };
            if i == t || i == b {
                let a = (l..=r).find(|&x| g[i][x] != 0)?;
                let d = (l..=r).rfind(|&x| g[i][x] != 0)?;
                ray(if i == t { -1 } else { 1 }, 0, (j - a).min(d - j))
            }
            if j == l || j == r {
                let a = (t..=b).find(|&y| g[y][j] != 0)?;
                let d = (t..=b).rfind(|&y| g[y][j] != 0)?;
                ray(0, if j == l { -1 } else { 1 }, (i - a).min(d - i))
            }
        }
    }
    Some(z)
}
fn missing(g: &Grid, key: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut anchors = vec![];
    let p: Vec<_> = g
        .iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v != 0 && v != key).then_some((i, j)))
        })
        .collect();
    if p.is_empty() || p.len() > 24 {
        return None;
    }
    for i in 2..g.len() {
        for j in 2..g[0].len() {
            let corners = [(i - 2, j - 2), (i - 2, j), (i, j - 2), (i, j)];
            let mut gaps = corners.iter().filter(|&&(a, b)| g[a][b] != key);
            if let Some(&(a, b)) = gaps.next() {
                if gaps.next().is_none() {
                    anchors.push((
                        a,
                        b,
                        if a == i { 1isize } else { -1 },
                        if b == j { 1isize } else { -1 },
                    ))
                }
            }
        }
    }
    let &(u, v, dy, dx) = anchors.iter().min_by_key(|&&(i, j, _, _)| {
        p.iter()
            .map(|&(a, b)| i.abs_diff(a) + j.abs_diff(b))
            .sum::<usize>()
    })?;
    for (i, j, y, x) in anchors {
        for &(a, b) in &p {
            let r = (i as isize + (a as isize - u as isize) * dy * y) as usize;
            let c = (j as isize + (b as isize - v as isize) * dx * x) as usize;
            if let Some(val) = z.get_mut(r).and_then(|row| row.get_mut(c)) {
                *val = g[a][b]
            }
        }
    }
    Some(z)
}
fn slider(g: &Grid) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let mut moving = vec![];
    'objects: for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let c = g[p[0].0][p[0].1];
        let h = b - t + 1;
        let w = r - l + 1;
        if w < 2 || h < 2 {
            return None;
        }
        for v in [true, false] {
            let (size, depth) = if v { (h, w) } else { (w, h) };
            let hist: Vec<_> = (0..size)
                .map(|k| {
                    p.iter()
                        .filter(|&&(i, j)| if v { i == t + k } else { j == l + k })
                        .count()
                })
                .collect();
            for end in [false, true] {
                let len = if end {
                    hist.iter().rev().take_while(|&&m| m == 1).count()
                } else {
                    hist.iter().take_while(|&&m| m == 1).count()
                };
                let centered = p.iter().any(|&(i, j)| {
                    if v {
                        i == if end { b } else { t } && j > l && j < r
                    } else {
                        j == if end { r } else { l } && i > t && i < b
                    }
                });
                if centered && len > 0 && len + 1 < size && p.len() == len + (size - len) * depth {
                    let a = t + usize::from(v && end) * len;
                    let d = l + usize::from(!v && end) * len;
                    moving.push((a, d, h - usize::from(v) * len, w - usize::from(!v) * len, c));
                    continue 'objects;
                }
            }
        }
        for row in &mut z[t..=b] {
            row[l..=r].fill(c)
        }
    }
    for (a, d, h, w, c) in moving {
        for row in &mut z[a..a + h] {
            row[d..d + w].fill(c)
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

    fit("sliding_blocks", &slider);
    fit("panel_legend", &exemplars);
    fit("outer_frame", &inner);
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for k in 1..10 {
        if f[k] >= 3 && f[k] == h[k] {
            fit("missing_vertex", &|g| missing(g, k as u8))
        }
        if h[k] > f[k] {
            fit("diamond_edges", &|g| diamonds(g, k as u8));
            // A shared centreline is stronger evidence than partial overlap.
            fit("bridge_centers", &|g| bridge(g, k as u8, 1));
            fit("bridge_contained", &|g| bridge(g, k as u8, 2));
            fit("bridge_overlap", &|g| bridge(g, k as u8, 0));
            for n in 2..=8 {
                fit("tile_complete", &|g| tiled(g, n, k as u8))
            }
        }
        if f[k] > 0 && h[k] == 0 {
            fit("occluded_squares", &|g| cascade(g, k as u8));
            fit("mirror_transpose", &|g| symmetry(g, k as u8))
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frames_preserve_empty_space() {
        let x = vec![vec![6; 5], vec![6, 0, 3, 0, 6], vec![6; 5]];
        assert_eq!(inner(&x).unwrap()[1], vec![6, 0, 6, 0, 6]);
    }
    #[test]
    fn slider_keeps_dimensions() {
        let x = vec![vec![7, 7, 0], vec![7, 7, 7], vec![7, 7, 0]];
        assert_eq!(slider(&x), Some(vec![vec![0, 7, 7]; 3]));
    }
    #[test]
    fn clipped_reflection_uses_transpose() {
        let mut x = vec![vec![1; 7]; 7];
        x[0][2] = 9;
        x[0][5] = 9;
        x[2][0] = 4;
        assert_eq!(symmetry(&x, 9).unwrap()[0][2], 4)
    }
}

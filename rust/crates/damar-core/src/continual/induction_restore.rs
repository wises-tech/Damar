//! Complete masked data from repeated measurements and symmetry.
use super::*;
fn orbit(g: &Grid, mask: u8, diagonal: bool) -> Option<Grid> {
    restore_patch(g, mask, diagonal, false)
}
pub(super) fn restore_patch(
    g: &Grid,
    mask: u8,
    diagonal: bool,
    missing_diagonal: bool,
) -> Option<Grid> {
    let n = g.len();
    if n != g[0].len() || n < 4 {
        return None;
    }
    for s in n / 2..=n + n / 2 {
        let mut z = g.clone();
        let mut ok = true;
        'check: for i in 0..n {
            for j in 0..n {
                let mut ink = mask;
                for y in [i, s.wrapping_sub(i)] {
                    for x in [j, s.wrapping_sub(j)] {
                        if y >= n || x >= n {
                            continue;
                        }
                        for v in [g[y][x], if diagonal { g[x][y] } else { mask }] {
                            if v != mask {
                                if ink != mask && ink != v {
                                    ok = false;
                                    break 'check;
                                }
                                ink = v
                            }
                        }
                    }
                }
                if missing_diagonal && ink == mask {
                    for y in [i, s.wrapping_sub(i)] {
                        for x in [j, s.wrapping_sub(j)] {
                            if y < n && x < n && g[x][y] != mask {
                                ink = g[x][y]
                            }
                        }
                    }
                }
                if ink == mask {
                    ok = false;
                    break 'check;
                }
                z[i][j] = ink
            }
        }
        if ok {
            return Some(z);
        }
    }
    None
}
fn denoise(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    if h < 6 || w < 6 {
        return None;
    }
    let mut best = h * w;
    let mut answer = None;
    for a in 1..=h / 2 {
        for b in 1..=w / 2 {
            let mut f = vec![[0usize; 10]; a * b];
            for (i, row) in g.iter().enumerate() {
                for (j, &v) in row.iter().enumerate() {
                    f[i % a * b + j % b][v as usize] += 1
                }
            }
            let mut cost = a * b + h * w;
            let mut mode = vec![];
            for row in &f {
                let c = (0..10).max_by_key(|&c| row[c])?;
                cost -= row[c];
                mode.push(c as u8)
            }
            if cost < best {
                best = cost;
                answer = Some(
                    (0..h)
                        .map(|i| (0..w).map(|j| mode[i % a * b + j % b]).collect())
                        .collect(),
                )
            }
        }
    }
    answer
}
fn rotate_zoom(g: &Grid, c: u8) -> Option<Grid> {
    let mut a = vec![];
    let mut d = vec![];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == c {
                d.push((i, j))
            } else if v != 0 {
                a.push((i, j))
            }
        }
    }
    if a.len() < 2 || d.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&a);
    let (y, x, u, v, _, _) = topology::anatomy(&d);
    let k = (u - y + 1) / (r - l + 1);
    if k == 0 || k * (b - t + 1) != v - x + 1 || k * (r - l + 1) != u - y + 1 {
        return None;
    }
    let mut z = g.clone();
    for i in y..=u {
        for j in x..=v {
            let value = g[b - (j - x) / k][l + (i - y) / k];
            if (value != 0) != (g[i][j] == c) {
                return None;
            }
            z[i][j] = value
        }
    }
    Some(z)
}
fn frame(g: &Grid) -> Option<Grid> {
    let groups = parts(g, true, false, 0);
    let boxes = groups
        .iter()
        .map(|p| topology::anatomy(p))
        .collect::<Vec<_>>();
    let &(t, l, b, r, _, _) = boxes.iter().find(|&&(i, j, y, x, _, _)| {
        y > i + 1 && x > j + 1 && (i + 1..y).any(|a| g[a][j + 1..x].iter().any(|&c| c != 0))
    })?;
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for (i, j, y, x, _, _) in boxes {
        if y - i != b - t || x - j != r - l {
            continue;
        }
        for a in i..=y {
            for d in j..=x {
                if g[t + a - i][l + d - j] != 0 {
                    z[a][d] = g[i][j]
                }
            }
        }
    }
    Some(z)
}
fn layer(g: &Grid) -> Option<Grid> {
    let p = parts(g, false, false, 0);
    let mut z = g.clone();
    let &(i, j) = p
        .iter()
        .find(|q| q.iter().any(|&(i, j)| g[i][j] != g[q[0].0][q[0].1]))?
        .first()?;
    let source = p.iter().find(|q| q.contains(&(i, j)))?;
    let (t, l, b, r, _, _) = topology::anatomy(source);
    let outer = g[t][l];
    let top = g[t][l..=r].iter().all(|&v| v == outer);
    let bottom = g[b][l..=r].iter().all(|&v| v == outer);
    let left = (t..=b).all(|i| g[i][l] == outer);
    let right = (t..=b).all(|i| g[i][r] == outer);
    let distance = |a: usize, d: usize, y: usize, x: usize| {
        [(top, a), (left, d), (bottom, y), (right, x)]
            .into_iter()
            .filter_map(|(e, n)| e.then_some(n))
            .min()
    };
    let mut palette = vec![];
    for i in t..=b {
        for j in l..=r {
            let k = distance(i - t, j - l, b - i, r - j)?;
            if palette.len() <= k {
                palette.resize(k + 1, None)
            }
            if palette[k].is_some_and(|v| v != g[i][j]) {
                return None;
            }
            palette[k] = Some(g[i][j]);
        }
    }
    for q in p {
        let (t, l, b, r, _, _) = topology::anatomy(&q);
        for (i, j) in q {
            let k = distance(i - t, j - l, b - i, r - j)?;
            z[i][j] = palette[k.min(palette.len() - 1)]?
        }
    }
    Some(z)
}
fn runs(v: &[usize]) -> Vec<(usize, usize)> {
    let mut out = vec![];
    let mut i = 0;
    while i < v.len() {
        if v[i] == 0 {
            i += 1;
            continue;
        }
        let start = i;
        while i < v.len() && v[i] > 0 {
            i += 1
        }
        out.push((start, i - start))
    }
    out
}
fn repeated(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut rows = g
        .iter()
        .map(|r| r.iter().filter(|&&v| v != 0).count())
        .collect::<Vec<_>>();
    let mut cols = (0..w)
        .map(|j| g.iter().filter(|r| r[j] != 0).count())
        .collect::<Vec<_>>();
    for v in [&mut rows, &mut cols] {
        let threshold = *v.iter().max()? / 2;
        for n in v.iter_mut() {
            if *n <= threshold {
                *n = 0
            }
        }
    }
    let ys = runs(&rows);
    let xs = runs(&cols);
    if ys.len() < 2 || xs.len() < 2 {
        return None;
    }
    let (a, d) = (ys[0].1, xs[0].1);
    if ys.iter().any(|q| q.1 != a) || xs.iter().any(|q| q.1 != d) {
        return None;
    }
    let mut z = vec![vec![0; w]; h];
    for i in 0..a {
        for j in 0..d {
            let mut f = [0; 10];
            for &(y, _) in &ys {
                for &(x, _) in &xs {
                    f[g[y + i][x + j] as usize] += 1
                }
            }
            let c = (0..10).max_by_key(|&v| f[v])? as u8;
            for &(y, _) in &ys {
                for &(x, _) in &xs {
                    z[y + i][x + j] = c
                }
            }
        }
    }
    Some(z)
}
fn rank_key(g: &Grid) -> Option<Grid> {
    let mut p = parts(g, true, false, 0);
    p.sort_by_key(Vec::len);
    let legend = p.pop()?;
    let f = counts(g);
    let mut keys = legend
        .iter()
        .copied()
        .filter(|&(i, j)| f[g[i][j] as usize] == 1)
        .collect::<Vec<_>>();
    if keys.len() != p.len() {
        return None;
    }
    let mut z = g.clone();
    keys.sort();
    p.sort_by_key(|q| {
        let (t, l, _, _, _, _) = topology::anatomy(q);
        (t, l)
    });
    for (q, (y, x)) in p.iter().zip(keys) {
        for &(i, j) in q {
            z[i][j] = g[y][x]
        }
    }
    Some(z)
}
fn bridge(g: &Grid, fill: u8) -> Option<Grid> {
    let mut z = g.clone();
    let f = counts(g);
    let c = (1..10).filter(|&k| f[k] > 0).min_by_key(|&k| f[k])? as u8;
    let pts = g
        .iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v == c).then_some((i, j)))
        })
        .collect::<Vec<_>>();
    if pts.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&pts);
    let (h, w) = (b - t + 1, r - l + 1);
    if h != w || h == 0 || (g.len() + h) % (h + 1) != 0 || (g[0].len() + w) % (w + 1) != 0 {
        return None;
    }
    let mut keys = vec![];
    for i in (1..g.len()).step_by(h + 1) {
        for j in (1..g[0].len()).step_by(w + 1) {
            if (0..h).all(|a| (0..w).all(|d| (g[t + a][l + d] != 0) == (g[i + a][j + d] != 0))) {
                keys.push((i, j))
            }
        }
    }
    for &(i, j) in &keys {
        for &(u, v) in &keys {
            if i == u || j == v {
                for y in i..u + h {
                    for x in j..v + w {
                        if g[y][x] != 0 {
                            z[y][x] = fill
                        }
                    }
                }
            }
        }
    }
    for (i, j) in keys {
        for row in &mut z[i..i + h] {
            for v in &mut row[j..j + w] {
                if *v != 0 {
                    *v = c
                }
            }
        }
    }
    Some(z)
}
fn align(g: &Grid, reverse: bool) -> Option<Grid> {
    let f = counts(g);
    let c = (1..10).max_by_key(|&k| f[k])?;
    if f[c] < 2 || f[c] > 64 {
        return None;
    }
    let pts = |k: usize| {
        g.iter()
            .enumerate()
            .flat_map(|(i, r)| {
                r.iter()
                    .enumerate()
                    .filter_map(move |(j, &v)| (v as usize == k).then_some((i, j)))
            })
            .collect::<Vec<_>>()
    };
    let mut shape = pts(c);
    if reverse {
        shape.reverse()
    }
    let mut z = g.clone();
    for v in 1..10 {
        if v == c || f[v] == 0 {
            continue;
        }
        let mut rest = pts(v);
        let (t, l, bottom, right, _, _) = topology::anatomy(&shape);
        while let Some(&(a, b)) = rest.first() {
            let mut marks = vec![];
            rest.retain(|&(i, j)| {
                if i.abs_diff(a) <= bottom - t && j.abs_diff(b) <= right - l {
                    marks.push((i, j));
                    false
                } else {
                    true
                }
            });
            let patch = shape.iter().find_map(|&(y, x)| {
                let mut p = vec![];
                for &(i, j) in &shape {
                    let u = (i + a).checked_sub(y)?;
                    let d = (j + b).checked_sub(x)?;
                    let color = *z.get(u)?.get(d)?;
                    if color != 0 && color as usize != v {
                        return None;
                    }
                    p.push((u, d))
                }
                marks.iter().all(|m| p.contains(m)).then_some(p)
            })?;
            for (i, j) in patch {
                z[i][j] = v as u8
            }
        }
    }
    Some(z)
}
fn dictionary(g: &Grid, base: u8, ink: u8) -> Option<Grid> {
    let mut groups = parts(g, false, false, 0);
    groups.sort_by_key(Vec::len);
    let p = groups.pop()?;
    let (t, l, _, _, _, _) = topology::anatomy(&p);
    let paper = g[t][l];
    let mut z = g.clone();
    for q in groups {
        let (i, j, y, x, _, _) = topology::anatomy(&q);
        if y <= i + 1 || x <= j + 1 {
            return None;
        }
        let outer = g[i][j];
        let solid = q.iter().all(|&(a, b)| g[a][b] == outer);
        let mut found = false;
        for c in 1..10 {
            if c == paper {
                continue;
            }
            let pts = p
                .iter()
                .copied()
                .filter(|&(a, d)| g[a][d] == c)
                .collect::<Vec<_>>();
            if pts.is_empty() {
                continue;
            }
            let (a, d, u, v, _, _) = topology::anatomy(&pts);
            if u - a + 2 != y - i || v - d + 2 != x - j || u - a != v - d {
                continue;
            }
            if solid && c == outer {
                for &(k, m) in &q {
                    z[k][m] = base
                }
                for (k, m) in pts {
                    z[i + 1 + k - a][j + 1 + m - d] = ink
                }
                found = true;
                break;
            } else if !solid
                && (0..8).any(|op| {
                    (a..=u).all(|k| {
                        (d..=v).all(|m| {
                            let (mut row, mut col) = (k - a, m - d);
                            if op & 1 != 0 {
                                std::mem::swap(&mut row, &mut col)
                            }
                            if op & 2 != 0 {
                                row = u - a - row
                            }
                            if op & 4 != 0 {
                                col = v - d - col
                            }
                            (g[k][m] == c) == (g[i + 1 + row][j + 1 + col] == ink)
                        })
                    })
                })
            {
                for &(k, m) in &q {
                    z[k][m] = c
                }
                found = true;
                break;
            }
        }
        if !found {
            return None;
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

    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    if f.iter().filter(|&&n| n > 0).count() >= 5 {
        fit("period_vote", &denoise)
    }
    if f.iter().filter(|&&n| n > 0).count() >= 5 && parts(&xs[0], false, false, 0).len() >= 2 {
        for base in 1..10 {
            if f[base] < 4 {
                continue;
            }
            for ink in 1..10 {
                if f[ink] > 0 && ink != base {
                    fit("sparse_dictionary", &|g| {
                        dictionary(g, base as u8, ink as u8)
                    })
                }
            }
        }
    }
    fit("key_rank", &rank_key);
    for reverse in [false, true] {
        fit("align_fragments", &|g| align(g, reverse))
    }
    fit("repeat_vote", &repeated);
    fit("open_layers", &layer);
    fit("frame_stencil", &frame);
    for c in 0..10 {
        if c > 0 && f[c] == 0 && h[c] > 0 {
            fit("symbol_bridge", &|g| bridge(g, c as u8))
        }
        if f[c] > 0 && h[c] == 0 {
            if c > 0 {
                fit("quarter_zoom", &|g| rotate_zoom(g, c as u8))
            }
            for d in [true, false] {
                fit("mirror_orbit", &|g| orbit(g, c as u8, d))
            }
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn orbit_detects_inconsistency() {
        let mut g = vec![
            vec![1, 3, 3, 1],
            vec![3, 2, 2, 3],
            vec![3, 2, 2, 3],
            vec![1, 3, 3, 1],
        ];
        let y = g.clone();
        g[1][1] = 7;
        g[2][2] = 7;
        assert_eq!(orbit(&g, 7, true), Some(y));
        g[1][2] = 8;
        assert_eq!(orbit(&g, 7, true), None);
    }
    #[test]
    fn restore_from_repeated_observations() {
        let mut g = vec![vec![2, 3, 2, 3, 2, 3]; 6];
        let y = g.clone();
        g[3][2] = 5;
        g[5][3] = 5;
        assert_eq!(denoise(&g), Some(y));
    }
    #[test]
    fn blank_rectangles_have_no_legend() {
        let g = vec![vec![0; 4]; 7];
        assert_eq!(dictionary(&g, 5, 1), None);
        assert_eq!(rank_key(&g), None);
    }
}

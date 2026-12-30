//! Infer a compact scene by comparing patches, sequences and repeated components.
use super::*;
fn pillars(g: &Grid, c: u8) -> Option<Grid> {
    let mut out = vec![];
    for row in g {
        let a = row.iter().position(|&v| v == c);
        let b = row.iter().rposition(|&v| v == c);
        if let (Some(i), Some(j)) = (a, b) {
            if j <= i + 3 || row[i + 1] != c || row[j - 1] != c {
                return None;
            }
            out.push(row[i + 2..j - 1].to_vec())
        }
    }
    if out.is_empty() || out.iter().any(|r| r.len() != out[0].len()) {
        return None;
    }
    Some(out)
}
pub(super) fn next_frame(g: &Grid) -> Option<Grid> {
    let h = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    if h == 0 || g.len() < 2 * h + 1 || (g.len() + 1) % (h + 1) != 0 {
        return None;
    }
    let end = g.len() - h;
    let mut z = g[end..].to_vec();
    let mut delta = vec![];
    for i in 0..h {
        for j in 0..g[0].len() {
            let (a, b) = (g[end + i - h - 1][j], g[end + i][j]);
            if a != b && a != 0 && b != 0 {
                delta.push((i, j, a, b))
            }
        }
    }
    if !delta.is_empty()
        && g[end..]
            .iter()
            .flatten()
            .zip(g[end - h - 1..end - 1].iter().flatten())
            .all(|(&a, &b)| (a == 0) == (b == 0))
    {
        for (i, j, a, b) in delta {
            let y = i;
            let mut x = j;
            loop {
                x += 1;
                if x >= z[0].len() {
                    break;
                }

                if z[y][x] == a {
                    z[y][x] = b;
                    break;
                }
            }
        }
        return Some(z);
    }
    let mut z = vec![];
    for i in 0..h {
        let mut row = vec![0; g[0].len()];
        for c in 1..10 {
            let mut spans = vec![];
            for k in (i..g.len()).step_by(h + 1) {
                if let Some(l) = g[k].iter().position(|&v| v == c) {
                    let r = g[k].iter().rposition(|&v| v == c)?;
                    if g[k][l..=r].iter().any(|&v| v != c) {
                        return None;
                    }
                    spans.push((l, r))
                }
            }
            if spans.is_empty() {
                continue;
            }
            if spans.len() != (g.len() + 1) / (h + 1) {
                return None;
            }
            let (l, r) = spans.pop()?;
            let (a, b) = spans.pop()?;
            let (x, y) = ((2 * l).checked_sub(a)?, (2 * r).checked_sub(b)?);
            if y >= row.len() || x > y {
                return None;
            }
            row[x..=y].fill(c)
        }
        z.push(row)
    }
    Some(z)
}
fn discrepancy(g: &Grid, c: u8) -> Option<Grid> {
    let groups = parts(g, false, false, 0);
    if groups.len() != 2 {
        return None;
    }
    let patch = |p: &[(usize, usize)]| {
        let (t, l, b, r, _, _) = topology::anatomy(p);
        g[t..=b]
            .iter()
            .map(|row| row[l..=r].to_vec())
            .collect::<Grid>()
    };
    let a = patch(&groups[0]);
    let b = patch(&groups[1]);
    if a.len() != b.len() || a[0].len() != b[0].len() {
        return None;
    }
    let mut pts = vec![];
    for i in 0..a.len() {
        for j in 0..a[0].len() {
            if a[i][j] != b[i][j] {
                pts.push((i, j))
            }
        }
    }
    if pts.is_empty() {
        return None;
    }
    let (t, l, u, r, _, _) = topology::anatomy(&pts);
    let mut z = vec![vec![0; r - l + 1]; u - t + 1];
    for (i, j) in pts {
        z[i - t][j - l] = c
    }
    Some(z)
}
fn magnify(g: &Grid) -> Option<Grid> {
    let mut groups = parts(g, false, false, 0);
    if groups.len() != 3 {
        return None;
    }
    groups.sort_by_key(Vec::len);
    let (q, s, v, u, _, _) = topology::anatomy(&groups[2]);
    let (i, j) = if groups[0][0].1 < groups[1][0].1 {
        (0, 1)
    } else {
        (1, 0)
    };
    let (t, l, b, r, _, _) = topology::anatomy(&groups[i]);
    let (y, x, m, n, _, _) = topology::anatomy(&groups[j]);
    let (h, w) = (b - t + 1, r - l + 1);
    if (v - q + 1) % h != 0 || (u - s + 1) % w != 0 {
        return None;
    }
    let (a, d) = ((v - q + 1) / h, (u - s + 1) / w);
    if (m - y + 1) % a != 0 || (n - x + 1) % d != 0 {
        return None;
    }
    let paper = g[groups[2][0].0][groups[2][0].1];
    let mut z = vec![vec![paper; u - s + 1]; v - q + 1];
    for (i, row) in z.iter_mut().enumerate() {
        for (j, p) in row.iter_mut().enumerate() {
            let a = g[y + i / h * ((m - y + 1) / a)][x + j / w * ((n - x + 1) / d)];
            if a != paper && g[t + i % h][l + j % w] == a {
                *p = a
            }
        }
    }
    Some(z)
}
fn legend(g: &Grid) -> Option<Grid> {
    let groups = parts(g, false, false, 0);
    let boxes = groups
        .iter()
        .filter(|p| p.len() == 4)
        .map(|p| topology::anatomy(p))
        .filter(|&(t, l, b, r, _, _)| b == t + 1 && r == l + 1)
        .collect::<Vec<_>>();
    let top = boxes.iter().map(|p| p.0).max()?;
    let base = boxes.iter().find(|p| p.0 == top)?;
    let c = g[top][base.1];
    let cells = boxes
        .iter()
        .filter(|p| g[p.0][p.1] == c)
        .collect::<Vec<_>>();
    let y = cells.iter().map(|p| p.0).min()?;
    let x = cells.iter().map(|p| p.1).min()?;
    let r = cells.iter().map(|p| p.3).max()?;
    let mut z = vec![vec![0; r - x + 1]; top - y + 2];
    for &(i, j, _, _, _, _) in cells {
        let key = g[i + 1][j + 1];
        if key == c {
            continue;
        }
        let (a, b) = (0..y).find_map(|k| g[k].iter().position(|&v| v == key).map(|b| (k, b)))?;
        for u in 0..2 {
            for v in 0..2 {
                if *g.get(a + 1 + u)?.get(b + 1 + v)? != 0 {
                    z[i - y + u][j - x + v] = key
                }
            }
        }
    }
    Some(z)
}
fn odd(g: &Grid, c: u8) -> Option<Grid> {
    let f = counts(g);
    let bg = (0..10).max_by_key(|&i| f[i])? as u8;
    if c == bg {
        return None;
    }
    let mut pool = vec![];
    let mut pts = vec![];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == c {
                pts.push((i, j))
            }
        }
    }
    while let Some(p) = pts.pop() {
        let mut group = vec![p];
        let mut k = 0;
        while k < group.len() {
            let (i, j) = group[k];
            pts.retain(|&(a, b)| {
                let close = i.abs_diff(a) <= 1 && j.abs_diff(b) <= 1;
                if close {
                    group.push((a, b))
                }
                !close
            });
            k += 1
        }
        let (t, l, b, r, _, _) = topology::anatomy(&group);
        if t == 0 || l == 0 || b + 1 >= g.len() || r + 1 >= g[0].len() {
            return None;
        }
        pool.push(
            g[t - 1..=b + 1]
                .iter()
                .map(|row| row[l - 1..=r + 1].to_vec())
                .collect::<Grid>(),
        )
    }
    if pool.len() < 3 {
        return None;
    }
    pool.iter()
        .find(|q| pool.iter().filter(|v| v == q).count() == 1)
        .cloned()
}
fn border_crop(g: &Grid, c: u8) -> Option<Grid> {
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
    let mut best = None;
    for p in parts(g, false, true, 0) {
        let (a, d, e, f, _, _) = topology::anatomy(&p);
        if a >= t && d >= l && e <= b && f <= r && g[a][d] != c && p.len() > 1 {
            if best.is_some() {
                return None;
            }
            best = Some(g[a..=e].iter().map(|row| row[d..=f].to_vec()).collect())
        }
    }
    best
}
fn crosses(g: &Grid, c: u8) -> Option<Grid> {
    let mut freq = [0; 10];
    for i in 1..g.len().saturating_sub(1) {
        for j in 1..g[0].len().saturating_sub(1) {
            let a = g[i - 1][j];
            if g[i][j] == c && a != c && a == g[i + 1][j] && a == g[i][j - 1] && a == g[i][j + 1] {
                freq[a as usize] += 1
            }
        }
    }
    let k = (0..10).max_by_key(|&i| freq[i])?;
    (freq[k] > 1).then(|| vec![vec![k as u8]])
}
fn rotate_tiles(g: &Grid) -> Option<Grid> {
    let spans = |r: &[bool]| {
        let mut spans = vec![];
        let mut pos = 0;
        while pos < r.len() {
            if !r[pos] {
                pos += 1;
                continue;
            }
            let i = pos;
            while pos < r.len() && r[pos] {
                pos += 1
            }
            spans.push((i, pos - i))
        }
        spans
    };
    let rows = spans(
        &g.iter()
            .map(|r| r.iter().any(|&v| v != 0))
            .collect::<Vec<_>>(),
    );
    let &(t, h) = rows.first()?;
    let mut labels = vec![];
    for row in &g[t..t + h] {
        for &v in row {
            if v != 0 && !labels.contains(&v) {
                labels.push(v)
            }
        }
    }
    let n = labels.len();
    if n < 2 || (g[0].len() + 1) % n != 0 {
        return None;
    }
    let pitch = (g[0].len() + 1) / n;
    let cols = (0..n).map(|k| (pitch * k, pitch - 1)).collect::<Vec<_>>();

    let mut z = vec![vec![0; g[0].len()]; h];
    for (k, &(x, w)) in cols.iter().enumerate() {
        let (y, d) = cols[(k + rows.len()) % cols.len()];
        if w != d {
            return None;
        }
        let c = (t..t + h)
            .flat_map(|i| &g[i][x..x + w])
            .find(|&&v| v != 0)?;
        for i in 0..h {
            for j in 0..w {
                if g[t + i][y + j] != 0 {
                    z[i][x + j] = *c
                }
            }
        }
    }
    Some(z)
}
pub(super) fn pack(g: &Grid, h: usize, w: usize, reflected_order: Option<bool>) -> Option<Grid> {
    let mut groups = parts(g, false, true, 0);
    if groups.len() < 2 || groups.iter().map(Vec::len).sum::<usize>() != h * w {
        return None;
    }
    if reflected_order == Some(true) {
        groups.reverse()
    }
    groups.sort_by_key(|p| std::cmp::Reverse(p.len()));
    let mut z = vec![vec![0; w]; h];
    fn fill(
        z: &mut Grid,
        g: &Grid,
        groups: &[Vec<(usize, usize)>],
        budget: &mut usize,
        mirrors: bool,
    ) -> Option<()> {
        let Some((p, rest)) = groups.split_first() else {
            return Some(());
        };
        let (t, l, b, r, _, _) = topology::anatomy(p);
        let c = g[p[0].0][p[0].1];
        let mut pts = p.iter().map(|&(i, j)| (i - t, j - l)).collect::<Vec<_>>();
        let (mut h, mut w) = (b - t + 1, r - l + 1);
        for turn in 0..if mirrors { 8 } else { 4 } {
            if turn == 4 {
                for v in &mut pts {
                    v.1 = w - 1 - v.1
                }
            }
            for i in h..=z.len() {
                for j in w..=z[0].len() {
                    *budget = budget.checked_sub(1)?;
                    if pts.iter().all(|&(a, d)| z[i - h + a][j - w + d] == 0) {
                        for &(a, d) in &pts {
                            z[i - h + a][j - w + d] = c
                        }
                        if fill(z, g, rest, budget, mirrors).is_some() {
                            return Some(());
                        }
                        for &(a, d) in &pts {
                            z[i - h + a][j - w + d] = 0
                        }
                    }
                }
            }
            for v in &mut pts {
                *v = (v.1, h - 1 - v.0)
            }
            std::mem::swap(&mut h, &mut w);
        }
        None
    }
    fill(&mut z, g, &groups, &mut 5000, reflected_order.is_some())?;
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
    let (h, w) = (ys[0].len(), ys[0][0].len());
    if h * w <= 64 && ys.iter().all(|y| y.len() == h && y[0].len() == w) {
        fit("rigid_packing", &|g| pack(g, h, w, None))
    }
    fit("rotate_tiles", &rotate_tiles);
    fit("panel_forecast", &next_frame);
    fit("tile_mask", &magnify);
    fit("legend_cells", &legend);
    let g_area = xs[0].len() * xs[0][0].len();
    let f = counts(&xs[0]);
    let target = counts(&ys[0]);
    for c in 1..10 {
        if f[c] > 0 {
            if h * w == 1 {
                fit("cross_vote", &|g| crosses(g, c as u8))
            }
            fit("inside_marks", &|g| border_crop(g, c as u8));
            fit("paired_pillars", &|g| pillars(g, c as u8));
            if target[c] > 0 && f[c] <= g_area / 2 {
                fit("odd_core", &|g| odd(g, c as u8))
            }
        }
        if target[c] > 0 {
            fit("difference_mask", &|g| discrepancy(g, c as u8))
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pillar_pairs_keep_background_in_order() {
        let x = vec![vec![3, 3, 7, 0, 3, 3], vec![0; 6], vec![3, 3, 0, 9, 3, 3]];
        assert_eq!(pillars(&x, 3), Some(vec![vec![7, 0], vec![0, 9]]));
        assert_eq!(pillars(&x, 9), None);
    }
    #[test]
    fn discrepancies_ignore_offset() {
        let x = vec![vec![2, 2, 0, 0, 2, 2], vec![2, 0, 0, 0, 2, 2]];
        assert_eq!(discrepancy(&x, 6), Some(vec![vec![6]]));
    }
    #[test]
    fn reject_tiny_or_inconsistent_grids() {
        for h in 1..=5 {
            for w in 1..=5 {
                for v in [0, 1] {
                    let x = vec![vec![v; w]; h];
                    let _ = learn(&[x.clone()], &[vec![vec![1]]], &x);
                }
            }
        }
    }
}

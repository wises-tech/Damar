//! Infer spatial layout using stripes, local labels and repeated panel coordinates.
use super::*;
fn bend(g: &Grid) -> Option<Grid> {
    let b = g.iter().rposition(|r| r.iter().any(|&v| v != 0))?;
    let mut z = g.clone();
    for (i, row) in z[..=b].iter_mut().enumerate() {
        match (b - i) % 4 {
            1 => row.rotate_left(1),
            3 => row.rotate_right(1),
            _ => {}
        }
    }
    Some(z)
}
fn panels(g: &Grid) -> Option<Grid> {
    let h = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    let w = (0..g[0].len()).find(|&j| g[0][j] != 0 && g.iter().all(|r| r[j] == g[0][j]))?;
    if h == 0 || w == 0 || (g.len() + 1) % (h + 1) != 0 || (g[0].len() + 1) % (w + 1) != 0 {
        return None;
    }
    let mut stencil = None;
    for i in (0..g.len()).step_by(h + 1) {
        for j in (w + 1..g[0].len()).step_by(w + 1) {
            if g[i..i + h]
                .iter()
                .any(|r| r[j..j + w].iter().any(|&v| v != 0))
            {
                stencil = Some((i, j))
            }
        }
    }
    let (a, d) = stencil?;
    let mut z = g.clone();
    for i in (0..g.len()).step_by(h + 1) {
        let c = *g[i..i + h]
            .iter()
            .flat_map(|r| &r[..w])
            .find(|&&v| v != 0)?;
        for j in (0..g[0].len()).step_by(w + 1) {
            for u in 0..h {
                for v in 0..w {
                    z[i + u][j + v] = if g[a + u][d + v] == 0 { 0 } else { c }
                }
            }
        }
    }
    Some(z)
}
fn bands(g: &Grid) -> Option<Grid> {
    let mut legend = vec![];
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let mut prev = vec![];
    let mut next = 0;
    for j in 0..g[0].len() {
        let ys = (0..g.len()).filter(|&i| g[i][j] != 0).collect::<Vec<_>>();
        if ys.len() == g.len() && ys.iter().all(|&i| g[i][j] == g[0][j]) {
            legend.push(g[0][j]);
            continue;
        }
        if !ys.is_empty() {
            if ys != prev {
                next += 1
            }
            let c = *legend.get(next - 1)?;
            for &i in &ys {
                z[i][j] = c
            }
        }
        prev = ys
    }
    if next != legend.len() {
        return None;
    }
    Some(z)
}
fn strata(g: &Grid, ink: u8, right: u8) -> Option<Grid> {
    let mut z = g.clone();
    for row in &mut z {
        let mut j = 0;
        while j < row.len() {
            let start = j;
            let base = *row[start..].iter().find(|&&v| v != ink)?;
            while j < row.len() && (row[j] == base || row[j] == ink) {
                j += 1
            }
            let n = row[start..j].iter().filter(|&&v| v == ink).count();
            row[start..j].fill(base);
            if base == right {
                row[j - n..j].fill(ink)
            } else {
                row[start..start + n].fill(ink)
            }
        }
    }
    Some(z)
}
fn relay(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if t == b || r == l || g[t][l] == c {
            continue;
        }
        for (sy, sx) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
            let i = if sy < 0 {
                0
            } else if sy > 0 {
                g.len() - 1
            } else {
                t
            };
            let j = if sx < 0 {
                0
            } else if sx > 0 {
                g[0].len() - 1
            } else {
                l
            };
            if g[i][j] != c {
                continue;
            }
            let dy = sy * (b - t + 1) as isize;
            let dx = sx * (r - l + 1) as isize;
            for a in t..=b {
                for d in l..=r {
                    for n in 1..=g.len().max(g[0].len()) {
                        let Some((y, x)) = a
                            .checked_add_signed(n as isize * dy)
                            .zip(d.checked_add_signed(n as isize * dx))
                        else {
                            break;
                        };
                        if y >= g.len() || x >= g[0].len() {
                            break;
                        }
                        z[y][x] = g[a][d]
                    }
                }
            }
        }
    }
    Some(z)
}
fn column_key(g: &Grid) -> Option<Grid> {
    let groups = parts(g, false, false, 0);
    let mut legend = vec![];
    let mut sample = None;
    let mut legend_cell = None;
    for p in &groups {
        let (t, l, b, r, _, _) = topology::anatomy(p);
        if l < r
            && p.len() == (b - t + 1) * (r - l + 1)
            && g[t][l] != g[t][r]
            && g[t..=b].iter().all(|row| row[l..=r] == g[t][l..=r])
        {
            legend = g[t][l..=r].to_vec();
            legend_cell = Some(p[0])
        } else {
            sample = Some(p)
        }
    }
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let p = sample?;
    let c = g[p[0].0][p[0].1];
    let mut mask = vec![];
    for part in &groups {
        if Some(part[0]) == legend_cell {
            continue;
        }
        for &(i, j) in part {
            if g[i][j] == c {
                mask.push((i, j))
            }
        }
    }
    if mask.is_empty() {
        return None;
    }
    let (t, _, b, _, _, _) = topology::anatomy(&mask);
    let k = legend.iter().position(|&v| v == c)?;
    let dy = b - t + 1;
    for (q, &v) in legend.iter().enumerate() {
        for &(i, j) in &mask {
            *z.get_mut((i + q * dy).checked_sub(k * dy)?)?.get_mut(j)? = v
        }
    }
    Some(z)
}
fn reflect(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for p in parts(g, true, false, 0) {
        let mut best = 0;
        let mut line = None;
        for &(i, j) in &p {
            if g[i][j] != c {
                continue;
            }
            for (a, d) in [(0, 1), (1, 0)] {
                let mut n = 0;
                while g.get(i + a * n).and_then(|r| r.get(j + d * n)) == Some(&c) {
                    n += 1
                }
                if n > best {
                    best = n;
                    line = Some((a == 0, if a == 0 { i } else { j }))
                }
            }
        }
        let (horizontal, q) = line?;
        let first = p
            .iter()
            .any(|&(i, j)| g[i][j] == c && (if horizontal { i } else { j }) < q);
        for &(i, j) in &p {
            let pos = if horizontal { i } else { j };
            if pos != q && (pos < q) != first {
                continue;
            }
            z[i][j] = g[i][j];
            let other = (2 * q).checked_sub(pos)?;
            let (y, x) = if horizontal { (other, j) } else { (i, other) };
            *z.get_mut(y)?.get_mut(x)? = g[i][j];
        }
    }
    Some(z)
}
fn patch(g: &Grid, key: u8, ink: u8, center: Option<u8>, base: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut options = vec![];
    let (h, w) = (g.len(), g[0].len());
    if h < 3 || w < 3 {
        return None;
    }
    for y in 0..h {
        for x in 0..w {
            if (g[y][x] != base && g[y][x] != key)
                || center.is_some()
                    && (g[y][x] == key || y == 0 || x == 0 || y + 1 == h || x + 1 == w)
            {
                continue;
            }
            let mut p = vec![];
            let mut count = 0;
            let mut clear = true;
            for a in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                for b in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                    if center.is_none() && a != y && b != x {
                        continue;
                    }
                    if g[a][b] == key {
                        count += 1
                    }
                    if g[a][b] != base && g[a][b] != key {
                        clear = false
                    }
                    p.push((a, b))
                }
            }
            if clear && count > 0 {
                options.push((count, p, y, x))
            }
        }
    }
    options.sort_by_key(|(count, p, _, _)| std::cmp::Reverse((*count, p.len())));
    let mut used = vec![vec![false; w]; h];
    for (_, p, y, x) in options {
        if p.iter().any(|&(a, b)| used[a][b]) {
            continue;
        }
        for (a, b) in p {
            used[a][b] = true;
            if g[a][b] != key {
                z[a][b] = ink
            }
        }
        if let Some(c) = center {
            z[y][x] = c
        }
    }
    Some(z)
}
fn legend_map(xs: &[Grid], ys: &[Grid], key: u8) -> Option<[u8; 4]> {
    let mut map = [0; 4];
    for (g, y) in xs.iter().zip(ys) {
        for (i, j, k) in indicators(g, key)? {
            let v = (i..(i + 3).min(g.len()))
                .flat_map(|u| (j..(j + 4).min(g[0].len())).map(move |d| y[u][d]))
                .find(|&v| v != 0)?;
            if v == 0 || map[k] != 0 && map[k] != v {
                return None;
            }
            map[k] = v
        }
    }
    Some(map)
}
fn indicators(g: &Grid, key: u8) -> Option<Vec<(usize, usize, usize)>> {
    let mut hits = vec![];
    for p in parts(g, true, true, 0) {
        if g[p[0].0][p[0].1] != key {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if p.len() != 3 || b != t + 1 || r != l + 1 {
            return None;
        }
        let k = (0..4).find(|&i| g[t + i / 2][l + i % 2] != key)?;
        hits.push((b + 1, l.saturating_sub(1), k))
    }
    if hits.is_empty() {
        return None;
    }
    Some(hits)
}
fn labels(g: &Grid, key: u8, map: [u8; 4]) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let marks = indicators(g, key)?;
    for p in parts(g, true, true, 0) {
        if g[p[0].0][p[0].1] == key {
            continue;
        }
        let (t, l, _, r, _, _) = topology::anatomy(&p);
        let &(_, _, k) = marks
            .iter()
            .filter(|&&(i, _, _)| i <= t)
            .min_by_key(|&&(i, j, _)| (t - i) * 2 + (l + r).abs_diff(2 * j + 3))?;
        if map[k] == 0 {
            return None;
        }
        for (y, x) in p {
            z[y][x] = map[k]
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

    fit("wave_shift", &bend);
    fit("panel_template", &panels);
    fit("column_codes", &bands);
    fit("vertical_sequence", &column_key);
    let f = counts(&xs[0]);
    let h = counts(&ys[0]);
    for c in 0..10 {
        if f[c] == 0 {
            continue;
        }
        if c > 0 && h[c] == 0 {
            if let Some(map) = legend_map(xs, ys, c as u8) {
                fit("symbol_legend", &|g| labels(g, c as u8, map))
            }
        }
        if c > 0 && h[c] == f[c] && f.iter().filter(|&&n| n > 0).count() == 3 {
            for base in 0..10 {
                if f[base] <= h[base] {
                    continue;
                }
                for ink in 1..10 {
                    if f[ink] == 0 && h[ink] > 0 {
                        fit("plus_patch", &|g| {
                            patch(g, c as u8, ink as u8, None, base as u8)
                        });
                        for center in 1..10 {
                            if center != ink && f[center] == 0 && h[center] > 0 {
                                fit("square_patch", &|g| {
                                    patch(g, c as u8, ink as u8, Some(center as u8), base as u8)
                                })
                            }
                        }
                    }
                }
            }
        }
        if c > 0 {
            fit("repeat_toward_mark", &|g| relay(g, c as u8));
            fit("reflect_detail", &|g| reflect(g, c as u8))
        }
        if f[c] == h[c] && f.iter().filter(|&&k| k > 0).count() == 3 {
            for d in 0..10 {
                if d != c && f[d] > 0 {
                    fit("counter_gravity", &|g| strata(g, c as u8, d as u8))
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
    fn compact_within_each_material() {
        let g = vec![vec![4, 2, 4, 4, 7, 2, 7, 7]];
        assert_eq!(strata(&g, 2, 4), Some(vec![vec![4, 4, 4, 2, 2, 7, 7, 7]]));
        assert!(strata(&vec![vec![2]], 2, 4).is_none());
    }
    #[test]
    fn empty_legend_does_not_create_a_shape() {
        assert!(column_key(&vec![vec![1, 2, 3]; 3]).is_none());
        assert!(bands(&vec![vec![0, 2], vec![0, 0]]).is_none());
    }
    #[test]
    fn labels_are_learned_from_other_objects() {
        let x = vec![vec![6, 6, 0], vec![6, 0, 0], vec![1, 1, 1]];
        let y = vec![vec![0; 3], vec![0; 3], vec![5; 3]];
        let map = legend_map(&[x], &[y], 6).unwrap();
        let test = vec![vec![6, 6, 0], vec![6, 0, 0], vec![1, 0, 1], vec![1, 1, 1]];
        assert_eq!(labels(&test, 6, map).unwrap()[2], vec![5, 0, 5]);
    }
}

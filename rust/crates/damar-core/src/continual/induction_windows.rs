//! Select and assemble panels by topology or landmark correspondence.
use super::*;

fn block(g: &Grid, p: &[(usize, usize)]) -> Grid {
    let (t, l, b, r, _, _) = topology::anatomy(p);
    g[t..=b].iter().map(|row| row[l..=r].to_vec()).collect()
}
fn panels(g: &Grid, stamp: bool) -> Option<Grid> {
    let bg = g[0][0];
    if bg == 0 || g.iter().any(|r| r[0] != bg && r[r.len() - 1] != bg) {
        return None;
    }
    let list = parts(g, false, false, bg);
    if list.len() < 2 || list.len() > 14 {
        return None;
    }
    let mut tiles = vec![];
    for p in list {
        let a = block(g, &p);
        if a.len() * a[0].len() != p.len() {
            return None;
        }
        tiles.push(a)
    }
    if stamp {
        tiles.sort_by_key(|p| p.iter().flatten().filter(|&&v| v != 0).count());
        let mut z = tiles.remove(0);
        let pts = |g: &Grid| {
            g.iter()
                .enumerate()
                .flat_map(|(i, r)| {
                    r.iter()
                        .enumerate()
                        .filter_map(move |(j, &v)| (v != 0).then_some((i, j, v)))
                })
                .collect::<Vec<_>>()
        };
        let markers = pts(&z);
        if markers.is_empty() {
            return None;
        }
        for tile in tiles {
            let p = pts(&tile);
            let &(y, x, ink) = p
                .iter()
                .find(|(_, _, c)| markers.iter().any(|m| m.2 == *c))?;
            for &(i, j, v) in &markers {
                if v == ink {
                    for &(a, b, c) in &p {
                        let row = (i + a).checked_sub(y)?;
                        let col = (j + b).checked_sub(x)?;
                        *z.get_mut(row)?.get_mut(col)? = c
                    }
                }
            }
        }
        Some(z)
    } else {
        let mut z = tiles.remove(0);
        for t in tiles {
            if t.len() != z.len() || t[0].len() != z[0].len() {
                return None;
            }
            for (a, b) in z.iter_mut().flatten().zip(t.into_iter().flatten()) {
                if b != 0 {
                    if *a != 0 {
                        return None;
                    }
                    *a = b
                }
            }
        }
        Some(z)
    }
}

fn unique(g: &Grid, mode: usize) -> Option<Grid> {
    let objects = parts(g, true, false, 0);
    if !(2..=30).contains(&objects.len()) {
        return None;
    }
    let mut scores = vec![];
    for p in objects {
        let s = block(g, &p);
        let h = s.len();
        let w = s[0].len();
        let freq = counts(&s);
        let ink = (1..10).max_by_key(|&c| freq[c])?;
        let sym = s.iter().all(|r| r.iter().eq(r.iter().rev()));
        let horiz = s.iter().eq(s.iter().rev());
        let score = match mode {
            0 => sym as usize,
            1 => (!sym && !horiz) as usize,
            2 if p.len() == h * w => {
                let mut n = 0;
                for y in 1..h - 1 {
                    for x in 1..w - 1 {
                        let c = s[y][x];
                        if c != ink as u8
                            && [s[y - 1][x], s[y + 1][x], s[y][x - 1], s[y][x + 1]] == [c; 4]
                        {
                            n += 1
                        }
                    }
                }
                n
            }
            3 if p.len() == h * w => 1000 - (h * w - freq[ink]),
            4 if p.len() == h * w => 1000 - h * w,
            _ => return None,
        };
        scores.push((score, s))
    }
    scores.sort_by_key(|p| p.0);
    let (a, t) = scores.pop()?;
    (scores.last()?.0 < a).then_some(t)
}

fn partitions(g: &Grid) -> Option<Grid> {
    let w = g[0].len();
    let line = g
        .iter()
        .find(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?[0];
    let mut rs = vec![0];
    let mut cs = vec![0];
    for (i, r) in g.iter().enumerate() {
        if r.iter().all(|&v| v == line) {
            rs.push(i + 1)
        }
    }
    for j in 0..w {
        if g.iter().all(|r| r[j] == line) {
            cs.push(j + 1)
        }
    }
    if rs.len() < 2 || cs.len() < 2 {
        return None;
    }
    rs.push(g.len() + 1);
    cs.push(w + 1);
    let mut selected = vec![];
    for a in rs.windows(2) {
        for b in cs.windows(2) {
            if a[0] + 1 >= a[1] || b[0] + 1 >= b[1] {
                continue;
            }
            let tile = g[a[0]..a[1] - 1]
                .iter()
                .map(|r| r[b[0]..b[1] - 1].to_vec())
                .collect::<Grid>();
            let mut colors = counts(&tile);
            colors[0] = 0;
            if colors.iter().filter(|&&v| v > 0).count() == 1 {
                selected.push(tile)
            }
        }
    }
    (selected.len() == 1).then(|| selected.remove(0))
}

fn centers(g: &Grid) -> Option<Grid> {
    let mut blobs = parts(g, false, true, 10)
        .into_iter()
        .filter(|p| {
            if p.len() < 4 {
                return false;
            }
            let (t, l, b, r, _, _) = topology::anatomy(p);
            b >= t + 2 && r >= l + 2 && (b - t + 1) * (r - l + 1) == p.len()
        })
        .map(|p| {
            let (t, l, b, r, _, _) = topology::anatomy(&p);
            (t, l + r, g[t][l], b)
        })
        .collect::<Vec<_>>();
    if blobs.len() < 4 {
        return None;
    }
    blobs.sort();
    let w = blobs.iter().take_while(|p| p.0 <= blobs[0].3).count();
    if w < 2 || w > 30 || blobs.len() % w != 0 || blobs.len() / w > 30 {
        return None;
    }
    Some(
        blobs
            .chunks_mut(w)
            .map(|row| {
                row.sort_by_key(|p| p.1);
                row.iter().map(|v| v.2).collect()
            })
            .collect(),
    )
}

fn target_window(g: &Grid) -> Option<Grid> {
    let bg = g[0][0];
    let mut hits = vec![];
    let cells = parts(g, false, true, bg);
    if cells.len() > 40 {
        return None;
    }
    for k in 0..10u8 {
        let guide = cells
            .iter()
            .filter(|p| g[p[0].0][p[0].1] == k)
            .flatten()
            .copied()
            .collect::<Vec<_>>();
        if guide.is_empty() {
            continue;
        }
        let (i, j, a, d, _, _) = topology::anatomy(&guide);
        for p in &cells {
            let (t, l, b, r, _, _) = topology::anatomy(p);
            if b <= t + 1 || r <= l + 1 || p.len() != 2 * (b - t + r - l) {
                continue;
            }
            if i < t && j < l && a >= b && d >= r {
                hits.push(block(g, p))
            }
        }
    }
    if hits.len() == 1 {
        return hits.pop();
    }
    None
}
fn orient(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, false, false, 0);
    cells.sort_by_key(Vec::len);
    let mut z = block(g, &cells.pop()?);
    if cells.len() < 2 || cells.iter().any(|p| p.len() != 1) {
        return None;
    }
    let (t, l, b, r, _, _) =
        topology::anatomy(&cells.iter().flatten().copied().collect::<Vec<_>>());
    if b == t || l == r {
        return None;
    }
    let mut answers = vec![];
    for _ in 0..4 {
        for u in [&z, &z.iter().rev().cloned().collect::<Grid>()] {
            let h = u.len();
            let w = u[0].len();
            if w >= 3
                && h >= 3
                && cells.iter().all(|p| {
                    let (y, x) = p[0];
                    u[1 + (y - t) * (h - 3) / (b - t)][1 + (x - l) * (w - 3) / (r - l)] == g[y][x]
                })
                && !answers.contains(u)
            {
                answers.push(u.clone())
            }
        }
        z = (0..z[0].len())
            .map(|j| z.iter().rev().map(|row| row[j]).collect())
            .collect();
    }
    if answers.len() == 1 {
        answers.pop()
    } else {
        None
    }
}
fn layers(g: &Grid) -> Option<Grid> {
    let freq = counts(g);
    let bg = (0..10).max_by_key(|&k| freq[k])? as u8;
    let mut groups = vec![];
    for p in parts(g, false, true, bg) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        groups.push((b - t + 1, r - l + 1, g[p[0].0][p[0].1]))
    }
    if groups.len() < 2 || groups.len() > 10 {
        return None;
    }
    groups.sort_by_key(|&(h, w, _)| std::cmp::Reverse(h * w));
    let mut z = vec![vec![0; groups[0].1]; groups[0].0];
    for (h, w, c) in groups {
        if h > z.len() || w > z[0].len() {
            return None;
        }
        for r in &mut z[..h] {
            r[..w].fill(c)
        }
    }
    Some(z)
}

fn between(g: &Grid, first: u8, last: u8) -> Option<Grid> {
    let mut z = vec![];
    for r in g {
        let a = r.iter().position(|&c| c == first);
        let b = r.iter().rposition(|&c| c == last);
        if let (Some(i), Some(j)) = (a, b) {
            if j <= i + 1 {
                return None;
            }
            z.push(r[i + 1..j].to_vec())
        } else if a.is_some() || b.is_some() {
            return None;
        }
    }
    if z.is_empty() || z.iter().any(|r| r.len() != z[0].len()) {
        return None;
    }
    Some(z)
}

fn analogy(g: &Grid) -> Option<Grid> {
    let mut z = vec![];
    let mut top = 0;
    while top < g.len() {
        if g[top].iter().all(|&v| v == 0) {
            z.push(vec![0; 2]);
            top += 1;
            continue;
        }
        let b = g.get(top + 1)?;
        let mut tiles = vec![];
        let mut j = 0;
        while j < g[0].len() {
            if g[top][j] == 0 {
                j += 1;
                continue;
            }
            if j + 1 >= b.len() {
                return None;
            }
            tiles.push([g[top][j], g[top][j + 1], b[j], b[j + 1]]);
            j += 2;
        }
        if tiles.len() != 3 {
            return None;
        }
        let mut ans = None;
        for a in &tiles {
            for d in &tiles {
                if a == d {
                    continue;
                }
                let mut m = [None; 10];
                let mut valid = true;
                for (&x, &y) in a.iter().zip(d) {
                    if *m[x as usize].get_or_insert(y) != y || x == y {
                        valid = false;
                        break;
                    }
                }
                if !valid {
                    continue;
                }
                let q = tiles.iter().find(|p| *p != a && *p != d)?;
                if q.iter().all(|&v| m[v as usize].is_some()) {
                    ans = Some(q.map(|v| m[v as usize].unwrap()))
                }
            }
        }
        let [a, b, c, d] = ans?;
        z.push(vec![a, b]);
        z.push(vec![c, d]);
        top += 2;
    }
    Some(z)
}

fn duplicate(g: &Grid) -> Option<Grid> {
    let k = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    if k == 0 {
        return None;
    }
    let top = parts(&g[..k].to_vec(), true, true, 0);
    if top.len() != 3 || k + 1 >= g.len() {
        return None;
    }
    let mut top = top;
    top.sort_by_key(|p| p.iter().map(|a| a.1).min());
    let mut z = g[k + 1..].to_vec();
    let a = parts(&z, true, false, 0);
    if a.len() != 1 {
        return None;
    }
    let (t, l, _, _, _, _) = topology::anatomy(&a[0]);
    let arrow = block(g, &top[1]);
    let src = block(g, &top[2]);
    let i = if arrow[0].iter().filter(|&&a| a != 0).count() > 1 {
        t + src.len()
    } else {
        t.checked_sub(src.len())?
    };
    for (y, row) in src.iter().enumerate() {
        for (x, &v) in row.iter().enumerate() {
            *z.get_mut(i + y)?.get_mut(l + x)? = v
        }
    }
    Some(z)
}
fn place_keys(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, true, false, 0);
    cells.sort_by_key(Vec::len);
    let mut z = block(g, &cells.pop()?);
    if cells.is_empty() || cells.len() > 32 || z.len() < 3 || z[0].len() < 3 {
        return None;
    }
    let mut matched = false;
    let template = z.clone();
    for p in cells {
        for &(i, j) in &p {
            let v = g[i][j];
            for (y, r) in template.iter().enumerate() {
                for (x, &c) in r.iter().enumerate() {
                    if c != v {
                        continue;
                    }
                    matched = true;

                    for &(a, b) in &p {
                        *z.get_mut((y + a).checked_sub(i)?)?
                            .get_mut((x + b).checked_sub(j)?)? = g[a][b]
                    }
                }
            }
        }
    }
    matched.then_some(z)
}
fn key_table(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, true, false, 0);
    cells.sort_by_key(|p| p[0]);
    if cells.len() < 4 {
        return None;
    }
    let mut key = [None; 10];
    let mut body = vec![];
    for p in cells {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b - t == 2 && r - l == 2 && g[t][l] != 0 {
            key[g[t][l] as usize] = Some((t, l))
        } else if b - t == 1 && r - l == 1 && p.len() == 4 {
            body.extend(p)
        } else {
            return None;
        }
    }
    if body.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&body);
    let mut z = vec![vec![0; r - l + 1]; b - t + 1];
    for (i, j) in body {
        let c = g[i][j];
        if let Some((y, x)) = key[c as usize] {
            for a in 0..2 {
                for d in 0..2 {
                    if g[y + 1 + a][x + 1 + d] != 0 {
                        *z.get_mut((i + a).checked_sub(t + 1)?)?
                            .get_mut((j + d).checked_sub(l + 1)?)? = c
                    }
                }
            }
        }
    }
    Some(z)
}
pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut hits = vec![];
    let mut trials = 0;
    if !xs
        .iter()
        .zip(ys)
        .all(|(x, y)| x.len() >= y.len() && x[0].len() >= y[0].len())
    {
        return (0, hits);
    }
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
    fit("corner_registration", &orient);
    fit("ordered_layers", &layers);
    fit("analogy", &analogy);
    fit("paired_stamps", &duplicate);
    fit("register_pieces", &place_keys);
    fit("key_table", &key_table);
    let f = counts(&xs[0]);
    for a in 1..10 {
        for b in 1..10 {
            if a != b && f[a] > 0 && f[a] == f[b] {
                fit("delimited_rows", &|g| between(g, a as u8, b as u8))
            }
        }
    }
    fit("overlay_windows", &|g| panels(g, false));
    fit("register_windows", &|g| panels(g, true));
    fit("palette_partition", &partitions);
    fit("indicated_shape", &target_window);
    for m in 0..5 {
        fit("shape_contrast", &|g| unique(g, m))
    }
    fit("blob_matrix", &centers);
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn analogy_transfers_roles() {
        let g = vec![vec![1, 1, 0, 5, 5, 0, 2, 1], vec![2, 1, 0, 4, 5, 0, 1, 2]];
        assert_eq!(analogy(&g), Some(vec![vec![4, 5], vec![5, 4]]));
    }
    #[test]
    fn rows_delimited_by_marker_colors() {
        let g = vec![vec![0, 1, 4, 5, 2], vec![1, 0, 4, 2, 0]];
        assert_eq!(between(&g, 1, 2), Some(vec![vec![4, 5], vec![0, 4]]));
        assert!(between(&g, 2, 1).is_none());
    }
    #[test]
    fn windows_refuse_overlapping_ink() {
        let g = vec![vec![8; 7], vec![8, 1, 0, 8, 3, 0, 8], vec![8; 7]];
        assert!(panels(&g, false).is_none());
    }
    #[test]
    fn single_cell_inputs_do_not_panic() {
        for h in 1..=4 {
            for w in 1..=5 {
                let g = vec![vec![0; w]; h];
                let y = vec![vec![1]];
                for (_, p) in learn(std::slice::from_ref(&g), &[y], &g).1 {
                    assert!(!p.is_empty() && !p[0].is_empty())
                }
            }
        }
    }
}

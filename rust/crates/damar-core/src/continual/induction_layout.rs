//! Infer reduced layouts from relationships among input objects.
use super::*;
fn crop(g: &Grid, p: &[(usize, usize)]) -> Grid {
    let (t, l, b, r, _, _) = topology::anatomy(p);
    g[t..=b].iter().map(|row| row[l..=r].to_vec()).collect()
}
fn rot(g: &Grid) -> Grid {
    (0..g[0].len())
        .map(|j| g.iter().rev().map(|r| r[j]).collect())
        .collect()
}

fn odd(g: &Grid, flip: bool) -> Option<Grid> {
    let cells = parts(g, false, true, 0);
    if !(3..=32).contains(&cells.len()) {
        return None;
    }
    let mut groups = std::collections::BTreeMap::<Grid, Vec<Grid>>::new();
    for p in cells {
        let a = crop(g, &p);
        let mut b = a.clone();
        let mut key = a.clone();
        for _ in 0..4 {
            b = rot(&b);
            key = key.min(b.clone());
            if flip {
                let mut v = b.clone();
                v.reverse();
                key = key.min(v)
            }
        }
        groups.entry(key).or_default().push(a)
    }
    let mut singles = groups.into_values().filter(|v| v.len() == 1);
    let ans = singles.next()?.pop()?;
    singles.next().is_none().then_some(ans)
}
fn diagonal(g: &Grid, n: usize, c: u8, ink: u8) -> Option<Grid> {
    let mut k = 0;
    for row in g.windows(2) {
        for j in 1..g[0].len() {
            if row.iter().all(|r| r[j - 1] == c && r[j] == c) {
                k += 1
            }
        }
    }
    if k > n {
        return None;
    }
    let mut z = vec![vec![0; n]; n];
    for i in 0..k {
        z[i][i] = ink
    }
    Some(z)
}
fn forecast(g: &Grid) -> Option<Grid> {
    let h = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&c| c == r[0]))?;
    if h == 0 || (g.len() + 1) % (h + 1) != 0 || g.len() < 3 * h + 2 {
        return None;
    }
    let mut z = vec![];
    for j in 0..h {
        let mut rows = g[j..].iter().step_by(h + 1);
        let mut prev = None;
        let mut velocity = None;
        let mut line = vec![0; g[0].len()];
        for row in &mut rows {
            let Some(l) = row.iter().position(|&v| v != 0) else {
                if prev.is_some() {
                    return None;
                }
                continue;
            };
            let r = row.iter().rposition(|&v| v != 0)?;
            if let Some((a, b)) = prev {
                let delta = (l as isize - a, r as isize - b);
                if velocity.is_some() && velocity != Some(delta) {
                    return None;
                }
                velocity = Some(delta)
            }
            prev = Some((l as isize, r as isize));
            if let Some((u, v)) = velocity {
                line.fill(0);
                for x in l..=r {
                    let left = x as isize + u;
                    let right = x as isize + v;
                    for q in left.min(right)..=left.max(right) {
                        if let Some(p) = line.get_mut(q as usize) {
                            *p = row[x]
                        }
                    }
                }
            }
        }
        z.push(line)
    }
    Some(z)
}
fn tagged(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, false, true, 0);
    let marks = cells
        .iter()
        .filter(|p| p.len() == 1)
        .map(|p| p[0])
        .collect::<Vec<_>>();
    cells.retain(|p| p.len() > 1);
    if cells.len() != marks.len() || cells.len() < 2 || cells.len() > 10 {
        return None;
    }
    let boxes = cells
        .iter()
        .map(|p| topology::anatomy(p))
        .collect::<Vec<_>>();
    let (t, l, b, r, _, _) = boxes[0];
    let (h, w) = (b - t + 1, r - l + 1);
    if boxes
        .iter()
        .any(|&(y, x, a, d, _, _)| a - y + 1 != h || d - x + 1 != w)
    {
        return None;
    }
    for vert in [true, false] {
        let mut seq = vec![];
        for (k, &(t, l, b, r, _, _)) in boxes.iter().enumerate() {
            let matches = marks
                .iter()
                .filter(|&&(i, j)| {
                    if vert {
                        i >= t && i <= b
                    } else {
                        j >= l && j <= r
                    }
                })
                .collect::<Vec<_>>();
            if matches.len() != 1 {
                continue;
            }
            let &(i, j) = matches[0];
            seq.push((if vert { t } else { l }, k, g[i][j]))
        }
        if seq.len() != cells.len() {
            continue;
        }
        seq.sort();
        let (a, d) = if vert {
            (h * seq.len(), w)
        } else {
            (h, w * seq.len())
        };
        if a > 30 || d > 30 {
            return None;
        }
        let mut z = vec![vec![0; d]; a];
        for (i, &(_, k, c)) in seq.iter().enumerate() {
            let (t, l, _, _, _, _) = boxes[k];
            for &(y, x) in &cells[k] {
                z[y - t + if vert { i * h } else { 0 }][x - l + if vert { 0 } else { i * w }] = c
            }
        }
        return Some(z);
    }
    None
}
fn sockets(g: &Grid) -> Option<Grid> {
    let w = g[0].len() / 2;
    if w == 0 || g[0][0] == 0 {
        return None;
    }
    let mut z = g.iter().map(|r| r[..w].to_vec()).collect::<Grid>();
    let rhs = g.iter().map(|r| r[w..].to_vec()).collect::<Grid>();
    let pieces = parts(&rhs, false, true, 0);
    let holes = parts(&z, false, true, g[0][0]);
    if holes.len() != pieces.len() || holes.is_empty() || holes.len() > 16 {
        return None;
    }
    let normalize = |p: &[(usize, usize)]| {
        let (t, l, _, _, _, _) = topology::anatomy(p);
        let mut v = p.iter().map(|&(y, x)| (y - t, x - l)).collect::<Vec<_>>();
        v.sort();
        v
    };
    let mut shapes = pieces
        .iter()
        .map(|p| (normalize(p), rhs[p[0].0][p[0].1]))
        .collect::<Vec<_>>();
    for hole in holes {
        let key = normalize(&hole);
        let pos = shapes.iter().position(|(p, _)| *p == key)?;
        let c = shapes.remove(pos).1;
        for (i, j) in hole {
            z[i][j] = c
        }
    }
    Some(z)
}

fn layout(g: &Grid, h: usize, w: usize) -> Option<Grid> {
    let mut cells = parts(g, false, true, 0);
    if !(2..=6).contains(&cells.len())
        || cells.iter().map(Vec::len).sum::<usize>() != h * w
        || h * w > 36
    {
        return None;
    }
    cells.sort_by_key(|p| std::cmp::Reverse(p.len()));
    let mut z = vec![vec![0; w]; h];
    fn place(src: &Grid, z: &mut Grid, parts: &[Vec<(usize, usize)>], budget: &mut usize) -> bool {
        let Some(p) = parts.first() else { return true };
        let c = src[p[0].0][p[0].1];
        let (t, l, b, r, _, _) = topology::anatomy(p);
        let mut tile = vec![vec![0; r - l + 1]; b - t + 1];
        for &(y, x) in p {
            tile[y - t][x - l] = c
        }
        for _ in 0..4 {
            let (a, b) = (tile.len(), tile[0].len());
            if a <= z.len() && b <= z[0].len() {
                for y in 0..=z.len() - a {
                    for x in 0..=z[0].len() - b {
                        if *budget == 0 {
                            return false;
                        }
                        *budget -= 1;
                        if !(0..a).all(|i| (0..b).all(|j| tile[i][j] != c || z[y + i][x + j] == 0))
                        {
                            continue;
                        }
                        for i in 0..a {
                            for j in 0..b {
                                if tile[i][j] == c {
                                    z[y + i][x + j] = c
                                }
                            }
                        }
                        if place(src, z, &parts[1..], budget) {
                            return true;
                        }
                        for i in 0..a {
                            for j in 0..b {
                                if tile[i][j] == c {
                                    z[y + i][x + j] = 0
                                }
                            }
                        }
                    }
                }
            }
            tile = rot(&tile)
        }
        false
    }
    place(g, &mut z, &cells, &mut 8000).then_some(z)
}
fn odd_size(g: &Grid) -> Option<Grid> {
    let cells = parts(g, false, true, 0);
    if !(3..=64).contains(&cells.len()) {
        return None;
    }
    let mut rare = cells
        .iter()
        .filter(|p| cells.iter().filter(|q| p.len() == q.len()).count() == 1);
    let p = rare.next()?;
    rare.next().is_none().then(|| crop(g, p))
}
fn map_pairs(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, false, false, 0);
    cells.sort_by_key(Vec::len);
    let mut core = crop(g, &cells.pop()?);
    let mut map = [None; 10];
    if cells.is_empty() {
        return None;
    }
    for p in cells {
        if p.len() != 2 {
            return None;
        }
        let (i, j) = p[0];
        let (y, x) = p[1];
        map[g[y][x] as usize] = Some(g[i][j])
    }
    for v in core.iter_mut().flatten() {
        if let Some(c) = map[*v as usize] {
            *v = c
        }
    }
    Some(core)
}
fn blueprint(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, true, false, 0);
    cells.sort_by_key(Vec::len);
    let key = crop(g, &cells.pop()?);
    let mut z = vec![vec![0; key[0].len()]; key.len()];
    let mut stamps = 0;
    for (i, r) in key.iter().enumerate() {
        for (j, &v) in r.iter().enumerate() {
            if v == key[0][0] {
                continue;
            }
            let p = cells.iter().find(|p| g[p[0].0][p[0].1] == v)?;
            let (t, l, b, d, _, _) = topology::anatomy(p);
            let (a, e) = (i.checked_sub((b - t) / 2)?, j.checked_sub((d - l) / 2)?);
            for &(y, x) in p {
                *z.get_mut(a + y - t)?.get_mut(e + x - l)? = v
            }
            stamps += 1
        }
    }
    (stamps >= 2).then_some(z)
}
fn respace(g: &Grid) -> Option<Grid> {
    let w = g[0].len();
    let j = (2..w).find(|&x| g[0][x] != 0 && g.iter().all(|r| r[x] == g[0][x]))?;
    if j + 1 >= w {
        return None;
    }
    let h = g
        .iter()
        .position(|r| r[..=j].iter().all(|&v| v == g[0][j]))?;
    if h < 3 || j < 3 {
        return None;
    }
    let cols = (j + 1..w).filter(|&x| g[0][x] != 0).collect::<Vec<_>>();
    let rows = (0..g.len())
        .filter(|&y| g[y][j + 1] != 0)
        .collect::<Vec<_>>();
    if cols.len() * 2 + 1 != j || rows.len() * 2 + 1 != h {
        return None;
    }
    let mut z = vec![vec![0; w - j - 1]; g.len()];
    for (i, &y) in rows.iter().enumerate() {
        z[y].fill(g[2 * i + 1][0])
    }
    for (k, &x) in cols.iter().enumerate() {
        for (i, row) in z.iter_mut().enumerate() {
            row[x - j - 1] = if let Some(a) = rows.iter().position(|&r| r == i) {
                g[2 * a + 1][2 * k + 1]
            } else {
                g[0][2 * k + 1]
            }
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
    fit("paired_colors", &map_pairs);
    fit("miniature_guide", &blueprint);
    fit("line_spacing", &|g| {
        respace(g).or_else(|| {
            let mut f = g.clone();
            for row in &mut f {
                row.reverse()
            }
            let mut z = respace(&f)?;
            for row in &mut z {
                row.reverse()
            }
            Some(z)
        })
    });
    fit("odd_area", &odd_size);
    fit("odd_rotation", &|g| odd(g, false));
    fit("odd_rotation", &|g| odd(g, true));
    fit("motion_forecast", &forecast);
    fit("tagged_shapes", &tagged);
    fit("socket_fit", &sockets);
    let (h, w) = (ys[0].len(), ys[0][0].len());
    if ys.iter().all(|g| g.len() == h && g[0].len() == w) {
        fit("rotated_pack", &|g| layout(g, h, w));
        if h == w {
            if let Some(&ink) = ys[0].iter().flatten().find(|&&a| a != 0) {
                for c in 1..10 {
                    fit("square_tally", &|g| diagonal(g, h, c, ink))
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
    fn forecast_uses_velocity() {
        let g = vec![
            vec![1, 0, 0, 0],
            vec![3; 4],
            vec![0, 1, 0, 0],
            vec![3; 4],
            vec![0, 0, 1, 0],
        ];
        assert_eq!(forecast(&g), Some(vec![vec![0, 0, 0, 1]]));
        let mut bad = g;
        bad[4] = vec![1, 0, 0, 0];
        assert!(forecast(&bad).is_none());
    }
    #[test]
    fn pair_map_only_changes_matching_ink() {
        let g = vec![vec![2, 4, 0], vec![0; 3], vec![1, 4, 1], vec![1, 1, 1]];
        assert_eq!(map_pairs(&g), Some(vec![vec![1, 2, 1], vec![1, 1, 1]]));
    }
    #[test]
    fn ambiguous_area_rejected() {
        assert!(odd_size(&vec![vec![1, 0, 2, 2, 0, 3, 3, 3]]).is_none());
    }
}

//! Relational recoloring. Fit one rule to every demonstration.
use super::*;

fn legend(g: &Grid, bg: u8, mode: usize) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    if h < 4 || w < 4 {
        return None;
    }
    let mut z = g.clone();
    for &(t, l) in &[(0, 0), (0, w - 2), (h - 2, 0), (h - 2, w - 2)] {
        let key = [g[t][l], g[t][l + 1], g[t + 1][l], g[t + 1][l + 1]];
        if key.contains(&bg) || key.iter().enumerate().any(|(i, c)| key[..i].contains(c)) {
            continue;
        }
        for y in 0..h {
            for x in 0..w {
                if y >= t && y < t + 2 && x >= l && x < l + 2 {
                    continue;
                }
                let c = g[y][x];
                if mode == 0 || mode == 1 {
                    if let Some(k) = key.iter().position(|&a| a == c) {
                        z[y][x] = key[k ^ (mode + 1)]
                    }
                } else {
                    let (a, b) = (if t == 0 { 2 } else { 0 }, if l == 0 { 2 } else { 0 });
                    if y >= a && y < a + h - 2 && x >= b && x < b + w - 2 && c != bg {
                        z[y][x] = key[2 * ((y - a) * 2 / (h - 2)) + (x - b) * 2 / (w - 2)]
                    }
                }
            }
        }
        return Some(z);
    }
    None
}

fn stripe(g: &Grid, bg: u8, c: u8, n: usize) -> Option<Grid> {
    let mut z = g.clone();
    let mut run = 0;
    for i in 0..g.len() {
        if i > 0 && g[i] != g[i - 1] {
            run += 1
        }
        if run % n == 0 {
            for a in &mut z[i] {
                if *a != bg {
                    *a = c
                }
            }
        }
    }
    Some(z)
}

fn aligned(g: &Grid, bg: u8) -> Option<Grid> {
    let freq = counts(g);
    let mut colors = (0..10)
        .filter(|&v| v != bg as usize && freq[v] > 0)
        .collect::<Vec<_>>();
    if colors.len() != 2 {
        return None;
    }
    colors.sort_by_key(|&v| freq[v]);
    let c = colors[0] as u8;
    let mut z = g.clone();
    for (y, r) in g.iter().enumerate() {
        for (x, &v) in r.iter().enumerate() {
            if v != bg && (r.contains(&c) || g.iter().any(|a| a[x] == c)) {
                z[y][x] = c
            }
        }
    }
    Some(z)
}

fn panel(g: &Grid, bg: u8, rows: bool) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = g.clone();
    let i = (1..h - 1).find(|&i| g[i][0] != bg && g[i].iter().all(|&x| x == g[i][0]))?;
    let j = (1..w - 1).find(|&j| g[0][j] != bg && g.iter().all(|row| row[j] == g[0][j]))?;
    if (h + 1) % (i + 1) != 0 || (w + 1) % (j + 1) != 0 || i < 2 || j < 2 {
        return None;
    }
    for y in (0..h).step_by(i + 1) {
        for x in (0..w).step_by(j + 1) {
            let c = if rows {
                g[y + i / 2][j / 2]
            } else {
                g[i / 2][x + j / 2]
            };
            if c == bg {
                return None;
            }
            for r in &mut z[y..y + i] {
                for a in &mut r[x..x + j] {
                    if *a != bg {
                        *a = c
                    }
                }
            }
        }
    }
    Some(z)
}

fn fields(g: &Grid, bg: u8) -> Vec<Vec<bool>> {
    let (h, w) = (g.len(), g[0].len());
    let mut outer = vec![vec![false; w + 2]; h + 2];
    let mut todo = vec![(0usize, 0usize)];
    while let Some((y, x)) = todo.pop() {
        if outer[y][x] || (y > 0 && x > 0 && y <= h && x <= w && g[y - 1][x - 1] != bg) {
            continue;
        }
        outer[y][x] = true;
        if y > 0 {
            todo.push((y - 1, x))
        }
        if x > 0 {
            todo.push((y, x - 1))
        }
        if y <= h {
            todo.push((y + 1, x))
        }
        if x <= w {
            todo.push((y, x + 1))
        }
    }
    outer
}
fn turns(g: &Grid, bg: u8, convex: u8, concave: u8) -> Option<Grid> {
    let mut z = g.clone();
    let outside = fields(g, bg);
    for (i, r) in g.iter().enumerate() {
        for (j, &c) in r.iter().enumerate() {
            if c == bg {
                continue;
            }
            let near = |y: usize, x: usize| g.get(y).and_then(|a| a.get(x)) == Some(&c);
            let (a, b, d, e) = (
                near(i.wrapping_sub(1), j),
                near(i + 1, j),
                near(i, j.wrapping_sub(1)),
                near(i, j + 1),
            );
            if a != b && d != e {
                z[i][j] = if outside[i + 2 * (a as usize)][j + 2 * (d as usize)] {
                    convex
                } else {
                    concave
                }
            }
        }
    }
    Some(z)
}

fn markers(g: &Grid, bg: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut cells = parts(g, false, true, bg);
    if cells.len() > 80 {
        return None;
    }
    let markers = cells
        .iter()
        .filter(|p| p.len() == 1)
        .map(|p| g[p[0].0][p[0].1])
        .collect::<Vec<_>>();
    let ink = (0..10u8).find(|&v| {
        cells
            .iter()
            .filter(|p| p.len() > 1 && g[p[0].0][p[0].1] == v)
            .count()
            == markers.len()
            && markers.len() > 1
    })?;
    cells.retain(|p| p.len() > 1 && g[p[0].0][p[0].1] == ink);
    for (c, p) in markers.into_iter().zip(cells) {
        for (y, x) in p {
            z[y][x] = c
        }
    }
    Some(z)
}
fn boundaries(g: &Grid, bg: u8, edge: u8, inside: u8, inner: u8) -> Option<Grid> {
    let mut z = g.clone();
    let outside = fields(g, bg);
    for (i, row) in g.iter().enumerate() {
        for (j, &c) in row.iter().enumerate() {
            if c == bg && !outside[i + 1][j + 1] {
                z[i][j] = inner
            }
        }
    }
    for p in parts(g, false, true, bg) {
        let (_, _, _, _, holes, _) = topology::anatomy(&p);
        for (y, x) in p {
            if holes > 0 {
                z[y][x] = inside
            }
            for i in y.saturating_sub(1)..=(y + 1).min(g.len() - 1) {
                for j in x.saturating_sub(1)..=(x + 1).min(g[0].len() - 1) {
                    if g[i][j] == bg && outside[i + 1][j + 1] {
                        z[i][j] = edge
                    }
                }
            }
        }
    }
    Some(z)
}

// Learn a color table indexed by intrinsic shape attributes.
fn attributes(g: &Grid, bg: u8, kind: usize) -> Option<Vec<Vec<usize>>> {
    let mut keys = vec![vec![0; g[0].len()]; g.len()];
    let cells = parts(g, false, true, bg);
    if cells.is_empty() || cells.len() > 90 {
        return None;
    }
    for p in cells {
        let (t, l, b, r, n, area) = topology::anatomy(&p);
        for &(y, x) in &p {
            keys[y][x] = match kind {
                0 => n + 1,
                1 => area + 1,
                2 => p.len(),
                3 if b > t + 2 && r > l + 2 && p.len() == (b - t + 1) * (r - l + 1) => {
                    if (y - t).min(b - y) >= 2 && (x - l).min(r - x) >= 2 {
                        5
                    } else {
                        1 + 2 * ((2 * y > t + b) as usize) + (2 * x > l + r) as usize
                    }
                }
                4 => 1 + (2 * y > t + b) as usize,
                _ => return None,
            }
        }
    }
    Some(keys)
}

fn tile_shapes(g: &Grid, bg: u8, tiles: &[(u8, Vec<(usize, usize)>)]) -> Option<Grid> {
    let mut z = g.clone();
    let mut free = g
        .iter()
        .map(|r| r.iter().map(|&a| a != bg).collect::<Vec<_>>())
        .collect::<Vec<_>>();
    let n = free.iter().flatten().filter(|&&b| b).count();
    if n > 64 || tiles.is_empty() || tiles.iter().any(|(_, p)| p.len() < 2) {
        return None;
    }
    fn cover(
        z: &mut Grid,
        free: &mut [Vec<bool>],
        tiles: &[(u8, Vec<(usize, usize)>)],
        budget: &mut usize,
    ) -> bool {
        let Some((i, j)) = free
            .iter()
            .enumerate()
            .find_map(|(y, r)| r.iter().position(|&v| v).map(|x| (y, x)))
        else {
            return true;
        };
        for (c, tile) in tiles {
            if *budget == 0 {
                return false;
            }
            *budget -= 1;
            let Some(l) = j.checked_sub(tile[0].1) else {
                continue;
            };
            if !tile
                .iter()
                .all(|&(a, b)| free.get(i + a).and_then(|r| r.get(l + b)) == Some(&true))
            {
                continue;
            }
            for &(a, b) in tile {
                free[i + a][l + b] = false;
                z[i + a][l + b] = *c
            }
            if cover(z, free, tiles, budget) {
                return true;
            }
            for &(a, b) in tile {
                free[i + a][l + b] = true
            }
        }
        false
    }
    cover(&mut z, &mut free, tiles, &mut 8000).then_some(z)
}
fn template(g: &Grid, bg: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut cells = parts(g, false, true, bg);
    if cells.len() < 2 || cells.len() > 60 {
        return None;
    }
    let compress = |p: &[(usize, usize)]| {
        let (t, l, b, r, _, _) = topology::anatomy(p);
        let mut s = vec![vec![0u8; r - l + 1]; b - t + 1];
        for &(y, x) in p {
            s[y - t][x - l] = 1
        }
        s.dedup();
        let mut cols = (0..s[0].len())
            .map(|j| s.iter().map(|row| row[j]).collect::<Vec<_>>())
            .collect::<Grid>();
        cols.dedup();
        cols
    };
    let first = cells.remove(0);
    let c = g[first[0].0][first[0].1];
    let key = compress(&first);
    for p in cells {
        let mut q = compress(&p);
        for _ in 0..4 {
            if q == key {
                for &(y, x) in &p {
                    z[y][x] = c
                }
                break;
            }
            q = (0..q[0].len())
                .map(|j| q.iter().rev().map(|row| row[j]).collect())
                .collect()
        }
    }
    Some(z)
}

fn repeat_head(g: &Grid) -> Option<Grid> {
    let h = g.len();
    let n = g.iter().take_while(|r| r[0] != 0).count();
    let b = g.iter().rposition(|r| r[1..].iter().any(|&x| x != 0))?;
    if n == 0 || n > b + 1 || b + 1 == h {
        return None;
    }
    let mut z = g.clone();
    for i in b + 1..h {
        z[i][1..].copy_from_slice(&g[(i - b - 1) % n][1..])
    }
    Some(z)
}
fn edge_path(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = g.clone();
    for (j, &c) in g[0].iter().enumerate() {
        if c == 0 {
            continue;
        }
        for i in 1..h {
            z[i][j] = c;
            if g[i][0] == c {
                z[i][..=j].fill(c);
                break;
            }
            if g[i][w - 1] == c {
                z[i][j..].fill(c);
                break;
            }
        }
    }
    Some(z)
}
fn bars(g: &Grid) -> Option<Grid> {
    let h = g.len();
    let mut z = g.clone();
    let n = g[0].iter().filter(|&&v| v != 0).count();
    let k = (1..h).find(|&i| g[i][0] != 0 && g[i].iter().all(|&v| v == g[i][0]))?;
    let row = g[k + 1..].iter().find(|r| r.iter().any(|&v| v != 0))?;
    if n == 0 || n >= k {
        return None;
    }
    for (j, &c) in row.iter().enumerate() {
        if c != 0 && row.iter().filter(|&&a| a == c).count() == n {
            for r in &mut z[k - n..k] {
                r[j] = c
            }
        }
    }
    Some(z)
}

fn words(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let w = g[0].len();
    let mut words = vec![];
    for row in g {
        for span in row.split(|&c| c == 0) {
            if span.len() > 1 {
                words.push(span)
            }
        }
    }
    if words.is_empty() {
        return None;
    }
    for (i, row) in g.iter().enumerate() {
        for (j, &c) in row.iter().enumerate() {
            if c == 0 || j > 0 && row[j - 1] != 0 || j + 1 < w && row[j + 1] != 0 {
                continue;
            }
            let word = words.iter().find(|p| p.contains(&c))?;
            let at = word.iter().position(|&v| v == c)?;
            for (k, &v) in word.iter().enumerate() {
                if let Some(x) = (j + k).checked_sub(at) {
                    if x < w {
                        z[i][x] = v
                    }
                }
            }
        }
    }
    Some(z)
}
fn links(g: &Grid, c: u8) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = g.clone();
    let mut pts = vec![];
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let a = g[y][x];
            if a != 0 && [g[y - 1][x], g[y + 1][x], g[y][x - 1], g[y][x + 1]] == [a; 4] {
                pts.push((y, x))
            }
        }
    }
    if pts.len() < 2 || pts.len() > 45 {
        return None;
    }
    for &(y, x) in &pts {
        for &(a, b) in &pts {
            if y < a && a - y == b.abs_diff(x) {
                for d in 1..a - y {
                    z[y + d][if b > x { x + d } else { x - d }] = c
                }
            }
        }
    }
    Some(z)
}

fn open_box(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if t == 0 || b < t + 2 || r < l + 2 {
            return None;
        }
        let j = (l + 1..r).find(|&x| g[t][x] == 0)?;
        for row in &mut z[t + 1..b] {
            row[l + 1..r].fill(c)
        }
        z[t][j] = c;
        if j - l < r - j {
            z[t - 1][j..].fill(c)
        } else {
            z[t - 1][..=j].fill(c)
        }
    }
    Some(z)
}
fn closed_box(g: &Grid, edge: u8, inner: u8) -> Option<Grid> {
    let mut z = g.clone();
    let outside = fields(g, 0);
    for p in parts(g, false, true, 0) {
        if topology::anatomy(&p).4 == 0 {
            continue;
        }
        for (y, x) in p {
            for i in y.saturating_sub(1)..=(y + 1).min(g.len() - 1) {
                for j in x.saturating_sub(1)..=(x + 1).min(g[0].len() - 1) {
                    if g[i][j] == 0 {
                        z[i][j] = if outside[i + 1][j + 1] { edge } else { inner }
                    }
                }
            }
        }
    }
    Some(z)
}
fn bypass(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = g.clone();
    for (x, &c) in g[0].iter().enumerate() {
        if c == 0 {
            continue;
        }
        let mut j = x;
        for i in 1..h {
            if g[i][j] != 0 && g[i][j] != c {
                let left = (0..j).rev().find(|&q| g[i][q] == 0);
                let right = (j + 1..w).find(|&q| g[i][q] == 0);
                let k = [right, left]
                    .into_iter()
                    .flatten()
                    .min_by_key(|&q| q.abs_diff(j))?;
                z[i - 1][j.min(k)..=j.max(k)].fill(c);
                j = k
            }
            z[i][j] = c
        }
    }
    Some(z)
}
fn propagate(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b <= t || r <= l {
            return None;
        }
        if (l..=r).all(|x| g[t][x] == g[t][l]) {
            for i in t + 1..=b {
                z[i][l..=r].fill(g[i][l])
            }
        } else if (t..=b).all(|y| g[y][l] == g[t][l]) {
            let k = (t..=b).find(|&y| g[y][l + 1] != 0)?;
            for y in (t..k).rev() {
                z[y][l..=r].copy_from_slice(&g[b - (k - 1 - y) % (b - k + 1)][l..=r])
            }
        } else {
            return None;
        }
    }
    Some(z)
}

// Recover a bounded stencil around an isolated anchor and allow
// a constant extension at either horizontal edge.
fn stamp(g: &Grid, c: u8, pattern: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let r = pattern.len() / 2;
    let mut found = false;
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == 0 {
                continue;
            }
            if v != c {
                return None;
            }
            found = true;
            for (a, line) in pattern.iter().enumerate() {
                let Some(y) = (i + a).checked_sub(r).filter(|&y| y < g.len()) else {
                    continue;
                };
                for (x, val) in z[y].iter_mut().enumerate() {
                    let ink = line[(x + r).saturating_sub(j).min(2 * r)];
                    if ink != 0 {
                        *val = ink
                    }
                }
            }
        }
    }
    found.then_some(z)
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut hits = vec![];
    let mut trials = 0;
    let mut changed = vec![];
    for (x, y) in xs.iter().zip(ys) {
        for (&a, &b) in x.iter().flatten().zip(y.iter().flatten()) {
            if a != b && !changed.contains(&b) {
                changed.push(b)
            }
        }
    }
    if changed.is_empty() {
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
    for (g, y) in xs.iter().zip(ys) {
        if g.iter().flatten().filter(|&&v| v != 0).count() != 1 {
            continue;
        }
        let i = g.iter().position(|r| r.iter().any(|&v| v != 0)).unwrap();
        let j = g[i].iter().position(|&v| v != 0).unwrap();
        let bound = i.min(j).min(g.len() - 1 - i).min(g[0].len() - 1 - j).min(4);
        for r in 1..=bound {
            let pattern = y[i - r..=i + r]
                .iter()
                .map(|row| row[j - r..=j + r].to_vec())
                .collect::<Grid>();
            fit("anchor_stencil", &|x| stamp(x, g[i][j], &pattern));
        }
        break;
    }
    fit("repeat_head", &repeat_head);
    fit("edge_path", &edge_path);
    fit("frequency_bars", &bars);
    fit("word_projection", &words);
    fit("bypass", &bypass);
    fit("periodic_rows", &propagate);
    if let [c] = changed[..] {
        fit("diagonal_centers", &|g| links(g, c));
        fit("open_container", &|g| open_box(g, c))
    }
    if let [a, b] = changed[..] {
        for (c, d) in [(a, b), (b, a)] {
            fit("closed_container", &|g| closed_box(g, c, d))
        }
    }
    for bg in 0..10u8 {
        if !xs.iter().all(|g| g.iter().flatten().any(|&a| a == bg)) {
            continue;
        }
        fit("shape_key", &|g| template(g, bg));
        if changed.len() > 1
            && ys
                .iter()
                .all(|y| y.iter().flatten().filter(|&&c| c != bg).count() <= 64)
        {
            let mut tiles = vec![];
            for y in ys {
                for p in parts(y, false, true, bg) {
                    let (t, l, _, _, _, _) = topology::anatomy(&p);
                    let mut shape = p.iter().map(|&(i, j)| (i - t, j - l)).collect::<Vec<_>>();
                    shape.sort();
                    let tile = (y[p[0].0][p[0].1], shape);
                    if !tiles.contains(&tile) {
                        tiles.push(tile)
                    }
                }
            }
            if (2..=8).contains(&tiles.len()) && tiles.iter().all(|(_, p)| p.len() <= 5) {
                tiles.sort_by_key(|(_, p)| std::cmp::Reverse(p.len()));
                fit("shape_cover", &|g| tile_shapes(g, bg, &tiles))
            }
        }
        let stable = xs.iter().zip(ys).all(|(x, y)| {
            x.iter()
                .flatten()
                .zip(y.iter().flatten())
                .all(|(a, b)| *a != bg || a == b)
        });
        for kind in 0..(if stable { 5 } else { 0 }) {
            let mut lut = std::collections::BTreeMap::new();
            let valid = xs.iter().zip(ys).all(|(x, y)| {
                let Some(keys) = attributes(x, bg, kind) else {
                    return false;
                };
                keys.iter()
                    .flatten()
                    .zip(y.iter().flatten())
                    .all(|(&k, &c)| k == 0 || *lut.entry(k).or_insert(c) == c)
            });
            if valid && lut.len() <= 10 {
                fit("shape_attribute", &|g| {
                    let keys = attributes(g, bg, kind)?;
                    let mut z = g.clone();
                    for (r, key) in z.iter_mut().flatten().zip(keys.iter().flatten()) {
                        if *key != 0 {
                            *r = *lut.get(key)?
                        }
                    }
                    Some(z)
                })
            }
        }
        for mode in 0..3 {
            fit("corner_legend", &|g| legend(g, bg, mode))
        }
        fit("panel_key", &|g| panel(g, bg, g.len() > g[0].len()));
        fit("aligned_ink", &|g| aligned(g, bg));
        if changed.len() == 1 {
            let c = changed[0];
            for n in 2..=5 {
                fit("run_interval", &|g| stripe(g, bg, c, n))
            }
        }
        if let [a, b] = changed[..] {
            for (c, d) in [(a, b), (b, a)] {
                fit("contour_turns", &|g| turns(g, bg, c, d))
            }
        }
        if changed.len() == 3 {
            for &a in &changed {
                for &b in &changed {
                    if a != b {
                        let c = changed.iter().copied().find(|&v| v != a && v != b).unwrap();
                        fit("contour_zones", &|g| boundaries(g, bg, a, b, c))
                    }
                }
            }
        }
        fit("ordered_markers", &|g| markers(g, bg));
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legend_changes_with_input() {
        let g = vec![
            vec![1, 2, 0, 0],
            vec![3, 4, 0, 0],
            vec![0, 0, 1, 2],
            vec![0, 0, 3, 4],
        ];
        let z = legend(&g, 0, 0).unwrap();
        assert_eq!(&z[..2], &g[..2]);
        assert_eq!(z[3], vec![0, 0, 4, 3]);
        let mut k = g.clone();
        k[0][0] = 7;
        assert_eq!(legend(&k, 0, 0).unwrap()[2][3], 7);
    }
    #[test]
    fn shapes_cover_only_exactly() {
        let tiles = vec![(2, vec![(0, 0), (0, 1)])];
        assert!(tile_shapes(&vec![vec![1, 1, 1]], 0, &tiles).is_none());
        assert_eq!(
            tile_shapes(&vec![vec![1, 1, 0, 1, 1]], 0, &tiles),
            Some(vec![vec![2, 2, 0, 2, 2]])
        );
    }
    #[test]
    fn inconsistent_targets_do_not_fit() {
        let x = vec![vec![1, 0], vec![0, 1]];
        let y = vec![vec![2, 0], vec![0, 2]];
        assert!(learn(&[x.clone(), x.clone()], &[x.clone(), y], &x)
            .1
            .is_empty())
    }
    #[test]
    fn tiny_inputs_have_valid_bounds() {
        let x = vec![vec![1, 0, 1], vec![1, 0, 1], vec![1, 0, 1]];
        let y = vec![vec![2, 0, 2]; 3];
        for h in 1..=4 {
            for w in 1..=4 {
                let test = vec![vec![1; w]; h];
                for (_, v) in learn(std::slice::from_ref(&x), std::slice::from_ref(&y), &test).1 {
                    assert_eq!((v.len(), v[0].len()), (h, w))
                }
            }
        }
    }
}

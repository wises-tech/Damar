//! Learn a shared reducer and layout across examples, including variable output sizes.
use super::*;

struct Piece {
    top: usize,
    left: usize,
    ink: u8,
    area: usize,
    tile: Grid,
    inside: usize,
}

fn pieces(g: &Grid, bg: u8, diag: bool) -> Vec<Piece> {
    parts(g, diag, true, bg)
        .into_iter()
        .map(|cells| {
            let (t, l, b, r, _, _) = topology::anatomy(&cells);
            let ink = g[cells[0].0][cells[0].1];
            let mut tile = vec![vec![0; r - l + 1]; b - t + 1];
            for &(i, j) in &cells {
                tile[i - t][j - l] = ink;
            }
            let inside = g[t..=b]
                .iter()
                .flat_map(|row| &row[l..=r])
                .filter(|&&v| v != ink && v != bg)
                .count();
            Piece {
                top: t,
                left: l,
                ink,
                area: cells.len(),
                tile,
                inside,
            }
        })
        .collect()
}

fn join(tiles: &[Grid], vertical: bool, gap: usize) -> Option<Grid> {
    let first = tiles.first()?;
    let (mut h, mut w) = (first.len(), first[0].len());
    for t in tiles.iter().skip(1) {
        if vertical && t[0].len() == w {
            h += t.len() + gap
        } else if !vertical && t.len() == h {
            w += t[0].len() + gap
        } else {
            return None;
        }
    }
    if h > 30 || w > 30 {
        return None;
    }
    let mut z = vec![vec![0; w]; h];
    let (mut y, mut x) = (0, 0);
    for t in tiles {
        for row in t {
            z[y][x..x + row.len()].copy_from_slice(row);
            y += 1;
        }
        if vertical {
            y += gap
        } else {
            y = 0;
            x += t[0].len() + gap
        }
    }
    Some(z)
}

fn subcells(g: &Grid, h: usize, w: usize, mode: usize) -> Option<Grid> {
    if g.len() % h != 0 || g[0].len() % w != 0 {
        return None;
    }
    let (a, b) = (g.len() / h, g[0].len() / w);
    let mut z = vec![vec![0; w]; h];
    for (i, row) in z.iter_mut().enumerate() {
        for (j, c) in row.iter_mut().enumerate() {
            let mut f = [0usize; 10];
            for r in &g[i * a..(i + 1) * a] {
                for &v in &r[j * b..(j + 1) * b] {
                    f[v as usize] += 1;
                }
            }
            *c = match mode {
                0 => (1..10)
                    .filter(|&v| f[v] > 0)
                    .max_by_key(|&v| f[v])
                    .unwrap_or(0) as u8,
                1 => (0..10).max_by_key(|&v| f[v])? as u8,
                2 => (0..10).filter(|&v| f[v] > 0).min_by_key(|&v| f[v])? as u8,
                _ => g[i * a + a / 2][j * b + b / 2],
            };
        }
    }
    Some(z)
}

fn nested(g: &Grid, bg: u8, span: bool) -> Option<Grid> {
    let mut bands = vec![];
    for c in 0..10u8 {
        if c == bg {
            continue;
        }
        let cells = scene::pixels(g, c);
        if cells.is_empty() {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&cells);
        bands.push((
            if span {
                1 + (b - t).max(r - l)
            } else {
                cells.len()
            },
            c,
        ));
    }
    bands.sort_unstable_by(|a, b| b.cmp(a));
    let n = bands.first()?.0;
    if n > 30 || bands.len() != (n + 1) / 2 || bands.windows(2).any(|x| x[0].0 == x[1].0) {
        return None;
    }
    Some(
        (0..n)
            .map(|i| {
                (0..n)
                    .map(|j| bands[i.min(j).min(n - i - 1).min(n - j - 1)].1)
                    .collect()
            })
            .collect(),
    )
}

fn pick<'a>(p: &'a [Piece], filter: usize) -> Vec<&'a Piece> {
    p.iter()
        .filter(|x| {
            let area = x.tile.len() * x.tile[0].len();
            match filter {
                0 => true,
                1 => x.area > 1,
                2 => x.area < area,
                3 => x.area == area,
                4 => x.inside > 0,
                5 => x.area == 1,
                _ => false,
            }
        })
        .collect()
}

fn chart(mut items: Vec<(u8, usize)>, sort: usize, layout: usize) -> Option<Grid> {
    items.retain(|x| x.1 > 0);
    if items.is_empty() || items.len() > 30 {
        return None;
    }
    match sort {
        0 => items.sort_by_key(|x| x.1),
        1 => items.sort_by_key(|x| std::cmp::Reverse(x.1)),
        2 => items.sort_by_key(|x| x.0),
        _ => (),
    }
    let w = items.iter().map(|x| x.1).max()?;
    if w > 30 {
        return None;
    }
    let mut z = vec![vec![0; w]; items.len()];
    for (r, (c, n)) in z.iter_mut().zip(items) {
        r[..n].fill(c);
        if layout & 1 != 0 {
            r.reverse()
        }
    }
    if layout & 2 != 0 {
        z = (0..w)
            .map(|i| z.iter().map(|row| row[i]).collect())
            .collect()
    }
    Some(z)
}

struct View<'a> {
    g: &'a Grid,
    bg: u8,
    p: Vec<Piece>,
}

fn arrange(v: &View, filter: usize, axis: usize, mode: usize, gap: usize) -> Option<Grid> {
    let mut p = pick(&v.p, filter);
    if mode != 0 {
        p.retain(|a| a.area == 1)
    }
    if !(2..=30).contains(&p.len()) {
        return None;
    }
    let spread = |x: bool| {
        let it = p.iter().map(|a| if x { a.left } else { a.top });
        it.clone().max().unwrap() - it.min().unwrap()
    };
    let vertical = match axis {
        0 => spread(false) > spread(true),
        1 => false,
        _ => true,
    };
    p.sort_by_key(|x| {
        if vertical {
            (x.top, x.left)
        } else {
            (x.left, x.top)
        }
    });
    let tiles = p.iter().map(|x| x.tile.clone()).collect::<Vec<_>>();
    if mode == 0 {
        return join(&tiles, vertical, gap);
    }
    let template = v.p.iter().max_by_key(|x| x.area)?;
    if template.area == 1 {
        return None;
    }
    let mut out = vec![];
    for x in p {
        if x.area != 1 {
            continue;
        }
        out.push(
            template
                .tile
                .iter()
                .map(|r| r.iter().map(|&c| if c == 0 { 0 } else { x.ink }).collect())
                .collect(),
        );
    }
    join(&out, vertical, gap)
}

fn signature_tiles(v: &View, mode: usize) -> Option<Grid> {
    let p = &v.p;
    if p.len() > 100 || p.is_empty() {
        return None;
    }
    let mut ys = vec![];
    let mut xs = vec![];
    for x in p {
        ys.push(x.top);
        xs.push(x.left)
    }
    ys.sort();
    ys.dedup();
    xs.sort();
    xs.dedup();
    if ys.len() * xs.len() != p.len() {
        return None;
    }
    let mut rows = vec![];
    for y in ys {
        let mut tiles = vec![];
        for &x in &xs {
            let a = p.iter().find(|a| a.top == y && a.left == x)?;
            tiles.push(if mode == 0 {
                a.tile.clone()
            } else {
                vec![vec![a.ink]]
            })
        }
        rows.push(join(&tiles, false, 0)?)
    }
    join(&rows, true, 0)
}

fn view(g: &Grid, kind: usize, diag: bool) -> View<'_> {
    let f = counts(g);
    let bg = if kind == 0 {
        0
    } else {
        (0..10).max_by_key(|&i| f[i]).unwrap() as u8
    };
    View {
        g,
        bg,
        p: pieces(g, bg, diag),
    }
}

fn bars(v: &View, mode: usize) -> Vec<(u8, usize)> {
    let mut totals = BTreeMap::new();
    for a in &v.p {
        let n = match mode {
            0 => 1,
            1 => a.area,
            2 => a.inside,
            3 => {
                if a.area > 1 {
                    1
                } else {
                    0
                }
            }
            4 => a.tile.len(),
            5 => a.tile[0].len(),
            _ => a.tile.len() * a.tile[0].len() - a.area,
        };
        *totals.entry(a.ink).or_insert(0) += n;
    }
    totals.into_iter().collect()
}

fn compress_runs(v: &View, by_rows: bool) -> Option<Grid> {
    let mut z = vec![];
    for i in 0..if by_rows { v.g.len() } else { v.g[0].len() } {
        let mut row = vec![];
        let mut prior = v.bg;
        for j in 0..if by_rows { v.g[0].len() } else { v.g.len() } {
            let c = if by_rows { v.g[i][j] } else { v.g[j][i] };
            if c != v.bg && c != prior {
                row.push(c)
            }
            prior = c;
        }
        if !row.is_empty() {
            z.push(row)
        }
    }
    let n = z.first()?.len();
    if !z.iter().all(|r| r.len() == n) {
        return None;
    }
    if by_rows {
        Some(z)
    } else {
        Some((0..n).map(|i| z.iter().map(|r| r[i]).collect()).collect())
    }
}

fn framed(v: &View, h: usize, w: usize, mode: usize) -> Option<Grid> {
    let a = v.p.iter().max_by_key(|x| x.area)?;
    match mode {
        0 => Some(vec![vec![a.ink; w]; h]),
        1 | 2 => {
            let (y, x) = if mode == 1 {
                (a.top * h / v.g.len(), a.left * w / v.g[0].len())
            } else {
                (a.top % h, a.left % w)
            };
            let mut z = vec![vec![v.bg; w]; h];
            z[y][x] = a.ink;
            Some(z)
        }
        3 => {
            let mut z = vec![vec![0; w]; h];
            let n = a.inside;
            if n == 0 || n > h * w {
                return None;
            }
            let color = v.g[a.top..a.top + a.tile.len()]
                .iter()
                .flat_map(|r| &r[a.left..a.left + a.tile[0].len()])
                .find(|&&c| c != v.bg && c != a.ink)?;
            for cell in z.iter_mut().flatten().take(n) {
                *cell = *color
            }
            Some(z)
        }
        _ => None,
    }
}

fn select_patch(v: &View, diag: bool, border: usize) -> Option<Grid> {
    let mut f = BTreeMap::new();
    let mut groups = BTreeMap::new();
    let mut columns = BTreeSet::new();
    for p in parts(v.g, diag, false, v.bg) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let tile = v.g[t..=b]
            .iter()
            .map(|row| row[l..=r].to_vec())
            .collect::<Grid>();
        *f.entry(tile).or_insert(0usize) += 1;
        if border < 2 {
            let mut freq = [0; 10];
            for (i, j) in p {
                freq[v.g[i][j] as usize] += 1
            }
            let c = (0..10).max_by_key(|&i| freq[i])?;
            if freq.iter().filter(|&&n| n == freq[c]).count() != 1 {
                return None;
            }
            columns.insert(l);
            groups
                .entry(t)
                .or_insert_with(BTreeMap::new)
                .insert(l, c as u8);
        }
    }
    if border == 2 {
        if f.len() < 2 {
            return None;
        }
        let mut unique = f.into_iter().filter(|(_, n)| *n == 1);
        let tile = unique.next()?.0;
        return unique.next().is_none().then_some(tile);
    }
    let w = columns.len() + 2 * border;
    if groups.is_empty() || groups.len() + 2 * border > 30 || w > 30 {
        return None;
    }
    let mut z = vec![vec![v.bg; w]; groups.len() + 2 * border];
    for (i, row) in groups.values().enumerate() {
        for (j, x) in columns.iter().enumerate() {
            z[i + border][j + border] = *row.get(x)?
        }
    }
    Some(z)
}

fn region_tally(v: &View, diag: bool, vertical: bool) -> Option<Grid> {
    let mask =
        v.g.iter()
            .map(|row| row.iter().map(|&c| u8::from(c == v.bg)).collect())
            .collect();
    let n = parts(&mask, diag, true, 0).len();
    if !(1..=30).contains(&n) {
        return None;
    }
    Some(if vertical {
        vec![vec![v.bg]; n]
    } else {
        vec![vec![v.bg; n]]
    })
}

fn color_extents(v: &View, mode: usize) -> Vec<(u8, usize)> {
    let mut bars = vec![];
    for c in 0..10 {
        if c == v.bg {
            continue;
        }
        let pixels = scene::pixels(v.g, c);
        if pixels.is_empty() {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&pixels);
        let h = b - t + 1;
        let w = r - l + 1;
        bars.push((
            c,
            match mode {
                7 => h,
                8 => w,
                9 => h.min(w),
                _ => h.max(w),
            },
        ));
    }
    bars
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut n = 0;
    let mut hits = vec![];
    if !xs.iter().zip(ys).all(|(x, y)| {
        x.len() >= y.len()
            && x[0].len() >= y[0].len()
            && (x.len() != y.len() || x[0].len() != y[0].len())
    }) {
        return (0, hits);
    }
    let (h, w) = (ys[0].len(), ys[0][0].len());
    let fixed = ys.iter().all(|y| y.len() == h && y[0].len() == w);
    for kind in 0..2 {
        for diag in [false, true] {
            let scenes = xs
                .iter()
                .chain([test])
                .map(|x| view(x, kind, diag))
                .collect::<Vec<_>>();
            if kind == 1 && scenes.iter().all(|x| x.bg == 0) {
                continue;
            }
            let mut fit = |name: &'static str, op: &dyn Fn(&View) -> Option<Grid>| {
                n += 1;
                if scenes
                    .iter()
                    .zip(ys)
                    .all(|(v, y)| op(v).as_ref() == Some(y))
                {
                    if let Some(z) = op(scenes.last().unwrap()) {
                        if !hits.iter().any(|(k, g)| *k == name && *g == z) {
                            hits.push((name, z))
                        }
                    }
                }
            };
            fit("unique_patch", &|v| select_patch(v, diag, 2));
            for flag in [false, true] {
                fit("region_tally", &|v| region_tally(v, diag, flag));
                fit("majority_tiles", &|v| select_patch(v, diag, flag as usize));
            }
            if !diag {
                for flag in [false, true] {
                    fit("nested_bands", &|v| nested(v.g, v.bg, flag));
                    fit("compress_runs", &|v| compress_runs(v, flag));
                }
                if fixed && kind == 0 {
                    for mode in 0..4 {
                        fit("subcell_vote", &|v| subcells(v.g, h, w, mode))
                    }
                }
            }
            if fixed {
                for mode in 0..4 {
                    fit("object_summary", &|v| framed(v, h, w, mode))
                }
            }
            for mode in 0..2 {
                fit("spatial_tiles", &|v| signature_tiles(v, mode))
            }
            if scenes.iter().all(|v| v.p.len() <= 100) {
                for filter in 0..6 {
                    for axis in 0..3 {
                        for gap in 0..2 {
                            fit("align_pieces", &|v| arrange(v, filter, axis, 0, gap));
                            if filter == 0 {
                                fit("template_sequence", &|v| arrange(v, filter, axis, 1, gap))
                            }
                        }
                    }
                }
            }
            if ys.iter().all(|y| y.len() <= 10 || y[0].len() <= 10) {
                for mode in 0..if diag { 7 } else { 12 } {
                    let data = scenes
                        .iter()
                        .map(|v| match mode {
                            7..=10 => color_extents(v, mode),
                            11 => bars(v, 0)
                                .into_iter()
                                .filter(|&(c, _)| {
                                    !v.g.iter().any(|r| r.iter().all(|&x| x == c))
                                        && !(0..v.g[0].len()).any(|j| v.g.iter().all(|r| r[j] == c))
                                })
                                .collect(),
                            _ => bars(v, mode),
                        })
                        .collect::<Vec<_>>();
                    for sort in 0..3 {
                        for layout in 0..4 {
                            n += 1;
                            if data
                                .iter()
                                .zip(ys)
                                .all(|(b, y)| chart(b.clone(), sort, layout).as_ref() == Some(y))
                            {
                                if let Some(z) = chart(data.last().unwrap().clone(), sort, layout) {
                                    let name = if mode == 2 {
                                        "contained_counts"
                                    } else {
                                        "component_bars"
                                    };
                                    if !hits.iter().any(|(k, g)| *k == name && *g == z) {
                                        hits.push((name, z))
                                    }
                                }
                            }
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
    fn distinct_requires_one_exception() {
        let g = vec![vec![3, 3, 0, 4, 0, 3, 3]];
        assert_eq!(
            select_patch(&view(&g, 0, false), false, 2),
            Some(vec![vec![4]])
        );
        let ambiguous = vec![vec![1, 0, 2, 0, 1, 0, 4]];
        assert!(select_patch(&view(&ambiguous, 0, false), false, 2).is_none());
    }
    #[test]
    fn nested_and_tile_bounds() {
        let g = vec![vec![7; 30]; 30];
        assert!(nested(&g, 0, false).is_none());
        assert!(join(&[g.clone(), g], true, 0).is_none());
        assert!(subcells(&vec![vec![1; 5]; 6], 3, 2, 0).is_none());
    }
    #[test]
    fn count_objects_not_pixels() {
        let g = vec![vec![4, 4, 0, 4, 0, 3]];
        let v = view(&g, 0, false);
        assert_eq!(chart(bars(&v, 0), 0, 0), Some(vec![vec![3, 0], vec![4, 4]]));
        assert!(chart(vec![(2, 31)], 0, 0).is_none());
    }
    #[test]
    fn transfer_nested_size() {
        let x = vec![vec![2, 2, 2, 0, 7]];
        let y = vec![vec![2; 3], vec![2, 7, 2], vec![2; 3]];
        let q = vec![vec![5, 5, 5, 5, 0, 9, 9]];
        let (_, hits) = learn(&[vec![x[0].clone(), vec![0; 5], vec![0; 5]]], &[y], &q);
        assert!(hits.contains(&(
            "nested_bands",
            vec![vec![5; 4], vec![5, 9, 9, 5], vec![5, 9, 9, 5], vec![5; 4]]
        )));
    }
}

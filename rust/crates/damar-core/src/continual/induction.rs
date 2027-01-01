//! Bounded visual program induction. No tool calls, external model or test labels.
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
type Grid = Vec<Vec<u8>>;
#[path = "induction_edits.rs"]
mod edits;
#[path = "induction_lattice.rs"]
mod placement;
#[path = "induction_structural.rs"]
mod structural_search;
#[path = "induction_synthesis.rs"]
mod synthesis;

pub(super) fn grid(v: &Value) -> Option<Grid> {
    let g: Grid = serde_json::from_value(v.clone()).ok()?;
    let w = g.first()?.len();
    (g.len() <= 30
        && (1..=30).contains(&w)
        && g.iter().all(|r| r.len() == w && r.iter().all(|&x| x <= 9)))
    .then_some(g)
}
fn counts(g: &Grid) -> [usize; 10] {
    let mut n = [0; 10];
    for &v in g.iter().flatten() {
        n[v as usize] += 1
    }
    n
}
fn crop(g: &Grid, bg: u8) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let (mut top, mut left, mut bottom, mut right) = (h, w, 0, 0);
    for (y, r) in g.iter().enumerate() {
        for (x, &v) in r.iter().enumerate() {
            if v != bg {
                top = top.min(y);
                left = left.min(x);
                bottom = bottom.max(y);
                right = right.max(x)
            }
        }
    }
    if top == h {
        return None;
    }
    Some(
        g[top..=bottom]
            .iter()
            .map(|r| r[left..=right].to_vec())
            .collect(),
    )
}
fn objects(g: &Grid, largest: bool) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut seen = vec![vec![false; w]; h];
    let mut best: Vec<(usize, usize)> = vec![];
    for y in 0..h {
        for x in 0..w {
            if seen[y][x] || g[y][x] == 0 {
                continue;
            }
            let mut q = vec![(y, x)];
            seen[y][x] = true;
            let mut i = 0;
            while i < q.len() {
                let (a, b) = q[i];
                i += 1;
                for (c, d) in [
                    (a.wrapping_sub(1), b),
                    (a + 1, b),
                    (a, b.wrapping_sub(1)),
                    (a, b + 1),
                ] {
                    if c < h && d < w && !seen[c][d] && g[c][d] != 0 {
                        seen[c][d] = true;
                        q.push((c, d))
                    }
                }
            }
            if best.is_empty()
                || if largest {
                    q.len() > best.len()
                } else {
                    q.len() < best.len()
                }
            {
                best = q
            }
        }
    }
    let mut out = vec![vec![0; w]; h];
    for (a, b) in best {
        out[a][b] = g[a][b]
    }
    crop(&out, 0)
}
// Structural concepts shared by input, output and held-out grids.
const EXTRA: &[&str] = &[
    "trim_common",
    "isolate_rare",
    "isolate_frequent",
    "row_hist",
    "sorted_hist",
    "unique",
    "tile_mode",
    "tile_rare",
    "tile_sparse",
    "tile_dense",
    "tile_or",
    "tile_xor",
    "tile_and",
    "tile_background",
    "tile_majority",
    "tile_count",
    "tile_distinct",
    "tile_present",
    "separate",
    "count_pixels",
    "color_count",
    "remove_lines",
    "outline",
    "symmetry",
    "diag_symmetry",
    "complete",
    "period",
    "corners",
    "square_mask",
    "square_expand",
    "first_color",
    "last_color",
    "stripe_h",
    "stripe_v",
    "majority_nonzero",
    "interior",
];
fn structural(g: &Grid, op: &str) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let n = counts(g);
    let mut colors = (0..10).filter(|&c| n[c] != 0).collect::<Vec<_>>();
    colors.sort_by_key(|&c| std::cmp::Reverse(n[c]));
    let mode = colors[0];
    colors.retain(|&c| c != 0);
    if op == "trim_common" {
        return crop(g, mode as u8);
    }
    if op == "unique" {
        return Some(vec![colors.iter().map(|&c| c as u8).collect()])
            .filter(|v: &Grid| !v[0].is_empty());
    }
    if op == "majority_nonzero" {
        return Some(vec![vec![*colors.first()? as u8]]);
    }
    if op == "color_count" {
        return Some(vec![vec![colors.len() as u8]]);
    }
    if op == "count_pixels" {
        let k = w * h - n[0];
        return (k > 0 && k <= 30).then(|| vec![vec![1; k]]);
    }
    if matches!(op, "isolate_rare" | "isolate_frequent") {
        let c = if op == "isolate_rare" {
            *colors.last()?
        } else {
            *colors.first()?
        };
        let mut a = g.clone();
        for x in a.iter_mut().flatten() {
            if *x != c as u8 {
                *x = 0
            }
        }
        return crop(&a, 0);
    }
    if matches!(op, "row_hist" | "sorted_hist") {
        let width = n[*colors.first()?];
        if width > 30 {
            return None;
        }
        if op == "row_hist" {
            colors.sort()
        }
        return Some(
            colors
                .iter()
                .map(|&c| {
                    (0..width)
                        .map(|x| if x < n[c] { c as u8 } else { 0 })
                        .collect()
                })
                .collect(),
        );
    }
    if op.starts_with("tile_") || op == "remove_lines" || op == "separate" {
        let mut divider = None;
        for c in 0..10 {
            if n[c] == 0 {
                continue;
            }
            let rows = (0..h)
                .filter(|&y| g[y].iter().all(|&p| p == c as u8))
                .collect::<Vec<_>>();
            let cols = (0..w)
                .filter(|&x| g.iter().all(|r| r[x] == c as u8))
                .collect::<Vec<_>>();
            if rows.is_empty() && cols.is_empty() {
                continue;
            }
            if c != 0 || divider.is_none() {
                divider = Some((rows, cols));
            }
        }
        let (rows, cols) = divider?;
        let groups = |len, div: &[usize]| {
            let mut parts = vec![];
            let mut start = 0;
            for stop in div.iter().copied().chain(std::iter::once(len)) {
                if stop > start {
                    parts.push(start..stop)
                }
                start = stop + 1;
            }
            parts
        };
        let ys = groups(h, &rows);
        let xs = groups(w, &cols);
        if ys.is_empty() || xs.is_empty() {
            return None;
        }
        if op == "remove_lines" {
            let mut a = g.clone();
            a = a
                .into_iter()
                .enumerate()
                .filter(|(i, _)| !rows.contains(i))
                .map(|(_, r)| {
                    r.into_iter()
                        .enumerate()
                        .filter(|(i, _)| !cols.contains(i))
                        .map(|(_, v)| v)
                        .collect()
                })
                .collect();
            return Some(a);
        }
        if ys.len() * xs.len() < 2 {
            return None;
        }
        let mut tiles = vec![];
        let mut reduced = vec![];
        for yr in &ys {
            let mut row = vec![];
            for xr in &xs {
                let a: Grid = yr.clone().map(|y| g[y][xr.clone()].to_vec()).collect();
                let f = counts(&a);
                let occupied = xr.len() * yr.len() - f[0];
                let freq = (1..10)
                    .filter(|&c| f[c] > 0)
                    .max_by_key(|&c| f[c])
                    .unwrap_or(0);
                row.push(match op {
                    "tile_present" => (occupied > 0) as u8,
                    "tile_distinct" => f[1..].iter().filter(|&&v| v > 0).count() as u8,
                    "tile_count" => occupied.min(9) as u8,
                    _ => freq as u8,
                });
                tiles.push((a, occupied));
            }
            reduced.push(row)
        }
        match op {
            "tile_majority" | "tile_count" | "tile_present" | "tile_distinct" => {
                return Some(reduced)
            }
            "tile_sparse" => return tiles.into_iter().min_by_key(|t| t.1).map(|t| t.0),
            "tile_dense" => return tiles.into_iter().max_by_key(|t| t.1).map(|t| t.0),
            "tile_mode" | "tile_rare" => {
                let mut m = BTreeMap::new();
                for (a, _) in tiles {
                    *m.entry(a).or_insert(0usize) += 1
                }
                return m
                    .into_iter()
                    .min_by_key(|(_, k)| if op == "tile_rare" { *k } else { 901 - *k })
                    .map(|v| v.0);
            }
            _ => {}
        }
        let mut a = tiles[0].0.clone();
        if tiles
            .iter()
            .any(|t| t.0.len() != a.len() || t.0[0].len() != a[0].len())
        {
            return None;
        }
        for (y, r) in a.iter_mut().enumerate() {
            for (x, c) in r.iter_mut().enumerate() {
                let k = tiles.iter().filter(|t| t.0[y][x] != 0).count();
                *c = match op {
                    "tile_or" => (k > 0) as u8,
                    "tile_and" => (k == tiles.len()) as u8,
                    "tile_xor" => (k == 1) as u8,
                    "tile_background" => (k == 0) as u8,
                    _ => tiles
                        .iter()
                        .map(|t| t.0[y][x])
                        .find(|&c| c != 0)
                        .unwrap_or(0),
                }
            }
        }
        return Some(a);
    }
    let mut a = g.clone();
    match op {
        "square_mask" | "square_expand" => {
            if h * h > 30 || w * w > 30 {
                return None;
            }
            return Some(
                (0..h * h)
                    .map(|y| {
                        (0..w * w)
                            .map(|x| {
                                if op == "square_expand" {
                                    g[y / h][x / w]
                                } else if g[y % h][x % w] == 0 {
                                    0
                                } else {
                                    g[y / h][x / w]
                                }
                            })
                            .collect()
                    })
                    .collect(),
            );
        }
        "first_color" | "last_color" => {
            let mut values = g.iter().flatten().copied().filter(|&v| v != 0);
            return Some(vec![vec![if op == "first_color" {
                values.next()?
            } else {
                values.next_back()?
            }]]);
        }
        "period" => {
            for p in 1..=h {
                for q in 1..=w {
                    if p * q * 2 > h * w {
                        continue;
                    }
                    let mut tile = vec![vec![0; q]; p];
                    let mut ok = true;
                    for (y, r) in g.iter().enumerate() {
                        for (x, &c) in r.iter().enumerate() {
                            if c == 0 {
                                continue;
                            }
                            let v = &mut tile[y % p][x % q];
                            if *v != 0 && *v != c {
                                ok = false;
                                break;
                            }
                            *v = c
                        }
                        if !ok {
                            break;
                        }
                    }
                    if ok {
                        return Some(
                            (0..h)
                                .map(|y| (0..w).map(|x| tile[y % p][x % q]).collect())
                                .collect(),
                        );
                    }
                }
            }
            return None;
        }
        _ => {}
    }
    for y in 0..h {
        for x in 0..w {
            let c = g[y][x];
            let adjacent = y > 0
                && y + 1 < h
                && x > 0
                && x + 1 < w
                && [g[y - 1][x], g[y + 1][x], g[y][x - 1], g[y][x + 1]]
                    .iter()
                    .all(|&v| v == c);
            a[y][x] = match op {
                "outline" => {
                    if adjacent {
                        0
                    } else {
                        c
                    }
                }
                "interior" => {
                    if adjacent {
                        c
                    } else {
                        0
                    }
                }
                "stripe_h" => g[y].iter().copied().find(|&v| v != 0).unwrap_or(0),
                "stripe_v" => g.iter().map(|r| r[x]).find(|&v| v != 0).unwrap_or(0),
                "symmetry" if c == 0 => [g[h - 1 - y][x], g[y][w - 1 - x], g[h - 1 - y][w - 1 - x]]
                    .into_iter()
                    .find(|&v| v != 0)
                    .unwrap_or(0),
                "diag_symmetry" if c == 0 && h == w => [g[x][y], g[h - 1 - x][w - 1 - y]]
                    .into_iter()
                    .find(|&v| v != 0)
                    .unwrap_or(0),
                "complete" | "corners" if c == 0 => {
                    let mut z = 0;
                    for &k in &colors {
                        let in_row = g[y].contains(&(k as u8));
                        let in_col = g.iter().any(|r| r[x] == k as u8);
                        if in_row && in_col {
                            z = k as u8;
                            break;
                        }
                        if op == "complete"
                            && ((g[y][..x].contains(&(k as u8)) && g[y][x..].contains(&(k as u8)))
                                || (g[..y].iter().any(|r| r[x] == k as u8)
                                    && g[y..].iter().any(|r| r[x] == k as u8)))
                        {
                            z = k as u8;
                            break;
                        }
                    }
                    z
                }
                _ => c,
            }
        }
    }
    Some(a)
}
fn apply(g: &Grid, op: &str) -> Option<Grid> {
    if EXTRA.contains(&op) {
        return structural(g, op);
    }
    let (h, w) = (g.len(), g[0].len());
    let make = |a: usize, b: usize, f: &dyn Fn(usize, usize) -> u8| -> Option<Grid> {
        if a == 0 || b == 0 || a > 30 || b > 30 {
            return None;
        }
        Some((0..a).map(|y| (0..b).map(|x| f(y, x)).collect()).collect())
    };
    match op {
        "mirror_x" => make(h, w, &|y, x| g[y][w - 1 - x]),
        "mirror_y" => make(h, w, &|y, x| g[h - 1 - y][x]),
        "transpose" => make(w, h, &|y, x| g[x][y]),
        "rotate_90" => make(w, h, &|y, x| g[h - 1 - x][y]),
        "rotate_180" => make(h, w, &|y, x| g[h - 1 - y][w - 1 - x]),
        "rotate_270" => make(w, h, &|y, x| g[x][w - 1 - y]),
        "anti_transpose" => make(w, h, &|y, x| g[h - 1 - x][w - 1 - y]),
        "crop" => crop(g, 0),
        "largest" | "smallest" => objects(g, op == "largest"),
        "majority" | "minority" => {
            let n = counts(g);
            let k = (0..10).filter(|&i| n[i] > 0).min_by_key(|&i| {
                if op == "majority" {
                    901 - n[i]
                } else {
                    n[i]
                }
            })?;
            Some(vec![vec![k as u8]])
        }
        "compress" => {
            let mut a = g.clone();
            a.dedup();
            let cols = (0..w)
                .filter(|&x| x == 0 || a.iter().any(|r| r[x] != r[x - 1]))
                .collect::<Vec<_>>();
            make(a.len(), cols.len(), &|y, x| a[y][cols[x]])
        }
        "gravity" => {
            let mut a = vec![vec![0; w]; h];
            for x in 0..w {
                let mut i = h;
                for y in (0..h).rev() {
                    if g[y][x] != 0 {
                        i -= 1;
                        a[i][x] = g[y][x]
                    }
                }
            }
            Some(a)
        }
        "frame" => make(h.saturating_sub(2), w.saturating_sub(2), &|y, x| {
            g[y + 1][x + 1]
        }),
        "reflect_x" => make(h, 2 * w, &|y, x| g[y][x.min(2 * w - 1 - x)]),
        "reflect_y" => make(2 * h, w, &|y, x| g[y.min(2 * h - 1 - y)][x]),
        "self_mask" => make(h * h, w * w, &|y, x| {
            if g[y / h][x / w] == 0 {
                0
            } else {
                g[y % h][x % w]
            }
        }),
        "top" | "bottom" => make(h / 2, w, &|y, x| {
            g[y + if op == "top" { 0 } else { h - h / 2 }][x]
        }),
        "left" | "right" => make(h, w / 2, &|y, x| {
            g[y][x + if op == "left" { 0 } else { w - w / 2 }]
        }),
        "or" | "and" | "xor" | "nor" | "diff" if h / 2 == w || w / 2 == h => {
            let n = w.min(h);
            make(n, n, &|y, x| {
                let a = g[y][x] != 0;
                let b = g[y + h - n][x + w - n] != 0;
                (match op {
                    "or" => a || b,
                    "and" => a && b,
                    "xor" => a != b,
                    "nor" => !a && !b,
                    _ => a && !b,
                }) as u8
            })
        }
        "scale2" | "scale3" | "scale4" | "tile2" | "tile3" | "tile4" => {
            let n = op.as_bytes().last()? - b'0';
            let n = n as usize;
            make(h * n, w * n, &|y, x| {
                if op.starts_with("tile") {
                    g[y % h][x % w]
                } else {
                    g[y / n][x / n]
                }
            })
        }
        _ => None,
    }
}
const OPS: &[&str] = &[
    "mirror_x",
    "mirror_y",
    "transpose",
    "rotate_90",
    "rotate_180",
    "rotate_270",
    "anti_transpose",
    "crop",
    "largest",
    "smallest",
    "majority",
    "minority",
    "compress",
    "gravity",
    "frame",
    "reflect_x",
    "reflect_y",
    "self_mask",
    "top",
    "bottom",
    "left",
    "right",
    "or",
    "and",
    "xor",
    "nor",
    "diff",
    "scale2",
    "scale3",
    "scale4",
    "tile2",
    "tile3",
    "tile4",
];

fn simulate(g: &Grid, path: &[&str]) -> Option<Grid> {
    path.iter().try_fold(g.clone(), |v, op| apply(&v, op))
}
fn infer(inputs: &[Grid], targets: &[Grid], path: &[&str], palette: bool) -> Option<[u8; 10]> {
    let mut map = [10u8; 10];
    for (g, t) in inputs.iter().zip(targets) {
        let a = simulate(g, path)?;
        if a.len() != t.len() || a[0].len() != t[0].len() {
            return None;
        }
        for (&v, &z) in a.iter().flatten().zip(t.iter().flatten()) {
            let entry = &mut map[v as usize];
            if (!palette && v != z) || (*entry < 10 && *entry != z) {
                return None;
            }
            *entry = z;
        }
    }
    for (i, v) in map.iter_mut().enumerate() {
        if *v == 10 {
            *v = i as u8
        }
    }
    Some(map)
}
fn paint(mut a: Grid, map: &[u8; 10]) -> Grid {
    for v in a.iter_mut().flatten() {
        *v = map[*v as usize]
    }
    a
}

// Learn a local update rule only when every observed context is consistent.
fn local(xs: &[Grid], ys: &[Grid], test: &Grid, radius: usize) -> Option<(Grid, usize)> {
    let key = |g: &Grid, y: usize, x: usize| {
        let mut k = 0u64;
        for dy in -1isize..=1 {
            for dx in -1isize..=1 {
                if dx.unsigned_abs() + dy.unsigned_abs() > radius {
                    continue;
                }
                let c = g
                    .get(y.wrapping_add_signed(dy))
                    .and_then(|r| r.get(x.wrapping_add_signed(dx)))
                    .copied()
                    .unwrap_or(10);
                k = k * 11 + c as u64;
            }
        }
        k
    };
    let mut rules = BTreeMap::new();
    for (g, t) in xs.iter().zip(ys) {
        if g.len() != t.len() || g[0].len() != t[0].len() {
            return None;
        }
        for (y, row) in t.iter().enumerate() {
            for (x, &c) in row.iter().enumerate() {
                if rules.insert(key(g, y, x), c).is_some_and(|old| old != c) {
                    return None;
                }
            }
        }
    }
    let mut out = test.clone();
    let mut novel = 0;
    for (y, r) in out.iter_mut().enumerate() {
        for (x, v) in r.iter_mut().enumerate() {
            if let Some(c) = rules.get(&key(test, y, x)) {
                *v = *c
            } else {
                novel += 1
            }
        }
    }
    Some((out, novel))
}
// Fit a compact rule over spatial relations rather than memorising full patches.
fn features(g: &Grid, y: usize, x: usize) -> Vec<u8> {
    let (h, w) = (g.len(), g[0].len());
    let mut near = [0; 8];
    let mut ray = [0; 8];
    for (i, (dy, dx)) in [
        (0isize, 1isize),
        (0, -1),
        (1, 0),
        (-1, 0),
        (1, 1),
        (-1, -1),
        (1, -1),
        (-1, 1),
    ]
    .into_iter()
    .enumerate()
    {
        for k in 1..=30 {
            let Some(c) = g
                .get(y.wrapping_add_signed(k * dy))
                .and_then(|r| r.get(x.wrapping_add_signed(k * dx)))
            else {
                break;
            };
            if k == 1 {
                near[i] = *c
            }
            if *c != 0 {
                ray[i] = *c;
                break;
            }
        }
    }
    let mut v = vec![
        g[y][x],
        g[y][w - 1 - x],
        g[h - 1 - y][x],
        g[h - 1 - y][w - 1 - x],
    ];
    for row in [near, ray] {
        for section in [&row[..2], &row[2..4], &row[..4], &row[4..], &row[..]] {
            v.push(section.iter().filter(|c| **c != 0).count() as u8);
            v.push(*section.iter().max().unwrap());
            v.push(
                section
                    .chunks_exact(2)
                    .find(|p| p[0] != 0 && p[0] == p[1])
                    .map_or(0, |p| p[0]),
            );
        }
        v.extend(row);
    }
    v.extend([
        (y == 0 || y + 1 == h) as u8,
        (x == 0 || x + 1 == w) as u8,
        (x % 2) as u8,
        (y % 2) as u8,
        ((x + y) % 2) as u8,
    ]);
    v
}
// Connected components include holes. Each cell gets relative features rather
// than a position tied to one demonstration.
fn relational(g: &Grid) -> Vec<Vec<u8>> {
    let (h, w) = (g.len(), g[0].len());
    let mut rows = Vec::new();
    for y in 0..h {
        for x in 0..w {
            rows.push(features(g, y, x));
        }
    }
    let mut visited = vec![false; h * w];
    let cap = |v: usize| v.min(9) as u8;
    for start in 0..h * w {
        if visited[start] {
            continue;
        }
        let color = g[start / w][start % w];
        let mut q = vec![start];
        visited[start] = true;
        let (mut y0, mut y1, mut x0, mut x1) = (h, 0, w, 0);
        let mut i = 0;
        while i < q.len() {
            let (y, x) = (q[i] / w, q[i] % w);
            i += 1;
            y0 = y0.min(y);
            y1 = y1.max(y);
            x0 = x0.min(x);
            x1 = x1.max(x);
            for (a, b) in [
                (y.wrapping_sub(1), x),
                (y + 1, x),
                (y, x.wrapping_sub(1)),
                (y, x + 1),
            ] {
                if a < h && b < w && !visited[a * w + b] && g[a][b] == color {
                    visited[a * w + b] = true;
                    q.push(a * w + b)
                }
            }
        }
        for &p in &q {
            let (y, x) = (p / w, p % w);
            rows[p].extend([
                cap(q.len()),
                cap(y1 - y0),
                cap(x1 - x0),
                cap(y - y0),
                cap(y1 - y),
                cap(x - x0),
                cap(x1 - x),
                (y0 == 0 || x0 == 0 || y1 + 1 == h || x1 + 1 == w) as u8,
                (q.len() == (y1 - y0 + 1) * (x1 - x0 + 1)) as u8,
                (2 * y == y1 + y0) as u8,
                (2 * x == x1 + x0) as u8,
                (2 * x == w - 1) as u8,
                (2 * y == h - 1) as u8,
                cap(g[y].iter().filter(|&&c| c != 0).count()),
                cap(g.iter().filter(|r| r[x] != 0).count()),
            ]);
        }
    }
    rows
}
// A small decision tree may branch on a different relation in each region.
// Only accept a tree with zero conflicts on every demonstration.
enum Rule {
    Color(u8),
    Split(usize, Vec<Option<Rule>>),
}
impl Rule {
    fn fit(rows: &[&(Vec<u8>, u8)], depth: usize) -> Option<Self> {
        let first = rows.first()?.1;
        if rows.iter().all(|r| r.1 == first) {
            return Some(Self::Color(first));
        }
        if depth == 0 {
            return None;
        }
        let mut best = None;
        let mut loss = f64::INFINITY;
        for i in 0..rows[0].0.len() {
            let mut hist = [[0usize; 10]; 10];
            for r in rows {
                hist[r.0[i] as usize][r.1 as usize] += 1
            }
            let mut groups = 0;
            let mut score = 0.;
            for bin in hist {
                let n = bin.iter().sum::<usize>();
                if n == 0 {
                    continue;
                }
                groups += 1;
                score += n as f64 - bin.iter().map(|k| k * k).sum::<usize>() as f64 / n as f64;
            }
            score += groups as f64 * 0.05;
            if groups > 1 && score < loss {
                best = Some(i);
                loss = score
            }
        }
        let i = best?;
        let mut children = Vec::new();
        for k in 0..10 {
            let part = rows
                .iter()
                .copied()
                .filter(|r| r.0[i] == k)
                .collect::<Vec<_>>();
            children.push(if part.is_empty() {
                None
            } else {
                Some(Self::fit(&part, depth - 1)?)
            })
        }
        Some(Self::Split(i, children))
    }
    fn predict(&self, a: &[u8]) -> Option<u8> {
        match self {
            Self::Color(c) => Some(*c),
            Self::Split(i, b) => b[a[*i] as usize].as_ref()?.predict(a),
        }
    }
    fn size(&self) -> usize {
        match self {
            Self::Color(_) => 1,
            Self::Split(_, b) => 1 + b.iter().flatten().map(Self::size).sum::<usize>(),
        }
    }
}
fn tree(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<(Grid, usize, usize)> {
    let mut rows = Vec::new();
    for (g, t) in xs.iter().zip(ys) {
        if g.len() != t.len() || g[0].len() != t[0].len() {
            return None;
        }
        rows.extend(relational(g).into_iter().zip(t.iter().flatten().copied()))
    }
    let model = Rule::fit(&rows.iter().collect::<Vec<_>>(), 6)?;
    let mut out = test.clone();
    let mut novel = 0;
    for (v, a) in out.iter_mut().flatten().zip(relational(test)) {
        if let Some(c) = model.predict(&a) {
            *v = c
        } else {
            novel += 1
        }
    }
    Some((out, model.size(), novel))
}
fn spatial(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<(Grid, usize, usize)> {
    if xs
        .iter()
        .zip(ys)
        .any(|(g, t)| g.len() != t.len() || g[0].len() != t[0].len())
    {
        return None;
    }
    let mut rows = Vec::new();
    for (g, t) in xs.iter().zip(ys) {
        rows.extend(relational(g).into_iter().zip(t.iter().flatten().copied()));
    }
    let inputs = relational(test);
    let n = rows[0].0.len();
    let mut best = None;
    let mut cost = usize::MAX;
    for i in 0..n {
        for j in i..n {
            let key = |a: &[u8]| a[0] as usize * 100 + a[i] as usize * 10 + a[j] as usize;
            let mut table = [10u8; 1000];
            let mut size = 0;
            if !rows.iter().all(|(a, c)| {
                let entry = &mut table[key(a)];
                if *entry == 10 {
                    *entry = *c;
                    size += 1
                }
                *entry == *c
            }) {
                continue;
            }
            let complexity = size + if i == 0 || i == j { 0 } else { 3 };
            if complexity >= cost {
                continue;
            }
            let mut out = test.clone();
            for (y, r) in out.iter_mut().enumerate() {
                for (x, v) in r.iter_mut().enumerate() {
                    let z = table[key(&inputs[y * test[0].len() + x])];
                    if z != 10 {
                        *v = z
                    }
                }
            }
            cost = complexity;
            best = Some((out, i, j));
        }
    }
    best
}
// Learn a block rewrite system across examples of different sizes. A source
// tile may map to a larger or smaller patch, including a single pixel.
// Search for an occluder and a repeating or reflected background, using
// visible evidence only. Missing values must be supported by another cell.
fn restore(g: &Grid, method: usize, region: bool) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let n = counts(g);
    let mut best = None;
    let mut cost = usize::MAX;
    for mask in 0..10 {
        if n[mask] == 0 || n[mask] > h * w / 2 {
            continue;
        }
        let color = mask as u8;
        let mut a = g.clone();
        let mut top = h;
        let mut left = w;
        let mut bottom = 0;
        let mut right = 0;
        for y in 0..h {
            for x in 0..w {
                if g[y][x] == color {
                    top = top.min(y);
                    left = left.min(x);
                    bottom = bottom.max(y);
                    right = right.max(x)
                }
            }
        }
        let finish = |grid: Grid| {
            if region {
                grid[top..=bottom]
                    .iter()
                    .map(|r| r[left..=right].to_vec())
                    .collect::<Grid>()
            } else {
                grid
            }
        };
        if method == 0 {
            for p in 1..=h {
                for q in 1..=w {
                    // Equal periods can explain several occluders. Prefer the
                    // hypothesis that replaces fewer observed cells.
                    let complexity = p * q * (h * w + 1) + n[mask];
                    if complexity >= cost || p * q * 2 > h * w {
                        continue;
                    }
                    let mut tile = vec![vec![10; q]; p];
                    let mut valid = true;
                    for (y, r) in g.iter().enumerate() {
                        for (x, &c) in r.iter().enumerate() {
                            if c == color {
                                continue;
                            }
                            let v = &mut tile[y % p][x % q];
                            if *v != 10 && *v != c {
                                valid = false;
                                break;
                            }
                            *v = c
                        }
                        if !valid {
                            break;
                        }
                    }
                    if valid && !tile.iter().flatten().any(|&c| c == 10) {
                        cost = complexity;
                        best = Some(finish(
                            (0..h)
                                .map(|y| (0..w).map(|x| tile[y % p][x % q]).collect())
                                .collect(),
                        ));
                    }
                }
            }
        } else {
            let mut valid = true;
            for (y, r) in a.iter_mut().enumerate() {
                for (x, c) in r.iter_mut().enumerate() {
                    let mut partners = vec![];
                    if method == 1 || method == 2 {
                        partners.push(g[h - 1 - y][x]);
                    }
                    if method == 1 || method == 3 {
                        partners.push(g[y][w - 1 - x]);
                    }
                    if method == 1 || method == 4 {
                        partners.push(g[h - 1 - y][w - 1 - x]);
                    }
                    if method == 5 && h == w {
                        partners.push(g[x][y]);
                        partners.push(g[w - x - 1][h - y - 1]);
                    }
                    for v in partners {
                        if v == color {
                            continue;
                        }
                        if *c != color && *c != v {
                            valid = false;
                            break;
                        }
                        *c = v
                    }
                    if *c == color {
                        valid = false;
                        break;
                    }
                }
                if !valid {
                    break;
                }
            }
            if valid && n[mask] < cost {
                cost = n[mask];
                best = Some(finish(a))
            }
        }
    }
    best
}
fn select_shape(g: &Grid, kind: usize, metric: usize) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut labels = vec![usize::MAX; h * w];
    let mut parts = vec![];
    for start in 0..h * w {
        if g[start / w][start % w] == 0 || labels[start] != usize::MAX {
            continue;
        }
        let color = g[start / w][start % w];
        let mut q = vec![start];
        labels[start] = parts.len();
        let (mut lo, mut left, mut hi, mut right) = (h, w, 0, 0);
        let mut i = 0;
        while i < q.len() {
            let (y, x) = (q[i] / w, q[i] % w);
            i += 1;
            lo = lo.min(y);
            hi = hi.max(y);
            left = left.min(x);
            right = right.max(x);
            for a in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                for b in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                    if kind % 2 == 0 && a != y && b != x {
                        continue;
                    }
                    if labels[a * w + b] == usize::MAX
                        && g[a][b] != 0
                        && (kind < 2 || g[a][b] == color)
                    {
                        labels[a * w + b] = parts.len();
                        q.push(a * w + b)
                    }
                }
            }
        }
        let area = (hi - lo + 1) * (right - left + 1);
        let palette = q
            .iter()
            .map(|&p| g[p / w][p % w])
            .collect::<BTreeSet<_>>()
            .len();
        let rank = match metric {
            0 => q.len(),
            1 => 901 - q.len(),
            2 => area,
            3 => area - q.len(),
            4 => palette,
            5 => hi - lo,
            6 => right - left,
            7 => 901 - area,
            _ => 0,
        };
        parts.push((rank, lo, left, hi, right));
    }
    if parts.is_empty() {
        return None;
    }
    let (id, &(_, top, x0, bottom, x1)) = parts.iter().enumerate().max_by_key(|(_, p)| p.0)?;
    let mut patch = g[top..=bottom]
        .iter()
        .map(|r| r[x0..=x1].to_vec())
        .collect::<Grid>();
    if kind < 2 {
        for (y, r) in patch.iter_mut().enumerate() {
            for (x, c) in r.iter_mut().enumerate() {
                if labels[(y + top) * w + x + x0] != id {
                    *c = 0
                }
            }
        }
    }
    Some(patch)
}
fn regions(xs: &[Grid], ys: &[Grid], test: &Grid) -> Vec<(String, Grid)> {
    let mut fits = vec![];
    for m in 0..12 {
        if xs
            .iter()
            .zip(ys)
            .all(|(x, y)| restore(x, m / 2, m % 2 == 1).as_ref() == Some(y))
        {
            if let Some(v) = restore(test, m / 2, m % 2 == 1) {
                fits.push((format!("repair_{m}"), v))
            }
        }
    }
    if xs
        .iter()
        .zip(ys)
        .any(|(x, y)| x.len() < y.len() || x[0].len() < y[0].len())
    {
        return fits;
    }
    if xs
        .iter()
        .zip(ys)
        .all(|(x, y)| x.len() == y.len() && x[0].len() == y[0].len())
    {
        return fits;
    }
    for kind in 0..4 {
        for metric in 0..8 {
            let Some(crops) = xs
                .iter()
                .map(|x| select_shape(x, kind, metric))
                .collect::<Option<Vec<_>>>()
            else {
                continue;
            };
            for op in [
                "identity",
                "frame",
                "mirror_x",
                "mirror_y",
                "transpose",
                "rotate_90",
                "rotate_180",
                "rotate_270",
                "compress",
                "outline",
            ] {
                let path = if op == "identity" { vec![] } else { vec![op] };
                if let Some(map) = infer(&crops, ys, &path, true) {
                    if let Some(pred) =
                        select_shape(test, kind, metric).and_then(|v| simulate(&v, &path))
                    {
                        fits.push((format!("component_{kind}_{metric}_{op}"), paint(pred, &map)));
                    }
                }
            }
        }
    }
    fits
}
fn patches(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    let mut table = BTreeMap::<Grid, Grid>::new();
    let mut dims = None;
    for (g, t) in xs.iter().zip(ys) {
        let (h, w, a, b) = (g.len(), g[0].len(), t.len(), t[0].len());
        if h % a.min(h) != 0 || a % a.min(h) != 0 || w % b.min(w) != 0 || b % b.min(w) != 0 {
            return None;
        }
        let (sy, sx, dy, dx) = (h / a.min(h), w / b.min(w), a / a.min(h), b / b.min(w));
        if dims
            .replace((sy, sx, dy, dx))
            .is_some_and(|prev| prev != (sy, sx, dy, dx))
        {
            return None;
        }
        for y in 0..h / sy {
            for x in 0..w / sx {
                let patch = |grid: &Grid, p: usize, q: usize| {
                    grid[y * p..y * p + p]
                        .iter()
                        .map(|r| r[x * q..x * q + q].to_vec())
                        .collect::<Grid>()
                };
                let key = patch(g, sy, sx);
                let value = patch(t, dy, dx);
                if let Some(prev) = table.insert(key, value.clone()) {
                    if prev != value {
                        return None;
                    }
                }
            }
        }
    }
    let (sy, sx, dy, dx) = dims?;
    let (h, w) = (test.len(), test[0].len());
    if h % sy != 0 || w % sx != 0 || h / sy * dy > 30 || w / sx * dx > 30 {
        return None;
    }
    let mut out = vec![vec![0; w / sx * dx]; h / sy * dy];
    for y in 0..h / sy {
        for x in 0..w / sx {
            let key = test[y * sy..y * sy + sy]
                .iter()
                .map(|r| r[x * sx..x * sx + sx].to_vec())
                .collect::<Grid>();
            let v = table.get(&key)?;
            for i in 0..dy {
                out[y * dy + i][x * dx..x * dx + dx].copy_from_slice(&v[i]);
            }
        }
    }
    Some(out)
}

// A test case may use a novel palette. Normalise foreground by frequency,
// preserving background zero, and transform back only when every color exists.
fn normalize(g: &Grid) -> ([u8; 10], [u8; 10]) {
    let n = counts(g);
    let mut keys = (1..10).filter(|&i| n[i] != 0).collect::<Vec<_>>();
    keys.sort_by_key(|&i| std::cmp::Reverse(n[i]));
    let (mut forward, mut backward) = ([10; 10], [10; 10]);
    forward[0] = 0;
    backward[0] = 0;
    for (i, c) in keys.into_iter().enumerate() {
        forward[c] = 1 + i as u8;
        backward[i + 1] = c as u8
    }
    (forward, backward)
}
fn palette_tree(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    let (mut a, mut b) = (vec![], vec![]);
    for (g, t) in xs.iter().zip(ys) {
        let (f, _) = normalize(g);
        if t.iter().flatten().any(|&c| f[c as usize] == 10) {
            return None;
        }
        a.push(paint(g.clone(), &f));
        b.push(paint(t.clone(), &f));
    }
    let (f, r) = normalize(test);
    let v = tree(&a, &b, &paint(test.clone(), &f))?.0;
    if v.iter().flatten().any(|&c| r[c as usize] == 10) {
        return None;
    }
    Some(paint(v, &r))
}
fn augmented(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    if xs
        .iter()
        .zip(ys)
        .any(|(g, t)| g.len() != t.len() || g[0].len() != t[0].len())
    {
        return None;
    }
    let mut a = xs.to_vec();
    let mut b = ys.to_vec();
    for op in ["mirror_x", "mirror_y", "transpose", "rotate_180"] {
        for (g, t) in xs.iter().zip(ys) {
            a.push(apply(g, op)?);
            b.push(apply(t, op)?);
        }
    }
    tree(&a, &b, test).map(|v| v.0)
}
// Approximate only. Infer likely canvas dimensions, then draw the plurality
// color conditioned on source cell, relative position and edge membership.
fn estimate(xs: &[Grid], ys: &[Grid], test: &Grid, variant: usize) -> Grid {
    let size = |g: &Grid, axis: usize| if axis == 0 { g.len() } else { g[0].len() };
    let axis = |i| {
        let n = size(test, i) as i32;
        let pairs = xs
            .iter()
            .zip(ys)
            .map(|(a, b)| (size(a, i) as i32, size(b, i) as i32))
            .collect::<Vec<_>>();
        if pairs.iter().all(|(a, b)| a == b) {
            return n as usize;
        }
        if pairs.iter().all(|(_, b)| *b == pairs[0].1) {
            return pairs[0].1 as usize;
        }
        let (x, y) = pairs[0];
        if pairs.iter().all(|(a, b)| a * y == b * x) {
            return (n * y / x).clamp(1, 30) as usize;
        }
        if pairs.iter().all(|(a, b)| a - b == x - y) {
            return (n + y - x).clamp(1, 30) as usize;
        }
        pairs.iter().min_by_key(|(a, _)| (n - a).abs()).unwrap().1 as usize
    };
    let (h, w) = (axis(0), axis(1));
    let mut out = vec![vec![0; w]; h];
    let mut bins = BTreeMap::<(u8, u8, u8), [usize; 10]>::new();
    let key = |g: &Grid, y: usize, x: usize, h: usize, w: usize| {
        let color = g[y * g.len() / h][x * g[0].len() / w];
        let bucket = |k: usize, n: usize| {
            if variant == 0 {
                (k * 9 / n) as u8
            } else if variant == 1 {
                ((k == 0) as u8) + 2 * ((k + 1 == n) as u8)
            } else {
                0
            }
        };
        (color, bucket(y, h), bucket(x, w))
    };
    for (g, t) in xs.iter().zip(ys) {
        for (y, row) in t.iter().enumerate() {
            for (x, &c) in row.iter().enumerate() {
                bins.entry(key(g, y, x, t.len(), row.len())).or_default()[c as usize] += 1;
            }
        }
    }
    for (y, r) in out.iter_mut().enumerate() {
        for (x, c) in r.iter_mut().enumerate() {
            let k = key(test, y, x, h, w);
            *c = bins.get(&k).map_or(k.0, |row| {
                (0..10)
                    .max_by_key(|&v| (row[v], v == k.0 as usize))
                    .unwrap() as u8
            });
        }
    }
    out
}
fn replay(name: &str, xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    match name {
        "patches" => patches(xs, ys, test),
        "palette_tree" => palette_tree(xs, ys, test),
        "augmented" => augmented(xs, ys, test),
        "relation_tree" => tree(xs, ys, test).map(|v| v.0),
        "relative_placement" => placement::infer(xs, ys, test),
        "spatial_rule" => spatial(xs, ys, test).map(|v| v.0),
        _ => None,
    }
}
// Try a latent color as an anchor. Use its bounding box, or remove the
// anchor and retain the remaining objects; reject hypotheses inconsistent
// with even one demonstration.
fn relative(g: &Grid, color: u8, op: usize) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let (mut y0, mut x0, mut y1, mut x1) = (h, w, 0, 0);
    for (y, r) in g.iter().enumerate() {
        for (x, &c) in r.iter().enumerate() {
            if c == color {
                y0 = y0.min(y);
                y1 = y1.max(y);
                x0 = x0.min(x);
                x1 = x1.max(x);
            }
        }
    }
    if y0 == h {
        return None;
    }
    let mut a = g.clone();
    if op == 0 {
        return Some(g[y0..=y1].iter().map(|r| r[x0..=x1].to_vec()).collect());
    }
    if op == 1 {
        if y1 <= y0 + 1 || x1 <= x0 + 1 {
            return None;
        }
        return Some(
            g[y0 + 1..y1]
                .iter()
                .map(|r| r[x0 + 1..x1].to_vec())
                .collect(),
        );
    }
    for (y, row) in a.iter_mut().enumerate() {
        for (x, c) in row.iter_mut().enumerate() {
            let inside = (y0..=y1).contains(&y) && (x0..=x1).contains(&x);
            *c = match op {
                2 | 3 if *c == color => 0,
                4 if *c != color => 0,
                5 if inside && *c == 0 => color,
                6 if inside && (y == y0 || y == y1 || x == x0 || x == x1) => color,
                7 if *c == 0 && (g[y].contains(&color) || g.iter().any(|r| r[x] == color)) => color,
                8 if inside
                    && *c == 0
                    && (g[y].contains(&color) || g.iter().any(|r| r[x] == color)) =>
                {
                    color
                }
                9 if !inside => 0,
                _ => *c,
            }
        }
    }
    if op == 3 || op == 4 {
        crop(&a, 0)
    } else {
        Some(a)
    }
}
fn anchored(xs: &[Grid], ys: &[Grid], test: &Grid) -> Vec<(String, Grid)> {
    let mut result = Vec::new();
    let n = counts(test);
    for c in 0..10 {
        if n[c] == 0 {
            continue;
        }
        for op in 0..10 {
            let mut demos = vec![];
            for (g, t) in xs.iter().zip(ys) {
                let Some(v) = relative(g, c as u8, op) else {
                    break;
                };
                if v.len() != t.len() || v[0].len() != t[0].len() {
                    break;
                }
                demos.push(v);
            }
            if demos.len() == xs.len() {
                if let Some(map) = infer(&demos, ys, &[], true) {
                    if let Some(z) = relative(test, c as u8, op) {
                        result.push((format!("anchor_{c}_{op}"), paint(z, &map)))
                    }
                }
            }
        }
    }
    result
}
// Factor a size-changing task into a geometric projection plus a learned
// pixel rule. Only consider projections with the right demonstration shapes.
fn projected(xs: &[Grid], ys: &[Grid], test: &Grid) -> Vec<(String, Grid)> {
    if xs
        .iter()
        .zip(ys)
        .all(|(a, b)| a.len() == b.len() && a[0].len() == b[0].len())
    {
        return vec![];
    }
    let mut outputs = Vec::new();
    for op in [
        "crop",
        "largest",
        "frame",
        "left",
        "right",
        "top",
        "bottom",
        "scale2",
        "scale3",
        "tile2",
        "tile3",
        "compress",
        "trim_common",
        "remove_lines",
        "tile_majority",
        "tile_count",
        "tile_or",
        "reflect_x",
        "reflect_y",
        "transpose",
    ] {
        let Some(demos) = xs.iter().map(|g| apply(g, op)).collect::<Option<Vec<_>>>() else {
            continue;
        };
        if demos
            .iter()
            .zip(ys)
            .any(|(a, b)| a.len() != b.len() || a[0].len() != b[0].len())
        {
            continue;
        }
        let Some(z) = apply(test, op) else { continue };
        if let Some((v, _, _)) = tree(&demos, ys, &z) {
            outputs.push((format!("{op}_then_tree"), v))
        }
        if let Some(v) = palette_tree(&demos, ys, &z) {
            outputs.push((format!("{op}_then_palette_tree"), v))
        }
    }
    outputs
}
// Fit alternate explanations of the residuals rather than the whole target.
fn residual(xs: &[Grid], ys: &[Grid], test: &Grid, mode: usize) -> Option<Grid> {
    let mut rows = vec![];
    for (g, t) in xs.iter().zip(ys) {
        if g.len() != t.len() || g[0].len() != t[0].len() {
            return None;
        }
        for (a, &y) in relational(g).into_iter().zip(t.iter().flatten()) {
            let v = match mode {
                0 => (10 + y - a[0]) % 10,
                1 => y ^ a[0],
                _ => y,
            };
            if v > 9 {
                return None;
            }
            rows.push((a, v))
        }
    }
    let rule = Rule::fit(&rows.iter().collect::<Vec<_>>(), 9)?;
    let mut out = test.clone();
    for (c, a) in out.iter_mut().flatten().zip(relational(test)) {
        if let Some(k) = rule.predict(&a) {
            *c = match mode {
                0 => (*c + k) % 10,
                1 => *c ^ k,
                _ => k,
            };
            if *c > 9 {
                return None;
            }
        }
    }
    Some(out)
}
// Learn whether each role is present after the change, sharing one
// relation classifier across all foreground colors, including novel ones.
fn layers(xs: &[Grid], ys: &[Grid], test: &Grid, hide: bool) -> Option<Grid> {
    let mask = |g: &Grid, k: u8| {
        g.iter()
            .map(|r| {
                r.iter()
                    .map(|&v| {
                        if v == k {
                            1
                        } else if v == 0 || hide {
                            0
                        } else {
                            2
                        }
                    })
                    .collect()
            })
            .collect::<Grid>()
    };
    let mut rows = vec![];
    for (g, t) in xs.iter().zip(ys) {
        if g.len() != t.len() || g[0].len() != t[0].len() {
            return None;
        }
        let n = counts(g);
        let m = counts(t);
        for k in 1..10 {
            if n[k] == 0 {
                if m[k] > 0 {
                    return None;
                }
                continue;
            }
            if rows.len() + g.len() * g[0].len() > 15000 {
                return None;
            }
            rows.extend(
                relational(&mask(g, k as u8))
                    .into_iter()
                    .zip(t.iter().flatten().map(|&v| (v == k as u8) as u8)),
            );
        }
    }
    if rows.is_empty() {
        return None;
    }
    let model = Rule::fit(&rows.iter().collect::<Vec<_>>(), 7)?;
    let mut out = vec![vec![0; test[0].len()]; test.len()];
    for (k, &n) in counts(test).iter().enumerate().skip(1) {
        if n == 0 {
            continue;
        }
        for (v, a) in out
            .iter_mut()
            .flatten()
            .zip(relational(&mask(test, k as u8)))
        {
            if model.predict(&a).unwrap_or((a[0] == 1) as u8) == 1 {
                if *v != 0 {
                    return None;
                }
                *v = k as u8;
            }
        }
    }
    Some(out)
}
// Identify a recurring motif by its full object mask, independent of position.
// A different local context can disambiguate the same color.
fn stamps(xs: &[Grid], ys: &[Grid], test: &Grid, radius: isize) -> Option<Grid> {
    let neighborhood = |g: &Grid, y: usize, x: usize| {
        let mut key = Vec::new();
        for i in -radius..=radius {
            for j in -radius..=radius {
                key.push(
                    g.get(y.wrapping_add_signed(i))
                        .and_then(|r| r.get(x.wrapping_add_signed(j)))
                        .copied()
                        .unwrap_or(0),
                );
            }
        }
        key
    };
    let mut learned = BTreeMap::new();
    for (g, t) in xs.iter().zip(ys) {
        if g.len() != t.len() || g[0].len() != t[0].len() {
            return None;
        }
        for (y, r) in t.iter().enumerate() {
            for (x, &c) in r.iter().enumerate() {
                if learned
                    .insert(neighborhood(g, y, x), c)
                    .is_some_and(|old| old != c)
                {
                    return None;
                }
            }
        }
    }
    let mut out = test.clone();
    for (y, r) in out.iter_mut().enumerate() {
        for (x, v) in r.iter_mut().enumerate() {
            if let Some(c) = learned.get(&neighborhood(test, y, x)) {
                *v = *c
            }
        }
    }
    Some(out)
}
// Normalize role colors independently per example. Reserve the labels that
// appear in every output so a new input color cannot capture a fixed paint.
fn roles(xs: &[Grid], ys: &[Grid], test: &Grid, mode: usize) -> Option<Grid> {
    let mut fixed = [false; 10];
    fixed[0] = true;
    for c in 1..10 {
        fixed[c] = ys.iter().all(|t| t.iter().flatten().any(|&v| v == c as u8))
            || xs
                .iter()
                .zip(ys)
                .any(|(g, t)| counts(g)[c] == 0 && counts(t)[c] > 0);
    }
    let translate = |g: &Grid| {
        let n = counts(g);
        let mut colors = (1..10)
            .filter(|&i| !fixed[i] && n[i] > 0)
            .collect::<Vec<_>>();
        if mode % 2 == 0 {
            colors.sort_by_key(|&i| std::cmp::Reverse(n[i]))
        } else {
            colors.sort_by_key(|&i| g.iter().flatten().position(|&v| v == i as u8))
        }
        let mut f = [10; 10];
        let mut r = [10; 10];
        for i in 0..10 {
            if fixed[i] {
                f[i] = i as u8;
                r[i] = i as u8
            }
        }
        for (c, k) in colors.into_iter().zip((1..10).filter(|&i| !fixed[i])) {
            f[c] = k as u8;
            r[k] = c as u8
        }
        (f, r)
    };
    let (mut a, mut b) = (vec![], vec![]);
    for (g, t) in xs.iter().zip(ys) {
        let (f, _) = translate(g);
        a.push(paint(g.clone(), &f));
        b.push(paint(t.clone(), &f));
    }
    let (f, r) = translate(test);
    let input = paint(test.clone(), &f);
    let z = if mode < 2 {
        tree(&a, &b, &input)?.0
    } else {
        residual(&a, &b, &input, 0)?
    };
    let out = paint(z, &r);
    out.iter().flatten().all(|&v| v < 10).then_some(out)
}
// Infer repeated object translations from demonstrations. Empty locations
// provide negative evidence against spurious shifts and reflections.
fn shifts(xs: &[Grid], ys: &[Grid], test: &Grid, keep: bool) -> Option<Grid> {
    if xs
        .iter()
        .zip(ys)
        .any(|(a, b)| a.len() != b.len() || a[0].len() != b[0].len())
    {
        return None;
    }
    let mut accepted = vec![];
    for dy in -8isize..=8 {
        for dx in -8isize..=8 {
            if dx == 0 && dy == 0 {
                continue;
            }
            let mut support = 0;
            if xs.iter().zip(ys).all(|(a, b)| {
                for (y, row) in a.iter().enumerate() {
                    for (x, &c) in row.iter().enumerate() {
                        if c == 0 {
                            continue;
                        }
                        let i = y.wrapping_add_signed(dy);
                        let j = x.wrapping_add_signed(dx);
                        if i >= a.len() || j >= row.len() || (keep && a[i][j] != 0) {
                            continue;
                        }
                        if b[i][j] != c {
                            return false;
                        }
                        support += 1;
                    }
                }
                true
            }) && support >= 2
            {
                accepted.push((dy, dx))
            }
        }
    }
    if accepted.is_empty() || accepted.len() > 40 {
        return None;
    }
    let transform = |a: &Grid| {
        let mut out = if keep {
            a.clone()
        } else {
            vec![vec![0; a[0].len()]; a.len()]
        };
        for &(dy, dx) in &accepted {
            for (y, row) in a.iter().enumerate() {
                for (x, &c) in row.iter().enumerate() {
                    if c != 0 {
                        if let Some(v) = out
                            .get_mut(y.wrapping_add_signed(dy))
                            .and_then(|r| r.get_mut(x.wrapping_add_signed(dx)))
                        {
                            if *v == 0 {
                                *v = c
                            }
                        }
                    }
                }
            }
        }
        out
    };
    xs.iter()
        .zip(ys)
        .all(|(a, b)| transform(a) == *b)
        .then(|| transform(test))
}
fn expand(xs: &[Grid], ys: &[Grid], test: &Grid) -> Vec<(&'static str, Grid)> {
    let mut pool = vec![];
    for mode in 0..4 {
        if let Some(g) = roles(xs, ys, test, mode) {
            pool.push(("role_mapping", g))
        }
    }
    for keep in [true, false] {
        if let Some(g) = shifts(xs, ys, test, keep) {
            pool.push(("translations", g))
        }
    }
    for hide in [true, false] {
        if let Some(g) = layers(xs, ys, test, hide) {
            pool.push(("shared_masks", g))
        }
    }
    for radius in [1, 2] {
        if let Some(g) = stamps(xs, ys, test, radius) {
            pool.push(("stamp", g))
        }
    }
    for i in 0..3 {
        if let Some(g) = residual(xs, ys, test, i) {
            pool.push(("residual", g))
        }
    }
    for op in [
        "mirror_x",
        "mirror_y",
        "transpose",
        "rotate_90",
        "rotate_180",
        "rotate_270",
        "anti_transpose",
    ] {
        let rotate = |items: &[Grid]| {
            items
                .iter()
                .filter_map(|g| apply(g, op))
                .collect::<Vec<_>>()
        };
        let a = rotate(xs);
        let b = rotate(ys);
        let Some(t) = apply(test, op) else { continue };
        let inv = match op {
            "rotate_90" => "rotate_270",
            "rotate_270" => "rotate_90",
            _ => op,
        };
        if let Some((g, _, _)) = tree(&a, &b, &t) {
            if let Some(v) = apply(&g, inv) {
                pool.push(("rotated_tree", v))
            }
        }
        if let Some(g) = palette_tree(&a, &b, &t) {
            if let Some(v) = apply(&g, inv) {
                pool.push(("rotated_palette", v))
            }
        }
    }
    // Learn a panel overlay, with unknown panel orientation, offsets and colors.
    let h = ys[0].len();
    let w = ys[0][0].len();
    if ys.iter().all(|y| y.len() == h && y[0].len() == w)
        && xs
            .iter()
            .all(|x| x.len() >= h && x[0].len() >= w && (x.len() >= 2 * h || x[0].len() >= 2 * w))
        && test.len() >= h
        && test[0].len() >= w
    {
        for op in ["identity", "mirror_x", "mirror_y", "rotate_180"] {
            let parts = |x: &Grid| {
                let a = x[..h].iter().map(|r| r[..w].to_vec()).collect::<Grid>();
                let b = x[x.len() - h..]
                    .iter()
                    .map(|r| r[r.len() - w..].to_vec())
                    .collect::<Grid>();
                (a, apply(&b, op).unwrap_or(b))
            };
            let demos = xs.iter().map(parts).collect::<Vec<_>>();
            let (a, b) = parts(test);
            for kind in 0..4 {
                let key = |x: u8, y: u8| {
                    10 * (if kind & 1 == 0 { x } else { x.min(1) }) as usize
                        + (if kind & 2 == 0 { y } else { y.min(1) }) as usize
                };
                let mut table = [10; 100];
                if demos.iter().zip(ys).all(|((l, r), y)| {
                    l.iter()
                        .flatten()
                        .zip(r.iter().flatten())
                        .zip(y.iter().flatten())
                        .all(|((&u, &v), &c)| {
                            let e = &mut table[key(u, v)];
                            if *e == 10 {
                                *e = c
                            }
                            *e == c
                        })
                }) {
                    let mut z = a.clone();
                    for (v, &y) in z.iter_mut().flatten().zip(b.iter().flatten()) {
                        *v = table[key(*v, y)]
                    }
                    if z.iter().flatten().all(|&v| v < 10) {
                        pool.push(("panel_map", z))
                    }
                }
            }
        }
    }
    pool
}
fn signature(a: &Grid, b: &Grid) -> Vec<f64> {
    let (h, w) = (b.len(), b[0].len());
    let n = (h * w) as f64;
    let x = counts(a);
    let y = counts(b);
    let same = h == a.len() && w == a[0].len();
    let mut v = vec![
        same as u8 as f64,
        h as f64 / a.len() as f64,
        w as f64 / a[0].len() as f64,
        (h == w) as u8 as f64,
        y[0] as f64 / n,
        y.iter().filter(|&&c| c > 0).count() as f64,
        (0..10).filter(|&i| x[i] == 0 && y[i] > 0).count() as f64,
        (0..10).filter(|&i| x[i] > 0 && y[i] == 0).count() as f64,
        (x == y) as u8 as f64,
        (a == b) as u8 as f64,
    ];
    let mut delta = [0.; 5];
    for i in 0..h {
        for j in 0..w {
            let c = b[i][j];
            let p = a[i * a.len() / h][j * a[0].len() / w];
            if c != p {
                delta[0] += 1.;
                if p == 0 {
                    delta[1] += 1.
                }
                if c == 0 {
                    delta[2] += 1.
                }
            }
            if i > 0 && c != b[i - 1][j] {
                delta[3] += 1.
            }
            if j > 0 && c != b[i][j - 1] {
                delta[4] += 1.
            }
        }
    }
    v.extend(delta.map(|z| z / n));
    for i in 0..10 {
        v.push((y[i] > 0) as u8 as f64)
    }
    v
}
// A depth cap can truncate a valid path when a query contains a longer
// chain than any demonstration. Preserve the bounded prediction and offer
// its continuation only in an otherwise unvalidated slot.
fn retain_continuation(choices: &mut [Value]) {
    if choices.len() <= 3 || choices[2].get("structural_support").is_some() {
        return;
    }
    let family = |v: &Value, name: &str| v["program"][0].as_str() == Some(name);
    if !choices[..2].iter().any(|v| family(v, "fork_beam")) {
        return;
    }
    if let Some(index) = choices.iter().position(|v| family(v, "fork_extrapolation")) {
        if index > 2 {
            choices.swap(2, index)
        }
    }
}
fn rank(xs: &[Grid], ys: &[Grid], test: &Grid, candidates: &mut [Value], pool: bool) {
    let examples = xs
        .iter()
        .zip(ys)
        .map(|(x, y)| signature(x, y))
        .collect::<Vec<_>>();
    let weights: &[f64] = include!("arc_prior.inc");
    for (i, c) in candidates.iter_mut().enumerate() {
        let Some(g) = grid(&c["grid"]) else { continue };
        let stats = signature(test, &g);
        let mut f = vec![
            (i == 0) as u8 as f64,
            1. / (i + 1) as f64,
            c["validation"]["passed"].as_f64().unwrap_or(0.) / 3.,
            c["unseen_cells"].as_f64().unwrap_or(0.) / ((g.len() * g[0].len()) as f64),
        ];
        for (j, &v) in stats.iter().enumerate() {
            let mean = examples.iter().map(|a| a[j]).sum::<f64>() / examples.len() as f64;
            let dist = (v - mean).abs().min(1.);
            f.push(dist);
            f.push(
                (dist > 1e-7 && examples.iter().all(|a| (a[j] - mean).abs() < 1e-7)) as u8 as f64,
            );
        }
        let name = c["program"][0].as_str().unwrap_or_default();
        for kind in [
            "spatial_rule",
            "palette_tree",
            "relation_tree",
            "residual",
            "rotated_tree",
            "rotated_palette",
            "panel_map",
            "role_mapping",
            "translations",
            "shared_masks",
            "stamp",
            "learn_neighborhood",
            "augmented",
            "anchor_",
            "repair_",
            "component_",
            "tile_",
        ] {
            f.push(name.starts_with(kind) as u8 as f64)
        }
        if pool {
            c["features"] = json!(f)
        }
        c["score"] = json!(weights.iter().zip(f).map(|(w, x)| w * x).sum::<f64>());
    }
    if !pool && xs.len() > 1 {
        candidates.sort_by(|a, b| {
            b["score"]
                .as_f64()
                .unwrap()
                .total_cmp(&a["score"].as_f64().unwrap())
        })
    }
}
// Recompute after any personal preference changes the selected candidate.
// A validation witness can belong to another program with the same output.
pub(super) fn monitor(result: &mut Value) {
    let first = &result["candidates"][0];
    let support = &first["structural_support"];
    let folds = support["held_out"].as_u64().unwrap_or(0);
    let confirmed =
        folds >= 2 && result["examples"].as_u64() == Some(folds) && support["family"].is_string();
    let source = match result["status"].as_str() {
        Some("recalled") => "confirmed_memory",
        Some("estimate_only") => "estimate",
        Some("abstain") => "abstain",
        _ if confirmed => "demonstration_validation",
        _ if result["alternatives"].as_u64().unwrap_or(0) > 1 => "competing_rules",
        _ => "fit_only",
    };
    let assessment = json!({
        "source":source,"selected_program":first["program"],
        "witness":if confirmed{support.clone()}else{Value::Null},
        "personal_order":result["preference"].is_object(),
        "calibrated":false,"test_verified":false,
        "scope":"current_first_candidate"
    });
    result["assessment"] = assessment;
}

// Stable border pixels vote for the background across demonstrations.
// Use the first observed colour to break ties, independently of palette IDs.
fn border_background(xs: &[Grid], ys: &[Grid]) -> usize {
    let mut votes = [0usize; 10];
    let mut order = Vec::new();
    for (x, y) in xs.iter().zip(ys) {
        if x.len() != y.len() || x[0].len() != y[0].len() {
            return 0;
        }
        for (i, row) in x.iter().enumerate() {
            for (j, &c) in row.iter().enumerate() {
                if (i == 0 || j == 0 || i + 1 == x.len() || j + 1 == row.len()) && c == y[i][j] {
                    let k = c as usize;
                    if votes[k] == 0 {
                        order.push(k);
                    }
                    votes[k] += 1;
                }
            }
        }
    }
    order
        .into_iter()
        .rev()
        .max_by_key(|&k| votes[k])
        .unwrap_or(0)
}

// Undo the full-set swap, remove the probe and fit preprocessing afresh.
// The withheld output is transformed for scoring only.
fn validation_fold(
    xs: &[Grid],
    ys: &[Grid],
    i: usize,
    colors: &[u8; 10],
) -> (Vec<Grid>, Vec<Grid>, Grid, Grid) {
    let restore = |v: &[Grid]| {
        v.iter()
            .enumerate()
            .filter(|(j, _)| *j != i)
            .map(|(_, g)| paint(g.clone(), colors))
            .collect::<Vec<_>>()
    };
    let (a, b) = (restore(xs), restore(ys));
    let mut local = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    local.swap(0, border_background(&a, &b));
    let convert = |v: Vec<Grid>| v.into_iter().map(|g| paint(g, &local)).collect();
    let probe = |g: &Grid| paint(paint(g.clone(), colors), &local);
    (convert(a), convert(b), probe(&xs[i]), probe(&ys[i]))
}

pub(crate) fn solve(task: &Value, depth: usize) -> Option<Value> {
    let rows = task["train"].as_array()?;
    if !(1..=12).contains(&rows.len()) || task.get("test").is_some() || task.get("output").is_some()
    {
        return None;
    }
    let test = grid(&task["input"])?;
    let xs = rows
        .iter()
        .map(|r| grid(&r["input"]))
        .collect::<Option<Vec<_>>>()?;
    let ys = rows
        .iter()
        .map(|r| grid(&r["output"]))
        .collect::<Option<Vec<_>>>()?;
    let transfer = matches!(depth, 2 | 3 | 5 | 6);
    let bg = if transfer {
        border_background(&xs, &ys)
    } else {
        0
    };
    let mut colors = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    colors.swap(0, bg);
    let (xs, ys, test) = if bg == 0 {
        (xs, ys, test)
    } else {
        let convert = |v: Vec<Grid>| v.into_iter().map(|g| paint(g, &colors)).collect::<Vec<_>>();
        (convert(xs), convert(ys), paint(test, &colors))
    };
    let mut intervention = Value::Null;
    let budget = if transfer { 24 } else { 3 };
    let mut paths = vec![vec![]];
    for &op in OPS {
        paths.push(vec![op])
    }
    if depth >= 2 {
        for &a in EXTRA {
            paths.push(vec![a]);
        }
        for &a in OPS {
            for &b in OPS {
                paths.push(vec![a, b])
            }
        }
    }
    if depth >= 2 {
        for &a in EXTRA {
            for &b in &[
                "rotate_90",
                "rotate_270",
                "mirror_x",
                "mirror_y",
                "transpose",
                "crop",
                "largest",
                "compress",
                "frame",
            ] {
                paths.push(vec![a, b]);
            }
        }
    }
    let mut seen = BTreeSet::new();
    let mut fits = 0;
    let mut choices = Vec::new();
    let mut evaluated = 0;
    for path in paths {
        evaluated += 1;
        let Some(map) = infer(&xs, &ys, &path, depth >= 2) else {
            continue;
        };
        let Some(base) = simulate(&test, &path) else {
            continue;
        };
        let pred = paint(base.clone(), &map);
        fits += 1;
        if seen.insert(pred.clone()) && choices.len() < budget {
            let mut ablations = Vec::new();
            for i in 0..path.len() {
                let mut alt = path.clone();
                let removed = alt.remove(i);
                ablations.push(json!({"removed":removed,"changed":simulate(&test,&alt).map(|a|paint(a,&map)).as_ref()!=Some(&pred),"still_fits":infer(&xs,&ys,&alt,true).is_some()}));
            }
            if base != pred {
                ablations.push(json!({"removed":"palette","changed":true,"still_fits":infer(&xs,&ys,&path,false).is_some()}))
            }
            choices.push(json!({"grid":pred,"program":path,"palette":map,"counterfactuals":ablations,"origin":"inferred"}));
        }
    }
    if depth >= 2 && choices.len() < budget {
        evaluated += 1;
        if let Some((pred, i, j)) = spatial(&xs, &ys, &test) {
            fits += 1;
            if seen.insert(pred.clone()) {
                choices.push(json!({"grid":pred,"program":["spatial_rule"],"features":[i,j],"origin":"inferred"}))
            }
        }
        evaluated += 1;
        if let Some((pred, n, novel)) = tree(&xs, &ys, &test) {
            fits += 1;
            if seen.insert(pred.clone()) && choices.len() < budget {
                choices.push(json!({"grid":pred,"program":["relation_tree"],"nodes":n,"unseen_cells":novel,"origin":"inferred"}))
            }
        }
        let region_fits = regions(&xs, &ys, &test);
        evaluated += 12;
        if xs
            .iter()
            .zip(&ys)
            .all(|(x, y)| x.len() >= y.len() && x[0].len() >= y[0].len())
            && xs
                .iter()
                .zip(&ys)
                .any(|(x, y)| x.len() != y.len() || x[0].len() != y[0].len())
        {
            evaluated += 320
        }
        for (name, pred) in region_fits {
            fits += 1;
            if seen.insert(pred.clone()) && choices.len() < budget {
                choices.push(json!({"grid":pred,"program":[name],"origin":"inferred"}))
            }
        }
        for name in ["relative_placement", "patches", "palette_tree", "augmented"] {
            evaluated += 1;
            if let Some(pred) = replay(name, &xs, &ys, &test) {
                fits += 1;
                if seen.insert(pred.clone()) {
                    choices.push(json!({"grid":pred,"program":[name],"origin":"inferred"}))
                }
            }
        }
        if choices.len() < budget {
            evaluated += 100;
            let mut pool = anchored(&xs, &ys, &test);
            if xs
                .iter()
                .zip(&ys)
                .any(|(a, b)| a.len() != b.len() || a[0].len() != b[0].len())
            {
                evaluated += 40;
                pool.extend(projected(&xs, &ys, &test));
            }
            for (name, pred) in pool {
                fits += 1;
                if seen.insert(pred.clone()) && choices.len() < budget {
                    choices.push(json!({"grid":pred,"program":[name],"origin":"inferred"}))
                }
            }
        }
        for radius in [1, 2] {
            evaluated += 1;
            if let Some((pred, novel)) = local(&xs, &ys, &test, radius) {
                fits += 1;
                if seen.insert(pred.clone()) && choices.len() < budget {
                    choices.push(json!({"grid":pred,"program":["learn_neighborhood"],"radius":radius,"unseen_cells":novel,"origin":"inferred"}))
                }
            }
        }
    }
    if depth >= 2 {
        if rows.len() > 1 && rows.len() <= 6 {
            for choice in &mut choices {
                let name = choice["program"][0].as_str().unwrap_or_default();
                if !matches!(
                    name,
                    "relative_placement" | "patches" | "palette_tree" | "augmented" | "relation_tree" | "spatial_rule"
                ) {
                    continue;
                }
                let mut passed = 0;
                for i in 0..xs.len().min(3) {
                    let (mut a, mut b) = (xs.clone(), ys.clone());
                    let test = a.remove(i);
                    let truth = b.remove(i);
                    if replay(name, &a, &b, &test).as_ref() == Some(&truth) {
                        passed += 1
                    }
                }
                choice["validation"] = json!({"passed":passed,"folds":xs.len().min(3)});
            }
            choices.sort_by_key(|v| {
                let name = v["program"][0].as_str().unwrap_or_default();
                let priority = if name.starts_with("anchor_") || name.contains("_then_") {
                    0
                } else if let Some(n) = v["validation"]["passed"].as_u64() {
                    n + 1
                } else {
                    5
                };
                std::cmp::Reverse(priority)
            });
        }
        if transfer {
            let extra = expand(&xs, &ys, &test);
            evaluated += 43;
            for (name, pred) in extra {
                fits += 1;
                if seen.insert(pred.clone()) {
                    choices.push(json!({"grid":pred,"program":[name],"origin":"inferred"}))
                }
            }
            let (tested, proposals) = structural_search::proposals(&xs, &ys, &test);
            evaluated += tested;
            // A structural family gets precedence only when it makes one
            // unambiguous prediction and independently recovers every example.
            let mut support = BTreeMap::new();
            if matches!(depth, 2 | 3 | 6) && (2..=6).contains(&xs.len()) {
                let mut unique = BTreeMap::new();
                for (name, g) in &proposals {
                    unique.entry(*name).or_insert_with(BTreeSet::new).insert(g);
                }
                unique.retain(|_, predictions| predictions.len() == 1);
                for i in 0..xs.len() {
                    if unique.is_empty() {
                        break;
                    }
                    let (a, b, input, truth) = validation_fold(&xs, &ys, i, &colors);
                    let (tested, fold) = structural_search::proposals(&a, &b, &input);
                    evaluated += tested;
                    unique.retain(|name, _| {
                        let mut predictions = fold.iter().filter(|(family, _)| family == name);
                        predictions.next().is_some_and(|(_, g)| g == &truth)
                            && predictions.all(|(_, g)| g == &truth)
                    });
                }
                for (name, grids) in unique {
                    for g in grids {
                        support.insert(g.clone(), name);
                    }
                }
            }
            for (name, pred) in proposals {
                fits += 1;
                if seen.insert(pred.clone()) {
                    choices.push(json!({"grid":pred,"program":[name],"origin":"inferred"}))
                }
            }
            {
                let (steps, mut generated) = synthesis::search(&xs, &ys, &test);
                evaluated += steps;
                if depth != 5 {
                    evaluated += synthesis::validate(&xs, &ys, &mut generated, &colors);
                }
                for candidate in generated {
                    fits += 1;
                    let prediction = grid(&candidate["grid"])?;
                    if candidate["rediscovered"].is_number() {
                        support
                            .entry(prediction.clone())
                            .or_insert("synthesized_program");
                    }
                    if seen.insert(prediction.clone()) {
                        choices.push(candidate)
                    } else if candidate["rediscovered"].is_number() {
                        if let Some(existing) = choices
                            .iter_mut()
                            .find(|v| grid(&v["grid"]).as_ref() == Some(&prediction))
                        {
                            existing["synthesis_witness"] = json!({
                                "program":candidate["program"],
                                "held_out":candidate["rediscovered"],
                                "counterfactuals":candidate["counterfactuals"],
                                "palette":candidate["palette"],
                                "ink":candidate["ink"],
                                "merge":candidate["merge"]
                            });
                        }
                    }
                }
                let edits = edits::infer_edits(&xs, &ys, &test);
                evaluated += 3;
                let mut reliable = BTreeSet::new();
                if depth != 5 && (2..=6).contains(&xs.len()) {
                    for (name, _) in &edits {
                        if edits.iter().filter(|(k, _)| k == name).count() == 1 {
                            reliable.insert(*name);
                        }
                    }
                    for i in 0..xs.len() {
                        if reliable.is_empty() {
                            break;
                        }
                        let (a, b, input, target) = validation_fold(&xs, &ys, i, &colors);
                        let fold = edits::infer_edits(&a, &b, &input);
                        evaluated += 3;
                        reliable.retain(|name| {
                            let mut hits = fold.iter().filter(|(k, _)| k == name);
                            hits.next().is_some_and(|(_, g)| *g == target) && hits.next().is_none()
                        });
                    }
                }
                for (name, pred) in edits {
                    fits += 1;
                    if reliable.contains(name) {
                        support.entry(pred.clone()).or_insert(name);
                    }
                    if seen.insert(pred.clone()) {
                        choices.push(json!({"grid":pred,"program":[name],"origin":"inferred","edit_model":true}));
                    } else if let Some(c) = choices
                        .iter_mut()
                        .find(|c| grid(&c["grid"]).as_ref() == Some(&pred))
                    {
                        if !c["corroboration"].is_array() {
                            c["corroboration"] = json!([]);
                        }
                        c["corroboration"]
                            .as_array_mut()
                            .unwrap()
                            .push(json!({"family":name,"all_folds":reliable.contains(name)}));
                    }
                }
            }
            if depth != 5 {
                rank(&xs, &ys, &test, &mut choices, depth == 3);
                // The trained ranker has no weights for these new model families.
                // Reserve the first slots for known families unless validated.
                if depth != 3 {
                    choices.sort_by_key(|c| c["edit_model"] == true);
                }
                if !support.is_empty() {
                    for c in &mut choices {
                        if let Some(family) = grid(&c["grid"]).and_then(|g| support.get(&g)) {
                            c["structural_support"] = json!({"family":family,"held_out":xs.len()});
                        }
                    }
                    let original = choices[0]["program"].clone();
                    let original_grid = choices[0]["grid"].clone();
                    if depth == 2 {
                        choices.sort_by_key(|c| c.get("structural_support").is_none());
                    }
                    intervention = json!({"stage":"before_personal_preferences",
                        "active":depth==2,"without_precedence":original,
                        "selected":choices[0]["program"],"changed":original_grid!=choices[0]["grid"],
                        "supported_candidates":support.len(),"calibrated":false});
                }
            }
        }
        if matches!(depth, 2 | 6)
            && choices.len() > 3
            && choices[2].get("structural_support").is_none()
        {
            // Avoid spending the last attempt on a second variant of one
            // unverified rule when a different explanation is available.
            let repeated = |v: &Value| {
                choices[..2]
                    .iter()
                    .any(|prev| prev["program"] == v["program"])
            };
            if repeated(&choices[2]) {
                if let Some(index) = (3..choices.len()).find(|&k| !repeated(&choices[k])) {
                    choices.swap(2, index);
                }
            }
        }
        if matches!(depth, 2 | 6) {
            retain_continuation(&mut choices);
        }
        if depth != 3 {
            choices.truncate(3);
        }
        if choices.is_empty() {
            for i in 0..3 {
                let pred = estimate(&xs, &ys, &test, i);
                if seen.insert(pred.clone()) {
                    choices.push(json!({"grid":pred,"program":["conditional_vote"],"variant":i,"origin":"estimate"}))
                }
            }
        }
    }
    let mut result = json!({"hypotheses":evaluated,"fits":fits,"alternatives":seen.len(),"examples":rows.len(),"candidates":choices,"validation_intervention":intervention,"status":if choices.is_empty(){"abstain"}else if fits==0{"estimate_only"}else if seen.len()>1{"ambiguous"}else{"unverified"},"scope":"grid_only","grants":false});
    if bg != 0 {
        // Program parameters remain in canonical coordinates. Expose the
        // involution needed to replay them, returning grids in caller colours.
        for candidate in result["candidates"].as_array_mut()? {
            let predicted = grid(&candidate["grid"])?;
            candidate["grid"] = json!(paint(predicted, &colors));
            candidate["canonical_palette"] = json!(colors);
        }
    }
    monitor(&mut result);
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn continuation_keeps_original_and_respects_validated_slots() {
        let original: Vec<_> = ["fork_beam", "other", "fallback", "fork_extrapolation"]
            .iter()
            .map(|name| json!({"program":[name]}))
            .collect();
        let mut slots = original.clone();
        retain_continuation(&mut slots);
        assert_eq!(&slots[..2], &original[..2]);
        assert_eq!(slots[2], original[3]);
        let mut protected = original;
        protected[2]["structural_support"] = json!({"held_out":3});
        let prior = protected.clone();
        retain_continuation(&mut protected);
        assert_eq!(protected, prior);
    }
    #[test]
    fn stable_border_restores_original_ink_including_zero() {
        let x = vec![vec![7, 7, 7], vec![7, 0, 7], vec![7, 7, 7]];
        let y = vec![vec![7, 7, 7], vec![7, 4, 7], vec![7, 7, 7]];
        assert_eq!(border_background(&[x.clone()], &[vec![vec![7]]]), 0);
        let task = json!({"train":[{"input":x,"output":y}],"input":x});
        let answer = solve(&task, 2).unwrap();
        let first = &answer["candidates"][0];
        assert_eq!(first["canonical_palette"][0], 7);
        assert_eq!(first["grid"], json!(y));
    }
    #[test]
    fn validation_palette_excludes_removed_example() {
        let xs = vec![vec![vec![0, 4, 0]], vec![vec![5, 0, 5]]];
        let ys = xs.clone();
        let (a, b, input, truth) = validation_fold(&xs, &ys, 0, &[4, 1, 2, 3, 0, 5, 6, 7, 8, 9]);
        assert_eq!(a, vec![vec![vec![0, 4, 0]]]);
        assert_eq!(a, b);
        assert_eq!(input, vec![vec![4, 5, 4]]);
        assert_eq!(input, truth);
    }
    #[test]
    fn reports_evidence_for_current_selection() {
        let mut r = json!({"alternatives":2,"status":"ambiguous","examples":3,"candidates":[
            {"program":["first"],"structural_support":{"held_out":3,"family":"independent"}},
            {"program":["second"]}]});
        monitor(&mut r);
        assert_eq!(r["assessment"]["witness"]["family"], "independent");
        r["candidates"].as_array_mut().unwrap().swap(0, 1);
        r["preference"] = json!({"prior_cases":3});
        monitor(&mut r);
        assert_eq!(r["assessment"]["source"], "competing_rules");
        assert!(r["assessment"]["witness"].is_null());
        assert_eq!(r["assessment"]["selected_program"], json!(["second"]));
        assert_eq!(r["assessment"]["personal_order"], true);
        assert_eq!(r["assessment"]["test_verified"], false);
    }
    #[test]
    fn agreement_survives_grid_deduplication() {
        let task = json!({"train":[
            {"input":[[1,0,0]],"output":[[0,0,1]]},
            {"input":[[2,3,0]],"output":[[0,3,2]]},
            {"input":[[4,0,2]],"output":[[2,0,4]]}
        ],"input":[[5,6,0,0]]});
        let answer = solve(&task, 2).unwrap();
        let rows = answer["candidates"].as_array().unwrap();
        let matched = rows
            .iter()
            .filter(|c| c["grid"] == json!([[0, 0, 6, 5]]))
            .collect::<Vec<_>>();
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0]["synthesis_witness"]["held_out"], 3);
        assert_eq!(
            matched[0]["synthesis_witness"]["program"],
            json!(["mirror_x"])
        );
        assert_eq!(matched[0]["structural_support"]["held_out"], 3);
        assert_eq!(answer["grants"], false);
    }
    #[test]
    fn independent_mosaic_support_even_when_already_proposed() {
        let task = json!({"train":[
            {"input":[[1,2,3]],"output":[[3,2,1,1,2,3]]},
            {"input":[[4,5]],"output":[[5,4,4,5]]}],
            "input":[[7,8,9,1]]});
        let best = &solve(&task, 2).unwrap()["candidates"][0];
        assert_eq!(best["grid"], json!([[1, 9, 8, 7, 7, 8, 9, 1]]));
        assert_eq!(best["structural_support"]["held_out"], 2);
    }
    #[test]
    fn unseen_composition_and_interventions() {
        let task = json!({"train":[{"input":[[0,0,0,0],[0,1,2,0],[0,3,4,0],[0,0,0,0]],"output":[[2,1],[4,3]]},{"input":[[1,3,4],[4,2,1]],"output":[[4,3,1],[1,2,4]]}],"input":[[0,3,1,0],[0,4,2,0]]});
        let r = solve(&task, 2).unwrap();
        assert_eq!(r["candidates"][0]["grid"], json!([[1, 3], [2, 4]]));
        assert!(r["candidates"][0]["counterfactuals"]
            .as_array()
            .unwrap()
            .iter()
            .all(|a| a["changed"] == true));
        assert_eq!(r["grants"], false);
    }
    #[test]
    fn transfer_respects_fixed_colors_and_novel_grid_sizes() {
        let xs = vec![vec![vec![1, 0, 1]], vec![vec![2, 2, 0]]];
        let ys = vec![vec![vec![1, 3, 1]], vec![vec![2, 2, 3]]];
        let test = vec![vec![0, 4, 4, 4]];
        assert_eq!(roles(&xs, &ys, &test, 0), Some(vec![vec![3, 4, 4, 4]]));
        let mut c = vec![json!({"grid":test,"program":["role_mapping"]})];
        rank(&xs, &ys, &test, &mut c, true);
        let prior: &[f64] = include!("arc_prior.inc");
        assert_eq!(prior.len(), c[0]["features"].as_array().unwrap().len());
        assert!(prior.iter().all(|x| x.is_finite()));
    }
    #[test]
    fn enclosed_regions_and_empty_edges() {
        let g = vec![vec![1, 1, 1], vec![1, 0, 1], vec![1, 1, 1]];
        let t = vec![vec![1, 1, 1], vec![1, 2, 1], vec![1, 1, 1]];
        assert_eq!(tree(&[g.clone()], &[t.clone()], &g).unwrap().0, t);
        for op in OPS {
            let _ = apply(&vec![vec![0]], op);
        }
    }
    #[test]
    fn learns_tiles_and_marks_fallback() {
        let g = vec![vec![1, 2], vec![2, 1]];
        let y = vec![vec![1, 0, 2, 2], vec![2, 2, 1, 0]];
        assert_eq!(patches(&[g.clone()], &[y.clone()], &g), Some(y));
        let v = json!({"train":[{"input":[[1]],"output":[[1]]},{"input":[[1]],"output":[[2]]}],"input":[[3]]});
        let r = solve(&v, 2).unwrap();
        assert_eq!(r["status"], "estimate_only");
        assert_eq!(r["candidates"][0]["origin"], "estimate");
        assert_eq!(r["fits"], 0);
        assert_eq!(
            restore(&vec![vec![1, 2, 1, 2], vec![1, 2, 8, 2]], 0, true),
            Some(vec![vec![1]])
        );
    }
    #[test]
    fn structural_operators_preserve_bounds() {
        for h in 1..=5 {
            for w in 1..=5 {
                let a = (0..h)
                    .map(|y| (0..w).map(|x| ((x + y) % 3) as u8).collect())
                    .collect::<Grid>();
                for op in EXTRA {
                    if let Some(g) = apply(&a, op) {
                        assert!(grid(&json!(g)).is_some(), "{op}");
                    }
                }
            }
        }
    }
    #[test]
    fn rejects_labels_ragged_and_invalid_color() {
        let mut v = json!({"train":[{"input":[[1]],"output":[[2]]}],"input":[[1]]});
        assert_eq!(solve(&v, 2).unwrap()["candidates"][0]["grid"], json!([[2]]));
        v["test"] = json!([]);
        assert!(solve(&v, 2).is_none());
        v.as_object_mut().unwrap().remove("test");
        for g in [json!([]), json!([[1], []]), json!([[10]])] {
            v["input"] = g;
            assert!(solve(&v, 2).is_none())
        }
    }
}

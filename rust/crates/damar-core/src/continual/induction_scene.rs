// Programs over movable color layers, with distances measured at execution time.
use super::*;

fn palette(g: &Grid) -> Vec<u8> {
    let n = counts(g);
    let mut v = (1..10u8)
        .filter(|&k| n[k as usize] != 0)
        .collect::<Vec<_>>();
    v.sort_by_key(|&k| std::cmp::Reverse(n[k as usize]));
    v
}

pub(super) fn layer(g: &Grid, role: usize) -> Option<u8> {
    let colors = palette(g);
    match role {
        0 => colors.first().copied(),
        1 => colors.last().copied(),
        2 => g.iter().flatten().copied().find(|&v| v != 0),
        3 => g.iter().flatten().rev().copied().find(|&v| v != 0),
        _ => colors
            .contains(&((role - 3) as u8))
            .then_some((role - 3) as u8),
    }
}

pub(super) fn pixels(g: &Grid, c: u8) -> Vec<(usize, usize)> {
    g.iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v == c).then_some((i, j)))
        })
        .collect()
}

fn motion(g: &Grid, role: usize, dx: isize, dy: isize, mode: usize) -> Option<Grid> {
    let c = layer(g, role)?;
    let pts = pixels(g, c);
    let mut result = g.clone();
    for &(i, j) in &pts {
        result[i][j] = 0
    }
    let mut gap = 0;
    for step in 1..=30isize {
        if pts.iter().any(|&(i, j)| {
            result
                .get(i.wrapping_add_signed(step * dy))
                .and_then(|r| r.get(j.wrapping_add_signed(step * dx)))
                != Some(&0)
        }) {
            break;
        }
        gap = step;
    }
    let distance = match mode {
        0 => gap,
        1 => (gap - 1).max(0),
        2 => gap / 2,
        3 => (gap + 1) / 2,
        4 => gap.min(1),
        5 => gap.min(2),
        6 => gap.min(3),
        _ => gap,
    };
    for step in (if mode == 7 { 0 } else { distance })..=distance {
        for &(y, x) in &pts {
            result[y.wrapping_add_signed(step * dy)][x.wrapping_add_signed(step * dx)] = c;
        }
    }
    Some(result)
}

// Reuse a component as a stencil with relative alignment, including
// reflected copies and diagonal placements. No examples survive the call.
fn replicate(g: &Grid, role: usize, anchor: usize, orientation: usize, keep: bool) -> Option<Grid> {
    let c = layer(g, role)?;
    let pts = pixels(g, c);
    if pts.len() < 2 {
        return None;
    }
    let (mut y0, mut x0, mut y1, mut x1) = (g.len(), g[0].len(), 0, 0);
    for &(i, j) in &pts {
        y0 = y0.min(i);
        x0 = x0.min(j);
        y1 = y1.max(i);
        x1 = x1.max(j)
    }
    let (h, w) = (y1 - y0, x1 - x0);
    let (u, v) = match anchor {
        0 => (h / 2, w / 2),
        1 => (0, 0),
        2 => (0, w),
        3 => (h, 0),
        4 => (h, w),
        5 => (h / 2, 0),
        6 => (h / 2, w),
        7 => (0, w / 2),
        8 => (h, w / 2),
        9 => (pts[0].0 - y0, pts[0].1 - x0),
        _ => (pts.last()?.0 - y0, pts.last()?.1 - x0),
    };
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    if keep {
        for &(y, x) in &pts {
            z[y][x] = c
        }
    }
    for (a, row) in g.iter().enumerate() {
        for (b, &ink) in row.iter().enumerate() {
            if ink == 0 || ink == c {
                continue;
            }
            for &(i, j) in &pts {
                let mut dy = i as isize - (y0 + u) as isize;
                let mut dx = j as isize - (x0 + v) as isize;
                if orientation == 1 && a > y1
                    || orientation == 2 && a < y0
                    || orientation == 3 && a > y1
                {
                    dy = -dy
                }
                if orientation == 1 && b > x1
                    || orientation == 2 && b < x0
                    || orientation == 4 && b > x1
                {
                    dx = -dx
                }
                let y = a.wrapping_add_signed(dy);
                let x = b.wrapping_add_signed(dx);
                if y < z.len() && x < row.len() {
                    z[y][x] = ink
                }
            }
        }
    }
    Some(z)
}

fn rays(g: &Grid, role: usize, axes: usize, blocked: bool, ink: u8) -> Option<Grid> {
    let c = layer(g, role)?;
    let mut z = g.clone();
    for (y, x) in pixels(g, c) {
        for (k, (dy, dx)) in [
            (-1, 0),
            (1, 0),
            (0, -1),
            (0, 1),
            (-1, -1),
            (1, 1),
            (-1, 1),
            (1, -1),
        ]
        .into_iter()
        .enumerate()
        {
            if axes & (1 << k) == 0 {
                continue;
            }
            for step in 1..30isize {
                let a = y.wrapping_add_signed(step * dy);
                let b = x.wrapping_add_signed(step * dx);
                if a >= g.len() || b >= g[0].len() {
                    break;
                }
                if g[a][b] != 0 {
                    if blocked {
                        break;
                    } else {
                        continue;
                    }
                }
                z[a][b] = if ink == 10 { c } else { ink }
            }
        }
    }
    Some(z)
}

// Draw only across gaps delimited by two markers. Match color, direction,
// and the endpoint from which the paint originates.
fn join(g: &Grid, axes: usize, kind: usize, paint: u8) -> Grid {
    let mut z = g.clone();
    for (y, row) in g.iter().enumerate() {
        for (x, &v) in row.iter().enumerate() {
            if v == 0 {
                continue;
            }
            for (bit, (dy, dx)) in [(1, (0, 1)), (2, (1, 0)), (4, (1, 1)), (8, (1, -1))] {
                if axes & bit == 0 {
                    continue;
                }
                for d in 1..30isize {
                    let a = y.wrapping_add_signed(d * dy);
                    let b = x.wrapping_add_signed(d * dx);
                    if a >= g.len() || b >= row.len() {
                        break;
                    }
                    let other = g[a][b];
                    if other == 0 {
                        continue;
                    }
                    if kind == 0 && other != v || kind == 1 && other == v {
                        break;
                    }
                    for j in 1..d {
                        let color = match paint {
                            10 => v,
                            11 => other,
                            12 => {
                                if 2 * j <= d {
                                    v
                                } else {
                                    other
                                }
                            }
                            _ => paint,
                        };
                        z[y.wrapping_add_signed(j * dy)][x.wrapping_add_signed(j * dx)] = color;
                    }
                    break;
                }
            }
        }
    }
    z
}

pub(super) fn programs(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
) -> (usize, Vec<(&'static str, Grid)>) {
    let mut n = 0;
    let mut out = vec![];
    let mut add = true;
    let mut balanced = true;
    let mut repaint = true;
    let mut new = BTreeSet::new();
    for (x, y) in xs.iter().zip(ys) {
        let (a, b) = (counts(x), counts(y));
        balanced &= a == b;
        for (&c, &d) in x.iter().flatten().zip(y.iter().flatten()) {
            if c != d {
                add &= c == 0;
                repaint &= c != 0 && d != 0;
                new.insert(d);
            }
        }
    }
    let mut fit = |name: &'static str, f: &dyn Fn(&Grid) -> Option<Grid>| {
        n += 1;
        if xs.iter().zip(ys).all(|(x, y)| f(x).as_ref() == Some(y)) {
            if let Some(g) = f(test) {
                if !out.iter().any(|(k, z)| *k == name && *z == g) {
                    out.push((name, g))
                }
            }
        }
    };
    if add {
        let mut paint = vec![10, 11, 12];
        if new.len() == 1 {
            paint.push(*new.first().unwrap())
        }
        for axes in [1, 2, 3, 4, 8, 12, 15] {
            for kind in 0..3 {
                for &ink in &paint {
                    fit("join_endpoints", &|g| Some(join(g, axes, kind, ink)));
                }
            }
        }
    }
    if balanced && !new.is_empty() {
        for group in 0..5 {
            for a in 0..4 {
                for b in 0..4 {
                    if a != b {
                        fit("object_transform", &|g| arrange(g, group, a, b))
                    }
                }
            }
        }
        for sort in 0..4 {
            for v in [false, true] {
                for end in [false, true] {
                    for reverse in [false, true] {
                        fit("color_histogram", &|g| {
                            histogram(g, sort, v, reverse, end, false)
                        });
                        if sort == 0 && !reverse {
                            fit("color_histogram", &|g| {
                                histogram(g, sort, v, reverse, end, true)
                            })
                        }
                    }
                }
            }
        }
    }
    for role in 0..13 {
        if xs.iter().any(|x| layer(x, role).is_none()) {
            continue;
        }
        if repaint
            && !new.is_empty()
            && xs.iter().zip(ys).all(|(x, y)| {
                let target = layer(x, role);
                x.iter()
                    .flatten()
                    .zip(y.iter().flatten())
                    .all(|(&a, &b)| a == b || Some(a) == target)
            })
        {
            for diag in [true, false] {
                for rotate in [true, false] {
                    fit("shape_legend", &|g| legend(g, role, diag, rotate))
                }
            }
            for divider in 0..10 {
                for vertical in [true, false] {
                    fit("band_legend", &|g| bands(g, vertical, role, divider))
                }
            }
        }
        if balanced || add {
            for (dy, dx) in [
                (-1, 0),
                (1, 0),
                (0, -1),
                (0, 1),
                (-1, -1),
                (1, 1),
                (-1, 1),
                (1, -1),
            ] {
                for mode in if balanced { 0..7 } else { 7..8 } {
                    fit("slide_layer", &|g| motion(g, role, dx, dy, mode))
                }
            }
        }
        if add && new.len() == 1 {
            for axes in [1, 2, 4, 8, 3, 12, 15, 48, 192, 240, 255] {
                for blocked in [true, false] {
                    fit("marker_rays", &|g| {
                        rays(g, role, axes, blocked, *new.first().unwrap())
                    })
                }
            }
        }
        if xs.iter().all(|g| {
            let f = counts(g);
            let len = f[layer(g, role).unwrap() as usize];
            len >= 2 && (g.len() * g[0].len() - f[0] - len) * len <= 1500
        }) && xs.iter().all(|g| palette(g).len() > 1)
            && palette(test).len() > 1
        {
            for anchor in 0..11 {
                for orient in 0..5 {
                    for keep in [true, false] {
                        fit("replicate_stencil", &|g| {
                            replicate(g, role, anchor, orient, keep)
                        })
                    }
                }
            }
        }
    }
    (n, out)
}
#[test]
fn transfer_across_scenes() {
    let x = vec![vec![0, 3, 3, 0, 0, 0, 2]];
    assert_eq!(
        motion(&x, 0, 1, 0, 0),
        Some(vec![vec![0, 0, 0, 0, 3, 3, 2]])
    );
    assert_eq!(
        motion(&x, 0, 1, 0, 1),
        Some(vec![vec![0, 0, 0, 3, 3, 0, 2]])
    );
    assert_eq!(join(&x, 1, 1, 11), vec![vec![0, 3, 3, 2, 2, 2, 2]]);
}
// Move bounding boxes independently of the local orientation of their contents.
fn arrange(g: &Grid, group: usize, move_axes: usize, flip_axes: usize) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let objects = if group == 4 {
        palette(g).into_iter().map(|k| pixels(g, k)).collect()
    } else {
        parts(g, group & 1 != 0, group & 2 != 0, 0)
    };
    let mut z = vec![vec![0; w]; h];
    for points in objects {
        let (mut t, mut l, mut b, mut r) = (h, w, 0, 0);
        for &(y, x) in &points {
            t = t.min(y);
            l = l.min(x);
            b = b.max(y);
            r = r.max(x)
        }
        let top = if move_axes & 1 != 0 { h - 1 - b } else { t };
        let left = if move_axes & 2 != 0 { w - 1 - r } else { l };
        for (y, x) in points {
            let a = top + if flip_axes & 1 != 0 { b - y } else { y - t };
            let v = left + if flip_axes & 2 != 0 { r - x } else { x - l };
            if z[a][v] != 0 {
                return None;
            }
            z[a][v] = g[y][x]
        }
    }
    Some(z)
}

fn histogram(
    g: &Grid,
    sorting: usize,
    vertical: bool,
    reverse: bool,
    end: bool,
    absolute: bool,
) -> Option<Grid> {
    let (h, w) = if vertical {
        (g.len(), g[0].len())
    } else {
        (g[0].len(), g.len())
    };
    let mut colors = palette(g);
    match sorting {
        1 => colors.sort(),
        2 => colors.sort_by_key(|&c| g.iter().flatten().position(|&v| v == c)),
        3 => colors.sort_by_key(|&c| counts(g)[c as usize]),
        _ => {}
    }
    if reverse {
        colors.reverse()
    }
    let mut z = vec![vec![0; w]; h];
    let f = counts(g);
    for (j, c) in colors.into_iter().enumerate() {
        let x = if absolute { c as usize - 1 } else { j };
        let n = f[c as usize];
        if x >= w || n > h {
            return None;
        }
        for i in 0..n {
            z[if end { h - 1 - i } else { i }][x] = c
        }
    }
    if vertical {
        Some(z)
    } else {
        apply(&z, "transpose")
    }
}

// Use repeated silhouettes in a single input as a palette legend.
// The color to replace must have an unambiguous reference for every part.
fn legend(g: &Grid, role: usize, diag: bool, rotate: bool) -> Option<Grid> {
    let c = layer(g, role)?;
    let mut vocab = BTreeMap::new();
    let mut z = g.clone();
    let mut targets = vec![];
    for cells in parts(g, diag, true, 0) {
        let t = cells.iter().map(|p| p.0).min()?;
        let l = cells.iter().map(|p| p.1).min()?;
        let b = cells.iter().map(|p| p.0).max()?;
        let r = cells.iter().map(|p| p.1).max()?;
        let mut mask = vec![vec![0; r - l + 1]; b - t + 1];
        let color = g[cells[0].0][cells[0].1];
        for &(y, x) in &cells {
            mask[y - t][x - l] = 1
        }
        let mut key = mask.clone();
        if rotate {
            for op in [
                "mirror_x",
                "mirror_y",
                "transpose",
                "rotate_90",
                "rotate_180",
                "rotate_270",
                "anti_transpose",
            ] {
                key = key.min(apply(&mask, op)?)
            }
        }
        if color == c {
            targets.push((key, cells))
        } else {
            vocab.entry(key).or_insert_with(BTreeSet::new).insert(color);
        }
    }
    for (key, cells) in targets {
        let options = vocab.get(&key)?;
        if options.len() != 1 {
            return None;
        }
        for (i, j) in cells {
            z[i][j] = *options.first()?
        }
    }
    Some(z)
}

// Interpret the unique non-background marker in a band as its paint.
fn bands(g: &Grid, vertical: bool, role: usize, border: u8) -> Option<Grid> {
    let c = layer(g, role)?;
    if c == border {
        return None;
    }
    let mut z = if vertical {
        g.clone()
    } else {
        apply(g, "transpose")?
    };
    let mut start = 0;
    for j in 0..=z[0].len() {
        if j != z[0].len() && !z.iter().all(|r| r[j] == border) {
            continue;
        }
        if j > start {
            let mut inks = BTreeSet::new();
            for r in &z {
                for &v in &r[start..j] {
                    if v != 0 && v != c && v != border {
                        inks.insert(v);
                    }
                }
            }
            if inks.len() != 1 {
                return None;
            }
            for r in &mut z {
                for v in &mut r[start..j] {
                    if *v == c {
                        *v = *inks.first()?
                    }
                }
            }
        }
        start = j + 1;
    }
    if vertical {
        Some(z)
    } else {
        apply(&z, "transpose")
    }
}
#[test]
fn coordinate_and_silhouette_roles() {
    let x = vec![vec![1, 2, 0, 0], vec![1, 0, 0, 0]];
    assert_eq!(
        arrange(&x, 0, 2, 0),
        Some(vec![vec![0, 0, 1, 2], vec![0, 0, 1, 0]])
    );
    let g = vec![vec![5, 5, 0, 2, 0, 3], vec![0, 0, 0, 2, 0, 0]];
    assert_eq!(
        legend(&g, 8, false, true).unwrap()[0],
        vec![2, 2, 0, 2, 0, 3]
    );
    assert!(legend(&g, 8, false, false).is_none());
}

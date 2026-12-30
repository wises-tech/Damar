//! Relational grid programs. All choices are fitted to demonstrations only.
use super::*;
use std::collections::VecDeque;

fn shape(g: &Grid) -> (usize, usize) {
    (g.len(), g[0].len())
}
fn bounds(p: &[(usize, usize)]) -> (usize, usize, usize, usize) {
    let mut a = (30, 30, 0, 0);
    for &(i, j) in p {
        a = (a.0.min(i), a.1.min(j), a.2.max(i), a.3.max(j))
    }
    a
}

fn rigid(g: &Grid, diag: bool, mode: usize, axis: bool, sign: isize) -> Option<Grid> {
    move_pieces(g, diag, true, mode, axis, sign)
}
fn move_pieces(
    g: &Grid,
    diag: bool,
    mono: bool,
    mode: usize,
    axis: bool,
    sign: isize,
) -> Option<Grid> {
    let (h, w) = shape(g);
    let mut z = vec![vec![0; w]; h];
    let pieces = parts(g, diag, mono, 0);
    for p in pieces {
        let (t, l, b, r) = bounds(&p);
        for &(i, j) in &p {
            let delta = match mode {
                0 => {
                    if axis {
                        b - t + 1
                    } else {
                        r - l + 1
                    }
                }
                1 => {
                    if axis {
                        r - j
                    } else {
                        b - i
                    }
                }
                2 => {
                    if axis {
                        j - l
                    } else {
                        i - t
                    }
                }
                3 => {
                    if axis {
                        if sign < 0 {
                            t
                        } else {
                            h - b - 1
                        }
                    } else if sign < 0 {
                        l
                    } else {
                        w - r - 1
                    }
                }
                _ => 1,
            } as isize
                * sign;
            let (y, x) = if axis {
                (i.wrapping_add_signed(delta), j)
            } else {
                (i, j.wrapping_add_signed(delta))
            };
            if y >= h || x >= w {
                continue;
            }
            if z[y][x] != 0 {
                return None;
            }
            z[y][x] = g[i][j]
        }
    }
    Some(z)
}

fn learn_offsets(xs: &[Grid], ys: &[Grid], test: &Grid, edge: bool) -> Option<Grid> {
    let mut rules = BTreeMap::new();
    for (x, y) in xs.iter().zip(ys) {
        if counts(x) != counts(y) {
            return None;
        }
        for c in 1..10 {
            let src = scene::pixels(x, c);
            if src.is_empty() {
                continue;
            }
            let dst = scene::pixels(y, c);
            let (t, l, b, r) = bounds(&src);
            let (u, v, _, _) = bounds(&dst);
            let (dy, dx) = (u as isize - t as isize, v as isize - l as isize);
            if src
                .iter()
                .zip(&dst)
                .any(|(&(i, j), &p)| (i.wrapping_add_signed(dy), j.wrapping_add_signed(dx)) != p)
            {
                return None;
            }
            if edge
                && ((dy < 0 && u != 0)
                    || (dy > 0 && b.wrapping_add_signed(dy) + 1 != x.len())
                    || (dx < 0 && v != 0)
                    || (dx > 0 && r.wrapping_add_signed(dx) + 1 != x[0].len()))
            {
                return None;
            }
            let rule = if edge {
                (dy.signum(), dx.signum())
            } else {
                (dy, dx)
            };
            if rules.insert(c, rule).is_some_and(|old| old != rule) {
                return None;
            }
        }
    }
    let (h, w) = shape(test);
    let mut z = vec![vec![0; w]; h];
    for c in 1..10 {
        let src = scene::pixels(test, c);
        if src.is_empty() {
            continue;
        }
        let &(mut dy, mut dx) = rules.get(&c)?;
        if edge {
            let (t, l, b, r) = bounds(&src);
            let dist = |a: usize, b: usize, len: usize, d: isize| {
                if d < 0 {
                    -(a as isize)
                } else if d > 0 {
                    (len - b - 1) as isize
                } else {
                    0
                }
            };
            dy = dist(t, b, h, dy);
            dx = dist(l, r, w, dx);
        }
        for (i, j) in src {
            let v = z
                .get_mut(i.wrapping_add_signed(dy))?
                .get_mut(j.wrapping_add_signed(dx))?;
            if *v != 0 {
                return None;
            }
            *v = c
        }
    }
    Some(z)
}

fn symmetry(g: &Grid, mode: usize) -> Option<Grid> {
    let (h, w) = shape(g);
    let mut z = g.clone();
    for i in 0..h {
        for j in 0..w {
            if g[i][j] == 0 {
                continue;
            }
            for k in 1..=3 {
                if mode != 4 && mode != k {
                    continue;
                }
                let y = if k & 1 != 0 { h - i - 1 } else { i };
                let x = if k & 2 != 0 { w - j - 1 } else { j };
                if z[y][x] != 0 && z[y][x] != g[i][j] {
                    return None;
                }
                z[y][x] = g[i][j];
            }
        }
    }
    Some(z)
}

fn connect(g: &Grid, marker: u8, ink: u8, all: bool) -> Option<Grid> {
    let src = scene::pixels(g, marker);
    if src.len() != 2 {
        return None;
    }
    let (h, w) = shape(g);
    let distance = |from| {
        let mut dist = vec![vec![usize::MAX; w]; h];
        let mut q = VecDeque::from([from]);
        let (a, b): (usize, usize) = from;
        dist[a][b] = 0;
        while let Some((i, j)) = q.pop_front() {
            for (y, x) in [
                (i.wrapping_sub(1), j),
                (i + 1, j),
                (i, j.wrapping_sub(1)),
                (i, j + 1),
            ] {
                if y < h && x < w && dist[y][x] == usize::MAX && (g[y][x] == 0 || g[y][x] == marker)
                {
                    dist[y][x] = dist[i][j] + 1;
                    q.push_back((y, x))
                }
            }
        }
        dist
    };
    let (mut i, mut j) = src[0];
    let dst = src[1];
    let mut z = g.clone();
    let b = distance(dst);
    let n = b[i][j];
    if n == usize::MAX {
        return None;
    }
    if all {
        let a = distance(src[0]);
        for y in 0..h {
            for x in 0..w {
                if g[y][x] == 0 && a[y][x].saturating_add(b[y][x]) == n {
                    z[y][x] = ink
                }
            }
        }
    } else {
        while b[i][j] > 1 {
            (i, j) = [
                (i, j + 1),
                (i + 1, j),
                (i, j.wrapping_sub(1)),
                (i.wrapping_sub(1), j),
            ]
            .into_iter()
            .find(|&(y, x)| y < h && x < w && b[y][x] < b[i][j])?;
            z[i][j] = ink;
        }
    }
    Some(z)
}

fn fit_squares(g: &Grid, seed: u8, ink: u8) -> Option<Grid> {
    let (h, w) = shape(g);
    let mut z = g.clone();
    let p = scene::pixels(g, seed);
    if p.is_empty() {
        return None;
    }
    for (i, j) in p {
        let mut radius = 0;
        for d in 1..=i.min(j).min(h - 1 - i).min(w - 1 - j) {
            if (i - d..=i + d).any(|y| (j - d..=j + d).any(|x| (y, x) != (i, j) && g[y][x] != 0)) {
                break;
            }
            radius = d
        }
        for y in i - radius..=i + radius {
            for x in j - radius..=j + radius {
                if g[y][x] == 0 {
                    z[y][x] = ink
                }
            }
        }
    }
    Some(z)
}

fn edge_marks(g: &Grid, ink: u8, axis: bool) -> Option<Grid> {
    let (h, w) = shape(g);
    let mut z = g.clone();
    for i in 0..h {
        for j in 0..w {
            if g[i][j] != 0 {
                continue;
            }
            let (a, b) = if axis {
                (g[i][0], g[i][w - 1])
            } else {
                (g[0][j], g[h - 1][j])
            };
            if a != 0 && a == b {
                let k = if axis { j } else { i };
                let n = if axis { w } else { h };
                if k < n / 2 {
                    z[i][j] = ink
                }
            }
        }
    }
    Some(z)
}

fn outlines(g: &Grid, outside: u8, inside: u8) -> Option<Grid> {
    let (h, w) = shape(g);
    let mut z = g.clone();
    for p in parts(g, true, false, 0) {
        let (t, l, b, r) = bounds(&p);
        if t == b || l == r {
            continue;
        }
        let mut free = vec![vec![false; w]; h];
        let mut q = VecDeque::new();
        for i in 0..h {
            for j in 0..w {
                if g[i][j] == 0 && (i == 0 || j == 0 || i + 1 == h || j + 1 == w) {
                    free[i][j] = true;
                    q.push_back((i, j))
                }
            }
        }
        while let Some((i, j)) = q.pop_front() {
            for (y, x) in [
                (i.wrapping_sub(1), j),
                (i + 1, j),
                (i, j.wrapping_sub(1)),
                (i, j + 1),
            ] {
                if y < h && x < w && !free[y][x] && g[y][x] == 0 {
                    free[y][x] = true;
                    q.push_back((y, x))
                }
            }
        }
        if !(t..=b).any(|i| (l..=r).any(|j| !free[i][j] && g[i][j] == 0)) {
            continue;
        }
        for y in t.saturating_sub(1)..=(b + 1).min(h - 1) {
            for x in l.saturating_sub(1)..=(r + 1).min(w - 1) {
                if free[y][x] {
                    z[y][x] = outside
                }
            }
        }
        for (i, j) in p {
            for y in i.saturating_sub(1)..=(i + 1).min(h - 1) {
                for x in j.saturating_sub(1)..=(j + 1).min(w - 1) {
                    if g[y][x] == 0 {
                        z[y][x] = if free[y][x] { outside } else { inside }
                    }
                }
            }
        }
    }
    Some(z)
}

fn codebook(xs: &[Grid], ys: &[Grid], test: &Grid, bh: usize, bw: usize) -> Option<Grid> {
    let mut book = BTreeMap::new();
    let patches = |x: &Grid| {
        let (h, w) = shape(x);
        if h % bh != 0 || w % bw != 0 {
            return None;
        }
        let mut v = vec![];
        for i in (0..h).step_by(bh) {
            for j in (0..w).step_by(bw) {
                v.push((
                    i,
                    j,
                    x[i..i + bh]
                        .iter()
                        .map(|r| r[j..j + bw].to_vec())
                        .collect::<Grid>(),
                ))
            }
        }
        Some(v)
    };
    for (x, y) in xs.iter().zip(ys) {
        for (i, j, p) in patches(x)? {
            let c = y[i][j];
            if y[i..i + bh]
                .iter()
                .any(|r| r[j..j + bw].iter().any(|&a| a != c))
            {
                return None;
            }
            if book.insert(p, c).is_some_and(|a| a != c) {
                return None;
            }
        }
    }
    if book.len() < 2 {
        return None;
    }
    let mut z = test.clone();
    for (i, j, p) in patches(test)? {
        let c = *book.get(&p)?;
        for r in &mut z[i..i + bh] {
            r[j..j + bw].fill(c)
        }
    }
    Some(z)
}

fn edge_legend(g: &Grid, vertical: bool) -> Option<Grid> {
    let (h, w) = shape(g);
    let mut z = g.clone();
    let (n, m) = if vertical { (h, w) } else { (w, h) };
    let cell = |i: usize, j: usize| if vertical { g[i][j] } else { g[j][i] };
    if n > m {
        return None;
    }
    let sep = (1..n - 1).find(|&i| (0..m).all(|j| cell(i, j) == cell(i, 0) && cell(i, 0) != 0))?;
    let wall = cell(sep, 0);
    let mut start = 0;
    for end in 0..=m {
        if end < m && !(0..n).all(|i| cell(i, end) == wall) {
            continue;
        }
        let mut paint = None;
        for i in 0..sep {
            for j in start..end {
                let c = cell(i, j);
                if c != 0 && c != wall && paint.replace(c).is_some_and(|old| old != c) {
                    return None;
                }
            }
        }
        for i in sep + 1..n {
            for j in start..end {
                let c = cell(i, j);
                if c != 0 && c != wall {
                    if vertical {
                        z[i][j] = paint?
                    } else {
                        z[j][i] = paint?
                    }
                }
            }
        }
        start = end + 1;
    }
    Some(z)
}

fn slide_pair(input: &Grid, sign: isize) -> Option<Grid> {
    let mut map = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    let freq = counts(input);
    map.swap(0, (0..10).max_by_key(|&i| freq[i])?);
    let g = &paint(input.clone(), &map);
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for c in 1..10 {
        let p = scene::pixels(g, c);
        if p.is_empty() {
            continue;
        }
        let mut up = false;
        let mut down = false;
        for &(i, j) in &p {
            let other = |a| {
                g.get(a)
                    .is_some_and(|r: &Vec<u8>| r[j] != 0 && r[j] != g[i][j])
            };
            up |= other(i.wrapping_sub(1));
            down |= other(i + 1)
        }
        if up == down {
            return None;
        }
        for (i, j) in p {
            *z[i].get_mut(j.wrapping_add_signed(if up { sign } else { -sign }))? = g[i][j]
        }
    }
    Some(paint(z, &map))
}

fn stack(g: &Grid) -> Option<Grid> {
    let (h, w) = shape(g);
    for dir in 0..4 {
        let m = if dir < 2 { w } else { h };
        let pos = |i: usize, j: usize| match dir {
            0 => (i, j),
            1 => (h - 1 - i, j),
            2 => (j, i),
            _ => (j, w - 1 - i),
        };
        let (a, b) = pos(0, 0);
        let ink = g[a][b];
        if ink == 0
            || !(0..m).all(|j| {
                let (y, x) = pos(0, j);
                g[y][x] == ink
            })
        {
            continue;
        }
        return motion::settle(g, 0, dir < 2, dir % 2 == 1, ink, 30);
    }
    None
}
fn linked(g: &Grid, marker: u8, cross: u8) -> Option<Grid> {
    let pts = scene::pixels(g, marker);
    if pts.len() != 2 {
        return None;
    }
    let (i, j) = pts[0];
    let (a, b) = pts[1];
    let n = i.abs_diff(a).max(j.abs_diff(b));
    if i != a && j != b && i.abs_diff(a) != j.abs_diff(b) {
        return None;
    }
    let mut z = g.clone();
    let (dy, dx) = (
        (a as isize - i as isize).signum(),
        (b as isize - j as isize).signum(),
    );
    for k in 1..n as isize {
        let y = i.wrapping_add_signed(k * dy);
        let x = j.wrapping_add_signed(k * dx);
        z[y][x] = if g[y][x] == 0 { marker } else { cross }
    }
    Some(z)
}
fn revolve(g: &Grid, marker: u8, ink: u8, cw: bool) -> Option<Grid> {
    let p = scene::pixels(g, marker);
    if p.len() != 1 {
        return None;
    }
    let (y, x) = p[0];
    let mut z = g.clone();
    for (i, r) in g.iter().enumerate() {
        for (j, &c) in r.iter().enumerate() {
            if c == 0 || c == marker {
                continue;
            }
            let (dy, dx) = (i as isize - y as isize, j as isize - x as isize);
            let (a, b) = if cw { (dx, -dy) } else { (-dx, dy) };
            z[i][j] = ink;
            *z.get_mut(y.wrapping_add_signed(a))?
                .get_mut(x.wrapping_add_signed(b))? = c;
        }
    }
    Some(z)
}
fn mirror_fill(g: &Grid) -> Option<Grid> {
    let (h, w) = shape(g);
    if h != w {
        return None;
    }
    let mut z = g.clone();
    for i in 0..h {
        for j in 0..w {
            let c = g[i][j];
            if c == 0 {
                continue;
            }
            let mut y = i;
            let mut x = j;
            for _ in 0..4 {
                for (a, b) in [
                    (y, x),
                    (h - y - 1, x),
                    (y, w - x - 1),
                    (h - y - 1, w - x - 1),
                ] {
                    if z[a][b] != 0 && z[a][b] != c {
                        return None;
                    }
                    z[a][b] = c
                }

                (y, x) = (x, w - 1 - y)
            }
        }
    }
    Some(z)
}

fn spiral(g: &Grid, c: u8, dir: usize, cw: bool) -> Option<Grid> {
    let p = scene::pixels(g, c);
    if p.len() != 1 {
        return None;
    }
    let (mut y, mut x) = p[0];
    let mut z = g.clone();
    let mut k = dir;
    for n in (2..=2 * g.len().max(g[0].len()) + 2).step_by(2) {
        for _ in 0..2 {
            let (a, b) = [(0isize, 1isize), (1, 0), (0, -1), (-1, 0)][k];
            for _ in 0..n {
                y = y.wrapping_add_signed(a);
                x = x.wrapping_add_signed(b);
                if y >= g.len() || x >= g[0].len() {
                    continue;
                }
                if g[y][x] != 0 {
                    return Some(z);
                }
                z[y][x] = c;
            }
            k = (k + if cw { 1 } else { 3 }) % 4;
        }
    }
    Some(z)
}

fn frame_layers(g: &Grid, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        let (t, l, b, r) = bounds(&p);
        if b <= t + 1 || r <= l + 1 {
            return None;
        }
        let c = g[t][l];
        for i in t..=b {
            for j in l..=r {
                let d = (i - t).min(b - i).min(j - l).min(r - j);
                if d == 0 && g[i][j] != c {
                    return None;
                }
                z[i][j] = match d % 4 {
                    0 | 2 => c,
                    1 => ink,
                    _ => 0,
                }
            }
        }
    }
    Some(z)
}

fn split_rays(g: &Grid, source: u8, dir: usize, turns: usize) -> Option<Grid> {
    let p = scene::pixels(g, source);
    if p.len() != 1 {
        return None;
    }
    let mut z = g.clone();
    let mut q = VecDeque::from([(p[0], dir)]);
    let mut seen = BTreeSet::new();
    while let Some(((i, j), k)) = q.pop_front() {
        if !seen.insert((i, j, k)) {
            continue;
        }
        let (dy, dx) = [(0isize, 1isize), (1, 0), (0, -1), (-1, 0)][k];
        let (y, x) = (i.wrapping_add_signed(dy), j.wrapping_add_signed(dx));
        if y >= g.len() || x >= g[0].len() {
            continue;
        }
        if g[y][x] == 0 {
            z[y][x] = source;
            q.push_back(((y, x), k))
        } else if g[y][x] == source {
            continue;
        } else if turns == 0 {
            for s in [1, 3] {
                q.push_back(((i, j), (k + s) % 4))
            }
        } else {
            q.push_back((
                (i, j),
                (k + if turns & (1 << g[y][x]) != 0 { 1 } else { 3 }) % 4,
            ))
        }
    }
    Some(z)
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut trials = 0;
    let mut hits = vec![];
    for edge in [false, true] {
        trials += 1;
        if let Some(z) = learn_offsets(xs, ys, test, edge) {
            hits.push(("layer_displacement", z))
        }
    }
    for bh in 2..=6 {
        for bw in 2..=6 {
            trials += 1;
            if let Some(z) = codebook(xs, ys, test, bh, bw) {
                hits.push(("tile_dictionary", z))
            }
        }
    }
    let mut check = |name: &'static str, op: &dyn Fn(&Grid) -> Option<Grid>| {
        trials += 1;
        if xs.iter().zip(ys).all(|(x, y)| op(x).as_ref() == Some(y)) {
            if let Some(z) = op(test) {
                if !hits.iter().any(|(k, g)| *k == name && *g == z) {
                    hits.push((name, z))
                }
            }
        }
    };
    check("band_legend", &|g| {
        edge_legend(g, true).or_else(|| edge_legend(g, false))
    });
    check("stack_wall", &stack);
    for sign in [-1, 1] {
        check("contact_shift", &|g| slide_pair(g, sign))
    }
    let mut changed = BTreeSet::new();
    let mut added = BTreeSet::new();
    for (x, y) in xs.iter().zip(ys) {
        for (&a, &b) in x.iter().flatten().zip(y.iter().flatten()) {
            if a != b {
                changed.insert(a);
                added.insert(b);
            }
        }
    }
    if added.len() <= 3 {
        for color in 1..10 {
            if !xs.iter().all(|g| counts(g)[color as usize] > 0) {
                continue;
            }

            for &paint in &added {
                check("line_crossing", &|g| linked(g, color, paint));
                for cw in [false, true] {
                    check("pivot", &|g| revolve(g, color, paint, cw))
                }
            }
        }
    }
    if changed.contains(&0) && added.contains(&0) {
        for axis in [true, false] {
            for diag in [false, true] {
                for mode in 0..5 {
                    for sign in [-1, 1] {
                        check("relative_motion", &|g| rigid(g, diag, mode, axis, sign));
                        check("compound_motion", &|g| {
                            move_pieces(g, diag, false, mode, axis, sign)
                        });
                    }
                }
            }
        }
    }
    if changed == BTreeSet::from([0]) {
        for &a in &added {
            check("frame_layers", &|g| frame_layers(g, a))
        }
        check("mirror_closure", &mirror_fill);
        for k in 1..=4 {
            check("mirror_union", &|g| symmetry(g, k))
        }
        if added.len() == 2 {
            for &a in &added {
                for &b in &added {
                    if a != b {
                        check("inner_outer", &|g| outlines(g, a, b))
                    }
                }
            }
        }
        if added.len() == 1 {
            let c = *added.first().unwrap();

            for axis in [false, true] {
                check("edge_intersection", &|g| edge_marks(g, c, axis))
            }
            for color in 1..10 {
                if !xs.iter().all(|g| counts(g)[color as usize] > 0) {
                    continue;
                }
                for all in [true, false] {
                    check("route", &|g| connect(g, color, c, all))
                }
                check("free_square", &|g| fit_squares(g, color, c));
            }
            if xs.iter().all(|g| counts(g)[c as usize] == 1) {
                let obstacles = (1..10)
                    .filter(|&x| x != c && xs.iter().any(|g| counts(g)[x as usize] > 0))
                    .collect::<Vec<_>>();
                for dir in 0..4 {
                    for cw in [false, true] {
                        check("spiral", &|g| spiral(g, c, dir, cw))
                    }
                    check("split_ray", &|g| split_rays(g, c, dir, 0));
                    if obstacles.len() <= 4 {
                        for mask in 0..1usize << obstacles.len() {
                            let mut turns = 1;
                            for (k, &v) in obstacles.iter().enumerate() {
                                if mask & (1 << k) != 0 {
                                    turns |= 1 << v
                                }
                            }
                            check("turning_ray", &|g| split_rays(g, c, dir, turns))
                        }
                    }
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
    fn routes_avoid_barriers_and_reject_unreachable() {
        let g = vec![vec![5, 1, 5], vec![0, 0, 0]];
        assert_eq!(
            connect(&g, 5, 3, true),
            Some(vec![vec![5, 1, 5], vec![3, 3, 3]])
        );
        assert_eq!(connect(&vec![vec![5, 1, 5]], 5, 3, false), None);
    }
    #[test]
    fn displacement_respects_novel_widths() {
        let g = vec![vec![2, 2, 2, 0, 0, 0, 0], vec![3, 0, 0, 0, 0, 0, 0]];
        assert_eq!(
            rigid(&g, false, 0, false, 1),
            Some(vec![vec![0, 0, 0, 2, 2, 2, 0], vec![0, 3, 0, 0, 0, 0, 0]])
        );
    }
    #[test]
    fn shape_legend_abstains_on_unseen_patterns() {
        let x = vec![vec![1, 0, 0, 1], vec![1, 0, 0, 1]];
        let y = vec![vec![4, 4, 6, 6], vec![4, 4, 6, 6]];
        assert_eq!(
            codebook(&[x.clone()], &[y.clone()], &x, 2, 2),
            Some(y.clone())
        );
        assert!(codebook(&[x], &[y], &vec![vec![1; 2]; 2], 2, 2).is_none());
    }
    #[test]
    fn grid_limits_and_no_implicit_resize() {
        for (h, w) in [(1, 1), (1, 30), (30, 1), (30, 30), (5, 8)] {
            let mut g = vec![vec![0; w]; h];
            g[0][0] = 2;
            let mut y = g.clone();
            y[h - 1][w - 1] = 2;
            let (_, hits) = learn(&[g.clone()], &[y], &g);
            assert!(hits.iter().all(|(_, z)| shape(z) == (h, w)));
        }
    }
}

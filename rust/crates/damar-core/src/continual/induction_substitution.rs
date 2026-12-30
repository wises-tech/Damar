//! Infer object substitutions and changes of reference frame.
use super::*;

fn transpose(g: &Grid) -> Grid {
    (0..g[0].len())
        .map(|x| g.iter().map(|r| r[x]).collect())
        .collect()
}
fn both(g: &Grid, op: fn(&Grid) -> Option<Grid>) -> Option<Grid> {
    op(g).or_else(|| op(&transpose(g)).map(|z| transpose(&z)))
}

fn staircase(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut cells = parts(g, false, true, 0);
    cells.sort_by_key(|p| p[0].1);
    if cells.len() < 2 {
        return None;
    }
    let mut z = vec![vec![0; w]; h];
    let (mut y, mut x) = (0, 0);
    for p in cells {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b + 1 != h || p.len() != (b - t + 1) * (r - l + 1) || y + b - t >= h || x + r - l >= w {
            return None;
        }
        for (i, j) in p {
            z[y + i - t][x + j - l] = g[i][j]
        }
        y += b - t;
        x += r - l;
    }
    Some(z)
}

fn swap_reflect(g: &Grid) -> Option<Grid> {
    let i = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    let mut colors = vec![];
    for (y, row) in g.iter().enumerate() {
        if y != i {
            for &v in row {
                if v != 0 && !colors.contains(&v) {
                    colors.push(v)
                }
            }
        }
    }
    if colors.len() != 2 {
        return None;
    }
    let mut z = g.clone();
    for (y, row) in g.iter().enumerate() {
        if i == y {
            continue;
        }
        for (x, &c) in row.iter().enumerate() {
            if c != 0 {
                let t = (2 * i).checked_sub(y)?;
                if t >= g.len() || g[t][x] != 0 {
                    return None;
                }
                z[t][x] = c;
                z[y][x] = if c == colors[0] { colors[1] } else { colors[0] }
            }
        }
    }
    Some(z)
}

fn anchored(g: &Grid) -> Option<Grid> {
    let mut cells = parts(g, true, false, 0);
    cells.sort_by_key(Vec::len);
    let body = cells.pop()?;
    if cells.is_empty() || body.len() < 2 || cells.iter().any(|p| p.len() != 1) {
        return None;
    }
    let mut z = g.clone();
    for p in cells {
        let (i, j) = p[0];
        let &(y, x) = body.iter().find(|&&(y, x)| g[y][x] == g[i][j])?;
        z[i][j] = 0;
        for &(a, b) in &body {
            if (a, b) == (y, x) {
                continue;
            }
            let r = (i + a).checked_sub(y)?;
            let s = (j + b).checked_sub(x)?;
            *z.get_mut(r)?.get_mut(s)? = g[a][b]
        }
    }
    Some(z)
}

fn exchange(g: &Grid) -> Option<Grid> {
    let mut forms = vec![];
    let mut instances = vec![];
    for p in parts(g, true, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let mut key = p
            .iter()
            .map(|&(y, x)| (y - t, x - l, g[y][x]))
            .collect::<Vec<_>>();
        key.sort();
        let id = forms.iter().position(|q| *q == key).unwrap_or_else(|| {
            forms.push(key);
            forms.len() - 1
        });
        if id > 1 {
            return None;
        }
        instances.push((id, t, l, b, r));
    }
    if forms.len() != 2 {
        return None;
    }
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for (id, t, l, b, r) in instances {
        for &(y, x, c) in &forms[1 - id] {
            if y > b - t || x > r - l {
                return None;
            }
            z[t + y][l + x] = c
        }
    }
    Some(z)
}

fn flood(g: &Grid, wall: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, wall) {
        let mut c = None;
        for &(i, j) in &p {
            if g[i][j] != 0 {
                if c.is_some() && c != Some(g[i][j]) {
                    return None;
                }
                c = Some(g[i][j])
            }
        }
        let a = c?;
        for (i, j) in p {
            z[i][j] = a
        }
    }
    Some(z)
}
fn marker_fill(g: &Grid, wall: u8) -> Option<Grid> {
    let mut z = g.clone();
    let p = parts(g, false, true, wall);
    let mut labels = vec![];
    for q in &p {
        if q.len() == 1 && g[q[0].0][q[0].1] != 0 {
            labels.push(q[0])
        }
    }
    let mut mesh = g.clone();
    for &(i, j) in &labels {
        mesh[i][j] = 0
    }
    for (i, j) in labels {
        let near = |a: usize, b: usize| mesh.get(a).and_then(|r| r.get(b)) == Some(&wall);
        if near(i.wrapping_sub(1), j) && near(i + 1, j)
            || near(i, j.wrapping_sub(1)) && near(i, j + 1)
        {
            mesh[i][j] = wall
        }
    }
    for p in parts(&mesh, false, true, 10) {
        let mut ink = None;
        for &(y, x) in &p {
            if g[y][x] != wall && g[y][x] != 0 {
                if ink.is_some() && ink != Some(g[y][x]) {
                    return None;
                }
                ink = Some(g[y][x])
            }
        }
        let c = ink?;
        for (y, x) in p {
            z[y][x] = c
        }
    }
    Some(z)
}
fn fall(g: &Grid, wall: u8) -> Option<Grid> {
    let mut z = g.clone();
    let c = g.iter().flatten().copied().find(|&v| v != 0 && v != wall)?;
    for j in 0..g[0].len() {
        let b = g.iter().position(|r| r[j] == wall).unwrap_or(g.len());
        for (i, row) in z.iter_mut().enumerate() {
            if row[j] != wall {
                row[j] = if i > b { c } else { 0 }
            }
        }
    }
    Some(z)
}

fn frame_cross(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = vec![vec![0; w]; h];
    let c = *g[0].iter().find(|&&v| v != 0)?;
    let p = parts(g, false, true, c)
        .into_iter()
        .filter(|p| g[p[0].0][p[0].1] != 0)
        .max_by_key(Vec::len)?;
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    if t == b || l == r || p.len() != 2 * (b - t + r - l) {
        return None;
    }
    z[t].fill(c);
    for row in &mut z {
        row[r] = c
    }
    for (i, j) in p {
        z[i][j] = g[i][j]
    }
    Some(z)
}

fn grid_lines(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let cols = (0..w)
        .filter(|&j| g.iter().all(|r| r[j] != 0))
        .collect::<Vec<_>>();
    let rows = (0..h)
        .filter(|&i| g[i].iter().all(|&v| v != 0))
        .collect::<Vec<_>>();
    if rows.is_empty() || cols.is_empty() {
        return None;
    }
    let a = counts(g);
    let c = (1..10).max_by_key(|&v| a[v])? as u8;
    let d = g.iter().flatten().copied().find(|&v| v != 0 && v != c)?;
    let mut z = vec![vec![0; w]; h];
    for &j in &cols {
        for r in &mut z {
            r[j] = c
        }
    }
    for i in rows {
        z[i].fill(c);
        for &j in &cols {
            z[i][j] = d
        }
    }
    Some(z)
}

fn mirror_major(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let f = counts(g);
    let mut colors = (1..10).filter(|&v| f[v] > 0).collect::<Vec<_>>();
    if colors.len() != 2 {
        return None;
    }
    colors.sort_by_key(|&v| f[v]);
    let c = colors[1] as u8;
    let mut z = vec![vec![0; w]; h];
    let points = |ink| {
        g.iter()
            .enumerate()
            .flat_map(move |(y, row)| {
                row.iter()
                    .enumerate()
                    .filter_map(move |(x, &v)| (v == ink).then_some((y, x)))
            })
            .collect::<Vec<_>>()
    };
    let p = points(c);
    let q = points(colors[0] as u8);
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    let (i, j, a, d, _, _) = topology::anatomy(&q);
    let mut dir = if b < i {
        0
    } else if a < t {
        1
    } else if r < j {
        2
    } else if d < l {
        3
    } else {
        return None;
    };
    if a - i > d - j {
        dir = if q.iter().filter(|p| p.0 == i).count() > 1 {
            2
        } else {
            3
        }
    }
    if d - j > a - i {
        let sum = q.iter().map(|p| p.1 - j).sum::<usize>();
        dir = if 2 * sum > q.len() * (d - j) { 0 } else { 1 }
    }
    for (y, x) in p {
        z[y][x] = c;
        let (v, u) = if dir == 0 {
            (2 * b + 1 - y, x)
        } else if dir == 1 {
            ((2 * t).checked_sub(1 + y)?, x)
        } else if dir == 2 {
            (y, 2 * r + 1 - x)
        } else if dir == 3 {
            (y, (2 * l).checked_sub(1 + x)?)
        } else {
            return None;
        };
        *z.get_mut(v)?.get_mut(u)? = c
    }
    Some(z)
}

fn shift_divider(g: &Grid) -> Option<Grid> {
    let w = g[0].len();
    let j = (1..w).find(|&x| g[0][x] != 0 && g.iter().all(|r| r[x] == g[0][x]))?;
    if 2 * j + 1 >= w {
        return None;
    }
    let c = g
        .iter()
        .flat_map(|r| r[..j].iter())
        .copied()
        .find(|&v| v != 0)?;
    let mut z = g.clone();
    for row in &mut z {
        row[j] = 0;
        for a in &mut row[j + 1..=2 * j] {
            if *a != 0 && 2 * j + 1 > w / 2 {
                *a = c
            }
        }
        row[2 * j + 1] = g[0][j];
    }
    Some(z)
}
fn weave(g: &Grid) -> Option<Grid> {
    let n = g.iter().take_while(|r| r[0] != 0).count();
    let j = g[0].iter().rposition(|&x| x == 0)?;
    if n == 0 || j == 0 || j + 1 == g[0].len() {
        return None;
    }
    let colors = &g[0][j + 1..];
    let mut z = g.clone();
    for (i, row) in z.iter_mut().enumerate() {
        row[j..].fill(0);
        row[j] = colors[(i / n) % colors.len()]
    }
    Some(z)
}

fn stretch(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut cells = parts(g, false, true, 0);
    cells.sort_by_key(Vec::len);
    let frame = cells.pop()?;
    if frame.len() < 8 || cells.is_empty() || cells.iter().any(|p| p.len() != 1) {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&frame);
    let (mut a, mut d, mut e, mut f) = (t, l, b, r);
    for p in cells {
        let (y, x) = p[0];
        if y < t {
            a = y + 1
        }
        if y > b {
            e = y - 1
        }
        if x < l {
            d = x + 1
        }
        if x > r {
            f = x - 1
        }
    }
    let ink = g[t][l];
    if ink == 0 {
        return None;
    }
    for (i, row) in z.iter_mut().enumerate().take(e + 1).skip(a) {
        for (j, c) in row.iter_mut().enumerate().take(f + 1).skip(d) {
            let vertical = j == d || j == f || (j > l && j < r && (t..=b).all(|y| g[y][j] == ink));
            let horizontal =
                i == a || i == e || (i > t && i < b && (l..=r).all(|x| g[i][x] == ink));
            *c = if vertical || horizontal { ink } else { 0 }
        }
    }
    Some(z)
}
fn bounce(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let k = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    for (i, row) in g.iter().enumerate() {
        if i == k {
            continue;
        }
        for (j, &c) in row.iter().enumerate() {
            if c == 0 {
                continue;
            }
            z[i][j] = 0;
        }
    }
    for (i, row) in g.iter().enumerate() {
        if i == k {
            continue;
        }
        for (j, &c) in row.iter().enumerate() {
            if c == 0 {
                continue;
            }
            if i < k && i + 2 == k {
                for d in 0..g[0].len() {
                    let y = if i < k {
                        k.checked_sub(1 + d)
                    } else {
                        Some(k + 1 + d)
                    };
                    if let Some(y) = y.filter(|&y| y < g.len()) {
                        if j >= d {
                            z[y][j - d] = c
                        }
                        if j + d < row.len() {
                            z[y][j + d] = c
                        }
                    }
                }
            } else {
                *z.get_mut(i + 1)?.get_mut(j)? = c
            }
        }
    }
    Some(z)
}
fn endpoints(g: &Grid, marker: u8, map: &[Option<u8>; 10], cols: bool) -> Option<Grid> {
    let mut z = g.clone();
    let mut any = false;
    for (y, r) in g.iter().enumerate() {
        for (x, &v) in r.iter().enumerate() {
            if v != marker {
                continue;
            }
            if cols {
                if let Some(i) = (y + 1..g.len()).find(|&i| g[i][x] == v) {
                    any = true;
                    for j in y + 1..i {
                        z[j][x] = map[g[j][x] as usize]?
                    }
                }
            } else if let Some(i) = (x + 1..r.len()).find(|&i| r[i] == v) {
                any = true;
                for j in x + 1..i {
                    z[y][j] = map[r[j] as usize]?
                }
            }
        }
    }
    any.then_some(z)
}
fn nearby(g: &Grid, metric: usize) -> Option<Grid> {
    let mut cells = parts(g, false, true, 0);
    cells.sort_by_key(Vec::len);
    let shape = cells.pop()?;
    if shape.len() < 2 || cells.is_empty() || cells.iter().any(|p| p.len() > 1) {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&shape);
    let (y, x) = cells.iter().map(|p| p[0]).min_by_key(|&(y, x)| {
        let (a, d) = ((2 * y).abs_diff(t + b), (2 * x).abs_diff(l + r));
        match metric {
            0 => a * a + d * d,
            1 => a + d,
            2 => a.max(d),
            _ => shape
                .iter()
                .map(|&(i, j)| {
                    let (u, v) = (y.abs_diff(i), x.abs_diff(j));
                    if metric == 3 {
                        u + v
                    } else {
                        u * u + v * v
                    }
                })
                .min()
                .unwrap(),
        }
    })?;
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for (i, j) in shape {
        z[i][j] = g[y][x]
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
    fit("extend_frame", &stretch);
    fit("bounce", &bounce);
    for k in 0..5 {
        fit("nearest_shape_color", &|g| nearby(g, k))
    }
    let mut map = [None; 10];
    for (x, y) in xs.iter().zip(ys) {
        for (&u, &v) in x.iter().flatten().zip(y.iter().flatten()) {
            if u != v {
                map[u as usize] = Some(v)
            }
        }
    }
    for c in 1..10u8 {
        if !xs
            .iter()
            .all(|x| x.iter().flatten().filter(|&&a| a == c).count() >= 2)
        {
            continue;
        }
        fit("endpoint_map", &|g| {
            let rows = g
                .iter()
                .map(|r| r.iter().filter(|&&a| a == c).count())
                .max()?;
            let cols = (0..g[0].len())
                .map(|j| g.iter().filter(|r| r[j] == c).count())
                .max()?;
            let p = parts(g, false, true, 10)
                .into_iter()
                .flatten()
                .filter(|&(y, x)| g[y][x] == c)
                .collect::<Vec<_>>();
            if p.len() < 2 {
                return None;
            }
            let (t, l, b, r, _, _) = topology::anatomy(&p);
            endpoints(g, c, &map, rows == 1 || cols > 1 && b - t > r - l)
        });
    }
    fit("stair_pack", &staircase);
    fit("reflect_swap", &|g| both(g, swap_reflect));
    fit("anchor_copy", &anchored);
    fit("exchange_shapes", &exchange);
    fit("cross_to_corner", &frame_cross);
    fit("repair_lattice", &grid_lines);
    fit("mirror_major", &mirror_major);
    fit("shift_divider", &shift_divider);
    fit("weave", &weave);
    for c in 1..10u8 {
        if xs[0].iter().flatten().any(|&v| v == c) {
            fit("marker_fill", &|g| marker_fill(g, c));
            fit("partition_fill", &|g| flood(g, c));
            fit("barrier", &|g| fall(g, c));
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shift_preserves_anchor_hole() {
        let g = vec![
            vec![1, 2, 0, 0, 0],
            vec![3, 0, 0, 0, 0],
            vec![0, 0, 0, 1, 0],
            vec![0; 5],
        ];
        let z = anchored(&g).unwrap();
        assert_eq!(z[2][3], 0);
        assert_eq!(z[2][4], 2);
        assert_eq!(z[3][3], 3)
    }
    #[test]
    fn remap_and_reflect() {
        let g = vec![vec![4, 6], vec![7, 7], vec![0, 0]];
        assert_eq!(
            swap_reflect(&g),
            Some(vec![vec![6, 4], vec![7, 7], vec![4, 6]])
        )
    }
    #[test]
    fn unknown_anchor_fails() {
        assert!(anchored(&vec![vec![2, 2, 0, 3]]).is_none())
    }
}

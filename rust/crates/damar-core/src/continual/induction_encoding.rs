//! Infer encodings from directional markers, line segments and isolated regions.
use super::*;
fn diamond(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if t != b && l != r {
            return None;
        }
        for (i, j) in p {
            let n = if t == b {
                (j - l).min(r - j)
            } else {
                (i - t).min(b - i)
            };
            for d in 1..=n {
                for s in [-1, 1] {
                    let y = i.checked_add_signed(if t == b { s * d as isize } else { 0 })?;
                    let x = j.checked_add_signed(if t == b { 0 } else { s * d as isize })?;
                    *z.get_mut(y)?.get_mut(x)? = c
                }
            }
        }
    }
    Some(z)
}
fn pin(g: &Grid, axis: u8, mark: u8) -> Option<Grid> {
    let mut pts = vec![];
    let mut keys = vec![];
    let mut origin = None;
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == axis {
                if origin.is_some() {
                    return None;
                }
                origin = Some((i, j))
            } else if v == mark {
                keys.push((i, j))
            } else if v != 0 {
                pts.push((i, j, v))
            }
        }
    }
    let (a, b) = origin?;
    if keys.is_empty() || pts.is_empty() {
        return None;
    }
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for (i, j) in keys {
        for &(y, x, c) in &pts {
            *z.get_mut((i + y).checked_sub(a)?)?
                .get_mut((j + x).checked_sub(b)?)? = c
        }
    }
    Some(z)
}
fn tip(g: &Grid, v: u8, h: u8) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b < t + 2 || r < l + 2 {
            return None;
        }
        let mut sides = vec![];
        for i in [t, b] {
            if p.iter().filter(|&&(a, _)| a == i).count() == 1 {
                sides.push((true, i == t))
            }
        }
        for j in [l, r] {
            if p.iter().filter(|&&(_, a)| a == j).count() == 1 {
                sides.push((false, j == l))
            }
        }
        if sides.len() != 1 {
            return None;
        }
        let (vertical, first) = sides[0];
        for (i, j) in p {
            let (y, x) = match (vertical, first) {
                (true, true) => (2 * b + 2 - i, j),
                (true, false) => ((2 * t).checked_sub(i + 2)?, j),
                (false, true) => (i, 2 * r + 2 - j),
                (false, false) => (i, (2 * l).checked_sub(j + 2)?),
            };
            if let Some(q) = z.get_mut(y).and_then(|row| row.get_mut(x)) {
                *q = if vertical { v } else { h }
            }
        }
    }
    Some(z)
}
fn tiles(g: &Grid, labels: [u8; 5]) -> Option<Grid> {
    let rows = (0..g.len())
        .filter(|&i| g[i][0] != 0 && g[i].iter().all(|&v| v == g[i][0]))
        .collect::<Vec<_>>();
    let cols = (0..g[0].len())
        .filter(|&j| g[0][j] != 0 && g.iter().all(|r| r[j] == g[0][j]))
        .collect::<Vec<_>>();
    let (&top, &bottom, &left, &right) = (rows.first()?, rows.last()?, cols.first()?, cols.last()?);
    let mut z = g.clone();
    for (i, row) in z.iter_mut().enumerate() {
        for (j, v) in row.iter_mut().enumerate() {
            if *v != 0 {
                continue;
            }
            *v = if i < top && j < left {
                labels[0]
            } else if i < top && j > right {
                labels[1]
            } else if i > bottom && j < left {
                labels[2]
            } else if i > bottom && j > right {
                labels[3]
            } else if i > top && i < bottom && j > left && j < right {
                labels[4]
            } else {
                0
            }
        }
    }
    Some(z)
}
fn pip(g: &Grid, labels: [u8; 2]) -> Option<Grid> {
    let mut nums = [0usize; 2];
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b != t + 1 || r != l + 2 || p.len() != 4 {
            return None;
        }
        let k = usize::from(p.iter().filter(|&&(i, _)| i == t).count() == 3);
        nums[k] += 1
    }
    let mut z = vec![vec![0; 6]; 3];
    for (k, n) in nums.into_iter().enumerate() {
        if n > 4 {
            return None;
        }
        for d in 0..n {
            z[(d % 2) * 2][3 * k + (d / 2) * 2] = labels[k]
        }
    }
    Some(z)
}
fn diagonal(g: &Grid, c: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut best = vec![];
    let wall = g[0][0];
    for j in (0..g[0].len()).rev() {
        for dir in [-1, 1] {
            let mut pts = vec![];
            for i in 1..g.len() {
                let Some(x) = j
                    .checked_add_signed(dir * (i - 1) as isize)
                    .filter(|&x| x < g[0].len())
                else {
                    break;
                };
                if g[i][x] == wall {
                    break;
                }
                pts.push((i, x))
            }
            if pts.len() > best.len() {
                best = pts
            }
        }
    }
    for (i, j) in best {
        z[i][j] = c
    }
    Some(z)
}
fn walk(g: &Grid, rows: usize, cols: usize, marker: u8) -> Option<Grid> {
    if g.len() != 2 {
        return None;
    }
    let mut z = vec![vec![0; cols]; rows];
    let mut pos = cols / 2;
    z[0][pos] = marker;
    let mut c = 0;
    let mut step = 1;
    let mut j = 0;
    while j < g[0].len() {
        if g[1][j] == 0 {
            j += 1;
            continue;
        }
        let start = j;
        while j < g[0].len() && g[1][j] != 0 {
            j += 1
        }
        let p = g[0][start..j].iter().position(|&v| v != 0)?;
        if j - start == 1 {
            *z.get_mut(step)?.get_mut(pos)? = g[1][start];
            step += 1
        }
        let row = z.get_mut(step)?;
        step += 1;
        for k in 0..j - start {
            c = g[1][start + k];
            *row.get_mut((pos + k).checked_sub(p)?)? = c
        }
        pos = if p == 0 {
            pos + j - start - 1
        } else {
            pos.checked_sub(p)?
        };
    }
    for row in &mut z[step..] {
        *row.get_mut(pos)? = c
    }
    Some(z)
}
fn steer(g: &Grid, c: u8) -> Option<Grid> {
    let mut keys = vec![];
    let mut pts = vec![];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == c {
                keys.push((i, j))
            } else if v != 0 {
                pts.push((i, j))
            }
        }
    }
    if keys.len() != 4 || pts.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&pts);
    if b - t != r - l || pts.len() != (r - l + 1) * (b - t + 1) {
        return None;
    }
    let corners = [
        (t.checked_sub(1)?, l.checked_sub(1)?),
        (t - 1, r + 1),
        (b + 1, r + 1),
        (b + 1, l - 1),
    ];
    let mut start = None;
    let mut end = None;
    for (k, &(y, x)) in corners.iter().enumerate() {
        match keys
            .iter()
            .filter(|&&(i, j)| i.abs_diff(y) <= 1 && j.abs_diff(x) <= 1)
            .count()
        {
            1 => start = Some(k),
            3 => end = Some(k),
            _ => {}
        }
    }
    let (a, d) = (start?, end?);
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let (y, x) = corners[d];
    *z.get_mut(y)?.get_mut(x)? = c;
    for (i, j) in pts {
        let (mut u, mut v) = (i - t, j - l);
        for _ in 0..(d + 4 - a) % 4 {
            (u, v) = (v, r - l - u)
        }
        z[t + u][l + v] = g[i][j]
    }
    Some(z)
}
fn sparse_mirror(g: &Grid, c: u8) -> Option<Grid> {
    let mut pts = vec![];
    let mut keys = vec![];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == c {
                pts.push((i, j))
            } else if v != 0 {
                keys.push((i, j, v))
            }
        }
    }
    if pts.len() < 2 || keys.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&pts);
    let mut z = g.clone();
    for (i, j, v) in keys {
        if i >= t && i <= b {
            let &(_, q) = pts.iter().find(|&&(y, _)| y == i)?;
            for &(a, d) in &pts {
                *z[a].get_mut((j + q).checked_sub(d)?)? = v
            }
        } else if j >= l && j <= r {
            let &(q, _) = pts.iter().find(|&&(_, x)| x == j)?;
            for &(a, d) in &pts {
                *z.get_mut((i + q).checked_sub(a)?)?.get_mut(d)? = v
            }
        } else {
            return None;
        }
    }
    Some(z)
}
fn shelves(g: &Grid) -> Option<Grid> {
    let mut groups = parts(g, false, true, 0);
    if groups.len() != 4 {
        return None;
    }
    groups.sort_by_key(|p| topology::anatomy(p).1);
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let mut x = 0;
    while !groups.is_empty() {
        let c = g[groups[0][0].0][groups[0][0].1];
        let mut objs = vec![];
        groups.retain(|p| {
            if g[p[0].0][p[0].1] == c {
                objs.push(p.clone());
                false
            } else {
                true
            }
        });
        if objs.len() != 2 {
            return None;
        }
        let mut y = g.len();
        let mut width = 0;
        for p in objs {
            let (t, l, b, r, _, _) = topology::anatomy(&p);
            y = y.checked_sub(b - t + 1)?;
            for (i, j) in p {
                *z[y + i - t].get_mut(x + j - l)? = c
            }
            width = width.max(r - l + 1);
            y = y.saturating_sub(1);
        }
        x += width + 1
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

    let f = counts(&xs[0]);
    let target = counts(&ys[0]);
    let (h, w) = (ys[0].len(), ys[0][0].len());
    if h == 3 && w == 6 {
        fit("orientation_pips", &|g| pip(g, [ys[0][0][0], ys[0][0][3]]))
    }
    if xs[0].len() == 2 {
        fit("command_path", &|g| walk(g, h, w, ys[0][0][w / 2]))
    }
    if xs[0].len() != h || xs[0][0].len() != w {
        return (trials, hits);
    }
    fit("ordered_shelves", &shelves);
    let y = &ys[0];
    let labels = [y[0][0], y[0][w - 1], y[h - 1][0], y[h - 1][w - 1]];
    for c in 1..10 {
        if target[c] > 0 && f[c] == 0 {
            fit("bar_diamond", &|g| diamond(g, c as u8));
            fit("free_diagonal", &|g| diagonal(g, c as u8));
            fit("cell_roles", &|g| {
                tiles(g, [labels[0], labels[1], labels[2], labels[3], c as u8])
            });
            for b in 1..10 {
                if b != c && target[b] > 0 && f[b] == 0 {
                    fit("tab_mirror", &|g| tip(g, c as u8, b as u8))
                }
            }
        }
        if f[c] > 0 {
            fit("sparse_mirror", &|g| sparse_mirror(g, c as u8));
            fit("corner_turn", &|g| steer(g, c as u8))
        }
        if f[c] == 1 && target[c] == 0 {
            for b in 1..10 {
                if b != c && f[b] > 0 && target[b] == 0 {
                    fit("pin_origin", &|g| pin(g, c as u8, b as u8))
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
    fn diamond_even_and_odd() {
        let x = vec![vec![0; 4], vec![4; 4], vec![0; 4]];
        assert_eq!(diamond(&x, 7).unwrap()[0], vec![0, 7, 7, 0]);
        assert_eq!(diamond(&vec![vec![1; 3]], 7), None);
    }
    #[test]
    fn walk_rejects_undersized_canvas() {
        let g = vec![vec![1, 0, 0, 1], vec![1, 1, 0, 1]];
        assert_eq!(walk(&g, 2, 3, 2), None);
        assert_eq!(walk(&g, 4, 3, 2).unwrap()[3], vec![0, 0, 1]);
    }
    #[test]
    fn pin_uses_relative_coordinates() {
        let g = vec![vec![3, 8, 0, 4], vec![0; 4]];
        assert_eq!(pin(&g, 3, 4), None);
        assert_eq!(pin(&g, 8, 4).unwrap()[0], vec![0, 0, 3, 0]);
    }
}

//! Shared spatial anchors and tile placement by intrinsic properties.
use super::*;

fn shift(g: &Grid, mode: usize, anchor: u8) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = vec![vec![0; w]; h];
    let mut cells = parts(g, false, true, 0);
    if cells.is_empty() || cells.len() > 60 {
        return None;
    }
    let baseline = g.iter().position(|r| r.contains(&anchor));
    cells.sort_by_key(|p| std::cmp::Reverse(p[0].0));
    let mut floors = vec![h; w];
    let mut roof = vec![0; w];
    if mode == 2 {
        cells.sort_by_key(|p| {
            let (t, _, b, _, n, _) = topology::anatomy(p);
            if n > 0 {
                t
            } else {
                2 * h - b
            }
        })
    }
    for p in cells {
        let (t, l, b, r, n, _) = topology::anatomy(&p);
        let dy = b - t;
        let dx = r - l;
        let (i, j) = match mode {
            0 => (t, l + dx + 1),
            1 => (baseline?, l),
            2 if n > 0 => {
                let y = *roof[l..=r].iter().max()?;
                roof[l..=r].fill(y + dy + 1);
                (y, l)
            }
            2 => {
                let level = *floors[l..=r].iter().min()?;
                let top = level.checked_sub(dy + 1)?;
                floors[l..=r].fill(top);
                (top, l)
            }
            _ => return None,
        };
        for (y, x) in p {
            let v = z.get_mut(i + y - t)?.get_mut(j + x - l)?;
            if *v != 0 {
                return None;
            }
            *v = g[y][x]
        }
    }
    Some(z)
}
fn toward(g: &Grid, axis: usize) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = vec![vec![0; w]; h];
    for p in parts(g, false, true, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        for (y, x) in p {
            let (i, j) = match axis {
                0 => (y - t, x),
                1 => (y + h - 1 - b, x),
                2 => (y, x - l),
                _ => (y, x + w - 1 - r),
            };
            if z[i][j] != 0 {
                return None;
            }
            z[i][j] = g[y][x]
        }
    }
    Some(z)
}
fn color(g: &Grid) -> Option<u8> {
    let &c = g.iter().flatten().find(|&&v| v != 0)?;
    g.iter().flatten().all(|&v| v == 0 || v == c).then_some(c)
}
fn center(g: &Grid, guide: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut row = vec![];
    let mut col = vec![];
    for (i, r) in g.iter().enumerate() {
        for (j, &v) in r.iter().enumerate() {
            if v == guide {
                if !row.contains(&i) {
                    row.push(i)
                }
                if !col.contains(&j) {
                    col.push(j)
                }
            } else {
                z[i][j] = 0
            }
        }
    }
    if row.len() < 2 || col.len() < 2 {
        return None;
    }
    col.sort();
    let dy = row[1] - row[0];
    let dx = col[1] - col[0];
    if dx < 3 || dy < 3 {
        return None;
    }
    for p in parts(g, false, true, 0) {
        if g[p[0].0][p[0].1] == guide {
            continue;
        }
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if t < row[0] || l < col[0] || b - t + 2 >= dy || r - l + 2 >= dx {
            return None;
        }
        let a = row[0] + (t - row[0]) / dy * dy + (dy - (b - t)) / 2;
        let d = col[0] + (l - col[0]) / dx * dx + (dx - (r - l)) / 2;
        for (y, x) in p {
            *z.get_mut(a + y - t)?.get_mut(d + x - l)? = g[y][x]
        }
    }
    Some(z)
}
fn slots(g: &Grid) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let c = g[h - 1][0];
    if c == 0 || h < 3 || g[h - 1].iter().any(|&v| v != c) {
        return None;
    }
    let mut z = vec![vec![0; w]; h];
    let mut pieces = vec![];
    for p in parts(g, false, true, 0) {
        if g[p[0].0][p[0].1] == c {
            for (i, j) in p {
                z[i][j] = c
            }
        } else {
            pieces.push(p)
        }
    }
    let mut j = 0;
    while j < w {
        if z[h - 2][j] != 0 {
            j += 1;
            continue;
        }
        let l = j;
        while j < w && z[h - 2][j] == 0 {
            j += 1
        }
        let k = pieces.iter().position(|p| p.len() == 2 * (j - l))?;
        let p = pieces.remove(k);
        let v = g[p[0].0][p[0].1];
        for r in &mut z[h - 3..h - 1] {
            r[l..j].fill(v)
        }
    }
    pieces.is_empty().then_some(z)
}

fn tiles(g: &Grid, ink: u8, radial: bool) -> Option<Grid> {
    let mut z = g.clone();
    let cells = parts(g, false, false, 0);
    if cells.len() != 9 {
        return None;
    }
    let mut all = vec![];
    let mut pos = vec![];
    for p in cells {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        let n = b - t + 1;
        if n != r - l + 1 || n * n != p.len() {
            return None;
        }
        let tile = g[t..=b]
            .iter()
            .map(|row| row[l..=r].to_vec())
            .collect::<Grid>();
        let (mut dy, mut dx, mut count) = (0i32, 0i32, 0);
        for (y, x) in p {
            if g[y][x] == ink {
                dy += (2 * y) as i32 - (b + t) as i32;
                dx += (2 * x) as i32 - (r + l) as i32;
                count += 1;
            }
        }
        let order = if radial {
            (dy.signum() + 1) * 3 + dx.signum() + 1
        } else {
            count
        };
        all.push((order, tile));
        pos.push((t, l));
    }
    pos.sort();
    all.sort_by_key(|a| a.0);
    if all
        .windows(2)
        .any(|w| w[0].0 == w[1].0 || w[0].1.len() != w[1].1.len())
    {
        return None;
    }
    for (k, (_, tile)) in all.iter().enumerate() {
        let (t, l) = pos[if radial { k } else { (2 - k / 3) * 3 + k % 3 }];
        for (i, row) in tile.iter().enumerate() {
            z[t + i][l..l + row.len()].copy_from_slice(row)
        }
    }
    Some(z)
}
fn magnetic(g: &Grid, fixed: u8) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = g.clone();
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == 0 || v == fixed {
                continue;
            }
            let mut near = vec![];
            for (a, b) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let (mut y, mut x) = (i, j);
                for d in 1..h.max(w) {
                    let (Some(u), Some(k)) = (y.checked_add_signed(a), x.checked_add_signed(b))
                    else {
                        break;
                    };
                    if u >= h || k >= w {
                        break;
                    }
                    if g[u][k] != 0 {
                        if g[u][k] == fixed {
                            near.push((d, y, x))
                        }
                        break;
                    }
                    y = u;
                    x = k
                }
            }
            if let Some(&(_, y, x)) = near.iter().min() {
                if (y, x) != (i, j) && z[y][x] != 0 {
                    return None;
                }
                z[i][j] = 0;
                z[y][x] = v
            }
        }
    }
    Some(z)
}
fn distribute(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    let mut counts = [0usize; 10];
    let mut frames = vec![];
    for p in parts(g, false, true, 0) {
        if p.len() == 1 {
            let (i, j) = p[0];
            counts[g[i][j] as usize] += 1;
            z[i][j] = 0;
        } else {
            let (t, l, b, r, holes, _) = topology::anatomy(&p);
            if holes != 1 || b < t + 2 || r < l + 2 {
                return None;
            }
            frames.push((t, l, b, r))
        }
    }
    if frames.is_empty() {
        return None;
    }
    for (t, l, b, r) in frames {
        let size = ((b - t - 1) * (r - l - 1)).div_ceil(2);
        let v = counts.iter().position(|&k| k == size)?;
        counts[v] = 0;
        for i in t + 1..b {
            for j in l + 1..r {
                if (i + j - t - l) % 2 == 0 {
                    z[i][j] = v as u8
                }
            }
        }
    }
    Some(z)
}

fn two_gravity(g: &Grid, ink: u8, reverse: bool) -> Option<Grid> {
    let mut z = g.clone();
    let mut colors = vec![];
    for row in g {
        for &v in row {
            if v != ink && !colors.contains(&v) {
                colors.push(v)
            }
        }
    }
    if colors.len() != 2 {
        return None;
    }
    if reverse {
        colors.reverse()
    }
    for row in &mut z {
        let mut j = 0;
        while j < row.len() {
            let a = j;
            let c = *row[a..].iter().find(|&&x| x != ink)?;
            let mut n = 0;
            while j < row.len() && (row[j] == ink || row[j] == c) {
                if row[j] == ink {
                    n += 1
                }
                j += 1
            }
            row[a..j].fill(c);
            if c == colors[0] {
                row[a..a + n].fill(ink)
            } else {
                row[j - n..j].fill(ink)
            }
        }
    }
    Some(z)
}
fn relative_bg(g: &Grid) -> Option<Grid> {
    let freq = counts(g);
    let bg = (0..10).max_by_key(|&i| freq[i])? as u8;
    let mut z = vec![vec![bg; g[0].len()]; g.len()];
    for p in parts(g, false, true, bg) {
        let lower = p
            .iter()
            .any(|&(i, j)| i > 0 && g[i - 1][j] != bg && g[i - 1][j] != g[i][j]);
        for (i, j) in p {
            let x = if lower { j + 1 } else { j.checked_sub(1)? };
            *z[i].get_mut(x)? = g[i][j]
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
    if xs.iter().zip(ys).any(|(x, y)| counts(x) != counts(y)) {
        return (0, hits);
    }
    for k in [0, 2] {
        fit("relative_alignment", &|g| shift(g, k, 0))
    }
    fit("split_layers", &relative_bg);
    fit("frame_distribution", &distribute);
    for c in 0..10u8 {
        if xs[0].iter().flatten().any(|&v| v == c) {
            if c != 0 {
                fit("magnetic", &|g| magnetic(g, c))
            }
            for reverse in [false, true] {
                fit("partition_gravity", &|g| two_gravity(g, c, reverse))
            }
        }
    }
    fit("slot_area", &slots);
    fit("radial_tiles", &|g| {
        let f = counts(g);
        let ink = (1..10).filter(|&i| f[i] != 0).min_by_key(|&i| f[i])?;
        tiles(g, ink as u8, true)
    });
    for c in 1..10u8 {
        if xs[0].iter().flatten().any(|&v| v == c) {
            fit("color_baseline", &|g| shift(g, 1, c));
            fit("center_guides", &|g| center(g, c));
            fit("tile_order", &|g| tiles(g, c, false))
        }
    }
    let mut dirs = [None; 10];
    for (g, y) in xs.iter().zip(ys) {
        let Some(c) = color(g) else {
            return (trials, hits);
        };
        let Some(k) = (0..4).find(|&k| toward(g, k).as_ref() == Some(y)) else {
            return (trials, hits);
        };
        dirs[c as usize] = Some(k)
    }
    fit("color_direction", &|g| toward(g, dirs[color(g)? as usize]?));
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn align_by_hole() {
        let g = vec![
            vec![0; 6],
            vec![2, 2, 2, 0, 0, 0],
            vec![2, 0, 2, 0, 3, 0],
            vec![2, 2, 2, 3, 3, 3],
            vec![0; 6],
        ];
        let z = shift(&g, 2, 0).unwrap();
        assert_eq!(z[0], vec![2, 2, 2, 0, 0, 0]);
        assert_eq!(z[4], vec![0, 0, 0, 3, 3, 3]);
    }
    #[test]
    fn align_to_color_in_new_location() {
        let g = vec![vec![3, 0, 0], vec![0, 0, 4], vec![0; 3]];
        assert_eq!(shift(&g, 1, 4).unwrap()[1], vec![3, 0, 4]);
        assert!(shift(&g, 1, 7).is_none());
    }
    #[test]
    fn no_room_does_not_clip() {
        assert!(shift(&vec![vec![0, 1, 1]], 0, 0).is_none());
    }
}

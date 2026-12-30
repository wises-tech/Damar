//! Infer smaller output layouts by aligning fragments or interpreting stroke commands.
use super::*;
fn crop(g: &Grid, mask: u8, diag: bool) -> Option<Grid> {
    let pts = g
        .iter()
        .enumerate()
        .flat_map(|(i, row)| {
            row.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v == mask).then_some((i, j)))
        })
        .collect::<Vec<_>>();
    if pts.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&pts);
    if (b - t + 1) * (r - l + 1) != pts.len() {
        return None;
    }
    let z = restore::restore_patch(g, mask, diag, true)?;
    Some(z[t..=b].iter().map(|row| row[l..=r].to_vec()).collect())
}
fn bands(g: &Grid, reset: bool) -> Option<Grid> {
    let mut z = vec![vec![]; g.len()];
    let mut j = 0;
    let mut pos: Option<usize> = None;
    while j < g[0].len() {
        if g.iter().all(|r| r[j] == 0) {
            j += 1;
            continue;
        }
        let a = j;
        while j < g[0].len() && g.iter().any(|r| r[j] != 0) {
            j += 1
        }
        let top = g.iter().position(|r| r[a..j].iter().any(|&v| v != 0))?;
        let bot = g.iter().rposition(|r| r[a..j].iter().any(|&v| v != 0))?;
        let offset = match pos {
            None => top,
            Some(_) if bot == top => {
                if top == 0 {
                    g.len() - 1
                } else {
                    1.min(g.len() - 1)
                }
            }
            Some(v) => v.min(g.len() - 1 - (bot - top)),
        };
        if pos.is_none() {
            pos = Some(top)
        } else if reset && bot - top + 1 == g.len() {
            pos = Some(1.min(g.len() - 1))
        }
        for (i, row) in z.iter_mut().enumerate() {
            if i >= offset && i - offset <= bot - top {
                row.extend_from_slice(&g[top + i - offset][a..j])
            } else {
                row.extend(std::iter::repeat(0).take(j - a))
            }
        }
    }
    if pos.is_some() {
        Some(z)
    } else {
        None
    }
}
fn commands(g: &Grid) -> Option<(Grid, Vec<u8>)> {
    let col = (1..g[0].len()).find(|&j| g[0][j] != 0 && g.iter().all(|r| r[j] == g[0][j]))?;
    if col + 1 == g[0].len() {
        return None;
    }
    let mut code = vec![];
    for j in (0..col).step_by(4) {
        for i in (0..g.len()).step_by(4) {
            let c = *g[i..(i + 3).min(g.len())]
                .iter()
                .flat_map(|r| &r[j..(j + 3).min(col)])
                .find(|&&v| v != 0)?;
            code.push(c)
        }
    }
    Some((g.iter().map(|r| r[col + 1..].to_vec()).collect(), code))
}
fn stroke(z: &mut Grid, i: usize, j: usize, c: u8, dir: isize, n: usize) -> Option<(usize, usize)> {
    let mut x = j;
    let mut y = i;
    for k in 0..n {
        if k > 0 {
            if dir == 0 {
                y += 1
            } else {
                x = x.checked_add_signed(dir)?
            }
        }
        *z.get_mut(y)?.get_mut(x)? = c
    }
    Some((y + 1, x))
}
type Book = [Option<(isize, usize)>; 10];
fn walk(g: &Grid, book: &Book) -> Option<Grid> {
    let (mut z, keys) = commands(g)?;
    let mut x = z[0].iter().position(|&v| v != 0)?;
    let mut y = 1;
    for c in keys {
        let (d, n) = book[c as usize]?;
        (y, x) = stroke(&mut z, y, x, c, d, n)?
    }
    Some(z)
}
fn decode(xs: &[Grid], ys: &[Grid]) -> Option<Book> {
    let mut book = [None; 10];
    for (g, t) in xs.iter().zip(ys) {
        let (mut z, keys) = commands(g)?;
        if z.len() != t.len() || z[0].len() != t[0].len() {
            return None;
        }
        let mut x = z[0].iter().position(|&v| v != 0)?;
        let mut y = 1;
        for (k, &c) in keys.iter().enumerate() {
            if t.get(y)?[x] != c {
                return None;
            }
            let (dir, n) = if let Some(v) = book[c as usize] {
                v
            } else {
                let mut d = 0;
                let mut n = 1;
                for v in [-1, 1] {
                    if x.checked_add_signed(v)
                        .is_some_and(|j| t[y].get(j) == Some(&c))
                    {
                        d = v;
                        break;
                    }
                }
                if d == 0 {
                    while t.get(y + n).is_some_and(|r| r[x] == c) {
                        n += 1
                    }
                    n /= keys[k..].iter().take_while(|&&q| q == c).count()
                } else {
                    n = t[y].iter().filter(|&&q| q == c).count()
                }
                if n == 0 {
                    return None;
                }
                book[c as usize] = Some((d, n));
                (d, n)
            };
            (y, x) = stroke(&mut z, y, x, c, dir, n)?
        }
        if z != *t {
            return None;
        }
    }
    Some(book)
}
fn classify(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    let dominant = |g: &Grid| {
        let f = counts(g);
        (1..10).max_by_key(|&c| f[c])
    };
    let query = dominant(test)?;
    let labels = xs
        .iter()
        .zip(ys)
        .filter(|(x, _)| dominant(x) == Some(query))
        .map(|(_, y)| y)
        .collect::<Vec<_>>();
    let first = *labels.first()?;
    let (h, w) = (first.len(), first[0].len());
    if labels.len() < 2 || h * w > 16 || labels.iter().any(|y| y.len() != h || y[0].len() != w) {
        return None;
    }
    let mut z = vec![vec![0; w]; h];
    for i in 0..h {
        for j in 0..w {
            let mut votes = [0; 10];
            for y in &labels {
                votes[y[i][j] as usize] += 1
            }
            let winner = (0..10).max_by_key(|&c| votes[c])?;
            if votes[winner] * 2 <= labels.len() {
                return None;
            }
            z[i][j] = winner as u8
        }
    }
    Some(z)
}
fn spread(g: &Grid) -> Option<Grid> {
    let h = g
        .iter()
        .position(|r| r[0] != 0 && r.iter().all(|&v| v == r[0]))?;
    if h == 0 || g.len() < 2 * h + 1 || (g.len() + 1) % (h + 1) != 0 {
        return None;
    }
    let end = g.len() - h;
    let mut z = g[end..].to_vec();
    let mut changed = false;
    for i in 0..h {
        for j in 0..g[0].len() {
            let (a, b) = (g[end + i - h - 1][j], g[end + i][j]);
            if (a == 0) != (b == 0) {
                return None;
            }
            if a == b {
                continue;
            }
            for row in &mut z[i.saturating_sub(1)..=(i + 1).min(h - 1)] {
                for v in &mut row[j.saturating_sub(1)..=(j + 1).min(g[0].len() - 1)] {
                    if *v == a {
                        changed = true;
                        *v = b
                    }
                }
            }
        }
    }
    changed.then_some(z)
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

    let (h, w) = (ys[0].len(), ys[0][0].len());
    if h * w <= 36 && ys.iter().all(|y| y.len() == h && y[0].len() == w) {
        for rev in [true, false] {
            fit("reflect_pack", &|g| extract::pack(g, h, w, Some(rev)))
        }
    }
    fit("panel_spread", &|g| {
        spread(g).or_else(|| extract::next_frame(g))
    });
    for reset in [true, false] {
        fit("join_bands", &|g| bands(g, reset))
    }
    if let Some(book) = decode(xs, ys) {
        fit("stroke_language", &|g| walk(g, &book))
    }
    for c in 0..10 {
        for d in [true, false] {
            fit("masked_crop", &|g| crop(g, c, d))
        }
    }
    if xs.len() >= 4
        && xs.iter().all(|x| x.len() * x[0].len() > h * w)
        && h * w <= 16
        && xs.iter().all(|x| classify(xs, ys, x).is_some())
    {
        fit("symbol_consensus", &|g| classify(xs, ys, g))
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn consensus_needs_independent_support() {
        let x = vec![vec![1, 1, 0, 0]];
        let y = vec![vec![2]];
        assert!(classify(&[x.clone()], &[y.clone()], &x).is_none());
        assert!(classify(&[x.clone(), x.clone()], &[y, vec![vec![3]]], &x).is_none());
    }
    #[test]
    fn stroke_rejects_overflow() {
        let mut z = vec![vec![0; 2]; 2];
        assert!(stroke(&mut z, 1, 1, 3, 0, 2).is_none());
        assert!(stroke(&mut z, 0, 0, 3, -1, 2).is_none());
    }
}

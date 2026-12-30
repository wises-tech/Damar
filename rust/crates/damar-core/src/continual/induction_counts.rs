//! Relative counts, sparse annotations, and the interiors of rectangular objects.
use super::*;
fn order(g: &Grid, desc: bool, relative: bool) -> Option<Grid> {
    let mut cols = vec![];
    for j in 0..g[0].len() {
        let n = g
            .iter()
            .filter(|r| if relative { r[j] == g[0][j] } else { r[j] != 0 })
            .count();
        if n > 0 && n < g.len() {
            cols.push((j, n))
        }
    }
    if cols.len() < 2 {
        return None;
    }
    let mut order = cols.clone();
    order.sort_by_key(|&(_, n)| if desc { g.len() - n } else { n });
    let mut z = g.clone();
    for ((dst, _), (src, _)) in cols.into_iter().zip(order) {
        for (r, y) in g.iter().zip(&mut z) {
            y[dst] = r[src]
        }
    }
    Some(z)
}
fn erase(g: &Grid, c: u8, limit: Option<usize>) -> Option<Grid> {
    let groups = parts(g, false, false, 0);
    let count = |p: &Vec<(usize, usize)>| p.iter().filter(|&&(i, j)| g[i][j] == c).count();
    let min = groups.iter().map(count).min()?;
    let mut z = g.clone();
    for p in groups {
        let n = count(&p);
        if limit.map_or(n == min, |q| n > q) {
            for (i, j) in p {
                z[i][j] = 0
            }
        }
    }
    Some(z)
}
fn forbid(g: &Grid) -> Option<Grid> {
    let r = g.iter().position(|row| {
        let n = row.iter().take_while(|&&v| v == row[0]).count();
        row[0] != 0 && n > 1 && row[0] == g[0][n - 1]
    })?;
    let c = g[r].iter().take_while(|&&v| v == g[r][0]).count() - 1;
    let v = *g[..r].iter().flat_map(|row| &row[..c]).find(|&&v| v != 0)?;
    let mut z = g.clone();
    for (i, row) in z.iter_mut().enumerate() {
        for (j, p) in row.iter_mut().enumerate() {
            if *p == v && (i > r || j > c) {
                *p = 0
            }
        }
    }
    Some(z)
}
fn bevel(g: &Grid) -> Option<Grid> {
    let mut z = g.clone();
    for p in parts(g, false, false, 0) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b < t + 3 || r < l + 3 || p.len() != (b - t + 1) * (r - l + 1) {
            return None;
        }
        let ink = p
            .iter()
            .find_map(|&(i, j)| (g[i][j] != g[t][l]).then_some(g[i][j]))?;
        for i in t + 1..b {
            for j in l + 1..r {
                let y = (i - t).min(b - i);
                let x = (j - l).min(r - j);
                z[i][j] = if y.min((r - l) / 2) == x.min((b - t) / 2) {
                    ink
                } else {
                    0
                };
            }
        }
    }
    Some(z)
}
fn corners(g: &Grid) -> Option<Grid> {
    let mut groups = parts(g, false, true, 0);
    groups.sort_by_key(Vec::len);
    let p = groups.pop()?;
    let (t, l, b, r, _, _) = topology::anatomy(&p);
    let mut z = g.clone();
    for (i, j) in [(t, l), (t, r), (b, l), (b, r)] {
        let c = g[i][j];
        if c == g[p[0].0][p[0].1] || c == 0 {
            continue;
        }
        let u = if i == t { t.checked_sub(1)? } else { b + 1 };
        let v = if j == l { l.checked_sub(1)? } else { r + 1 };
        let x = (l..=r).find(|&x| g.get(u).is_some_and(|row| row[x] == c))?;
        let y = (t..=b).find(|&y| g[y].get(v) == Some(&c))?;
        z[u][x] = 0;
        z[y][v] = 0;
        for row in &mut z[i.min(y)..=i.max(y)] {
            row[j.min(x)..=j.max(x)].fill(c)
        }
    }
    Some(z)
}
fn grid_links(g: &Grid) -> Option<Grid> {
    let groups = parts(g, false, false, 0);
    let mut z = g.clone();
    if groups.len() < 3 || groups.len() > 64 {
        return None;
    }
    let cells = groups
        .iter()
        .map(|p| topology::anatomy(p))
        .collect::<Vec<_>>();
    let (t, l, b, r, _, _) = cells[0];
    if b <= t + 1
        || r <= l + 1
        || cells
            .iter()
            .any(|&(i, j, y, x, _, _)| y - i != b - t || x - j != r - l)
    {
        return None;
    }
    let mut freq = [0; 10];
    for &(i, j, y, x, _, _) in &cells {
        for row in &g[i + 1..y] {
            for &v in &row[j + 1..x] {
                freq[v as usize] += 1
            }
        }
    }
    let bg = (0..10).max_by_key(|&k| freq[k])? as u8;
    for &(i, j, y, x, _, _) in &cells {
        for a in 1..y - i {
            for d in 1..x - j {
                let c = g[i + a][j + d];
                if c == bg {
                    continue;
                }
                for &(u, v, _, _, _, _) in &cells {
                    if (u == i && v > j || v == j && u > i) && g[u + a][v + d] == c {
                        for &(s, k, _, _, _, _) in &cells {
                            if s >= i && s <= u && k >= j && k <= v {
                                z[s + a][k + d] = c
                            }
                        }
                    }
                }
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
    for d in [false, true] {
        for mode in [false, true] {
            fit("column_load", &|g| order(g, d, mode))
        }
    }
    fit("exclusion_key", &forbid);
    fit("frame_skeleton", &bevel);
    fit("corner_limits", &corners);
    fit("cell_links", &grid_links);
    let f = counts(&xs[0]);
    if xs.iter().zip(ys).all(|(x, y)| {
        x.iter()
            .flatten()
            .zip(y.iter().flatten())
            .all(|(a, b)| a == b || *b == 0)
    }) {
        for c in 1..10 {
            if f[c] > 0 {
                for k in [None, Some(0), Some(1), Some(2), Some(3)] {
                    fit("erase_by_count", &|g| erase(g, c as u8, k))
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
    fn sort_changes_only_nonuniform_columns() {
        let x = vec![vec![3, 0, 9, 3], vec![0, 0, 9, 3], vec![0, 0, 9, 0]];
        assert_eq!(
            order(&x, true, false),
            Some(vec![vec![3, 0, 9, 3], vec![3, 0, 9, 0], vec![0, 0, 9, 0]])
        );
    }
    #[test]
    fn count_ties_and_small_inputs() {
        let x = vec![vec![4, 1, 0, 4, 0, 4, 4]];
        assert_eq!(erase(&x, 4, None), Some(vec![vec![0, 0, 0, 0, 0, 4, 4]]));
        for v in 0..=1 {
            let g = vec![vec![v]];
            assert_eq!(forbid(&g), None);
            assert_eq!(corners(&g).is_some(), v != 0);
        }
    }
}

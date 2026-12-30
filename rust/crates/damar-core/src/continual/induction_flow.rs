//! Learn movement and paint operations constrained by local structure.
use super::*;
fn tr(g: &Grid) -> Grid {
    (0..g[0].len())
        .map(|j| g.iter().map(|r| r[j]).collect())
        .collect()
}
fn travel(g: &Grid) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for p in parts(g, true, true, 0) {
        let (_, l, _, r, _, _) = topology::anatomy(&p);
        for (i, j) in p {
            *z[i].get_mut(j + r - l + 1)? = g[i][j]
        }
    }
    Some(z)
}
fn side(g: &Grid, d: usize) -> Option<Grid> {
    let pts = g
        .iter()
        .enumerate()
        .flat_map(|(i, r)| {
            r.iter()
                .enumerate()
                .filter_map(move |(j, &v)| (v != 0).then_some((i, j)))
        })
        .collect::<Vec<_>>();
    if pts.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&pts);
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let (a, x) = match d {
        0 => (0, l),
        1 => (t, g[0].len() - 1 - r + l),
        2 => (g.len() - 1 - b + t, l),
        _ => (t, 0),
    };
    for (i, j) in pts {
        z[a + i - t][x + j - l] = g[i][j]
    }
    Some(z)
}
fn label(g: &Grid, c: u8) -> Option<Grid> {
    let w = g[0].len();
    let h = g.len();
    let rows = (0..h)
        .filter(|&i| g[i].iter().all(|&v| v == c))
        .collect::<Vec<_>>();
    let cols = (0..w)
        .filter(|&j| g.iter().all(|r| r[j] == c))
        .collect::<Vec<_>>();
    if rows.is_empty() || cols.len() != 1 {
        return None;
    }
    let mut z = g.clone();
    let mut i = 0;
    for b in rows.into_iter().chain([h]) {
        if i >= b {
            return None;
        }
        let pts = (i..b)
            .flat_map(|y| {
                (0..w).filter_map(move |x| (g[y][x] != c && g[y][x] != 0).then_some((y, x)))
            })
            .collect::<Vec<_>>();
        let singles = pts
            .iter()
            .filter(|&&(_, x)| {
                pts.iter()
                    .filter(|&&(_, v)| (v < cols[0]) == (x < cols[0]))
                    .count()
                    == 1
            })
            .collect::<Vec<_>>();
        let &&(y, x) = singles.first()?;
        for (a, d) in pts {
            z[a][d] = g[y][x]
        }
        i = b + 1
    }
    Some(z)
}
fn hollow(g: &Grid) -> Option<Grid> {
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    let r = g
        .iter()
        .filter_map(|row| row.iter().rposition(|&v| v != 0))
        .max()?;
    for (i, row) in g.iter().enumerate() {
        if let Some(j) = row.iter().rposition(|&v| v != 0) {
            for x in j + 1..=r {
                z[i][x] = row[j];
                *z[i].get_mut(2 * r + 1 - x)? = row[j]
            }
        }
    }
    Some(z)
}
fn sweep(g: &Grid, threshold: usize) -> Option<Grid> {
    let j = (0..g[0].len()).find(|&j| g[0][j] != 0 && g.iter().all(|r| r[j] == g[0][j]))?;
    let n = j + 1;
    let ink = g.iter().flat_map(|r| &r[..j]).copied().find(|&v| v != 0)?;
    let count = g
        .iter()
        .flat_map(|r| &r[..j])
        .filter(|&&c| c == ink)
        .count();
    let mut z = g.clone();
    for r in &mut z {
        let c = r[j];
        r[j] = 0;
        *r.get_mut(j + n)? = c;
        if count >= threshold {
            for v in &mut r[j..j + n] {
                if *v != 0 {
                    *v = ink
                }
            }
        }
    }
    Some(z)
}
fn tracks(g: &Grid, rail: u8, ring: u8, c: u8) -> Option<Grid> {
    let rows = (0..g.len())
        .filter(|&i| g[i].contains(&rail) && g[i].iter().all(|&v| v == rail || v == ring))
        .collect::<Vec<_>>();
    if rows.is_empty() {
        return None;
    }
    let mut z = g.clone();
    for &i in &rows {
        for j in 1..g[0].len().saturating_sub(1) {
            if g[i][j] != rail || g[i][j - 1] != ring || g[i][j + 1] != ring {
                continue;
            }
            for row in &mut z {
                if row[j] == 0 {
                    row[j] = c
                }
            }
            for &y in &rows {
                if g[y][j - 1] == ring {
                    continue;
                }
                if y == 0 || y + 1 == g.len() {
                    return None;
                }
                for a in y - 1..=y + 1 {
                    for x in j - 1..=j + 1 {
                        if a != y || x != j {
                            z[a][x] = c
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn pointer(g: &Grid, c: u8) -> Option<Grid> {
    let mut obj = vec![];
    let mut key = vec![];
    for (i, row) in g.iter().enumerate() {
        for (j, &v) in row.iter().enumerate() {
            if v == c {
                obj.push((i, j))
            } else if v != 0 {
                key.push((i, j))
            }
        }
    }
    if obj.is_empty() || key.is_empty() {
        return None;
    }
    let (t, l, b, r, _, _) = topology::anatomy(&obj);
    let (a, x, y, q, _, _) = topology::anatomy(&key);
    let bar = (a..=y).find(|&i| (x..=q).all(|j| g[i][j] != 0))?;
    let pivot = (x..=q).find(|&j| (a..=y).all(|i| g[i][j] != 0))?;
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for (i, j) in obj {
        z[i][j] = c;
        let (u, v) = if bar == a {
            (i, 2 * r + 1 - j)
        } else if bar == y {
            (i, (2 * l).checked_sub(j + 1)?)
        } else if pivot - x > q - pivot {
            (2 * b + 1 - i, j)
        } else {
            ((2 * t).checked_sub(i + 1)?, j)
        };
        *z.get_mut(u)?.get_mut(v)? = c;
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
    fit("travel_width", &travel);
    fit("hollow_reflection", &hollow);
    for threshold in 0..=xs[0].len() {
        fit("line_sweep", &|g| sweep(g, threshold))
    }
    let f = counts(&xs[0]);
    let target = counts(&ys[0]);
    for c in 1..10 {
        if f[c] > 0 {
            fit("mirror_pointer", &|g| pointer(g, c as u8));
            fit("panel_ink", &|g| {
                label(g, c as u8).or_else(|| label(&tr(g), c as u8).map(|z| tr(&z)))
            });
            for b in 1..10 {
                if b == c || f[b] == 0 {
                    continue;
                }
                for a in 1..10 {
                    if target[a] == 0 || f[a] > 0 {
                        continue;
                    }
                    fit("track_crossing", &|g| {
                        tracks(g, c as u8, b as u8, a as u8)
                            .or_else(|| tracks(&tr(g), c as u8, b as u8, a as u8).map(|z| tr(&z)))
                    });
                }
            }
        }
    }
    let mut dirs = [None; 10];
    for (x, y) in xs.iter().zip(ys) {
        let Some(&v) = x.iter().flatten().find(|&&v| v != 0) else {
            return (trials, hits);
        };
        let Some(d) = (0..4).find(|&d| side(x, d).as_ref() == Some(y)) else {
            return (trials, hits);
        };
        if dirs[v as usize].is_some_and(|k| k != d) {
            return (trials, hits);
        }
        dirs[v as usize] = Some(d);
    }
    fit("border_by_color", &|g| {
        side(g, dirs[*g.iter().flatten().find(|&&v| v != 0)? as usize]?)
    });
    // Three distinct associations can determine the fourth by exclusion.
    if dirs.iter().flatten().count() == 3 {
        let free = (0..4)
            .filter(|d| !dirs.contains(&Some(*d)))
            .collect::<Vec<_>>();
        if let [d] = free.as_slice() {
            fit("remaining_border", &|g| {
                let key = *g.iter().flatten().find(|&&v| v != 0)?;
                side(g, dirs[key as usize].unwrap_or(*d))
            });
        }
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shift_diagonal_neighbors_as_one_object() {
        let x = vec![vec![3, 0, 0, 0], vec![0, 3, 0, 0]];
        assert_eq!(travel(&x), Some(vec![vec![0, 0, 3, 0], vec![0, 0, 0, 3]]));
        assert_eq!(travel(&vec![vec![1, 1]]), None);
    }
    #[test]
    fn directional_choice_requires_seen_color() {
        let x = vec![vec![0; 5], vec![0, 0, 4, 0, 0], vec![0; 5]];
        let y = side(&x, 2).unwrap();
        let (_, found) = learn(&[x], &[y], &vec![vec![0, 7, 0]; 3]);
        assert!(!found.iter().any(|(name, _)| *name == "border_by_color"));
    }
    #[test]
    fn infer_a_missing_direction_only_for_distinct_assignments() {
        let signal = |c| vec![vec![0; 3], vec![0, c, 0], vec![0; 3]];
        let xs = [signal(9), signal(4), signal(6)];
        let ys = xs
            .iter()
            .enumerate()
            .map(|(d, x)| side(x, d).unwrap())
            .collect::<Vec<_>>();
        let test = signal(5);
        assert!(learn(&xs, &ys, &test)
            .1
            .contains(&("remaining_border", side(&test, 3).unwrap())));
    }
}

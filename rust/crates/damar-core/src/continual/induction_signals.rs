//! Fit cues and geometric constraints shared by all demonstrations.
use super::*;
fn ramp(g: &Grid, a: u8, b: u8) -> Option<Grid> {
    let j = g[0].iter().position(|&v| v != 0)?;
    let n = g.iter().take_while(|r| r[j] != 0).count();
    let mut z = g.clone();
    for (i, r) in z.iter_mut().enumerate() {
        for (x, v) in r.iter_mut().enumerate() {
            if x < j && i < n + 2 * (j - x) {
                *v = a
            }
            if x > j && i + 2 * (x - j) < n {
                *v = b
            }
        }
    }
    Some(z)
}
fn regions(g: &Grid, a: u8, b: u8) -> Option<Grid> {
    let mut z = g.clone();
    let mut p = parts(g, false, true, 10);
    p.retain(|q| g[q[0].0][q[0].1] == 0);
    p.sort_by_key(Vec::len);
    if p.len() < 2 {
        return None;
    }
    for &(y, x) in p.first()? {
        z[y][x] = a
    }
    for &(y, x) in p.last()? {
        z[y][x] = b
    }
    Some(z)
}
fn quadrant(g: &Grid, pad: usize, reflect: bool) -> Option<Grid> {
    let h = g.len();
    let w = g[0].len();
    if h != w || h <= 2 * pad || h % 2 != 0 {
        return None;
    }
    let n = h / 2 - pad;
    let mut z = g.clone();
    for a in 0..2 {
        for b in 0..2 {
            if a + b == 0 {
                continue;
            }
            let mut table = [None; 10];
            for i in 0..n {
                for j in 0..n {
                    let c = g[pad + if reflect && a == 1 { n - 1 - i } else { i }]
                        [pad + if reflect && b == 1 { n - 1 - j } else { j }];
                    let v = g[pad + a * n + i][pad + b * n + j];
                    if v != 0 && *table[c as usize].get_or_insert(v) != v {
                        return None;
                    }
                }
            }
            for i in 0..n {
                for j in 0..n {
                    let c = g[pad + if reflect && a == 1 { n - 1 - i } else { i }]
                        [pad + if reflect && b == 1 { n - 1 - j } else { j }];
                    z[pad + a * n + i][pad + b * n + j] = table[c as usize].unwrap_or(0)
                }
            }
        }
    }
    Some(z)
}
fn leak(g: &Grid, ink: u8) -> Option<Grid> {
    let mut z = g.clone();
    let freq = counts(g);
    let bg = (0..10).max_by_key(|&k| freq[k])? as u8;
    for p in parts(g, false, true, bg) {
        let (t, l, b, r, _, _) = topology::anatomy(&p);
        if b <= t + 1 || r <= l + 1 {
            return None;
        }
        for row in &mut z[t + 1..b] {
            row[l + 1..r].fill(ink)
        }
        for i in t + 1..b {
            if g[i][l] == bg {
                z[i][..=l].fill(ink)
            }
            if g[i][r] == bg {
                z[i][r..].fill(ink)
            }
        }
        for j in l + 1..r {
            if g[t][j] == bg {
                for row in &mut z[..=t] {
                    row[j] = ink
                }
            }
            if g[b][j] == bg {
                for row in &mut z[b..] {
                    row[j] = ink
                }
            }
        }
    }
    Some(z)
}
fn cross_beam(g: &Grid, source: u8) -> Option<Grid> {
    let h = g.len();
    let w = g[0].len();
    let mut z = g.clone();
    let freq = counts(g);
    let bg = (0..10).max_by_key(|&k| freq[k])? as u8;
    let mut pts = vec![];
    for (i, r) in g.iter().enumerate() {
        for (j, &v) in r.iter().enumerate() {
            if v == source {
                pts.push((i, j))
            }
        }
    }
    if !(2..=10).contains(&pts.len()) {
        return None;
    }
    for &(a, b) in &pts {
        for &(c, d) in &pts {
            if c <= a || c - a != d.abs_diff(b) {
                continue;
            }
            let sign = if d > b { 1isize } else { -1 };
            for y in a..=c {
                let x = b.checked_add_signed(sign * (y - a) as isize)?;
                let v = g[y][x];
                if v == bg {
                    z[y][x] = source
                } else if v != source {
                    for i in 0..h {
                        if let Some(j) = x
                            .checked_add_signed(sign * (y as isize - i as isize))
                            .filter(|&j| j < w)
                        {
                            z[i][j] = v
                        }
                    }
                }
            }
        }
    }
    Some(z)
}
fn colored_panels(g: &Grid) -> Option<Grid> {
    let h = g.len();
    let w = g[0].len();
    let mut z = g.clone();
    let rows = (0..h).filter(|&i| !g[i].contains(&0)).collect::<Vec<_>>();
    let cols = (0..w)
        .filter(|&j| g.iter().all(|r| r[j] != 0))
        .collect::<Vec<_>>();
    if rows.len() < 2 || cols.is_empty() {
        return None;
    }
    let mut cuts = vec![0];
    cuts.extend(cols.iter().map(|&j| j + 1));
    cuts.push(w + 1);
    for p in rows.windows(2) {
        for q in cuts.windows(2) {
            let (t, b, l, r) = (p[0] + 1, p[1], q[0], q[1] - 1);
            if t >= b || l >= r {
                continue;
            }
            let mut f = [0; 10];
            for i in [t - 1, b] {
                for &v in &g[i][l..r] {
                    f[v as usize] += 1
                }
            }
            for row in &g[t..b] {
                if l > 0 {
                    f[row[l - 1] as usize] += 1
                }
                if r < w {
                    f[row[r] as usize] += 1
                }
            }
            let ink = (1..10).filter(|&i| f[i] > 0).min_by_key(|&i| f[i])? as u8;
            for row in &mut z[t..b] {
                row[l..r].fill(ink)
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
    let mut changed = vec![];
    for (x, y) in xs.iter().zip(ys) {
        for (&a, &b) in x.iter().flatten().zip(y.iter().flatten()) {
            if a != b && !changed.contains(&b) {
                changed.push(b)
            }
        }
    }
    if let [a, b] = changed[..] {
        for (u, v) in [(a, b), (b, a)] {
            fit("ramp", &|g| ramp(g, u, v));
            fit("extreme_void", &|g| regions(g, u, v));
        }
    }
    if let [a] = changed[..] {
        fit("leak", &|g| leak(g, a))
    }
    for c in 0..10 {
        if counts(&xs[0])[c] == 2 {
            fit("beam_cross", &|g| cross_beam(g, c as u8))
        }
    }
    for pad in 0..=2 {
        for r in [true, false] {
            fit("quadrant_remap", &|g| quadrant(g, pad, r))
        }
    }
    let mut src = vec![];
    for (x, y) in xs.iter().zip(ys) {
        for (&u, &v) in x.iter().flatten().zip(y.iter().flatten()) {
            if u != v && !src.contains(&u) {
                src.push(u)
            }
        }
    }
    if let [c] = src[..] {
        fit("panel_border", &|g| {
            let mut lut = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
            lut.swap(0, c as usize);
            Some(paint(colored_panels(&paint(g.clone(), &lut))?, &lut))
        })
    }
    (trials, hits)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ambiguity_rejects_conflicting_quadrant() {
        let x = vec![vec![3, 3, 1, 2], vec![3, 3, 0, 0], vec![0; 4], vec![0; 4]];
        assert!(quadrant(&x, 0, true).is_none())
    }
    #[test]
    fn diagonal_signal_crosses_marker() {
        let g = vec![vec![1, 0, 0], vec![0, 2, 0], vec![0, 0, 1]];
        let z = cross_beam(&g, 1).unwrap();
        assert_eq!(z[2][0], 2);
        assert_eq!(z[0][2], 2);
    }
    #[test]
    fn cavity_extends_to_open_edge() {
        let g = vec![
            vec![0; 6],
            vec![0, 1, 0, 1, 0, 0],
            vec![0, 1, 0, 1, 0, 0],
            vec![0, 1, 1, 1, 0, 0],
            vec![0; 6],
        ];
        let z = leak(&g, 2).unwrap();
        assert_eq!(z[0][2], 2);
        assert_eq!(z[3][2], 1)
    }
}

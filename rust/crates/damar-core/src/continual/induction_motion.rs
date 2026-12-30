// Move rigid objects one grid step at a time. An object can move again after
// the blocker in front of it has advanced, but cannot overlap a fixed wall.
use super::*;

pub(super) fn settle(
    g: &Grid,
    kind: u8,
    vertical: bool,
    forward: bool,
    wall: u8,
    limit: usize,
) -> Option<Grid> {
    let mut pieces = if kind == 4 {
        let mut v = vec![];
        for (y, row) in g.iter().enumerate() {
            for (x, &c) in row.iter().enumerate() {
                if c != 0 {
                    v.push(vec![(y, x)])
                }
            }
        }
        v
    } else {
        parts(g, kind & 1 == 1, kind & 2 == 0, 0)
    };
    pieces.retain(|q| !q.iter().any(|&(y, x)| g[y][x] == wall));
    if pieces.is_empty() {
        return None;
    }
    let delta = if forward { 1isize } else { -1 };
    let dest = |(i, j): (usize, usize)| {
        if vertical {
            (i.wrapping_add_signed(delta), j)
        } else {
            (i, j.wrapping_add_signed(delta))
        }
    };
    let mut z = g.clone();
    let mut ink = vec![];
    for piece in &pieces {
        ink.push(piece.iter().map(|&(y, x)| g[y][x]).collect::<Vec<_>>())
    }
    let mut moved = vec![0; pieces.len()];
    loop {
        let mut progress = false;
        for (idx, piece) in pieces.iter_mut().enumerate() {
            if moved[idx] >= limit {
                continue;
            }
            for &(y, x) in piece.iter() {
                z[y][x] = 0
            }
            if piece.iter().all(|&p| {
                let (a, b) = dest(p);
                z.get(a).and_then(|r| r.get(b)) == Some(&0)
            }) {
                for p in piece.iter_mut() {
                    *p = dest(*p)
                }
                moved[idx] += 1;
                progress = true;
            }
            for (&(y, x), &v) in piece.iter().zip(&ink[idx]) {
                z[y][x] = v
            }
        }
        if !progress {
            break;
        }
    }
    Some(z)
}

// Learn which dimension a sparse grid encodes and propagate within its
// occupied bounding rectangle, without overwriting the observed seeds.
fn spread(g: &Grid, vertical: bool, reverse: bool, mode: usize) -> Option<Grid> {
    let mut z = if vertical {
        apply(g, "transpose")?
    } else {
        g.clone()
    };
    let (mut l, mut r) = (z[0].len(), 0);
    for row in &z {
        for (i, &c) in row.iter().enumerate() {
            if c != 0 {
                l = l.min(i);
                r = r.max(i)
            }
        }
    }
    if l > r {
        return None;
    }
    for row in &mut z {
        let (a, b) = if mode == 0 {
            (0, row.len() - 1)
        } else {
            (l, r)
        };
        let mut last = 0;
        let before = row.clone();
        for k in a..=b {
            let j = if reverse { a + b - k } else { k };
            if row[j] != 0 {
                last = row[j]
            } else if mode == 2 {
                let nearest = before
                    .iter()
                    .enumerate()
                    .filter(|(_, c)| **c != 0)
                    .min_by_key(|(i, _)| (j.abs_diff(*i), if reverse { b - *i } else { *i }));
                if let Some((_, &v)) = nearest {
                    row[j] = v
                }
            } else {
                row[j] = last
            }
        }
    }
    if vertical {
        apply(&z, "transpose")
    } else {
        Some(z)
    }
}

fn mirror(g: &Grid, vertical: bool, direction: bool, gap: usize, overwrite: bool) -> Option<Grid> {
    let mut z = if vertical {
        g.clone()
    } else {
        apply(g, "transpose")?
    };
    if direction {
        z.reverse()
    }
    let n = z.len();
    let axis = (n + gap) / 2;
    for i in 0..n / 2 {
        if axis >= n - i && gap > 0 {
            break;
        }
        for j in 0..z[i].len() {
            if overwrite || z[n - i - 1][j] == 0 {
                z[n - i - 1][j] = z[i][j]
            }
        }
    }
    if direction {
        z.reverse()
    }
    if vertical {
        Some(z)
    } else {
        apply(&z, "transpose")
    }
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut out = vec![];
    let mut n = 0;
    let mut fit = |name: &'static str, f: &dyn Fn(&Grid) -> Option<Grid>| {
        n += 1;
        if xs.iter().zip(ys).all(|(g, t)| f(g).as_ref() == Some(t)) {
            if let Some(v) = f(test) {
                if !out.iter().any(|(k, z)| *k == name && *z == v) {
                    out.push((name, v))
                }
            }
        }
    };
    let mut walls = vec![0];
    for k in 1..=9u8 {
        if xs.iter().zip(ys).all(|(x, y)| {
            counts(x)[k as usize] > 0
                && x.iter()
                    .flatten()
                    .zip(y.iter().flatten())
                    .all(|(&v, &c)| (v == k) == (c == k))
        }) {
            walls.push(k);
        }
    }
    let balanced = xs.iter().zip(ys).all(|(x, y)| counts(x) == counts(y));
    for v in [true, false] {
        for forward in [true, false] {
            if balanced {
                for &wall in &walls {
                    for kind in 0..5 {
                        for limit in [30, 1, 2] {
                            fit("rigid_gravity", &|g| {
                                settle(g, kind, v, forward, wall, limit)
                            });
                        }
                    }
                }
            } else {
                for mode in 0..3 {
                    fit("propagate_axis", &|g| spread(g, v, forward, mode))
                }
                for gap in [0, 2] {
                    for overwrite in [false, true] {
                        fit("reflect_panel", &|g| mirror(g, v, forward, gap, overwrite))
                    }
                }
            }
        }
    }
    (n, out)
}
#[test]
fn walls_and_rigid_motion() {
    let g = vec![vec![1, 1, 0, 0, 0, 3], vec![1, 0, 0, 0, 3, 0]];
    assert_eq!(
        settle(&g, 0, false, true, 3, 30),
        Some(vec![vec![0, 0, 0, 1, 1, 3], vec![0, 0, 0, 1, 3, 0]])
    );
    let h = vec![vec![1, 0, 2, 0, 3]];
    assert_eq!(
        settle(&h, 0, false, true, 3, 30).unwrap()[0],
        vec![0, 0, 1, 2, 3]
    );
    assert_eq!(spread(&h, false, false, 2).unwrap()[0], vec![1, 1, 2, 2, 3]);
}

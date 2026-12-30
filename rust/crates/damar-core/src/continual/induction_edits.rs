// Fit separate decisions for editing a location and the source of its ink.
use super::*;

fn descriptors(g: &Grid) -> Vec<Vec<u8>> {
    let mut rows = relational(g);
    let (h, w) = (g.len(), g[0].len());
    let f = counts(g);
    let cap = |v: usize| v.min(9) as u8;
    let mut colors = (1..10).filter(|&k| f[k] > 0).collect::<Vec<_>>();
    colors.sort_by_key(|&k| std::cmp::Reverse(f[k]));
    let mut bounds = [(h, w, 0, 0); 10];
    for y in 0..h {
        for x in 0..w {
            let b = &mut bounds[g[y][x] as usize];
            b.0 = b.0.min(y);
            b.1 = b.1.min(x);
            b.2 = y;
            b.3 = b.3.max(x);
        }
    }
    let mut distance = vec![[99usize; 10]; h * w];
    for pass in 0..2 {
        for p in 0..h * w {
            let k = if pass == 0 { p } else { h * w - 1 - p };
            let (i, j) = (k / w, k % w);
            distance[k][g[i][j] as usize] = 0;
            for other in [
                if pass == 0 { k.wrapping_sub(w) } else { k + w },
                if pass == 0 && j > 0 {
                    k - 1
                } else if pass == 1 && j + 1 < w {
                    k + 1
                } else {
                    k
                },
            ] {
                if other < h * w && k != other {
                    for &c in &colors {
                        distance[k][c] = distance[k][c].min(distance[other][c] + 1)
                    }
                }
            }
        }
    }
    for y in 0..h {
        for x in 0..w {
            let p = y * w + x;
            let home = g[y][x];
            let mut order = colors.clone();
            order.sort_by_key(|&c| distance[p][c]);
            let near = order.first().copied().unwrap_or(0);
            let other = order
                .iter()
                .copied()
                .find(|&c| c as u8 != home)
                .unwrap_or(0);
            let mut features = vec![];
            for (dy, dx) in [
                (-1isize, 0isize),
                (1, 0),
                (0, -1),
                (0, 1),
                (-1, -1),
                (1, 1),
                (-1, 1),
                (1, -1),
            ] {
                let mut gap = 0;
                let mut marker = 0;
                let mut length = 0;
                for d in 1..30 {
                    let Some(&c) = g
                        .get(y.wrapping_add_signed(d * dy))
                        .and_then(|r| r.get(x.wrapping_add_signed(d * dx)))
                    else {
                        break;
                    };
                    if marker == 0 && c != 0 {
                        marker = c;
                        gap = d as usize
                    }
                    if c == home && length + 1 == d as usize {
                        length += 1
                    }
                    if marker != 0 && length != d as usize {
                        break;
                    }
                }
                features.extend([cap(gap), cap(length), marker]);
            }
            for k in (0..8).step_by(2) {
                let (a, b) = (features[3 * k], features[3 * k + 3]);
                let (u, v) = (features[3 * k + 2], features[3 * k + 5]);
                features.extend([
                    cap((a + b) as usize),
                    if a > 0 && b > 0 {
                        1 + u8::from(u == v)
                    } else {
                        0
                    },
                    if a == 0 || b > 0 && b < a { v } else { u },
                    u8::from(a == b && a != 0),
                ]);
            }
            let mut inside = vec![];
            for &c in &colors {
                let (t, l, b, r) = bounds[c];
                if (t..=b).contains(&y) && (l..=r).contains(&x) {
                    inside.push(c)
                }
            }
            let (t, l, b, r) = bounds[near];
            features.extend([
                near as u8,
                other as u8,
                cap(distance[p][near]),
                cap(distance[p][other]),
                cap(f[near]),
                cap(f[home as usize]),
                cap(f[other]),
                cap(inside.len()),
                inside.first().copied().unwrap_or(0) as u8,
                inside.last().copied().unwrap_or(0) as u8,
                colors.first().copied().unwrap_or(0) as u8,
                colors.last().copied().unwrap_or(0) as u8,
                u8::from(y >= t && y <= b),
                u8::from(x >= l && x <= r),
                u8::from(y == t || y == b),
                u8::from(x == l || x == r),
                cap(y.min(h - y - 1)),
                cap(x.min(w - x - 1)),
                cap(y.min(h - y - 1).min(x).min(w - x - 1)),
                u8::from(y * 2 >= h),
                u8::from(x * 2 >= w),
                ((y + x) % 3) as u8,
                ((y + 30 - x) % 3) as u8,
            ]);
            for c in 1..10 {
                features.push(cap(distance[p][c]))
            }
            rows[p].extend(features)
        }
    }
    rows
}
pub(super) fn infer_edits(xs: &[Grid], ys: &[Grid], test: &Grid) -> Vec<(&'static str, Grid)> {
    if !xs
        .iter()
        .zip(ys)
        .all(|(x, y)| x.len() == y.len() && x[0].len() == y[0].len())
    {
        return vec![];
    }
    let mut rows = vec![];
    let mut labels = vec![];
    for (x, y) in xs.iter().zip(ys) {
        for (a, &v) in descriptors(x).into_iter().zip(y.iter().flatten()) {
            let change = u8::from(v != a[0]);
            labels.push(v);
            rows.push((a, change))
        }
    }
    let refs = rows.iter().collect::<Vec<_>>();
    let Some(mask) = Rule::fit(&refs, 8) else {
        return vec![];
    };
    let edits = rows
        .iter()
        .zip(&labels)
        .filter(|((_, edit), _)| *edit != 0)
        .map(|((a, _), &v)| (a.clone(), v))
        .collect::<Vec<_>>();
    if edits.is_empty() {
        return vec![];
    }
    let inputs = descriptors(test);
    let mut out = vec![];
    // Only project features that carry colors, never counts or distances.
    let start = rows[0].0.len() - 72;
    let dynamic = (0..4)
        .chain((0..8).map(|i| start + 3 * i + 2))
        .chain((0..4).map(|i| start + 24 + 4 * i + 2))
        .chain([40, 41, 48, 49, 50, 51].map(|i| start + i))
        .filter(|&k| edits.iter().all(|(a, v)| a[k] == *v));
    // Ignore numeric coincidences when the demonstrations only require one ink.
    if edits.iter().any(|(_, v)| *v != edits[0].1) {
        for k in dynamic {
            let mut z = test.clone();
            for (color, a) in z.iter_mut().flatten().zip(&inputs) {
                if mask.predict(a) == Some(1) {
                    *color = a[k]
                }
            }
            if !out.iter().any(|(_, g)| *g == z) {
                out.push(("edit_projection", z))
            }
            if out.len() == 3 {
                break;
            }
        }
    }
    if let Some(ink) = Rule::fit(&edits.iter().collect::<Vec<_>>(), 7) {
        let mut z = test.clone();
        for (color, a) in z.iter_mut().flatten().zip(&inputs) {
            if mask.predict(a) == Some(1) {
                *color = ink.predict(a).unwrap_or(*color)
            }
        }
        out.push(("edit_tree", z))
    }
    for (row, label) in rows.iter_mut().zip(labels) {
        row.1 = label
    }
    if let Some(model) = Rule::fit(&rows.iter().collect::<Vec<_>>(), 8) {
        let mut z = test.clone();
        for (color, a) in z.iter_mut().flatten().zip(&inputs) {
            *color = model.predict(a).unwrap_or(*color)
        }
        out.push(("distance_tree", z))
    }
    out
}
#[test]
fn features_and_variable_colors() {
    for h in [1, 3, 30] {
        let g = vec![vec![0; 30]; h];
        assert!(descriptors(&g).iter().flatten().all(|&v| v < 10));
    }
    let a = vec![vec![0, 1, 0], vec![0, 0, 0]];
    let b = vec![vec![0, 1, 0], vec![0, 1, 0]];
    let f = |g: &Grid, k| paint(g.clone(), &[0, k, 2, 3, 4, 5, 6, 7, 8, 9]);
    let v = infer_edits(&[a.clone(), f(&a, 2)], &[b.clone(), f(&b, 2)], &f(&a, 3));
    assert!(v.iter().any(|(_, g)| *g == f(&b, 3)));
}

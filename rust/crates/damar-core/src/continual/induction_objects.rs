// Scene programs compare silhouettes, not absolute pixel locations.
use super::*;

struct Item {
    cells: Vec<(usize, usize)>,
    patch: Grid,
    attr: [usize; 12],
}

fn scene(g: &Grid, diag: bool, mono: bool) -> Vec<Item> {
    let groups = parts(g, diag, mono, 0);
    let mut keys = vec![];
    let mut shapes = vec![];
    let mut items = vec![];
    let counts = counts(g);
    for cells in groups {
        let (mut top, mut left, mut bottom, mut right) = (g.len(), g[0].len(), 0, 0);
        for &(y, x) in &cells {
            top = top.min(y);
            left = left.min(x);
            bottom = bottom.max(y);
            right = right.max(x)
        }
        let (h, w) = (bottom - top + 1, right - left + 1);
        let mut patch = vec![vec![0; w]; h];
        let mut mask = patch.clone();
        let mut colors = BTreeSet::new();
        for &(y, x) in &cells {
            colors.insert(g[y][x]);
            patch[y - top][x - left] = g[y][x];
            mask[y - top][x - left] = 1;
        }
        let mut canonical = mask.clone();
        for op in [
            "mirror_x",
            "mirror_y",
            "transpose",
            "rotate_90",
            "rotate_180",
            "rotate_270",
            "anti_transpose",
        ] {
            if let Some(other) = apply(&mask, op) {
                canonical = canonical.min(other)
            }
        }
        keys.push(canonical);
        shapes.push(mask);
        let color = g[cells[0].0][cells[0].1] as usize;
        let attr = [
            0,
            0,
            0,
            0,
            counts[color],
            cells.len(),
            h * w,
            colors.len(),
            h * w - cells.len(),
            h,
            w,
            usize::from(top == 0 || left == 0 || bottom + 1 == g.len() || right + 1 == g[0].len()),
        ];
        items.push(Item { cells, patch, attr });
    }
    for (i, item) in items.iter_mut().enumerate() {
        item.attr[0] = keys.iter().filter(|k| **k == keys[i]).count();
        item.attr[1] = shapes.iter().filter(|k| **k == shapes[i]).count();
        item.attr[2] = keys[i].len();
        item.attr[3] = keys[i][0].len();
    }
    items
}

fn select(g: &Grid, items: &[Item], key: usize, max: bool, mode: usize) -> Option<Grid> {
    let score = |v: &Item| {
        if max {
            v.attr[key]
        } else {
            usize::MAX - v.attr[key]
        }
    };
    let best = items.iter().map(score).max()?;
    let mut winners = items.iter().filter(|v| score(v) == best);
    let first = winners.next()?;
    if mode < 2 {
        let (y, x) = first.cells[0];
        if mode == 0 {
            if winners.any(|v| v.patch != first.patch) {
                return None;
            }
            return Some(first.patch.clone());
        }
        let c = g[y][x];
        if first.attr[7] != 1
            || winners.any(|v| v.attr[7] != 1 || g[v.cells[0].0][v.cells[0].1] != c)
        {
            return None;
        }
        return Some(vec![vec![c]]);
    }
    let mut z = vec![vec![0; g[0].len()]; g.len()];
    for v in items {
        if (score(v) == best) == (mode == 2) {
            for &(y, x) in &v.cells {
                z[y][x] = g[y][x]
            }
        }
    }
    Some(z)
}

pub(super) fn search(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
    same: bool,
) -> (usize, Vec<(&'static str, Grid)>) {
    let mut n = 0;
    let mut results = vec![];
    if xs
        .iter()
        .zip(ys)
        .any(|(g, t)| t.len() > g.len() || t[0].len() > g[0].len())
    {
        return (0, results);
    }
    let modes: &[usize] = if same {
        &[2, 3]
    } else if ys.iter().all(|g| g.len() == 1 && g[0].len() == 1) {
        &[0, 1]
    } else {
        &[0]
    };
    for diag in [false, true] {
        for mono in [true, false] {
            let scenes = xs
                .iter()
                .chain([test])
                .map(|g| scene(g, diag, mono))
                .collect::<Vec<_>>();
            if scenes.iter().any(|v| v.is_empty()) {
                continue;
            }
            for key in 0..12 {
                for max in [false, true] {
                    for &mode in modes {
                        n += 1;
                        if xs
                            .iter()
                            .zip(ys)
                            .zip(&scenes)
                            .all(|((g, t), s)| select(g, s, key, max, mode).as_ref() == Some(t))
                        {
                            if let Some(z) = select(test, scenes.last().unwrap(), key, max, mode) {
                                let family = if key == 0 {
                                    "congruent_objects"
                                } else if key == 1 {
                                    "matching_objects"
                                } else {
                                    "object_extrema"
                                };
                                if !results.contains(&(family, z.clone())) {
                                    results.push((family, z))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    (n, results)
}
#[test]
fn independent_of_color_position_and_rotation() {
    let g = vec![
        vec![2, 2, 0, 3, 0, 1],
        vec![2, 0, 0, 3, 0, 1],
        vec![0, 0, 0, 0, 0, 0],
        vec![4, 4, 4, 0, 6, 6],
        vec![0, 0, 0, 0, 0, 6],
    ];
    let objects = scene(&g, false, true);
    assert_eq!(select(&g, &objects, 0, false, 0), Some(vec![vec![4, 4, 4]]));
    assert_eq!(select(&g, &objects, 0, false, 1), Some(vec![vec![4]]));
    assert_eq!(select(&g, &objects, 0, true, 0), None);
}

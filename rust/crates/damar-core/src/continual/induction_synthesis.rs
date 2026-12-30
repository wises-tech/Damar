// Bounded beam synthesis over demonstration states. Test pixels are only
// evaluated after a complete program has survived every demonstration.
use super::*;
use std::collections::HashSet;

const OPERATORS: &[&str] = &[
    "crop",
    "compress",
    "largest",
    "smallest",
    "trim_common",
    "frame",
    "remove_lines",
    "mirror_x",
    "mirror_y",
    "transpose",
    "rotate_90",
    "rotate_180",
    "rotate_270",
    "gravity",
    "outline",
    "interior",
    "corners",
    "complete",
    "symmetry",
    "diag_symmetry",
    "isolate_rare",
    "isolate_frequent",
    "stripe_h",
    "stripe_v",
    "tile_majority",
    "tile_or",
    "tile_count",
    "tile_mode",
    "tile_rare",
    "tile_sparse",
    "tile_dense",
    "period",
    "unique",
    "row_hist",
    "sorted_hist",
    "count_pixels",
    "color_count",
    "majority_nonzero",
    "top",
    "bottom",
    "left",
    "right",
    "reflect_x",
    "reflect_y",
    "scale2",
    "scale3",
    "tile2",
    "tile3",
    "self_mask",
    "rare_layer",
    "common_layer",
    "invert_mask",
    "fill_box",
    "box_edge",
    "horizontal_span",
    "vertical_span",
    "enclosed",
    "outside",
    "dilate",
    "cross_dilate",
    "empty_squares",
    "restore_foreground",
    "overlay",
    "mask_original",
    "crop_original",
    "shift_up",
    "shift_left",
    "shift_right",
    "shift_down",
    "project_rows",
    "project_columns",
    "crossing",
    "repeat_rows",
    "repeat_cols",
    "drop_duplicates",
    "distinct_rows",
    "distinct_cols",
    "color_boxes",
    "color_frames",
    "color_cross",
    "color_bridges",
    "diagonal_cross",
    "color_diagonals",
    "reflect_box_x",
    "reflect_box_y",
    "half_turn_box",
    "neighbor_count",
    "neighbor_count_cross",
    "equal_neighbor_count",
    "boundary_depth",
    "isolated",
    "pack_squares",
    "nonzero_rows",
    "nonzero_cols",
    "periodic_rows",
    "periodic_cols",
];

fn step(src: &Grid, g: &Grid, op: &str) -> Option<Grid> {
    let (h, w) = (g.len(), g[0].len());
    let mut z = vec![vec![0; w]; h];
    match op {
        "color_boxes" | "color_frames" | "color_cross" | "color_bridges" | "diagonal_cross"
        | "color_diagonals" => {
            let mut boxes = [(h, w, 0, 0); 10];
            let mut rows = vec![0u16; h];
            let mut cols = vec![0u16; w];
            let mut pos = [0u16; 61];
            let mut neg = [0u16; 61];
            for y in 0..h {
                for x in 0..w {
                    let k = g[y][x] as usize;
                    if k == 0 {
                        continue;
                    }
                    let (t, l, b, r) = &mut boxes[k];
                    *t = (*t).min(y);
                    *l = (*l).min(x);
                    *b = y;
                    *r = (*r).max(x);
                    rows[y] |= 1 << k;
                    cols[x] |= 1 << k;
                    pos[y + x] |= 1 << k;
                    neg[y + 30 - x] |= 1 << k;
                }
            }
            for y in 0..h {
                for x in 0..w {
                    let mut colors = match op {
                        "color_cross" => rows[y] | cols[x],
                        "color_diagonals" => pos[y + x] | neg[y + 30 - x],
                        "diagonal_cross" => pos[y + x] & neg[y + 30 - x],
                        _ => 0,
                    };
                    if matches!(op, "color_boxes" | "color_frames" | "color_bridges") {
                        for (i, &(t, l, b, r)) in boxes.iter().enumerate().skip(1) {
                            if y < t || y > b || x < l || x > r {
                                continue;
                            }
                            if op == "color_frames" && y != t && y != b && x != l && x != r {
                                continue;
                            }
                            if op == "color_bridges" && (rows[y] | cols[x]) & (1 << i) == 0 {
                                continue;
                            }
                            colors |= 1 << i;
                        }
                    }
                    z[y][x] = if colors.count_ones() == 1 {
                        colors.trailing_zeros() as u8
                    } else {
                        g[y][x]
                    };
                }
            }
        }
        "reflect_box_x" | "reflect_box_y" | "half_turn_box" => {
            let mut t = h;
            let mut b = 0;
            let mut l = w;
            let mut r = 0;
            for y in 0..h {
                for x in 0..w {
                    if g[y][x] != 0 {
                        t = t.min(y);
                        l = l.min(x);
                        b = y;
                        r = r.max(x);
                    }
                }
            }
            if t == h {
                return None;
            }
            for y in t..=b {
                for x in l..=r {
                    z[y][x] = g[if op == "reflect_box_x" { y } else { t + b - y }]
                        [if op == "reflect_box_y" { x } else { l + r - x }];
                }
            }
        }
        "neighbor_count"
        | "neighbor_count_cross"
        | "equal_neighbor_count"
        | "boundary_depth"
        | "isolated" => {
            for y in 0..h {
                for x in 0..w {
                    if op == "boundary_depth" {
                        z[y][x] = y.min(x).min(h - 1 - y).min(w - 1 - x).min(9) as u8;
                        continue;
                    }
                    let mut k = 0;
                    for a in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                        for b in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                            if a == y && b == x || op == "neighbor_count_cross" && a != y && b != x
                            {
                                continue;
                            }
                            if if op == "equal_neighbor_count" {
                                g[a][b] == g[y][x]
                            } else {
                                g[a][b] != 0
                            } {
                                k += 1
                            }
                        }
                    }
                    z[y][x] = if op == "isolated" {
                        if k == 0 {
                            g[y][x]
                        } else {
                            0
                        }
                    } else {
                        k
                    }
                }
            }
        }
        "nonzero_rows" | "nonzero_cols" | "periodic_rows" | "periodic_cols" => {
            let transpose = op.ends_with("cols");
            let mut a = if transpose {
                apply(g, "transpose")?
            } else {
                g.clone()
            };
            if op.starts_with("nonzero") {
                a.retain(|r| r.iter().any(|&v| v != 0))
            } else {
                let p = (1..a.len()).find(|&p| (p..a.len()).all(|i| a[i] == a[i % p]))?;
                a.truncate(p);
            }
            if a.is_empty() {
                return None;
            }
            return if transpose {
                apply(&a, "transpose")
            } else {
                Some(a)
            };
        }
        "pack_squares" => {
            for k in (1..=h.min(w).min(9)).rev() {
                for y in 0..=h - k {
                    for x in 0..=w - k {
                        if (y..y + k).all(|a| (x..x + k).all(|b| g[a][b] == 0 && z[a][b] == 0)) {
                            for r in &mut z[y..y + k] {
                                r[x..x + k].fill(k as u8)
                            }
                        }
                    }
                }
            }
        }
        "rare_layer" | "common_layer" => {
            let f = counts(g);
            let k = (1..10).filter(|&i| f[i] > 0).min_by_key(|&i| {
                if op == "rare_layer" {
                    f[i]
                } else {
                    901 - f[i]
                }
            })?;
            for (v, &c) in z.iter_mut().flatten().zip(g.iter().flatten()) {
                if c == k as u8 {
                    *v = c
                }
            }
        }
        "enclosed" | "outside" => {
            let mut todo = vec![];
            for y in 0..h {
                for x in 0..w {
                    if (y == 0 || x == 0 || y + 1 == h || x + 1 == w) && g[y][x] == 0 {
                        todo.push((y, x))
                    }
                }
            }
            while let Some((y, x)) = todo.pop() {
                if y >= h || x >= w || g[y][x] != 0 || z[y][x] != 0 {
                    continue;
                }
                z[y][x] = 1;
                todo.extend([
                    (y.wrapping_sub(1), x),
                    (y + 1, x),
                    (y, x.wrapping_sub(1)),
                    (y, x + 1),
                ])
            }
            if op == "enclosed" {
                for (v, &c) in z.iter_mut().flatten().zip(g.iter().flatten()) {
                    *v = u8::from(c == 0 && *v == 0)
                }
            }
        }
        "empty_squares" => {
            let mut size = vec![vec![0usize; w + 1]; h + 1];
            let mut best = 0;
            for y in 0..h {
                for x in 0..w {
                    if g[y][x] == 0 {
                        size[y + 1][x + 1] = 1 + size[y][x].min(size[y + 1][x]).min(size[y][x + 1]);
                        best = best.max(size[y + 1][x + 1]);
                    }
                }
            }
            if best < 2 {
                return None;
            }
            for y in best..=h {
                for x in best..=w {
                    if size[y][x] == best {
                        for r in &mut z[y - best..y] {
                            r[x - best..x].fill(1)
                        }
                    }
                }
            }
        }
        "repeat_rows" | "repeat_cols" => {
            let mut rows = if op == "repeat_rows" {
                g.clone()
            } else {
                apply(g, "transpose")?
            };
            let mut prev = None;
            for r in &mut rows {
                if r.iter().any(|&x| x != 0) {
                    prev = Some(r.clone())
                } else if let Some(p) = &prev {
                    r.clone_from(p)
                }
            }
            return if op == "repeat_rows" {
                Some(rows)
            } else {
                apply(&rows, "transpose")
            };
        }
        "distinct_rows" | "distinct_cols" | "drop_duplicates" => {
            let mut rows = if op == "distinct_cols" {
                apply(g, "transpose")?
            } else {
                g.clone()
            };
            let mut seen = BTreeSet::new();
            rows.retain(|r| seen.insert(r.clone()));
            return match op {
                "distinct_cols" => apply(&rows, "transpose"),
                "drop_duplicates" => step(src, &rows, "distinct_cols"),
                _ => Some(rows),
            };
        }
        "fill_box" | "box_edge" | "horizontal_span" | "vertical_span" | "project_rows"
        | "project_columns" | "crossing" => {
            let mut row = vec![(w, 0); h];
            let mut col = vec![(h, 0); w];
            let (mut t, mut l, mut b, mut r) = (h, w, 0, 0);
            for y in 0..h {
                for x in 0..w {
                    if g[y][x] == 0 {
                        continue;
                    }
                    t = t.min(y);
                    l = l.min(x);
                    b = b.max(y);
                    r = r.max(x);
                    row[y].0 = row[y].0.min(x);
                    row[y].1 = x;
                    col[x].0 = col[x].0.min(y);
                    col[x].1 = y;
                }
            }
            if t == h {
                return None;
            }
            for y in 0..h {
                for x in 0..w {
                    let inside = y >= t && y <= b && x >= l && x <= r;
                    z[y][x] = match op {
                        "fill_box" => inside,
                        "box_edge" => inside && (y == t || y == b || x == l || x == r),
                        "horizontal_span" => row[y].0 <= x && x <= row[y].1,
                        "vertical_span" => col[x].0 <= y && y <= col[x].1,
                        "project_rows" => row[y].0 < w,
                        "project_columns" => col[x].0 < h,
                        _ => row[y].0 < w && col[x].0 < h,
                    } as u8;
                }
            }
        }
        "restore_foreground" | "mask_original" | "overlay" | "crop_original" => {
            if src.len() != h || src[0].len() != w {
                return None;
            }
            let (mut t, mut l, mut b, mut r) = (h, w, 0, 0);
            for y in 0..h {
                for x in 0..w {
                    let (a, v) = (src[y][x], g[y][x]);
                    if v != 0 {
                        t = t.min(y);
                        l = l.min(x);
                        b = b.max(y);
                        r = r.max(x)
                    }
                    z[y][x] = match op {
                        "mask_original" if v == 0 => 0,
                        "restore_foreground" if a == 0 => v,
                        "overlay" if v != 0 => v,
                        _ => a,
                    }
                }
            }
            if op == "crop_original" {
                return (t < h).then(|| src[t..=b].iter().map(|s| s[l..=r].to_vec()).collect());
            }
        }
        "invert_mask" | "shift_up" | "shift_down" | "shift_left" | "shift_right" | "dilate"
        | "cross_dilate" => {
            let at = |y: usize, x: usize| g.get(y).and_then(|r| r.get(x)).copied().unwrap_or(0);
            for y in 0..h {
                for x in 0..w {
                    z[y][x] = match op {
                        "invert_mask" => u8::from(g[y][x] == 0),
                        "shift_up" => at(y + 1, x),
                        "shift_down" => at(y.wrapping_sub(1), x),
                        "shift_left" => at(y, x + 1),
                        "shift_right" => at(y, x.wrapping_sub(1)),
                        _ => {
                            let mut c = 0;
                            for a in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                                for b in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                                    if op == "dilate" || a == y || b == x {
                                        c = c.max(g[a][b])
                                    }
                                }
                            }
                            c
                        }
                    };
                }
            }
        }
        _ => return apply(g, op),
    }
    Some(z)
}

fn execute(g: &Grid, path: &[&str]) -> Option<Grid> {
    path.iter().try_fold(g.clone(), |a, op| step(g, &a, op))
}

fn assess(gs: &[Grid], ys: &[Grid]) -> (usize, [u8; 10]) {
    let mut hist = [[0usize; 10]; 10];
    let mut score = 0;
    for (a, t) in gs.iter().zip(ys) {
        let (h, w) = (a.len(), a[0].len());
        let (u, v) = (t.len(), t[0].len());
        if (h, w) != (u, v) {
            score += 80 + 8 * (h.abs_diff(u) + w.abs_diff(v));
            continue;
        }
        for (&x, &y) in a.iter().flatten().zip(t.iter().flatten()) {
            hist[x as usize][y as usize] += 1
        }
    }
    let mut map = [0; 10];
    for (i, row) in hist.iter().enumerate() {
        let k = (0..10).max_by_key(|&j| (row[j], j == i)).unwrap();
        map[i] = k as u8;
        score += row.iter().sum::<usize>() - row[k];
    }
    (score, map)
}

struct State {
    path: Vec<&'static str>,
    grids: Vec<Grid>,
    loss: usize,
}

// Flatten intermediate grids for exact deduplication, including boundaries.
// Avoid retaining a separate heap allocation for every row of every candidate.
fn key(grids: &[Grid]) -> Vec<u8> {
    let mut packed = Vec::with_capacity(grids.iter().map(|g| 2 + g.len() * g[0].len()).sum());
    for g in grids {
        packed.extend([g.len() as u8, g[0].len() as u8]);
        for row in g {
            packed.extend_from_slice(row)
        }
    }
    packed
}

// Infer a final conditional paint step. Each key is (source color,
// intermediate color), with no absolute position or example identifier.
fn merge(xs: &[Grid], gs: &[Grid], ys: &[Grid], test: &Grid, path: &[&str]) -> Option<Value> {
    let mut table = [10u8; 100];
    for ((x, g), t) in xs.iter().zip(gs).zip(ys) {
        if x.len() != g.len()
            || x[0].len() != g[0].len()
            || x.len() != t.len()
            || x[0].len() != t[0].len()
        {
            return None;
        }
        for ((&a, &b), &c) in x
            .iter()
            .flatten()
            .zip(g.iter().flatten())
            .zip(t.iter().flatten())
        {
            let key = (a * 10 + b) as usize;
            if table[key] < 10 && table[key] != c {
                return None;
            }
            table[key] = c
        }
    }
    let render = |x: &Grid, steps: &[&str]| -> Option<Grid> {
        let mut y = execute(x, steps)?;
        if x.len() != y.len() || x[0].len() != y[0].len() {
            return None;
        }
        for (&a, b) in x.iter().flatten().zip(y.iter_mut().flatten()) {
            *b = table[(a * 10 + *b) as usize];
            if *b == 10 {
                return None;
            }
        }
        Some(y)
    };
    let grid = render(test, path)?;
    let mut checks = vec![];
    for i in 0..path.len() {
        let mut alt = path.to_vec();
        let op = alt.remove(i);
        let fits = xs
            .iter()
            .zip(ys)
            .all(|(x, y)| render(x, &alt).as_ref() == Some(y));
        checks.push(json!({"removed":op,"changed":render(test,&alt).as_ref()!=Some(&grid),"still_fits":fits}));
    }
    let entries = table
        .iter()
        .enumerate()
        .filter(|(_, c)| **c != 10)
        .map(|(i, &c)| [i as u8 / 10, i as u8 % 10, c])
        .collect::<Vec<_>>();
    checks.push(json!({"removed":"merge_colors","changed":execute(test,path).as_ref()!=Some(&grid),"still_fits":gs==ys}));
    let mut steps = path.to_vec();
    steps.push("merge_colors");
    Some(
        json!({"grid":grid,"program":steps,"merge":entries,"origin":"inferred","synthesis":"conditional","counterfactuals":checks}),
    )
}

fn beam_search(xs: &[Grid], ys: &[Grid], test: &Grid, extended: bool) -> (usize, Vec<Value>) {
    let mut seen = HashSet::new();
    let mut solutions = BTreeSet::new();
    let mut proposals = vec![];
    let mut conditional = vec![];
    let mut trials = 0;
    let mut beam = vec![State {
        path: vec![],
        grids: xs.to_vec(),
        loss: 0,
    }];
    seen.insert(key(xs));
    for depth in 1..=4 {
        let mut next = vec![];
        for state in &beam {
            for &op in OPERATORS {
                if !extended && op == "color_boxes" {
                    break;
                }
                trials += 1;
                let Some(gs) = xs
                    .iter()
                    .zip(&state.grids)
                    .map(|(src, g)| step(src, g, op))
                    .collect::<Option<Vec<_>>>()
                else {
                    continue;
                };
                if !seen.insert(key(&gs)) {
                    continue;
                }
                let mut path = state.path.clone();
                path.push(op);
                let (loss, map) = assess(&gs, ys);
                if loss == 0 {
                    let Some(raw) = execute(test, &path) else {
                        continue;
                    };
                    let grid = paint(raw, &map);
                    if !solutions.insert(grid.clone()) {
                        continue;
                    }
                    let mut interventions = vec![];
                    for i in 0..path.len() {
                        let mut alt = path.clone();
                        let removed = alt.remove(i);
                        let still_fits = xs
                            .iter()
                            .zip(ys)
                            .all(|(x, y)| execute(x, &alt).is_some_and(|v| paint(v, &map) == *y));
                        let changed =
                            execute(test, &alt).map(|v| paint(v, &map)).as_ref() != Some(&grid);
                        interventions.push(
                            json!({"removed":removed,"changed":changed,"still_fits":still_fits}),
                        );
                    }
                    proposals.push(json!({"grid":grid,"program":path,"palette":map,"origin":"inferred","synthesis":"beam","counterfactuals":interventions}));
                    if proposals.len() >= 6 {
                        return (trials, proposals);
                    }
                } else if depth < 4 {
                    if extended && conditional.len() < 4 && xs.len() >= 2 && depth <= 2 {
                        trials += 1;
                        if let Some(candidate) = merge(xs, &gs, ys, test, &path) {
                            if !conditional
                                .iter()
                                .any(|c: &Value| c["grid"] == candidate["grid"])
                            {
                                conditional.push(candidate)
                            }
                        }
                    }
                    // Retain useful masks even before recombining with source colors.
                    let mut loss = loss;
                    if gs
                        .iter()
                        .zip(xs)
                        .all(|(a, b)| a.len() == b.len() && a[0].len() == b[0].len())
                    {
                        let restored = xs
                            .iter()
                            .zip(&gs)
                            .map(|(x, g)| step(x, g, "restore_foreground").unwrap())
                            .collect::<Vec<_>>();
                        loss = loss.min(assess(&restored, ys).0);
                    }
                    next.push(State {
                        path,
                        grids: gs,
                        loss,
                    })
                }
            }
        }
        next.sort_by_key(|s| s.loss);
        // Keep an additional representative of different intermediate sizes.
        let mut dims = BTreeSet::new();
        beam = vec![];
        let mut diverse = vec![];
        for item in next {
            let a = &item.grids[0];
            let fresh = dims.insert((a.len(), a[0].len()));
            if beam.len() < 8 {
                beam.push(item)
            } else if fresh && diverse.len() < 4 {
                diverse.push(item)
            }
        }
        beam.extend(diverse);
        if beam.is_empty() || !proposals.is_empty() {
            break;
        }
    }
    proposals.extend(conditional);
    (trials, proposals)
}

// Split an additive task into finding the changed region and learning its
// color. Do not prune intermediate erosion steps on final-grid distance.
fn regions(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<Value>) {
    if xs
        .iter()
        .zip(ys)
        .any(|(a, b)| a.len() != b.len() || a[0].len() != b[0].len())
    {
        return (0, vec![]);
    }
    let mut color = None;
    for (a, b) in xs.iter().zip(ys) {
        for (&x, &y) in a.iter().flatten().zip(b.iter().flatten()) {
            if x != y && (x != 0 || color.replace(y).is_some_and(|v| v != y)) {
                return (0, vec![]);
            }
        }
    }
    let Some(color) = color else {
        return (0, vec![]);
    };
    let render = |x: &Grid, path: &[&str]| -> Option<Grid> {
        let mask = execute(x, path)?;
        let mut z = x.clone();
        for (c, &flag) in z.iter_mut().flatten().zip(mask.iter().flatten()) {
            if *c == 0 && flag != 0 {
                *c = color
            }
        }
        Some(z)
    };
    let mut trials = 0;
    let mut out = vec![];
    let mut seen = BTreeSet::new();
    for source in [
        "invert_mask",
        "enclosed",
        "outside",
        "rare_layer",
        "common_layer",
        "color_boxes",
        "box_edge",
    ] {
        for filter in [
            "interior",
            "outline",
            "isolated",
            "horizontal_span",
            "vertical_span",
            "invert_mask",
        ] {
            for expand in [
                "cross_dilate",
                "dilate",
                "project_rows",
                "project_columns",
                "fill_box",
                "box_edge",
                "invert_mask",
            ] {
                trials += 1;
                let path = [source, filter, expand];
                let fits = |steps: &[&str]| {
                    xs.iter()
                        .zip(ys)
                        .all(|(x, y)| render(x, steps).as_ref() == Some(y))
                };
                if !fits(&path) {
                    continue;
                }
                let Some(z) = render(test, &path) else {
                    continue;
                };
                if seen.contains(&z) {
                    continue;
                }
                let mut interventions = vec![];
                for i in 0..3 {
                    let mut alt = path.to_vec();
                    let op = alt.remove(i);
                    if fits(&alt) {
                        break;
                    }
                    interventions.push(json!({"removed":op,"changed":render(test,&alt).as_ref()!=Some(&z),"still_fits":false}));
                }
                if interventions.len() != 3 {
                    continue;
                }
                seen.insert(z.clone());
                let unpainted = execute(test, &path);
                let fits_raw = xs
                    .iter()
                    .zip(ys)
                    .all(|(x, y)| execute(x, &path).as_ref() == Some(y));
                interventions.push(json!({"removed":"paint_empty","changed":unpainted.as_ref()!=Some(&z),"still_fits":fits_raw}));
                out.push(
                    json!({"grid":z,"program":[source,filter,expand,"paint_empty"],"ink":color,
                    "synthesis":"region","origin":"inferred","counterfactuals":interventions}),
                );
            }
        }
    }
    (trials, out)
}

pub(super) fn search(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<Value>) {
    let (mut trials, base) = beam_search(xs, ys, test, false);
    let (n, extra) = beam_search(xs, ys, test, true);
    trials += n;
    let (m, mut solutions) = regions(xs, ys, test);
    trials += m;
    for c in base.into_iter().chain(extra) {
        if !solutions.iter().any(|s| s["grid"] == c["grid"]) {
            solutions.push(c)
        }
    }
    (trials, solutions)
}

#[test]
fn intermediate_mask_can_be_far_from_the_final_image() {
    let mut g = vec![vec![2; 7]; 7];
    for (i, j) in [
        (3, 3),
        (2, 3),
        (4, 3),
        (3, 2),
        (3, 4),
        (0, 1),
        (5, 6),
        (0, 5),
        (2, 4),
    ] {
        g[i][j] = 0
    }
    let mut target = g.clone();
    for (i, j) in [(3, 3), (2, 3), (4, 3), (3, 2), (3, 4)] {
        target[i][j] = 6
    }
    let (_, v) = regions(&[g.clone()], &[target.clone()], &g);
    assert!(v.iter().any(|c| grid(&c["grid"]) == Some(target.clone())));
}

// Require the entire program to be rediscovered from scratch on every
// reduced demonstration set, not just a refit of the final palette.
pub(super) fn validate(
    xs: &[Grid],
    ys: &[Grid],
    candidates: &mut [Value],
    colors: &[u8; 10],
) -> usize {
    if !(2..=6).contains(&xs.len()) {
        return 0;
    }
    let mut eligible = (0..candidates.len())
        .filter(|&i| candidates[i]["synthesis"].is_string())
        .collect::<Vec<_>>();
    let mut evaluated = 0;
    for i in 0..xs.len() {
        if eligible.is_empty() {
            break;
        }
        let (a, b, input, truth) = validation_fold(xs, ys, i, colors);
        let (n, fold) = search(&a, &b, &input);
        evaluated += n;
        eligible.retain(|&k| {
            fold.iter().any(|c| {
                c["program"] == candidates[k]["program"]
                    && grid(&c["grid"]).as_ref() == Some(&truth)
            })
        });
    }
    for k in eligible {
        candidates[k]["rediscovered"] = json!(xs.len())
    }
    evaluated
}

#[test]
fn program_removal_and_replay() {
    let a = vec![vec![2, 2, 2, 0], vec![2, 0, 2, 0], vec![2, 2, 2, 0]];
    let b = vec![vec![2, 2, 2, 0], vec![2, 3, 2, 0], vec![2, 2, 2, 0]];
    let t = vec![vec![2, 2, 2, 2], vec![2, 0, 0, 2], vec![2, 2, 2, 2]];
    let p = vec!["enclosed", "restore_foreground"];
    assert_eq!(execute(&a, &p).unwrap()[1][1], 1);
    let (_, sol) = search(&[a], &[b], &t);
    assert!(sol
        .iter()
        .any(|v| v["grid"] == json!([[2, 2, 2, 2], [2, 3, 3, 2], [2, 2, 2, 2]])));
}

#[test]
fn programs_reject_conflicts_and_unknown_pairs() {
    let a = vec![vec![2, 0, 0]];
    let b = vec![vec![2, 4, 4]];
    let path = ["project_rows"];
    let states = vec![execute(&a, &path).unwrap(); 2];
    let demos = vec![a.clone(), a.clone()];
    assert!(merge(&demos, &states, &[a.clone(), b.clone()], &a, &path).is_none());
    let new = vec![vec![0, 2, 0, 0]];
    let y = vec![b.clone(), b];
    let v = merge(&demos, &states, &y, &new, &path).unwrap();
    assert_eq!(v["grid"], json!([[4, 2, 4, 4]]));
    assert!(merge(&demos, &states, &y, &vec![vec![5, 0]], &path).is_none());
    assert_ne!(key(&[vec![vec![1], vec![2]]]), key(&[vec![vec![1, 2]]]));
}

#[test]
fn bounds_hold_for_composed_operators() {
    for (h, w) in [(1, 1), (1, 30), (30, 1), (30, 30), (7, 9)] {
        for fill in [0, 1, 9] {
            let x = vec![vec![fill; w]; h];
            for op in OPERATORS {
                if let Some(g) = step(&x, &x, op) {
                    assert!(grid(&json!(g)).is_some(), "{op}");
                }
            }
        }
    }
}

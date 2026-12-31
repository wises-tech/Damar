// Each output block independently selects an isometry shared across demonstrations.
use super::*;
#[path = "induction_assembly.rs"]
mod assembly;
#[path = "induction_compact.rs"]
mod compact;
#[path = "induction_completion.rs"]
mod completion;
#[path = "induction_constraints.rs"]
mod constraints;
#[path = "induction_counts.rs"]
mod counting;
#[path = "induction_echo.rs"]
mod echo;
#[path = "induction_encoding.rs"]
mod encoding;
#[path = "induction_engine.rs"]
mod engine;
#[path = "induction_extract.rs"]
mod extract;
#[path = "induction_flow.rs"]
mod flow;
#[path = "induction_focus.rs"]
mod focus;
#[path = "induction_growth.rs"]
mod growth;
#[path = "induction_landmarks.rs"]
mod landmarks;
#[path = "induction_layers.rs"]
mod layers;
#[path = "induction_layout.rs"]
mod layout;
#[path = "induction_logic.rs"]
mod logic;
#[path = "induction_motifs.rs"]
mod motifs;
#[path = "induction_motion.rs"]
mod motion;
#[path = "induction_objects.rs"]
mod object_search;
#[path = "induction_orbit.rs"]
mod orbit;
#[path = "induction_panels.rs"]
mod panels_search;
#[path = "induction_placement.rs"]
mod placement;
#[path = "induction_projection.rs"]
mod projection;
#[path = "induction_recolor.rs"]
mod recolor;
#[path = "induction_reduction.rs"]
mod reduction;
#[path = "induction_regions.rs"]
mod regions;
#[path = "induction_relay.rs"]
mod relay;
#[path = "induction_restore.rs"]
mod restore;
#[path = "induction_scene.rs"]
mod scene;
#[path = "induction_signals.rs"]
mod signals;
#[path = "induction_spatial.rs"]
mod spatial;
#[path = "induction_stamps.rs"]
mod stamps;
#[path = "induction_substitution.rs"]
mod substitution;
#[path = "induction_topology.rs"]
mod topology;
#[path = "induction_wave.rs"]
mod wave;
#[path = "induction_weave.rs"]
mod weave;
#[path = "induction_windows.rs"]
mod windows;

fn mosaic(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    let (h, w) = (test.len(), test[0].len());
    let (r, c) = (ys[0].len() / xs[0].len(), ys[0][0].len() / xs[0][0].len());
    if r * c < 2
        || r * h > 30
        || c * w > 30
        || xs
            .iter()
            .zip(ys)
            .any(|(x, y)| x.len() * r != y.len() || x[0].len() * c != y[0].len())
    {
        return None;
    }
    let mut out = vec![vec![0; w * c]; h * r];
    let transform = |g: &Grid, k: &str| match k {
        "identity" => Some(g.clone()),
        "blank" => Some(vec![vec![0; g[0].len()]; g.len()]),
        _ => apply(g, k),
    };
    for i in 0..r {
        for j in 0..c {
            let op = [
                "identity",
                "mirror_x",
                "mirror_y",
                "rotate_180",
                "transpose",
                "rotate_90",
                "rotate_270",
                "anti_transpose",
                "blank",
            ]
            .into_iter()
            .find(|op| {
                xs.iter().zip(ys).all(|(x, y)| {
                    let (a, b) = (x.len(), x[0].len());
                    transform(x, op).is_some_and(|z| {
                        z.len() == a
                            && z[0].len() == b
                            && (0..a).all(|u| z[u] == y[i * a + u][j * b..j * b + b])
                    })
                })
            })?;
            let tile = transform(test, op)?;
            if tile.len() != h || tile[0].len() != w {
                return None;
            }
            for u in 0..h {
                out[i * h + u][j * w..j * w + w].copy_from_slice(&tile[u])
            }
        }
    }
    Some(out)
}

// Match a binary truth table on aligned panels, independent of their aspect ratio.
fn panels(xs: &[Grid], ys: &[Grid], test: &Grid, vertical: bool, gap: usize) -> Option<Grid> {
    let extract = |g: &Grid| {
        let (h, w) = (g.len(), g[0].len());
        let (a, b) = if vertical {
            (h.saturating_sub(gap) / 2, w)
        } else {
            (h, w.saturating_sub(gap) / 2)
        };
        if a == 0
            || b == 0
            || (if vertical {
                2 * a + gap != h
            } else {
                2 * b + gap != w
            })
        {
            return None;
        }
        let mut z = vec![vec![0; b]; a];
        for y in 0..a {
            for x in 0..b {
                let other = if vertical {
                    g[y + a + gap][x]
                } else {
                    g[y][x + b + gap]
                };
                z[y][x] = (g[y][x] != 0) as u8 + 2 * (other != 0) as u8;
            }
        }
        Some(z)
    };
    let mut table = [None; 4];
    for (g, t) in xs.iter().zip(ys) {
        let z = extract(g)?;
        if z.len() != t.len() || z[0].len() != t[0].len() {
            return None;
        }
        for (&s, &v) in z.iter().flatten().zip(t.iter().flatten()) {
            if table[s as usize].replace(v).is_some_and(|old| old != v) {
                return None;
            }
        }
    }
    let mut z = extract(test)?;
    for s in z.iter_mut().flatten() {
        *s = table[*s as usize]?
    }
    Some(z)
}

fn parts(g: &Grid, diagonal: bool, mono: bool, bg: u8) -> Vec<Vec<(usize, usize)>> {
    let (h, w) = (g.len(), g[0].len());
    let mut seen = vec![vec![false; w]; h];
    let mut result = vec![];
    for y in 0..h {
        for x in 0..w {
            let color = g[y][x];
            if seen[y][x] || color == bg {
                continue;
            }
            seen[y][x] = true;
            let mut cells = vec![(y, x)];
            let mut i = 0;
            while i < cells.len() {
                let (u, v) = cells[i];
                i += 1;
                for a in u.saturating_sub(1)..=(u + 1).min(h - 1) {
                    for b in v.saturating_sub(1)..=(v + 1).min(w - 1) {
                        if seen[a][b]
                            || g[a][b] == bg
                            || mono && g[a][b] != color
                            || !diagonal && a != u && b != v
                        {
                            continue;
                        }
                        seen[a][b] = true;
                        cells.push((a, b));
                    }
                }
            }
            result.push(cells)
        }
    }
    result
}

fn objects_by_property(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
    diag: bool,
    mono: bool,
    mode: bool,
) -> Vec<Grid> {
    let mut scenes = vec![];
    for g in xs.iter().chain([test]) {
        let n = counts(g);
        let bg = if mode {
            (0..10).max_by_key(|&k| n[k]).unwrap() as u8
        } else {
            0
        };
        let groups = parts(g, diag, mono, bg);
        let mut data = vec![];
        for cells in &groups {
            let (mut top, mut left, mut bottom, mut right) = (g.len(), g[0].len(), 0, 0);
            for &(y, x) in cells {
                top = top.min(y);
                left = left.min(x);
                bottom = bottom.max(y);
                right = right.max(x)
            }
            let (h, w) = (bottom - top + 1, right - left + 1);
            let size = cells.len();
            let bigger = groups.iter().filter(|c| c.len() > size).count();
            let smaller = groups.iter().filter(|c| c.len() < size).count();
            let edge = top == 0 || left == 0 || bottom + 1 == g.len() || right + 1 == g[0].len();
            let shape = [
                size,
                h,
                w,
                h * w - size,
                (size == h * w) as usize,
                (h == w) as usize,
                edge as usize,
                bigger,
                smaller,
                (bigger == 0) as usize,
                (smaller == 0) as usize,
                groups.len() - bigger - smaller,
                size % 2,
                top,
                left,
            ];
            data.push(shape);
        }
        scenes.push((groups, data))
    }
    let mut predictions = vec![];
    for k in 0..15 {
        let mut table = BTreeMap::new();
        let mut output = test.clone();
        let mut good = true;
        'scene: for (i, (groups, props)) in scenes.iter().enumerate() {
            let mut z = if i < xs.len() {
                xs[i].clone()
            } else {
                test.clone()
            };
            for (cells, p) in groups.iter().zip(props) {
                if i < xs.len() {
                    let (y, x) = cells[0];
                    let color = ys[i][y][x];
                    if table.insert(p[k], color).is_some_and(|old| old != color) {
                        good = false;
                        break 'scene;
                    }
                }
                let Some(&color) = table.get(&p[k]) else {
                    good = false;
                    break 'scene;
                };
                for &(y, x) in cells {
                    z[y][x] = color
                }
            }
            if i < xs.len() {
                if z != ys[i] {
                    good = false;
                    break;
                }
            } else {
                output = z
            }
        }
        if good && !predictions.contains(&output) {
            predictions.push(output)
        }
    }
    predictions
}

// Change coordinates on both sides of each demonstration. Invert the
// prediction exactly once. Avoid re-entering the search recursively.
fn horizontal(g: &Grid) -> Grid {
    g.iter()
        .map(|r| r.iter().copied().rev().collect())
        .collect()
}
fn mirrored(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
    same: bool,
) -> (usize, Vec<(&'static str, Grid)>) {
    let a = xs.iter().map(horizontal).collect::<Vec<_>>();
    let b = ys.iter().map(horizontal).collect::<Vec<_>>();
    let input = horizontal(test);
    let mut count = 0;
    let mut out = vec![];
    type Learner = fn(&[Grid], &[Grid], &Grid) -> (usize, Vec<(&'static str, Grid)>);
    let rules: &[Learner] = if same {
        &[
            placement::learn,
            signals::learn,
            projection::learn,
            flow::learn,
            counting::learn,
            echo::learn,
            layers::learn,
            motifs::learn,
            restore::learn,
            wave::learn,
            relay::learn,
            orbit::learn,
            logic::learn,
            weave::learn,
            engine::learn,
            focus::learn,
            encoding::learn,
            recolor::learn,
            substitution::learn,
            spatial::learn,
            landmarks::learn,
            motion::learn,
        ]
    } else {
        &[
            layout::learn,
            stamps::learn,
            windows::learn,
            extract::learn,
            compact::learn,
            encoding::learn,
            panels_search::learn,
            growth::learn,
            reduction::learn,
            assembly::proposals,
        ]
    };
    for rule in rules {
        let (n, hits) = rule(&a, &b, &input);
        count += n;
        for (_, grid) in hits {
            let restored = horizontal(&grid);
            if !out.iter().any(|(_, g)| *g == restored) {
                out.push(("mirrored_program", restored))
            }
        }
    }
    (count, out)
}

pub(super) fn proposals(
    xs: &[Grid],
    ys: &[Grid],
    test: &Grid,
) -> (usize, Vec<(&'static str, Grid)>) {
    let mut out = vec![];
    let mut n = 1;
    if let Some(g) = mosaic(xs, ys, test) {
        out.push(("mosaic", g))
    }
    let same = xs
        .iter()
        .zip(ys)
        .all(|(x, y)| x.len() == y.len() && x[0].len() == y[0].len());
    for a in [true, false] {
        for b in [true, false] {
            if same {
                for mode in [false, true] {
                    n += 15;
                    for g in objects_by_property(xs, ys, test, a, b, mode) {
                        out.push(("object_property", g))
                    }
                }
            } else {
                n += 1;
                if let Some(g) = panels(xs, ys, test, a, b as usize) {
                    out.push(("binary_panels", g))
                }
            }
        }
    }
    if same {
        let (tested, filled) = completion::learn(xs, ys, test);
        n += tested;
        out.extend(filled);
        let (tested, spatial) = spatial::learn(xs, ys, test);
        n += tested;
        out.extend(spatial);
        let (tested, strokes) = landmarks::learn(xs, ys, test);
        n += tested;
        out.extend(strokes);
        let (tested, colors) = recolor::learn(xs, ys, test);
        n += tested;
        out.extend(colors);
        let (tested, changes) = substitution::learn(xs, ys, test);
        n += tested;
        out.extend(changes);
        let (tested, placed) = placement::learn(xs, ys, test);
        n += tested;
        out.extend(placed);
        let (tested, signals) = signals::learn(xs, ys, test);
        n += tested;
        out.extend(signals);
        let (tested, projected) = projection::learn(xs, ys, test);
        n += tested;
        out.extend(projected);
        let (tested, moves) = flow::learn(xs, ys, test);
        n += tested;
        out.extend(moves);
        let (tested, counted) = counting::learn(xs, ys, test);
        n += tested;
        out.extend(counted);
        let (tested, echoed) = echo::learn(xs, ys, test);
        n += tested;
        out.extend(echoed);
        let (tested, layered) = layers::learn(xs, ys, test);
        n += tested;
        out.extend(layered);
        let (tested, marked) = motifs::learn(xs, ys, test);
        n += tested;
        out.extend(marked);
        let (tested, restored) = restore::learn(xs, ys, test);
        n += tested;
        out.extend(restored);
        let (tested, extensions) = wave::learn(xs, ys, test);
        n += tested;
        out.extend(extensions);
        let (tested, additions) = relay::learn(xs, ys, test);
        n += tested;
        out.extend(additions);
        let (tested, additions) = orbit::learn(xs, ys, test);
        n += tested;
        out.extend(additions);
        let (tested, additions) = logic::learn(xs, ys, test);
        n += tested;
        out.extend(additions);
        let (tested, additions) = weave::learn(xs, ys, test);
        n += tested;
        out.extend(additions);
        let (tested, additions) = engine::learn(xs, ys, test);
        n += tested;
        out.extend(additions);
        let (tested, additions) = focus::learn(xs, ys, test);
        n += tested;
        out.extend(additions);
        let (checked, added) = scene::programs(xs, ys, test);
        let (moves, shifted) = motion::learn(xs, ys, test);
        n += moves;
        out.extend(shifted);
        let (more, regions) = regions::solve_regions(xs, ys, test);
        n += more;
        out.extend(regions);
        let (attempted, layers) = topology::learn(xs, ys, test);
        n += attempted;
        out.extend(layers);
        n += checked;
        out.extend(added);
        let (tested, hits) = ray_search(xs, ys, test);
        n += tested;
        for g in hits {
            out.push(("ray_program", g))
        }
    } else {
        n += 1;
        let (tested, more) = assembly::proposals(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = reduction::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = panels_search::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = growth::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = layout::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = stamps::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = windows::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = extract::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        let (tested, more) = compact::learn(xs, ys, test);
        n += tested;
        out.extend(more);
        if let Some(g) = substitute(xs, ys, test) {
            out.push(("symbol_tiles", g))
        }
    }
    let (tested, encoded) = encoding::learn(xs, ys, test);
    n += tested;
    out.extend(encoded);
    let (tested, extra) = constraints::proposals(xs, ys, test, same);
    out.extend(extra);
    let (comparisons, selected) = object_search::search(xs, ys, test, same);
    out.extend(selected);
    if out.is_empty() {
        let (attempts, reflected) = mirrored(xs, ys, test, same);
        n += attempts;
        out.extend(reflected);
    }
    (n + tested + comparisons, out)
}

#[test]
fn mirrored_shift_returns_to_original_coordinates() {
    let xs = vec![vec![vec![0, 0, 3, 3, 0]], vec![vec![0, 0, 0, 4, 0]]];
    let ys = vec![vec![vec![3, 3, 0, 0, 0]], vec![vec![0, 0, 4, 0, 0]]];
    let test = vec![vec![0, 0, 0, 0, 6, 6, 6]];
    let (_, guesses) = mirrored(&xs, &ys, &test, true);
    assert!(guesses
        .iter()
        .any(|(_, grid)| *grid == vec![vec![0, 6, 6, 6, 0, 0, 0]]));
}

#[test]
fn unseen_dimensions() {
    assert_eq!(
        mosaic(
            &[vec![vec![1, 2]]],
            &[vec![vec![2, 1, 1, 2]]],
            &vec![vec![4, 5, 6]]
        ),
        Some(vec![vec![6, 5, 4, 4, 5, 6]])
    );
    assert_eq!(
        panels(
            &[vec![vec![0, 1, 0, 2, 9, 0, 0, 3, 4]]],
            &[vec![vec![0, 5, 5, 0]]],
            &vec![vec![2, 0, 8, 1, 4]],
            false,
            1
        ),
        Some(vec![vec![0, 5]])
    );
    assert!(objects_by_property(
        &[vec![vec![1, 0, 1, 1]]],
        &[vec![vec![2, 0, 3, 3]]],
        &vec![vec![4, 4, 0, 6, 0, 7]],
        false,
        true,
        false
    )
    .contains(&vec![vec![3, 3, 0, 2, 0, 2]]));
}

// Infer a substitution grammar from demonstrations. Unknown symbols abstain.
fn substitute(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    let (h, w) = (ys[0].len() / xs[0].len(), ys[0][0].len() / xs[0][0].len());
    if h * w <= 1 || h * test.len() > 30 || w * test[0].len() > 30 {
        return None;
    }
    let mut tiles = BTreeMap::new();
    for (x, y) in xs.iter().zip(ys) {
        if x.len() * h != y.len() || x[0].len() * w != y[0].len() {
            return None;
        }
        for (a, row) in x.iter().enumerate() {
            for (b, &color) in row.iter().enumerate() {
                let patch = y[a * h..a * h + h]
                    .iter()
                    .map(|r| r[b * w..b * w + w].to_vec())
                    .collect::<Grid>();
                if tiles.get(&color).is_some_and(|prev| prev != &patch) {
                    return None;
                }
                tiles.insert(color, patch);
            }
        }
    }
    let mut out = vec![];
    for row in test {
        for i in 0..h {
            let mut r = vec![];
            for color in row {
                r.extend_from_slice(&tiles.get(color)?[i])
            }
            out.push(r);
        }
    }
    Some(out)
}

// Render directed rays from the original pixels. Intersections never seed new rays.
fn rays(g: &Grid, directions: u8, bridge: bool, paint: u8, source: u8) -> Grid {
    let mut out = g.clone();
    for (a, row) in g.iter().enumerate() {
        for (b, &v) in row.iter().enumerate() {
            if v == 0 || source != 10 && v != source {
                continue;
            }
            for (k, (dy, dx)) in [
                (0, 1),
                (1, 0),
                (0, -1),
                (-1, 0),
                (1, 1),
                (-1, 1),
                (1, -1),
                (-1, -1),
            ]
            .into_iter()
            .enumerate()
            {
                if directions & (1 << k) == 0 {
                    continue;
                }
                let mut y = a as isize + dy;
                let mut x = b as isize + dx;
                let inside =
                    |y: isize, x: isize| (y as usize) < g.len() && (x as usize) < row.len();
                while inside(y, x) && g[y as usize][x as usize] == 0 {
                    y += dy;
                    x += dx
                }
                if bridge && (!inside(y, x) || g[y as usize][x as usize] != v) {
                    continue;
                }
                y -= dy;
                x -= dx;
                while (y, x) != (a as isize, b as isize) {
                    out[y as usize][x as usize] = if paint == 10 { v } else { paint };
                    y -= dy;
                    x -= dx;
                }
            }
        }
    }
    out
}

fn ray_search(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<Grid>) {
    let mut added = BTreeSet::new();
    for (x, y) in xs.iter().zip(ys) {
        for (&v, &z) in x.iter().flatten().zip(y.iter().flatten()) {
            if v != z {
                if v != 0 {
                    return (0, vec![]);
                }
                added.insert(z);
            }
        }
    }
    if added.is_empty() {
        return (0, vec![]);
    }
    let mut paints = vec![10];
    if added.len() == 1 {
        paints.push(*added.first().unwrap())
    }
    let mut sources = vec![10];
    sources.extend((1..10).filter(|&v| xs.iter().all(|g| g.iter().flatten().any(|&c| c == v))));
    let mut n = 0;
    let mut hits = vec![];
    for source in sources {
        for &color in &paints {
            for bridge in [true, false] {
                for mask in [5, 10, 15, 144, 96, 240, 255, 1, 2, 4, 8, 16, 32, 64, 128] {
                    n += 1;
                    if xs
                        .iter()
                        .zip(ys)
                        .all(|(x, y)| rays(x, mask, bridge, color, source) == *y)
                    {
                        let z = rays(test, mask, bridge, color, source);
                        if !hits.contains(&z) {
                            hits.push(z)
                        }
                    }
                }
            }
        }
    }
    (n, hits)
}

#[test]
fn transfer_rays_and_symbols() {
    let g = vec![vec![2, 0, 2, 0, 3, 0, 3]];
    assert_eq!(rays(&g, 5, true, 10, 10), vec![vec![2, 2, 2, 0, 3, 3, 3]]);
    assert_eq!(rays(&g, 5, true, 4, 3), vec![vec![2, 0, 2, 0, 3, 4, 3]]);
    let x = [vec![vec![1, 2]]];
    let y = [vec![vec![1, 0, 0, 2]]];
    assert_eq!(
        substitute(&x, &y, &vec![vec![2, 1, 1]]),
        Some(vec![vec![0, 2, 1, 0, 1, 0]])
    );
    assert!(substitute(&x, &y, &vec![vec![3]]).is_none());
}

// Intrinsic object coordinates. Compute once per connected component;
// the descriptors do not include a task ID or absolute grid positions.
use super::*;
use std::collections::VecDeque;

fn neighbors(
    y: usize,
    x: usize,
    h: usize,
    w: usize,
    diag: bool,
) -> impl Iterator<Item = (usize, usize)> {
    (y.saturating_sub(1)..=(y + 1).min(h - 1)).flat_map(move |i| {
        (x.saturating_sub(1)..=(x + 1).min(w - 1)).filter_map(move |j| {
            ((i != y || j != x) && (diag || i == y || j == x)).then_some((i, j))
        })
    })
}

pub(super) fn anatomy(cells: &[(usize, usize)]) -> (usize, usize, usize, usize, usize, usize) {
    let (mut top, mut left, mut bottom, mut right) = (30, 30, 0, 0);
    for &(y, x) in cells {
        top = top.min(y);
        left = left.min(x);
        bottom = bottom.max(y);
        right = right.max(x)
    }
    let (h, w) = (bottom - top + 3, right - left + 3);
    let mut mask = vec![vec![0; w]; h];
    for &(y, x) in cells {
        mask[y - top + 1][x - left + 1] = 1
    }
    let mut holes = 0;
    let mut area = 0;
    for y in 0..h {
        for x in 0..w {
            if mask[y][x] != 0 {
                continue;
            }
            let outside = y == 0 && x == 0;
            let mut todo = vec![(y, x)];
            mask[y][x] = 2;
            if !outside {
                holes += 1
            }
            while let Some((i, j)) = todo.pop() {
                if !outside {
                    area += 1
                }
                for (a, b) in neighbors(i, j, h, w, false) {
                    if mask[a][b] == 0 {
                        mask[a][b] = 2;
                        todo.push((a, b))
                    }
                }
            }
        }
    }
    (top, left, bottom, right, holes, area)
}

fn peel(g: &Grid, diag: bool) -> Vec<Vec<u8>> {
    let (h, w) = (g.len(), g[0].len());
    let mut d = vec![vec![u8::MAX; w]; h];
    let mut q = VecDeque::new();
    for y in 0..h {
        for x in 0..w {
            if y == 0
                || x == 0
                || y + 1 == h
                || x + 1 == w
                || neighbors(y, x, h, w, diag).any(|(i, j)| g[i][j] != g[y][x])
            {
                d[y][x] = 0;
                q.push_back((y, x))
            }
        }
    }
    while let Some((y, x)) = q.pop_front() {
        for (i, j) in neighbors(y, x, h, w, diag) {
            if g[y][x] == g[i][j] && d[i][j] == u8::MAX {
                d[i][j] = d[y][x] + 1;
                q.push_back((i, j))
            }
        }
    }
    d
}

fn fields(g: &Grid, diag: bool) -> Vec<Vec<usize>> {
    let (h, w) = (g.len(), g[0].len());
    let mut all = vec![vec![]; h * w];
    let mut components = parts(g, diag, true, 0);
    let inverse: Grid = g
        .iter()
        .map(|row| row.iter().map(|&v| u8::from(v == 0)).collect())
        .collect();
    components.extend(parts(&inverse, !diag, true, 0));
    let depth = peel(g, diag);
    for cells in components {
        let (t, l, b, r, holes, area) = anatomy(&cells);
        let height = b - t + 1;
        let width = r - l + 1;
        let peak = cells.iter().map(|&(i, j)| depth[i][j]).max().unwrap() as usize;
        for &(i, j) in &cells {
            let (a, x, y, d) = (i - t, j - l, b - i, r - j);
            let ring = a.min(x).min(y).min(d);
            let n = depth[i][j] as usize;
            let q = usize::from(a >= y) * 2 + usize::from(x >= d);
            all[i * w + j] = vec![
                holes,
                usize::from(holes > 0),
                area,
                peak,
                n,
                n % 2,
                peak - n,
                usize::from(n == peak),
                ring,
                ring % 2,
                q,
                usize::from(a > y),
                usize::from(x > d),
                usize::from(a >= y),
                usize::from(x >= d),
                (a + x) % 2,
                usize::from(a == y || x == d),
                usize::from(a == y && x == d),
                a.min(y),
                x.min(d),
                usize::from(a == x || a == d || y == x || y == d),
                usize::from(a == x || y == d),
                usize::from(height > width),
                usize::from(height < width),
                usize::from(i < h / 2),
                usize::from(j < w / 2),
                usize::from(2 * t + height > h),
                usize::from(2 * l + width > w),
                usize::from(t == 0 || l == 0 || b + 1 == h || r + 1 == w),
                a % 2,
                x % 2,
                usize::from(a % 2 == 1 && x % 2 == 1),
                usize::from(a % 2 == 0 && x % 2 == 0),
                usize::from(n == 0),
                usize::from(n > 0 && (a + x) % 2 == 0),
                usize::from(n > 0 && (a + x) % 2 == 1),
            ];
        }
    }
    all
}

pub(super) fn learn(xs: &[Grid], ys: &[Grid], test: &Grid) -> (usize, Vec<(&'static str, Grid)>) {
    let mut out = vec![];
    let mut trials = 0;
    for diag in [false, true] {
        let descriptions = xs
            .iter()
            .chain([test])
            .map(|g| fields(g, diag))
            .collect::<Vec<_>>();
        for attr in 0..descriptions[0][0].len() {
            for relative in [true, false] {
                trials += 1;
                // Relative form preserves original inks across palette changes.
                let key =
                    |c: u8, f: &Vec<usize>| (if relative { u8::from(c != 0) } else { c }, f[attr]);
                let mut table = BTreeMap::new();
                let mut fits = true;
                'sample: for ((g, t), desc) in xs.iter().zip(ys).zip(&descriptions) {
                    for ((&c, &v), f) in g.iter().flatten().zip(t.iter().flatten()).zip(desc) {
                        let k = key(c, f);
                        let y = if relative && c == v { 10 } else { v };
                        if table.insert(k, y).is_some_and(|prev| prev != y) {
                            fits = false;
                            break 'sample;
                        }
                    }
                }
                if !fits {
                    continue;
                }
                let mut z = test.clone();
                for (c, f) in z.iter_mut().flatten().zip(descriptions.last().unwrap()) {
                    let Some(&v) = table.get(&key(*c, f)) else {
                        fits = false;
                        break;
                    };
                    if v < 10 {
                        *c = v
                    }
                }
                if fits {
                    let family = match attr {
                        0..=2 => "cavities",
                        5 | 9 => "alternating_shells",
                        4 | 8 => "distance_shell",
                        3 | 6 | 7 => "relative_depth",
                        33.. => "interior_pattern",
                        _ => "object_coordinates",
                    };
                    if !out.contains(&(family, z.clone())) {
                        out.push((family, z))
                    }
                }
            }
        }
    }
    (trials, out)
}
#[test]
fn holes_and_edges() {
    let mut cells = vec![];
    for i in 0..3 {
        for j in 0..5 {
            if i != 1 || j % 2 == 0 {
                cells.push((i, j))
            }
        }
    }
    assert_eq!(anatomy(&cells), (0, 0, 2, 4, 2, 2));
    let g = vec![vec![1; 7]; 7];
    assert_eq!(peel(&g, true)[3][3], 3);
    assert_eq!(peel(&vec![vec![1; 30]], false)[0][15], 0);
    let z = vec![vec![2; 3]; 3];
    assert_eq!(fields(&z, false)[4][4], 1);
}

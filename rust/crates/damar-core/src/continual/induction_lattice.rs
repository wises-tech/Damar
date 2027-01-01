//! Fit placement relative to the free space of a repeating cell. Palette,
//! cell dimensions, object contents and grid size may all change at test time.
use super::*;

struct Cell {
    row: usize,
    col: usize,
    patch: Grid,
}
struct Lattice {
    base: Grid,
    cells: Vec<Cell>,
    height: usize,
    width: usize,
    background: u8,
}
fn pitch(points: &BTreeSet<usize>, extent: usize) -> Option<usize> {
    let step = *points.iter().nth(1)?;
    if points.first() != Some(&0)
        || step < 2
        || step * points.len() > extent
        || extent - step * points.len() >= step
        || !points.iter().enumerate().all(|(i, &p)| p == i * step)
    {
        return None;
    }
    Some(step)
}
impl Lattice {
    fn read(g: &Grid) -> Option<Self> {
        let anchor = g[0][0];
        let totals = counts(g);
        let background = (0..10).max_by_key(|&i| totals[i])? as u8;
        if anchor == background {
            return None;
        }
        let mut rows = BTreeSet::new();
        let mut cols = BTreeSet::new();
        let mut base = vec![vec![background; g[0].len()]; g.len()];
        for (r, row) in g.iter().enumerate() {
            for (c, &value) in row.iter().enumerate() {
                if value == anchor {
                    rows.insert(r);
                    cols.insert(c);
                    base[r][c] = value;
                }
            }
        }
        if totals[anchor as usize] != rows.len() * cols.len() {
            return None;
        }
        let height = pitch(&rows, g.len())?;
        let width = pitch(&cols, g[0].len())?;
        let mut cells = vec![];
        let mut covered = 0;
        for &row in &rows {
            for &col in &cols {
                let mut tile: Grid = g[row..row + height]
                    .iter()
                    .map(|line| line[col..col + width].to_vec())
                    .collect();
                tile[0][0] = background;
                if let Some(patch) = crop(&tile, background) {
                    covered += patch.iter().flatten().filter(|&&v| v != background).count();
                    cells.push(Cell { row, col, patch });
                }
            }
        }
        if cells.len() < 2
            || covered + totals[anchor as usize] + totals[background as usize]
                != g.len() * g[0].len()
        {
            return None;
        }
        Some(Self {
            base,
            cells,
            height,
            width,
            background,
        })
    }
    fn render(&self, y: Rule, x: Rule) -> Option<Grid> {
        let mut out = self.base.clone();
        for cell in &self.cells {
            let top = cell.row + y.position(self.height - cell.patch.len());
            let left = cell.col + x.position(self.width - cell.patch[0].len());
            for (i, row) in cell.patch.iter().enumerate() {
                for (j, &v) in row.iter().enumerate() {
                    if v != self.background {
                        let pixel = &mut out[top + i][left + j];
                        if *pixel != self.background {
                            return None;
                        }
                        *pixel = v;
                    }
                }
            }
        }
        Some(out)
    }
}

#[derive(Clone, Copy)]
struct Rule {
    num: usize,
    den: usize,
    up: bool,
}
impl Rule {
    fn position(self, free: usize) -> usize {
        (free * self.num + if self.up { self.den - 1 } else { 0 }) / self.den
    }
}

pub(super) fn infer(xs: &[Grid], ys: &[Grid], test: &Grid) -> Option<Grid> {
    if xs.len() < 2 || xs.len() != ys.len() || xs == ys {
        return None;
    }
    let probe = Lattice::read(test)?;
    let demos = xs.iter().map(Lattice::read).collect::<Option<Vec<_>>>()?;
    let mut rules = vec![
        Rule {
            num: 0,
            den: 1,
            up: false,
        },
        Rule {
            num: 1,
            den: 1,
            up: false,
        },
    ];
    for den in 2..=4 {
        for num in 1..den {
            for up in [false, true] {
                rules.push(Rule { num, den, up });
            }
        }
    }
    let mut best = usize::MAX;
    let mut predictions = BTreeSet::new();
    for &y in &rules {
        for &x in &rules {
            let complexity = y.den + x.den;
            if complexity > best
                || !demos
                    .iter()
                    .zip(ys)
                    .all(|(d, truth)| d.render(y, x).as_ref() == Some(truth))
            {
                continue;
            }
            if complexity < best {
                predictions.clear();
                best = complexity;
            }
            predictions.insert(probe.render(y, x));
        }
    }
    if predictions.len() != 1 {
        return None;
    }
    predictions.pop_first()?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn learns_distinct_axes_and_rejects_inconsistent_targets() {
        let pair = |height: usize, width: usize, ink: u8| {
            let mut x = vec![vec![0; 3 * width]; 2 * height];
            let mut y = x.clone();
            for i in [0, height] {
                for j in [0, width, 2 * width] {
                    x[i][j] = 9;
                    y[i][j] = 9;
                    x[i + 1][j + 1] = ink;
                    y[i + height - 1][j + (width - 1) / 3] = ink;
                }
            }
            (x, y)
        };
        let (xs, mut ys): (Vec<_>, Vec<_>) = [(4, 5), (5, 6), (7, 8), (4, 9)]
            .into_iter()
            .map(|(h, w)| pair(h, w, 3))
            .unzip();
        let (input, expected) = pair(8, 10, 7);
        assert_eq!(infer(&xs, &ys, &input), Some(expected));
        ys[0][0][1] = 2;
        assert_eq!(infer(&xs, &ys, &input), None);
    }
}

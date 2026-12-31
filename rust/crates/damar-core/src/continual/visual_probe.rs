//! Pixel-only orientation evidence for the E7-12 pilot. No labels or task IDs.
use super::*;
const SIDE: usize = 120;
// Frozen synthetic fit, seed 581221, 64 triples per noise/contrast cell.
// Keep the four response levels of the matched human pilot.
fn pilot_confidence(raw: u32, blank: bool, tail: bool, fine: bool) -> u32 {
    let (hits, n) = if tail {
        (72, 72)
    } else if fine {
        (13, 13)
    } else {
        match (blank, raw) {
            (true, 25) => (19, 33),
            (true, 50) => (219, 254),
            (true, 75) => (140, 146),
            (false, 25) => (27, 31),
            (false, 50) => (65, 71),
            (false, 75) => (79, 79),
            (false, 100) => (453, 453),
            _ => return raw,
        }
    };
    let probability = (hits + 1) as f64 / (n + 2) as f64;
    25 * (4. * probability).round().clamp(1., 4.) as u32
}

#[test]
fn pilot_scale_distinguishes_weak_blank_from_line() {
    assert_eq!(pilot_confidence(25, true, false, false), 50);
    assert_eq!(pilot_confidence(25, false, false, false), 75);
    assert_eq!(pilot_confidence(100, true, false, false), 100);
    for blank in [false, true] {
        let levels = [25, 50, 75, 100].map(|x| pilot_confidence(x, blank, false, false));
        assert!(levels.is_sorted());
        assert!(levels.iter().all(|v| [25, 50, 75, 100].contains(v)));
    }
}
// Frozen aggregate counts from the 864 synthetic E7-12 orientation controls
// recorded in v9.0-roles/visual-detector.json. No human or ARC observations.
fn synthetic_probability(confidence: u32) -> f64 {
    let (correct, total) = match confidence {
        25 => (42, 72),
        50 => (212, 261),
        75 => (143, 149),
        100 => (382, 382),
        _ => unreachable!("invalid detector bin"),
    };
    (correct + 1) as f64 / (total + 2) as f64
}
// A faint line can concentrate unusually bright pixels without a large
// average contrast. Scan for this independent cue only on apparent blanks.
// The tail score is a heuristic, not a calibrated probability on real scenes.
fn tail_evidence(image: &[u8]) -> [f64; 2] {
    let mut bins = [0usize; 256];
    for &v in image {
        bins[v as usize] += 1;
    }
    let mut cutoff = 256;
    let mut total = 0;
    for v in (0..256).rev() {
        if total + bins[v] > image.len() / 200 {
            break;
        }
        total += bins[v];
        cutoff = v;
    }
    let mut best = [0f64; 2];
    if total < 8 {
        return best;
    }
    let p = total as f64 / image.len() as f64;
    // Binomial log likelihood ratio for 144 samples in a 48 by 3 strip.
    let mut scores = [0.; 145];
    for (k, s) in scores.iter_mut().enumerate().skip(8) {
        let q = k as f64 / 144.;
        *s = k as f64 * (q / p).ln();
        if k < 144 {
            *s += (144 - k) as f64 * ((1. - q) / (1. - p)).ln();
        }
    }
    let mut points = vec![];
    for (i, &v) in image.iter().enumerate() {
        if v as usize >= cutoff {
            points.push(((i % SIDE) as isize, i / SIDE));
        }
    }
    for slope in 3..=17 {
        for (index, sign) in [-1., 1.].into_iter().enumerate() {
            // Vote for possible centre columns and vertical windows.
            let mut votes = [[0u8; 19]; SIDE];
            for &(x, y) in &points {
                let cx = x + (sign * slope as f64 * 0.05 * (y as f64 - 60.)).round() as isize;
                for u in cx - 1..=cx + 1 {
                    if !(15..105).contains(&u) {
                        continue;
                    }
                    for j in y.saturating_sub(47).div_ceil(4)..=(y / 4).min(18) {
                        let vote = &mut votes[u as usize][j];
                        *vote += 1;
                        best[index] = best[index].max(scores[*vote as usize]);
                    }
                }
            }
        }
    }
    best
}

// Refine unresolved strips at fractional pixel centres. The two edge
// weights sum to one. Normalize with squared weights so interpolating
// between columns cannot give a strip more evidence by itself.
fn fine_evidence(image: &[u8], mean: f64, sd: f64) -> [f64; 2] {
    let mut best = [0f64; 2];
    for (index, sign) in [-1., 1.].into_iter().enumerate() {
        for step in 5..=35 {
            let slope = sign * step as f64 / 40.;
            let mut offsets = [(0isize, 0.); SIDE];
            for (y, slot) in offsets.iter_mut().enumerate() {
                let x = slope * (60. - y as f64);
                *slot = (x.floor() as isize, x - x.floor());
            }
            for cx in 15..105 {
                let mut sums = [0.; SIDE + 1];
                let mut weights = [0.; SIDE + 1];
                for (y, &(offset, t)) in offsets.iter().enumerate() {
                    let x = cx + offset;
                    sums[y + 1] = sums[y];
                    weights[y + 1] = weights[y];
                    if !(1..118).contains(&x) {
                        continue;
                    }
                    let k = y * SIDE + x as usize;
                    sums[y + 1] += (1. - t) * image[k - 1] as f64
                        + image[k] as f64
                        + image[k + 1] as f64
                        + t * image[k + 2] as f64
                        - 3. * mean;
                    weights[y + 1] += 2. + (1. - t).powi(2) + t * t;
                }
                for len in [32, 40, 48, 56, 64] {
                    for start in (0..=SIDE - len).step_by(4) {
                        let power = weights[start + len] - weights[start];
                        if power < 2.49 * len as f64 {
                            continue;
                        }
                        let score = (sums[start + len] - sums[start]) / (sd * power.sqrt());
                        best[index] = best[index].max(score);
                    }
                }
            }
        }
    }
    best
}

fn measure(image: &[u8]) -> Value {
    let mean = image.iter().map(|&v| v as f64).sum::<f64>() / image.len() as f64;
    let sd = (image
        .iter()
        .map(|&v| (v as f64 - mean).powi(2))
        .sum::<f64>()
        / image.len() as f64)
        .sqrt()
        .max(1.);
    let mut peaks = [0f64; 2];
    for (index, sign) in [-1., 1.].into_iter().enumerate() {
        for slope in [0.25, 0.35, 0.45, 0.55, 0.65] {
            for cx in 15..105 {
                let mut prefix = [0.; 121];
                for y in 0..SIDE {
                    let x = (cx as f64 - sign * slope * (y as f64 - 60.)).round() as isize;
                    let v = if (1..119).contains(&x) {
                        let k = y * SIDE + x as usize;
                        (image[k - 1] as f64 + image[k] as f64 + image[k + 1] as f64 - 3. * mean)
                            / sd
                    } else {
                        0.
                    };
                    prefix[y + 1] = prefix[y] + v;
                }
                for len in [32, 48, 64] {
                    for start in (0..=SIDE - len).step_by(4) {
                        let score =
                            (prefix[start + len] - prefix[start]) / (3. * len as f64).sqrt();
                        peaks[index] = peaks[index].max(score);
                    }
                }
            }
        }
    }
    let peak = peaks[0].max(peaks[1]);
    let margin = (peaks[0] - peaks[1]).abs();
    let threshold = 4.8;
    let choice = if peak < threshold {
        "kosong"
    } else if peaks[0] > peaks[1] {
        "kiri"
    } else {
        "kanan"
    };
    let separation = if choice == "kosong" {
        threshold - peak
    } else {
        (peak - threshold).min(margin)
    };
    let clarity = if peak < 4.0 {
        1
    } else if peak < 5.5 {
        2
    } else if peak < 8. {
        3
    } else {
        4
    };
    let confidence = if separation < 0.3 {
        25
    } else if separation < 1. {
        50
    } else if separation < 3. {
        75
    } else {
        100
    };
    let tails = if choice == "kosong" {
        tail_evidence(image)
    } else {
        [0.; 2]
    };
    let rescued = tails[0].max(tails[1]) >= 20. && (tails[0] - tails[1]).abs() >= 4.;
    let fine = if !rescued && choice == "kosong" && sd > 1. {
        fine_evidence(image, mean, sd)
    } else {
        [0.; 2]
    };
    let refined = fine[0].max(fine[1]) >= 5.45 && (fine[0] - fine[1]).abs() >= 1.;
    let calibration = if rescued || refined {
        Value::Null
    } else {
        json!({"probability":synthetic_probability(confidence),
            "scope":"legacy mean contrast only, before the tail check","samples":864})
    };
    let choice = if refined {
        if fine[0] > fine[1] {
            "kiri"
        } else {
            "kanan"
        }
    } else if !rescued {
        choice
    } else if tails[0] > tails[1] {
        "kiri"
    } else {
        "kanan"
    };
    let raw = if rescued || refined { 50 } else { confidence };
    let confidence = pilot_confidence(raw, choice == "kosong", rescued, refined);
    json!({"choice":choice,"clarity":clarity,"confidence":confidence,"orientation_scores":peaks,"margin":margin,
 "raw_confidence":raw,"confidence_scope":"synthetic_orientation_v2","fit_samples":1152,
 "threshold":threshold,"confidence_calibrated":false,"scope":"visual_detector_only",
 "fine_scores":fine,"fine_override":refined,"tail_scores":tails,"tail_override":rescued,"synthetic_calibration":calibration})
}
pub(crate) fn probe(v: &Value) -> Option<Value> {
    if v.as_object()?.len() != 1 {
        return None;
    }
    let pixels: Vec<u8> = serde_json::from_value(v["pixels"].clone()).ok()?;
    if pixels.len() != SIDE * SIDE {
        return None;
    }
    Some(measure(&pixels))
}
#[test]
fn pixel_controls_and_label_exclusion() {
    let mut g = vec![100u8; SIDE * SIDE];
    assert_eq!(measure(&g)["choice"], "kosong");
    let bins = [25, 50, 75, 100].map(synthetic_probability);
    assert!(bins
        .windows(2)
        .all(|p| p[0] > 0. && p[0] < p[1] && p[1] < 1.));
    for y in 22..98 {
        let x = (60. + 0.5 * (y as f64 - 60.)).round() as usize;
        g[y * SIDE + x - 1..=y * SIDE + x + 1].fill(220);
    }
    assert_eq!(measure(&g)["choice"], "kiri");
    for row in g.chunks_exact_mut(SIDE) {
        row.reverse()
    }
    assert_eq!(measure(&g)["choice"], "kanan");
    assert!(probe(&json!({"pixels":g,"target":"kanan"})).is_none());
    assert!(probe(&json!({"pixels":[1]})).is_none());
}

// Restricted E7-11 control: two offset, axis-aligned wireframe faces on dark pixels.
// Return ambiguity on equal evidence. Never accept text or a requested viewpoint.
pub(crate) fn cube(v: &Value) -> Option<Value> {
    if v.as_object()?.len() != 1 {
        return None;
    }
    let pixels: Vec<u8> = serde_json::from_value(v["pixels"].clone()).ok()?;
    if pixels.len() != SIDE * SIDE {
        return None;
    }
    let mut faces = Vec::new();
    for y in 0..SIDE {
        let mut x = 0;
        while x < SIDE {
            if pixels[y * SIDE + x] < 64 {
                x += 1;
                continue;
            }
            let l = x;
            while x < SIDE && pixels[y * SIDE + x] >= 64 {
                x += 1
            }
            let r = x - 1;
            let b = y + r - l;
            if r - l < 16 || b >= SIDE {
                continue;
            }
            let ring = (l..=r)
                .flat_map(|u| [y * SIDE + u, b * SIDE + u])
                .chain((y + 1..b).flat_map(|u| [u * SIDE + l, u * SIDE + r]));
            let mut sum = 0usize;
            let mut valid = true;
            for k in ring {
                if pixels[k] < 64 {
                    valid = false;
                    break;
                }
                sum += pixels[k] as usize
            }
            if valid {
                faces.push(([l, y, r, b], sum))
            }
        }
    }
    if faces.len() != 2 {
        return None;
    }
    faces.sort_by_key(|f| f.0[0]);
    let [l, y, r, b] = faces[0].0;
    let [u, t, w, d] = faces[1].0;
    if r - l != w - u || l == u || t == y || u >= r || t >= b || d <= y {
        return None;
    }
    for (x, a) in [(l, y), (r, y), (l, b), (r, b)] {
        let dx = (u - l) as isize;
        let dy = t as isize - y as isize;
        let n = dx.max(dy.abs());
        for j in 1..n {
            let px = x + (dx * j) as usize / n as usize;
            let py = (a as isize + dy * j / n) as usize;
            if pixels[py * SIDE + px] < 64 {
                return None;
            }
        }
    }
    let frozen = CubeState {
        pixels_hash: hash(&pixels),
        faces: [faces[0], faces[1]],
    };
    let checkpoint = json!({"pixels_hash":frozen.pixels_hash,"faces":frozen.faces,
        "front":frozen.front()});
    let id = hash(checkpoint.to_string().as_bytes());
    let report = frozen.report();
    let mark = frozen.mark();
    Some(json!({"scope":"wireframe_control","checkpoint":checkpoint,
        "report":{"checkpoint":id,"face":report},
        "mark":{"checkpoint":id,"front_top_left":mark},"dispatch":false}))
}

// Freeze geometry and edge intensities before either readout. Neither branch
// receives the other's result, a textual prompt or the expected viewpoint.
struct CubeState {
    pixels_hash: String,
    faces: [([usize; 4], usize); 2],
}
impl CubeState {
    fn front(&self) -> Option<usize> {
        let [(left, a), (_, b)] = self.faces;
        let threshold = 20 * (left[2] - left[0]);
        (a.abs_diff(b) > threshold).then_some(usize::from(b > a))
    }
    fn report(&self) -> Option<&'static str> {
        self.front().map(|i| if i == 0 { "kiri" } else { "kanan" })
    }
    fn mark(&self) -> Option<[usize; 2]> {
        // Select a geometric coordinate directly by its margin over the other
        // face. This branch is independent of the order of faces in memory.
        let total: usize = self.faces.iter().map(|f| f.1).sum();
        self.faces.iter().find_map(|([x, y, r, _], brightness)| {
            (2 * brightness > total + 20 * (r - x)).then_some([*x, *y])
        })
    }
}

#[test]
fn checkpoint_readouts_follow_evidence_and_abstain_at_threshold() {
    let mut state = CubeState {
        pixels_hash: String::new(),
        faces: [([1, 15, 31, 45], 3600), ([11, 5, 41, 35], 3000)],
    };
    assert_eq!(state.mark(), None);
    assert_eq!(state.report(), None);
    state.faces[0].1 += 1;
    assert_eq!(state.mark(), Some([1, 15]));
    assert_eq!(state.report(), Some("kiri"));
    state.faces[1].1 = 5000;
    assert_eq!(state.report(), Some("kanan"));
    assert_eq!(state.mark(), Some([11, 5]));
    state.faces.reverse();
    assert_eq!(state.mark(), Some([11, 5]));
}

#[test]
fn reject_blank_and_prompt() {
    let pixels = vec![0u8; SIDE * SIDE];
    assert!(cube(&json!({"pixels":pixels})).is_none());
    assert!(cube(&json!({"pixels":pixels,"front":0})).is_none());
}

#[test]
fn sparse_tails_need_direction_and_support() {
    let mut image = vec![100; SIDE * SIDE];
    for i in 0..7 {
        image[(40 + i) * SIDE + 45 + i] = 240;
    }
    assert_eq!(tail_evidence(&image), [0., 0.]);
    let mut cross = vec![100; SIDE * SIDE];
    for i in 0..16 {
        let y = 40 + 2 * i;
        cross[y * SIDE + 40 + i] = 250;
        cross[y * SIDE + 80 - i] = 250;
    }
    let t = tail_evidence(&cross);
    assert!(t[0] > 20. && t[1] > 20.);
    assert_eq!(measure(&cross)["tail_override"], false);
}

#[test]
fn fractional_strips_require_directional_evidence() {
    let mut image = vec![100u8; SIDE * SIDE];
    for y in 30..90 {
        let x = (60.0 - 0.8 * (y as f64 - 60.0)).round() as usize;
        image[y * SIDE + x - 1..=y * SIDE + x + 1].fill(121);
    }
    let score = fine_evidence(&image, 100., 40.);
    assert!(score[1] > 5.45 && score[1] > score[0] + 1.);
    assert_eq!(measure(&vec![90; SIDE * SIDE])["fine_override"], false);
}

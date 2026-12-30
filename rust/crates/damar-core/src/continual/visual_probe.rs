//! Pixel-only orientation evidence for the E7-12 pilot. No labels or task IDs.
use super::*;
const SIDE: usize = 120;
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
    json!({"choice":choice,"clarity":clarity,"confidence":confidence,"orientation_scores":peaks,"margin":margin,
 "threshold":threshold,"confidence_calibrated":false,"scope":"visual_detector_only",
 "synthetic_calibration":{"probability":synthetic_probability(confidence),
 "scope":"E7-12-pilot-1 synthetic orientation only","samples":864}})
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
    let bins=[25,50,75,100].map(synthetic_probability);
    assert!(bins.windows(2).all(|p|p[0]>0. && p[0]<p[1] && p[1]<1.));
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
    let diff = faces[0].1.abs_diff(faces[1].1);
    let front = (diff > 4 * (r - l) * 5).then_some(usize::from(faces[1].1 > faces[0].1));
    let checkpoint = json!({"pixels_hash":hash(&pixels),"faces":faces,"front":front});
    let id = hash(checkpoint.to_string().as_bytes());
    let report = front.map(|i| if i == 0 { "kiri" } else { "kanan" });
    let mark = front.map(|i| [faces[i].0[0], faces[i].0[1]]);
    Some(json!({"scope":"wireframe_control","checkpoint":checkpoint,
        "report":{"checkpoint":id,"face":report},
        "mark":{"checkpoint":id,"front_top_left":mark},"dispatch":false}))
}

#[test]
fn reject_blank_and_prompt() {
    let pixels = vec![0u8; SIDE * SIDE];
    assert!(cube(&json!({"pixels":pixels})).is_none());
    assert!(cube(&json!({"pixels":pixels,"front":0})).is_none());
}

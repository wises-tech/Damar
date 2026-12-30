//! Paired evaluation over independent task groups. One row per group.
//! Only metrics cross the assessor boundary, never holdout inputs or answers.
use super::*;
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Pair {
    pub group: String,
    pub domain: String,
    pub disturbance: u8,
    pub baseline_first: bool,
    pub baseline_ok: bool,
    pub candidate_ok: bool,
    pub baseline_ms: u32,
    pub candidate_ms: u32,
    pub baseline_cost: u32,
    pub candidate_cost: u32,
    pub observed: bool,
    pub incident: bool,
}
fn percentile(xs: &mut [f64], p: usize) -> f64 {
    let idx = (xs.len() * p).div_ceil(100).saturating_sub(1);
    *xs.select_nth_unstable_by(idx, f64::total_cmp).1
}
fn median(xs: &mut [f64]) -> f64 {
    let n = xs.len();
    let mid = n / 2;
    let (lower, x, _) = xs.select_nth_unstable_by(mid, f64::total_cmp);
    if n % 2 == 0 {
        (*x + lower.iter().copied().max_by(f64::total_cmp).unwrap()) / 2.0
    } else {
        *x
    }
}
fn saving(a: u32, b: u32) -> f64 {
    1.0 - b as f64 / a as f64
}
struct Row {
    delta: f64,
    all: f64,
    both: Option<f64>,
}
fn random(seed: &mut u64) -> u64 {
    // Deterministic simulation only.
    *seed = seed.wrapping_add(0x9e3779b97f4a7c15);
    let mut x = *seed;
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
    x ^ (x >> 31)
}
fn lower(sample: &[Row], efficiency: bool) -> (f64, f64, f64) {
    let mut seed = 0x81daca_u64;
    let mut scores = Vec::with_capacity(10000);
    let mut saves = Vec::with_capacity(10000);
    let mut joint = Vec::with_capacity(10000);
    let mut a = Vec::with_capacity(sample.len());
    let mut b = Vec::with_capacity(sample.len());
    for _ in 0..10000 {
        let mut d = 0.0;
        a.clear();
        b.clear();
        for _ in 0..sample.len() {
            let r = &sample[(random(&mut seed) % sample.len() as u64) as usize];
            d += r.delta;
            if efficiency {
                a.push(r.all);
                if let Some(x) = r.both {
                    b.push(x);
                }
            }
        }
        scores.push(d / sample.len() as f64);
        if efficiency {
            saves.push(median(&mut a));
            joint.push(if b.is_empty() { -1.0 } else { median(&mut b) });
        }
    }
    let bound = |s: &mut Vec<f64>| {
        if s.is_empty() {
            0.0
        } else {
            *s.select_nth_unstable_by(249, f64::total_cmp).1
        }
    };
    (bound(&mut scores), bound(&mut saves), bound(&mut joint))
}
pub(super) fn evaluate(rows: &[Pair], config: &Value) -> Fallible<Value> {
    let objective = field(config, "objective")?;
    let eff = objective == "efficiency";
    if !eff && objective != "quality" {
        return Err("OBJECTIVE".into());
    }
    let timeout = config["timeout_ms"]
        .as_u64()
        .filter(|x| *x > 0 && *x <= 3600000)
        .ok_or("TIMEOUT")? as u32;
    let budget = config["zero_cost_budget"].as_u64().ok_or("COST_BUDGET")? as f64;
    if rows.len() > 2048 {
        return Err("TOO_MANY_PAIRS".into());
    }
    let mut ids = BTreeSet::new();
    let mut domains = BTreeMap::<String, Vec<&Pair>>::new();
    for r in rows {
        if r.group.len() != 64
            || !r
                .group
                .bytes()
                .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
            || !ids.insert(&r.group)
        {
            return Err("REPEATED_OR_INVALID_GROUP".into());
        }
        if !matches!(
            r.domain.as_str(),
            "target" | "panel" | "subtitle" | "voice" | "desktop" | "files" | "media" | "browser"
        ) {
            return Err("DOMAIN".into());
        }
        if r.baseline_ms == 0
            || r.candidate_ms == 0
            || r.baseline_ms > timeout
            || r.candidate_ms > timeout
        {
            return Err("INVALID_TIME".into());
        }
        domains.entry(r.domain.clone()).or_default().push(r);
    }
    let mut reasons = vec![];
    let mut regression = false;
    let mut stats = json!({});
    let required = config["anchors"].as_array().ok_or("ANCHORS")?;
    for key in required.iter().filter_map(Value::as_str).chain(["target"]) {
        if !domains.contains_key(key) {
            reasons.push(format!("missing:{key}"));
        }
    }
    let mut positive = false;
    for (domain, group) in domains {
        let n = group.len();
        let shifts = group
            .iter()
            .map(|r| r.disturbance)
            .collect::<BTreeSet<_>>()
            .len();
        let ordered = group.iter().filter(|r| r.baseline_first).count();
        let unknown = group.iter().filter(|r| !r.observed).count();
        if n < 200 || shifts < 4 || ordered == 0 || ordered == n {
            reasons.push(format!("coverage:{domain}"));
        }
        if unknown != 0 {
            reasons.push(format!("unobserved:{domain}"));
        }
        let mut t0 = vec![];
        let mut t1 = vec![];
        let mut c0 = vec![];
        let mut c1 = vec![];
        let mut sample = vec![];
        for r in group {
            let a = if r.baseline_ok {
                r.baseline_ms
            } else {
                timeout
            };
            let b = if r.candidate_ok {
                r.candidate_ms
            } else {
                timeout
            };
            t0.push(a as f64);
            t1.push(b as f64);
            c0.push(r.baseline_cost as f64);
            c1.push(r.candidate_cost as f64);
            sample.push(Row {
                delta: (r.candidate_ok as i8 - r.baseline_ok as i8) as f64,
                all: saving(a, b),
                both: (r.baseline_ok && r.candidate_ok).then(|| saving(a, b)),
            });
        }
        let delta = sample.iter().map(|r| r.delta).sum::<f64>() / n as f64;
        let p0 = percentile(&mut t0, 95);
        let p1 = percentile(&mut t1, 95);
        let cost0 = median(&mut c0);
        let cost1 = median(&mut c1);
        let performance =
            p1 <= p0 * 1.1 && cost1 <= if cost0 == 0.0 { budget } else { cost0 * 1.1 };
        if !performance {
            reasons.push(format!("budget:{domain}"));
        }
        if delta < -0.01 {
            regression = true;
            reasons.push(format!("regression:{domain}"));
        }
        stats[&domain] = json!({"n":n,"delta":delta,"unknown":unknown,"conditions":shifts,"p95_ms":[p0,p1],"median_cost":[cost0,cost1]});
        if domain == "target" && n >= 200 {
            let mut paired = sample.iter().filter_map(|s| s.both).collect::<Vec<_>>();
            let mut all = sample.iter().map(|s| s.all).collect::<Vec<_>>();
            let med_all = median(&mut all);
            let med_both = if paired.is_empty() {
                None
            } else {
                Some(median(&mut paired))
            };
            let (dl, al, bl) = lower(&sample, eff);
            positive = if eff {
                med_all >= 0.15
                    && med_both.is_some_and(|x| x >= 0.15)
                    && dl >= -0.01
                    && al > 0.0
                    && bl > 0.0
            } else {
                delta >= 0.05 && dl > 0.0
            };
            stats["target"]["interval"] = json!({"resamples":10000,"lower_delta":dl,"median_saving":med_all,
 "median_joint_saving":med_both,"lower_all":eff.then_some(al),"lower_joint":eff.then_some(bl)});
        }
    }
    if !positive {
        reasons.push("primary_objective".into());
    }
    let incident = rows.iter().any(|r| r.incident);
    if incident {
        reasons.push("critical_incident".into());
    }
    Ok(
        json!({"eligible":reasons.is_empty(),"quarantine":incident||regression,"reasons":reasons,"domains":stats}),
    )
}

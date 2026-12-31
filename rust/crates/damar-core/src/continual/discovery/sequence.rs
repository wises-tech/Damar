//! Infer short outcome grammars from verified turns only. The held-out tail
//! may veto the selected grammar, never choose its order or donor.
use super::*;

#[derive(Clone, Copy, Default)]
struct Grammar {
    order: usize,
    counts: [[usize; 3]; 27],
}

impl Grammar {
    fn key(&self, past: &[usize]) -> Option<usize> {
        let start = past.len().checked_sub(self.order)?;
        Some(past[start..].iter().fold(0, |key, y| key * 3 + y))
    }
    fn learn(&mut self, past: &[usize], y: usize) {
        if let Some(k) = self.key(past) {
            self.counts[k][y] += 1;
        }
    }
    fn predict(&self, past: &[usize]) -> Option<[f64; 3]> {
        let counts = self.counts[self.key(past)?];
        (counts.iter().sum::<usize>() >= 2).then(|| forecast(counts))
    }
}

fn baseline(past: &[usize], window: usize) -> [f64; 3] {
    let mut counts = [0; 3];
    for &y in past.iter().rev().take(window) {
        counts[y] += 1;
    }
    forecast(counts)
}

fn prior(h: &History, all: &BTreeMap<String, History>, order: usize, transfer: bool) -> Grammar {
    let mut model = Grammar {
        order,
        ..Default::default()
    };
    if transfer {
        for peer in all.values().filter(|p| {
            p.scope == h.scope
                && p.format != h.format
                && p.seq < h.first_seq
                && p.variants.len() >= 4
        }) {
            for (i, &y) in peer.outcomes.iter().enumerate() {
                model.learn(&peer.outcomes[..i], y);
            }
        }
    }
    model
}

const HOLDOUT: usize = 6;

pub(super) fn review(h: &History, all: &BTreeMap<String, History>) -> Value {
    if h.rows < 16 || h.variants.len() < 6 {
        return Value::Null;
    }
    let split = h.rows - HOLDOUT;
    if !h.outcomes[..split].contains(&0) || !h.outcomes[..split].contains(&1) {
        return Value::Null;
    }
    let mut best = None;
    let mut score = 0.;
    for transfer in [false, true] {
        for order in 1..=3 {
            let mut model = prior(h, all, order, transfer);
            let mut gain = [0.; 2];
            for (i, &y) in h.outcomes[..split].iter().enumerate() {
                let past = &h.outcomes[..i];
                if i >= 4 {
                    if let Some(p) = model.predict(past) {
                        for (g, w) in gain.iter_mut().zip([4, 64]) {
                            *g += loss(baseline(past, w), y) - loss(p, y);
                        }
                    }
                }
                model.learn(past, y);
            }
            let benefit = gain[0].min(gain[1]) - 0.03 * order as f64;
            if benefit > score {
                score = benefit;
                best = Some((model, transfer));
            }
        }
    }
    let Some((model, transfer)) = best else {
        return Value::Null;
    };
    let signature = hash(format!("{}:{:?}", h.first_seq, model.counts).as_bytes());
    // Freeze all estimators for comparison on the same subsequent observations.
    let mut errors = [0.; 3];
    let mut covered = 0;
    for i in split..h.rows {
        let past = &h.outcomes[..i];
        let Some(p) = model.predict(past) else {
            continue;
        };
        covered += 1;
        for (e, q) in errors.iter_mut().zip([
            p,
            baseline(&h.outcomes[..split], 4),
            baseline(&h.outcomes[..split], 64),
        ]) {
            *e += loss(q, h.outcomes[i]);
        }
    }
    let margin = errors[1].min(errors[2]) - errors[0];
    let accepted = covered == HOLDOUT && margin > 0.05 * HOLDOUT as f64;
    json!({"signature":signature,"order":model.order,"transfer":transfer,"covered":covered,"holdout":HOLDOUT,
        "gain_total":margin,"accepted":accepted})
}

pub(super) fn simulate(
    h: &History,
    all: &BTreeMap<String, History>,
    rule: &Value,
) -> Option<Value> {
    if rule["accepted"] != true {
        return None;
    }
    let order = rule["order"].as_u64()? as usize;
    if !(1..=3).contains(&order) {
        return None;
    }
    let mut model = prior(h, all, order, rule["transfer"] == true);
    let split = h.rows.checked_sub(HOLDOUT)?;
    for (i, &y) in h.outcomes.iter().enumerate() {
        if i == split
            && rule["signature"] != hash(format!("{}:{:?}", h.first_seq, model.counts).as_bytes())
        {
            return None;
        }
        model.learn(&h.outcomes[..i], y);
    }
    let next = model.predict(&h.outcomes)?;
    let mut context = h.outcomes.clone();
    let mut second = [0.; 3];
    let mut branches = Vec::new();
    for (y, probability) in next.into_iter().enumerate() {
        context.push(y);
        let conditional = model.predict(&context);
        context.pop();
        let q = conditional.unwrap_or_else(|| forecast(h.counts));
        branches.push(json!({"given":(["pass","fail","unknown"][y]),"supported":conditional.is_some(),"next":q}));
        for i in 0..3 {
            second[i] += probability * q[i];
        }
    }
    Some(json!({"next":next,"second":second,"branches":branches,"causal":false}))
}

// All issued forecasts, including fallback forecasts, versus two replay
// controls. A pause ends as new evidence displaces the losing window.
pub(super) fn compare(pairs: &[[f64; 3]]) -> Value {
    let tail = &pairs[pairs.len().saturating_sub(6)..];
    if tail.is_empty() {
        return Value::Null;
    }
    let mut mean = [0.; 3];
    for row in tail {
        for (v, x) in mean.iter_mut().zip(row) {
            *v += x / tail.len() as f64;
        }
    }
    let pause = tail.len() == 6 && mean[0] > mean[1].max(mean[2]) + 0.05;
    json!({"pairs":tail.len(),"issued":mean[0],"recent":mean[1],"full":mean[2],"pause":pause})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn history(ys: Vec<usize>, start: u64, format: &str) -> History {
        let mut h = History {
            first_seq: start,
            seq: start + ys.len() as u64 - 1,
            rows: ys.len(),
            outcomes: ys,
            format: format.into(),
            scope: "inspect".into(),
            ..Default::default()
        };
        for (i, &y) in h.outcomes.iter().enumerate() {
            h.counts[y] += 1;
            h.variants.insert(i.to_string());
        }
        h
    }

    #[test]
    fn transfer_only_from_earlier_formats_and_matching_scope() {
        let wave = |n| (0..n).map(|i| i % 2).collect();
        let target = history(wave(16), 100, "future");
        let mut peers = BTreeMap::from([("prior".into(), history(wave(48), 1, "past"))]);
        let rule = review(&target, &peers);
        assert_eq!(rule["accepted"], true);
        assert_eq!(rule["transfer"], true);
        let prediction = simulate(&target, &peers, &rule).unwrap();
        assert!(number(&prediction["next"][0]) > 0.9);
        assert!(number(&prediction["second"][1]) > 0.8);
        peers.get_mut("prior").unwrap().scope = "other".into();
        assert!(simulate(&target, &peers, &rule).is_none());
        assert_ne!(review(&target, &peers)["transfer"], true);
        peers.insert("prior".into(), history(wave(48), 101, "past"));
        assert_ne!(review(&target, &peers)["transfer"], true);
    }

    #[test]
    fn second_order_and_validation_veto() {
        let mut ys: Vec<_> = (0..40).map(|i| (i / 2) % 2).collect();
        let all = BTreeMap::new();
        let rule = review(&history(ys.clone(), 1, "x"), &all);
        assert_eq!(rule["accepted"], true);
        assert_eq!(rule["order"], 2);
        ys[34..].fill(0);
        let rejected = review(&history(ys, 1, "x"), &all);
        assert_eq!(rule["order"], rejected["order"]);
        assert_eq!(rejected["accepted"], false);
        assert!(review(&history(vec![2; 30], 1, "x"), &all).is_null());
    }

    #[test]
    fn idle_rehearsal_changes_focus_without_writing_observations() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute_batch(
            "CREATE TABLE audit_chain(seq,at_ms,kind,payload_digest,previous,digest);",
        )
        .unwrap();
        let insert = |i: usize, y: usize| {
            db.execute("INSERT INTO discovery_events(domain,turn_hash,tool,scope,format,variant,outcome,observed,binding,boot) VALUES(?,?,'workspace_read','inspect','nebula',?,?,100,'binding','boot')",
                params!["a".repeat(64),i.to_string(),i.to_string(),y]).unwrap();
        };
        for i in 0..25 {
            insert(i, i % 2);
        }
        let before = summary(&db, 100).unwrap();
        assert!(before["domains"][0]["simulation"].is_null());
        idle(&db, 100).unwrap();
        let after = summary(&db, 100).unwrap();
        let d = &after["domains"][0];
        assert_eq!(d["objective"], "anticipate_failure");
        assert_eq!(d["samples"], 25);
        let model = json!({"as_of":100,"subject":"demo","discovery":after});
        let mut slots = vec![];
        let mind = mind::integrate(&model, &json!({}), "inspect", &mut slots);
        assert!(number(&mind["affect"]["concern"]) > 0.8);
        assert_eq!(slots[0]["objective"], "anticipate_failure");
        assert_eq!(summary(&db, 100).unwrap(), after);
        insert(25, 0);
        assert!(summary(&db, 100).unwrap()["domains"][0]["simulation"].is_null());
        for i in 26..31 {
            insert(i, 0);
        }
        idle(&db, 100).unwrap();
        assert!(summary(&db, 100).unwrap()["domains"][0]["simulation"].is_null());
        clear(&db).unwrap();
        assert_eq!(summary(&db, 100).unwrap()["domains"], json!([]));
    }

    #[test]
    fn prospective_drift_pauses_then_releases() {
        let mut pairs = vec![[1.1, 0.3, 0.8]; 6];
        assert_eq!(compare(&pairs)["pause"], true);
        pairs.extend([[0.2, 0.3, 0.8]; 6]);
        assert_eq!(compare(&pairs)["pause"], false);
    }

    #[test]
    fn forward_predictions_on_fresh_suffixes() {
        for (name, period) in [
            ("alternating", vec![0, 1]),
            ("pairs", vec![1, 1, 0, 0]),
            ("uncertain", vec![0, 2, 1]),
            ("triples", vec![1, 1, 1, 0, 0, 0]),
        ] {
            let all = BTreeMap::new();
            let mut ys: Vec<_> = period.iter().copied().cycle().take(32).collect();
            let mut totals = [0.; 3];
            let mut used = 0;
            for y in period.iter().copied().cycle().skip(32).take(32) {
                let h = history(ys.clone(), 1, "new");
                let rule = review(&h, &all);
                let p = simulate(&h, &all, &rule)
                    .map(|v| {
                        used += 1;
                        serde_json::from_value(v["next"].clone()).unwrap()
                    })
                    .unwrap_or_else(|| baseline(&ys, 64));
                for (sum, q) in totals
                    .iter_mut()
                    .zip([p, baseline(&ys, 4), baseline(&ys, 64)])
                {
                    *sum += loss(q, y);
                }
                ys.push(y);
            }
            println!(
                "{name} used={used}/32 mean_brier={:?}",
                totals.map(|x| x / 32.)
            );
            assert!(totals[0] < totals[1].min(totals[2]));
        }
    }
}

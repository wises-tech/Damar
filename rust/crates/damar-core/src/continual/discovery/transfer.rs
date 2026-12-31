//! Learn one-step associations between capabilities, never commands or causes.
use super::*;

pub(super) struct Event {
    pub seq: u64,
    pub at: u64,
    pub turn: String,
    pub variant: String,
    pub y: usize,
}
const TAIL: usize = 8;
const GAP: u64 = autonomy::DAY / 24;

// At most one vote per interval. Do not reach past a newer unknown or
// concurrent observation to find a more convenient match.
fn preceding<'a>(source: &'a History, target: &[Event], i: usize) -> Option<&'a Event> {
    let t = &target[i];
    let s = source.events.iter().rev().find(|e| e.seq < t.seq)?;
    if s.y > 1
        || t.y > 1
        || s.turn == t.turn
        || s.at >= t.at
        || t.at - s.at > GAP
        || (i > 0 && (s.seq <= target[i - 1].seq || s.at <= target[i - 1].at))
    {
        return None;
    }
    Some(s)
}

fn fit(h: &History, source: &History, split: usize) -> Option<([[usize; 3]; 2], usize)> {
    if source.scope == h.scope {
        return None;
    }
    let mut counts = [[0; 3]; 2];
    let mut inputs = BTreeSet::new();
    let mut outputs = BTreeSet::new();
    // Reserve space for the suffix and fresh observations in the 64-row
    // source buffer. Anchor the window before validation, even at serving.
    let end = source
        .events
        .partition_point(|e| e.seq < h.events[split - 1].seq);
    let first = source.events.get(end.saturating_sub(48))?.seq;
    for (i, t) in h.events[..split].iter().enumerate() {
        if let Some(s) = preceding(source, &h.events, i).filter(|s| s.seq >= first) {
            inputs.insert(&s.variant);
            outputs.insert(&t.variant);
            counts[s.y][t.y] += 1;
        }
    }
    if inputs.len().min(outputs.len()) < 6 {
        return None;
    }
    let mut score = 0;
    for row in counts {
        let n = row[0] + row[1];
        let errors = row[0].min(row[1]);
        if n < 4 || errors * 8 > n {
            return None;
        }
        score += n - 2 * errors;
    }
    if (counts[0][0] > counts[0][1]) == (counts[1][0] > counts[1][1]) || score < 12 {
        return None;
    }
    Some((counts, score))
}

fn assess(
    h: &History,
    source: &History,
    id: &str,
    split: usize,
    counts: [[usize; 3]; 2],
) -> Option<Value> {
    let mut seen = [0; 2];
    let mut errors = [0.; 3];
    let mut full = [0; 3];
    let mut short = [0; 3];
    for t in &h.events[..split] {
        full[t.y] += 1;
    }
    for t in &h.events[split - 4..split] {
        short[t.y] += 1;
    }
    for (i, t) in h.events.iter().enumerate().skip(split) {
        let s = preceding(source, &h.events, i)?;
        seen[s.y] += 1;
        let p = forecast(counts[s.y]);
        if p[t.y] <= 0.5 {
            return None;
        }
        for (sum, q) in errors.iter_mut().zip([p, forecast(full), forecast(short)]) {
            *sum += loss(q, t.y);
        }
        full[t.y] += 1;
        short[t.y] += 1;
        short[h.events[i - 4].y] -= 1;
    }
    let gain = (errors[1].min(errors[2]) - errors[0]) / TAIL as f64;
    if seen.contains(&0) || gain <= 0.05 {
        return None;
    }
    Some(
        json!({"source_id":id,"capability":source.scope,"counts":counts,"holdout":TAIL,
        "gain":gain,"causal":false,"first":h.first_seq,"through":h.seq}),
    )
}

pub(super) fn review(h: &History, all: &BTreeMap<String, History>) -> Value {
    if h.events.len() < 12 + TAIL {
        return Value::Null;
    }
    let split = h.events.len() - TAIL;
    // Only the winner sees the validation suffix. A veto ends this review.
    all.iter()
        .filter_map(|(id, s)| fit(h, s, split).map(|(c, n)| (id, s, c, n)))
        .max_by_key(|x| x.3)
        .and_then(|(id, s, c, _)| assess(h, s, id, split, c))
        .unwrap_or(Value::Null)
}

pub(super) fn predict(
    h: &History,
    all: &BTreeMap<String, History>,
    rule: &Value,
    now: u64,
) -> Option<Value> {
    let id = rule["source_id"].as_str()?;
    let source = all.get(id)?;
    let s = source.events.last()?;
    if s.y > 1
        || s.seq <= h.seq
        || s.at <= h.at
        || now.checked_sub(s.at)? > GAP
        || h.events.iter().any(|t| t.turn == s.turn)
    {
        return None;
    }
    let split = h.events.len().checked_sub(TAIL).filter(|n| *n >= 12)?;
    let (counts, _) = fit(h, source, split)?;
    let check = assess(h, source, id, split, counts)?;
    // Recheck after retention, expiry or erasure. JSON round trips may
    // change the last decimal of gain, which is recomputed above.
    for field in ["counts", "first", "through", "capability"] {
        if check[field] != rule[field] {
            return None;
        }
    }
    Some(json!(forecast(counts[s.y])))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn insert(db: &Connection, scope: &str, i: usize, y: usize, at: usize) {
        db.execute("INSERT INTO discovery_events(domain,turn_hash,tool,scope,format,variant,outcome,observed,binding,boot) VALUES(?,?,'inspect',?,'generic',?,?,?,'binding','boot')",
        params![hash(scope.as_bytes()),format!("{scope}-{i}"),scope,i.to_string(),y,at]).unwrap();
    }
    fn setup() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute_batch(
            "CREATE TABLE audit_chain(seq,at_ms,kind,payload_digest,previous,digest);",
        )
        .unwrap();
        db
    }
    fn target(v: &Value) -> &Value {
        v["domains"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["capability"] == "tango")
            .unwrap()
    }
    #[test]
    fn attention_uses_fresh_evidence_and_releases_on_reversal() {
        let db = setup();
        for (i, b) in "00101101110001010010111000110100".bytes().enumerate() {
            let y = (b - b'0') as usize;
            insert(&db, "echo", i, 1 - y, i * 2 + 1);
            insert(&db, "tango", i, y, i * 2 + 2);
        }
        for _ in 0..2 {
            idle(&db, 64).unwrap();
        }
        let before = summary(&db, 64).unwrap();
        assert_eq!(target(&before)["transfer_active"], false);
        insert(&db, "echo", 32, 0, 65);
        let after = summary(&db, 65).unwrap();
        assert_eq!(
            target(&after)["transfer_active"],
            true,
            "{}",
            target(&after)
        );
        assert_eq!(target(&after)["objective"], "anticipate_failure");
        let mut slots = vec![];
        let m = mind::integrate(
            &json!({"as_of":65,"subject":"demo","discovery":after}),
            &json!({}),
            "tango",
            &mut slots,
        );
        assert!(number(&m["affect"]["concern"]) > 0.75);
        assert_eq!(slots[0]["objective"], "anticipate_failure");
        assert_eq!(
            target(&summary(&db, 66 + GAP).unwrap())["transfer_active"],
            false
        );
        insert(&db, "tango", 32, 0, 66);
        insert(&db, "echo", 33, 0, 67);
        for _ in 0..2 {
            idle(&db, 67).unwrap();
        }
        assert!(target(&summary(&db, 67).unwrap())["review"]["transfer"].is_null());
    }

    #[test]
    fn rolling_window_retains_only_supported_rules() {
        let db = setup();
        for i in 0..64 {
            insert(&db, "echo", i, i % 2, 2 * i + 1);
            insert(&db, "tango", i, i % 2, 2 * i + 2);
        }
        let mut all = histories(&db, 128).unwrap();
        let h = all.remove(&hash(b"tango")).unwrap();
        let rule = review(&h, &all);
        insert(&db, "echo", 64, 1, 129);
        db.execute("DELETE FROM discovery_events WHERE seq=1", [])
            .unwrap();
        let fresh = histories(&db, 129).unwrap();
        assert!(number(&predict(&h, &fresh, &rule, 129).unwrap()[1]) > 0.9);
        db.execute("DELETE FROM discovery_events WHERE seq=127", [])
            .unwrap();
        assert!(predict(&h, &histories(&db, 129).unwrap(), &rule, 129).is_none());
    }

    #[test]
    fn blind_next_turn_and_controls() {
        let mut seed = 97531u64;
        let mut bit = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            (seed >> 63) as usize
        };
        let mut scores = [0.; 2];
        let mut accepted = 0;
        let mut random = 0;
        for trial in 0..100 {
            let db = setup();
            let inverse = trial % 2;
            for i in 0..40 {
                let y = bit();
                insert(&db, "echo", i, y ^ inverse, i * 3 + 1);
                insert(&db, "noise", i, bit(), i * 3 + 2);
                insert(&db, "tango", i, y, i * 3 + 3);
            }
            let mut all = histories(&db, 120).unwrap();
            let h = all.remove(&hash(b"tango")).unwrap();
            let rule = review(&h, &all);
            let x = bit();
            insert(&db, "echo", 40, x, 121);
            let fresh = histories(&db, 121).unwrap();
            let p = forecast(h.counts);
            let mut q = p;
            if let Some(v) = predict(&h, &fresh, &rule, 121) {
                q = serde_json::from_value(v).unwrap();
                accepted += 1;
            }
            let y = x ^ inverse;
            scores[0] += loss(q, y);
            scores[1] += loss(p, y);
            let mut donor = all.remove(&hash(b"echo")).unwrap();
            random += (!review(&h, &all).is_null()) as usize;
            for mode in 0..4 {
                for (i, e) in donor.events.iter_mut().enumerate() {
                    let t = &h.events[i];
                    e.at = t.at - 2;
                    e.turn = format!("echo-{i}");
                    e.y = t.y ^ inverse;
                    match mode {
                        0 => e.at = t.at,
                        1 => e.turn = t.turn.clone(),
                        2 if i >= 32 => e.y ^= 1,
                        3 => e.y = 2,
                        _ => {}
                    }
                }
                all.insert(hash(b"echo"), donor);
                assert!(review(&h, &all).is_null());
                donor = all.remove(&hash(b"echo")).unwrap();
            }
        }
        println!(
            "accepted={accepted}/100 random={random}/100 Brier transfer vs full {:?}",
            scores.map(|s| s / 100.)
        );
        assert!(accepted >= 95 && random <= 1 && scores[0] < scores[1] * 0.25);
    }
}

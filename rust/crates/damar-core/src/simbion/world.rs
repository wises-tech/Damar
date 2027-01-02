//! Small UI world model: learns observed action transitions per target
//! (which verb tends to follow which) from verified bus actions, so the next
//! UI step can be predicted without a screenshot or an LLM. Advisory only:
//! replay still runs through the grant-gated bus.
use super::*;

const MAX_TARGETS: usize = 4096;

fn path() -> PathBuf {
    data_dir().join("simbion-v2").join("world").join("model.json")
}

fn load() -> Value {
    fs::read(path())
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .unwrap_or_else(|| json!({"transitions": {}, "last": {}}))
}

fn save(v: &Value) -> Result<()> {
    let p = path();
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|_| "WORLD_DIR")?;
    }
    crate::atomic_write(&p, v.to_string().as_bytes())
}

fn bump(map: &mut serde_json::Map<String, Value>, k: &str) {
    let cur = map.get(k).and_then(Value::as_u64).unwrap_or(0);
    map.insert(k.to_string(), json!(cur + 1));
}

/// Record a verified action for `target`; the previous verb on the same
/// target forms one observed transition.
pub(crate) fn observe(target: &str, verb: &str) {
    let mut m = load();
    let key: String = target.chars().take(120).collect();
    let prev = m["last"]
        .get(&key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if let Some(root) = m.as_object_mut() {
        if !prev.is_empty() && prev != verb {
            let trans = root
                .entry("transitions")
                .or_insert_with(|| json!({}))
                .as_object_mut();
            if let Some(trans) = trans {
                if trans.len() >= MAX_TARGETS && !trans.contains_key(&key) {
                    trans.clear();
                }
                let slot = trans
                    .entry(key.clone())
                    .or_insert_with(|| json!({}))
                    .as_object_mut();
                if let Some(slot) = slot {
                    let seq = slot
                        .entry(prev.clone())
                        .or_insert_with(|| json!({}))
                        .as_object_mut();
                    if let Some(seq) = seq {
                        bump(seq, verb);
                    }
                }
            }
        }
        if let Some(last) = root
            .entry("last")
            .or_insert_with(|| json!({}))
            .as_object_mut()
        {
            last.insert(key, json!(verb));
        }
    }
    let _ = save(&m);
}

fn predict(a: &Value) -> Value {
    let target = a["target"].as_str().unwrap_or("");
    let m = load();
    let last = m["last"]
        .get(target)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let seq = m["transitions"].get(target).and_then(|t| {
        if last.is_empty() {
            None
        } else {
            t.get(&last)
        }
    });
    let Some(seq) = seq.and_then(Value::as_object) else {
        return json!({
            "target": target, "last": last, "next": Value::Null,
            "confidence": 0.0, "candidates": [], "verified": true
        });
    };
    let mut rows: Vec<(String, u64)> = seq
        .iter()
        .map(|(k, v)| (k.clone(), v.as_u64().unwrap_or(0)))
        .collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let total: u64 = rows.iter().map(|(_, n)| *n).sum();
    let top = rows.first().cloned();
    let candidates: Vec<Value> = rows
        .iter()
        .take(5)
        .map(|(v, n)| json!({"verb": v, "count": n}))
        .collect();
    let (next, confidence) = match top {
        Some((v, n)) if total > 0 => (json!(v), (n as f64 / total as f64 * 1000.0).round() / 1000.0),
        _ => (Value::Null, 0.0),
    };
    json!({
        "target": target, "last": last, "next": next,
        "confidence": confidence, "candidates": candidates, "verified": true
    })
}

fn stats() -> Value {
    let m = load();
    let targets = m["transitions"].as_object().map(|o| o.len()).unwrap_or(0);
    let seen = m["last"].as_object().map(|o| o.len()).unwrap_or(0);
    json!({"targets": targets, "seen": seen, "verified": true})
}

/// `simbion.world` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("stats") {
        "predict" => Ok(predict(a)),
        "reset" => {
            let p = path();
            let _ = fs::remove_file(&p);
            Ok(json!({"reset": true, "verified": !p.exists()}))
        }
        _ => Ok(stats()),
    }
}

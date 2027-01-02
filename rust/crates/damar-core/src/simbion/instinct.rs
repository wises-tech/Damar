//! Instinct: baseline-driven anomaly score over the host discovery snapshot.
//! First call stores the baseline; later calls report what changed and a
//! weighted score (new startup entry = 3, new listener = 2, new app/process = 1).
use super::*;

fn path() -> PathBuf {
    data_dir().join("simbion-v2").join("instinct.json")
}

fn strings(snap: &Value, key: &str, field: &str) -> Vec<String> {
    let mut out: Vec<String> = snap[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| {
            v[field]
                .as_str()
                .map(|s| s.chars().take(200).collect::<String>())
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

fn shape(snap: &Value) -> Value {
    json!({
        "startup": strings(snap, "startup", "id"),
        "network": strings(snap, "network", "local"),
        "apps": strings(snap, "apps", "id"),
        "processes": strings(snap, "processes", "exe"),
    })
}

fn list(v: &Value, key: &str) -> Vec<String> {
    v[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str().map(String::from))
        .collect()
}

fn weights(key: &str) -> u64 {
    match key {
        "startup" => 3,
        "network" => 2,
        "apps" | "processes" => 1,
        _ => 0,
    }
}

/// `simbion.instinct` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    let now = shape(&host::snapshot());
    match a["op"].as_str().unwrap_or("score") {
        "reset" => {
            let p = path();
            if let Some(d) = p.parent() {
                fs::create_dir_all(d).map_err(|_| "INSTINCT_DIR")?;
            }
            crate::atomic_write(&p, now.to_string().as_bytes())?;
            Ok(json!({"reset": true, "verified": true}))
        }
        "contain" => {
            let scored = control(&json!({"op": "score"}))?;
            let level = scored["level"].as_str().unwrap_or("calm").to_string();
            let required = level == "alert" || level == "warn";
            let mut actions: Vec<Value> = Vec::new();
            if let Some(map) = scored["anomalies"].as_object() {
                for (cat, info) in map {
                    let added = info["added"].as_array().cloned().unwrap_or_default();
                    for item in added {
                        let item = item.as_str().unwrap_or("").to_string();
                        let (kind, verb, note) = match cat.as_str() {
                            "network" => (
                                "review_listener",
                                "inspect",
                                "listener baru: tinjau, lalu blokir port di firewall bila asing",
                            ),
                            "startup" => (
                                "review_startup",
                                "remove",
                                "entri startup baru: tinjau, lalu hapus lewat simbion.act bila tak dikenal",
                            ),
                            "processes" => (
                                "review_process",
                                "inspect",
                                "proses baru: tinjau exe/path sebelum kill",
                            ),
                            "apps" => (
                                "review_app",
                                "inspect",
                                "aplikasi baru: tinjau asal-usulnya",
                            ),
                            _ => continue,
                        };
                        actions.push(json!({
                            "kind": kind, "category": cat, "target": item,
                            "verb": verb, "note": note
                        }));
                    }
                }
            }
            if required {
                let _ = hostgraph::add_event(
                    "instinct.alert",
                    "instinct",
                    &json!({"level": level, "score": scored["score"], "actions": actions.len()}),
                );
            }
            Ok(json!({
                "level": level, "score": scored["score"],
                "containment_required": required, "actions": actions,
                "applied": false, "trial": true,
                "note": "rencana containment; eksekusi tiap aksi lewat simbion.act setelah grant",
                "verified": true
            }))
        }
        _ => {
            let base = fs::read(path())
                .ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
            let Some(base) = base else {
                let p = path();
                if let Some(d) = p.parent() {
                    let _ = fs::create_dir_all(d);
                }
                crate::atomic_write(&p, now.to_string().as_bytes())?;
                return Ok(json!({
                    "baseline": "created", "score": 0,
                    "anomalies": {}, "verified": true
                }));
            };
            let mut score = 0u64;
            let mut anomalies = serde_json::Map::new();
            for key in ["startup", "network", "apps", "processes"] {
                let b = list(&base, key);
                let c = list(&now, key);
                let added: Vec<&String> = c.iter().filter(|x| !b.contains(x)).collect();
                let w = weights(key);
                score += added.len() as u64 * w;
                if !added.is_empty() {
                    anomalies.insert(
                        key.to_string(),
                        json!({"added": added, "added_count": added.len(), "weight": w}),
                    );
                }
            }
            let level = match score {
                0 => "calm",
                1..=3 => "notice",
                4..=9 => "warn",
                _ => "alert",
            };
            Ok(json!({
                "score": score, "level": level, "anomalies": Value::Object(anomalies),
                "verified": true
            }))
        }
    }
}

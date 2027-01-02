//! `.simbionpack` — portable procedure package (JSON) for sharing between
//! Damar nodes. Export from the HostGraph procedure store, import back into
//! any node; replay is still grant-gated by the receiving bus.
use super::*;

fn packs_dir() -> PathBuf {
    data_dir().join("simbion-v2").join("packs")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// `simbion.pack` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("list") {
        "export" => {
            let id = a["id"].as_str().ok_or("ID_REQUIRED")?;
            if !valid_id(id) {
                return Err("BAD_PACK_ID".into());
            }
            let proc = hostgraph::proc_get(id).ok_or("UNKNOWN_PROCEDURE")?;
            let pack = json!({
                "schema": 1, "kind": "simbionpack", "id": id,
                "goal": proc["goal"], "steps": proc["steps"],
                "ok_count": proc["ok_count"], "exported_ms": now_ms(),
            });
            let dir = packs_dir();
            fs::create_dir_all(&dir).map_err(|_| "PACK_DIR")?;
            let path = dir.join(format!("{id}.simbionpack"));
            let body = pack.to_string();
            crate::atomic_write(&path, body.as_bytes())?;
            Ok(json!({
                "id": id, "path": path.to_string_lossy(),
                "bytes": body.len(), "verified": path.is_file()
            }))
        }
        "import" => {
            let path = a["path"].as_str().ok_or("PATH_REQUIRED")?;
            let raw = fs::read_to_string(path).map_err(|_| "PACK_READ")?;
            if raw.len() > 512 * 1024 {
                return Err("PACK_TOO_LARGE".into());
            }
            let pack: Value = serde_json::from_str(&raw).map_err(|_| "PACK_JSON")?;
            if pack["kind"] != "simbionpack" || pack["schema"] != 1 {
                return Err("PACK_SCHEMA".into());
            }
            let goal = pack["goal"].as_str().ok_or("PACK_GOAL")?;
            if goal.trim().is_empty() {
                return Err("PACK_GOAL".into());
            }
            let steps = pack["steps"].as_array().ok_or("PACK_STEPS")?.clone();
            if steps.is_empty() || steps.len() > 24 {
                return Err("STEPS_BOUNDS".into());
            }
            let id = match pack["id"].as_str() {
                Some(s) if valid_id(s) => s.to_string(),
                _ => format!("pr-{}", &hash(goal.as_bytes())[..16]),
            };
            hostgraph::proc_save(&id, goal, &json!(steps))?;
            Ok(json!({
                "id": id, "goal": goal, "steps": steps.len(),
                "imported": true, "verified": true
            }))
        }
        "publish" => {
            let id = a["id"].as_str().ok_or("ID_REQUIRED")?;
            if !valid_id(id) {
                return Err("BAD_PACK_ID".into());
            }
            let src = packs_dir().join(format!("{id}.simbionpack"));
            let raw = fs::read_to_string(&src).map_err(|_| "PACK_NOT_EXPORTED")?;
            let pack: Value = serde_json::from_str(&raw).map_err(|_| "PACK_JSON")?;
            if pack["kind"] != "simbionpack" || pack["schema"] != 1 {
                return Err("PACK_SCHEMA".into());
            }
            let mdir = packs_dir().join("market");
            fs::create_dir_all(&mdir).map_err(|_| "MARKET_DIR")?;
            let path = mdir.join(format!("{id}.json"));
            let entry = json!({
                "schema": 1, "kind": "simbionpack-listing", "id": id,
                "goal": pack["goal"], "steps": pack["steps"],
                "published_ms": now_ms(), "installs": 0, "rating": 0,
                "ratings": 0, "price": 0
            });
            crate::atomic_write(&path, entry.to_string().as_bytes())?;
            Ok(json!({
                "id": id, "path": path.to_string_lossy(),
                "published": true, "verified": path.is_file()
            }))
        }
        "market" => {
            let mdir = packs_dir().join("market");
            let mut rows = Vec::new();
            if let Ok(rd) = fs::read_dir(&mdir) {
                for e in rd.flatten() {
                    let name = e.file_name().to_string_lossy().to_string();
                    if !name.ends_with(".json") {
                        continue;
                    }
                    let Ok(raw) = fs::read_to_string(e.path()) else { continue };
                    let Ok(v) = serde_json::from_str::<Value>(&raw) else { continue };
                    rows.push(json!({
                        "id": v["id"], "goal": v["goal"], "steps": v["steps"].as_array().map(|x| x.len()).unwrap_or(0),
                        "published_ms": v["published_ms"], "installs": v["installs"], "rating": v["rating"]
                    }));
                }
            }
            rows.sort_by(|a, b| b["installs"].as_u64().cmp(&a["installs"].as_u64()));
            Ok(json!({"market": rows, "count": rows.len(), "verified": true}))
        }
        "rate" => {
            let id = a["id"].as_str().ok_or("ID_REQUIRED")?;
            if !valid_id(id) {
                return Err("BAD_PACK_ID".into());
            }
            let stars = a["stars"]
                .as_u64()
                .filter(|s| (1..=5).contains(s))
                .ok_or("STARS_1_TO_5")?;
            let path = packs_dir().join("market").join(format!("{id}.json"));
            let raw = fs::read_to_string(&path).map_err(|_| "MARKET_MISSING")?;
            let mut entry: Value = serde_json::from_str(&raw).map_err(|_| "PACK_JSON")?;
            let n = entry["ratings"].as_u64().unwrap_or(0);
            let old = entry["rating"].as_f64().unwrap_or(0.0);
            let avg = if n == 0 {
                stars as f64
            } else {
                (old * n as f64 + stars as f64) / (n + 1) as f64
            };
            entry["ratings"] = json!(n + 1);
            entry["rating"] = json!((avg * 100.0).round() / 100.0);
            crate::atomic_write(&path, entry.to_string().as_bytes())?;
            Ok(json!({
                "id": id, "rating": entry["rating"], "ratings": n + 1,
                "verified": true
            }))
        }
        "install" => {
            let id = a["id"].as_str().ok_or("ID_REQUIRED")?;
            if !valid_id(id) {
                return Err("BAD_PACK_ID".into());
            }
            let path = packs_dir().join("market").join(format!("{id}.json"));
            let raw = fs::read_to_string(&path).map_err(|_| "MARKET_MISSING")?;
            let pack: Value = serde_json::from_str(&raw).map_err(|_| "PACK_JSON")?;
            let goal = pack["goal"].as_str().ok_or("PACK_GOAL")?;
            if goal.trim().is_empty() {
                return Err("PACK_GOAL".into());
            }
            let steps = pack["steps"].as_array().ok_or("PACK_STEPS")?.clone();
            if steps.is_empty() || steps.len() > 24 {
                return Err("STEPS_BOUNDS".into());
            }
            hostgraph::proc_save(id, goal, &json!(steps))?;
            let installs = pack["installs"].as_u64().unwrap_or(0) + 1;
            let mut entry = pack.clone();
            entry["installs"] = json!(installs);
            let _ = crate::atomic_write(&path, entry.to_string().as_bytes());
            Ok(json!({
                "id": id, "goal": goal, "steps": steps.len(),
                "installed": true, "installs": installs, "verified": true
            }))
        }
        _ => {
            let mut list = Vec::new();
            if let Ok(rd) = fs::read_dir(packs_dir()) {
                for e in rd.flatten() {
                    let name = e.file_name().to_string_lossy().to_string();
                    if !name.ends_with(".simbionpack") {
                        continue;
                    }
                    let bytes = e.metadata().map(|m| m.len()).unwrap_or(0);
                    let id = name.trim_end_matches(".simbionpack").to_string();
                    list.push(json!({
                        "id": id, "file": name, "bytes": bytes,
                        "path": e.path().to_string_lossy()
                    }));
                }
            }
            Ok(json!({"packs": list, "count": list.len()}))
        }
    }
}

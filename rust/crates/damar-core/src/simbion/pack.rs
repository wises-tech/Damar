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

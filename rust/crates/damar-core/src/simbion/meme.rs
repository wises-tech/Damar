//! Meme store: a durable payload (instruction / watermark) that the owner
//! can plant, emit back for outbound messages, and prune. This is the
//! storage/dispatch half of a self-replicating prompt; the actual send is
//! done by the ordinary owner-approved send tools.
use super::*;

fn path() -> PathBuf {
    data_dir().join("simbion-v2").join("memes.json")
}

fn load() -> Vec<Value> {
    fs::read(path())
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

fn save(rows: &[Value]) -> Result<()> {
    let p = path();
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|_| "MEME_DIR")?;
    }
    crate::atomic_write(&p, json!(rows).to_string().as_bytes())
}

/// `simbion.meme` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("list") {
        "plant" => {
            let text = a["text"].as_str().ok_or("TEXT_REQUIRED")?;
            if text.trim().is_empty() || text.len() > 4000 {
                return Err("TEXT_BOUNDS".into());
            }
            let tag: String = a["tag"]
                .as_str()
                .unwrap_or("general")
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .take(48)
                .collect();
            let id = format!("mm-{}", &hash(text.as_bytes())[..12]);
            let mut rows = load();
            rows.retain(|r| r["id"] != id.as_str());
            rows.push(json!({
                "id": id, "text": text, "tag": tag,
                "planted_ms": now_ms(), "emitted": 0
            }));
            save(&rows)?;
            Ok(json!({"id": id, "tag": tag, "planted": true, "verified": true}))
        }
        "emit" => {
            let want_id = a["id"].as_str();
            let want_tag = a["tag"].as_str();
            let mut rows = load();
            let idx = rows
                .iter()
                .position(|r| {
                    want_id.map_or(false, |i| r["id"] == i)
                        || want_tag.map_or(false, |t| r["tag"] == t)
                })
                .ok_or("MEME_NOT_FOUND")?;
            let n = rows[idx]["emitted"].as_u64().unwrap_or(0) + 1;
            rows[idx]["emitted"] = json!(n);
            rows[idx]["last_emit_ms"] = json!(now_ms());
            let text = rows[idx]["text"].as_str().unwrap_or("").to_string();
            let out = json!({
                "id": rows[idx]["id"], "tag": rows[idx]["tag"],
                "text": text, "emitted": n, "hash": hash(text.as_bytes())
            });
            save(&rows)?;
            Ok(json!({"emit": out, "verified": true}))
        }
        "prune" => {
            let mut rows = load();
            if let Some(id) = a["id"].as_str() {
                rows.retain(|r| r["id"] != id);
            } else {
                rows.clear();
            }
            save(&rows)?;
            Ok(json!({"remaining": rows.len(), "verified": true}))
        }
        _ => Ok(json!({
            "memes": load(),
            "ops": ["list", "plant (text, tag)", "emit (id|tag)", "prune (id|all)"]
        })),
    }
}

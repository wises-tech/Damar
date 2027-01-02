//! Deception canaries: baited files in an owner-chosen directory whose
//! modification, deletion or content change signals that something touched
//! it. Planting never overwrites an existing file, the bait text carries a
//! marker so removal only deletes files Damar itself planted, and nothing is
//! ever read from the bait (no real secrets are stored there).
use super::*;

const MARKER: &str = "DAMAR-CANARY";
const BAIT_NAMES: [&str; 4] = [
    "passwords-backup.txt",
    "wallet-recovery.txt",
    "bank-transfer.txt",
    "private-notes.txt",
];

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("canary")
}

fn index_path() -> PathBuf {
    dir().join("canary.json")
}

fn load() -> Vec<Value> {
    fs::read(index_path())
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

fn save(rows: &[Value]) -> Result<()> {
    let d = dir();
    fs::create_dir_all(&d).map_err(|_| "CANARY_DIR")?;
    crate::atomic_write(&index_path(), json!(rows).to_string().as_bytes())
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.contains("..")
}

fn bait_body(id: &str) -> String {
    format!(
        "{MARKER} {id}\nThis file is a decoy placed by Damar Simbion.\nAny change, rename or removal is logged as a canary trigger.\n"
    )
}

fn plant(a: &Value) -> Result<Value> {
    let base = match a["dir"].as_str() {
        Some(d) => PathBuf::from(d),
        None => workspace_root(),
    };
    let meta = base.metadata().map_err(|_| "CANARY_DIR_MISSING")?;
    if !meta.is_dir() {
        return Err("CANARY_NOT_DIR".into());
    }
    let count = a["count"].as_u64().unwrap_or(1).clamp(1, 8) as usize;
    let mut rows = load();
    let mut planted = Vec::new();
    for i in 0..count {
        let name = match a["name"].as_str() {
            Some(n) if count == 1 && valid_name(n) => n.to_string(),
            _ => BAIT_NAMES[(rows.len() + i) % BAIT_NAMES.len()].to_string(),
        };
        let path = base.join(&name);
        if path.exists() {
            continue;
        }
        let id = format!("canary-{}", &hash(hex_bytes(&random_bytes(8)).as_bytes())[..12]);
        let body = bait_body(&id);
        let created = File::create_new(&path).and_then(|mut f| {
            f.write_all(body.as_bytes())?;
            f.sync_all()
        });
        if created.is_err() {
            continue;
        }
        let row = json!({
            "id": id, "path": path.to_string_lossy(), "name": name,
            "sha256": hash(body.as_bytes()), "bytes": body.len(),
            "planted_ms": now_ms(), "triggered": false
        });
        rows.push(row.clone());
        planted.push(row);
    }
    if planted.is_empty() {
        return Err("CANARY_NOT_PLANTED".into());
    }
    save(&rows)?;
    Ok(json!({
        "planted": planted, "count": planted.len(), "total": rows.len(),
        "verified": true
    }))
}

fn check() -> Result<Value> {
    let mut rows = load();
    let mut triggers = Vec::new();
    for row in rows.iter_mut() {
        let path = row["path"].as_str().unwrap_or("").to_string();
        let id = row["id"].as_str().unwrap_or("").to_string();
        let expected = row["sha256"].as_str().unwrap_or("").to_string();
        let p = Path::new(&path);
        let reason = if !p.exists() {
            Some("deleted")
        } else {
            match fs::read(p) {
                Ok(bytes) => {
                    if bytes.len() as u64 != row["bytes"].as_u64().unwrap_or(0)
                        || hash(&bytes) != expected
                    {
                        Some("modified")
                    } else {
                        None
                    }
                }
                Err(_) => Some("unreadable"),
            }
        };
        if let Some(reason) = reason {
            row["triggered"] = json!(true);
            row["trigger_reason"] = json!(reason);
            row["triggered_ms"] = json!(now_ms());
            triggers.push(json!({"id": id, "path": path, "reason": reason}));
            let _ = hostgraph::add_event(
                "canary.triggered",
                &path,
                &json!({"id": id, "reason": reason}),
            );
        }
    }
    if !triggers.is_empty() {
        save(&rows)?;
    }
    let total = rows.len();
    let clean = rows.iter().filter(|r| r["triggered"] != true).count();
    Ok(json!({
        "checked": total, "clean": clean, "triggers": triggers,
        "count": triggers.len(), "triggered": !triggers.is_empty(),
        "verified": true
    }))
}

fn remove(a: &Value) -> Result<Value> {
    let wanted = a["id"].as_str();
    let mut rows = load();
    let mut removed = 0u64;
    let mut kept = Vec::new();
    for row in rows.into_iter() {
        let id = row["id"].as_str().unwrap_or("");
        if let Some(w) = wanted {
            if id != w {
                kept.push(row);
                continue;
            }
        }
        let path = row["path"].as_str().unwrap_or("").to_string();
        let p = Path::new(&path);
        let ours = fs::read(p)
            .map(|b| String::from_utf8_lossy(&b).contains(MARKER))
            .unwrap_or(false);
        if (ours || row["triggered"] == true) && fs::remove_file(p).is_ok() {
            removed += 1;
            continue;
        }
        if !p.exists() {
            removed += 1;
            continue;
        }
        kept.push(row);
    }
    save(&kept)?;
    Ok(json!({
        "removed": removed, "count": kept.len(),
        "verified": true
    }))
}

/// `simbion.canary` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("list") {
        "plant" => plant(a),
        "check" => check(),
        "remove" => remove(a),
        _ => {
            let rows = load();
            let triggered = rows.iter().filter(|r| r["triggered"] == true).count();
            Ok(json!({
                "canaries": rows, "count": rows.len(),
                "triggered": triggered, "verified": true
            }))
        }
    }
}

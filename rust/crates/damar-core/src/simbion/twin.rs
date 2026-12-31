//! Digital twin: durable, compact snapshots of the host discovery state plus
//! a diff between two snapshots (apps, startup entries, network listeners,
//! processes, windows).
use super::*;

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("twin")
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

fn compact(snap: &Value) -> Value {
    json!({
        "at_ms": now_ms(),
        "windows": strings(snap, "windows", "title"),
        "processes": strings(snap, "processes", "exe"),
        "apps": strings(snap, "apps", "id"),
        "startup": strings(snap, "startup", "id"),
        "network": strings(snap, "network", "local"),
    })
}

fn diff_key(a: &Value, b: &Value, key: &str) -> Value {
    let av: Vec<String> = a[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(String::from))
        .collect();
    let bv: Vec<String> = b[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(String::from))
        .collect();
    let added: Vec<&String> = bv.iter().filter(|x| !av.contains(x)).collect();
    let removed: Vec<&String> = av.iter().filter(|x| !bv.contains(x)).collect();
    json!({"added": added, "removed": removed,
        "added_count": added.len(), "removed_count": removed.len()})
}

fn snapshot_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir())
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("snap-") && n.ends_with(".json"))
                })
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    files
}

fn prune(keep: usize) {
    let files = snapshot_files();
    if files.len() <= keep {
        return;
    }
    for f in &files[..files.len() - keep] {
        let _ = fs::remove_file(f);
    }
}

/// `simbion.twin` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "snapshot" => {
            let snap = host::snapshot();
            let compact = compact(&snap);
            let d = dir();
            fs::create_dir_all(&d).map_err(|_| "TWIN_DIR")?;
            let path = d.join(format!("snap-{}.json", now_ms()));
            let body = compact.to_string();
            crate::atomic_write(&path, body.as_bytes())?;
            prune(12);
            Ok(json!({
                "file": path.to_string_lossy(), "bytes": body.len(),
                "counts": {
                    "windows": compact["windows"].as_array().map(|x| x.len()).unwrap_or(0),
                    "processes": compact["processes"].as_array().map(|x| x.len()).unwrap_or(0),
                    "apps": compact["apps"].as_array().map(|x| x.len()).unwrap_or(0),
                    "startup": compact["startup"].as_array().map(|x| x.len()).unwrap_or(0),
                    "network": compact["network"].as_array().map(|x| x.len()).unwrap_or(0),
                },
                "verified": path.is_file()
            }))
        }
        "diff" => {
            let files = snapshot_files();
            if files.len() < 1 {
                return Err("NO_SNAPSHOTS".into());
            }
            let load = |p: &PathBuf| -> Result<Value> {
                let raw = fs::read_to_string(p).map_err(|_| "TWIN_READ")?;
                serde_json::from_str(&raw).map_err(|_| "TWIN_JSON".into())
            };
            let (older, newer) = match (a["a"].as_str(), a["b"].as_str()) {
                (Some(pa), Some(pb)) => (PathBuf::from(pa), PathBuf::from(pb)),
                _ => {
                    if files.len() < 2 {
                        return Err("NEED_TWO_SNAPSHOTS".into());
                    }
                    (
                        files[files.len() - 2].clone(),
                        files[files.len() - 1].clone(),
                    )
                }
            };
            let (va, vb) = (load(&older)?, load(&newer)?);
            let mut out = serde_json::Map::new();
            let mut changed = 0u64;
            for key in ["apps", "startup", "network", "processes", "windows"] {
                let d = diff_key(&va, &vb, key);
                changed += d["added_count"].as_u64().unwrap_or(0)
                    + d["removed_count"].as_u64().unwrap_or(0);
                out.insert(key.to_string(), d);
            }
            Ok(json!({
                "a": older.to_string_lossy(), "b": newer.to_string_lossy(),
                "changed": changed, "diff": Value::Object(out), "verified": true
            }))
        }
        _ => {
            let rows: Vec<Value> = snapshot_files()
                .iter()
                .filter_map(|p| {
                    let size = fs::metadata(p).ok().map(|m| m.len()).unwrap_or(0);
                    Some(json!({"path": p.to_string_lossy(), "bytes": size}))
                })
                .collect();
            Ok(json!({"snapshots": rows, "count": rows.len()}))
        }
    }
}

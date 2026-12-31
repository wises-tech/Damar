//! File undo: every `write` through the host bus keeps the previous content
//! so the owner can roll a file back to its last version.
use super::*;

pub(crate) fn versions_dir(path: &str) -> PathBuf {
    data_dir()
        .join("simbion-v2")
        .join("versions")
        .join(&hash(path.as_bytes())[..24])
}

/// Called by the bus right before overwriting an existing file.
pub(crate) fn keep_previous(path: &str) {
    let Ok(old) = fs::read(path) else {
        return;
    };
    let d = versions_dir(path);
    if fs::create_dir_all(&d).is_err() {
        return;
    }
    let file = d.join(format!("{}.bak", now_ms()));
    let _ = crate::atomic_write(&file, &old);
    prune(&d, 10);
}

fn version_files(d: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(d)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("bak"))
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

fn prune(d: &Path, keep: usize) {
    let files = version_files(d);
    if files.len() <= keep {
        return;
    }
    for f in &files[..files.len() - keep] {
        let _ = fs::remove_file(f);
    }
}

/// `simbion.undo` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    let path = a["path"].as_str().ok_or("PATH_REQUIRED")?;
    let d = versions_dir(path);
    match a["op"].as_str().unwrap_or("list") {
        "list" => {
            let rows: Vec<Value> = version_files(&d)
                .iter()
                .map(|p| {
                    let bytes = fs::metadata(p).ok().map(|m| m.len()).unwrap_or(0);
                    json!({"version": p.file_name().and_then(|n| n.to_str()).unwrap_or(""), "bytes": bytes})
                })
                .collect();
            Ok(json!({"path": path, "versions": rows, "count": rows.len()}))
        }
        "restore" => {
            let files = version_files(&d);
            if files.is_empty() {
                return Err("NO_VERSIONS".into());
            }
            let want = a["version"].as_str();
            let target = match want {
                Some(v) if v != "latest" => files
                    .iter()
                    .find(|p| p.file_name().and_then(|n| n.to_str()) == Some(v))
                    .cloned()
                    .ok_or("VERSION_NOT_FOUND")?,
                _ => files.last().cloned().ok_or("NO_VERSIONS")?,
            };
            let bytes = fs::read(&target).map_err(|_| "VERSION_READ")?;
            fs::write(path, &bytes).map_err(|_| "UNDO_WRITE")?;
            let back = fs::read(path).map_err(|_| "UNDO_READBACK")?;
            let restored = hash(&bytes);
            Ok(json!({
                "path": path,
                "version": target.file_name().and_then(|n| n.to_str()).unwrap_or(""),
                "sha256": restored,
                "verified": hash(&back) == restored,
                "restored_ms": now_ms()
            }))
        }
        _ => Err("UNKNOWN_UNDO_OP".into()),
    }
}

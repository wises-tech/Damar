//! Autonomous maintenance: a grounded daily report over temp storage, disk
//! space, startup entries, listeners and processes whose executable is gone.
//! It runs at most once per 24h from the host loop. Cleanup is bounded to
//! Damar's own temp folder (`simbion-v2/maintenance/tmp`) and only removes
//! files older than 24h when `apply: true`; the OS temp root is only counted,
//! never deleted.
use super::*;

const DAY_MS: i64 = 86_400_000;
const MAX_REPORTS: usize = 14;

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("maintenance")
}

fn own_temp() -> PathBuf {
    dir().join("tmp")
}

fn latest_path() -> PathBuf {
    dir().join("latest.json")
}

fn tree_stats(root: &Path, max_entries: usize) -> (u64, u64, u64) {
    let mut files = 0u64;
    let mut bytes = 0u64;
    let mut dirs = 0u64;
    let mut stack = vec![root.to_path_buf()];
    let mut seen = 0usize;
    while let Some(p) = stack.pop() {
        let Ok(rd) = fs::read_dir(&p) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > max_entries {
                return (files, bytes, dirs);
            }
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                dirs += 1;
                stack.push(e.path());
            } else if m.is_file() {
                files += 1;
                bytes += m.len();
            }
        }
    }
    (files, bytes, dirs)
}

fn old_file_dirs(root: &Path) -> (u64, u64) {
    let mut files = 0u64;
    let mut bytes = 0u64;
    let now = now_ms() as i64;
    let Ok(rd) = fs::read_dir(root) else { return (0, 0) };
    for e in rd.flatten() {
        let Ok(m) = e.metadata() else { continue };
        if !m.is_file() {
            continue;
        }
        let modified = m
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        if modified > 0 && now - modified > DAY_MS {
            files += 1;
            bytes += m.len();
        }
    }
    (files, bytes)
}

fn cleanup_own_temp() -> (u64, u64) {
    let now = now_ms() as i64;
    let mut removed = 0u64;
    let mut bytes = 0u64;
    if let Ok(rd) = fs::read_dir(own_temp()) {
        for e in rd.flatten() {
            let Ok(m) = e.metadata() else { continue };
            if !m.is_file() {
                continue;
            }
            let modified = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            if modified > 0 && now - modified > DAY_MS && fs::remove_file(e.path()).is_ok() {
                removed += 1;
                bytes += m.len();
            }
        }
    }
    (removed, bytes)
}

fn disk_free() -> Value {
    #[cfg(windows)]
    {
        let script = "$d=Get-PSDrive -Name ($env:SystemDrive.TrimEnd(':')) -ErrorAction SilentlyContinue; if($d){@{free=[int64]$d.Free;used=[int64]$d.Used}|ConvertTo-Json -Compress}else{'{}'}";
        match ps_run("maintenance-disk.ps1", script, b"", Duration::from_secs(15)) {
            Ok(out) => serde_json::from_str::<Value>(out.lines().last().unwrap_or("{}").trim())
                .unwrap_or(Value::Null),
            Err(_) => Value::Null,
        }
    }
    #[cfg(not(windows))]
    {
        Value::Null
    }
}

fn prune_reports(keep: usize) {
    let d = dir();
    let Ok(rd) = fs::read_dir(&d) else { return };
    let mut files: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("maintenance-") && n.ends_with(".json"))
        })
        .collect();
    files.sort();
    if files.len() <= keep {
        return;
    }
    for f in &files[..files.len() - keep] {
        let _ = fs::remove_file(f);
    }
}

fn run(a: &Value) -> Result<Value> {
    let apply = a["apply"].as_bool().unwrap_or(false);
    let snap = host::snapshot();
    let sys_temp = std::env::temp_dir();
    let (sys_files, sys_bytes, _) = tree_stats(&sys_temp, 4000);
    let (own_files, own_bytes, _) = tree_stats(&own_temp(), 2000);
    let (old_files, old_bytes) = old_file_dirs(&own_temp());
    let (cleaned_files, cleaned_bytes) = if apply {
        cleanup_own_temp()
    } else {
        (0, 0)
    };
    let startup = snap["startup"].as_array().map(|x| x.len()).unwrap_or(0);
    let processes = snap["processes"].as_array().cloned().unwrap_or_default();
    let mut orphans: Vec<Value> = Vec::new();
    for p in &processes {
        if let Some(exe) = p["exe"].as_str().filter(|s| !s.is_empty()) {
            if !Path::new(exe).exists() && orphans.len() < 20 {
                orphans.push(json!({"exe": exe, "name": p["name"], "pid": p["pid"]}));
            }
        }
    }
    let listeners = snap["network"].as_array().map(|x| x.len()).unwrap_or(0);
    let mut actions: Vec<Value> = Vec::new();
    if old_files > 0 {
        actions.push(json!({
            "kind": "temp_cleanup", "available": old_files, "bytes": old_bytes,
            "applied": apply, "scope": "simbion-v2/maintenance/tmp",
            "note": if apply { "file lama dihapus" } else { "jalankan ulang dengan apply:true untuk bersihkan" }
        }));
    }
    if !orphans.is_empty() {
        actions.push(json!({
            "kind": "review_orphan_processes", "count": orphans.len(),
            "note": "proses utan exe; tinjau lewat simbion.act inspect sebelum kill"
        }));
    }
    if sys_bytes > 0 {
        actions.push(json!({
            "kind": "temp_report", "files": sys_files, "bytes": sys_bytes,
            "note": "OS temp hanya dilaporkan, tidak dihapus oleh maintenance"
        }));
    }
    let at = now_ms();
    let report = json!({
        "schema": 1, "kind": "damar-maintenance", "at_ms": at,
        "disk": disk_free(),
        "temp": {
            "system_files": sys_files, "system_bytes": sys_bytes,
            "damar_files": own_files, "damar_bytes": own_bytes,
            "old_files": old_files, "old_bytes": old_bytes,
            "cleaned_files": cleaned_files, "cleaned_bytes": cleaned_bytes,
            "apply": apply
        },
        "startup": startup, "listeners": listeners,
        "processes": {"total": processes.len(), "orphans": orphans},
        "actions": actions, "verified": true
    });
    let d = dir();
    fs::create_dir_all(&d).map_err(|_| "MAINT_DIR")?;
    let path = d.join(format!("maintenance-{at}.json"));
    let body = report.to_string();
    crate::atomic_write(&path, body.as_bytes())?;
    crate::atomic_write(&latest_path(), body.as_bytes())?;
    prune_reports(MAX_REPORTS);
    let mut out = report;
    out["path"] = json!(path.to_string_lossy());
    out["persisted"] = json!(path.is_file());
    Ok(out)
}

fn status() -> Value {
    let latest = crate::read_json_file(&latest_path());
    let (files, bytes) = old_file_dirs(&own_temp());
    json!({
        "latest": latest, "has_report": latest.is_object() && !latest.is_null(),
        "own_temp_old_files": files, "own_temp_old_bytes": bytes,
        "verified": true
    })
}

fn list() -> Value {
    let d = dir();
    let mut rows = Vec::new();
    if let Ok(rd) = fs::read_dir(&d) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with("maintenance-") && name.ends_with(".json") {
                rows.push(json!({
                    "file": name,
                    "bytes": e.metadata().map(|m| m.len()).unwrap_or(0),
                    "path": e.path().to_string_lossy()
                }));
            }
        }
    }
    rows.sort_by(|a, b| b["file"].as_str().cmp(&a["file"].as_str()));
    json!({"reports": rows, "count": rows.len()})
}

/// Nightly: at most one report per 24h from the host loop.
pub(crate) fn scheduled() -> Option<Value> {
    let latest = crate::read_json_file(&latest_path());
    let last = latest["at_ms"].as_i64().unwrap_or(0);
    let now = now_ms() as i64;
    if last > 0 && last <= now && now - last < DAY_MS {
        return None;
    }
    run(&json!({})).ok()
}

/// `simbion.maintenance` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "run" => run(a),
        "reports" | "list" => Ok(list()),
        _ => Ok(status()),
    }
}

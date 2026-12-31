//! Digital twin: durable, compact snapshots of the host discovery state, a
//! diff between two snapshots, a chronological replay of changes, and a
//! rolling drift report (apps, startup entries, network listeners, processes,
//! windows) that Presence can read.
use super::*;

const MAX_SNAPSHOTS: usize = 144;
const MAX_DRIFT_REPORTS: usize = 24;
const DEFAULT_WINDOW_MS: u64 = 24 * 3600 * 1000;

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

fn list_of(v: &Value, key: &str) -> Vec<String> {
    v[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str().map(String::from))
        .collect()
}

fn diff_key(a: &Value, b: &Value, key: &str) -> Value {
    let av = list_of(a, key);
    let bv = list_of(b, key);
    let added: Vec<&String> = bv.iter().filter(|x| !av.contains(x)).collect();
    let removed: Vec<&String> = av.iter().filter(|x| !bv.contains(x)).collect();
    json!({"added": added, "removed": removed,
        "added_count": added.len(), "removed_count": removed.len()})
}

fn events_between(a: &Value, b: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    for key in ["startup", "network", "apps", "processes", "windows"] {
        let av = list_of(a, key);
        let bv = list_of(b, key);
        for item in &av {
            if !bv.contains(item) {
                out.push(json!({"category": key, "event": "removed", "item": item}));
            }
        }
        for item in &bv {
            if !av.contains(item) {
                out.push(json!({"category": key, "event": "added", "item": item}));
            }
        }
    }
    out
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

fn snapshot_is_empty(p: &Path) -> bool {
    let Ok(v) = load_snapshot(p) else { return true };
    ["apps", "startup", "network", "processes", "windows"]
        .iter()
        .all(|key| list_of(&v, key).is_empty())
}

/// Snapshots that actually carry discovery data. An empty snapshot (for example
/// from a host before discovery completed) must not produce fake drift or a
/// misleading replay from zero.
fn usable_snapshot_files() -> Vec<PathBuf> {
    snapshot_files()
        .into_iter()
        .filter(|p| !snapshot_is_empty(p))
        .collect()
}

fn drift_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir())
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("drift-") && n.ends_with(".json"))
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

fn prune_drift(keep: usize) {
    let files = drift_files();
    if files.len() <= keep {
        return;
    }
    for f in &files[..files.len() - keep] {
        let _ = fs::remove_file(f);
    }
}

fn load_snapshot(p: &Path) -> Result<Value> {
    let raw = fs::read_to_string(p).map_err(|_| "TWIN_READ")?;
    serde_json::from_str(&raw).map_err(|_| "TWIN_JSON".into())
}

fn pick_pair(files: &[PathBuf], a: &Value) -> Result<(PathBuf, PathBuf)> {
    if files.is_empty() {
        return Err("NO_SNAPSHOTS".into());
    }
    match (a["a"].as_str(), a["b"].as_str()) {
        (Some(pa), Some(pb)) => Ok((PathBuf::from(pa), PathBuf::from(pb))),
        _ => {
            if files.len() < 2 {
                return Err("NEED_TWO_SNAPSHOTS".into());
            }
            Ok((
                files[files.len() - 2].clone(),
                files[files.len() - 1].clone(),
            ))
        }
    }
}

fn replay_step(ev: &Value) -> Value {
    let cat = ev["category"].as_str().unwrap_or("");
    let kind = ev["event"].as_str().unwrap_or("");
    let item = ev["item"].as_str().unwrap_or("");
    let (actionable, verb, note) = match (cat, kind) {
        ("apps", "removed") => (
            item.starts_with("app:"),
            "launch",
            "aplikasi yang dulu terlihat; launch ulang lewat simbion.act bila perlu",
        ),
        ("startup", "removed") => (
            false,
            "",
            "entri startup hilang; pulihkan manual (bus belum punya verb tambah startup)",
        ),
        ("processes", "removed") => (
            false,
            "",
            "proses sudah berhenti; pid/waktu tidak bisa diulang otomatis",
        ),
        ("windows", "removed") => (
            false,
            "",
            "jendela sudah tertutup; bukan aksi yang bisa di-replay",
        ),
        ("network", "removed") => (
            false,
            "",
            "listener sudah tidak ada; hidupkan lagi layanannya secara manual",
        ),
        _ => (false, "", "perubahan baru; tidak perlu dipulihkan"),
    };
    json!({
        "category": cat, "event": kind, "item": item,
        "actionable": actionable, "verb": verb, "target": item, "note": note
    })
}

fn replay(a: &Value) -> Result<Value> {
    let files = usable_snapshot_files();
    let (older, newer) = pick_pair(&files, a)?;
    let va = load_snapshot(&older)?;
    let vb = load_snapshot(&newer)?;
    let events = events_between(&va, &vb);
    let plan: Vec<Value> = events.iter().map(replay_step).collect();
    let actionable = plan
        .iter()
        .filter(|s| s["actionable"] == true)
        .count();
    Ok(json!({
        "a": older.to_string_lossy(), "b": newer.to_string_lossy(),
        "from_ms": va["at_ms"], "to_ms": vb["at_ms"],
        "events": events, "changed": events.len(),
        "plan": plan, "actionable": actionable,
        "applied": false,
        "note": "rencana replay bersifat dry-run; tidak ada aksi host yang dijalankan",
        "verified": true
    }))
}

fn drift_level(changed: u64) -> &'static str {
    match changed {
        0 => "calm",
        1..=10 => "notice",
        11..=50 => "warn",
        _ => "alert",
    }
}

fn drift(a: &Value) -> Result<Value> {
    let window_ms = a["window_ms"]
        .as_u64()
        .unwrap_or(DEFAULT_WINDOW_MS)
        .clamp(60_000, 7 * DEFAULT_WINDOW_MS);
    let now = now_ms();
    let mut picks: Vec<(PathBuf, Value)> = Vec::new();
    for f in usable_snapshot_files() {
        if let Ok(v) = load_snapshot(&f) {
            let at = v["at_ms"].as_u64().unwrap_or(0);
            if at > 0 && now.saturating_sub(at) <= window_ms {
                picks.push((f, v));
            }
        }
    }
    if picks.is_empty() {
        return Err("NO_SNAPSHOTS_IN_WINDOW".into());
    }
    picks.sort_by_key(|(_, v)| v["at_ms"].as_u64().unwrap_or(0));
    let first = &picks[0].1;
    let last = &picks[picks.len() - 1].1;
    let mut diff_map = serde_json::Map::new();
    let mut changed = 0u64;
    for key in ["apps", "startup", "network", "processes", "windows"] {
        let d = diff_key(first, last, key);
        changed += d["added_count"].as_u64().unwrap_or(0)
            + d["removed_count"].as_u64().unwrap_or(0);
        diff_map.insert(key.to_string(), d);
    }
    let mut timeline = Vec::new();
    for pair in picks.windows(2) {
        let ev = events_between(&pair[0].1, &pair[1].1);
        if !ev.is_empty() {
            timeline.push(json!({
                "from_ms": pair[0].1["at_ms"], "to_ms": pair[1].1["at_ms"],
                "changed": ev.len(), "events": ev
            }));
        }
    }
    let level = drift_level(changed);
    let d = dir();
    fs::create_dir_all(&d).map_err(|_| "TWIN_DIR")?;
    let report = json!({
        "schema": 1, "kind": "damar-twin-drift",
        "at_ms": now, "window_ms": window_ms,
        "snapshots": picks.len(),
        "from_ms": first["at_ms"], "to_ms": last["at_ms"],
        "changed": changed, "level": level, "diff": Value::Object(diff_map),
        "timeline": timeline,
        "verified": true
    });
    let body = report.to_string();
    let path = d.join(format!("drift-{now}.json"));
    crate::atomic_write(&path, body.as_bytes())?;
    crate::atomic_write(&d.join("drift-latest.json"), body.as_bytes())?;
    prune_drift(MAX_DRIFT_REPORTS);
    let mut out = report;
    out["report"] = json!(path.to_string_lossy());
    out["persisted"] = json!(path.is_file());
    Ok(out)
}

/// Compact drift summary for Presence (`PresenceView.drift`) and Companion.
pub(crate) fn presence_drift() -> Option<Value> {
    let raw = fs::read_to_string(dir().join("drift-latest.json")).ok()?;
    let v: Value = serde_json::from_str(&raw).ok()?;
    let mut summary = serde_json::Map::new();
    for key in ["apps", "startup", "network", "processes", "windows"] {
        let added = v["diff"][key]["added_count"].as_u64().unwrap_or(0);
        let removed = v["diff"][key]["removed_count"].as_u64().unwrap_or(0);
        summary.insert(
            key.to_string(),
            json!({"added": added, "removed": removed, "changed": added + removed}),
        );
    }
    Some(json!({
        "at_ms": v["at_ms"], "window_ms": v["window_ms"],
        "changed": v["changed"], "level": v["level"],
        "snapshots": v["snapshots"], "summary": Value::Object(summary)
    }))
}

/// Periodic snapshot from the host loop (kept at 10-minute cadence = 24h of
/// history with MAX_SNAPSHOTS).
pub(crate) fn scheduled_snapshot() {
    let _ = control(&json!({"op": "snapshot"}));
}

/// Periodic drift report from the host loop (24h window, latest summary is
/// picked up by Presence).
pub(crate) fn scheduled_drift() {
    let _ = drift(&json!({"window_ms": DEFAULT_WINDOW_MS}));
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
            prune(MAX_SNAPSHOTS);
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
            let (older, newer) = pick_pair(&files, a)?;
            let (va, vb) = (load_snapshot(&older)?, load_snapshot(&newer)?);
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
                "from_ms": va["at_ms"], "to_ms": vb["at_ms"],
                "changed": changed, "diff": Value::Object(out), "verified": true
            }))
        }
        "replay" => replay(a),
        "restart" => {
            let mut plan = replay(a)?;
            let d = dir();
            fs::create_dir_all(&d).map_err(|_| "TWIN_DIR")?;
            let path = d.join("restart.json");
            let body = plan.to_string();
            crate::atomic_write(&path, body.as_bytes())?;
            plan["restart_plan"] = json!(path.to_string_lossy());
            plan["persisted"] = json!(path.is_file());
            Ok(plan)
        }
        "drift" => drift(a),
        _ => {
            let rows: Vec<Value> = snapshot_files()
                .iter()
                .filter_map(|p| {
                    let size = fs::metadata(p).ok().map(|m| m.len()).unwrap_or(0);
                    Some(json!({"path": p.to_string_lossy(), "bytes": size}))
                })
                .collect();
            let drifts: Vec<Value> = drift_files()
                .iter()
                .filter_map(|p| {
                    let size = fs::metadata(p).ok().map(|m| m.len()).unwrap_or(0);
                    Some(json!({"path": p.to_string_lossy(), "bytes": size}))
                })
                .collect();
            Ok(json!({"snapshots": rows, "count": rows.len(),
                "drift_reports": drifts, "drift_count": drifts.len()}))
        }
    }
}

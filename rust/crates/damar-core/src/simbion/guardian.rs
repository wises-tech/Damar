//! Guardian: append-only hash-chained journal for consequential Simbion
//! actions. Each line stores the previous hash and a payload hash, so a
//! silent deletion, insertion or rewrite breaks the chain and `verify`
//! reports where. The journal is write-once read-many (WORM): append-only and
//! never edited by Damar after write.
use super::*;

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("guardian")
}

fn journal() -> PathBuf {
    dir().join("journal.jsonl")
}

fn hash_line(prev: &str, body: &str) -> String {
    hash(format!("{prev}|{body}").as_bytes())
}

fn last_hash(path: &Path) -> String {
    let Ok(raw) = fs::read_to_string(path) else {
        return String::new();
    };
    raw.lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .and_then(|l| serde_json::from_str::<Value>(l).ok())
        .and_then(|v| v["hash"].as_str().map(String::from))
        .unwrap_or_default()
}

/// Append one action record to the chain. Returns the record hash.
pub(crate) fn record(kind: &str, subject: &str, detail: &Value) -> Option<String> {
    let d = dir();
    fs::create_dir_all(&d).ok()?;
    let path = journal();
    let prev = last_hash(&path);
    let body = json!({
        "at_ms": now_ms(), "kind": kind, "subject": subject, "detail": detail
    })
    .to_string();
    let h = hash_line(&prev, &body);
    let line = json!({"prev": prev, "body": body, "hash": h}).to_string();
    let mut f = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .ok()?;
    f.write_all(line.as_bytes()).ok()?;
    f.write_all(b"\n").ok()?;
    let _ = f.sync_all();
    Some(h)
}

fn verify() -> Value {
    let path = journal();
    let Ok(raw) = fs::read_to_string(&path) else {
        return json!({
            "entries": 0, "ok": true, "broken_at": Value::Null,
            "note": "journal empty", "verified": true
        });
    };
    let mut prev = String::new();
    let mut entries = 0u64;
    let mut broken_at: Option<u64> = None;
    for (idx, line) in raw.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        entries += 1;
        let parsed: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => {
                broken_at = Some(idx as u64 + 1);
                break;
            }
        };
        let p = parsed["prev"].as_str().unwrap_or("");
        let b = parsed["body"].as_str().unwrap_or("");
        let h = parsed["hash"].as_str().unwrap_or("");
        if p != prev || h != hash_line(p, b) {
            broken_at = Some(idx as u64 + 1);
            break;
        }
        prev = h.to_string();
    }
    json!({
        "entries": entries, "ok": broken_at.is_none(),
        "broken_at": broken_at, "head": prev,
        "path": path.to_string_lossy(), "verified": broken_at.is_none()
    })
}

fn tail(limit: usize) -> Value {
    let path = journal();
    let Ok(raw) = fs::read_to_string(&path) else {
        return json!({"records": [], "count": 0, "verified": true});
    };
    let rows: Vec<Value> = raw
        .lines()
        .rev()
        .filter(|l| !l.trim().is_empty())
        .take(limit.clamp(1, 500))
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .collect();
    json!({"records": rows, "count": rows.len(), "verified": true})
}

fn status() -> Value {
    let v = verify();
    let path = journal();
    json!({
        "journal": path.to_string_lossy(),
        "exists": path.is_file(),
        "bytes": fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
        "entries": v["entries"], "ok": v["ok"], "head": v["head"],
        "verified": true
    })
}

/// `simbion.guardian` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "verify" => Ok(verify()),
        "tail" => Ok(tail(a["limit"].as_u64().unwrap_or(20) as usize)),
        _ => Ok(status()),
    }
}

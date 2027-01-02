//! Experience replay / eval sets: export recorded procedures into a portable
//! eval-set file and score them dry-run (each step validated against the
//! capability registry, never executed) so every build can compare.
use super::*;

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("eval")
}

fn latest_path() -> PathBuf {
    dir().join("latest.json")
}

fn export() -> Result<Value> {
    let procs = hostgraph::proc_list(200);
    let cases: Vec<Value> = procs
        .iter()
        .map(|p| {
            json!({
                "id": p["id"], "goal": p["goal"], "steps": p["steps"],
                "ok_count": p["ok_count"]
            })
        })
        .collect();
    if cases.is_empty() {
        return Err("NO_PROCEDURES".into());
    }
    let d = dir();
    fs::create_dir_all(&d).map_err(|_| "EVAL_DIR")?;
    let at = now_ms();
    let body = json!({
        "schema": 1, "kind": "damar-eval", "at_ms": at, "cases": cases
    });
    let path = d.join(format!("set-{at}.json"));
    crate::atomic_write(&path, body.to_string().as_bytes())?;
    crate::atomic_write(&latest_path(), body.to_string().as_bytes())?;
    Ok(json!({
        "path": path.to_string_lossy(), "cases": cases.len(),
        "verified": path.is_file()
    }))
}

fn run(a: &Value) -> Result<Value> {
    let raw = match a["path"].as_str() {
        Some(p) => fs::read_to_string(p).map_err(|_| "EVAL_READ")?,
        None => fs::read_to_string(latest_path()).map_err(|_| "EVAL_EMPTY")?,
    };
    let set: Value = serde_json::from_str(&raw).map_err(|_| "EVAL_JSON")?;
    let cases = set["cases"].as_array().ok_or("EVAL_CASES")?;
    let mut passed = 0u64;
    let mut failed: Vec<Value> = Vec::new();
    for case in cases {
        let steps = case["steps"].as_array().cloned().unwrap_or_default();
        let mut ok = !steps.is_empty() && steps.len() <= 24;
        let mut bad = Value::Null;
        if ok {
            for s in &steps {
                let target = s["target"].as_str().unwrap_or("");
                let verb = s["verb"].as_str().unwrap_or("");
                if let Err(e) = affordance::resolve(target, verb) {
                    ok = false;
                    bad = json!({"target": target, "verb": verb, "error": e});
                    break;
                }
            }
        }
        if ok {
            passed += 1;
        } else {
            failed.push(json!({"id": case["id"], "bad": bad}));
        }
    }
    let total = cases.len() as u64;
    let score = if total == 0 {
        0.0
    } else {
        (passed as f64 / total as f64 * 1000.0).round() / 1000.0
    };
    let result = json!({
        "at_ms": now_ms(), "kind": "damar-eval-result", "set": set["at_ms"],
        "total": total, "passed": passed, "failed": failed,
        "score": score, "executed": false, "verified": true
    });
    let d = dir();
    let _ = fs::create_dir_all(&d);
    let path = d.join(format!("result-{}.json", now_ms()));
    let _ = crate::atomic_write(&path, result.to_string().as_bytes());
    let mut out = result;
    out["path"] = json!(path.to_string_lossy());
    Ok(out)
}

fn list() -> Value {
    let d = dir();
    let mut rows = Vec::new();
    if let Ok(rd) = fs::read_dir(&d) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with("set-") && name.ends_with(".json") {
                rows.push(json!({
                    "file": name,
                    "bytes": e.metadata().map(|m| m.len()).unwrap_or(0),
                    "path": e.path().to_string_lossy()
                }));
            }
        }
    }
    rows.sort_by(|a, b| b["file"].as_str().cmp(&a["file"].as_str()));
    json!({
        "sets": rows, "count": rows.len(),
        "has_latest": latest_path().is_file(), "verified": true
    })
}

/// `simbion.eval` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("list") {
        "export" => export(),
        "run" => run(a),
        _ => Ok(list()),
    }
}

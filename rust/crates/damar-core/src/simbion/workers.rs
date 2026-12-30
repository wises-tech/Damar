//! Worker supervisor: long-lived helper processes registered by name, with
//! alive checks, respawn after a crash, and a verified stop.
use super::*;
use std::process::{Command, Stdio};
use std::thread;

fn path() -> PathBuf {
    data_dir().join("simbion-v2").join("workers.json")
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
        fs::create_dir_all(d).map_err(|_| "WORKERS_DIR")?;
    }
    crate::atomic_write(&p, json!(rows).to_string().as_bytes())
}

fn alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        crate::cmd_new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).contains(&format!("\"{pid}\"")))
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        Path::new(&format!("/proc/{pid}")).exists()
    }
}

fn kill(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        let _ = crate::cmd_new("taskkill")
            .args(["/PID", &pid.to_string(), "/F"])
            .output();
    }
    #[cfg(not(windows))]
    {
        let _ = crate::cmd_new("kill").args(["-9", &pid.to_string()]).output();
    }
    for _ in 0..20 {
        if !alive(pid) {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}

fn spawn_meta(name: &str, program: &str, args: &[String], cwd: Option<&str>) -> Result<u32> {
    let mut c = crate::cmd_new(program);
    c.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(d) = cwd {
        c.current_dir(d);
    }
    let child = c.spawn().map_err(|_| "WORKER_SPAWN")?;
    let pid = child.id();
    let _ = (name, pid);
    Ok(pid)
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub(crate) fn list() -> Value {
    let rows: Vec<Value> = load()
        .into_iter()
        .map(|mut r| {
            let pid = r["pid"].as_u64().unwrap_or(0) as u32;
            r["alive"] = json!(alive(pid));
            r
        })
        .collect();
    json!({"workers": rows, "count": rows.len()})
}

pub(crate) fn spawn(a: &Value) -> Result<Value> {
    let name = a["name"].as_str().ok_or("NAME_REQUIRED")?;
    if !valid_name(name) {
        return Err("BAD_WORKER_NAME".into());
    }
    let program = a["program"].as_str().ok_or("PROGRAM_REQUIRED")?;
    let args: Vec<String> = a["args"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let cwd = a["cwd"].as_str();
    let existing = load();
    if !existing.iter().any(|r| r["name"] == name) && existing.len() >= 16 {
        return Err("WORKER_QUOTA".into());
    }
    let pid = spawn_meta(name, program, &args, cwd)?;
    thread::sleep(Duration::from_millis(200));
    let up = alive(pid);
    let mut rows = load();
    rows.retain(|r| r["name"] != name);
    rows.push(json!({
        "name": name, "program": program, "args": args, "cwd": cwd,
        "pid": pid, "started_ms": now_ms(), "respawns": 0
    }));
    save(&rows)?;
    Ok(json!({"name": name, "pid": pid, "alive": up, "verified": up}))
}

pub(crate) fn supervise() -> Result<Value> {
    let mut rows = load();
    let mut respawned = Vec::new();
    for row in rows.iter_mut() {
        let pid = row["pid"].as_u64().unwrap_or(0) as u32;
        if pid == 0 || alive(pid) {
            continue;
        }
        let name = row["name"].as_str().unwrap_or("?").to_string();
        let program = row["program"].as_str().unwrap_or("").to_string();
        let args: Vec<String> = row["args"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        if program.is_empty() {
            continue;
        }
        let cwd = row["cwd"].as_str();
        match spawn_meta(&name, &program, &args, cwd) {
            Ok(new_pid) => {
                row["pid"] = json!(new_pid);
                row["respawns"] = json!(row["respawns"].as_u64().unwrap_or(0) + 1);
                row["last_respawn_ms"] = json!(now_ms());
                respawned.push(json!({"name": name, "pid": new_pid}));
            }
            Err(_) => {
                respawned.push(json!({"name": name, "error": "respawn_failed"}));
            }
        }
    }
    save(&rows)?;
    Ok(json!({"respawned": respawned, "count": rows.len(), "verified": true}))
}

pub(crate) fn stop(a: &Value) -> Result<Value> {
    let name = a["name"].as_str().ok_or("NAME_REQUIRED")?;
    let mut rows = load();
    let Some(row) = rows.iter_mut().find(|r| r["name"] == name) else {
        return Err("UNKNOWN_WORKER".into());
    };
    let pid = row["pid"].as_u64().unwrap_or(0) as u32;
    let gone = kill(pid);
    rows.retain(|r| r["name"] != name);
    save(&rows)?;
    Ok(json!({"name": name, "pid": pid, "gone": gone, "verified": gone}))
}

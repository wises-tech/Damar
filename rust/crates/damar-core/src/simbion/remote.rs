//! Remote reach: drive another host through the OS's own transports
//! (OpenSSH client / WinRM), keep a named fleet, and expose this node over a
//! tiny line-delimited JSON-RPC (A2A) socket guarded by a shared token.
use super::*;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

static A2A_RUN: AtomicBool = AtomicBool::new(false);
static A2A_TOKEN: OnceLock<Mutex<String>> = OnceLock::new();

fn token_slot() -> &'static Mutex<String> {
    A2A_TOKEN.get_or_init(|| Mutex::new(String::new()))
}

fn fleet_path() -> PathBuf {
    data_dir().join("simbion-v2").join("fleet.json")
}

fn fleet_load() -> Vec<Value> {
    fs::read(fleet_path())
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

fn fleet_save(rows: &[Value]) -> Result<()> {
    let p = fleet_path();
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|_| "FLEET_DIR")?;
    }
    crate::atomic_write(&p, json!(rows).to_string().as_bytes())
}

fn exec(a: &Value) -> Result<Value> {
    let host = a["host"].as_str().ok_or("HOST_REQUIRED")?;
    let cmd = a["command"].as_str().ok_or("COMMAND_REQUIRED")?;
    if host.is_empty()
        || host.len() > 253
        || host.contains([' ', ';', '&', '|', '"', '\''])
        || cmd.is_empty()
    {
        return Err("BAD_HOST_OR_COMMAND".into());
    }
    let transport = a["transport"].as_str().unwrap_or("ssh");
    let user = a["user"].as_str().unwrap_or("");
    let target = if user.is_empty() {
        host.to_string()
    } else {
        format!("{user}@{host}")
    };
    let mut c = match transport {
        "winrm" => {
            let mut c = Command::new("winrs");
            c.arg(format!("-r:{target}")).arg(cmd);
            c
        }
        _ => {
            let mut c = Command::new("ssh");
            c.args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"])
                .arg(&target)
                .arg(cmd);
            c
        }
    };
    let out = c
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "REMOTE_SPAWN")?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    let rc = out.status.code().unwrap_or(-1);
    Ok(json!({
        "transport": transport, "target": target, "rc": rc,
        "out": text.chars().take(20000).collect::<String>(),
        "verified": rc == 0
    }))
}

fn fleet_exec(a: &Value) -> Result<Value> {
    let command = a["command"].as_str().ok_or("COMMAND_REQUIRED")?;
    let wanted: Vec<String> = a["nodes"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let rows = fleet_load();
    if rows.is_empty() {
        return Err("FLEET_EMPTY".into());
    }
    let mut handles = Vec::new();
    for node in &rows {
        let name = node["name"].as_str().unwrap_or("?").to_string();
        if !wanted.is_empty() && !wanted.iter().any(|w| w == &name) {
            continue;
        }
        let mut req = node.clone();
        req["command"] = json!(command);
        let host = node["host"].clone();
        handles.push(std::thread::spawn(move || -> (Value, bool) {
            let node_name = req["name"].as_str().unwrap_or("?").to_string();
            match exec(&req) {
                Ok(r) => {
                    let ok = r["verified"].as_bool().unwrap_or(false);
                    (
                        json!({
                            "name": node_name, "host": host, "ok": ok,
                            "rc": r["rc"], "out": r["out"].as_str().unwrap_or("").chars().take(400).collect::<String>()
                        }),
                        ok,
                    )
                }
                Err(e) => (
                    json!({"name": node_name, "host": host, "ok": false, "error": e}),
                    false,
                ),
            }
        }));
    }
    let mut results = Vec::new();
    let mut all_ok = true;
    for h in handles {
        match h.join() {
            Ok((row, ok)) => {
                all_ok &= ok;
                results.push(row);
            }
            Err(_) => {
                all_ok = false;
                results.push(json!({"name": "?", "ok": false, "error": "REMOTE_THREAD_PANIC"}));
            }
        }
    }
    Ok(json!({
        "command": command, "nodes": results, "count": results.len(),
        "verified": all_ok, "parallel": true
    }))
}

// ---------------------------------------------------------------- A2A JSON-RPC
fn rpc_handle(line: &str) -> Value {
    let v: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => {
            return json!({"jsonrpc": "2.0", "id": null,
                "error": {"code": -32700, "message": "parse error"}})
        }
    };
    let id = v["id"].clone();
    let method = v["method"].as_str().unwrap_or("");
    let token = v["token"].as_str().unwrap_or("");
    let expected = token_slot().lock().map(|t| t.clone()).unwrap_or_default();
    if expected.is_empty() || token != expected {
        return json!({"jsonrpc": "2.0", "id": id,
            "error": {"code": -32001, "message": "unauthorized"}});
    }
    let params = v["params"].clone();
    let result: std::result::Result<Value, String> = match method {
        "ping" => Ok(json!({"pong": true, "at_ms": now_ms()})),
        "health" => Ok(super::self_check()),
        "act" => super::control(&params),
        _ => Err("UNKNOWN_METHOD".into()),
    };
    match result {
        Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
        Err(e) => json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": e}}),
    }
}

fn a2a_serve(listener: TcpListener) {
    for stream in listener.incoming().flatten() {
        if !A2A_RUN.load(Ordering::SeqCst) {
            break;
        }
        std::thread::spawn(move || {
            let mut w = match stream.try_clone() {
                Ok(s) => s,
                Err(_) => return,
            };
            let reader = BufReader::new(stream);
            for line in reader.lines().map_while(std::result::Result::ok) {
                if !A2A_RUN.load(Ordering::SeqCst) {
                    break;
                }
                let resp = rpc_handle(&line);
                if writeln!(w, "{}", resp).is_err() {
                    break;
                }
                let _ = w.flush();
            }
        });
    }
}

fn a2a_start(a: &Value) -> Result<Value> {
    if A2A_RUN.load(Ordering::SeqCst) {
        return Err("A2A_ALREADY_RUNNING".into());
    }
    let port = a["port"].as_u64().unwrap_or(29624).clamp(1024, 65535) as u16;
    let bind = a["bind"].as_str().unwrap_or("127.0.0.1").to_string();
    let token = a["token"]
        .as_str()
        .filter(|t| t.len() >= 16)
        .ok_or("TOKEN_MIN_16")?
        .to_string();
    if let Ok(mut t) = token_slot().lock() {
        *t = token;
    }
    let listener = TcpListener::bind((bind.as_str(), port)).map_err(|_| "A2A_BIND")?;
    A2A_RUN.store(true, Ordering::SeqCst);
    std::thread::spawn(move || a2a_serve(listener));
    Ok(json!({"listening": format!("{bind}:{port}"), "port": port, "bind": bind, "verified": true}))
}

fn a2a_call(a: &Value) -> Result<Value> {
    let host = a["host"].as_str().unwrap_or("127.0.0.1");
    let port = a["port"].as_u64().unwrap_or(29624) as u16;
    let method = a["method"].as_str().ok_or("METHOD_REQUIRED")?;
    let req = json!({
        "jsonrpc": "2.0", "id": 1, "method": method,
        "token": a["token"].as_str().unwrap_or(""), "params": a["params"].clone()
    });
    let mut s = TcpStream::connect((host, port)).map_err(|_| "A2A_CONNECT")?;
    s.set_read_timeout(Some(Duration::from_secs(15))).ok();
    writeln!(s, "{}", req).map_err(|_| "A2A_WRITE")?;
    let _ = s.flush();
    let mut reader = BufReader::new(s);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|_| "A2A_READ")?;
    let v: Value = serde_json::from_str(line.trim()).map_err(|_| "A2A_BAD_RESPONSE")?;
    let ok = v.get("error").is_none();
    Ok(json!({"response": v, "verified": ok}))
}

fn a2a_status() -> Value {
    json!({
        "running": A2A_RUN.load(Ordering::SeqCst),
        "token_set": token_slot().lock().map(|t| !t.is_empty()).unwrap_or(false),
        "methods": ["ping", "health", "act"]
    })
}

/// `simbion.remote` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "exec" => exec(a),
        "add" => {
            let name = a["name"].as_str().ok_or("NAME_REQUIRED")?;
            if name.is_empty()
                || name.len() > 48
                || !name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                return Err("BAD_NODE_NAME".into());
            }
            let host = a["host"].as_str().ok_or("HOST_REQUIRED")?;
            if host.is_empty()
                || host.len() > 253
                || host.contains([' ', ';', '&', '|', '"', '\''])
            {
                return Err("BAD_HOST".into());
            }
            let mut rows = fleet_load();
            rows.retain(|r| r["name"] != name);
            rows.push(json!({
                "name": name, "host": host,
                "user": a["user"].as_str().unwrap_or(""),
                "transport": a["transport"].as_str().unwrap_or("ssh")
            }));
            fleet_save(&rows)?;
            Ok(json!({"added": name, "count": rows.len(), "verified": true}))
        }
        "remove" => {
            let name = a["name"].as_str().ok_or("NAME_REQUIRED")?;
            let mut rows = fleet_load();
            let before = rows.len();
            rows.retain(|r| r["name"] != name);
            fleet_save(&rows)?;
            Ok(json!({"removed": before - rows.len(), "count": rows.len(), "verified": true}))
        }
        "list" => {
            let rows = fleet_load();
            Ok(json!({"nodes": rows, "count": rows.len()}))
        }
        "fleet" => fleet_exec(a),
        "a2a.start" => a2a_start(a),
        "a2a.stop" => {
            A2A_RUN.store(false, Ordering::SeqCst);
            Ok(json!({"running": false, "verified": true}))
        }
        "a2a.status" => Ok(a2a_status()),
        "a2a.call" => a2a_call(a),
        _ => Ok(json!({
            "transports": ["ssh", "winrm"],
            "note": "exec uses the host OS client: ssh -o BatchMode=yes <user@host> <cmd> or winrs -r:<host> <cmd>",
            "needs": "ssh key / trusted host or WinRM credentials already configured by the owner"
        })),
    }
}

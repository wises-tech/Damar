//! Optional LAN honeypot: a tiny TCP listener that records who connects and
//! what they send, then closes. Off by default; loopback unless the owner
//! explicitly confirms a LAN bind with `confirm_lan: true`.
use super::*;
use std::io::{Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};

static RUN: AtomicBool = AtomicBool::new(false);
static STATE: OnceLock<Mutex<Value>> = OnceLock::new();

fn state() -> &'static Mutex<Value> {
    STATE.get_or_init(|| {
        Mutex::new(json!({
            "running": false, "bind": Value::Null, "port": Value::Null,
            "started_ms": Value::Null, "connections": 0,
            "last_peer": Value::Null, "last_ms": Value::Null
        }))
    })
}

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("honeypot")
}

fn log_path() -> PathBuf {
    dir().join("events.jsonl")
}

fn append_event(ev: &Value) {
    let d = dir();
    if fs::create_dir_all(&d).is_err() {
        return;
    }
    let p = log_path();
    if fs::metadata(&p).map(|m| m.len()).unwrap_or(0) > 1024 * 1024 {
        let _ = fs::rename(&p, d.join("events.jsonl.1"));
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&p) {
        let _ = writeln!(f, "{ev}");
    }
}

fn preview(bytes: &[u8]) -> String {
    bytes
        .iter()
        .take(200)
        .map(|&b| {
            if (32..=126).contains(&b) {
                b as char
            } else {
                '.'
            }
        })
        .collect()
}

fn handle(mut stream: TcpStream, peer: String) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(300)));
    let mut buf = [0u8; 256];
    let n = stream.read(&mut buf).unwrap_or(0);
    let text = preview(&buf[..n]);
    let ev = json!({
        "at_ms": now_ms(), "kind": "connect", "peer": peer,
        "bytes": n, "text": text
    });
    append_event(&ev);
    if let Ok(mut st) = state().lock() {
        let c = st["connections"].as_u64().unwrap_or(0) + 1;
        st["connections"] = json!(c);
        st["last_ms"] = json!(now_ms());
        st["last_peer"] = json!(peer);
    }
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Both);
}

fn start(a: &Value) -> Result<Value> {
    if RUN.load(Ordering::SeqCst) {
        return Err("HONEYPOT_ALREADY_RUNNING".into());
    }
    let port = a["port"].as_u64().ok_or("PORT_REQUIRED")?;
    if !(1024..=65535).contains(&port) {
        return Err("PORT_RANGE".into());
    }
    let bind = a["bind"].as_str().unwrap_or("127.0.0.1").to_string();
    let ip: IpAddr = bind.parse().map_err(|_| "BAD_BIND")?;
    if !ip.is_loopback() && a["confirm_lan"].as_bool() != Some(true) {
        return Err("LAN_BIND_REQUIRES_CONFIRM".into());
    }
    let listener = TcpListener::bind((ip, port as u16)).map_err(|_| "HONEYPOT_BIND")?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "HONEYPOT_NONBLOCK")?;
    RUN.store(true, Ordering::SeqCst);
    if let Ok(mut st) = state().lock() {
        *st = json!({
            "running": true, "bind": ip.to_string(), "port": port,
            "started_ms": now_ms(), "connections": 0,
            "last_peer": Value::Null, "last_ms": Value::Null
        });
    }
    std::thread::spawn(move || {
        while RUN.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, addr)) => handle(stream, addr.to_string()),
                Err(_) => std::thread::sleep(Duration::from_millis(40)),
            }
        }
    });
    Ok(json!({
        "running": true, "listening": format!("{ip}:{port}"),
        "bind": ip.to_string(), "port": port,
        "lan": !ip.is_loopback(), "verified": true
    }))
}

fn stop() -> Value {
    let was = RUN.swap(false, Ordering::SeqCst);
    let connections = if let Ok(mut st) = state().lock() {
        st["running"] = json!(false);
        st["connections"].clone()
    } else {
        Value::Null
    };
    json!({
        "running": false, "was_running": was,
        "connections": connections, "verified": true
    })
}

fn events(limit: u64) -> Value {
    let limit = limit.clamp(1, 500) as usize;
    let text = fs::read_to_string(log_path()).unwrap_or_default();
    let mut rows: Vec<Value> = text
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .collect();
    let total = rows.len();
    if rows.len() > limit {
        rows = rows.split_off(rows.len() - limit);
    }
    json!({
        "events": rows, "count": rows.len(), "total": total,
        "log": log_path().to_string_lossy(), "verified": true
    })
}

fn clear() -> Value {
    let _ = fs::remove_file(log_path());
    let _ = fs::remove_file(dir().join("events.jsonl.1"));
    if let Ok(mut st) = state().lock() {
        st["connections"] = json!(0);
        st["last_peer"] = Value::Null;
        st["last_ms"] = Value::Null;
    }
    json!({"cleared": true, "verified": !log_path().exists()})
}

fn status() -> Value {
    let st = state()
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| json!({}));
    json!({
        "running": RUN.load(Ordering::SeqCst),
        "bind": st.get("bind").cloned().unwrap_or(Value::Null),
        "port": st.get("port").cloned().unwrap_or(Value::Null),
        "started_ms": st.get("started_ms").cloned().unwrap_or(Value::Null),
        "connections": st.get("connections").cloned().unwrap_or(json!(0)),
        "last_peer": st.get("last_peer").cloned().unwrap_or(Value::Null),
        "last_ms": st.get("last_ms").cloned().unwrap_or(Value::Null),
        "log": log_path().to_string_lossy(),
        "log_bytes": fs::metadata(log_path()).map(|m| m.len()).unwrap_or(0)
    })
}

/// `simbion.honeypot` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "start" => start(a),
        "stop" => Ok(stop()),
        "events" => Ok(events(a["limit"].as_u64().unwrap_or(50))),
        "clear" => Ok(clear()),
        "list" => Ok(events(200)),
        _ => Ok(status()),
    }
}

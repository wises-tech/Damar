//! Companion HP: a small phone-friendly HTTP surface that mirrors Damar's
//! presence and carries voice control (toggle voice, speak text, ask Damar,
//! transcribe phone mic audio). It is a separate listener from the loopback
//! core: loopback by default, a LAN bind needs explicit `confirm_lan` and a
//! shared token. Every API request must present the token (`?token=`,
//! `X-Companion-Token`, or `Authorization: Bearer`).
use std::io::{Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::path::PathBuf;
type Result<T> = std::result::Result<T, String>;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use crate::{
    atomic_write, b64_decode, b64_encode, chat_turn, core_port, data_dir, load_profile, now_ms,
    parse_query, provider_status, read_request, repo_root, respond, save_profile, status,
    synthesize_voice_ex, transcribe_presence, turns_list, voice_status,
};

const DEFAULT_PORT: u16 = 29625;
const MIN_TOKEN_LEN: usize = 16;

static RUN: AtomicBool = AtomicBool::new(false);
static REQUESTS: AtomicU64 = AtomicU64::new(0);
static STATE: OnceLock<Mutex<Value>> = OnceLock::new();
static TOKEN: OnceLock<Mutex<String>> = OnceLock::new();

fn state() -> &'static Mutex<Value> {
    STATE.get_or_init(|| {
        Mutex::new(json!({
            "running": false, "bind": Value::Null, "port": Value::Null,
            "lan": false, "started_ms": Value::Null
        }))
    })
}

fn token_slot() -> &'static Mutex<String> {
    TOKEN.get_or_init(|| Mutex::new(String::new()))
}

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("companion")
}

fn config_path() -> PathBuf {
    dir().join("companion.json")
}

fn token_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

fn send_json(stream: &mut TcpStream, code: u16, v: &Value) {
    let body = v.to_string();
    respond(
        stream,
        code,
        "application/json; charset=utf-8",
        body.as_bytes(),
        false,
    );
}

fn serve_asset(stream: &mut TcpStream, name: &str, ctype: &str) {
    let file = repo_root()
        .join("apps/desktop/src/presence/renderer")
        .join(name);
    match std::fs::read(&file) {
        Ok(bytes) => respond(stream, 200, ctype, &bytes, false),
        Err(_) => send_json(stream, 404, &json!({"error": "COMPANION_ASSET_MISSING"})),
    }
}

fn header_value(head: &str, name: &str) -> Option<String> {
    head.lines()
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case(name))
        .map(|(_, v)| v.trim().to_string())
}

fn provided_token(q: &std::collections::HashMap<String, String>, head: &str) -> String {
    if let Some(t) = q.get("token").filter(|t| !t.is_empty()) {
        return t.clone();
    }
    if let Some(t) = header_value(head, "x-companion-token").filter(|t| !t.is_empty()) {
        return t;
    }
    header_value(head, "authorization")
        .and_then(|v| {
            v.strip_prefix("Bearer ")
                .or_else(|| v.strip_prefix("bearer "))
                .map(|s| s.trim().to_string())
        })
        .unwrap_or_default()
}

fn state_payload() -> Value {
    let p = load_profile();
    let vs = voice_status();
    let st = status();
    let ps = provider_status();
    let turns = turns_list();
    json!({
        "ok": true, "at_ms": now_ms(), "core_port": core_port(),
        "lifecycle": st.lifecycle,
        "presence": {
            "status": "CONNECTED",
            "active_turns": turns["active"],
            "provider": {
                "connected": ps.connected, "label": ps.label, "model": ps.model
            },
            "voice": {
                "enabled": p.voice_enabled,
                "tts": vs["tts"], "tts_ready": vs["tts_ready"],
                "stt": vs["stt"], "stt_ready": vs["stt_ready"],
                "preset": vs["preset"], "style": vs["style"], "mode": vs["mode"]
            },
            "drift": crate::simbion::presence_drift(),
            "notch": crate::notch_status(),
            "authority_mode": crate::authority_mode()
        },
        "server": server_status()
    })
}

fn handle_voice(stream: &mut TcpStream, body: &[u8]) {
    let payload: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let Some(enabled) = payload["enabled"].as_bool() else {
        send_json(
            stream,
            400,
            &json!({"ok": false, "error": "ENABLED_BOOL_REQUIRED"}),
        );
        return;
    };
    let mut p = load_profile();
    p.voice_enabled = enabled;
    match save_profile(p) {
        Ok(_) => {
            let vs = voice_status();
            send_json(
                stream,
                200,
                &json!({
                    "ok": true, "enabled": enabled,
                    "tts_ready": vs["tts_ready"], "stt_ready": vs["stt_ready"],
                    "preset": vs["preset"]
                }),
            );
        }
        Err(e) => send_json(stream, 500, &json!({"ok": false, "error": e})),
    }
}

fn handle_say(stream: &mut TcpStream, body: &[u8]) {
    let payload: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let text = payload["text"].as_str().unwrap_or("").trim().to_string();
    if text.is_empty() || text.chars().count() > 2000 {
        send_json(
            stream,
            400,
            &json!({"ok": false, "error": "TEXT_REQUIRED_1_TO_2000"}),
        );
        return;
    }
    match chat_turn("companion", &text) {
        Ok(d) => send_json(
            stream,
            200,
            &json!({
                "ok": true,
                "answer": d["answer"],
                "state": d["state"],
                "turn_id": d["turnId"]
            }),
        ),
        Err(e) => send_json(stream, 503, &json!({"ok": false, "error": e})),
    }
}

fn handle_speak(stream: &mut TcpStream, body: &[u8]) {
    let payload: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let text = payload["text"].as_str().unwrap_or("").trim().to_string();
    let voice = payload["voice"].as_str().unwrap_or("");
    match synthesize_voice_ex(&text, voice, None) {
        Ok(out) => send_json(
            stream,
            200,
            &json!({
                "ok": true,
                "audioBase64": b64_encode(&out.audio),
                "bytes": out.audio.len(),
                "voice": format!("supertonic-{}", out.preset),
                "steps": out.steps,
                "synth_ms": out.synth_ms,
                "duration_ms": out.duration_ms
            }),
        ),
        Err(e) => {
            let code = if e == "SUPERTONIC_UNREACHABLE" || e.starts_with("TTS_HTTP_5") {
                503
            } else {
                400
            };
            send_json(stream, code, &json!({"ok": false, "error": e}));
        }
    }
}

fn handle_listen(stream: &mut TcpStream, body: &[u8]) {
    let payload: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let raw = payload["audioBase64"]
        .as_str()
        .or_else(|| payload["wavBase64"].as_str())
        .unwrap_or("");
    let raw = if raw.starts_with("data:") {
        raw.rsplit(',').next().unwrap_or(raw)
    } else {
        raw
    };
    let Some(wav) = b64_decode(raw) else {
        send_json(
            stream,
            400,
            &json!({"ok": false, "error": "BAD_AUDIO_BASE64"}),
        );
        return;
    };
    let language = payload["language"].as_str().unwrap_or("id");
    let prompt = payload["prompt"].as_str().unwrap_or("");
    match transcribe_presence(&wav, language, prompt, payload["speakerCheck"] == true) {
        Ok(data) => {
            let text = data["text"].as_str().unwrap_or("").to_string();
            let mut out = json!({"ok": true, "text": text, "stt": data});
            if payload["say"].as_bool() == Some(true) && !text.trim().is_empty() {
                match chat_turn("companion", &text) {
                    Ok(d) => out["answer"] = d["answer"].clone(),
                    Err(e) => out["answer_error"] = json!(e),
                }
            }
            send_json(stream, 200, &out);
        }
        Err(e) => {
            let code = if e.contains("NOT_INSTALLED") || e.contains("MISSING") {
                503
            } else {
                400
            };
            send_json(stream, code, &json!({"ok": false, "error": e}));
        }
    }
}

fn handle(mut stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(20)));
    let Some((head, body)) = read_request(&mut stream) else {
        send_json(&mut stream, 400, &json!({"error": "BAD_REQUEST"}));
        return;
    };
    let first = head.lines().next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let raw_path = parts.next().unwrap_or("/").to_string();
    let path = raw_path.split('?').next().unwrap_or("/").to_string();
    let q = parse_query(&raw_path);
    REQUESTS.fetch_add(1, Ordering::SeqCst);

    if method == "GET" && path == "/health" {
        send_json(
            &mut stream,
            200,
            &json!({"name": "Damar Companion", "ok": true, "at_ms": now_ms()}),
        );
        return;
    }
    if method == "GET" && (path == "/" || path == "/companion" || path == "/companion.html") {
        serve_asset(&mut stream, "companion.html", "text/html; charset=utf-8");
        return;
    }
    if method == "GET" && path == "/companion.js" {
        serve_asset(
            &mut stream,
            "companion.js",
            "application/javascript; charset=utf-8",
        );
        return;
    }

    let provided = provided_token(&q, &head);
    let expected = token_slot().lock().map(|t| t.clone()).unwrap_or_default();
    if expected.is_empty() || !token_eq(&provided, &expected) {
        send_json(&mut stream, 401, &json!({"ok": false, "error": "UNAUTHORIZED"}));
        return;
    }

    match (method.as_str(), path.as_str()) {
        ("GET", "/api/companion/state") => send_json(&mut stream, 200, &state_payload()),
        ("POST", "/api/companion/voice") => handle_voice(&mut stream, &body),
        ("POST", "/api/companion/say") => handle_say(&mut stream, &body),
        ("POST", "/api/companion/speak") => handle_speak(&mut stream, &body),
        ("POST", "/api/companion/listen") => handle_listen(&mut stream, &body),
        ("POST", "/api/companion/token") => {
            // Check-only endpoint: never echoes the token.
            send_json(&mut stream, 200, &json!({"ok": true, "authorized": true}))
        }
        _ => send_json(&mut stream, 404, &json!({"ok": false, "error": "NOT_FOUND"})),
    }
}

fn serve(listener: TcpListener) {
    while RUN.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, _addr)) => {
                std::thread::spawn(move || handle(stream));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(40)),
        }
    }
}

fn server_status() -> Value {
    let st = state().lock().map(|s| s.clone()).unwrap_or_else(|_| json!({}));
    let token_set = token_slot().lock().map(|t| !t.is_empty()).unwrap_or(false);
    json!({
        "running": RUN.load(Ordering::SeqCst),
        "bind": st["bind"], "port": st["port"], "lan": st["lan"],
        "started_ms": st["started_ms"],
        "token_set": token_set,
        "requests": REQUESTS.load(Ordering::SeqCst),
        "config_file": config_path().to_string_lossy(),
        "page": "companion.html"
    })
}

fn start(a: &Value) -> Result<Value> {
    if RUN.load(Ordering::SeqCst) {
        return Err("COMPANION_ALREADY_RUNNING".into());
    }
    let port = a["port"].as_u64().unwrap_or(DEFAULT_PORT as u64);
    if !(1024..=65535).contains(&port) {
        return Err("PORT_RANGE".into());
    }
    let bind = a["bind"].as_str().unwrap_or("127.0.0.1").to_string();
    let ip: IpAddr = bind.parse().map_err(|_| "BAD_BIND")?;
    if !ip.is_loopback() && a["confirm_lan"].as_bool() != Some(true) {
        return Err("LAN_BIND_REQUIRES_CONFIRM".into());
    }
    let stored = std::fs::read_to_string(config_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let explicit = a["token"].as_str().filter(|t| t.len() >= MIN_TOKEN_LEN);
    let token = if a["rotate_token"].as_bool() == Some(true) {
        crate::hex_bytes(&crate::random_bytes(24))
    } else if let Some(t) = explicit {
        t.to_string()
    } else if let Some(t) = stored
        .as_ref()
        .and_then(|v| v["token"].as_str())
        .filter(|t| t.len() >= MIN_TOKEN_LEN)
    {
        t.to_string()
    } else {
        crate::hex_bytes(&crate::random_bytes(24))
    };
    let listener = TcpListener::bind((ip, port as u16)).map_err(|_| "COMPANION_BIND")?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "COMPANION_NONBLOCK")?;
    if let Ok(mut t) = token_slot().lock() {
        *t = token.clone();
    }
    std::fs::create_dir_all(dir()).map_err(|_| "COMPANION_DIR")?;
    let cfg = json!({
        "schema": 1, "token": token, "bind": ip.to_string(), "port": port,
        "updated_ms": now_ms()
    });
    atomic_write(&config_path(), cfg.to_string().as_bytes())?;
    RUN.store(true, Ordering::SeqCst);
    if let Ok(mut st) = state().lock() {
        *st = json!({
            "running": true, "bind": ip.to_string(), "port": port,
            "lan": !ip.is_loopback(), "started_ms": now_ms()
        });
    }
    std::thread::spawn(move || serve(listener));
    let mut out = server_status();
    out["verified"] = json!(true);
    Ok(out)
}

fn stop() -> Value {
    let was = RUN.swap(false, Ordering::SeqCst);
    if let Ok(mut st) = state().lock() {
        st["running"] = json!(false);
    }
    json!({"running": false, "was_running": was, "verified": true})
}

/// `simbion.companion` control surface (also called from simbion.rs).
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "start" => start(a),
        "stop" => Ok(stop()),
        _ => Ok(server_status()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_in_private_profile(name: &str) -> bool {
        let test = format!("companion::tests::{name}");
        if std::env::var("DAMAR_TEST_COMPANION_PROFILE").as_deref() == Ok(test.as_str()) {
            return false;
        }
        let d = std::env::temp_dir().join(format!(
            "damar-companion-{}",
            crate::hex_bytes(&crate::random_bytes(16))
        ));
        std::fs::create_dir(&d).unwrap();
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &test, "--nocapture"])
            .env("DAMAR_TEST_COMPANION_PROFILE", &test)
            .env("DAMAR_RUST_DATA_DIR", &d)
            .env("DAMAR_WORKSPACE", &d)
            .output();
        let output = result.unwrap();
        let _ = std::fs::remove_dir_all(&d);
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && stdout.contains("1 passed"),
            "{stdout} {}",
            String::from_utf8_lossy(&output.stderr)
        );
        true
    }

    fn http(port: u16, raw: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        s.write_all(raw.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    fn get(port: u16, path: &str, token: Option<&str>) -> String {
        let auth = token
            .map(|t| format!("X-Companion-Token: {t}\r\n"))
            .unwrap_or_default();
        http(
            port,
            &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{auth}Connection: close\r\n\r\n"),
        )
    }

    fn post(port: u16, path: &str, token: &str, body: &str) -> String {
        http(
            port,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Companion-Token: {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            ),
        )
    }

    fn body(res: &str) -> Value {
        let raw = res.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        serde_json::from_str(raw).unwrap_or(Value::Null)
    }

    #[test]
    fn companion_http_roundtrip_with_token() {
        if run_in_private_profile("companion_http_roundtrip_with_token") {
            return;
        }
        let probe = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);
        let token = "companion-test-token-0123456789";
        assert!(control(&json!({"op": "start", "port": port, "bind": "0.0.0.0"})).is_err());
        let st = control(&json!({"op": "start", "port": port, "bind": "127.0.0.1", "token": token}))
            .unwrap();
        assert_eq!(st["verified"], true, "{st}");
        assert_eq!(st["token_set"], true, "{st}");

        let page = get(port, "/companion.html", None);
        assert!(page.starts_with("HTTP/1.1 200"), "{page}");
        assert!(page.to_ascii_lowercase().contains("damar companion"));
        let js = get(port, "/companion.js", None);
        assert!(js.starts_with("HTTP/1.1 200"), "{js}");

        let unauth = get(port, "/api/companion/state", None);
        assert!(unauth.starts_with("HTTP/1.1 401"), "{unauth}");

        let state = get(port, "/api/companion/state", Some(token));
        assert!(state.starts_with("HTTP/1.1 200"), "{state}");
        let sj = body(&state);
        assert_eq!(sj["ok"], true, "{sj}");
        assert!(sj["presence"]["voice"]["enabled"].is_boolean(), "{sj}");
        assert!(sj["presence"].get("drift").is_some(), "{sj}");

        let voice = post(port, "/api/companion/voice", token, r#"{"enabled":true}"#);
        assert!(voice.starts_with("HTTP/1.1 200"), "{voice}");
        assert_eq!(body(&voice)["enabled"], true);
        assert_eq!(crate::load_profile().voice_enabled, true);
        let voice = post(port, "/api/companion/voice", token, r#"{"enabled":false}"#);
        assert_eq!(body(&voice)["enabled"], false);
        let bad_voice = post(port, "/api/companion/voice", token, r#"{"enabled":"yes"}"#);
        assert!(bad_voice.starts_with("HTTP/1.1 400"), "{bad_voice}");

        let bad_say = post(port, "/api/companion/say", token, r#"{"text":"   "}"#);
        assert!(bad_say.starts_with("HTTP/1.1 400"), "{bad_say}");
        let bad_speak = post(port, "/api/companion/speak", token, r#"{"text":""}"#);
        assert!(bad_speak.starts_with("HTTP/1.1 400"), "{bad_speak}");
        let bad_listen = post(port, "/api/companion/listen", token, r#"{"audioBase64":"!!!"}"#);
        assert!(bad_listen.starts_with("HTTP/1.1 400"), "{bad_listen}");

        let check = post(port, "/api/companion/token", token, "{}");
        assert_eq!(body(&check)["authorized"], true);

        let stop = control(&json!({"op": "stop"})).unwrap();
        assert_eq!(stop["verified"], true);
        assert_eq!(control(&json!({"op": "status"})).unwrap()["running"], false);
    }
}

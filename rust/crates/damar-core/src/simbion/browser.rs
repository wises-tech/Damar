//! Browser adapter: drive a Chromium-class browser over the DevTools
//! protocol on 127.0.0.1 (HTTP /json endpoints + one minimal RFC6455
//! WebSocket client for Runtime.evaluate / Page.navigate).
use super::*;
use std::io::{Read, Write};
use std::net::TcpStream;

fn b64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | (b[2] as u32);
        out.push(T[((n >> 18) & 63) as usize] as char);
        out.push(T[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { T[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn port_of(a: &Value) -> u16 {
    a["port"].as_u64().unwrap_or(9222).clamp(1, 65535) as u16
}

fn http_json(port: u16, path: &str) -> Result<Value> {
    let url = format!("http://127.0.0.1:{port}{path}");
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(5))
        .call()
        .map_err(|_| "CDP_HTTP")?;
    let text = resp.into_string().map_err(|_| "CDP_HTTP")?;
    serde_json::from_str(&text).map_err(|_| "CDP_JSON".into())
}

fn parse_ws(url: &str) -> Result<(String, u16, String)> {
    let rest = url.strip_prefix("ws://").ok_or("CDP_BAD_WS_URL")?;
    let (hostport, path) = match rest.find('/') {
        Some(i) => (&rest[..i], rest[i..].to_string()),
        None => (rest, "/".to_string()),
    };
    let (host, port) = match hostport.rsplit_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().map_err(|_| "CDP_BAD_PORT")?),
        None => (hostport.to_string(), 80),
    };
    Ok((host, port, path))
}

fn read_exact_from(s: &mut TcpStream, buf: &mut Vec<u8>, n: usize) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(n);
    while out.len() < n {
        if !buf.is_empty() {
            let take = (n - out.len()).min(buf.len());
            out.extend(buf.drain(..take));
            continue;
        }
        let mut tmp = [0u8; 4096];
        let got = s.read(&mut tmp).map_err(|_| "WS_READ")?;
        if got == 0 {
            return Err("WS_EOF".into());
        }
        buf.extend_from_slice(&tmp[..got]);
    }
    Ok(out)
}

fn send_frame(s: &mut TcpStream, opcode: u8, payload: &[u8]) -> Result<()> {
    let mut hdr = vec![0x80 | opcode];
    let len = payload.len();
    if len < 126 {
        hdr.push(0x80 | len as u8);
    } else if len < 65536 {
        hdr.push(0x80 | 126);
        hdr.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        hdr.push(0x80 | 127);
        hdr.extend_from_slice(&(len as u64).to_be_bytes());
    }
    let mask = [os_rand(), os_rand(), os_rand(), os_rand()];
    hdr.extend_from_slice(&mask);
    let masked: Vec<u8> = payload
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ mask[i % 4])
        .collect();
    s.write_all(&hdr).map_err(|_| "WS_WRITE")?;
    s.write_all(&masked).map_err(|_| "WS_WRITE")?;
    s.flush().map_err(|_| "WS_WRITE")?;
    Ok(())
}

fn os_rand() -> u8 {
    read_u8()
}
fn read_u8() -> u8 {
    let seed = now_ms() as u64 ^ (std::process::id() as u64) << 32;
    let mix = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
    (mix >> 33) as u8
}

fn read_frame(s: &mut TcpStream, buf: &mut Vec<u8>) -> Result<(u8, Vec<u8>)> {
    let head = read_exact_from(s, buf, 2)?;
    let opcode = head[0] & 0x0f;
    let masked = head[1] & 0x80 != 0;
    let mut len = (head[1] & 0x7f) as u64;
    if len == 126 {
        let ext = read_exact_from(s, buf, 2)?;
        len = u16::from_be_bytes([ext[0], ext[1]]) as u64;
    } else if len == 127 {
        let ext = read_exact_from(s, buf, 8)?;
        let mut arr = [0u8; 8];
        arr.copy_from_slice(&ext);
        len = u64::from_be_bytes(arr);
    }
    if len > 16 * 1024 * 1024 {
        return Err("WS_FRAME_TOO_BIG".into());
    }
    let mask = if masked {
        Some(read_exact_from(s, buf, 4)?)
    } else {
        None
    };
    let mut data = read_exact_from(s, buf, len as usize)?;
    if let Some(m) = mask {
        for (i, b) in data.iter_mut().enumerate() {
            *b ^= m[i % 4];
        }
    }
    Ok((opcode, data))
}

fn ws_open(url: &str) -> Result<(TcpStream, Vec<u8>)> {
    let (host, port, path) = parse_ws(url)?;
    let mut s = TcpStream::connect((host.as_str(), port)).map_err(|_| "WS_CONNECT")?;
    s.set_read_timeout(Some(Duration::from_secs(20))).ok();
    let key = b64(&[os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand(), os_rand()]);
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
    );
    s.write_all(req.as_bytes()).map_err(|_| "WS_HANDSHAKE")?;
    let mut buf = Vec::new();
    let mut head = Vec::new();
    loop {
        let mut tmp = [0u8; 1024];
        let got = s.read(&mut tmp).map_err(|_| "WS_HANDSHAKE")?;
        if got == 0 {
            return Err("WS_HANDSHAKE".into());
        }
        head.extend_from_slice(&tmp[..got]);
        if let Some(pos) = head.windows(4).position(|w| w == b"\r\n\r\n") {
            let status = String::from_utf8_lossy(&head[..pos]).to_string();
            if !status.contains(" 101 ") && !status.starts_with("HTTP/1.1 101") {
                return Err("WS_UPGRADE_REFUSED".into());
            }
            buf.extend_from_slice(&head[pos + 4..]);
            break;
        }
        if head.len() > 8192 {
            return Err("WS_HANDSHAKE".into());
        }
    }
    Ok((s, buf))
}

fn cdp_call(ws_url: &str, method: &str, params: Value) -> Result<Value> {
    let (mut s, mut buf) = ws_open(ws_url)?;
    let req = json!({"id": 1, "method": method, "params": params}).to_string();
    send_frame(&mut s, 1, req.as_bytes())?;
    loop {
        let (op, data) = read_frame(&mut s, &mut buf)?;
        match op {
            1 => {
                let v: Value = serde_json::from_slice(&data).map_err(|_| "CDP_FRAME")?;
                if v["id"].as_i64() == Some(1) {
                    return Ok(v);
                }
            }
            9 => {
                let _ = send_frame(&mut s, 10, &data);
            }
            8 => return Err("CDP_CLOSED".into()),
            _ => {}
        }
    }
}

fn page_target(port: u16, wanted: Option<&str>) -> Result<Value> {
    let list = http_json(port, "/json/list")?;
    let arr = list.as_array().cloned().unwrap_or_default();
    let page = arr
        .iter()
        .find(|t| wanted.is_some_and(|w| t["id"].as_str() == Some(w) || t["title"].as_str().is_some_and(|s| s.contains(w))))
        .or_else(|| arr.iter().find(|t| t["type"] == "page"))
        .cloned()
        .ok_or("CDP_NO_PAGE")?;
    Ok(page)
}

fn control_eval(a: &Value) -> Result<Value> {
    let port = port_of(a);
    let expr = a["expression"].as_str().ok_or("EXPRESSION_REQUIRED")?;
    let target = page_target(port, a["target"].as_str())?;
    let ws = a["ws"]
        .as_str()
        .map(String::from)
        .or_else(|| target["webSocketDebuggerUrl"].as_str().map(String::from))
        .ok_or("CDP_NO_WS")?;
    let resp = cdp_call(
        &ws,
        "Runtime.evaluate",
        json!({"expression": expr, "returnByValue": true, "awaitPromise": true}),
    )?;
    let err = resp["error"].is_object();
    let exc = resp["result"]["exceptionDetails"].is_object();
    let value = resp["result"]["result"]["value"].clone();
    Ok(json!({
        "target": target["id"], "title": target["title"], "url": target["url"],
        "value": value, "error": resp["error"], "exception": exc,
        "verified": !err && !exc
    }))
}

fn control_newtab(a: &Value) -> Result<Value> {
    let port = port_of(a);
    let url = a["url"].as_str().unwrap_or("about:blank");
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("about:")) {
        return Err("URL_SCHEME".into());
    }
    let endpoint = format!("http://127.0.0.1:{port}/json/new?{url}");
    let resp = ureq::put(&endpoint)
        .timeout(Duration::from_secs(5))
        .call()
        .map_err(|_| "CDP_NEWTAB")?;
    let text = resp.into_string().map_err(|_| "CDP_NEWTAB")?;
    let v: Value = serde_json::from_str(&text).map_err(|_| "CDP_JSON")?;
    Ok(json!({
        "id": v["id"], "url": v["url"], "ws": v["webSocketDebuggerUrl"],
        "verified": v["id"].is_string()
    }))
}

fn control_navigate(a: &Value) -> Result<Value> {
    let port = port_of(a);
    let url = a["url"].as_str().ok_or("URL_REQUIRED")?;
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("about:")) {
        return Err("URL_SCHEME".into());
    }
    let target = page_target(port, a["target"].as_str())?;
    let ws = target["webSocketDebuggerUrl"]
        .as_str()
        .ok_or("CDP_NO_WS")?
        .to_string();
    let resp = cdp_call(&ws, "Page.navigate", json!({"url": url}))?;
    let err = resp["error"].is_object() || resp["result"]["errorText"].is_string();
    Ok(json!({
        "target": target["id"], "url": url, "result": resp["result"],
        "verified": !err
    }))
}

/// `simbion.browser` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "targets" | "list" => {
            let port = port_of(a);
            let list = http_json(port, "/json/list")?;
            let rows: Vec<Value> = list
                .as_array()
                .into_iter()
                .flatten()
                .map(|t| {
                    json!({
                        "id": t["id"], "type": t["type"], "title": t["title"],
                        "url": t["url"], "ws": t["webSocketDebuggerUrl"].is_string()
                    })
                })
                .collect();
            Ok(json!({"port": port, "count": rows.len(), "targets": rows, "verified": true}))
        }
        "version" => {
            let port = port_of(a);
            Ok(json!({"port": port, "version": http_json(port, "/json/version")?, "verified": true}))
        }
        "eval" => control_eval(a),
        "navigate" => control_navigate(a),
        "newtab" => control_newtab(a),
        _ => Ok(json!({
            "ops": ["status", "version", "targets", "eval", "navigate", "newtab"],
            "port_default": 9222,
            "note": "needs a Chromium-class browser started with --remote-debugging-port"
        })),
    }
}

//! S10: robotics / IoT bridge over MQTT 3.1.1.
//!
//! A minimal MQTT client implemented directly over TCP (CONNECT, PUBLISH,
//! SUBSCRIBE, PINGREQ, DISCONNECT) so Simbion can publish host events and
//! commands to a broker and receive commands on a topic. No broker is
//! assumed to be running: every call reports honestly what happened.
use super::*;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};

const DEFAULT_HOST: &str = "127.0.0.1";
const DEFAULT_PORT: u16 = 1883;
const DEFAULT_TOPIC: &str = "damar/simbion/bridge";
const MAX_LOG: usize = 50;
const MAX_PAYLOAD: usize = 64 * 1024;

fn config_path() -> PathBuf {
    data_dir().join("simbion-v2").join("robotics").join("robotics.json")
}

fn default_config() -> Value {
    json!({
        "schema": 1,
        "host": DEFAULT_HOST,
        "port": DEFAULT_PORT,
        "topic": DEFAULT_TOPIC,
        "updated_ms": 0,
        "log": [],
        "published": 0,
        "received": 0,
    })
}

fn load_config() -> Value {
    let mut cfg = crate::read_json_file(&config_path());
    if !cfg.is_object() {
        return default_config();
    }
    let d = default_config();
    for key in ["host", "port", "topic", "log", "published", "received"] {
        if cfg.get(key).is_none() {
            cfg[key] = d[key].clone();
        }
    }
    cfg
}

fn save_config(cfg: &Value) -> Result<()> {
    crate::atomic_write(&config_path(), cfg.to_string().as_bytes())
}

fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '[' | ']'))
}

fn valid_topic(topic: &str) -> bool {
    !topic.is_empty()
        && topic.len() <= 256
        && !topic.chars().any(|c| c.is_control())
        && !topic.contains('+')
        && !topic.contains('#')
}

fn append_log(cfg: &mut Value, entry: Value) {
    let mut log = cfg["log"].as_array().cloned().unwrap_or_default();
    log.push(entry);
    if log.len() > MAX_LOG {
        let drop = log.len() - MAX_LOG;
        log.drain(..drop);
    }
    cfg["log"] = json!(log);
}

fn mqtt_length(mut n: usize, out: &mut Vec<u8>) {
    loop {
        let mut byte = (n % 128) as u8;
        n /= 128;
        if n > 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if n == 0 {
            break;
        }
    }
}

fn mqtt_string(s: &str) -> Vec<u8> {
    let bytes = s.as_bytes();
    let len = bytes.len().min(u16::MAX as usize);
    let mut out = Vec::with_capacity(2 + len);
    out.extend_from_slice(&(len as u16).to_be_bytes());
    out.extend_from_slice(&bytes[..len]);
    out
}

fn write_packet(stream: &mut TcpStream, first_byte: u8, body: &[u8]) -> Result<()> {
    let mut pkt = Vec::with_capacity(body.len() + 5);
    pkt.push(first_byte);
    mqtt_length(body.len(), &mut pkt);
    pkt.extend_from_slice(body);
    stream
        .write_all(&pkt)
        .map_err(|e| format!("MQTT_WRITE_FAILED: {e}"))?;
    stream.flush().map_err(|e| format!("MQTT_WRITE_FAILED: {e}"))
}

fn read_byte(stream: &mut TcpStream) -> Result<u8> {
    let mut b = [0u8; 1];
    stream
        .read_exact(&mut b)
        .map_err(|e| format!("MQTT_READ_FAILED: {e}"))?;
    Ok(b[0])
}

fn read_packet(stream: &mut TcpStream) -> Result<(u8, Vec<u8>)> {
    let header = read_byte(stream)?;
    let mut multiplier = 1usize;
    let mut len = 0usize;
    for _ in 0..4 {
        let byte = read_byte(stream)?;
        len += ((byte & 0x7f) as usize) * multiplier;
        if byte & 0x80 == 0 {
            break;
        }
        multiplier *= 128;
    }
    if len > 1024 * 1024 {
        return Err("MQTT_PACKET_TOO_LARGE".into());
    }
    let mut body = vec![0u8; len];
    if len > 0 {
        stream
            .read_exact(&mut body)
            .map_err(|e| format!("MQTT_READ_FAILED: {e}"))?;
    }
    Ok((header, body))
}

fn resolve(host: &str, port: u16, timeout: Duration) -> Result<TcpStream> {
    let addr = format!("{host}:{port}");
    let addrs: Vec<_> = addr
        .to_socket_addrs()
        .map_err(|e| format!("MQTT_RESOLVE_FAILED: {e}"))?
        .collect();
    if addrs.is_empty() {
        return Err("MQTT_RESOLVE_FAILED: no address".into());
    }
    let mut last = String::new();
    for a in addrs {
        match TcpStream::connect_timeout(&a, timeout) {
            Ok(stream) => {
                let _ = stream.set_read_timeout(Some(timeout));
                let _ = stream.set_write_timeout(Some(timeout));
                let _ = stream.set_nodelay(true);
                return Ok(stream);
            }
            Err(e) => last = e.to_string(),
        }
    }
    Err(format!("MQTT_CONNECT_FAILED: {last}"))
}

fn connect(host: &str, port: u16, client_id: &str, timeout: Duration) -> Result<TcpStream> {
    let mut stream = resolve(host, port, timeout)?;
    let mut body = Vec::new();
    body.extend_from_slice(&mqtt_string("MQTT"));
    body.push(4); // protocol level 3.1.1
    body.push(0x02); // clean session
    body.extend_from_slice(&60u16.to_be_bytes()); // keepalive seconds
    body.extend_from_slice(&mqtt_string(client_id));
    write_packet(&mut stream, 0x10, &body)?;
    let (header, payload) = read_packet(&mut stream)?;
    if header & 0xf0 != 0x20 || payload.len() < 2 {
        return Err("MQTT_CONNACK_INVALID".into());
    }
    if payload[1] != 0 {
        return Err(format!("MQTT_CONNACK_REFUSED: {}", payload[1]));
    }
    Ok(stream)
}

fn publish_on(stream: &mut TcpStream, topic: &str, payload: &[u8]) -> Result<()> {
    let mut body = Vec::with_capacity(topic.len() + payload.len() + 2);
    body.extend_from_slice(&mqtt_string(topic));
    body.extend_from_slice(payload);
    write_packet(stream, 0x30, &body)
}

fn subscribe_on(stream: &mut TcpStream, topic: &str, packet_id: u16) -> Result<()> {
    let mut body = Vec::new();
    body.extend_from_slice(&packet_id.to_be_bytes());
    body.extend_from_slice(&mqtt_string(topic));
    body.push(0); // requested QoS 0
    write_packet(stream, 0x82, &body)
}

fn ping_on(stream: &mut TcpStream) -> Result<()> {
    write_packet(stream, 0xc0, &[])?;
    let (header, _) = read_packet(stream)?;
    if header & 0xf0 != 0xd0 {
        return Err("MQTT_PINGRESP_INVALID".into());
    }
    Ok(())
}

fn disconnect_on(stream: &mut TcpStream) {
    let _ = write_packet(stream, 0xe0, &[]);
}

fn parse_publish(header: u8, body: &[u8]) -> Result<(String, Vec<u8>, Option<u16>)> {
    if body.len() < 2 {
        return Err("MQTT_PUBLISH_INVALID".into());
    }
    let tlen = u16::from_be_bytes([body[0], body[1]]) as usize;
    if body.len() < 2 + tlen {
        return Err("MQTT_PUBLISH_INVALID".into());
    }
    let topic = String::from_utf8_lossy(&body[2..2 + tlen]).to_string();
    let qos = (header >> 1) & 0x03;
    let mut idx = 2 + tlen;
    let packet_id = if qos > 0 {
        if body.len() < idx + 2 {
            return Err("MQTT_PUBLISH_INVALID".into());
        }
        let id = u16::from_be_bytes([body[idx], body[idx + 1]]);
        idx += 2;
        Some(id)
    } else {
        None
    };
    Ok((topic, body[idx..].to_vec(), packet_id))
}

/// One-shot publish to the configured (or supplied) broker.
fn publish_to(
    host: &str,
    port: u16,
    topic: &str,
    payload: &[u8],
    client_id: &str,
) -> Result<usize> {
    let mut stream = connect(host, port, client_id, Duration::from_secs(5))?;
    let res = publish_on(&mut stream, topic, payload);
    if res.is_ok() {
        let _ = ping_on(&mut stream);
    }
    disconnect_on(&mut stream);
    res?;
    Ok(payload.len())
}

fn client_id() -> String {
    format!("damar-simbion-{}", hex_bytes(&random_bytes(4)))
}

fn status() -> Value {
    let cfg = load_config();
    json!({
        "schema": 1,
        "bridge": "mqtt",
        "protocol": "MQTT 3.1.1",
        "config_path": config_path().to_string_lossy(),
        "host": cfg["host"],
        "port": cfg["port"],
        "topic": cfg["topic"],
        "published": cfg["published"],
        "received": cfg["received"],
        "log": cfg["log"],
        "updated_ms": cfg["updated_ms"],
        "verified": true,
    })
}

fn config(a: &Value) -> Result<Value> {
    let mut cfg = load_config();
    if let Some(host) = a["host"].as_str() {
        if !valid_host(host) {
            return Err("INVALID_HOST".into());
        }
        cfg["host"] = json!(host);
    }
    if let Some(port) = a["port"].as_u64() {
        if !(1..=65535).contains(&port) {
            return Err("INVALID_PORT".into());
        }
        cfg["port"] = json!(port);
    }
    if let Some(topic) = a["topic"].as_str() {
        if !valid_topic(topic) {
            return Err("INVALID_TOPIC".into());
        }
        cfg["topic"] = json!(topic);
    }
    cfg["updated_ms"] = json!(now_ms());
    save_config(&cfg)?;
    Ok(json!({
        "verified": true,
        "persisted": true,
        "config_path": config_path().to_string_lossy(),
        "host": cfg["host"],
        "port": cfg["port"],
        "topic": cfg["topic"],
    }))
}

fn publish(a: &Value) -> Result<Value> {
    let mut cfg = load_config();
    let host = a["host"].as_str().unwrap_or(cfg["host"].as_str().unwrap_or(DEFAULT_HOST)).to_string();
    if !valid_host(&host) {
        return Err("INVALID_HOST".into());
    }
    let port = a["port"].as_u64().unwrap_or(
        cfg["port"].as_u64().unwrap_or(DEFAULT_PORT as u64),
    );
    if !(1..=65535).contains(&port) {
        return Err("INVALID_PORT".into());
    }
    let topic = a["topic"].as_str().unwrap_or(cfg["topic"].as_str().unwrap_or(DEFAULT_TOPIC)).to_string();
    if !valid_topic(&topic) {
        return Err("INVALID_TOPIC".into());
    }
    let payload = match &a["payload"] {
        Value::String(s) => s.clone(),
        Value::Null => match a["message"].as_str() {
            Some(s) => s.to_string(),
            None => {
                if let Some(data) = a.get("data") {
                    data.to_string()
                } else {
                    return Err("PAYLOAD_REQUIRED".into());
                }
            }
        },
        other => other.to_string(),
    };
    if payload.len() > MAX_PAYLOAD {
        return Err("PAYLOAD_TOO_LARGE".into());
    }
    let cid = a["client_id"].as_str().unwrap_or(DEFAULT_TOPIC).to_string();
    let cid = if cid == DEFAULT_TOPIC { client_id() } else { cid };
    let outcome = publish_to(&host, port as u16, &topic, payload.as_bytes(), &cid);
    let ok = outcome.is_ok();
    append_log(&mut cfg, json!({
        "at_ms": now_ms(), "op": "publish", "host": host, "port": port,
        "topic": topic, "bytes": payload.len(), "ok": ok,
        "error": outcome.as_ref().err().cloned().unwrap_or_default(),
    }));
    if ok {
        cfg["published"] = json!(cfg["published"].as_u64().unwrap_or(0) + 1);
    }
    cfg["updated_ms"] = json!(now_ms());
    save_config(&cfg)?;
    let _ = hostgraph::add_event("robotics.publish", &topic, &json!({
        "ok": ok, "bytes": payload.len(),
        "error": outcome.as_ref().err().cloned().unwrap_or_default(),
    }));
    match outcome {
        Ok(bytes) => Ok(json!({
            "verified": true, "published": true, "bytes": bytes,
            "host": host, "port": port, "topic": topic,
            "at_ms": now_ms(),
        })),
        Err(error) => Ok(json!({
            "verified": false, "published": false,
            "host": host, "port": port, "topic": topic, "error": error,
            "at_ms": now_ms(),
        })),
    }
}

/// Publish a compact host snapshot (HostGraph timeline + Simbion health) as
/// the bridge payload of the robotics/IoT integration.
fn bridge(a: &Value) -> Result<Value> {
    let now = now_ms() as i64;
    let summary = hostgraph::summary();
    let events = hostgraph::events_between(now - 300_000, now, None, 20);
    let health = super::self_check();
    let payload = json!({
        "schema": 1,
        "kind": "damar-robotics-bridge",
        "at_ms": now,
        "version": health["version"],
        "mode": health["mode"],
        "capabilities": health["capabilities"],
        "graph": {
            "nodes": summary["nodes"],
            "edges": summary["edges"],
            "events": summary["events"],
            "procedures": summary["procedures"],
        },
        "recent_events": events,
    });
    let mut req = a.clone();
    req["payload"] = payload;
    if req["topic"].as_str().is_none() {
        req["topic"] = load_config()["topic"].clone();
    }
    publish(&req)
}

fn subscribe(a: &Value) -> Result<Value> {
    let mut cfg = load_config();
    let host = a["host"].as_str().unwrap_or(cfg["host"].as_str().unwrap_or(DEFAULT_HOST)).to_string();
    if !valid_host(&host) {
        return Err("INVALID_HOST".into());
    }
    let port = a["port"].as_u64().unwrap_or(
        cfg["port"].as_u64().unwrap_or(DEFAULT_PORT as u64),
    );
    if !(1..=65535).contains(&port) {
        return Err("INVALID_PORT".into());
    }
    let topic = a["topic"].as_str().unwrap_or(cfg["topic"].as_str().unwrap_or(DEFAULT_TOPIC)).to_string();
    if !valid_topic(&topic) {
        return Err("INVALID_TOPIC".into());
    }
    let timeout_ms = a["timeout_ms"].as_u64().unwrap_or(3_000).clamp(200, 30_000);
    let want = a["count"].as_u64().unwrap_or(1).clamp(1, 20) as usize;
    let started = Instant::now();
    let mut stream = connect(&host, port as u16, &client_id(), Duration::from_millis(timeout_ms))?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));
    subscribe_on(&mut stream, &topic, 1)?;
    let mut messages: Vec<Value> = Vec::new();
    while messages.len() < want && started.elapsed().as_millis() < timeout_ms as u128 {
        match read_packet(&mut stream) {
            Ok((header, body)) => {
                let kind = header & 0xf0;
                if kind == 0x30 {
                    if let Ok((msg_topic, payload, packet_id)) = parse_publish(header, &body) {
                        if let Some(pid) = packet_id {
                            let _ = write_packet(&mut stream, 0x40, &pid.to_be_bytes());
                        }
                        messages.push(json!({
                            "topic": msg_topic,
                            "payload": String::from_utf8_lossy(&payload),
                            "bytes": payload.len(),
                            "at_ms": now_ms(),
                        }));
                    }
                }
            }
            Err(e) => {
                // Read timeout simply ends this bounded listen window.
                if e.contains("10060") || e.to_lowercase().contains("timed out") {
                    continue;
                }
                break;
            }
        }
    }
    disconnect_on(&mut stream);
    append_log(&mut cfg, json!({
        "at_ms": now_ms(), "op": "subscribe", "host": host, "port": port,
        "topic": topic, "messages": messages.len(), "ok": true,
    }));
    if !messages.is_empty() {
        cfg["received"] = json!(cfg["received"].as_u64().unwrap_or(0) + messages.len() as u64);
    }
    cfg["updated_ms"] = json!(now_ms());
    save_config(&cfg)?;
    let _ = hostgraph::add_event("robotics.subscribe", &topic, &json!({
        "messages": messages.len(),
    }));
    Ok(json!({
        "verified": true,
        "host": host, "port": port, "topic": topic,
        "count": messages.len(),
        "messages": messages,
        "timeout_ms": timeout_ms,
        "at_ms": now_ms(),
    }))
}

/// `simbion.robotics` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "config" => config(a),
        "publish" => publish(a),
        "bridge" => bridge(a),
        "subscribe" => subscribe(a),
        _ => Ok(status()),
    }
}

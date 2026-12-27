//! One in-flight move, one consumer, no retransmission after a claim.
//! Viewer IDs are valid for a single active session only.
use super::*;
use std::sync::mpsc::{sync_channel, SyncSender};
struct Move {
    packet: Value,
    born: Instant,
    epoch: u64,
    v5: u64,
    mode: &'static str,
    delivered: bool,
    tx: SyncSender<Value>,
}
static PENDING: Mutex<Option<Move>> = Mutex::new(None);
fn authorized(p: &Move) -> bool {
    state().is_ok_and(|s| s.epoch == p.epoch && s.mode == "live" && allowed(&s, "globe"))
        && p.mode != "read-only"
        && authority_mode() == p.mode
        && cognition_v5::guard(&data_dir(), Some(p.v5)).is_ok()
        && p.born.elapsed() < Duration::from_secs(10)
}
pub(super) fn relay(a: &Value) -> Result<Value> {
    let mut slot = PENDING.lock().map_err(|_| "CAMERA_BUSY")?;
    let Some(p) = slot.as_mut() else {
        return Ok(json!({"active":null}));
    };
    if !authorized(p) {
        let _ = p.tx.try_send(json!({"status":"CANCELLED"}));
        *slot = None;
        return Ok(json!({"active":null}));
    }
    match a["op"].as_str() {
        Some("claim") => {
            let active = p.packet["id"].clone();
            if p.delivered {
                return Ok(json!({"active":active}));
            }
            p.delivered = true;
            Ok(json!({"active":active,"command":p.packet}))
        }
        Some("ack") if p.delivered && a["id"] == p.packet["id"] => {
            if a.to_string().len() > 2048 {
                return Err("ACK_LIMIT".into());
            }
            p.tx.try_send(a.clone()).map_err(|_| "STALE_ACK")?;
            *slot = None;
            Ok(json!({"accepted":true}))
        }
        _ => Err("UNEXPECTED_ACK".into()),
    }
}
fn finite(v: &Value, key: &str) -> Result<f64> {
    v[key]
        .as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| "MISSING_FIELD".into())
}
fn pose(v: &Value) -> Result<Value> {
    let (x, y, h) = (finite(v, "lng")?, finite(v, "lat")?, finite(v, "height")?);
    if x.abs() > 180.0 || y.abs() > 90.0 || !(1.0..1e8).contains(&h) {
        return Err("BAD_CAMERA".into());
    }
    Ok(json!({"lng":x,"lat":y,"height":h}))
}
fn matches(a: &Value, x: f64, y: f64, h: f64) -> bool {
    finite(a, "lng").is_ok_and(|v| (v - x).abs() < 0.02)
        && finite(a, "lat").is_ok_and(|v| (v - y).abs() < 0.02)
        && finite(a, "height").is_ok_and(|v| (v - h).abs() < h * 0.02)
}
pub(super) fn run(a: &Value) -> Result<Value> {
    let city = a["value"].as_str().ok_or("CITY")?;
    let (x, y, h) = match city {
        "semarang" => (110.4203, -6.9667, 120000.0),
        "jakarta" => (106.8456, -6.2088, 30000.0),
        _ => return Err("UNSUPPORTED_CITY".into()),
    };
    let s = state()?.clone();
    if !allowed(&s, "globe") {
        return Err("EXCLUDED_OR_OFF".into());
    }
    if s.mode == "shadow" {
        return Ok(json!({"receipt":{"verified":null,"status":"SIMULATED","scope":"camera_plan"}}));
    }
    let v5 = cognition_v5::guard(&data_dir(), None)?;
    let id = format!(
        "cam-{}",
        hash(
            json!([life().0, s.epoch, city, a["id"]])
                .to_string()
                .as_bytes()
        )
    );
    if let Some(old) = s.recent.iter().find(|v| v["id"] == id) {
        return Ok(json!({"id":id,"receipt":old,"dispatched":false}));
    }
    let last = s.recent.iter().rev().find(|r| r["scope"] == "camera");
    let prior = if city == "jakarta" {
        let r = last
            .filter(|r| r["city"] == "semarang" && r["verified"] == true)
            .ok_or("FOCUS_SEMARANG_FIRST")?;
        r["viewer"].as_str().ok_or("VIEWER")?
    } else {
        ""
    };
    let weather = if city == "semarang" {
        crate::self_model::query(&json!({"kind":"cuaca","place":"Semarang"}))
            .unwrap_or_else(|_| json!({"ok":false,"status":"UNKNOWN"}))
    } else {
        Value::Null
    };
    let packet = json!({"id":id,"viewer":prior,"lng":x,"lat":y,"height":h,"city":city});
    let (tx, rx) = sync_channel(1);
    let mut p = PENDING.lock().map_err(|_| "CAMERA_BUSY")?;
    if p.is_some() {
        return Err("CAMERA_BUSY".into());
    }
    let intent = Move {
        packet,
        born: Instant::now(),
        epoch: s.epoch,
        v5,
        mode: authority_mode(),
        delivered: false,
        tx,
    };
    if !authorized(&intent) {
        return Err("CANCELLED".into());
    }
    {
        let mut cur = state()?;
        if cur.recent.iter().any(|v| v["id"] == id) {
            return Err("ALREADY_DISPATCHED".into());
        }
        if cur.recent.len() >= 64 {
            return Err("SESSION_HISTORY_FULL".into());
        }
        cur.recent
            .push(json!({"id":id,"scope":"camera","city":city,"status":"PLANNED","verified":null}));
    }
    *p = Some(intent);
    drop(p);
    let start = Instant::now();
    let reply = loop {
        if let Ok(msg) = rx.recv_timeout(Duration::from_millis(20)) {
            break msg;
        }
        let mut slot = PENDING.lock().map_err(|_| "CAMERA_BUSY")?;
        if slot
            .as_ref()
            .is_some_and(|p| p.packet["id"] == id && !authorized(p))
        {
            *slot = None;
            break json!({"status":if start.elapsed().as_secs()>=10{"DISCONNECTED"}else{"CANCELLED"}});
        }
        if start.elapsed().as_secs() > 11 {
            break json!({"status":"UNKNOWN"});
        }
    };
    let viewer = reply["viewer"]
        .as_str()
        .filter(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()));
    let before = pose(&reply["before"]).ok();
    let after = pose(&reply["after"]).ok();
    let mut status = match reply["status"].as_str() {
        Some("CANCELLED") => "CANCELLED",
        Some("DISCONNECTED") => "DISCONNECTED",
        Some("STALE") => "STALE",
        Some("OBSERVED") if viewer.is_some() && before.is_some() && after.is_some() => {
            if matches(&reply["after"], x, y, h)
                && (prior.is_empty()
                    || viewer == Some(prior)
                        && matches(&reply["before"], 110.4203, -6.9667, 120000.0)
                        && finite(&reply["before"], "height")? > h)
            {
                "VERIFIED"
            } else {
                "MISMATCH"
            }
        }
        _ => "UNKNOWN",
    };
    let mut cur = state()?;
    if cur.epoch != s.epoch || cognition_v5::guard(&data_dir(), Some(v5)).is_err() {
        status = "CANCELLED"
    }
    let verified = match status {
        "VERIFIED" => Some(true),
        "MISMATCH" => Some(false),
        _ => None,
    };
    let seq = cur.seq.checked_add(1).ok_or("OVERFLOW")?;
    cur.cursor.advance(seq)?;
    cur.seq = seq;
    let r = json!({"id":id,"scope":"camera","city":city,"viewer":viewer,"before":before,"after":after,"seq":cur.seq,
        "observed_ms":now_ms(),"status":status,"verified":verified,"weather_verified":weather["ok"],"retry":false});
    if let Some(row) = cur.recent.iter_mut().find(|v| v["id"] == id) {
        *row = r.clone()
    }
    drop(cur);
    Ok(
        json!({"id":id,"receipt":r,"weather":weather,"task_verified":verified==Some(true)&&(city!="semarang"||weather["ok"]==true)}),
    )
}

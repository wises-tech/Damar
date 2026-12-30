//! Auto-wire: every application that shows a window gets its UI Automation
//! tree inventoried once (keyed by app id), so a newly installed program is
//! wired automatically the first time its window appears — no API, no config.
use super::*;

pub(crate) fn base_name(exe: &str) -> String {
    exe.rsplit(['\\', '/'])
        .next()
        .unwrap_or(exe)
        .trim_matches('"')
        .to_ascii_lowercase()
}

fn ui_node_id(app_id: &str) -> String {
    let h = app_id.strip_prefix("app:").unwrap_or(app_id);
    format!("ui:{h}")
}

pub(crate) fn wired(app_id: &str) -> bool {
    hostgraph::find(&ui_node_id(app_id)).is_some()
}

fn wired_for(app_id: &str, hwnd_hex: &str) -> bool {
    hostgraph::find(&ui_node_id(app_id))
        .is_some_and(|n| n["data"]["hwnd"].as_str() == Some(hwnd_hex))
}

fn inventory(hwnd_hex: &str) -> Result<Value> {
    #[cfg(windows)]
    {
        let req = json!({"op": "inventory", "hwnd": hwnd_hex, "limit": 120});
        let out = ps_run(
            "cu_act.ps1",
            include_str!("cu_act.ps1"),
            req.to_string().as_bytes(),
            Duration::from_secs(20),
        )?;
        let line = out.lines().last().unwrap_or("").trim();
        let v: Value = serde_json::from_str(line).map_err(|_| "WIRE_BAD_OUTPUT")?;
        if v.get("error").is_some() {
            return Err(format!("WIRE_{}", v["error"].as_str().unwrap_or("ERROR")));
        }
        Ok(v)
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd_hex;
        Err("UIA_UNSUPPORTED".into())
    }
}

/// Inventory one window and store the UI map under `ui:<app-hash>`.
pub(crate) fn wire_window(hwnd_hex: &str, app_id: &str) -> Result<Value> {
    let inv = inventory(hwnd_hex)?;
    let elements = inv["elements"].as_array().cloned().unwrap_or_default();
    let count = elements.len();
    let window = inv["window"].clone();
    if count == 0 {
        return Err("WIRE_EMPTY_TREE".into());
    }
    let data = json!({
        "app": app_id, "hwnd": hwnd_hex, "window": window,
        "count": count, "elements": elements, "wired_ms": now_ms(),
        "via": "uia-inventory"
    });
    hostgraph::put_node(&ui_node_id(app_id), "ui", &format!("UI {app_id}"), &data)?;
    Ok(json!({"app": app_id, "window": window, "elements": count, "verified": true}))
}

/// One auto-wire pass over the current discovery snapshot. A few windows are
/// inventoried per pass so the 1 Hz discovery loop stays cheap; the next pass
/// picks up the rest, and newly installed applications join on first launch.
pub(crate) fn pass() -> Value {
    let snap = host::snapshot();
    let apps = snap["apps"].as_array().cloned().unwrap_or_default();
    let procs = snap["processes"].as_array().cloned().unwrap_or_default();
    let windows = snap["windows"].as_array().cloned().unwrap_or_default();
    let mut wired_now = Vec::new();
    let mut skipped = Vec::new();
    let mut attempts = 0usize;
    for w in windows.iter() {
        let Some(id) = w["id"].as_str() else { continue };
        let Some(hex) = id.strip_prefix("window:") else { continue };
        let Some(pid) = w["pid"].as_u64() else { continue };
        let exe = procs
            .iter()
            .find(|p| p["pid"].as_u64() == Some(pid))
            .and_then(|p| p["exe"].as_str())
            .unwrap_or("");
        let title = w["title"].as_str().unwrap_or("");
        let Some(app_id) = hostgraph::match_app(&apps, exe, title) else {
            continue;
        };
        if wired_for(&app_id, hex) {
            continue;
        }
        if attempts >= 4 {
            skipped.push(json!({"app": &app_id, "reason": "deferred-next-pass"}));
            continue;
        }
        attempts += 1;
        match wire_window(hex, &app_id) {
            Ok(v) => wired_now.push(json!({
                "app": &app_id, "hwnd": hex, "elements": v["elements"],
                "window": v["window"]
            })),
            Err(e) => skipped.push(json!({"app": &app_id, "hwnd": hex, "reason": e})),
        }
    }
    json!({
        "wired": wired_now, "count": wired_now.len(), "attempted": attempts,
        "deferred": skipped, "windows": windows.len(), "apps": apps.len()
    })
}

/// Background loop: every 10 s, wire any app window that has no UI map yet.
pub(crate) fn spawn() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(10));
        let _ = pass();
    });
}

/// Resolve the app node for a window handle from the live snapshot (pid ->
/// process exe -> installed app with the same basename).
fn derive_app_for_hwnd(hwnd: &str) -> Option<String> {
    let snap = host::snapshot();
    let wid = format!("window:{hwnd}");
    let pid = snap["windows"]
        .as_array()?
        .iter()
        .find(|w| w["id"].as_str() == Some(wid.as_str()))?["pid"]
        .as_u64()?;
    let exe = snap["processes"]
        .as_array()?
        .iter()
        .find(|p| p["pid"].as_u64() == Some(pid))?["exe"]
        .as_str()?
        .to_ascii_lowercase();
    snap["apps"]
        .as_array()?
        .iter()
        .find(|a| a["exe"].as_str().is_some_and(|e| base_name(e) == exe))
        .and_then(|a| a["id"].as_str())
        .map(String::from)
}

/// `simbion.wire` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "scan" => Ok(pass()),
        "wire" => {
            let raw = a["hwnd"].as_str().ok_or("HWND_REQUIRED")?;
            let hwnd = raw.trim().trim_start_matches("0x").trim_start_matches("0X").to_string();
            if hwnd.is_empty() || !hwnd.chars().all(|c| c.is_ascii_hexdigit()) {
                return Err("BAD_HWND".into());
            }
            let app = match a["target"].as_str() {
                Some(t) => t.to_string(),
                None => derive_app_for_hwnd(&hwnd).ok_or("TARGET_REQUIRED")?,
            };
            wire_window(&hwnd, &app)
        }
        _ => {
            let rows: Vec<Value> = hostgraph::nodes(Some("ui"), 200)
                .iter()
                .map(|n| {
                    json!({
                        "app": n["data"]["app"], "elements": n["data"]["count"],
                        "wired_ms": n["data"]["wired_ms"], "window": n["data"]["window"]
                    })
                })
                .collect();
            Ok(json!({"wired": rows, "count": rows.len()}))
        }
    }
}

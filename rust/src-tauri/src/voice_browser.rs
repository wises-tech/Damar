use super::*;

// The skip button must remain reachable while a normal browser command waits
// for the page. Never hold the panel mutex over a page wait in this lane.
type View = tauri::Webview<tauri::Wry>;
static CURRENT: Mutex<Option<View>> = Mutex::new(None);
pub(super) fn sync(p: &BrowserPanel) {
    if let Ok(mut current) = CURRENT.lock() {
        *current = if p.takeover {
            None
        } else {
            active_wv(p).ok().cloned()
        };
    }
}


/// Trusted input for the YouTube skip button. Synthetic DOM clicks, pointer
/// events, Enter, and player.skipAd() all failed to end a real ad (seg403:
/// clicked true, ad stayed true) because YouTube only honors trusted input.
/// CDP Input.dispatchMouseEvent at the button's real center is the same
/// trusted path a physical click takes. This only presses the Lewati button
/// YouTube itself offers; no ad blocking or network manipulation.
#[cfg(target_os = "windows")]
fn cdp_click(wv: &View, x: f64, y: f64) -> Result<(), String> {
    use std::sync::mpsc;
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    let events: Vec<String> = [
        ("mouseMoved", "none", 0),
        ("mousePressed", "left", 1),
        ("mouseReleased", "left", 0),
    ].iter().map(|(kind, button, buttons)| {
        json!({"type": kind, "x": x, "y": y, "button": button,
               "buttons": buttons, "clickCount": 1}).to_string()
    }).collect();
    let issued = wv.with_webview(move |platform| unsafe {
        let core = match platform.controller().CoreWebView2() {
            Ok(c) => c,
            Err(e) => { let _ = tx.send(Err(format!("CDP_CORE:{e}"))); return; }
        };
        let method: Vec<u16> = "Input.dispatchMouseEvent".encode_utf16().chain([0]).collect();
        for params in &events {
            let wide: Vec<u16> = params.encode_utf16().chain([0]).collect();
            let tx2 = tx.clone();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |result: windows_core::Result<()>, json: String| {
                    let _ = tx2.send(result.map(|_| json).map_err(|e| format!("CDP:{e}")));
                    Ok(())
                },
            ));
            if let Err(e) = core.CallDevToolsProtocolMethod(
                windows_core::PCWSTR(method.as_ptr()),
                windows_core::PCWSTR(wide.as_ptr()),
                &handler,
            ) {
                let _ = tx.send(Err(format!("CDP_CALL:{e}")));
                return;
            }
        }
    });
    if let Err(e) = issued { return Err(format!("CDP_WITH_WEBVIEW:{e}")); }
    for _ in 0..3 {
        match rx.recv_timeout(Duration::from_millis(2000)) {
            Ok(Ok(_)) => {}
            Ok(Err(e)) => return Err(e),
            Err(_) => return Err("CDP_TIMEOUT".into()),
        }
    }
    Ok(())
}
#[cfg(not(target_os = "windows"))]
fn cdp_click(_wv: &View, _x: f64, _y: f64) -> Result<(), String> {
    Err("CDP_UNSUPPORTED_PLATFORM".into())
}

fn fresh(deadline: u64) -> Result<(), String> {
    damar_core::check_voice_deadline()?;
    if now_ms() >= deadline {
        return Err("VOICE_STALE".into());
    }
    Ok(())
}

pub(super) fn run(app: &tauri::AppHandle, args: &Value) -> Result<Value, String> {
    let start = Instant::now();
    let action = args["action"].as_str().ok_or("VOICE_ACTION")?;
    let deadline = args["expiresAt"].as_u64().ok_or("VOICE_STALE")?;
    fresh(deadline)?;
    let mut query = String::new();
    let wv = if action == "skip" {
        // The skip button only receives trusted input while the WebView is
        // actually shown; force the panel visible like other media commands.
        let mut p = browser_lock();
        fresh(deadline)?;
        if p.takeover {
            return Err("BROWSER_OWNER_TAKEOVER".into());
        }
        p.visible = true;
        p.voice_override = true;
        if !p.rect_set { p.rect_set = true; }
        apply_geometry(&p);
        let view = active_wv(&p)?.clone();
        if let Ok(mut current) = CURRENT.lock() {
            *current = Some(view.clone());
        }
        view
    } else {
        let mut p = browser_lock();
        fresh(deadline)?;
        if p.takeover {
            return Err("BROWSER_OWNER_TAKEOVER".into());
        }
        if let Some(url) = args["url"].as_str() {
            let parsed = tauri::Url::parse(url).map_err(|_| "URL_INVALID")?;
            if parsed.origin().ascii_serialization() != "https://www.youtube.com"
                || !matches!(parsed.path(), "/" | "/results")
            {
                return Err("URL_INVALID".into());
            }
            query = parsed
                .query_pairs()
                .find(|(k, _)| k == "search_query")
                .map(|(_, v)| v.into_owned())
                .unwrap_or_default();
            // Preserve any unrelated tab, and never request a Presence workspace switch.
            if p.tabs.get(p.active).is_some_and(|t| {
                t.url.starts_with("https://www.youtube.com/") && p.webviews.contains_key(&t.id)
            }) {
                navigate_active(&mut p, url)?;
            } else {
                let id = format!("tab-{}", p.next_id);
                p.next_id += 1;
                let index = p.tabs.len();
                p.tabs.push(BrowserTab {
                    id,
                    url: url.into(),
                    title: String::new(),
                });
                if let Err(err) = ensure_webview(app, &mut p, index) {
                    p.tabs.pop();
                    return Err(err);
                }
                p.active = index;
            }
            apply_geometry(&p);
            save_panel(&p);
            if matches!(action, "search" | "youtube") {
                // Navigation was issued, network loading is asynchronous.
                return Ok(
                    json!({"ok":true,"navigationStarted":true,"elapsedMs":start.elapsed().as_millis()}),
                );
            }
        }
        // A direct voice media command is an explicit order to watch: show
        // the panel now instead of waiting for the renderer to consume the
        // pending workspace switch after the turn, otherwise YouTube never
        // renders results inside the hidden WebView.
        p.visible = true;
        // Explicit media order from another workspace or Orb/Notch surface:
        // surface_full is false there and apply_geometry would keep the
        // WebView hidden, so YouTube never renders and play times out.
        p.voice_override = true;
        if !p.rect_set { p.rect_set = true; }
        apply_geometry(&p);
        let view = active_wv(&p)?.clone();
        if let Ok(mut current) = CURRENT.lock() {
            *current = Some(view.clone());
        }
        view
    };
    let eval = |op: &str| -> Result<Value, String> {
        fresh(deadline)?;
        if !CURRENT
            .lock()
            .map_err(|_| "BROWSER_BUSY")?
            .as_ref()
            .is_some_and(|v| v.label() == wv.label())
        {
            return Err("VOICE_TARGET_CHANGED".into());
        }
        let req = json!({"action":op,"query":query,"expiresAt":deadline});
        let js = format!("{}({})", include_str!("voice_browser.js"), req);
        let wait = if op.starts_with("skip") { 450 } else { 850 };
        browser_eval(&wv, js, wait.min(deadline.saturating_sub(now_ms()).max(1)))
    };
    let mut op = match action {
        "search-play" => "first",
        "skip" => "skip-locate",
        other => other,
    };
    let mut first_time = None;
    let mut tried_play = false;
    loop {
        let mut result = match eval(op) {
            Ok(r) => r,
            // A slow first eval after navigation or restart is not a failed
            // command. Poll status instead of repeating a click.
            Err(e) if e == "EVAL_TIMEOUT" && now_ms() + 130 < deadline => {
                if op == "first" { op = "status"; }
                std::thread::sleep(Duration::from_millis(120));
                continue;
            }
            Err(e) => return Err(e),
        };
        if result["selected"] == true {
            op = "status";
            std::thread::sleep(Duration::from_millis(180));
            continue;
        }
        if matches!(op, "status" | "play") {
            if result["ok"] == true {
                let time = result["time"].as_f64().unwrap_or(0.);
                if time > *first_time.get_or_insert(time) + 0.05
                    || (time > 0.25 && result["paused"] == false && result["readyState"].as_u64().unwrap_or(0) >= 2)
                {
                    return Ok(result);
                }
            }
            if op == "play" {
                tried_play = true;
            }
            op = if result["time"].is_number() && result["ok"] != true && !tried_play {
                "play"
            } else {
                "status"
            };
        } else if op == "skip-locate" && result["code"] == "NO_SKIP_BUTTON" && result["adBefore"] == true && now_ms() + 300 < deadline {
            // The skip button appears a few seconds into the ad; keep
            // polling within the direct deadline instead of giving up.
            std::thread::sleep(Duration::from_millis(250));
            continue;
        } else if op == "skip-locate" && result["code"] == "SKIP_LOCATED" {
            let x = result["x"].as_f64().unwrap_or(0.0);
            let y = result["y"].as_f64().unwrap_or(0.0);
            let time_before = result["time"].clone();
            let (method, clicked, cdp_error) = match cdp_click(&wv, x, y) {
                Ok(()) => ("cdp-input", true, Value::Null),
                Err(e) => ("cdp-failed", false, json!(e)),
            };
            let mut after = json!({"ad": true, "time": time_before});
            if clicked {
                let verify_deadline = (now_ms() + 3500).min(deadline);
                while now_ms() < verify_deadline {
                    std::thread::sleep(Duration::from_millis(180));
                    after = eval("ad-status")?;
                    if after["ad"] == false { break; }
                }
            }
            let verified = clicked && after["ad"] == false;
            return Ok(json!({"ok":verified,"clicked":clicked,"method":method,
                "adBefore":true,"adAfter":after["ad"],"ad":after["ad"],"verified":verified,
                "code":if verified { Value::Null } else { json!("SKIP_UNVERIFIED") },
                "x":x,"y":y,"rect":result["rect"],"viewport":result["viewport"],
                "devicePixelRatio":result["devicePixelRatio"],
                "currentTime":after["time"],"timeBefore":time_before,
                "cdpError":cdp_error,
                "buttonClass":result["buttonClass"],"buttonText":result["buttonText"],
                "elapsedMs":start.elapsed().as_millis()}));
        } else if op == "skip" && result["clicked"] == true {
            let ad_before = result["adBefore"] == true;
            let mut after = result.clone();
            let verify_deadline = (now_ms() + 3500).min(deadline);
            while now_ms() < verify_deadline {
                std::thread::sleep(Duration::from_millis(180));
                after = eval("ad-status")?;
                if after["ad"] == false { break; }
            }
            let verified = ad_before && after["ad"] == false;
            return Ok(json!({"ok":verified,"clicked":true,"adBefore":ad_before,
                "adAfter":after["ad"],"ad":after["ad"],"verified":verified,
                "code":if verified { Value::Null } else { json!("SKIP_UNVERIFIED") },
                "buttonClass":result["buttonClass"],"buttonText":result["buttonText"],
                "elapsedMs":start.elapsed().as_millis()}));
        } else if result["ok"] == true
            || !matches!(op, "first" | "youtube" | "search" | "seek-forward" | "seek-back")
        {
            if result.is_object() {
                result["elapsedMs"] = json!(start.elapsed().as_millis());
            }
            return Ok(result);
        }
        // Poll for readiness only. Never retry a timed-out click.
        if now_ms() + 130 >= deadline {
            return Err("VOICE_ACTION_UNCONFIRMED".into());
        }
        std::thread::sleep(Duration::from_millis(120));
    }
}

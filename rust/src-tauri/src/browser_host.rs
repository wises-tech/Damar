use super::*;
use serde_json::{json, Value};
use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::webview::PageLoadEvent;
#[path = "voice_browser.rs"]
mod voice_browser;

const TABS_FILE: &str = "browser-tabs.json";
const PROFILE_DIR: &str = "browser-profile/damar";

static BROWSER_APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static BROWSER_LIVE: OnceLock<Mutex<HashMap<String, LiveMeta>>> = OnceLock::new();
static BROWSER_IO: Mutex<()> = Mutex::new(());
static BROWSER_MUTED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Default)]
struct LiveMeta {
    url: String,
    title: String,
    loading: bool,
    updated_ms: u64,
}

struct BrowserTab {
    id: String,
    url: String,
    title: String,
}

struct BrowserPanel {
    webviews: HashMap<String, tauri::Webview<tauri::Wry>>,
    tabs: Vec<BrowserTab>,
    /// Tabs (id/url/title) restored from browser-tabs.json at startup.
    /// Per-tab back/forward history is NOT restored: WebViews are
    /// recreated at the saved current URL.
    restored_tabs: usize,
    active: usize,
    next_id: u64,
    takeover: bool,
    muted: bool,
    rect: (f64, f64, f64, f64),
    rect_set: bool,
    visible: bool,
    panel_closed: bool,
    surface_full: bool,
    voice_override: bool,
    last_error: String,
}

fn live() -> &'static Mutex<HashMap<String, LiveMeta>> {
    BROWSER_LIVE.get_or_init(|| Mutex::new(HashMap::new()))
}
fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64).unwrap_or(0)
}
fn tabs_path() -> PathBuf { data_dir().join(TABS_FILE) }
fn profile_dir() -> PathBuf { data_dir().join(PROFILE_DIR) }

fn read_saved() -> Value {
    fs::read_to_string(tabs_path()).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({"tabs": [], "active": 0, "muted": false}))
}
fn saved_muted(saved: &Value) -> bool {
    saved["muted"].as_bool().unwrap_or(false)
}
fn saved_payload(tabs: &[BrowserTab], active: usize, muted: bool) -> Value {
    let rows: Vec<Value> = tabs.iter().map(|t| json!({
        "id": t.id, "url": t.url, "title": t.title
    })).collect();
    json!({"tabs": rows, "active": active, "muted": muted})
}
fn write_saved(tabs: &[BrowserTab], active: usize, muted: bool) {
    let _ = fs::create_dir_all(data_dir());
    let _ = fs::write(tabs_path(), saved_payload(tabs, active, muted).to_string());
}

fn load_tabs() -> (Vec<BrowserTab>, usize, u64, bool) {
    let _guard = BROWSER_IO.lock().ok();
    let saved = read_saved();
    let mut tabs = Vec::new();
    let mut next = 1u64;
    for (i, row) in saved["tabs"].as_array().into_iter().flatten().enumerate() {
        let raw_url = row["url"].as_str().unwrap_or("").to_string();
        if raw_url.is_empty() { continue; }
        let url = sanitize_saved_url(&raw_url);
        let id = row["id"].as_str().filter(|s| !s.is_empty()).map(str::to_string)
            .unwrap_or_else(|| format!("tab-{}", i + 1));
        if let Some(n) = id.strip_prefix("tab-").and_then(|s| s.parse::<u64>().ok()) {
            next = next.max(n + 1);
        }
        let title = if url != raw_url { String::new() } else { row["title"].as_str().unwrap_or("").to_string() };
        tabs.push(BrowserTab { id, url, title });
    }
    let active = saved["active"].as_u64().unwrap_or(0) as usize;
    let active = if active < tabs.len() { active } else { 0 };
    (tabs, active, next, saved_muted(&saved))
}

fn browser_lock() -> std::sync::MutexGuard<'static, BrowserPanel> {
    static B: OnceLock<Mutex<BrowserPanel>> = OnceLock::new();
    B.get_or_init(|| {
        let (tabs, active, next_id, muted) = load_tabs();
        BROWSER_MUTED.store(muted, Ordering::Release);
        let restored_tabs = tabs.len();
        Mutex::new(BrowserPanel {
            webviews: HashMap::new(), tabs, restored_tabs,
            active: active.min(usize::MAX.saturating_sub(1)),
            next_id, takeover: false, muted, rect: (140.0, 150.0, 820.0, 520.0),
            rect_set: false, visible: false, panel_closed: false, surface_full: true, voice_override: false, last_error: String::new(),
        })
    }).lock().unwrap_or_else(|e| e.into_inner())
}

fn live_record(label: &str, url: Option<&str>, title: Option<&str>, loading: Option<bool>) {
    let mut snapshot = LiveMeta::default();
    if let Ok(mut map) = live().lock() {
        let e = map.entry(label.to_string()).or_default();
        if let Some(u) = url { e.url = u.to_string(); snapshot.url = u.to_string(); }
        if let Some(t) = title { e.title = t.to_string(); snapshot.title = t.to_string(); }
        if let Some(l) = loading { e.loading = l; snapshot.loading = l; }
        e.updated_ms = now_ms();
        snapshot = e.clone();
    }
    let _guard = BROWSER_IO.lock().ok();
    let mut saved = read_saved();
    let mut changed = false;
    for row in saved["tabs"].as_array_mut().into_iter().flatten() {
        if row["id"].as_str() == Some(label) {
            if !snapshot.url.is_empty() { row["url"] = json!(snapshot.url); changed = true; }
            if !snapshot.title.is_empty() || title == Some("") { row["title"] = json!(snapshot.title); changed = true; }
        }
    }
    if changed { let _ = fs::create_dir_all(data_dir()); let _ = fs::write(tabs_path(), saved.to_string()); }
}

fn live_clear(label: &str) {
    if let Ok(mut map) = live().lock() { map.remove(label); }
}

/// Damar's own Core/Presence must never render inside the browser child
/// webview: the embedded page would recurse into the shell and drive
/// window/pointer state from inside the panel.
fn browser_url_refused(url: &str) -> bool {
    damar_core::browser_panel::is_self_target(url)
}

fn sanitize_saved_url(url: &str) -> String {
    if browser_url_refused(url) { "about:blank".to_string() } else { url.to_string() }
}

fn sync_from_live(p: &mut BrowserPanel) {
    let map = live().lock().ok().map(|g| g.clone()).unwrap_or_default();
    for tab in &mut p.tabs {
        if let Some(m) = map.get(&tab.id) {
            if !m.url.is_empty() { tab.url = sanitize_saved_url(&m.url); }
            if !m.title.is_empty() { tab.title = m.title.clone(); }
        }
    }
    if p.tabs.is_empty() { p.active = 0; } else if p.active >= p.tabs.len() { p.active = p.tabs.len() - 1; }
}

fn save_panel(p: &BrowserPanel) {
    let _guard = BROWSER_IO.lock().ok();
    write_saved(&p.tabs, p.active, p.muted);
}

fn apply_geometry(p: &BrowserPanel) {
    voice_browser::sync(p);
    let (x, y, w, h) = p.rect;
    let active_id = p.tabs.get(p.active).map(|t| t.id.as_str()).unwrap_or("");
    for (id, wv) in &p.webviews {
        let _ = wv.set_position(tauri::LogicalPosition::new(x, y));
        let _ = wv.set_size(tauri::LogicalSize::new(w.max(120.0), h.max(80.0)));
        if !p.panel_closed && p.visible && (p.surface_full || p.voice_override) && p.rect_set && id == active_id {
            let _ = wv.show();
        } else {
            let _ = wv.hide();
        }
    }
}

fn panel_visible(p: &BrowserPanel) -> bool {
    !p.panel_closed && p.visible && (p.surface_full || p.voice_override) && p.rect_set
}

fn close_panel_metadata(p: &mut BrowserPanel) {
    for tab in &p.tabs { live_clear(&tab.id); }
    p.panel_closed = true;
    p.active = if p.tabs.is_empty() { 0 } else { p.active.min(p.tabs.len() - 1) };
    p.takeover = false;
    p.visible = false;
    p.voice_override = false;
    p.last_error.clear();
}

fn state(p: &BrowserPanel) -> Value {
    let live_map = live().lock().ok().map(|g| g.clone()).unwrap_or_default();
    let active_tab = p.tabs.get(p.active);
    let active_live = active_tab.and_then(|t| live_map.get(&t.id));
    let url = active_live.map(|m| m.url.clone()).filter(|s| !s.is_empty())
        .or_else(|| active_tab.map(|t| t.url.clone())).unwrap_or_default();
    let title = active_live.map(|m| m.title.clone()).filter(|s| !s.is_empty())
        .or_else(|| active_tab.map(|t| t.title.clone())).unwrap_or_default();
    let open = active_tab.is_some_and(|t| p.webviews.contains_key(&t.id));
    let shown = panel_visible(p);
    let webview_state = if open { "live" } else if p.tabs.is_empty() { "none" } else { "released" };
    let panel_state = if p.panel_closed { "closed" } else if p.tabs.is_empty() { "empty" } else if shown { "visible" } else { "hidden" };
    let tabs: Vec<Value> = p.tabs.iter().enumerate().map(|(i, t)| {
        let m = live_map.get(&t.id);
        json!({"id": t.id, "url": m.map(|v| v.url.as_str()).filter(|u| !u.is_empty()).unwrap_or(&t.url),
            "title": m.map(|v| v.title.as_str()).filter(|s| !s.is_empty()).unwrap_or(&t.title),
            "active": i == p.active, "loading": m.map(|v| v.loading).unwrap_or(false)})
    }).collect();
    json!({"open": open, "liveViews": p.webviews.len(), "tabsCount": p.tabs.len(), "panelVisible": shown,
        "panelClosed": p.panel_closed, "panelState": panel_state, "webviewState": webview_state,
        "resumeAvailable": !p.tabs.is_empty(), "url": url, "title": title, "tabs": tabs, "active": p.active,
        "takeover": p.takeover, "remote": !p.takeover, "muted": p.muted, "identity": "Damar", "profile": "Damar",
        "profilePersistent": true, "profileIsolated": true,
        "session": if !open { "closed" } else if p.takeover { "owner-interactive" } else { "damar-remote" },
        "history": "per-tab", "historyScope": "current-url-per-tab-live",
        // Tab list + current URL per tab are restored from disk; the
        // back/forward stack inside each WebView is not.
        "tabsRestored": p.restored_tabs > 0, "restoredTabs": p.restored_tabs,
        "historyRestored": false,
        "historyRestoreLabel": "daftar tab dan URL aktif per tab dipulihkan dari disk; riwayat back/forward per tab tidak dipulihkan",
        "backgroundMedia": true, "selfTargetGuard": true,
        "visible": shown, "rectSet": p.rect_set,
        "lastError": p.last_error})
}

pub(super) fn init(app: &tauri::AppHandle) {
    let _ = BROWSER_APP.set(app.clone());
}

pub(super) fn set_surface_full(full: bool) {
    // A browser action may be awaiting a WebView2 callback on this UI thread.
    // Never block the window procedure on the action lock.
    use std::sync::atomic::{AtomicBool, Ordering};
    static FULL: AtomicBool = AtomicBool::new(true);
    if FULL.swap(full, Ordering::AcqRel) == full { return; }
    std::thread::spawn(|| {
        let mut p = browser_lock();
        p.surface_full = FULL.load(Ordering::Acquire);
        apply_geometry(&p);
    });
}

/// Persistent browser mute guard. It is injected before page scripts run so
/// every new document (navigate, reload, panel reopen, app restart) starts
/// muted while the owner's mute state is active, and unmute stops the guard.
fn mute_guard_js(muted: bool) -> String {
    let flag = if muted { "true" } else { "false" };
    format!(r#"(()=>{{try{{
if(window.__damarMuteStop){{try{{window.__damarMuteStop()}}catch(e){{}}}}
window.__damarMuted={flag};
const apply=()=>{{const list=document.querySelectorAll('video,audio');for(const m of list){{try{{if(m.muted!==window.__damarMuted){{m.muted=window.__damarMuted}}}}catch(e){{}}}}}};
apply();
if(!window.__damarMuted){{return;}}
const onPlay=e=>{{const m=e&&e.target;if(m&&m.muted!==undefined){{try{{m.muted=true}}catch(_){{}}}}}};
let obs=null;try{{obs=new MutationObserver(apply);obs.observe(document.documentElement||document,{{childList:true,subtree:true}})}}catch(e){{}}
const timer=setInterval(apply,400);
document.addEventListener('play',onPlay,true);
document.addEventListener('loadedmetadata',apply,true);
document.addEventListener('canplay',apply,true);
window.__damarMuteStop=()=>{{try{{if(obs)obs.disconnect()}}catch(e){{}}clearInterval(timer);document.removeEventListener('play',onPlay,true);document.removeEventListener('loadedmetadata',apply,true);document.removeEventListener('canplay',apply,true);window.__damarMuteStop=null;}};
}}catch(e){{}}}})()"#)
}

/// Leaving a page while media is playing (especially after the browser panel
/// was closed and reopened) can leave the WebView2 renderer unresponsive, so
/// every host-driven navigation pauses media first. The page is being left
/// anyway, so the owner never hears a difference.
fn pause_media_script() -> &'static str {
    r#"(()=>{try{const list=document.querySelectorAll('video,audio');for(const m of list){try{if(!m.paused)m.pause()}catch(e){}}}catch(e){}return 'paused'})()"#
}

/// Wait (bounded) until the page confirms the media is paused. A busy page can
/// delay the first eval callback past its timeout; navigating while the media
/// is still playing is exactly what wedges the renderer, so retry instead of
/// giving up after one attempt.
fn pause_media_before_nav(wv: &tauri::Webview<tauri::Wry>) {
    let js = pause_media_script().to_string();
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(4000);
    loop {
        if let Ok(v) = browser_eval(wv, js.clone(), 1200) {
            if v.as_str() == Some("paused") { return; }
        }
        if std::time::Instant::now() >= deadline { return; }
        std::thread::sleep(std::time::Duration::from_millis(150));
    }
}

fn nav_wait_timeout_ms(args: &Value) -> u64 {
    args["timeoutMs"].as_u64().unwrap_or(20_000).clamp(250, 30_000)
}

fn reapply_mute_guard(p: &BrowserPanel) {
    let guard = mute_guard_js(p.muted);
    for wv in p.webviews.values() {
        let _ = wv.eval(guard.clone());
    }
}

fn browser_create(app: &tauri::AppHandle, label: &str, url: &str, rect: (f64, f64, f64, f64), muted: bool)
    -> Result<tauri::Webview<tauri::Wry>, String> {
    if browser_url_refused(url) { return Err("BROWSER_SELF_TARGET_REFUSED".into()); }
    let parsed = url.parse::<tauri::Url>().map_err(|_| "URL_INVALID".to_string())?;
    let _ = fs::create_dir_all(profile_dir());
    let win = app.get_window("presence").ok_or_else(|| "PRESENCE_WINDOW_MISSING".to_string())?;
    let load_label = label.to_string();
    let title_label = label.to_string();
    let builder = tauri::WebviewBuilder::new(label, tauri::WebviewUrl::External(parsed))
        .data_directory(profile_dir())
        .initialization_script(mute_guard_js(muted))
        .focused(false)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_navigation(|u| matches!(u.scheme(), "http" | "https" | "about") && !browser_url_refused(u.as_str()))
        .on_page_load(move |wv, payload| {
            let url = wv.url().ok().map(|u| u.to_string()).unwrap_or_default();
            if browser_url_refused(&url) {
                if let Ok(blank) = "about:blank".parse::<tauri::Url>() { let _ = wv.navigate(blank); }
                live_record(&load_label, Some("about:blank"), Some(""), Some(false));
                return;
            }
            // The baked initialization script carries the mute state from
            // webview creation; re-apply the current state on every page load
            // so mute/unmute changes also govern later navigations.
            let _ = wv.eval(mute_guard_js(BROWSER_MUTED.load(Ordering::Acquire)));
            let loading = matches!(payload.event(), PageLoadEvent::Started);
            live_record(&load_label, if url.is_empty() { None } else { Some(&url) }, None, Some(loading));
        })
        .on_document_title_changed(move |_wv, title| {
            live_record(&title_label, None, Some(&title), None);
        });
    let wv = win.add_child(builder, tauri::LogicalPosition::new(rect.0, rect.1),
        tauri::LogicalSize::new(rect.2.max(120.0), rect.3.max(80.0)))
        .map_err(|e| format!("BROWSER_CREATE_FAILED: {e}"))?;
    let _ = wv.hide();
    Ok(wv)
}

fn browser_eval(wv: &tauri::Webview<tauri::Wry>, js: String, timeout_ms: u64)
    -> Result<Value, String> {
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    wv.eval_with_callback(js, move |s| { let _ = tx.send(s); })
        .map_err(|e| format!("EVAL_FAILED: {e}"))?;
    let raw = rx.recv_timeout(Duration::from_millis(timeout_ms))
        .map_err(|_| "EVAL_TIMEOUT".to_string())?;
    let mut v: Value = serde_json::from_str(&raw).unwrap_or(Value::String(raw));
    if let Value::String(inner) = &v {
        if let Ok(parsed) = serde_json::from_str::<Value>(inner) { v = parsed; }
    }
    Ok(v)
}

/// Read-only evaluation retried on transient timeouts (a heavy page that is
/// still loading or navigating can drop an ExecuteScript callback). Never use
/// for mutating scripts: a timed-out click may already have happened.
fn browser_eval_read_retry(wv: &tauri::Webview<tauri::Wry>, js: String, timeout_ms: u64, attempts: usize)
    -> Result<Value, String> {
    let mut last = Err("EVAL_TIMEOUT".to_string());
    for attempt in 0..attempts.max(1) {
        match browser_eval(wv, js.clone(), timeout_ms) {
            Ok(v) => return Ok(v),
            Err(e) => {
                last = Err(e);
                if attempt + 1 < attempts.max(1) {
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
        }
    }
    last
}

fn js_condition(sel: &str, text: &str) -> String {
    let s = serde_json::to_string(sel).unwrap_or_else(|_| "\"\"".into());
    let t = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
    format!(r#"(()=>{{try{{const sel={s},txt={t}.trim().toLowerCase();
const norm=v=>String(v||'').replace(/\s+/g,' ').trim().toLowerCase();
const vis=e=>{{if(!e)return false;const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'}};
let matched=false;
if(sel){{try{{matched=vis(document.querySelector(sel))}}catch(e){{matched=false}}}}
if(!matched && txt){{const cs=Array.from(document.querySelectorAll('a,button,input,[role=button],[aria-label],[title],label,option,h1,h2,h3,li')).filter(vis);
matched=cs.some(e=>norm(e.getAttribute('aria-label')||e.getAttribute('title')||e.innerText||e.value||e.textContent).includes(txt));}}
if(!sel && !txt) matched=true;
return JSON.stringify({{ok:true,matched:matched,readyState:document.readyState||'',url:location.href,title:document.title||'',hasBody:!!document.body}});
}}catch(e){{return JSON.stringify({{ok:false,error:String(e&&e.message||e)}})}}}})()"#)
}

fn js_snapshot() -> String {
    r#"(()=>JSON.stringify({ok:true,url:location.href,title:document.title||'',readyState:document.readyState||'',scrollY:window.scrollY||0}))()"#.into()
}

fn wait_condition(wv: &tauri::Webview<tauri::Wry>, sel: &str, text: &str, timeout_ms: u64) -> (bool, Value) {
    let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(50, 30_000));
    let mut last = json!({"ok": false, "matched": false, "readyState": ""});
    loop {
        if let Ok(v) = browser_eval_read_retry(wv, js_condition(sel, text), 1400, 2) {
            last = v.clone();
            if v["ok"] != false && v["matched"] == true && v["readyState"] == "complete" && v["hasBody"] == true {
                return (true, v);
            }
        }
        if Instant::now() >= deadline { return (false, last); }
        std::thread::sleep(Duration::from_millis(220));
    }
}

fn browser_js_click(sel: &str, txt: &str) -> String {
    let s = serde_json::to_string(sel).unwrap_or_else(|_| "\"\"".into());
    let t = serde_json::to_string(txt).unwrap_or_else(|_| "\"\"".into());
    format!(r#"(()=>{{try{{const sel={s},txt={t};
let el=null;if(sel){{try{{el=document.querySelector(sel)}}catch(e){{return JSON.stringify({{ok:false,error:'BAD_SELECTOR'}})}}}}
const norm=v=>String(v||'').replace(/\s+/g,' ').trim().toLowerCase();
const needle=norm(txt);
const label=e=>norm(e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('data-title')||e.innerText||e.textContent||e.value||e.getAttribute('alt'));
if(!el&&needle){{const cs=Array.from(document.querySelectorAll('a,button,input[type=submit],input[type=button],[role=button],label,li,summary,[aria-label],[title],yt-button-shape,tp-yt-paper-icon-button,yt-icon-button')).filter(e=>{{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'}});
el=cs.find(e=>label(e)===needle)||cs.find(e=>label(e).includes(needle))||cs.find(e=>norm(e.textContent).includes(needle));}}
if(!el)return JSON.stringify({{ok:false,clicked:false,error:'ELEMENT_NOT_FOUND',url:location.href,title:document.title||''}});
if(el.tagName==='A'&&String(el.getAttribute('target')||'').toLowerCase()==='_blank')el.setAttribute('target','_self');
el.scrollIntoView({{block:'center',inline:'center'}});
try{{if(typeof el.focus==='function')el.focus({{preventScroll:true}})}}catch(e){{}}
try{{el.click()}}catch(e){{el.dispatchEvent(new MouseEvent('click',{{bubbles:true,cancelable:true}}))}}
return JSON.stringify({{ok:true,clicked:true,tag:el.tagName.toLowerCase(),text:label(el).slice(0,160),url:location.href,title:document.title||''}});
}}catch(e){{return JSON.stringify({{ok:false,error:String(e&&e.message||e)}})}}}})()"#)
}

fn browser_js_type(sel: &str, val: &str, submit: bool) -> String {
    let s = serde_json::to_string(sel).unwrap_or_else(|_| "\"\"".into());
    let v = serde_json::to_string(val).unwrap_or_else(|_| "\"\"".into());
    let sub = if submit { "true" } else { "false" };
    format!(r#"(()=>{{try{{const sel={s},val={v},submit={sub};
let el=sel?document.querySelector(sel):document.activeElement;
if(!el)return JSON.stringify({{ok:false,error:'ELEMENT_NOT_FOUND'}});
el.scrollIntoView({{block:'center'}});el.focus();
const tag=el.tagName,proto=tag==='TEXTAREA'?HTMLTextAreaElement.prototype:(tag==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype);
const d=Object.getOwnPropertyDescriptor(proto,'value');if(d&&d.set)d.set.call(el,val);else {{if(el.isContentEditable){{el.textContent=val}}else el.value=val}}
try{{el.dispatchEvent(new InputEvent('input',{{bubbles:true,inputType:'insertText',data:val}}))}}catch(e){{el.dispatchEvent(new Event('input',{{bubbles:true}}))}}
el.dispatchEvent(new Event('change',{{bubbles:true}}));let submitted=false;
if(submit){{const f=el.form||el.closest('form');if(f){{try{{if(f.requestSubmit)f.requestSubmit();else f.submit();submitted=true}}catch(e){{try{{f.submit();submitted=true}}catch(_){{}}}}}}}}
return JSON.stringify({{ok:true,tag:tag.toLowerCase(),value:(el.value||el.textContent||'').slice(0,200),submitted:submitted,url:location.href,title:document.title||''}});
}}catch(e){{return JSON.stringify({{ok:false,error:String(e&&e.message||e)}})}}}})()"#)
}

fn browser_js_press(key: &str) -> String {
    let k = serde_json::to_string(key).unwrap_or_else(|_| "\"\"".into());
    format!(r#"(()=>{{try{{const key={k};const el=document.activeElement||document.body;
const init={{key:key,code:key,bubbles:true,cancelable:true}};
const ev=new KeyboardEvent('keydown',init);const accepted=el.dispatchEvent(ev);
if(key==='Enter'&&accepted){{const f=el.form||el.closest('form');if(f){{try{{if(f.requestSubmit)f.requestSubmit();else f.submit()}}catch(e){{}}}}}}
el.dispatchEvent(new KeyboardEvent('keyup',init));
return JSON.stringify({{ok:true,key:key,accepted:accepted,tag:(el.tagName||'').toLowerCase()}});
}}catch(e){{return JSON.stringify({{ok:false,error:String(e&&e.message||e)}})}}}})()"#)
}

fn browser_js_scroll(direction: &str, amount: f64) -> String {
    let d = serde_json::to_string(direction).unwrap_or_else(|_| "\"down\"".into());
    let a = if amount.is_finite() { amount.clamp(1.0, 20_000.0) } else { 700.0 };
    format!(r#"(()=>{{try{{const dir={d},amt={a},vh=window.innerHeight||700;
const canScroll=e=>{{if(!e)return false;const s=getComputedStyle(e);return e.scrollHeight>e.clientHeight+4&&['auto','scroll','overlay'].includes(s.overflowY)}};
let sc=null,el=document.elementFromPoint((window.innerWidth||0)/2,(window.innerHeight||0)/2);
while(el&&el!==document.body&&el!==document.documentElement){{if(canScroll(el)){{sc=el;break}}el=el.parentElement}}
if(!sc){{const list=Array.from(document.querySelectorAll('main,section,div')).filter(canScroll).sort((a,b)=>(b.scrollHeight-b.clientHeight)-(a.scrollHeight-a.clientHeight));sc=list[0]||null}}
let dy=0;if(dir==='top')dy=-1e9;else if(dir==='bottom')dy=1e9;else if(dir==='up')dy=-Math.abs(amt);else if(dir==='down')dy=Math.abs(amt);else {{const n=parseInt(dir,10);dy=(Number.isFinite(n)?n:0)*vh}}
const before=sc?sc.scrollTop:(window.scrollY||0);const ref=sc||window;ref.scrollBy({{top:dy,left:0,behavior:'auto'}});
const y=sc?sc.scrollTop:(window.scrollY||0),h=sc?sc.scrollHeight:document.documentElement.scrollHeight,v=sc?sc.clientHeight:vh;
return JSON.stringify({{ok:true,y:y,before:before,height:h,innerHeight:v,atTop:y<=2,atBottom:y+v>=h-4,scroller:sc?String(sc.tagName||'').toLowerCase():'window',url:location.href,title:document.title||''}});
}}catch(e){{return JSON.stringify({{ok:false,error:String(e&&e.message||e)}})}}}})()"#)
}

fn browser_js_media(action: &str, sel: &str) -> String { browser_js_media_value(action, sel, 0.0) }
fn browser_js_media_value(action: &str, sel: &str, value: f64) -> String {
    let a = serde_json::to_string(action).unwrap_or_else(|_| "\"status\"".into());
    let s = serde_json::to_string(sel).unwrap_or_else(|_| "\"\"".into());
    let v = if value.is_finite() { value } else { 0.0 };
    format!(r#"(()=>{{try{{const act={a},sel={s},val={v};
const raw=Array.from(document.querySelectorAll('video,audio'));const visible=raw.filter(m=>{{const r=m.getBoundingClientRect();return r.width>0||r.height>0}});const all=visible.length?visible:raw;
let m=null;if(sel){{const box=document.querySelector(sel);if(box)m=box.matches&&box.matches('video,audio')?box:box.querySelector('video,audio')}}
if(!m)m=all.find(x=>!x.paused&&!x.ended)||all[0]||null;
if(!m)return JSON.stringify({{ok:false,error:'MEDIA_NOT_FOUND',count:all.length,url:location.href,title:document.title||''}});
let applied=false;
if(act==='play'){{const p=m.play();if(p&&p.catch)p.catch(()=>{{}});applied=true}}
else if(act==='pause'){{m.pause();applied=true}}
else if(act==='toggle'){{if(m.paused){{const p=m.play();if(p&&p.catch)p.catch(()=>{{}})}}else m.pause();applied=true}}
else if(act==='mute'){{m.muted=true;applied=true}}
else if(act==='unmute'){{m.muted=false;applied=true}}
else if(act==='seek'){{m.currentTime=Math.max(0,Math.min(Number.isFinite(m.duration)?m.duration:val,val));applied=true}}
else if(act==='seek-forward'){{m.currentTime=Math.min(Number.isFinite(m.duration)?m.duration:m.currentTime+10,m.currentTime+(val||10));applied=true}}
else if(act==='seek-back'){{m.currentTime=Math.max(0,m.currentTime-(val||10));applied=true}}
else if(act==='volume'){{m.volume=Math.max(0,Math.min(1,val));if(m.volume>0)m.muted=false;applied=true}}
else if(act==='volume-up'){{m.muted=false;m.volume=Math.min(1,m.volume+(val||0.2));applied=true}}
else if(act==='volume-down'){{m.volume=Math.max(0,m.volume-(val||0.2));applied=true}}
const snap={{src:(m.currentSrc||m.src||'').slice(0,240),paused:m.paused,ended:m.ended,muted:m.muted,volume:Number(m.volume||0),currentTime:Number(m.currentTime||0),duration:Number.isFinite(m.duration)?Number(m.duration):0,readyState:Number(m.readyState||0),count:all.length}};
return JSON.stringify({{ok:true,action:act,applied:applied,media:snap,url:location.href,title:document.title||''}});
}}catch(e){{return JSON.stringify({{ok:false,error:String(e&&e.message||e)}})}}}})()"#)
}

const BROWSER_JS_EXTRACT: &str = r#"(()=>{try{const all=Array.from(document.querySelectorAll('video,audio'));const media=all.slice(0,6).map(m=>({src:(m.currentSrc||m.src||'').slice(0,240),paused:!!m.paused,ended:!!m.ended,currentTime:Number(m.currentTime||0),duration:Number.isFinite(m.duration)?Number(m.duration):0,readyState:Number(m.readyState||0)}));const text=(document.body?document.body.innerText:'').slice(0,30000);const links=Array.from(document.querySelectorAll('a[href]')).slice(0,60).map(a=>({text:(a.innerText||a.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim().slice(0,160),href:a.href}));const inputs=Array.from(document.querySelectorAll('input,textarea,select')).slice(0,50).map(e=>({tag:e.tagName.toLowerCase(),type:e.type||'',name:e.name||'',id:e.id||'',placeholder:e.placeholder||'',aria:e.getAttribute('aria-label')||'',value:(e.type==='password'?'':(e.value||'').slice(0,200))}));return JSON.stringify({ok:true,title:document.title||'',url:location.href,readyState:document.readyState||'',scrollY:window.scrollY||0,scrollHeight:document.documentElement?document.documentElement.scrollHeight:0,text:text,links:links,inputs:inputs,media:media})}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)})}})()"#;

fn active_wv(p: &BrowserPanel) -> Result<&tauri::Webview<tauri::Wry>, String> {
    let tab = p.tabs.get(p.active).ok_or("BROWSER_NOT_OPEN")?;
    p.webviews.get(&tab.id).ok_or_else(|| "BROWSER_NOT_OPEN".to_string())
}

fn ensure_webview(app: &tauri::AppHandle, p: &mut BrowserPanel, index: usize) -> Result<(), String> {
    let (id, mut url) = {
        let tab = p.tabs.get(index).ok_or("TAB_NOT_FOUND")?;
        (tab.id.clone(), tab.url.clone())
    };
    if p.webviews.contains_key(&id) { return Ok(()); }
    if browser_url_refused(&url) {
        url = "about:blank".to_string();
        if let Some(tab) = p.tabs.get_mut(index) { tab.url = url.clone(); tab.title.clear(); }
        live_clear(&id);
    }
    if !url.starts_with("http://") && !url.starts_with("https://") && url != "about:blank" {
        return Err("URL_INVALID".into());
    }
    live_clear(&id);
    BROWSER_MUTED.store(p.muted, Ordering::Release);
    let wv = browser_create(app, &id, &url, p.rect, p.muted)?;
    let _ = wv.hide();
    p.webviews.insert(id.clone(), wv);
    live_record(&id, Some(&url), Some(""), Some(true));
    Ok(())
}

fn navigate_active(p: &mut BrowserPanel, url: &str) -> Result<(), String> {
    if browser_url_refused(url) { return Err("BROWSER_SELF_TARGET_REFUSED".into()); }
    let parsed = url.parse::<tauri::Url>().map_err(|_| "URL_INVALID".to_string())?;
    {
        let wv = active_wv(p)?;
        pause_media_before_nav(wv);
    }
    let nav = active_wv(p)?.navigate(parsed).map_err(|e| format!("NAVIGATE_FAILED: {e}"));
    if let Err(e) = nav { p.last_error = e.clone(); return Err(e); }
    let id = {
        let tab = p.tabs.get_mut(p.active).ok_or("BROWSER_NOT_OPEN")?;
        tab.url = url.to_string(); tab.title.clear(); tab.id.clone()
    };
    live_clear(&id);
    live_record(&id, Some(url), Some(""), Some(true));
    Ok(())
}

fn merge_snapshot(result: &mut Value, snap: &Value) {
    for key in ["url", "title", "readyState", "scrollY", "scrollHeight"] {
        if !snap[key].is_null() { result[key] = snap[key].clone(); }
    }
}

fn sync_active_meta(p: &mut BrowserPanel, snap: &Value) {
    let Some(tab) = p.tabs.get_mut(p.active) else { return };
    if let Some(url) = snap["url"].as_str().filter(|u| u.starts_with("http://") || u.starts_with("https://") || u.starts_with("about:")) {
        tab.url = url.to_string();
    }
    if let Some(title) = snap["title"].as_str() { tab.title = title.to_string(); }
    let (id, url, title) = (tab.id.clone(), tab.url.clone(), tab.title.clone());
    live_record(&id, Some(&url), Some(&title), Some(snap["readyState"] != "complete"));
}

fn finish_action(p: &mut BrowserPanel, wait_for: &str, wait_ms: u64, timeout_ms: u64, result: &mut Value) -> Result<(), String> {
    if wait_ms > 0 { std::thread::sleep(Duration::from_millis(wait_ms.min(5_000))); }
    let (matched, cond) = {
        let wv = active_wv(p)?;
        wait_condition(wv, wait_for, wait_for, timeout_ms.min(30_000).max(250))
    };
    let snap = {
        let wv = active_wv(p)?;
        browser_eval(wv, js_snapshot(), 4000).unwrap_or_else(|_| cond.clone())
    };
    merge_snapshot(result, &snap);
    sync_active_meta(p, &snap);
    result["waitMatched"] = json!(matched);
    if !wait_for.is_empty() && !matched {
        result["ok"] = json!(false);
        result["error"] = json!("WAIT_FOR_TIMEOUT");
    }
    Ok(())
}

fn media_snapshot(wv: &tauri::Webview<tauri::Wry>, sel: &str) -> Result<Value, String> {
    browser_eval_read_retry(wv, browser_js_media("status", sel), 5000, 3)
}

pub(super) fn probe_page() -> Value {
    let p=browser_lock();
    let Ok(wv)=active_wv(&p) else {return Value::Null};
    browser_eval(wv,r#"(()=>({host:location.hostname,path:location.pathname,
        ready:document.readyState,hidden:document.hidden,title:document.title.slice(0,90),
        results:document.querySelectorAll('ytd-video-renderer').length,
        links:document.querySelectorAll('a[href*="/watch?"]').length,
        height:document.documentElement.scrollHeight}))()"#.into(),2000).unwrap_or(Value::Null)
}

pub(super) fn host(op: &str, args: &Value) -> Result<Value, String> {
    let app = BROWSER_APP.get().cloned().ok_or_else(|| "BROWSER_HOST_UNAVAILABLE".to_string())?;
    if op=="voice" {return voice_browser::run(&app,args)}
    let mut p = browser_lock();
    damar_core::check_voice_deadline()?;
    sync_from_live(&mut p);
    let mutating = matches!(op, "open" | "resume" | "navigate" | "back" | "forward" | "reload" | "click" | "type" |
        "press" | "scroll" | "media" | "wait" | "tab-new" | "tab-switch" | "tab-close" | "close");
    if p.takeover && mutating { return Err("BROWSER_OWNER_TAKEOVER".into()); }
    match op {
        "panel" => {
            p.rect = (args["x"].as_f64().unwrap_or(p.rect.0), args["y"].as_f64().unwrap_or(p.rect.1),
                args["w"].as_f64().unwrap_or(p.rect.2), args["h"].as_f64().unwrap_or(p.rect.3));
            p.visible = args["visible"].as_bool().unwrap_or(p.visible);
            if !p.visible { p.voice_override = false; }
            p.rect_set = args["rectSet"].as_bool().unwrap_or(true);
            // Hiding the panel keeps live WebViews and their DOM/history.
            // Releasing WebViews is the separate explicit "close" operation.
            if !p.visible && !p.rect_set && !p.takeover {
                save_panel(&p);
            }
            if !p.panel_closed && p.visible && (p.surface_full || p.voice_override) && p.rect_set && !p.tabs.is_empty() {
                let active = p.active;
                if let Err(e) = ensure_webview(&app, &mut p, active) { p.last_error = e; }
            }
            apply_geometry(&p); save_panel(&p);
            Ok(state(&p))
        }
        "state" => Ok(state(&p)),
        "resume" => {
            if p.tabs.is_empty() { return Err("BROWSER_NO_TABS".into()); }
            p.panel_closed = false;
            p.last_error.clear();
            let active = p.active;
            ensure_webview(&app, &mut p, active)?;
            apply_geometry(&p); save_panel(&p);
            let mut st = state(&p);
            st["resumed"] = json!(true);
            Ok(st)
        }
        "open" | "tab-new" => {
            let url = args["url"].as_str().unwrap_or("").to_string();
            if url.is_empty() { return Err("URL_REQUIRED".into()); }
            if browser_url_refused(&url) { return Err("BROWSER_SELF_TARGET_REFUSED".into()); }
            let new_tab = op == "tab-new" || args["newTab"].as_bool() == Some(true);
            if p.tabs.is_empty() {
                p.panel_closed = false;
                let id = format!("tab-{}", p.next_id); p.next_id += 1;
                p.tabs.push(BrowserTab { id, url: url.clone(), title: String::new() });
                p.active = 0;
                ensure_webview(&app, &mut p, 0)?;
            } else if new_tab {
                p.panel_closed = false;
                let id = format!("tab-{}", p.next_id); p.next_id += 1;
                p.tabs.push(BrowserTab { id, url: url.clone(), title: String::new() });
                p.active = p.tabs.len() - 1;
                let active = p.active;
                ensure_webview(&app, &mut p, active)?;
            } else {
                let active = p.active;
                let same_url = p.tabs.get(active).is_some_and(|t| t.url == url);
                p.panel_closed = false;
                ensure_webview(&app, &mut p, active)?;
                if !same_url { navigate_active(&mut p, &url)?; }
            }
            p.last_error.clear();
            std::thread::sleep(Duration::from_millis(220));
            let (matched, cond) = {
                let wv = active_wv(&p)?;
                wait_condition(wv, "", "", nav_wait_timeout_ms(args))
            };
            let snap = { let wv = active_wv(&p)?; browser_eval(wv, js_snapshot(), 4000).unwrap_or(cond) };
            sync_active_meta(&mut p, &snap);
            reapply_mute_guard(&p);
            apply_geometry(&p); save_panel(&p);
            let mut st = state(&p);
            st["waitMatched"] = json!(matched);
            Ok(st)
        }
        "navigate" => {
            let url = args["url"].as_str().unwrap_or("");
            if browser_url_refused(url) { return Err("BROWSER_SELF_TARGET_REFUSED".into()); }
            let active = p.active;
            ensure_webview(&app, &mut p, active)?;
            navigate_active(&mut p, url)?;
            std::thread::sleep(Duration::from_millis(220));
            let (matched, cond) = { let wv = active_wv(&p)?; wait_condition(wv, "", "", nav_wait_timeout_ms(args)) };
            let snap = { let wv = active_wv(&p)?; browser_eval(wv, js_snapshot(), 4000).unwrap_or(cond) };
            sync_active_meta(&mut p, &snap);
            reapply_mute_guard(&p);
            save_panel(&p);
            let mut out = state(&p); out["waitMatched"] = json!(matched); Ok(out)
        }
        "back" | "forward" | "reload" => {
            let js = match op { "back" => "history.back(); 'ok'", "forward" => "history.forward(); 'ok'", _ => "location.reload(); 'ok'" };
            { let wv = active_wv(&p)?; pause_media_before_nav(wv); let _ = wv.eval(js); }
            std::thread::sleep(Duration::from_millis(220));
            let (matched, cond) = { let wv = active_wv(&p)?; wait_condition(wv, "", "", nav_wait_timeout_ms(args)) };
            let snap = { let wv = active_wv(&p)?; browser_eval(wv, js_snapshot(), 4000).unwrap_or(cond) };
            sync_active_meta(&mut p, &snap);
            reapply_mute_guard(&p);
            save_panel(&p);
            let mut st = state(&p); st["waitMatched"] = json!(matched); Ok(st)
        }
        "click" => {
            let mut r = {
                let wv = active_wv(&p)?;
                browser_eval(wv, browser_js_click(args["selector"].as_str().unwrap_or(""), args["text"].as_str().unwrap_or("")), 8000)?
            };
            if r["clicked"] == true {
                let wait_for = args["waitFor"].as_str().unwrap_or("").to_string();
                let wait_ms = args["waitMs"].as_u64().unwrap_or(450);
                let timeout = args["timeoutMs"].as_u64().unwrap_or(8_000);
                finish_action(&mut p, &wait_for, wait_ms, timeout, &mut r)?;
            } else {
                r["ok"] = json!(false);
                if r["error"].is_null() { r["error"] = json!("ELEMENT_NOT_FOUND"); }
                sync_active_meta(&mut p, &r);
            }
            Ok(r)
        }
        "type" => {
            let submit = args["submit"].as_bool().unwrap_or(false);
            let mut r = {
                let wv = active_wv(&p)?;
                browser_eval(wv, browser_js_type(args["selector"].as_str().unwrap_or(""), args["text"].as_str().unwrap_or(""), submit), 8000)?
            };
            if r["ok"] != false {
                let wait_for = args["waitFor"].as_str().unwrap_or("").to_string();
                let wait_ms = args["waitMs"].as_u64().unwrap_or(if submit || r["submitted"] == true { 500 } else { 80 });
                let timeout = args["timeoutMs"].as_u64().unwrap_or(if submit { 9_000 } else { 4_000 });
                finish_action(&mut p, &wait_for, wait_ms, timeout, &mut r)?;
            }
            Ok(r)
        }
        "press" => {
            let mut r = {
                let wv = active_wv(&p)?;
                browser_eval(wv, browser_js_press(args["key"].as_str().unwrap_or("Enter")), 5000)?
            };
            if r["ok"] != false {
                let wait_for = args["waitFor"].as_str().unwrap_or("").to_string();
                let wait_ms = args["waitMs"].as_u64().unwrap_or(260);
                let timeout = args["timeoutMs"].as_u64().unwrap_or(8_000);
                finish_action(&mut p, &wait_for, wait_ms, timeout, &mut r)?;
            }
            Ok(r)
        }
        "scroll" => {
            let direction = args["direction"].as_str().unwrap_or("down");
            let amount = args["amount"].as_f64().unwrap_or(700.0);
            let mut r = {
                let wv = active_wv(&p)?;
                browser_eval(wv, browser_js_scroll(direction, amount), 5000)?
            };
            if r["ok"] != false { finish_action(&mut p, "", 420, 5_000, &mut r)?; }
            Ok(r)
        }
        "media" => {
            let action = args["mediaAction"].as_str().unwrap_or("status").to_ascii_lowercase();
            let sel = args["selector"].as_str().unwrap_or("");
            let advance = args["advanceMs"].as_u64().unwrap_or(1_600).clamp(150, 10_000);
            let target_index = args["tabIndex"].as_u64().or_else(|| args["index"].as_u64())
                .map(|v| v as usize).unwrap_or(p.active);
            if target_index >= p.tabs.len() { return Err("TAB_NOT_FOUND".into()); }
            let target_id = p.tabs[target_index].id.clone();
            let existed = p.webviews.contains_key(&target_id);
            ensure_webview(&app, &mut p, target_index)?;
            if !existed { std::thread::sleep(Duration::from_millis(300)); }
            let first = { let wv = p.webviews.get(&target_id).ok_or("BROWSER_NOT_OPEN")?; media_snapshot(wv, sel)? };
            if first["ok"] == false { return Ok(first); }
            let mut applied = json!(false);
            if action != "status" && action != "verify" {
                if !matches!(action.as_str(), "play" | "pause" | "toggle" | "mute" | "unmute" | "seek" | "seek-forward" | "seek-back" | "volume" | "volume-up" | "volume-down") {
                    return Err("MEDIA_ACTION_UNKNOWN".into());
                }
                let act = { let wv = p.webviews.get(&target_id).ok_or("BROWSER_NOT_OPEN")?; browser_eval(wv, browser_js_media_value(&action, sel, args["value"].as_f64().or_else(|| args["seconds"].as_f64()).or_else(|| args["volume"].as_f64()).unwrap_or(0.0)), 5000)? };
                if act["ok"] == false { return Ok(act); }
                if action == "mute" || action == "unmute" {
                    let muted = action == "mute";
                    p.muted = muted;
                    BROWSER_MUTED.store(muted, Ordering::Release);
                    save_panel(&p);
                    reapply_mute_guard(&p);
                }
                applied = act["applied"].clone();
                std::thread::sleep(Duration::from_millis(if matches!(action.as_str(), "play" | "toggle") { 1200 } else { 300 }));
            } else if action == "verify" {
                std::thread::sleep(Duration::from_millis(advance));
            }
            let second = { let wv = p.webviews.get(&target_id).ok_or("BROWSER_NOT_OPEN")?; media_snapshot(wv, sel)? };
            if second["ok"] == false { return Ok(second); }
            let t0 = first["media"]["currentTime"].as_f64().unwrap_or(0.0);
            let t1 = second["media"]["currentTime"].as_f64().unwrap_or(0.0);
            let delta = (t1 - t0).max(0.0);
            let before_paused = first["media"]["paused"].as_bool().unwrap_or(true);
            let after_paused = second["media"]["paused"].as_bool().unwrap_or(true);
            let verified = match action.as_str() {
                "play" => !after_paused,
                "pause" => after_paused,
                "toggle" => after_paused != before_paused,
                "mute" => second["media"]["muted"].as_bool().unwrap_or(false),
                "unmute" => !second["media"]["muted"].as_bool().unwrap_or(false),
                "seek" | "seek-forward" | "seek-back" => (t1 - t0).abs() > 0.04 || t0 == 0.0,
                "volume" => second["media"]["volume"].is_number(),
                "volume-up" => second["media"]["volume"].as_f64().unwrap_or(0.0) > first["media"]["volume"].as_f64().unwrap_or(0.0) + 0.001,
                "volume-down" => second["media"]["volume"].as_f64().unwrap_or(0.0) < first["media"]["volume"].as_f64().unwrap_or(0.0) - 0.001,
                "verify" => !after_paused && delta > 0.04,
                _ => true,
            };
            let mut out = json!({"ok": verified, "mediaAction": action, "applied": applied, "verified": verified,
                "advanced": delta > 0.04, "deltaSeconds": delta, "before": first["media"].clone(), "after": second["media"].clone(),
                "paused": after_paused, "currentTime": t1, "duration": second["media"]["duration"],
                "url": second["url"], "title": second["title"], "tabIndex": target_index, "tabId": target_id, "observedAt": now_ms()});
            if !verified { out["error"] = json!(if action == "verify" { "MEDIA_NOT_ADVANCING" } else { "MEDIA_STATE_UNVERIFIED" }); }
            if target_index == p.active { sync_active_meta(&mut p, &out); }
            Ok(out)
        }
        "wait" => {
            let wait_for = args["waitFor"].as_str().unwrap_or("").to_string();
            let wait_ms = args["waitMs"].as_u64().unwrap_or(0).min(30_000);
            let timeout = args["timeoutMs"].as_u64().unwrap_or(8_000).min(30_000);
            let started = Instant::now();
            std::thread::sleep(Duration::from_millis(wait_ms));
            let (matched, cond) = { let wv = active_wv(&p)?; wait_condition(wv, &wait_for, &wait_for, timeout.max(wait_ms)) };
            let snap = { let wv = active_wv(&p)?; browser_eval(wv, js_snapshot(), 4000).unwrap_or(cond) };
            let mut out = json!({"ok": matched, "matched": matched, "waitFor": wait_for,
                "waitedMs": started.elapsed().as_millis() as u64, "url": snap["url"], "title": snap["title"],
                "readyState": snap["readyState"], "observedAt": now_ms()});
            if !matched { out["error"] = json!("WAIT_TIMEOUT"); }
            sync_active_meta(&mut p, &snap);
            Ok(out)
        }
        "extract" => {
            let target_index = args["tabIndex"].as_u64().or_else(|| args["index"].as_u64())
                .map(|v| v as usize).unwrap_or(p.active);
            if target_index >= p.tabs.len() { return Err("TAB_NOT_FOUND".into()); }
            let target_id = p.tabs[target_index].id.clone();
            let existed = p.webviews.contains_key(&target_id);
            ensure_webview(&app, &mut p, target_index)?;
            if !existed { std::thread::sleep(Duration::from_millis(300)); }
            let mut r = {
                let wv = p.webviews.get(&target_id).ok_or("BROWSER_NOT_OPEN")?;
                browser_eval(wv, BROWSER_JS_EXTRACT.to_string(), 12_000)?
            };
            if r["ok"].is_null() { r["ok"] = json!(true); }
            r["observedAt"] = json!(now_ms());
            r["tabIndex"] = json!(target_index);
            if target_index == p.active && r["title"].as_str().is_some() { sync_active_meta(&mut p, &r); }
            Ok(r)
        }
        "tabs" => Ok(state(&p)),
        "tab-switch" => {
            let idx = args["index"].as_u64().unwrap_or(0) as usize;
            if idx >= p.tabs.len() { return Err("TAB_NOT_FOUND".into()); }
            if !p.panel_closed { ensure_webview(&app, &mut p, idx)?; }
            p.active = idx;
            apply_geometry(&p); save_panel(&p);
            Ok(state(&p))
        }
        "tab-close" => {
            let idx = args["index"].as_u64().map(|v| v as usize).unwrap_or(p.active);
            if idx >= p.tabs.len() { return Err("TAB_NOT_FOUND".into()); }
            let removed = p.tabs.remove(idx);
            if let Some(wv) = p.webviews.remove(&removed.id) { let _ = wv.close(); }
            live_clear(&removed.id);
            if p.tabs.is_empty() {
                p.active = 0; p.takeover = false; p.visible = false; p.voice_override = false;
            } else {
                if p.active >= p.tabs.len() { p.active = p.tabs.len() - 1; }
                else if idx < p.active { p.active -= 1; }
                if p.visible && !p.panel_closed { let active = p.active; ensure_webview(&app, &mut p, active)?; }
            }
            apply_geometry(&p); save_panel(&p);
            Ok(state(&p))
        }
        "takeover" | "release" => {
            p.takeover = op == "takeover";
            voice_browser::sync(&p);
            Ok(state(&p))
        }
        "close" => {
            for (_, wv) in p.webviews.drain() { let _ = wv.close(); }
            close_panel_metadata(&mut p);
            voice_browser::sync(&p);
            save_panel(&p);
            let mut st = state(&p);
            st["closed"] = json!(true);
            Ok(st)
        }
        _ => Err(format!("BROWSER_ACTION_UNKNOWN: {op}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_self_targets_and_sanitizes_restored_tabs() {
        let port = damar_core::core_port();
        let own = format!("http://127.0.0.1:{port}/presence");
        assert!(browser_url_refused(&own));
        assert_eq!(sanitize_saved_url(&own), "about:blank");
        let localhost = format!("http://localhost:{port}/control");
        assert!(browser_url_refused(&localhost));
        assert!(!browser_url_refused("https://youtube.com/watch?v=1"));
        assert_eq!(sanitize_saved_url("https://youtube.com/watch?v=1"), "https://youtube.com/watch?v=1");
        assert!(!browser_url_refused("http://127.0.0.1:9/"));
    }

    #[test]
    fn saved_payload_persists_mute_state() {
        let tabs = vec![BrowserTab { id: "tab-1".into(), url: "https://music.youtube.com/library".into(), title: "YouTube Music".into() }];
        let muted = saved_payload(&tabs, 0, true);
        assert_eq!(muted["muted"], true);
        assert_eq!(muted["active"], 0);
        assert_eq!(muted["tabs"][0]["id"], "tab-1");
        assert!(saved_muted(&muted));
        assert!(!saved_muted(&saved_payload(&tabs, 0, false)));
        assert!(!saved_muted(&json!({"tabs": []})));
    }

    #[test]
    fn mute_guard_script_mutes_and_clears() {
        let on = mute_guard_js(true);
        assert!(on.contains("window.__damarMuted=true"));
        assert!(on.contains("querySelectorAll('video,audio')"));
        assert!(on.contains("window.__damarMuteStop="));
        assert!(on.contains("MutationObserver(apply)"));
        let off = mute_guard_js(false);
        assert!(off.contains("window.__damarMuted=false"));
        let off_guard = off.find("if(!window.__damarMuted){return;}").unwrap();
        let off_timer = off.find("setInterval(apply,400)").unwrap();
        assert!(off_guard < off_timer);
    }

    #[test]
    fn navigation_wait_timeout_from_args() {
        assert_eq!(nav_wait_timeout_ms(&json!({})), 20_000);
        assert_eq!(nav_wait_timeout_ms(&json!({"timeoutMs": 100})), 250);
        assert_eq!(nav_wait_timeout_ms(&json!({"timeoutMs": 5000})), 5000);
        assert_eq!(nav_wait_timeout_ms(&json!({"timeoutMs": 99999})), 30_000);
        assert_eq!(nav_wait_timeout_ms(&json!({"timeoutMs": "5000"})), 20_000);
    }

    #[test]
    fn pause_media_script_pauses_playing_media() {
        let s = pause_media_script();
        assert!(s.contains("querySelectorAll('video,audio')"));
        assert!(s.contains("if(!m.paused)m.pause()"));
        assert!(s.contains("return 'paused'"));
    }

    #[test]
    fn close_panel_keeps_tabs_and_marks_webviews_released() {
        let tabs = vec![
            BrowserTab { id: "tab-101".into(), url: "https://example.com/a".into(), title: "A".into() },
            BrowserTab { id: "tab-102".into(), url: "https://example.com/b".into(), title: "B".into() },
        ];
        let mut p = BrowserPanel {
            webviews: HashMap::new(), tabs, restored_tabs: 2, active: 1, next_id: 103, takeover: true, muted: false,
            rect: (10.0, 20.0, 800.0, 500.0), rect_set: true, visible: true, panel_closed: false,
            surface_full: true, voice_override: true, last_error: "old".into(),
        };
        let live = state(&p);
        assert_eq!(live["panelState"], "visible");
        assert_eq!(live["webviewState"], "released");
        assert_eq!(live["liveViews"], 0);
        close_panel_metadata(&mut p);
        let closed = state(&p);
        assert_eq!(p.tabs.len(), 2);
        assert_eq!(p.active, 1);
        assert_eq!(p.tabs[0].url, "https://example.com/a");
        assert_eq!(p.tabs[1].title, "B");
        assert_eq!(p.takeover, false);
        assert_eq!(closed["panelClosed"], true);
        assert_eq!(closed["panelState"], "closed");
        assert_eq!(closed["panelVisible"], false);
        assert_eq!(closed["webviewState"], "released");
        assert_eq!(closed["tabsCount"], 2);
        assert_eq!(closed["resumeAvailable"], true);
        assert_eq!(closed["url"], "https://example.com/b");
    }
}

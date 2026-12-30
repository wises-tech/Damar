use super::*;
use serde_json::{json, Value};
use std::sync::Mutex;

/// The desktop shell (damar.exe) registers this so Core routes and agent
/// tools can drive the real child WebView2 inside the Presence window.
pub type HostFn = fn(&str, &Value) -> Result<Value, String>;

static HOST: Mutex<Option<HostFn>> = Mutex::new(None);

pub fn set_host(f: HostFn) {
    if let Ok(mut g) = HOST.lock() { *g = Some(f); }
}

// A small set of explicit voice equivalents of the owner's browser controls.
// This operation is not exposed in the agent tool catalog.
pub(super) fn voice_control(args:&Value) -> Result<Value,String> {
    if data_dir().join("cu-disabled").is_file(){return Err("CU_DISABLED_BY_OWNER".into())}
    if authority_mode()=="read-only" {return Err("READ_ONLY_PROFILE".into())}
    voice_turn::check()?;
    host_call("voice",args)
}

fn host_call(op: &str, args: &Value) -> Result<Value, String> {
    let f = HOST.lock().ok().and_then(|g| *g);
    match f {
        Some(f) => f(op, args),
        None => Err("BROWSER_HOST_UNAVAILABLE".into()),
    }
}

const ALLOWED: &[&str] = &["open", "resume", "navigate", "back", "forward", "reload", "click",
    "type", "press", "scroll", "media", "wait", "extract", "tabs", "tab-new",
    "tab-switch", "tab-close", "takeover", "release", "close", "panel", "state"];

fn safe_url(raw: &str) -> Result<String, String> {
    let u = raw.trim();
    if u.is_empty() { return Err("URL_REQUIRED".into()); }
    if u.len() > 2048 { return Err("URL_TOO_LONG".into()); }
    if u.chars().any(|c| c.is_control() || c.is_whitespace()) { return Err("URL_INVALID".into()); }
    let lower = u.to_ascii_lowercase();
    if lower == "about:blank" { return Ok("about:blank".to_string()); }
    if lower.starts_with("http://") || lower.starts_with("https://") { return Ok(u.to_string()); }
    if lower.contains("://") || lower.starts_with("file:") || lower.starts_with("javascript:")
        || lower.starts_with("data:") || lower.starts_with("about:") {
        return Err("URL_SCHEME_REFUSED".into());
    }
    if lower.contains('.') && !lower.contains(':') { return Ok(format!("https://{u}")); }
    Err("URL_SCHEME_REFUSED".into())
}

fn url_host_port(raw: &str) -> Option<(String, Option<u16>)> {
    let lower = raw.trim().to_ascii_lowercase();
    let rest = lower.strip_prefix("http://").or_else(|| lower.strip_prefix("https://"))?;
    let authority = rest.split(['/', '?', '#']).next()?.rsplit('@').next()?;
    if let Some(v6) = authority.strip_prefix('[') {
        let end = v6.find(']')?;
        let host = v6[..end].to_string();
        let port = v6[end + 1..].strip_prefix(':').and_then(|p| p.parse::<u16>().ok());
        return Some((host, port));
    }
    match authority.rsplit_once(':') {
        Some((host, p)) if p.chars().all(|c| c.is_ascii_digit()) =>
            Some((host.to_string(), p.parse::<u16>().ok())),
        _ => Some((authority.to_string(), None)),
    }
}

/// True when a URL targets Damar Core/Presence itself on `port`.
pub fn is_self_target_for(raw: &str, port: u16) -> bool {
    let lower = raw.trim().to_ascii_lowercase();
    let Some((host, explicit)) = url_host_port(&lower) else { return false; };
    let effective = explicit.unwrap_or(if lower.starts_with("https://") { 443 } else { 80 });
    effective == port && matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1" | "0.0.0.0")
}

pub fn is_self_target(raw: &str) -> bool {
    is_self_target_for(raw, core_port()) || is_self_target_for(raw, crate::FINAL_PORT)
}

fn safe_url_for(raw: &str, from_agent: bool, allow_self: bool) -> Result<String, String> {
    let url = safe_url(raw)?;
    if from_agent && !allow_self && is_self_target(&url) {
        return Err("BROWSER_SELF_TARGET_REFUSED".into());
    }
    Ok(url)
}

/// Shared entry for Core HTTP routes and agent tools.
pub fn op(op: &str, args: &Value) -> Result<Value, String> {
    if !ALLOWED.contains(&op) { return Err(format!("BROWSER_ACTION_UNKNOWN: {op}")); }
    let mut a = args.clone();
    let from_agent = args["fromAgent"].as_bool().unwrap_or(false);
    let allow_self = args["allowSelf"].as_bool().unwrap_or(false);
    if matches!(op, "open" | "navigate" | "tab-new") {
        let url = safe_url_for(args["url"].as_str().unwrap_or(""), from_agent, allow_self)?;
        a["url"] = json!(url);
    }
    host_call(op, &a)
}

pub fn tools() -> Vec<Value> {
    let s = |d: &str| json!({"type":"string","description":d});
    let b = |d: &str| json!({"type":"boolean","description":d});
    vec![
        tool_schema("browser_open",
            "Open Damar's own browser in the Presence main panel at an http(s) URL. Never target Damar Core/Presence itself unless the user explicitly requested that internal URL. Tabs share Damar's persistent isolated profile.",
            json!({"url": s("http or https URL"), "newTab": b("open a new tab instead of navigating active"),
                "allowSelf": b("true only when the user explicitly asked to open Damar Core/Presence")}), &["url"]),
        tool_schema("browser_act",
            "Drive Damar's own browser panel: navigate(url), back, forward, reload, click(selector or text plus optional waitFor/waitMs), type(selector, text, submit plus optional waitFor), press(key), scroll(direction, amount), media(mediaAction: status|play|pause|toggle|verify|mute|unmute with optional selector, advanceMs and index for a background tab), wait(waitFor or waitMs), extract(optional index), tabs, tab-new(url), tab-switch(index), tab-close(index), takeover, release, close, state. Normal actions use the active tab; background tabs keep their own history, form and media state, and index lets media be paused or verified without switching tabs. After play, verify that currentTime advances, then pause. Observe returned evidence before claiming success; on ELEMENT_NOT_FOUND/WAIT_TIMEOUT use extract/state and retry with another selector/text or report the blocker honestly.",
            json!({"action": s("action name"),
                  "url": s("URL for navigate or tab-new"),
                  "selector": s("CSS selector for click/type/media or media container"),
                  "text": s("text for click-by-text or text to type"),
                  "waitFor": s("CSS selector or visible text to wait for"),
                  "waitMs": {"type":"number","description":"minimum/extra wait milliseconds (bounded)"},
                  "timeoutMs": {"type":"number","description":"wait timeout milliseconds (bounded)"},
                  "submit": b("submit enclosing form after typing"), "key": s("key for press"),
                  "direction": s("scroll direction: down|up|top|bottom or page number"),
                  "amount": {"type":"number","description":"scroll pixels or pages"},
                  "mediaAction": s("status|play|pause|toggle|verify|mute|unmute"),
                  "advanceMs": {"type":"number","description":"media playback sample window"},
                  "index": {"type":"number","description":"tab index for tab-switch/tab-close, or target background tab for media/extract"},
                  "allowSelf": b("only for explicitly requested Damar Core URL")}), &["action"]),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn url_guard_normalizes_and_blocks_self() {
        assert_eq!(safe_url("").unwrap_err(), "URL_REQUIRED");
        assert_eq!(safe_url("file:///etc/passwd").unwrap_err(), "URL_SCHEME_REFUSED");
        assert_eq!(safe_url("youtube.com").unwrap(), "https://youtube.com");
        assert!(is_self_target_for("http://127.0.0.1:29623/presence/x", 29623));
        assert!(is_self_target_for("https://LOCALHOST:29623/control", 29623));
        assert!(is_self_target_for("http://[::1]:29623/", 29623));
        assert!(is_self_target_for("http://evil.test@127.0.0.1:29623/", 29623));
        assert!(!is_self_target_for("http://127.0.0.1:29624/", 29623));
        assert!(!is_self_target_for("https://youtube.com:29623/", 29623));
        assert_eq!(safe_url_for("http://127.0.0.1:29623/", true, false).unwrap_err(), "BROWSER_SELF_TARGET_REFUSED");
        assert!(safe_url_for("http://127.0.0.1:29623/", true, true).is_ok());
        assert!(safe_url_for("https://youtube.com/", true, false).is_ok());
    }
}

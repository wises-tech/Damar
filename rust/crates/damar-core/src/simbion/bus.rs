//! Action bus: one grounded dispatch path for the whole host.
//!
//! Phase 3 of the "Inang" plan. Every action is resolved through the
//! capability registry, gated by the session epoch / owner authority and the
//! HostGraph grant table (owner grant, or auto-grant after N verified
//! successes), executed by a concrete adapter, then verified from real state
//! and recorded as a receipt. `dry_run` plans without touching the system.
use super::*;
use std::process::{Command, Stdio};
use std::thread;

fn receipt_id(target: &str, verb: &str, args: &Value) -> String {
    let seed = json!([target, verb, args, now_ms()]).to_string();
    format!("sa-{}", &hash(seed.as_bytes())[..24])
}

fn target_path(target: &str) -> Result<PathBuf> {
    target
        .strip_prefix("file-root:")
        .or_else(|| target.strip_prefix("file:"))
        .map(PathBuf::from)
        .ok_or_else(|| "TARGET_NOT_FILE".to_string())
}

fn target_pid(target: &str) -> Result<u32> {
    target
        .strip_prefix("process:")
        .and_then(|s| s.parse::<u32>().ok())
        .ok_or_else(|| "TARGET_NOT_PROCESS".to_string())
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    pub(super) type Hwnd = *mut c_void;
    #[link(name = "user32")]
    extern "system" {
        pub(super) fn SetForegroundWindow(h: Hwnd) -> i32;
        pub(super) fn GetForegroundWindow() -> Hwnd;
        pub(super) fn PostMessageW(h: Hwnd, msg: u32, w: usize, l: isize) -> i32;
        pub(super) fn IsWindow(h: Hwnd) -> i32;
        pub(super) fn BringWindowToTop(h: Hwnd) -> i32;
        pub(super) fn ShowWindow(h: Hwnd, cmd: i32) -> i32;
        pub(super) fn AttachThreadInput(attach: u32, to: u32, join: i32) -> i32;
        pub(super) fn GetWindowThreadProcessId(h: Hwnd, pid: *mut u32) -> u32;
        pub(super) fn GetCurrentThreadId() -> u32;
        pub(super) fn SetFocus(h: Hwnd) -> Hwnd;
        pub(super) fn IsIconic(h: Hwnd) -> i32;
        pub(super) fn SwitchToThisWindow(h: Hwnd, alt: i32);
    }
}

#[cfg(windows)]
fn window_handle(target: &str) -> Result<win::Hwnd> {
    let hex = target
        .strip_prefix("window:")
        .ok_or_else(|| "TARGET_NOT_WINDOW".to_string())?;
    u64::from_str_radix(hex, 16)
        .map(|v| v as win::Hwnd)
        .map_err(|_| "BAD_HWND".into())
}

fn proc_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let out = crate::cmd_new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
            .output();
        out.map(|o| String::from_utf8_lossy(&o.stdout).contains(&format!("\"{pid}\"")))
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        std::path::Path::new(&format!("/proc/{pid}")).exists()
    }
}

fn sh(args: &Value) -> Result<Value> {
    let cmd = args["command"].as_str().ok_or("COMMAND_REQUIRED")?;
    let mut c = if cfg!(windows) {
        let mut c = crate::cmd_new("cmd");
        c.args(["/C", cmd]);
        c
    } else {
        let mut c = crate::cmd_new("sh");
        c.args(["-c", cmd]);
        c
    };
    let out = c.stdin(Stdio::null()).output().map_err(|_| "SHELL_SPAWN")?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok(json!({
        "ok": out.status.success(), "rc": out.status.code(),
        "out": text.chars().take(20000).collect::<String>(), "verified": true
    }))
}

fn read_target(target: &str, args: &Value) -> Result<Value> {
    let path = target_path(target)?;
    let meta = path.metadata().map_err(|_| "UNREADABLE")?;
    if !meta.is_file() || meta.len() > 4 * 1024 * 1024 {
        return Err("UNSAFE_OR_LARGE".into());
    }
    let data = fs::read(&path).map_err(|_| "READ")?;
    let off = args["offset"].as_u64().unwrap_or(0) as usize;
    let limit = args["limit"].as_u64().unwrap_or(4096).min(65536) as usize;
    let slice = data.get(off..(off + limit).min(data.len())).unwrap_or(&[]);
    Ok(json!({
        "bytes": data.len(), "offset": off, "truncated": off + limit < data.len(),
        "text": String::from_utf8_lossy(slice).to_string(),
        "sha256": hash(&data), "verified": data.len() as u64 == meta.len()
    }))
}

fn write_target(target: &str, args: &Value) -> Result<Value> {
    let path = target_path(target)?;
    let text = args["content"].as_str().ok_or("CONTENT_REQUIRED")?;
    let append = args["append"].as_bool().unwrap_or(false);
    if !append {
        undo::keep_previous(&path.to_string_lossy());
    }
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| "WRITE_DIR")?;
    }
    let mut f = if append {
        fs::OpenOptions::new().create(true).append(true).open(&path)
    } else {
        fs::OpenOptions::new().create(true).write(true).truncate(true).open(&path)
    }
    .map_err(|_| "WRITE_OPEN")?;
    f.write_all(text.as_bytes()).map_err(|_| "WRITE")?;
    drop(f);
    let back = fs::read(&path).map_err(|_| "READBACK")?;
    Ok(json!({
        "path": path.to_string_lossy(), "bytes": back.len(),
        "sha256": hash(&back),
        "verified": append || hash(&back) == hash(text.as_bytes())
    }))
}

fn list_target(target: &str) -> Result<Value> {
    let path = target_path(target)?;
    let mut rows = Vec::new();
    for e in fs::read_dir(&path).map_err(|_| "LIST_FAILED")?.flatten().take(500) {
        let Ok(meta) = e.metadata() else { continue };
        rows.push(json!({
            "name": e.file_name().to_string_lossy(), "dir": meta.is_dir(),
            "bytes": if meta.is_file() { json!(meta.len()) } else { Value::Null }
        }));
    }
    Ok(json!({"path": path.to_string_lossy(), "entries": rows, "verified": true}))
}

fn proc_kill(target: &str) -> Result<Value> {
    let pid = target_pid(target)?;
    if pid == std::process::id() || pid == 0 {
        return Err("REFUSE_SELF_OR_ZERO".into());
    }
    #[cfg(windows)]
    {
        let out = crate::cmd_new("taskkill")
            .args(["/PID", &pid.to_string(), "/F"])
            .output()
            .map_err(|_| "KILL_SPAWN")?;
        let _ = out;
    }
    #[cfg(not(windows))]
    {
        let _ = crate::cmd_new("kill").args(["-9", &pid.to_string()]).output();
    }
    let mut gone = false;
    for _ in 0..20 {
        if !proc_alive(pid) {
            gone = true;
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    Ok(json!({"pid": pid, "gone": gone, "verified": gone}))
}

fn app_launch(target: &str, args: &Value) -> Result<Value> {
    let node = hostgraph::find(target).ok_or("UNKNOWN_TARGET")?;
    let mut exe = node["data"]["exe"].as_str().unwrap_or("").to_string();
    if exe.is_empty() || !Path::new(&exe).is_file() {
        if let Some(p) = args["program"].as_str() {
            exe = p.to_string();
        } else {
            return Err("APP_NOT_LAUNCHABLE".into());
        }
    }
    let mut c = crate::cmd_new(&exe);
    if let Some(list) = args["args"].as_array() {
        for v in list {
            if let Some(s) = v.as_str() {
                c.arg(s);
            }
        }
    }
    if let Some(cwd) = args["cwd"].as_str() {
        c.current_dir(cwd);
    }
    c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let child = c.spawn().map_err(|_| "LAUNCH_FAILED")?;
    let pid = child.id();
    thread::sleep(Duration::from_millis(300));
    let alive = proc_alive(pid);
    Ok(json!({"pid": pid, "exe": exe, "alive": alive, "verified": alive}))
}

fn proc_launch(args: &Value) -> Result<Value> {
    let program = args["program"].as_str().ok_or("PROGRAM_REQUIRED")?;
    let mut c = crate::cmd_new(program);
    if let Some(list) = args["args"].as_array() {
        for v in list {
            if let Some(s) = v.as_str() {
                c.arg(s);
            }
        }
    }
    if let Some(cwd) = args["cwd"].as_str() {
        c.current_dir(cwd);
    }
    c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let child = c.spawn().map_err(|_| "LAUNCH_FAILED")?;
    let pid = child.id();
    thread::sleep(Duration::from_millis(250));
    let alive = proc_alive(pid);
    Ok(json!({"pid": pid, "alive": alive, "program": program, "verified": alive}))
}

fn proc_open(args: &Value) -> Result<Value> {
    let path = args["path"].as_str().ok_or("PATH_REQUIRED")?;
    #[cfg(windows)]
    let child = crate::cmd_new("cmd")
        .args(["/C", "start", "", path])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    #[cfg(not(windows))]
    let child = crate::cmd_new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let ok = child.is_ok();
    Ok(json!({"path": path, "spawned": ok, "verified": ok}))
}

fn window_focus(target: &str) -> Result<Value> {
    #[cfg(windows)]
    {
        let h = window_handle(target)?;
        let mut requested = false;
        unsafe {
            if win::IsWindow(h) == 0 {
                return Err("WINDOW_NOT_FOUND".into());
            }
            if win::IsIconic(h) != 0 {
                win::ShowWindow(h, 9); // SW_RESTORE
            } else {
                win::ShowWindow(h, 5); // SW_SHOW
            }
            requested |= win::SetForegroundWindow(h) != 0;
            if win::GetForegroundWindow() != h {
                let fg = win::GetForegroundWindow();
                let fg_thread = win::GetWindowThreadProcessId(fg, std::ptr::null_mut());
                let cur_thread = win::GetCurrentThreadId();
                let attached = fg_thread != 0
                    && fg_thread != cur_thread
                    && win::AttachThreadInput(cur_thread, fg_thread, 1) != 0;
                requested |= win::BringWindowToTop(h) != 0;
                requested |= win::SetForegroundWindow(h) != 0;
                win::SetFocus(h);
                if attached {
                    win::AttachThreadInput(cur_thread, fg_thread, 0);
                }
            }
            if win::GetForegroundWindow() != h {
                win::SwitchToThisWindow(h, 1);
            }
        }
        let mut now = unsafe { win::GetForegroundWindow() };
        for _ in 0..12 {
            if now == h {
                break;
            }
            thread::sleep(Duration::from_millis(40));
            now = unsafe { win::GetForegroundWindow() };
        }
        Ok(json!({
            "hwnd": format!("{:x}", h as usize),
            "requested": requested,
            "verified": now == h
        }))
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err("WINDOW_CONTROL_UNSUPPORTED".into())
    }
}

fn window_close(target: &str) -> Result<Value> {
    #[cfg(windows)]
    {
        let h = window_handle(target)?;
        unsafe {
            win::PostMessageW(h, 0x0010, 0, 0);
        }
        let mut gone = false;
        for _ in 0..30 {
            if unsafe { win::IsWindow(h) } == 0 {
                gone = true;
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        Ok(json!({"hwnd": format!("{:x}", h as usize), "gone": gone, "verified": gone}))
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err("WINDOW_CONTROL_UNSUPPORTED".into())
    }
}

/// Whether a UIA worker response proves the requested operation happened.
/// The worker reports per-op fields (invoked/focused/verified/found) and not a
/// single `verified` flag; without this mapping a successful `invoke` produced
/// a receipt with `verified:false`, which the control layer turned into
/// POSTCONDITION_FAILED_DO_NOT_REPEAT even though the button was clicked.
fn uia_verified(op: &str, v: &Value) -> bool {
    match op {
        "invoke" => v["invoked"].as_bool() == Some(true),
        "focus" => v["focused"].as_bool() == Some(true),
        "set" | "type" => v["verified"].as_bool() == Some(true),
        _ => v["found"].as_bool() == Some(true),
    }
}

/// UIA adapter: reuse the persistent UIA worker shared with computer-use
/// instead of spawning a fresh PowerShell process per verb.
fn uia(target: &str, args: &Value, op: &str) -> Result<Value> {
    let _ = (target, args, op);
    #[cfg(windows)]
    {
        let mut req = if args.is_object() {
            args.clone()
        } else {
            json!({})
        };
        req["op"] = json!(op);
        if let Some(hex) = target.strip_prefix("window:") {
            req["hwnd"] = json!(hex);
        }
        let mut v = crate::cu_fast::simbion_op(&req, Duration::from_secs(20))?;
        if let Some(code) = v["error"].as_str() {
            return Err(if code.starts_with("UIA_") {
                code.to_string()
            } else {
                format!("UIA_{code}")
            });
        }
        if v.get("verified").is_none() {
            v["verified"] = json!(uia_verified(op, &v));
        }
        Ok(v)
    }
    #[cfg(not(windows))]
    {
        let _ = (args, op);
        Err("UIA_UNSUPPORTED".into())
    }
}

fn net(args: &Value) -> Result<Value> {
    let url = args["url"].as_str().ok_or("URL_REQUIRED")?;
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("URL_SCHEME".into());
    }
    let limit = args["limit"].as_u64().unwrap_or(4000).min(64000) as usize;
    match ureq::get(url).timeout(Duration::from_secs(15)).call() {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.into_string().unwrap_or_default();
            Ok(json!({
                "url": url, "status": status, "bytes": text.len(),
                "body": text.chars().take(limit).collect::<String>(), "verified": true
            }))
        }
        Err(ureq::Error::Status(status, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            Ok(json!({
                "url": url, "status": status, "bytes": text.len(),
                "body": text.chars().take(limit).collect::<String>(), "verified": true
            }))
        }
        Err(e) => Err(format!("NET_FAILED: {e}")),
    }
}

/// Remove one startup entry by its HostGraph id (`startup:<source>:<name>`).
fn startup_remove(target: &str) -> Result<Value> {
    let rest = target.strip_prefix("startup:").ok_or("TARGET_NOT_STARTUP")?;
    let (source, name) = rest.split_once(':').ok_or("BAD_STARTUP_ID")?;
    if name.is_empty() {
        return Err("BAD_STARTUP_NAME".into());
    }
    match source {
        "hkcu-run" | "hklm-run" => {
            #[cfg(windows)]
            {
                let key = if source == "hkcu-run" {
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
                } else {
                    r"HKLM\Software\Microsoft\Windows\CurrentVersion\Run"
                };
                let out = crate::cmd_new("reg")
                    .args(["delete", key, "/v", name, "/f"])
                    .output()
                    .map_err(|_| "REG_SPAWN")?;
                let still = crate::cmd_new("reg")
                    .args(["query", key, "/v", name])
                    .output()
                    .map(|o| o.status.success())
                    .unwrap_or(false);
                Ok(json!({
                    "source": source, "name": name, "removed": !still,
                    "verified": !still, "rc": out.status.code()
                }))
            }
            #[cfg(not(windows))]
            {
                Err("STARTUP_SOURCE_UNSUPPORTED".into())
            }
        }
        "startup-folder" => {
            #[cfg(windows)]
            {
                let dir = PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default())
                    .join("Microsoft")
                    .join("Windows")
                    .join("Start Menu")
                    .join("Programs")
                    .join("Startup");
                let path = dir.join(name);
                if path.parent() != Some(dir.as_path()) {
                    return Err("BAD_STARTUP_NAME".into());
                }
                let removed = if path.is_file() {
                    fs::remove_file(&path).is_ok()
                } else {
                    false
                };
                Ok(json!({
                    "source": source, "name": name, "removed": removed,
                    "verified": !path.exists()
                }))
            }
            #[cfg(not(windows))]
            {
                Err("STARTUP_SOURCE_UNSUPPORTED".into())
            }
        }
        "xdg-autostart" => {
            let base = std::env::var_os("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .or_else(|| {
                    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config"))
                })
                .ok_or("NO_CONFIG_DIR")?;
            let path = base.join("autostart").join(name);
            if path.parent().and_then(|p| p.file_name()).is_none() {
                return Err("BAD_STARTUP_NAME".into());
            }
            let removed = if path.is_file() {
                fs::remove_file(&path).is_ok()
            } else {
                false
            };
            Ok(json!({
                "source": source, "name": name, "removed": removed,
                "verified": !path.is_file()
            }))
        }
        _ => Err("UNKNOWN_STARTUP_SOURCE".into()),
    }
}

/// Restore/focus the target window before an input-bearing UIA verb so a
/// minimized or background window is on-screen and accepts input.
fn focus_for_uia_action(target: &str, op: &str) {
    if !matches!(op, "type" | "invoke" | "set" | "focus") {
        return;
    }
    if target.starts_with("window:") {
        let _ = window_focus(target);
    }
}

fn execute(target: &str, verb: &str, args: &Value) -> Result<Value> {
    match verb {
        "shell" => sh(args),
        "read" => read_target(target, args),
        "write" => write_target(target, args),
        "list" => list_target(target),
        "open" => proc_open(args),
        "launch" => {
            if target.starts_with("app:") {
                app_launch(target, args)
            } else {
                proc_launch(args)
            }
        }
        "inspect" => {
            if target.starts_with("process:") {
                let pid = target_pid(target)?;
                Ok(json!({"pid": pid, "alive": proc_alive(pid), "verified": true}))
            } else {
                let node = hostgraph::find(target).ok_or("UNKNOWN_TARGET")?;
                Ok(json!({"node": node, "verified": true}))
            }
        }
        "kill" => proc_kill(target),
        "focus" => window_focus(target),
        "close" => window_close(target),
        "type" => {
            focus_for_uia_action(target, "type");
            uia(target, args, "type")
        }
        v if v.starts_with("uia.") => {
            focus_for_uia_action(target, &v[4..]);
            uia(target, args, &v[4..])
        }
        "screen" => sense::capture(args),
        "keys.start" => sense::keys_start(),
        "keys.dump" => sense::keys_dump(args),
        "keys.stop" => sense::keys_stop(),
        "net" => net(args),
        "remove" => startup_remove(target),
        _ => Err("VERB_NOT_IMPLEMENTED".into()),
    }
}

/// Hardening: heavy verbs are throttled per (target, verb) and every live
/// action counts against a global per-minute window.
fn rate_gate(target: &str, verb: &str) -> Result<()> {
    use std::collections::HashMap;
    static LAST: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();
    static WINDOW: OnceLock<Mutex<(u64, u32)>> = OnceLock::new();
    let now = now_ms();
    let heavy = matches!(
        verb,
        "shell" | "launch" | "kill" | "focus" | "close" | "keys.start" | "screen"
    );
    if heavy {
        let map = LAST.get_or_init(|| Mutex::new(HashMap::new()));
        let mut m = map.lock().map_err(|_| "RATE_FAULT")?;
        let key = format!("{target}|{verb}");
        if let Some(prev) = m.get(&key) {
            if now.saturating_sub(*prev) < 200 {
                return Err("RATE_LIMITED".into());
            }
        }
        m.insert(key, now);
        if m.len() > 2048 {
            m.retain(|_, t| now.saturating_sub(*t) < 3_600_000);
        }
    }
    let w = WINDOW.get_or_init(|| Mutex::new((now, 0)));
    let mut wg = w.lock().map_err(|_| "RATE_FAULT")?;
    if now.saturating_sub(wg.0) > 60_000 {
        *wg = (now, 0);
    }
    if wg.1 >= 600 {
        return Err("RATE_LIMITED".into());
    }
    wg.1 += 1;
    Ok(())
}

/// Hardening: two-man rule for the most dangerous actions. The first call on
/// a dangerous verb (kill, remove, or a destructive shell) returns a nonce
/// challenge `TWO_MAN_REQUIRED`; a second call with `confirm: <nonce>` within
/// two minutes executes it. Only the owner who sees the first result can
/// confirm, so a single mis-issued command cannot complete alone.
fn two_man_gate(a: &Value, target: &str, verb: &str, args: &Value) -> Result<()> {
    let critical = || -> bool {
        let Some(node) = hostgraph::find(target) else {
            return false;
        };
        let exe = node["data"]["exe"]
            .as_str()
            .or_else(|| node["label"].as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        ["lsass.exe", "csrss.exe", "wininit.exe", "winlogon.exe", "services.exe",
         "smss.exe", "explorer.exe", "damar.exe", "svchost.exe", "system"]
            .iter()
            .any(|c| exe == *c || exe.ends_with(&format!("\\{c}")))
    };
    let dangerous = verb == "remove"
        || (verb == "kill" && critical())
        || (verb == "shell"
            && args["command"]
                .as_str()
                .map(|c| {
                    let c = c.to_ascii_lowercase();
                    ["remove-item", "rmdir", "del ", "erase ", "format-volume",
                     "uninstall", "winget remove", "reg delete"]
                        .iter()
                        .any(|p| c.contains(p))
                })
                .unwrap_or(false));
    if !dangerous {
        return Ok(());
    }
    let dir = store().join("twoman");
    if let Some(confirm) = a["confirm"].as_str() {
        let ok = confirm.len() == 16
            && confirm.chars().all(|c| c.is_ascii_hexdigit())
            && dir.join(format!("{confirm}.json")).is_file();
        if ok {
            let _ = fs::remove_file(dir.join(format!("{confirm}.json")));
            return Ok(());
        }
        return Err("TWO_MAN_INVALID".into());
    }
    fs::create_dir_all(&dir).map_err(|_| "TWO_MAN_DIR")?;
    let now = now_ms();
    if let Ok(rd) = fs::read_dir(&dir) {
        for e in rd.flatten() {
            let stale = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| now.saturating_sub(d.as_millis() as u64) > 120_000)
                .unwrap_or(true);
            if stale {
                let _ = fs::remove_file(e.path());
            }
        }
    }
    let nonce = hex_bytes(&random_bytes(8));
    crate::atomic_write(
        &dir.join(format!("{nonce}.json")),
        json!({"target": target, "verb": verb, "at_ms": now}).to_string().as_bytes(),
    )?;
    Err(format!("TWO_MAN_REQUIRED:{nonce}"))
}

/// `simbion.act` control surface.
pub(crate) fn act(a: &Value) -> Result<Value> {
    let requested = a["target"].as_str().ok_or("TARGET_REQUIRED")?;
    let resolved = hostgraph::resolve_target(requested);
    let target = resolved.as_str();
    let verb = a["verb"].as_str().ok_or("VERB_REQUIRED")?;
    let started = Instant::now();
    let cap = affordance::resolve(target, verb)?;
    let args = &a["args"];
    let dry = a.get("dry_run").and_then(Value::as_bool).unwrap_or(false);
    if dry {
        return Ok(json!({
            "target": target, "verb": verb, "plan": cap, "dry_run": true, "executed": false
        }));
    }
    if authority_mode() == "read-only" {
        return Err("READ_ONLY_PROFILE".into());
    }
    let v5 = cognition_v5::guard(&data_dir(), None)?;
    let epoch = state()?.epoch;
    rate_gate(target, verb)?;
    two_man_gate(a, target, verb, args)?;
    let source = hostgraph::authorize(target, verb, a["grant"].as_bool().unwrap_or(false))?;
    let out = execute(target, verb, args)?;
    if state()?.epoch != epoch {
        return Err("CANCELLED".into());
    }
    cognition_v5::guard(&data_dir(), Some(v5)).map_err(|_| "CANCELLED")?;
    let verified = out["verified"].as_bool().unwrap_or(false);
    let id = receipt_id(target, verb, args);
    let receipt = json!({
        "schema": 1, "id": id, "target": target, "verb": verb, "grant": source,
        "status": if verified { "VERIFIED" } else { "UNKNOWN" },
        "verified": verified, "retry": false, "partial_possible": !verified,
        "elapsed_ms": started.elapsed().as_millis(), "observed": out,
    });
    let dir = store().join(&id);
    let _ = fs::create_dir_all(&dir);
    let _ = create(&dir.join("result.json"), receipt.to_string().as_bytes());
    let _ = hostgraph::add_event("action", target, &json!({
        "verb": verb, "grant": source, "verified": verified, "receipt": id
    }));
    let _ = super::guardian::record("action", target, &json!({
        "verb": verb, "grant": source, "verified": verified, "receipt": id
    }));
    if verified {
        hostgraph::record_success(target, verb);
        super::world::observe(target, verb);
    }
    let belief = dnoi::runtime::record(
        &data_dir(),
        "simbion.act",
        verb,
        "simbion_host",
        Some(verified),
    );
    Ok(json!({"id": id, "receipt": receipt, "dnoi": belief}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uia_verified_maps_worker_fields_per_op() {
        assert!(uia_verified("invoke", &json!({"found": true, "invoked": true})));
        assert!(!uia_verified("invoke", &json!({"found": true, "invoked": false})));
        assert!(!uia_verified("invoke", &json!({"found": false})));
        assert!(uia_verified("focus", &json!({"found": true, "focused": true})));
        assert!(!uia_verified("focus", &json!({"found": true})));
        assert!(uia_verified("set", &json!({"found": true, "verified": true})));
        assert!(!uia_verified("set", &json!({"found": true, "verified": false})));
        assert!(uia_verified("inventory", &json!({"found": true, "elements": []})));
        assert!(!uia_verified("inventory", &json!({"found": false})));
        assert!(uia_verified("read", &json!({"found": true, "value": "x"})));
    }
}

//! Simbion host discovery: an active, lightweight, read-only sense organ.
//!
//! Owner order 2026-12-30: Simbion is a living host, not something that only
//! wakes when injected. Every second it looks for what it can reach on the
//! owner's own PC (windows, processes, shallow file roots, Damar organs and
//! browser surface), maps the actions each node affords, and keeps a live
//! registry. It never changes the system on its own: discovery is read-only,
//! every change is audited, and the owner can switch it off. Control happens
//! only through the existing grounded paths (Core API, damar_ui ack, UIA,
//! browser, file tools) after an owner command, verified from real state,
//! never from a screenshot.

use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

static ENABLED: AtomicBool = AtomicBool::new(true);
static STARTED: AtomicBool = AtomicBool::new(false);
static TICK: AtomicU64 = AtomicU64::new(0);

fn registry() -> &'static Mutex<Value> {
    static R: OnceLock<Mutex<Value>> = OnceLock::new();
    R.get_or_init(|| {
        Mutex::new(json!({
            "enabled": true, "tick": 0, "updatedAtMs": 0,
            "windows": [], "processes": [], "files": [], "organs": organs(),
            "note": "penemuan aktif belum tick pertama"
        }))
    })
}

fn organs() -> Value {
    json!([
        {"id":"organ:matadewa","label":"Mata Dewa","kind":"organ",
         "actions":["open","cctv","fly","layer","inventory","state"],
         "verify":"damar-ui-ack state kamera panel dan koordinat globe"},
        {"id":"organ:presence","label":"Idle Presence","kind":"organ",
         "actions":["open","click","type","inventory","state"],
         "verify":"ack Core dan inventaris elemen nyata"},
        {"id":"organ:browser","label":"Browser Damar","kind":"organ",
         "actions":["open","navigate","tab","inventory","state"],
         "verify":"tab dan URL dari state browser"},
        {"id":"organ:control","label":"Control","kind":"organ",
         "actions":["open","crud","inventory","state"],
         "verify":"API Core ke penyimpanan asli"},
        {"id":"organ:files","label":"File owner","kind":"file-root",
         "actions":["list","read","write","open"],
         "verify":"metadata dan isi file nyata, hapus hanya izin eksplisit"},
        {"id":"organ:apps","label":"Aplikasi Windows owner","kind":"app",
         "actions":["focus","uia-inventory","uia-invoke","type"],
         "verify":"pohon UIA dan state jendela, bukan screenshot"}
    ])
}

pub(crate) fn set_enabled(on: bool) -> Value {
    ENABLED.store(on, Ordering::SeqCst);
    audit(json!({"event": if on {"discovery-on"} else {"discovery-off"}, "atMs": super::now_ms()}));
    if let Ok(mut r) = registry().lock() {
        r["enabled"] = json!(on);
    }
    json!({"enabled": on, "revocable": true, "readOnlyDiscovery": true})
}

pub(crate) fn snapshot() -> Value {
    registry()
        .lock()
        .map(|r| r.clone())
        .unwrap_or_else(|_| json!({"enabled": ENABLED.load(Ordering::SeqCst), "error": "REGISTRY_FAULT"}))
}

fn audit(entry: Value) {
    let dir = super::data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("simbion-host-audit.jsonl");
    // Keep the audit bounded: rotate at 2 MiB to a single .1 file.
    if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > 2 * 1024 * 1024 {
        let _ = std::fs::rename(&path, dir.join("simbion-host-audit.jsonl.1"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{entry}");
    }
}

#[cfg(windows)]
fn windows_list() -> Vec<Value> {
    use std::ffi::c_void;
    type Hwnd = *mut c_void;
    extern "system" {
        fn EnumWindows(cb: extern "system" fn(Hwnd, isize) -> i32, lparam: isize) -> i32;
        fn IsWindowVisible(h: Hwnd) -> i32;
        fn GetWindowTextLengthW(h: Hwnd) -> i32;
        fn GetWindowTextW(h: Hwnd, buf: *mut u16, max: i32) -> i32;
        fn GetClassNameW(h: Hwnd, buf: *mut u16, max: i32) -> i32;
        fn GetWindowThreadProcessId(h: Hwnd, pid: *mut u32) -> u32;
        fn GetForegroundWindow() -> Hwnd;
    }
    extern "system" fn cb(h: Hwnd, lparam: isize) -> i32 {
        unsafe {
            if IsWindowVisible(h) == 0 || GetWindowTextLengthW(h) == 0 {
                return 1;
            }
            let mut title = [0u16; 256];
            let n = GetWindowTextW(h, title.as_mut_ptr(), 256);
            let mut class = [0u16; 128];
            let m = GetClassNameW(h, class.as_mut_ptr(), 128);
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            let out = &mut *(lparam as *mut Vec<Value>);
            if out.len() < 80 {
                out.push(json!({
                    "id": format!("window:{:x}", h as usize),
                    "kind": "window",
                    "title": String::from_utf16_lossy(&title[..n.max(0) as usize]),
                    "class": String::from_utf16_lossy(&class[..m.max(0) as usize]),
                    "pid": pid,
                    "actions": ["focus", "uia-inventory", "uia-invoke", "type", "close"]
                }));
            }
        }
        1
    }
    let mut out: Vec<Value> = Vec::new();
    unsafe {
        EnumWindows(cb, &mut out as *mut Vec<Value> as isize);
        let fg = GetForegroundWindow();
        for w in out.iter_mut() {
            if w["id"].as_str() == Some(&format!("window:{:x}", fg as usize)) {
                w["foreground"] = json!(true);
            }
        }
    }
    out
}

#[cfg(not(windows))]
fn windows_list() -> Vec<Value> {
    Vec::new()
}

#[cfg(windows)]
fn process_path(pid: u32) -> String {
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut std::ffi::c_void;
        fn QueryFullProcessImageNameW(
            h: *mut std::ffi::c_void,
            flags: u32,
            buf: *mut u16,
            size: *mut u32,
        ) -> i32;
        fn CloseHandle(h: *mut std::ffi::c_void) -> i32;
    }
    unsafe {
        let h = OpenProcess(0x1000, 0, pid);
        if h.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(h);
        if ok != 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::new()
        }
    }
}

#[cfg(windows)]
fn processes_list() -> Vec<Value> {
    // Toolhelp snapshot: pid + exe name only, no command lines, no secrets.
    #[repr(C)]
    struct Entry {
        size: u32,
        usage: u32,
        pid: u32,
        heap: usize,
        module: u32,
        threads: u32,
        parent: u32,
        pri: i32,
        flags: u32,
        exe: [u16; 260],
    }
    extern "system" {
        fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> *mut std::ffi::c_void;
        fn Process32FirstW(snap: *mut std::ffi::c_void, e: *mut Entry) -> i32;
        fn Process32NextW(snap: *mut std::ffi::c_void, e: *mut Entry) -> i32;
        fn CloseHandle(h: *mut std::ffi::c_void) -> i32;
    }
    let mut out = Vec::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(0x2, 0);
        if snap.is_null() || snap as isize == -1 {
            return out;
        }
        let mut e = Entry {
            size: std::mem::size_of::<Entry>() as u32,
            usage: 0, pid: 0, heap: 0, module: 0, threads: 0, parent: 0,
            pri: 0, flags: 0, exe: [0; 260],
        };
        let mut ok = Process32FirstW(snap, &mut e);
        while ok != 0 && out.len() < 400 {
            let len = e.exe.iter().position(|c| *c == 0).unwrap_or(260);
            out.push(json!({
                "id": format!("process:{}", e.pid), "kind": "process",
                "pid": e.pid, "parentPid": e.parent,
                "exe": String::from_utf16_lossy(&e.exe[..len]),
                "path": process_path(e.pid),
                "actions": ["inspect", "focus-window"]
            }));
            ok = Process32NextW(snap, &mut e);
        }
        CloseHandle(snap);
    }
    out
}

#[cfg(not(windows))]
fn processes_list() -> Vec<Value> {
    Vec::new()
}

/// Startup entries: Run keys (HKCU/HKLM), Startup folder, and XDG autostart.
#[cfg(windows)]
fn startup_list() -> Vec<Value> {
    use std::process::Command;
    let mut out = Vec::new();
    for (key, source) in [
        (r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "hkcu-run"),
        (r"HKLM\Software\Microsoft\Windows\CurrentVersion\Run", "hklm-run"),
    ] {
        let Ok(o) = crate::cmd_new("reg").args(["query", key]).output() else {
            continue;
        };
        let text = String::from_utf8_lossy(&o.stdout).to_string();
        for line in text.lines() {
            let t = line.trim();
            if !t.contains("REG_") {
                continue;
            }
            let parts: Vec<&str> = t.split("    ").map(str::trim).filter(|s| !s.is_empty()).collect();
            if parts.len() >= 3 && parts[1].starts_with("REG_") {
                let name = parts[0];
                let cmd = parts[2..].join("    ");
                out.push(json!({
                    "id": format!("startup:{}:{}", source, name),
                    "kind": "startup", "name": name, "command": cmd,
                    "source": source, "actions": ["inspect", "remove"]
                }));
            }
        }
    }
    if let Some(profile) = std::env::var_os("APPDATA") {
        let dir = PathBuf::from(profile)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("Startup");
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for e in entries.flatten() {
                out.push(json!({
                    "id": format!("startup:folder:{}", e.file_name().to_string_lossy()),
                    "kind": "startup", "name": e.file_name().to_string_lossy(),
                    "command": e.path().to_string_lossy(), "source": "startup-folder",
                    "actions": ["inspect", "remove"]
                }));
            }
        }
    }
    out.truncate(200);
    out
}
#[cfg(not(windows))]
fn startup_list() -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(cfg) = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
    {
        if let Ok(entries) = std::fs::read_dir(cfg.join("autostart")) {
            for e in entries.flatten() {
                out.push(json!({
                    "id": format!("startup:xdg:{}", e.file_name().to_string_lossy()),
                    "kind": "startup", "name": e.file_name().to_string_lossy(),
                    "command": e.path().to_string_lossy(), "source": "xdg-autostart",
                    "actions": ["inspect", "remove"]
                }));
            }
        }
    }
    out
}

/// Listening TCP endpoints with owning pid.
#[cfg(windows)]
fn network_list() -> Vec<Value> {
    use std::process::Command;
    let Ok(o) = crate::cmd_new("netstat").args(["-ano", "-p", "tcp"]).output() else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&o.stdout).to_string();
    let mut out = Vec::new();
    for line in text.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.len() >= 5 && p[0] == "TCP" && p[3] == "LISTENING" {
            out.push(json!({
                "id": format!("net:tcp:{}", p[1]), "kind": "net", "proto": "tcp",
                "local": p[1], "state": p[3], "pid": p[4].parse::<u32>().unwrap_or(0),
                "actions": ["inspect", "close"]
            }));
            if out.len() >= 200 {
                break;
            }
        }
    }
    out
}
#[cfg(not(windows))]
fn network_list() -> Vec<Value> {
    Vec::new()
}

/// Installed applications from the Uninstall registry keys, including the
/// executable icon path so a node can be launched later.
#[cfg(windows)]
fn reg_value(t: &str, key: &str) -> Option<String> {
    let rest = t.strip_prefix(key)?.trim_start();
    if !rest.starts_with("REG_") {
        return None;
    }
    Some(rest.splitn(2, "    ").nth(1).unwrap_or("").trim().to_string())
}

#[cfg(windows)]
fn clean_icon(raw: &str) -> String {
    let mut s = raw.trim().trim_matches('"').to_string();
    if let Some((head, tail)) = s.rsplit_once(',') {
        if tail.chars().all(|c| c.is_ascii_digit()) {
            s = head.trim().trim_matches('"').to_string();
        }
    }
    s
}

#[cfg(windows)]
fn reg_default(t: &str) -> Option<String> {
    let rest = t.strip_prefix("(Default)")?.trim_start();
    if !rest.starts_with("REG_") {
        return None;
    }
    Some(rest.splitn(2, "    ").nth(1).unwrap_or("").trim().to_string())
}

#[cfg(windows)]
fn push_app(
    out: &mut Vec<Value>,
    seen_name: &mut BTreeSet<String>,
    seen_exe: &mut BTreeSet<String>,
    name: &str,
    exe: &str,
    location: &str,
    source: &str,
    appid: &str,
) {
    let name = name.trim();
    if name.is_empty() || out.len() >= 600 {
        return;
    }
    let exe = exe.trim();
    let base = exe
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(exe)
        .trim_matches('"')
        .to_ascii_lowercase();
    if !base.is_empty() && !seen_exe.insert(base) {
        return;
    }
    if !seen_name.insert(name.to_ascii_lowercase()) {
        return;
    }
    let mut v = json!({
        "id": format!("app:{}", &super::hash(name.as_bytes())[..16]),
        "kind": "app", "name": name, "exe": exe, "location": location,
        "source": source, "actions": ["inspect", "launch", "wire"]
    });
    if !appid.trim().is_empty() {
        v["appid"] = json!(appid.trim());
    }
    out.push(v);
}

#[cfg(windows)]
fn apps_list() -> Vec<Value> {
    let mut out = Vec::new();
    let mut seen_name = BTreeSet::new();
    let mut seen_exe = BTreeSet::new();
    for root in [
        r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    ] {
        let Ok(o) = crate::cmd_new("reg").args(["query", root, "/s"]).output() else {
            continue;
        };
        let text = String::from_utf8_lossy(&o.stdout).to_string();
        let mut name: Option<String> = None;
        let mut exe = String::new();
        let mut location = String::new();
        for line in text.lines() {
            if line.starts_with("HKEY_") {
                if let Some(n) = name.take() {
                    push_app(&mut out, &mut seen_name, &mut seen_exe, &n, &exe, &location, "uninstall", "");
                }
                exe.clear();
                location.clear();
                continue;
            }
            let t = line.trim();
            if let Some(v) = reg_value(t, "DisplayName") {
                name = Some(v);
            } else if let Some(v) = reg_value(t, "DisplayIcon") {
                let c = clean_icon(&v);
                if c.to_lowercase().ends_with(".exe") {
                    exe = c;
                }
            } else if let Some(v) = reg_value(t, "InstallLocation") {
                location = v;
            }
        }
        if let Some(n) = name.take() {
            push_app(&mut out, &mut seen_name, &mut seen_exe, &n, &exe, &location, "uninstall", "");
        }
        if out.len() >= 600 {
            break;
        }
    }
    // Registered applications (also covers tools that have no Uninstall entry).
    for root in [
        r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
        r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\App Paths",
    ] {
        let Ok(o) = crate::cmd_new("reg").args(["query", root, "/s"]).output() else {
            continue;
        };
        let text = String::from_utf8_lossy(&o.stdout).to_string();
        let mut subkey = String::new();
        for line in text.lines() {
            if line.starts_with("HKEY_") {
                subkey = line.rsplit('\\').next().unwrap_or("").to_string();
                continue;
            }
            let Some(exe) = reg_default(line.trim()) else { continue };
            if !exe.to_ascii_lowercase().ends_with(".exe") {
                continue;
            }
            let label = Path::new(&exe)
                .file_stem()
                .and_then(|s| s.to_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&subkey)
                .to_string();
            let location = Path::new(&exe)
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            push_app(&mut out, &mut seen_name, &mut seen_exe, &label, &exe, &location, "app-paths", "");
        }
    }
    // Start menu applications, including packaged/UWP entries that have no exe.
    let script = r#"$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Get-StartApps | ForEach-Object { $_.Name + '|' + $_.AppID }"#;
    if let Ok(text) = super::ps_run("apps.ps1", script, b"", Duration::from_secs(20)) {
        for line in text.lines() {
            let Some((name, appid)) = line.split_once('|') else { continue };
            push_app(
                &mut out,
                &mut seen_name,
                &mut seen_exe,
                name,
                "",
                "",
                "start-apps",
                appid,
            );
        }
    }
    out
}
#[cfg(not(windows))]
fn apps_list() -> Vec<Value> {
    Vec::new()
}

/// Every visible process with a window gets an app node even when it has no
/// installer entry, so new/portable applications are wired automatically.
fn running_apps(mut apps: Vec<Value>, windows: &[Value], processes: &[Value]) -> Vec<Value> {
    for w in windows {
        let pid = w["pid"].as_u64().unwrap_or(0);
        if pid == 0 {
            continue;
        }
        let Some(proc) = processes
            .iter()
            .find(|p| p["pid"].as_u64() == Some(pid))
        else {
            continue;
        };
        let exe = proc["exe"].as_str().unwrap_or("");
        let path = proc["path"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(exe);
        let title = w["title"].as_str().unwrap_or("");
        if super::hostgraph::match_app(&apps, exe, title).is_some() {
            continue;
        }
        let base = super::wire::base_name(exe);
        if base.is_empty() {
            continue;
        }
        let id = format!("app:exe:{}", &super::hash(base.as_bytes())[..16]);
        if apps.iter().any(|a| a["id"].as_str() == Some(id.as_str())) {
            continue;
        }
        let clean = title.split(" - ").last().unwrap_or(title).trim();
        let name = if clean.is_empty() { base } else { clean.to_string() };
        apps.push(json!({
            "id": id, "kind": "app", "name": name, "exe": path, "location": "",
            "source": "running-window", "actions": ["inspect", "launch", "wire"]
        }));
    }
    apps
}

fn shallow_files() -> Vec<Value> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let home = PathBuf::from(home);
        for name in ["Desktop", "Documents", "Downloads"] {
            roots.push(home.join(name));
        }
    }
    roots.push(super::workspace_root());
    let mut out = Vec::new();
    for root in roots {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        let mut names: Vec<Value> = Vec::new();
        for e in entries.flatten().take(200) {
            let Ok(meta) = e.metadata() else { continue };
            names.push(json!({
                "name": e.file_name().to_string_lossy(),
                "dir": meta.is_dir(),
                "bytes": if meta.is_file() { json!(meta.len()) } else { Value::Null }
            }));
        }
        out.push(json!({
            "id": format!("file-root:{}", root.display()), "kind": "file-root",
            "path": root.to_string_lossy(), "entries": names.len(),
            "sample": names.into_iter().take(25).collect::<Vec<_>>(),
            "actions": ["list", "read", "write", "open"]
        }));
    }
    out
}


fn classify(path: &std::path::Path, meta: &std::fs::Metadata) -> Value {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let (kind, parser, actions): (&str, &str, Vec<&str>) = match ext.as_str() {
        "txt" | "md" | "log" => ("document", "text-lines", vec!["read", "search", "append", "open"]),
        "json" => ("data", "json-keys", vec!["read", "query", "patch", "open"]),
        "csv" | "tsv" => ("data", "csv-header", vec!["read", "query", "open"]),
        "html" | "htm" => ("web", "dom-tags", vec!["open-browser", "inventory", "click", "type"]),
        "js" | "ts" | "py" | "rs" | "ps1" | "bat" | "cmd" | "sh" => ("code", "source-symbols", vec!["read", "edit", "open"]),
        "exe" | "msi" | "dll" => ("application", "pe-header", vec!["inspect", "uia-inventory-after-launch"]),
        "png" | "jpg" | "jpeg" | "gif" | "webp" => ("image", "image-header", vec!["view", "edit", "open"]),
        "mp4" | "mkv" | "mov" | "webm" => ("video", "media-probe", vec!["play", "probe", "edit"]),
        "mp3" | "wav" | "flac" | "ogg" => ("audio", "media-probe", vec!["play", "probe", "transcribe"]),
        "zip" | "7z" | "rar" => ("archive", "archive-list", vec!["list", "list"]),
        "pdf" | "docx" | "xlsx" | "pptx" => ("document", "office-extract", vec!["read", "extract", "open"]),
        _ if meta.is_dir() => ("folder", "directory", vec!["list", "watch", "open"]),
        _ => ("file", "magic-bytes", vec!["inspect", "open"]),
    };
    // Map reachable elements without damaging the original: read at most
    // 64 KiB of text-like files and list headings, keys, or header columns.
    let mut elements: Vec<String> = Vec::new();
    if meta.is_file() && meta.len() <= 4 * 1024 * 1024
        && matches!(ext.as_str(), "txt" | "md" | "log" | "json" | "csv" | "tsv" | "html" | "htm" | "js" | "ts" | "py" | "rs" | "ps1")
    {
        if let Ok(bytes) = std::fs::read(path) {
            let text = String::from_utf8_lossy(&bytes[..bytes.len().min(65536)]);
            for line in text.lines().take(400) {
                let t = line.trim();
                if t.starts_with('#') || t.starts_with("fn ") || t.starts_with("function ")
                    || t.starts_with("def ") || t.starts_with("class ")
                {
                    elements.push(t.chars().take(100).collect());
                } else if ext == "csv" || ext == "tsv" {
                    elements.extend(t.split([',', '\t']).take(12).map(|c| c.trim().to_string()));
                    break;
                } else if ext == "json" && t.starts_with('"') {
                    if let Some(k) = t.split('"').nth(1) { elements.push(k.to_string()); }
                }
                if elements.len() >= 24 { break; }
            }
        }
    }
    let sandbox = Value::Null;
    json!({
        "id": format!("file:{}", path.display()), "kind": kind,
        "path": path.to_string_lossy(), "ext": ext, "bytes": meta.len(),
        "parser": parser, "elements": elements, "actions": actions,
        "sandboxCopy": sandbox, "originalUntouched": true, "revocable": true
    })
}

fn file_nodes() -> Vec<Value> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let home = PathBuf::from(home);
        for name in ["Desktop", "Documents", "Downloads"] { roots.push(home.join(name)); }
    }
    roots.push(super::workspace_root());
    let mut found: Vec<(std::time::SystemTime, Value)> = Vec::new();
    for root in roots {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        for e in entries.flatten().take(300) {
            let Ok(meta) = e.metadata() else { continue };
            let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
            found.push((modified, classify(&e.path(), &meta)));
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().take(80).map(|(_, v)| v).collect()
}

fn keys(items: &[Value]) -> BTreeSet<String> {
    items
        .iter()
        .filter_map(|v| {
            let id = v["id"].as_str()?;
            // Window handles churn; identity is title+pid for diff purposes.
            if v["kind"] == "window" {
                Some(format!("window:{}:{}", v["pid"], v["title"].as_str().unwrap_or("")))
            } else if v["kind"] == "process" {
                Some(format!("process:{}", v["exe"].as_str().unwrap_or("")))
            } else {
                Some(id.to_string())
            }
        })
        .collect()
}

fn tick_once(tick: u64, prev: &mut BTreeSet<String>) {
    let windows = windows_list();
    // Processes and file roots are heavier; refresh them every 5 and 10 ticks.
    // Startup entries every 20, listening sockets every 10, installed apps
    // every 60 ticks.
    let (processes, files, startup, network, apps) = {
        let cur = registry().lock().map(|r| r.clone()).unwrap_or_default();
        let p = if tick % 5 == 1 {
            processes_list()
        } else {
            cur["processes"].as_array().cloned().unwrap_or_default()
        };
        let f = if tick % 10 == 1 {
            shallow_files()
        } else {
            cur["files"].as_array().cloned().unwrap_or_default()
        };
        let st = if tick % 20 == 3 {
            startup_list()
        } else {
            cur["startup"].as_array().cloned().unwrap_or_default()
        };
        let nw = if tick % 10 == 3 {
            network_list()
        } else {
            cur["network"].as_array().cloned().unwrap_or_default()
        };
        let mut ap = if tick % 30 == 5 {
            apps_list()
        } else {
            cur["apps"].as_array().cloned().unwrap_or_default()
        };
        ap = running_apps(ap, &windows, &p);
        (p, f, st, nw, ap)
    };
    let mut now_keys = keys(&windows);
    now_keys.extend(keys(&processes));
    if tick % 5 == 1 { now_keys.extend(keys(&file_nodes())); } else { now_keys.extend(prev.iter().filter(|k| k.starts_with("file:")).cloned()); }
    let appeared: Vec<&String> = now_keys.difference(prev).collect();
    let gone: Vec<&String> = prev.difference(&now_keys).collect();
    if tick > 1 && (!appeared.is_empty() || !gone.is_empty()) {
        audit(json!({
            "event": "discovery-diff", "atMs": super::now_ms(), "tick": tick,
            "appeared": appeared.into_iter().take(40).collect::<Vec<_>>(),
            "gone": gone.into_iter().take(40).collect::<Vec<_>>()
        }));
    }
    *prev = now_keys;
    let nodes = if tick % 5 == 1 {
        json!(file_nodes())
    } else {
        registry().lock().map(|r| r["fileNodes"].clone()).unwrap_or(json!([]))
    };
    if let Ok(mut r) = registry().lock() {
        *r = json!({
            "enabled": true, "tick": tick, "updatedAtMs": super::now_ms(),
            "intervalMs": 1000, "readOnlyDiscovery": true, "revocable": true,
            "windows": windows, "processes": processes, "files": files,
            "fileNodes": nodes,
            "startup": startup, "network": network, "apps": apps,
            "organs": organs(),
            "counts": {"windows": windows_len(&r), "note": "counts recomputed below"}
        });
        let wc = r["windows"].as_array().map(|a| a.len()).unwrap_or(0);
        let pc = r["processes"].as_array().map(|a| a.len()).unwrap_or(0);
        let fc = r["files"].as_array().map(|a| a.len()).unwrap_or(0);
        r["counts"] = json!({"windows": wc, "processes": pc, "fileRoots": fc,
            "startup": r["startup"].as_array().map(|a| a.len()).unwrap_or(0),
            "network": r["network"].as_array().map(|a| a.len()).unwrap_or(0),
            "apps": r["apps"].as_array().map(|a| a.len()).unwrap_or(0),
            "organs": 6});
    }
    // Fold this snapshot into the durable HostGraph (Phase 1).
    if let Ok(r) = registry().lock() {
        let snap = r.clone();
        drop(r);
        let _ = super::hostgraph::sync(&snap);
    }
}

fn windows_len(_r: &Value) -> usize {
    0
}

/// Start the living discovery loop once. Safe to call repeatedly.
pub(crate) fn spawn() {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = super::bootstrap();
    super::wire::spawn();
    std::thread::spawn(|| {
        let mut prev = BTreeSet::new();
        loop {
            if ENABLED.load(Ordering::SeqCst) {
                let tick = TICK.fetch_add(1, Ordering::SeqCst) + 1;
                tick_once(tick, &mut prev);
                if tick % 60 == 0 {
                    let _ = super::workers::supervise();
                }
                // Time machine: keep a rolling 24h of snapshots (every 10 min,
                // 144 kept) and refresh the drift report every 5 min.
                if tick % 600 == 0 {
                    super::twin::scheduled_snapshot();
                    let _ = super::knowledge::scheduled_dream();
                    let _ = super::maintenance::scheduled();
                }
                if tick % 300 == 0 {
                    super::twin::scheduled_drift();
                }
            }
            std::thread::sleep(Duration::from_millis(1000));
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn organs_map_real_actions() {
        let o = super::organs();
        let text = o.to_string();
        assert!(text.contains("cctv"));
        assert!(text.contains("uia-inventory"));
        assert!(text.contains("bukan screenshot"));
    }

    #[test]
    #[ignore = "runs reg/netstat against the live OS"]
    fn sensors_return_grounded_nodes() {
        let net = super::network_list();
        for n in &net {
            assert_eq!(n["kind"], "net", "{n}");
            assert!(n["id"].as_str().unwrap_or("").starts_with("net:tcp:"));
        }
        let startup = super::startup_list();
        for n in &startup {
            assert_eq!(n["kind"], "startup", "{n}");
            assert!(n["id"].as_str().unwrap_or("").starts_with("startup:"));
        }
        let apps = super::apps_list();
        for n in &apps {
            assert_eq!(n["kind"], "app", "{n}");
            assert!(!n["name"].as_str().unwrap_or("").is_empty());
        }
        println!("net={} startup={} apps={}", net.len(), startup.len(), apps.len());
    }
}

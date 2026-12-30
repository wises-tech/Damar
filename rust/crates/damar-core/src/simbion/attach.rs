//! Attach: keep Simbion alive across reboots and worker restarts.
//!
//! Phase 5 of the "Inang" plan. Registers the current executable as an
//! autostart entry on the platform it runs on (Windows HKCU Run, Linux XDG
//! autostart desktop file, macOS LaunchAgent). Install/remove are reversible
//! and never touch system-wide files.
use super::*;
use std::process::Command;

const WIN_RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const WIN_VALUE: &str = "DamarSimbion";

fn exe_path() -> Result<String> {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|_| "EXE_UNKNOWN".into())
}

#[cfg(target_os = "linux")]
fn desktop_path() -> PathBuf {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".config"));
    base.join("autostart").join("damar-simbion.desktop")
}

#[cfg(target_os = "macos")]
fn plist_path() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
        .join("Library")
        .join("LaunchAgents")
        .join("co.damar.simbion.plist")
}

#[cfg(windows)]
fn win_query() -> bool {
    crate::cmd_new("reg")
        .args(["query", WIN_RUN_KEY, "/v", WIN_VALUE])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub(crate) fn status() -> Value {
    #[cfg(windows)]
    {
        let exe = exe_path().unwrap_or_default();
        let installed = win_query();
        json!({
            "installed": installed, "method": "hkcu-run",
            "path": format!("{WIN_RUN_KEY}\\{WIN_VALUE}"), "exe": exe,
            "reversible": true
        })
    }
    #[cfg(target_os = "linux")]
    {
        let p = desktop_path();
        json!({
            "installed": p.is_file(), "method": "xdg-autostart",
            "path": p.to_string_lossy(), "exe": exe_path().unwrap_or_default(),
            "reversible": true
        })
    }
    #[cfg(target_os = "macos")]
    {
        let p = plist_path();
        json!({
            "installed": p.is_file(), "method": "launch-agent",
            "path": p.to_string_lossy(), "exe": exe_path().unwrap_or_default(),
            "reversible": true
        })
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        json!({"installed": false, "method": "unsupported"})
    }
}

pub(crate) fn install() -> Result<Value> {
    let exe = exe_path()?;
    #[cfg(windows)]
    {
        let quoted = format!("\"{exe}\"");
        let out = crate::cmd_new("reg")
            .args(["add", WIN_RUN_KEY, "/v", WIN_VALUE, "/t", "REG_SZ", "/d", &quoted, "/f"])
            .output()
            .map_err(|_| "REG_SPAWN")?;
        let installed = win_query();
        Ok(json!({
            "installed": installed, "method": "hkcu-run", "exe": exe,
            "rc": out.status.code(), "verified": installed,
            "stdout": String::from_utf8_lossy(&out.stdout).chars().take(400).collect::<String>()
        }))
    }
    #[cfg(target_os = "linux")]
    {
        let p = desktop_path();
        if let Some(dir) = p.parent() {
            fs::create_dir_all(dir).map_err(|_| "AUTOSTART_DIR")?;
        }
        let body = format!(
            "[Desktop Entry]\nType=Application\nName=Damar Simbion\nExec={exe}\nHidden=false\nNoDisplay=true\nX-GNOME-Autostart-enabled=true\n"
        );
        fs::write(&p, body).map_err(|_| "AUTOSTART_WRITE")?;
        Ok(json!({
            "installed": p.is_file(), "method": "xdg-autostart",
            "path": p.to_string_lossy(), "exe": exe, "verified": p.is_file()
        }))
    }
    #[cfg(target_os = "macos")]
    {
        let p = plist_path();
        if let Some(dir) = p.parent() {
            fs::create_dir_all(dir).map_err(|_| "AUTOSTART_DIR")?;
        }
        let body = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
             <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
             <plist version=\"1.0\"><dict>\n\
             <key>Label</key><string>co.damar.simbion</string>\n\
             <key>ProgramArguments</key><array><string>{exe}</string></array>\n\
             <key>RunAtLoad</key><true/>\n\
             </dict></plist>\n"
        );
        fs::write(&p, body).map_err(|_| "AUTOSTART_WRITE")?;
        Ok(json!({
            "installed": p.is_file(), "method": "launch-agent",
            "path": p.to_string_lossy(), "exe": exe, "verified": p.is_file()
        }))
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = exe;
        Err("UNSUPPORTED_PLATFORM".into())
    }
}

pub(crate) fn remove() -> Result<Value> {
    #[cfg(windows)]
    {
        let out = crate::cmd_new("reg")
            .args(["delete", WIN_RUN_KEY, "/v", WIN_VALUE, "/f"])
            .output()
            .map_err(|_| "REG_SPAWN")?;
        let installed = win_query();
        Ok(json!({
            "installed": installed, "method": "hkcu-run",
            "rc": out.status.code(), "verified": !installed
        }))
    }
    #[cfg(target_os = "linux")]
    {
        let p = desktop_path();
        if p.is_file() {
            fs::remove_file(&p).map_err(|_| "AUTOSTART_REMOVE")?;
        }
        Ok(json!({"installed": p.is_file(), "method": "xdg-autostart", "verified": !p.is_file()}))
    }
    #[cfg(target_os = "macos")]
    {
        let p = plist_path();
        if p.is_file() {
            fs::remove_file(&p).map_err(|_| "AUTOSTART_REMOVE")?;
        }
        Ok(json!({"installed": p.is_file(), "method": "launch-agent", "verified": !p.is_file()}))
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        Err("UNSUPPORTED_PLATFORM".into())
    }
}

/// `simbion.attach` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "install" | "on" => install(),
        "remove" | "off" => remove(),
        "workers" => Ok(super::workers::list()),
        "spawn" => super::workers::spawn(a),
        "supervise" => super::workers::supervise(),
        "stop" => super::workers::stop(a),
        _ => Ok(status()),
    }
}

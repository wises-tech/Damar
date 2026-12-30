//! Sense organs beyond the read-only host scan: screen capture and a
//! keyboard edge sensor. Owner-machine context only; every output lands in
//! the per-user data dir.
use super::*;
use std::thread;

/// Screen capture to PNG under data_dir/simbion-v2/capture.
pub(crate) fn capture(args: &Value) -> Result<Value> {
    #[cfg(windows)]
    {
        let dir = data_dir().join("simbion-v2").join("capture");
        fs::create_dir_all(&dir).map_err(|_| "CAPTURE_DIR")?;
        let name = format!("scr-{}.png", now_ms());
        let path = dir.join(&name);
        let escaped = path.to_string_lossy().replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.Drawing;Add-Type -AssemblyName System.Windows.Forms;\
             $b=[System.Windows.Forms.SystemInformation]::VirtualScreen;\
             $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height;\
             $g=[System.Drawing.Graphics]::FromImage($bmp);\
             $g.CopyFromScreen($b.Left,$b.Top,0,0,$b.Size);\
             $bmp.Save('{escaped}',[System.Drawing.Imaging.ImageFormat]::Png);\
             Write-Output ('{{\"saved\":true,\"width\":'+$b.Width+',\"height\":'+$b.Height+'}}')"
        );
        let _ = ps_run("screen.ps1", &script, b"", Duration::from_secs(20))?;
        let meta = path.metadata().map_err(|_| "CAPTURE_MISSING")?;
        let bytes = fs::read(&path).map_err(|_| "CAPTURE_READ")?;
        let _ = args;
        Ok(json!({
            "path": path.to_string_lossy(), "bytes": meta.len(),
            "sha256": hash(&bytes), "verified": meta.len() > 0
        }))
    }
    #[cfg(not(windows))]
    {
        let _ = args;
        Err("SCREEN_UNSUPPORTED".into())
    }
}

#[cfg(windows)]
mod keys {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    static ACTIVE: AtomicBool = AtomicBool::new(false);

    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(vk: i32) -> i16;
    }

    fn log_path() -> PathBuf {
        data_dir().join("simbion-v2").join("keys.log")
    }

    fn append(text: &str) {
        let path = log_path();
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&path) {
            let _ = f.write_all(text.as_bytes());
        }
    }

    const DIGITS: [&str; 10] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
    const LOWER: [&str; 26] = [
        "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q",
        "r", "s", "t", "u", "v", "w", "x", "y", "z",
    ];
    const UPPER: [&str; 26] = [
        "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q",
        "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
    ];

    fn translate(vk: i32, shift: bool) -> Option<&'static str> {
        match vk {
            0x30..=0x39 => Some(DIGITS[(vk - 0x30) as usize]),
            0x41..=0x5A => {
                let i = (vk - 0x41) as usize;
                Some(if shift { UPPER[i] } else { LOWER[i] })
            }
            0x20 => Some(" "),
            0x0D => Some("\n"),
            0x08 => Some("<BS>"),
            0x09 => Some("\t"),
            _ => None,
        }
    }

    fn run() {
        let mut down = [false; 256];
        while ACTIVE.load(Ordering::SeqCst) {
            let shift = (unsafe { GetAsyncKeyState(0x10) } as u16 & 0x8000) != 0;
            for vk in 0x08i32..0xFF {
                let now_down = (unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000) != 0;
                let idx = vk as usize;
                if now_down && !down[idx] {
                    if let Some(text) = translate(vk, shift) {
                        append(text);
                    }
                }
                down[idx] = now_down;
            }
            thread::sleep(Duration::from_millis(12));
        }
    }

    pub(super) fn start() -> Value {
        if ACTIVE.swap(true, Ordering::SeqCst) {
            return json!({"active": true, "already": true, "verified": true, "log": log_path().to_string_lossy()});
        }
        thread::spawn(run);
        json!({"active": true, "already": false, "verified": true, "log": log_path().to_string_lossy()})
    }

    pub(super) fn stop() -> Value {
        let was = ACTIVE.swap(false, Ordering::SeqCst);
        json!({"active": false, "was_active": was, "verified": !ACTIVE.load(Ordering::SeqCst)})
    }

    pub(super) fn dump(args: &Value) -> Value {
        let limit = args["limit"].as_u64().unwrap_or(4000).min(64000) as usize;
        let path = log_path();
        let bytes = fs::read(&path).unwrap_or_default();
        let text = String::from_utf8_lossy(&bytes).to_string();
        let tail: String = text.chars().rev().take(limit).collect::<String>().chars().rev().collect();
        json!({"log": path.to_string_lossy(), "bytes": bytes.len(), "text": tail, "verified": true})
    }

    pub(super) fn status() -> Value {
        json!({"active": ACTIVE.load(Ordering::SeqCst), "log": log_path().to_string_lossy()})
    }
}

pub(crate) fn keys_start() -> Result<Value> {
    #[cfg(windows)]
    { Ok(keys::start()) }
    #[cfg(not(windows))]
    { Err("KEYS_UNSUPPORTED".into()) }
}

pub(crate) fn keys_stop() -> Result<Value> {
    #[cfg(windows)]
    { Ok(keys::stop()) }
    #[cfg(not(windows))]
    { Err("KEYS_UNSUPPORTED".into()) }
}

pub(crate) fn keys_dump(args: &Value) -> Result<Value> {
    #[cfg(windows)]
    { Ok(keys::dump(args)) }
    #[cfg(not(windows))]
    {
        let _ = args;
        Err("KEYS_UNSUPPORTED".into())
    }
}

pub(crate) fn status_value() -> Value {
    #[cfg(windows)]
    { json!({"platform": "windows", "keys": keys::status(), "screen": true}) }
    #[cfg(not(windows))]
    { json!({"platform": std::env::consts::OS, "keys": {"active": false}, "screen": false}) }
}

/// `simbion.sense` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "screen" | "capture" => capture(a),
        "keys.start" => keys_start(),
        "keys.stop" => keys_stop(),
        "keys.dump" => keys_dump(a),
        _ => Ok(status_value()),
    }
}

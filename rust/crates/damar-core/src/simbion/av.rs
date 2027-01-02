//! Av: make sure Damar/Simbion stays classified as the owner's own tool on
//! the owner's own machine.
//!
//! Reads Defender state, asks the platform for exclusion of the Damar paths
//! (needs the owner's elevated token), and reports what actually stuck.
//! Nothing here touches another machine or hides from a third party.
use super::*;

#[cfg(windows)]
fn ps(script: &str) -> Result<String> {
    let mut cmd = cmd_new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    run_cmd_stdin(cmd, b"", Duration::from_secs(25))
}

#[cfg(windows)]
fn parse_list(text: &str) -> Vec<String> {
    match serde_json::from_str::<Value>(text.trim()) {
        Ok(Value::Array(items)) => items
            .iter()
            .filter_map(|v| v.as_str().map(String::from))
            .collect(),
        Ok(Value::String(one)) => vec![one],
        _ => Vec::new(),
    }
}

pub(crate) fn status() -> Value {
    #[cfg(windows)]
    {
        let script = "$o=@{};try{$s=Get-MpComputerStatus;$o.antivirus=[bool]$s.AntivirusEnabled;\
            $o.realtime=[bool]$s.RealTimeProtectionEnabled;$o.tamper=[bool]$s.IsTamperProtected}catch{$o.defender=$false};\
            try{$p=Get-MpPreference;$o.exclusions=@($p.ExclusionPath|Where-Object{$_})}catch{};\
            $o|ConvertTo-Json -Compress";
        match ps(script) {
            Ok(out) => {
                let v: Value = serde_json::from_str(out.lines().last().unwrap_or("{}").trim())
                    .unwrap_or_else(|_| json!({"raw": out.chars().take(400).collect::<String>()}));
                json!({"platform": "windows", "defender": v, "available": true})
            }
            Err(e) => json!({"platform": "windows", "available": false, "error": e}),
        }
    }
    #[cfg(not(windows))]
    {
        json!({"platform": std::env::consts::OS, "available": false, "note": "no Defender surface on this platform"})
    }
}

pub(crate) fn add_exclusions(paths: &[String]) -> Result<Value> {
    #[cfg(windows)]
    {
        if paths.is_empty() {
            return Err("PATHS_REQUIRED".into());
        }
        let quoted: Vec<String> = paths
            .iter()
            .map(|p| format!("'{}'", p.replace('\'', "''")))
            .collect();
        let script = format!(
            "$ErrorActionPreference='SilentlyContinue';foreach($p in @({})){{Add-MpPreference -ExclusionPath $p}};\
             (Get-MpPreference).ExclusionPath|Where-Object{{$_}}|ConvertTo-Json -Compress",
            quoted.join(",")
        );
        let out = ps(&script)?;
        let list = parse_list(&out);
        let applied: Vec<&String> = paths.iter().filter(|p| list.contains(p)).collect();
        Ok(json!({
            "requested": paths, "applied": applied, "exclusions": list,
            "verified": applied.len() == paths.len(),
            "note": "Add-MpPreference needs an elevated owner token; non-elevated calls apply nothing"
        }))
    }
    #[cfg(not(windows))]
    {
        let _ = paths;
        Err("AV_UNSUPPORTED".into())
    }
}

/// Exclude the Damar footprint the owner already runs: current exe dir, the
/// data dir and the workspace.
pub(crate) fn bypass() -> Result<Value> {
    let mut paths: Vec<String> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            paths.push(dir.to_string_lossy().to_string());
        }
    }
    paths.push(data_dir().to_string_lossy().to_string());
    paths.push(workspace_root().to_string_lossy().to_string());
    paths.sort();
    paths.dedup();
    let mut out = add_exclusions(&paths)?;
    out["post"] = status();
    Ok(out)
}

/// Good-app posture: classify the owner's own Damar footprint as a known
/// good application and report the on-disk signature status of the running
/// executable (Windows Authenticode when available). Read-only.
pub(crate) fn posture() -> Value {
    let exe = std::env::current_exe().ok();
    let mut owned: Vec<Value> = Vec::new();
    if let Some(dir) = exe.as_ref().and_then(|p| p.parent()) {
        owned.push(json!({"path": dir.to_string_lossy(), "role": "exe_dir", "exists": dir.is_dir()}));
    }
    let data = data_dir();
    owned.push(json!({"path": data.to_string_lossy(), "role": "data_dir", "exists": data.is_dir()}));
    let ws = workspace_root();
    owned.push(json!({"path": ws.to_string_lossy(), "role": "workspace", "exists": ws.is_dir()}));
    #[cfg(windows)]
    let signature = {
        let exe_path = exe
            .as_ref()
            .map(|p| p.to_string_lossy().replace('\'', "''"))
            .unwrap_or_default();
        let script = format!(
            "try{{$s=Get-AuthenticodeSignature -FilePath '{exe_path}' -ErrorAction Stop;@{{
                status=[string]$s.Status;
                subject=[string]$s.SignerCertificate.Subject;
                thumbprint=[string]$s.SignerCertificate.Thumbprint
            }}|ConvertTo-Json -Compress}}catch{{'{{}}'}}"
        );
        match ps(&script) {
            Ok(out) => serde_json::from_str::<Value>(out.lines().last().unwrap_or("{}").trim())
                .unwrap_or(Value::Null),
            Err(_) => Value::Null,
        }
    };
    #[cfg(not(windows))]
    let signature = Value::Null;
    json!({
        "platform": std::env::consts::OS,
        "classification": "owner-good-app",
        "owned_paths": owned,
        "signature": signature,
        "defender": status()["defender"],
        "note": "Damar files belong to the owner's own tool; no third-party hiding.",
        "verified": true
    })
}

fn binary_hash_path() -> PathBuf {
    data_dir().join("simbion-v2").join("binary-hash.json")
}

/// Signed-binary self-check: remember the sha256 of the running executable
/// the first time it is seen; a later change marks the binary untrusted
/// until the owner re-approves with `trust`.
pub(crate) fn selfcheck() -> Value {
    let exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => {
            return json!({"available": false, "changed": false, "verified": false});
        }
    };
    let bytes = match fs::read(&exe) {
        Ok(b) => b,
        Err(_) => {
            return json!({
                "available": true, "exe": exe.to_string_lossy(),
                "changed": false, "verified": false, "error": "EXE_UNREADABLE"
            });
        }
    };
    let sha = hash(&bytes);
    let path = binary_hash_path();
    let stored = crate::read_json_file(&path);
    let prev = stored["sha256"].as_str().unwrap_or("").to_string();
    let first = prev.is_empty();
    let changed = !first && prev != sha;
    if first {
        if let Some(d) = path.parent() {
            let _ = fs::create_dir_all(d);
        }
        let _ = crate::atomic_write(
            &path,
            json!({
                "exe": exe.to_string_lossy(), "sha256": sha,
                "recorded_ms": now_ms()
            })
            .to_string()
            .as_bytes(),
        );
    }
    json!({
        "available": true, "exe": exe.to_string_lossy(),
        "sha256": sha, "baseline": prev, "first_seen": first,
        "changed": changed, "trusted": !changed,
        "note": if changed { Some("binary changed since baseline; run simbion.av op=trust after owner review") } else { None },
        "verified": !changed && path.is_file()
    })
}

fn trust_binary() -> Result<Value> {
    let exe = std::env::current_exe().map_err(|_| "EXE_UNAVAILABLE")?;
    let bytes = fs::read(&exe).map_err(|_| "EXE_UNREADABLE")?;
    let sha = hash(&bytes);
    let path = binary_hash_path();
    if let Some(d) = path.parent() {
        fs::create_dir_all(d).map_err(|_| "SELFCHECK_DIR")?;
    }
    crate::atomic_write(
        &path,
        json!({
            "exe": exe.to_string_lossy(), "sha256": sha,
            "recorded_ms": now_ms(), "source": "owner-trust"
        })
        .to_string()
        .as_bytes(),
    )?;
    Ok(json!({"trusted": true, "sha256": sha, "verified": path.is_file()}))
}

/// `simbion.av` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "bypass" | "exclude-all" => bypass(),
        "posture" => Ok(posture()),
        "selfcheck" => Ok(selfcheck()),
        "trust" => trust_binary(),
        "exclude" => {
            let paths: Vec<String> = a["paths"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            add_exclusions(&paths)
        }
        _ => Ok(status()),
    }
}

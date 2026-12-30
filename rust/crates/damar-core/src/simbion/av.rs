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

/// `simbion.av` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "bypass" | "exclude-all" => bypass(),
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

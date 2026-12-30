//! Remote reach: drive another host through the OS's own transports
//! (OpenSSH client / WinRM) — living off the land, no agent dropped there.
use super::*;
use std::process::{Command, Stdio};

fn exec(a: &Value) -> Result<Value> {
    let host = a["host"].as_str().ok_or("HOST_REQUIRED")?;
    let cmd = a["command"].as_str().ok_or("COMMAND_REQUIRED")?;
    if host.is_empty()
        || host.len() > 253
        || host.contains([' ', ';', '&', '|', '"', '\''])
        || cmd.is_empty()
    {
        return Err("BAD_HOST_OR_COMMAND".into());
    }
    let transport = a["transport"].as_str().unwrap_or("ssh");
    let user = a["user"].as_str().unwrap_or("");
    let target = if user.is_empty() {
        host.to_string()
    } else {
        format!("{user}@{host}")
    };
    let mut c = match transport {
        "winrm" => {
            let mut c = crate::cmd_new("winrs");
            c.arg(format!("-r:{target}")).arg(cmd);
            c
        }
        _ => {
            let mut c = crate::cmd_new("ssh");
            c.args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"])
                .arg(&target)
                .arg(cmd);
            c
        }
    };
    let out = c
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "REMOTE_SPAWN")?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    let rc = out.status.code().unwrap_or(-1);
    Ok(json!({
        "transport": transport, "target": target, "rc": rc,
        "out": text.chars().take(20000).collect::<String>(),
        "verified": rc == 0
    }))
}

/// `simbion.remote` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "exec" => exec(a),
        _ => Ok(json!({
            "transports": ["ssh", "winrm"],
            "note": "exec uses the host OS client: ssh -o BatchMode=yes <user@host> <cmd> or winrs -r:<host> <cmd>",
            "needs": "ssh key / trusted host or WinRM credentials already configured by the owner"
        })),
    }
}

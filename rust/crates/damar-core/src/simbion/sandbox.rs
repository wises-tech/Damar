//! S11: zero-trust sandbox surface.
//!
//! Wraps the repository's native AppContainer launcher
//! (`native/sandbox-host/sandbox-host.exe`): the profile is created with ZERO
//! package capabilities (no internetClient / privateNetworkClientServer), so
//! TCP/UDP/DNS, including loopback, is denied by the Windows kernel via WFP.
//! Filesystem access is limited to paths explicitly granted with `--read` /
//! `--write`; sensitive paths can be explicitly denied.
use super::*;
use std::process::Stdio;

const APP_CONTAINER: &str = "Damar.Simbion.Sandbox";
const DEFAULT_TIMEOUT_MS: u64 = 20_000;

fn state_path() -> PathBuf {
    data_dir().join("simbion-v2").join("sandbox.json")
}

fn host_exe() -> PathBuf {
    workspace_root()
        .join("native")
        .join("sandbox-host")
        .join("sandbox-host.exe")
}

fn valid_container(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.starts_with("Damar.Simbion")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

fn run_exe(
    exe: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<(Option<i32>, String, String)> {
    let mut cmd = cmd_new(exe);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("SANDBOX_SPAWN_FAILED: {e}"))?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() > deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("SANDBOX_TIMEOUT".into());
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("SANDBOX_WAIT_FAILED: {e}")),
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("SANDBOX_OUTPUT_FAILED: {e}"))?;
    Ok((
        out.status.code(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

fn read_state() -> Value {
    crate::read_json_file(&state_path())
}

fn status() -> Value {
    let exe = host_exe();
    let state = read_state();
    json!({
        "schema": 1,
        "engine": "windows-appcontainer",
        "app_container": APP_CONTAINER,
        "capabilities": 0,
        "network": "denied_by_kernel_no_capability",
        "host_exe": exe.to_string_lossy(),
        "host_present": exe.is_file(),
        "state_path": state_path().to_string_lossy(),
        "last_ensure": state,
        "zero_trust": {
            "capabilities": [],
            "loopback_denied": true,
            "dns_denied": true,
            "path_grant_required": true,
            "deny_list_supported": true,
        },
        "verified": true,
    })
}

fn ensure(a: &Value) -> Result<Value> {
    let exe = host_exe();
    if !exe.is_file() {
        return Err("SANDBOX_HOST_MISSING".into());
    }
    let name = a["app_container"].as_str().unwrap_or(APP_CONTAINER);
    if !valid_container(name) {
        return Err("INVALID_APP_CONTAINER".into());
    }
    let args: Vec<String> = vec![
        "--app-container".into(),
        name.to_string(),
        "--ensure".into(),
    ];
    let (code, stdout, stderr) = run_exe(&exe, &args, Duration::from_secs(30))?;
    let verified = code == Some(0);
    let state = json!({
        "at_ms": now_ms(),
        "app_container": name,
        "exit_code": code,
        "ready": verified,
        "stdout": stdout.chars().take(1000).collect::<String>(),
        "stderr": stderr.chars().take(1000).collect::<String>(),
    });
    crate::atomic_write(&state_path(), state.to_string().as_bytes())?;
    let _ = hostgraph::add_event("sandbox.ensure", name, &json!({
        "verified": verified, "exit_code": code,
    }));
    Ok(json!({
        "verified": verified,
        "ready": verified,
        "app_container": name,
        "exit_code": code,
        "stdout": state["stdout"],
        "stderr": state["stderr"],
        "capabilities": 0,
        "network": "denied_by_kernel_no_capability",
        "persisted": true,
        "state_path": state_path().to_string_lossy(),
    }))
}

fn string_list(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().filter(|s| !s.is_empty()).map(String::from))
                .take(16)
                .collect()
        })
        .unwrap_or_default()
}

fn run(a: &Value) -> Result<Value> {
    let exe = host_exe();
    if !exe.is_file() {
        return Err("SANDBOX_HOST_MISSING".into());
    }
    let name = a["app_container"].as_str().unwrap_or(APP_CONTAINER);
    if !valid_container(name) {
        return Err("INVALID_APP_CONTAINER".into());
    }
    let node = a["node"].as_str().ok_or("NODE_REQUIRED")?;
    let entry = a["entry"].as_str().ok_or("ENTRY_REQUIRED")?;
    let node_path = PathBuf::from(node);
    let entry_path = PathBuf::from(entry);
    if !node_path.is_file() {
        return Err("NODE_NOT_FOUND".into());
    }
    if !entry_path.is_file() {
        return Err("ENTRY_NOT_FOUND".into());
    }
    let cwd = entry_path
        .parent()
        .ok_or("ENTRY_HAS_NO_PARENT")?
        .to_path_buf();
    let timeout_ms = a["timeout_ms"]
        .as_u64()
        .unwrap_or(DEFAULT_TIMEOUT_MS)
        .clamp(1000, 120_000);
    let reads = string_list(&a["read"]);
    let writes = string_list(&a["write"]);
    let denies = string_list(&a["deny"]);
    let child_args: Vec<String> = string_list(&a["args"]);
    if child_args.iter().any(|s| s.len() > 2000) {
        return Err("ARG_TOO_LONG".into());
    }
    // The native launcher takes flags directly (no `launch` subcommand).
    let mut args: Vec<String> = vec![
        "--app-container".into(),
        name.to_string(),
        "--node".into(),
        node_path.to_string_lossy().to_string(),
        "--entry".into(),
        entry_path.to_string_lossy().to_string(),
        "--cwd".into(),
        cwd.to_string_lossy().to_string(),
        "--timeout-ms".into(),
        timeout_ms.to_string(),
    ];
    for p in &reads {
        args.push("--read".into());
        args.push(p.clone());
    }
    for p in &writes {
        args.push("--write".into());
        args.push(p.clone());
    }
    for p in &denies {
        args.push("--deny".into());
        args.push(p.clone());
    }
    args.push("--".into());
    args.extend(child_args.clone());

    if a["dry_run"].as_bool() == Some(true) {
        return Ok(json!({
            "verified": true,
            "dry_run": true,
            "executed": false,
            "app_container": name,
            "capabilities": 0,
            "command": args,
        }));
    }
    let (code, stdout, stderr) = run_exe(
        &exe,
        &args,
        Duration::from_millis(timeout_ms + 15_000),
    )?;
    let verified = code == Some(0);
    let _ = hostgraph::add_event("sandbox.run", entry, &json!({
        "verified": verified, "exit_code": code, "app_container": name,
    }));
    Ok(json!({
        "verified": verified,
        "executed": true,
        "app_container": name,
        "capabilities": 0,
        "network": "denied_by_kernel_no_capability",
        "exit_code": code,
        "stdout": stdout.chars().take(8000).collect::<String>(),
        "stderr": stderr.chars().take(4000).collect::<String>(),
        "read": reads,
        "write": writes,
        "deny": denies,
        "timeout_ms": timeout_ms,
    }))
}

/// `simbion.sandbox` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "ensure" => ensure(a),
        "run" => run(a),
        _ => Ok(status()),
    }
}

use super::*;
use serde_json::{json, Value};

/// True when every requested action is a pure observation (no input effect).
/// These stay usable even when the observed focus changed, because they are
/// exactly what the agent needs to renew its observation of the desktop.
pub(super) fn read_only(a: &Value) -> bool {
    let Some(steps) = a["actions"].as_array() else {
        return false;
    };
    !steps.is_empty()
        && steps.iter().all(|s| {
            let kind = s["kind"]
                .as_str()
                .or_else(|| s["type"].as_str())
                .or_else(|| s["action"].as_str())
                .unwrap_or("");
            matches!(kind, "observe" | "screenshot" | "wait" | "wait_for")
        })
}

pub(super) fn dry(a: &Value) -> Result<bool, String> {
    let mut mode = None;
    for k in ["dry_run", "dryRun"] {
        if let Some(raw) = a.get(k) {
            let b = raw.as_bool().ok_or("CU_INVALID_DRY_RUN")?;
            if mode.is_some_and(|x| x != b) {
                return Err("CU_CONFLICTING_DRY_RUN".into());
            }
            mode = Some(b);
        }
    }
    Ok(mode.unwrap_or(true))
}

#[cfg(windows)]
mod bridge {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Child, Stdio};
    use std::sync::mpsc::{sync_channel, Receiver};
    struct Worker {
        child: Child,
        lines: Receiver<String>,
    }
    impl Drop for Worker {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
    impl Worker {
        fn start() -> Result<Self, String> {
            let mut cmd = cmd_new("powershell.exe");
            cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                include_str!("cu_worker.ps1"),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
            let mut child = cmd.spawn().map_err(|_| "UIA_SPAWN")?;
            let out = child.stdout.take().ok_or("UIA_STDOUT")?;
            let (tx, lines) = sync_channel(1);
            thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    if tx.send(line).is_err() {
                        break;
                    }
                }
            });
            Ok(Self { child, lines })
        }
        fn query(&mut self, req: &Value, deadline: std::time::Instant) -> Result<Value, String> {
            let input = self.child.stdin.as_mut().ok_or("UIA_STDIN")?;
            writeln!(input, "{}", req)
                .and_then(|_| input.flush())
                .map_err(|_| "UIA_PIPE")?;
            let raw = self
                .lines
                .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
                .map_err(|_| "UIA_TIMEOUT_OR_CLOSED")?;
            let value: Value = serde_json::from_str(&raw).map_err(|_| "UIA_INVALID_RESPONSE")?;
            if !value["found"].is_boolean() {
                return Err("UIA_QUERY_FAILED".into());
            }
            Ok(value)
        }
    }
    pub(super) fn request(req: &Value) -> Result<Value, String> {
        timed(req, Duration::from_secs(10))
    }
    pub(super) fn timed(req: &Value, budget: Duration) -> Result<Value, String> {
        let deadline = std::time::Instant::now() + budget;
        static WORKER: OnceLock<Mutex<Option<Worker>>> = OnceLock::new();
        let lock = WORKER.get_or_init(|| Mutex::new(None));
        let mut slot = loop {
            if std::time::Instant::now() >= deadline {
                return Err("UIA_BUSY".into());
            }
            match lock.try_lock() {
                Ok(slot) => break slot,
                Err(std::sync::TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(5)),
                Err(_) => return Err("UIA_LOCK".into()),
            }
        };
        if let Some(worker) = slot.as_mut() {
            if !matches!(worker.child.try_wait(), Ok(None)) {
                *slot = None;
            }
        }
        if slot.is_none() {
            *slot = Some(Worker::start()?);
        }
        let result = slot.as_mut().unwrap().query(req, deadline);
        if result.is_err() {
            *slot = None
        }
        result
    }
}

#[cfg(windows)]
pub(super) fn lookup(name: &str, id: &str, kind: &str, click: bool) -> Result<Value, String> {
    let start = std::time::Instant::now();
    let mut v = bridge::request(&json!({"name":name,"id":id,"kind":kind,"click":click}))?;
    v["lookup_ms"] = json!(start.elapsed().as_millis());
    if click && v["found"] == true {
        if v["ambiguous"] == true {
            return Err("UIA_AMBIGUOUS_TARGET".into());
        }
        if v["clickable"] != true {
            return Err("UIA_TARGET_OCCLUDED_OR_DISABLED".into());
        }
    }
    Ok(v)
}
#[cfg(windows)]
pub(super) fn pointer(gate: &dnoi::runtime::Gate, expected: (i32, i32)) -> Result<(), String> {
    for _ in 0..6 {
        gate.check()?;
        if win_cu::checked_cursor() == Some(expected) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(4));
    }
    Err("CU_POINTER_MOVED".into())
}

#[test]
fn simulation_is_default_and_aliases_do_not_override_each_other() {
    for v in [json!({}), json!({"dryRun":true}), json!({"dry_run":true})] {
        assert_eq!(dry(&v), Ok(true))
    }
    assert_eq!(dry(&json!({"dryRun":false})), Ok(false));
    assert!(dry(&json!({"dry_run":false,"dryRun":true})).is_err());
    assert!(dry(&json!({"dryRun":"false"})).is_err());
}

#[cfg(windows)]
pub(super) fn ocr(bmp: &[u8]) -> Result<Value, String> {
    if bmp.len() > 16_000_000 {
        return Err("CU_CROP_SCREEN_REGION".into());
    }
    let mut cmd = cmd_new("python");
    cmd.args(["-X", "utf8"])
        .arg(repo_root().join("apps/desktop/src/core-host/cognition-v5/perception.py"))
        .arg("--screen");
    let s = run_cmd_stdin(cmd, bmp, Duration::from_secs(8))?;
    let v: Value = serde_json::from_str(&s).map_err(|_| "CU_OCR_UNAVAILABLE")?;
    if v["kind"] != "visual" {
        return Err("CU_OCR_FAILED".into());
    }
    Ok(v)
}
#[test]
fn live_input_needs_approval_even_for_mcp() {
    let out = execute_tool(
        "computer_use_act",
        &json!({"actions":[{"kind":"observe"}],"dry_run":false}),
    );
    assert_eq!(out["error"], "CU_OWNER_APPROVAL_REQUIRED");
    let dry = execute_tool(
        "computer_use_act",
        &json!({"actions":[{"kind":"observe"}],"dry_run":true}),
    );
    assert_eq!(dry["result"]["executed"], false);
    let step=validate_cu_actions(&json!([{"kind":"ground_click","automationId":"Test","controlType":"Button"},{"kind":"screenshot","ocr":true}])).unwrap();
    assert_eq!(step[0]["automation_id"], "Test");
    assert_eq!(step[1]["ocr"], true);
    assert!(validate_cu_actions(&json!([{"kind":"screenshot","ocr":"true"}])).is_err());
}
#[cfg(windows)]
pub(super) fn prewarm() {
    if data_dir().join("cu-disabled").try_exists().unwrap_or(true)
        || std::env::var("DAMAR_UIA_PREWARM").as_deref() == Ok("0")
    {
        return;
    }
    thread::spawn(|| {
        let _ = bridge::request(&json!({"warm":true}));
    });
}
pub(super) fn agent_steps(input: &Value) -> Value {
    let mut actions = input.clone();
    if let Some(steps) = actions.as_array_mut() {
        for step in steps {
            // Models often emit type/action instead of kind; normalize the
            // alias instead of failing the whole computer-use call.
            if step.get("kind").is_none() {
                let alias = step["type"].as_str().or_else(|| step["action"].as_str())
                    .map(|v| if v == "press" { "key" } else { v }).map(str::to_string);
                if let Some(kind) = alias { step["kind"] = json!(kind); }
            }
            if step["kind"] == "screenshot" && step.get("ocr").is_none() {
                step["ocr"] = json!(true);
            }
        }
    }
    actions
}
pub(super) fn permission_summary(actions: &Value) -> String {
    let kinds = actions
        .as_array()
        .into_iter()
        .flatten()
        .map(|a| {
            if a["kind"] == "screenshot" && a["ocr"] != false {
                return "screenshot + OCR";
            }
            a["kind"]
                .as_str()
                .filter(|s| CU_KINDS.contains(s))
                .unwrap_or("unknown")
        })
        .collect::<Vec<_>>();
    format!("Computer Use - tindakan langsung: {}", kinds.join(", "))
}
#[test]
fn read_only_actions_can_renew_observation() {
    assert!(read_only(&json!({"actions":[{"kind":"observe"}]})));
    assert!(read_only(&json!({"actions":[{"kind":"screenshot","ocr":false},{"kind":"wait"}]})));
    assert!(read_only(&json!({"actions":[{"type":"observe"}]})));
    assert!(!read_only(&json!({"actions":[{"kind":"observe"},{"kind":"click"}]})));
    assert!(!read_only(&json!({"actions":[]})));
    assert!(!read_only(&json!({"kind":"observe"})));
}

#[test]
fn agent_capture_defaults_to_text_and_permission_is_redacted() {
    let a = json!([{"kind":"screenshot"},{"kind":"type","text":"secret"},{"kind":"screenshot","ocr":false}]);
    let steps = agent_steps(&a);
    assert_eq!(steps[0]["ocr"], true);
    assert_eq!(steps[2]["ocr"], false);
    assert!(permission_summary(&a).contains("OCR"));
    assert!(!permission_summary(&a).contains("secret"));
}

#[cfg(windows)]
pub(super) fn exact(step: &Value, budget: Duration) -> Result<Value, String> {
    bridge::timed(
        &json!({"name":step["name"],"id":step["automation_id"],"kind":step["control_type"],"exact":true}),
        budget,
    )
}

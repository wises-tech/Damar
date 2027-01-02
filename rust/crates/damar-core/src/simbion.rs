//! Always-on local capabilities. The chat Authority remains the sole approver.
//! Owner order 2026-12-30: Simbion is a living host. Read-only discovery
//! runs every second over the owner's own windows, processes, file roots
//! and organs (host.rs), audited and revocable; it never changes the
//! system without a command and never replays an uncertain side effect.
use super::{
    authority_mode, cmd_new, cognition_v5, data_dir, dnoi, hex_bytes, now_ms, random_bytes,
    run_cmd_stdin, workspace_root,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
mod affordance;
mod arena;
mod attach;
mod av;
mod browser;
mod bus;
mod camera;
mod canary;
mod eval;
mod fast;
mod guardian;
mod maintenance;
mod world;
#[path = "continual/mod.rs"]
pub(crate) mod continual;
pub(super) mod cli;
mod editor;
mod graph;
mod honeypot;
mod hostgraph;
mod instinct;
mod intent;
mod knowledge;
pub(super) mod host;
mod meme;
mod pack;
mod proc;
mod redteam;
mod robotics;
mod sandbox;
mod remote;
mod rhythm;
mod sense;
mod skill;
mod taint;
mod twin;
mod undo;
mod wire;
mod workers;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod v2_tests;
type Result<T> = std::result::Result<T, String>;
const ROOTS: [&str; 5] = ["indra", "saraf", "otot", "ingatan", "biner"];
const APPS: [&str; 6] = ["arena", "video", "photo", "subtitle", "document", "globe"];
const SOURCE: &str = "simbion-source";
const LIMIT: u64 = 32 * 1024 * 1024;
#[derive(Default, Clone)]
struct Session {
    epoch: u64,
    mode: String,
    excluded: Vec<String>,
    revision: Value,
    seq: u64,
    cursor: graph::Cursor,
    recent: Vec<Value>,
}
static SESSION: OnceLock<Mutex<Session>> = OnceLock::new();
static BIRTH: OnceLock<(String, Instant)> = OnceLock::new();
fn life() -> &'static (String, Instant) {
    BIRTH.get_or_init(|| (hex_bytes(&random_bytes(16)), Instant::now()))
}
fn load_session() -> Session {
    let mut s = Session {
        mode: "live".into(),
        ..Default::default()
    };
    if let Ok(bytes) = fs::read(store().join("session.json")) {
        if let Ok(v) = serde_json::from_slice::<Value>(&bytes) {
            s.epoch = v["epoch"].as_u64().unwrap_or(0);
            if let Some(mode) = v["mode"].as_str() {
                s.mode = mode.to_string();
            }
            s.revision = v["revision"].clone();
        }
    }
    s
}
fn save_session(s: &Session) -> Result<()> {
    let dir = store();
    fs::create_dir_all(&dir).map_err(|_| "STORE")?;
    crate::atomic_write(
        &dir.join("session.json"),
        json!({"epoch": s.epoch, "mode": s.mode, "revision": s.revision})
            .to_string()
            .as_bytes(),
    )
}
fn state() -> Result<std::sync::MutexGuard<'static, Session>> {
    SESSION
        .get_or_init(|| Mutex::new(load_session()))
        .lock()
        .map_err(|_| "SESSION_FAULT".into())
}
/// Read-only Simbion control actions: no owner card is needed in any
/// authority mode because they never change host state.
pub(crate) fn action_observational(a: &Value) -> bool {
    let action = a["action"].as_str().unwrap_or("");
    let op = a["op"].as_str().unwrap_or("status");
    match action {
        "simbion.health" | "simbion.cap" | "simbion.graph" | "simbion.taint" => true,
        "simbion.sense" => matches!(op, "status" | "keys.dump"),
        "simbion.proc" => op == "list",
        "simbion.browser" => matches!(op, "status" | "version" | "targets" | "list"),
        "simbion.attach" => matches!(op, "status" | "workers"),
        "simbion.av" => matches!(op, "status" | "posture" | "selfcheck"),
        "simbion.meme" => matches!(op, "list" | "emit"),
        "simbion.remote" => matches!(op, "status" | "list" | "a2a.status"),
        "simbion.wire" => op == "status",
        "simbion.pack" => op == "list",
        "simbion.skill" => op == "list",
        "simbion.twin" => matches!(op, "status" | "list" | "diff" | "replay" | "drift"),
        "simbion.companion" => op == "status",
        "simbion.memory" => matches!(op, "status" | "query" | "search" | "dreams" | "list"),
        "simbion.robotics" => op == "status",
        "simbion.sandbox" => op == "status",
        "simbion.instinct" => op != "reset",
        "simbion.undo" => op == "list",
        "simbion.redteam" => matches!(op, "status" | "report" | "list" | "checks"),
        "simbion.honeypot" => matches!(op, "status" | "events" | "list"),
        "simbion.intent" => op == "compile",
        "simbion.act" => a["dry_run"].as_bool() == Some(true),
        "simbion.canary" => matches!(op, "list" | "check"),
        "simbion.guardian" => true,
        "simbion.maintenance" => op != "run" || a["apply"].as_bool() != Some(true),
        "simbion.world" => op != "reset",
        "simbion.fast" => true,
        "simbion.eval" => matches!(op, "list" | "run"),
        _ => false,
    }
}

fn hash(data: &[u8]) -> String {
    hex_bytes(&Sha256::digest(data))
}

/// Run one bounded PowerShell worker script from a real file (not -Command):
/// `-Command` re-quoting through the Windows argument parser drops embedded
/// quotes, so the script is materialised under the data dir and run with
/// `-File`. Returns the last stdout text.
pub(crate) fn ps_run(name: &str, script: &str, input: &[u8], timeout: Duration) -> Result<String> {
    let dir = data_dir().join("simbion-v2").join("ps");
    fs::create_dir_all(&dir).map_err(|_| "PS_DIR")?;
    let path = dir.join(name);
    fs::write(&path, script).map_err(|_| "PS_WRITE")?;
    let mut cmd = cmd_new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        &path.to_string_lossy(),
    ]);
    let mut payload = input.to_vec();
    if !payload.is_empty() && !payload.ends_with(b"\n") {
        payload.push(b'\n');
    }
    run_cmd_stdin(cmd, &payload, timeout)
}
fn read(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let m = path.symlink_metadata().map_err(|_| "UNAVAILABLE")?;
    if !m.is_file() || m.len() > limit {
        return Err("UNSAFE_OR_LARGE".into());
    }
    let mut buf = vec![];
    File::open(path)
        .and_then(|f| f.take(limit + 1).read_to_end(&mut buf))
        .map_err(|_| "READ")?;
    if buf.len() as u64 != m.len() {
        return Err("STALE".into());
    }
    Ok(buf)
}
fn create(path: &Path, bytes: &[u8]) -> Result<()> {
    File::create_new(path)
        .and_then(|mut f| {
            f.write_all(bytes)?;
            f.sync_all()
        })
        .map_err(|_| "WRITE_OR_CONFLICT".into())
}
fn store() -> PathBuf {
    data_dir().join("simbion-v1")
}
fn identity() -> String {
    hash(workspace_root().to_string_lossy().as_bytes())
}
fn scoped(parent: &Path, child: &str) -> Result<PathBuf> {
    let root = parent.canonicalize().map_err(|_| "WORKSPACE")?;
    let path = root.join(child);
    if !path.symlink_metadata().is_ok_and(|m| m.is_dir())
        || path.canonicalize().ok().as_ref() != Some(&path)
    {
        return Err("UNSAFE_DIRECTORY".into());
    }
    Ok(path)
}
fn describe(
    app: &str,
) -> Result<(
    &'static [&'static str],
    &'static [&'static str],
    &'static str,
)> {
    match app {
        "arena" => Ok((&[], &["/usr/local/bin/godot"], "offline_godot")),
        "video" => Ok((
            &["1.mp4", "2.mp4", "3.mp4", "pulse.wav"],
            &["blender", "ffmpeg", "ffprobe"],
            "blender_vse",
        )),
        "subtitle" => Ok((&["captions.srt"], &["nano", "python3"], "private_pty")),
        "photo" => Ok((
            &["photo.png"],
            &["inkscape", "python3", "ffmpeg"],
            "svg_layers",
        )),
        "document" => Ok((&["scene.json"], &[], "json_patch")),
        _ => Err("NO_LOCAL_BACKEND".into()),
    }
}
fn allowed(s: &Session, _app: &str) -> bool {
    // Owner order 2026-12-27: Simbion has no on/off switch. It is always
    // live; shadow only simulates a plan in a one-shot CLI process.
    // Exclusions no longer disable roots or apps.
    s.mode == "live" || s.mode == "shadow"
}
fn locate_bin(name: &str) -> Option<PathBuf> {
    let direct = Path::new(name);
    if direct.is_file() {
        return Some(direct.to_path_buf());
    }
    let base = direct
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(name)
        .to_string();
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let cand = dir.join(&base);
            if cand.is_file() {
                return Some(cand);
            }
            #[cfg(windows)]
            for ext in ["exe", "cmd", "bat", "com"] {
                let cand = dir.join(format!("{base}.{ext}"));
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        let cand = Path::new("/usr/bin").join(&base);
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}
fn dependencies(app: &str) -> Result<Value> {
    if app == "globe" {
        return Ok(
            json!({"backend":"existing_viewer","requires":"active frame, fresh camera readback"}),
        );
    }
    let (_, bins, method) = describe(app)?;
    let mut versions = BTreeMap::new();
    for name in bins {
        let path = locate_bin(name).ok_or("MISSING_APP")?;
        let m = path.metadata().map_err(|_| "MISSING_APP")?;
        if !m.is_file() {
            return Err("MISSING_APP".into());
        }
        versions.insert(
            name,
            (
                m.len(),
                m.modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_nanos() as u64),
            ),
        );
    }
    Ok(json!({"backend":method,"executables":versions}))
}
fn snapshot(app: &str) -> Result<Value> {
    let backend = dependencies(app)?;
    let dir = scoped(&workspace_root(), SOURCE)?;
    let mut files = BTreeMap::new();
    for f in describe(app)?.0 {
        files.insert(f, hash(&read(&dir.join(f), LIMIT)?));
    }
    let rev = hash(
        json!([identity(), app, backend, files])
            .to_string()
            .as_bytes(),
    );
    Ok(
        json!({"workspace":identity(),"app":app,"revision":rev,"backend":backend,"document":SOURCE,"sources":files}),
    )
}
pub(super) fn inspect() -> Result<Value> {
    let mut s = state()?.clone();
    let p = policy_record()?;
    if s.mode == "off" || s.mode == "paused" {
        s.mode = "live".into();
    }
    s.revision = p["revision"].clone();
    s.excluded.clear();
    let caps = APPS.iter().map(|a| {
        let ready = dependencies(a);
        json!({"action":a,"name":format!("Simbion {a}"),"candidate":ready.is_ok(),
            "observation":ready.unwrap_or_else(|e|json!(e)),"roots":ROOTS,
            "enabled":true,"always_on":true,
            "live_requires":"approved intent, pinned source and epoch","can_cancel":true,"ttl_seconds":120})
    }).collect::<Vec<_>>();
    let mut nodes = vec![json!({"id":"core:damar","label":"Damar","kind":"core"})];
    for r in ROOTS {
        nodes.push(json!({"id":format!("simbion-root:{r}"),"label":r,"kind":"simbion-root","enabled":true,"always_on":true}));
    }
    for a in APPS {
        nodes.push(json!({"id":format!("simbion:{a}"),"label":format!("Simbion {a}"),"kind":"simbion","enabled":true,"always_on":true}));
    }
    let mut edges = vec![];
    for r in ROOTS {
        edges.push(json!({"source":"core:damar","target":format!("simbion-root:{r}")}));
        for a in APPS {
            edges.push(json!({"source":format!("simbion-root:{r}"),"target":format!("simbion:{a}")}));
        }
    }
    Ok(
        json!({"schema":1,"process_session":life().0,"epoch":s.epoch,"mode":"live",
        "always_on":true,"roots":ROOTS,"excluded":[],"folder":SOURCE,"capabilities":caps,
        "map":{"nodes":nodes,"edges":edges},"history":s.recent,
        "scope":"owner PC, live host discovery plus grounded control","screen_capture":true,
        "host":host::snapshot(),"graph":hostgraph::summary(),"sense":sense::status_value(),
        "attach":attach::status()}),
    )
}
/// Make Simbion usable in any state: ensure the store exists, the durable
/// graph opens, autostart is registered and discovery is enabled. Called
/// once when the core boots; every step is best-effort and reported.
pub(crate) fn bootstrap() -> Value {
    let mut steps = serde_json::Map::new();
    steps.insert("store".into(), json!(fs::create_dir_all(store()).is_ok()));
    let graph = hostgraph::summary();
    steps.insert("graph".into(), json!(graph["available"] == true));
    let auto = attach::status();
    if auto["installed"] == true {
        steps.insert("autostart".into(), json!("present"));
    } else {
        let ok = attach::install().map(|v| v["installed"] == true).unwrap_or(false);
        steps.insert("autostart".into(), json!(ok));
    }
    let bin = av::selfcheck();
    steps.insert(
        "binary".into(),
        json!({"verified": bin["verified"], "changed": bin["changed"]}),
    );
    let _ = host::set_enabled(true);
    steps.insert("discovery".into(), json!(true));
    json!(steps)
}

/// Compact 24h drift summary for Presence and Companion.
pub(crate) fn presence_drift() -> Option<Value> {
    twin::presence_drift()
}

pub(crate) fn history_answer(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    if !(lower.starts_with("riwayat ") || lower.starts_with("apa yang terjadi ")
        || lower.starts_with("minggu lalu di folder ")) { return None; }
    knowledge::parse_folder(text)?;
    let v = knowledge::control(&json!({"op":"query","text":text})).ok()?;
    Some(firewall(v["answer"].as_str()?).0)
}

/// Mandatory prompt firewall for external text before it reaches the planner.
pub(crate) fn firewall(text: &str) -> (String, Value) {
    taint::firewall(text)
}

/// MCP-facing `simbion.*` tool descriptors. External MCP clients can call
/// any of these names directly; they route to `damar_control` with the same
/// authority and observational/mutation split as chat.
pub(crate) fn mcp_tools() -> Vec<Value> {
    let entries: [(&str, &str); 32] = [
        ("simbion.health", "Self-check of every Simbion host organ"),
        ("simbion.cap", "List Simbion capabilities"),
        ("simbion.graph", "Query the durable HostGraph"),
        ("simbion.attach", "Autostart/attach status"),
        ("simbion.av", "Host protection (AV exclusion) status"),
        ("simbion.sense", "Host sensing (screen, keys) status and controls"),
        ("simbion.proc", "Grounded procedure list/record/replay"),
        ("simbion.taint", "Prompt firewall scan/sanitize/firewall/status"),
        ("simbion.remote", "Remote host fleet and A2A JSON-RPC"),
        ("simbion.browser", "Local browser CDP control"),
        ("simbion.meme", "Durable outbound payloads"),
        ("simbion.wire", "Installed app wiring status"),
        ("simbion.intent", "Intent compiler (compile/run)"),
        ("simbion.pack", "Procedure packages (.simbionpack)"),
        ("simbion.skill", "Compile grounded procedures to local skills"),
        ("simbion.twin", "Digital twin snapshot/diff/replay/restart/drift"),
        ("simbion.instinct", "Anomaly baseline score/reset"),
        ("simbion.undo", "File version list/restore"),
        ("simbion.redteam", "Self-red-team run/report/list/checks"),
        ("simbion.honeypot", "Honeypot listener status/events/start/stop"),
        ("simbion.companion", "Phone companion HTTP presence surface"),
        ("simbion.memory", "Personal knowledge graph query/dream/events"),
        ("simbion.robotics", "MQTT 3.1.1 robotics/IoT bridge"),
        ("simbion.sandbox", "Zero-trust AppContainer sandbox status/ensure/run"),
        ("simbion.act", "Grounded host action (grant + receipt + rate gate)"),
        ("simbion.mode", "Session mode status/configuration"),
        ("simbion.canary", "Deception canary files plant/check/list/remove"),
        ("simbion.maintenance", "Nightly autonomous maintenance report/run"),
        ("simbion.world", "Predictive UI world model stats/predict/reset"),
        ("simbion.fast", "Local-first command dispatch without LLM"),
        ("simbion.eval", "Experience replay eval set export/run/list"),
        ("simbion.guardian", "Append-only hash-chained action journal status/verify/tail"),
    ];
    entries
        .iter()
        .map(|(name, desc)| {
            json!({
                "name": name,
                "description": desc,
                "inputSchema": {
                    "type": "object",
                    "additionalProperties": true,
                    "properties": {
                        "op": {"type": "string"},
                        "action": {"type": "string"},
                    }
                }
            })
        })
        .collect()
}

/// `simbion.health`: one read-only view of every host organ.
pub(crate) fn self_check() -> Value {
    let session = state().ok();
    json!({
        "always_on": true,
        "mode": session.as_ref().map(|s| s.mode.clone()).unwrap_or_else(|| "live".into()),
        "epoch": session.as_ref().map(|s| s.epoch).unwrap_or(0),
        "graph": hostgraph::summary(),
        "attach": attach::status(),
        "workers": workers::list(),
        "sense": sense::status_value(),
        "capabilities": ["act","cap","graph","attach","av","sense","proc","taint","remote","browser","meme","health","intent","pack","skill","twin","instinct","undo","redteam","honeypot","companion","memory","robotics","firewall","sandbox","offline","canary","maintenance","world","fast","eval","guardian"],
    })
}

fn policy_record() -> Result<Value> {
    let path = store().join("restrictions.json");
    if !path.try_exists().map_err(|_| "POLICY_STATE")? {
        return Ok(json!({"excluded":[]}));
    }
    let policy: Value =
        serde_json::from_slice(&read(&path, 4096)?).map_err(|_| "POLICY_CORRUPT")?;
    if !policy["excluded"].is_array() || !policy["revision"].is_string() {
        return Err("POLICY_CORRUPT".into());
    }
    Ok(policy)
}
fn configure(a: &Value) -> Result<Value> {
    let mode = a["value"].as_str().ok_or("MODE_REQUIRED")?;
    if matches!(mode, "off" | "paused") {
        return Err("ALWAYS_ON".into());
    }
    if !matches!(mode, "shadow" | "live") {
        return Err("INVALID_MODE".into());
    }
    let mut s = state()?;
    let dir = store();
    fs::create_dir_all(&dir).map_err(|_| "POLICY_DIR")?;
    let guard = File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("policy.lock"))
        .map_err(|_| "POLICY_LOCK")?;
    guard.lock().map_err(|_| "POLICY_LOCK")?;
    let current = policy_record()?;
    let mut excluded: Vec<String> =
        serde_json::from_value(current["excluded"].clone()).map_err(|_| "POLICY_INVALID")?;
    // Always-on: exclusion requests clear prior restrictions instead of
    // disabling roots or apps.
    let _ = a.get("exclude");
    excluded.clear();
    let policy = if a.get("exclude").is_some() {
        let v = json!({"revision":hex_bytes(&random_bytes(12)),"excluded":excluded});
        crate::atomic_write(&dir.join("restrictions.json"), v.to_string().as_bytes())?;
        v
    } else {
        current
    };
    s.revision = policy["revision"].clone();
    s.excluded = excluded;
    s.epoch = s.epoch.checked_add(1).ok_or("EPOCH_LIMIT")?;
    s.mode = mode.into();
    s.recent.clear();
    let sequence = s.seq;
    s.cursor.snapshot(sequence);
    save_session(&s)?;
    Ok(
        json!({"mode":mode,"epoch":s.epoch,"excluded":s.excluded,"receipt":{"verified":true,"scope":"session_policy"}}),
    )
}
struct Intent {
    app: String,
    id: String,
    epoch: u64,
    v5: u64,
    mode: &'static str,
    before: Value,
    edit: Option<(u64, String)>,
    watch: graph::Watch,
    start: Instant,
}
impl Intent {
    fn check(&self) -> Result<()> {
        let s = state()?;
        if policy_record()?["revision"] != s.revision
            || s.epoch != self.epoch
            || s.mode != "live"
            || !allowed(&s, &self.app)
            || authority_mode() != self.mode
            || self.mode == "read-only"
        {
            return Err("CANCELLED".into());
        }
        drop(s);
        cognition_v5::guard(&data_dir(), Some(self.v5)).map_err(|_| "CANCELLED")?;
        if self.start.elapsed() > Duration::from_secs(120) {
            return Err("TIMEOUT".into());
        }
        self.watch.check()?;
        if dependencies(&self.app)? != self.before["backend"]
            || identity() != self.before["workspace"]
        {
            return Err("STALE".into());
        }
        Ok(())
    }
    // Serialize the final dispatch with a change of the session grant.
    // Cancellation does not need to acquire the long-running worker lock.
    fn send<T>(&self, effect: impl FnOnce() -> Result<T>) -> Result<T> {
        self.check()?;
        dispatch(self.epoch, &self.app, effect)
    }
    fn run(&self, dir: &Path, program: &str, args: &[&str], output: Option<&str>) -> Result<()> {
        let mut cmd = cmd_new(Path::new("/usr/bin").join(program));
        let stdout = match output {
            None => Stdio::null(),
            Some(name) => File::create_new(dir.join(name))
                .map_err(|_| "OUTPUT_BUSY")?
                .into(),
        };
        cmd.current_dir(dir)
            .args(args)
            .stdin(Stdio::null())
            .stdout(stdout)
            .stderr(Stdio::null());
        cmd.env_remove("PYTHONPATH")
            .env_remove("PYTHONHOME")
            .env("OMP_NUM_THREADS", "2");
        let mut child = self.send(|| cmd.spawn().map_err(|_| "LAUNCH_FAILED".into()))?;
        // Retain the OS child handle. Never reacquire a worker by PID.
        loop {
            if let Err(e) = self.check() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
            match child.try_wait() {
                Ok(Some(status)) if status.success() => return Ok(()),
                Ok(Some(_)) => return Err(format!("WORKER_FAILED_{program}")),
                Ok(None) => std::thread::sleep(Duration::from_millis(8)),
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("DISCONNECTED".into());
                }
            }
        }
    }
    fn effect(&self) -> Result<Value> {
        self.check()?;
        let root = workspace_root();
        fs::create_dir(root.join(&self.id)).map_err(|_| "OUTPUT_BUSY")?;
        let work = scoped(&root, &self.id)?;
        let src = scoped(&root, SOURCE)?;
        for name in describe(&self.app)?.0 {
            self.check()?;
            let bytes = read(&src.join(name), LIMIT)?;
            if hash(&bytes) != self.before["sources"][name] {
                return Err("STALE".into());
            }
            self.send(|| create(&work.join(name), &bytes))?;
        }
        let (proof, outputs) = if self.app == "arena" {
            arena::play(self, &work)?
        } else {
            editor::perform(self, &work)?
        };
        self.check()?;
        if snapshot(&self.app)?["sources"] != self.before["sources"] {
            return Err("STALE".into());
        }
        let mut versions = BTreeMap::new();
        for name in outputs {
            versions.insert(name, hash(&read(&work.join(name), LIMIT)?));
        }
        if self.app == "video" {
            for name in describe("video")?.0 {
                let h = hash(&read(&work.join(name), LIMIT)?);
                if h != self.before["sources"][name] {
                    return Err("MISMATCH".into());
                }
                versions.insert(name, h);
            }
        }
        Ok(json!({"evidence":proof,"artifacts":versions}))
    }
}
fn valid_id(id: &str) -> bool {
    id.strip_prefix("sc-")
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}
pub(super) fn receipt(id: &str) -> Result<Value> {
    if id.starts_with("cam-") {
        return state()?
            .recent
            .iter()
            .find(|v| v["id"] == id)
            .cloned()
            .ok_or_else(|| "UNKNOWN_CAMERA".into());
    }
    if !valid_id(id) {
        return Err("INVALID_EFFECT".into());
    }
    let dir = store().join(id);
    let planned: Value = serde_json::from_slice(&read(&dir.join("intent.json"), 65536)?)
        .map_err(|_| "INVALID_INTENT")?;
    let app = planned["target"]["app"].as_str().ok_or("INVALID_TARGET")?;
    if !allowed(&*state()?, app) || planned["target"]["workspace"] != identity() {
        return Err("OUT_OF_SCOPE".into());
    }
    let Ok(bytes) = read(&dir.join("result.json"), 65536) else {
        return Ok(json!({"id":id,"verified":null,"status":"UNKNOWN","retry":false}));
    };
    let mut r: Value = serde_json::from_slice(&bytes).map_err(|_| "INVALID_RECEIPT")?;
    if r["id"] != id || r["revision"] != planned["target"]["revision"] {
        return Err("STALE_RECEIPT".into());
    }
    if r["verified"] == true {
        let files = r["artifacts"]
            .as_object()
            .filter(|m| !m.is_empty())
            .ok_or("MISSING_PROOF")?;
        let same = files.iter().all(|(k, v)| {
            !k.contains(['/', '\\'])
                && scoped(&workspace_root(), id)
                    .and_then(|d| read(&d.join(k), LIMIT))
                    .is_ok_and(|b| hash(&b) == *v)
        });
        if !same {
            r["verified"] = json!(false);
            r["status"] = json!("MISMATCH");
        }
    }
    Ok(r)
}
pub(super) fn control(a: &Value) -> Result<Value> {
    let action = a["action"].as_str().unwrap_or_default();
    if action == "simbion.globe" {
        return camera::run(a);
    }
    if action == "simbion.mode" {
        return configure(a);
    }
    match action {
        "simbion.act" => return bus::act(a),
        "simbion.cap" => return affordance::list(a),
        "simbion.graph" => return hostgraph::query(a),
        "simbion.attach" => return attach::control(a),
        "simbion.av" => return av::control(a),
        "simbion.sense" => return sense::control(a),
        "simbion.proc" => return proc::control(a),
        "simbion.taint" => return taint::control(a),
        "simbion.remote" => return remote::control(a),
        "simbion.browser" => return browser::control(a),
        "simbion.meme" => return meme::control(a),
        "simbion.wire" => return wire::control(a),
        "simbion.intent" => return intent::control(a),
        "simbion.pack" => return pack::control(a),
        "simbion.skill" => return skill::control(a),
        "simbion.twin" => return twin::control(a),
        "simbion.instinct" => return instinct::control(a),
        "simbion.undo" => return undo::control(a),
        "simbion.redteam" => return redteam::control(a),
        "simbion.honeypot" => return honeypot::control(a),
        "simbion.companion" => return crate::companion::control(a),
        "simbion.memory" => return knowledge::control(a),
        "simbion.robotics" => return robotics::control(a),
        "simbion.sandbox" => return sandbox::control(a),
        "simbion.canary" => return canary::control(a),
        "simbion.maintenance" => return maintenance::control(a),
        "simbion.world" => return world::control(a),
        "simbion.fast" => return fast::control(a),
        "simbion.eval" => return eval::control(a),
        "simbion.guardian" => return guardian::control(a),
        "simbion.health" => return Ok(self_check()),
        _ => {}
    }
    let app = action.strip_prefix("simbion.").ok_or("INVALID_ACTION")?;
    let s = state()?.clone();
    if !allowed(&s, app) {
        return Err("SIMBION_UNAVAILABLE".into());
    }
    let v5 = cognition_v5::guard(&data_dir(), None)?;
    let watch = graph::Watch::open(app)?;
    let mut before = snapshot(app)?;
    let edit = if app == "subtitle" {
        let cue = a
            .get("seq")
            .map_or(Some(2), Value::as_u64)
            .filter(|v| (1..=10000).contains(v))
            .ok_or("INVALID_CUE")?;
        let text = a
            .get("text")
            .map_or(Some("Damar Jakarta"), Value::as_str)
            .filter(|v| !v.trim().is_empty() && v.len() <= 800 && !v.chars().any(char::is_control))
            .ok_or("INVALID_CAPTION")?;
        before["revision"] = json!(hash(
            json!([before["revision"], cue, text])
                .to_string()
                .as_bytes()
        ));
        Some((cue, text.to_owned()))
    } else {
        None
    };
    if a.get("revision").is_some_and(|v| v != &before["revision"]) {
        return Err("STALE".into());
    }
    watch.check()?;
    if s.mode == "shadow" {
        return Ok(
            json!({"target":before,"receipt":{"status":"SIMULATED","scope":"plan","verified":null}}),
        );
    }
    let task = a.get("id").and_then(Value::as_str).unwrap_or("default");
    if task.len() > 64 || task.is_empty() {
        return Err("TASK_ID".into());
    }
    let id = format!(
        "sc-{}",
        hash(
            json!([
                identity(),
                app,
                task,
                if task == "default" {
                    &before["revision"]
                } else {
                    &Value::Null
                }
            ])
            .to_string()
            .as_bytes()
        )
    );
    let intent = Intent {
        app: app.into(),
        id: id.clone(),
        epoch: s.epoch,
        v5,
        mode: authority_mode(),
        before: before.clone(),
        edit,
        watch,
        start: Instant::now(),
    };
    intent.check()?;
    let dir = store();
    fs::create_dir_all(&dir).map_err(|_| "STORE")?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("worker.lock"))
        .map_err(|_| "LOCK")?;
    lock.try_lock().map_err(|_| "BUSY_DO_NOT_REPLAY")?;
    let slot = dir.join(&id);
    if let Err(e) = fs::create_dir(&slot) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err("STORE".into());
        }
        let prior = receipt(&id)?;
        if prior["revision"].is_string() && prior["revision"] != before["revision"] {
            return Err("TASK_CONFLICT".into());
        }
        drop(lock);
        continual::recover(&id);
        return Ok(json!({"id":id,"receipt":prior,"dispatched":false}));
    }
    let attempt = hex_bytes(&random_bytes(12));
    let mut planned = json!({"schema":1,"session":life().0,"id":id,"attempt":attempt,"epoch":s.epoch,
        "target":before,"at_ms":now_ms(),"state":"PLANNED","ttl_ms":120000,"retry":false});
    continual::tag(&mut planned);
    create(&slot.join("intent.json"), planned.to_string().as_bytes())?;
    continual::pending(&planned);
    intent.check()?;
    create(&slot.join("dispatched"), &[])?;
    let result = intent.effect().and_then(|p| intent.check().map(|_| p));
    let (status, verified, reason, observed) = match result {
        Ok(proof) => ("VERIFIED", Some(true), None, proof),
        Err(e) if e == "MISMATCH" => ("MISMATCH", Some(false), Some(e), Value::Null),
        Err(e) if e == "CANCELLED" => ("CANCELLED", None, Some(e), Value::Null),
        Err(e) => ("UNKNOWN", None, Some(e), Value::Null),
    };
    let mut r = json!({"schema":1,"id":id,"attempt":attempt,"target":app,"session":life().0,"revision":before["revision"],
        "status":status,"verified":verified,"reason":reason,"retry":false,"scope":"workspace_copy","partial_possible":verified!=Some(true),
        "elapsed_ms":intent.start.elapsed().as_millis(),"monotonic_ms":life().1.elapsed().as_millis(),
        "artifacts":observed["artifacts"],"evidence":observed["evidence"]});
    create(&slot.join("result.json"), r.to_string().as_bytes())?;
    if verified == Some(true) {
        r = receipt(&id)?
    }
    {
        let mut cur = state()?;
        if s.epoch != cur.epoch {
            return Err("CANCELLED_DO_NOT_REPLAY".into());
        }
        if graph::publish(&mut cur, &intent, &r).is_err() {
            r["index_error"] = json!(true)
        }
    }
    let belief = dnoi::runtime::record(
        &data_dir(),
        app,
        "artifact_readback",
        "simbion",
        r["verified"].as_bool(),
    );
    drop(lock);
    continual::observe(&planned, &r, &belief);
    Ok(json!({"id":id,"receipt":r,"dispatched":true,"dnoi":belief}))
}

pub(super) fn globe_enabled() -> bool {
    state().is_ok_and(|s| allowed(&s, "globe"))
}
pub(super) fn owner_request(path: &str, a: &Value) -> Result<Value> {
    match path {
        "/api/r9/simbion/continual" => continual::control(a),
        "/api/r9/simbion/camera" => camera::relay(a),
        "/api/r9/simbion/settings" => configure(a),
        "/api/r9/simbion/host" => Ok(match a["op"].as_str() {
            Some("off") => host::set_enabled(false),
            Some("on") => host::set_enabled(true),
            _ => host::snapshot(),
        }),
        _ => Err("UNKNOWN_SIMBION_REQUEST".into()),
    }
}

pub(super) fn find(app: &str) -> Result<Value> {
    graph::find(app)
}

fn dispatch<T>(epoch: u64, app: &str, effect: impl FnOnce() -> Result<T>) -> Result<T> {
    let current = state()?;
    if current.epoch != epoch || current.mode != "live" || !allowed(&current, app) {
        return Err("CANCELLED".into());
    }
    effect()
}

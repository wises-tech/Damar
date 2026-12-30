use super::*;
/// Ordered snapshots and invalidations. Once a gap is seen, a later delta
/// cannot restore trust. Only an explicit snapshot of this session can.
#[derive(Default, Clone)]
pub(super) struct Cursor {
    pub(super) last: u64,
    stale: bool,
}
impl Cursor {
    pub(super) fn snapshot(&mut self, seq: u64) {
        self.last = seq;
        self.stale = false
    }
    pub(super) fn advance(&mut self, seq: u64) -> Result<()> {
        if self.stale || self.last.checked_add(1) != Some(seq) {
            self.stale = true;
            return Err("STALE".into());
        }
        self.last = seq;
        Ok(())
    }
}

/// One subscription per active intent, never the entire workspace. Events
/// invalidate the snapshot even if another writer restores the same bytes.
pub(super) struct Watch {
    #[cfg(target_os = "linux")]
    fd: File,
    #[cfg(not(target_os = "linux"))]
    app: String,
    #[cfg(not(target_os = "linux"))]
    stamp: String,
}
/// Portable freshness stamp: metadata (len + mtime) of every pinned source
/// file. Used where inotify is unavailable (Windows, macOS).
#[cfg(not(target_os = "linux"))]
fn source_stamp(app: &str) -> Result<String> {
    let root = scoped(&workspace_root(), SOURCE)?;
    let mut parts = Vec::new();
    for name in describe(app)?.0 {
        let file = root.join(name);
        let meta = file.symlink_metadata().map_err(|_| "UNSAFE_INPUT")?;
        if !meta.is_file() {
            return Err("UNSAFE_INPUT".into());
        }
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);
        parts.push(format!("{name}:{}:{mtime}", meta.len()));
    }
    Ok(hash(parts.join("|").as_bytes()))
}
impl Watch {
    pub(super) fn open(app: &str) -> Result<Self> {
        #[cfg(target_os = "linux")]
        {
            use std::ffi::CString;
            use std::os::{
                fd::{AsRawFd, FromRawFd},
                unix::ffi::OsStrExt,
            };
            let root = scoped(&workspace_root(), SOURCE)?;
            // SAFETY: inotify_init1 does not take pointers. Transfer ownership
            // exactly once to File. Dropping File removes all watches.
            let raw = unsafe { libc::inotify_init1(libc::IN_NONBLOCK | libc::IN_CLOEXEC) };
            if raw < 0 {
                return Err("WATCH_UNAVAILABLE".into());
            }
            let fd = unsafe { File::from_raw_fd(raw) };
            for name in describe(app)?.0 {
                let file = root.join(name);
                if !file.symlink_metadata().is_ok_and(|m| m.is_file()) {
                    return Err("UNSAFE_INPUT".into());
                }
                let path = CString::new(file.as_os_str().as_bytes()).map_err(|_| "INVALID_PATH")?;
                // SAFETY: path is NUL-terminated and lives through the call.
                let flags = libc::IN_MODIFY
                    | libc::IN_ATTRIB
                    | libc::IN_CLOSE_WRITE
                    | libc::IN_MOVE_SELF
                    | libc::IN_DELETE_SELF
                    | libc::IN_DONT_FOLLOW;
                if unsafe { libc::inotify_add_watch(fd.as_raw_fd(), path.as_ptr(), flags) } < 0 {
                    return Err("WATCH_UNAVAILABLE".into());
                }
            }
            Ok(Self { fd })
        }
        #[cfg(not(target_os = "linux"))]
        {
            Ok(Self {
                app: app.to_string(),
                stamp: source_stamp(app)?,
            })
        }
    }
    pub(super) fn check(&self) -> Result<()> {
        #[cfg(target_os = "linux")]
        {
            let mut buffer = [0u8; 4096];
            match (&self.fd).read(&mut buffer) {
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => (),
                _ => return Err("STALE".into()),
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            if source_stamp(&self.app)? != self.stamp {
                return Err("STALE".into());
            }
        }
        Ok(())
    }
}
pub(super) fn publish(cur: &mut Session, intent: &Intent, receipt: &Value) -> Result<()> {
    let s = &mut cur.cursor;
    let seq = cur.seq.checked_add(1).ok_or("OVERFLOW")?;
    s.advance(seq)?;
    cur.seq = seq;
    let app = &intent.app;
    let backend = &intent.before["backend"]["backend"];
    let mut edges = vec![
        json!([identity(), "session", life().0]),
        json!([life().0, "uses", backend]),
        json!([backend, "produced", intent.id]),
        json!([intent.id, "result", receipt["status"]]),
        json!([intent.id, "evidence", receipt["attempt"]]),
    ];
    let object = match app.as_str() {
        "document" => "edited.json",
        "video" => "project.blend",
        "photo" => "cover.svg",
        "subtitle" => "captions.srt",
        "arena" => "truth.json",
        _ => "unknown",
    };
    if receipt["verified"] == true {
        edges.push(json!([intent.id, "document", object]));
        if let Some(items) = receipt["evidence"]["objects"].as_array() {
            for id in items.iter().take(12).filter(|v| **v != object) {
                let kind = match app.as_str() {
                    "document" => "symbol",
                    "photo" => "layer",
                    "video" => "strip",
                    "subtitle" => "cue",
                    _ => "event",
                };
                edges.push(json!([object, kind, id]));
            }
        }
        if app == "document" {
            edges.push(json!(["/take", "byte", receipt["evidence"]["utf8_byte"]]));
        }
    }
    let node = json!({"seq":seq,"session":life().0,"app":app,"revision":intent.before["revision"],
        "effect":intent.id,"status":receipt["status"],"edges":edges,"observed_ms":now_ms(),
        "historic":true,"source":"artifact_readback","schema":1});
    // No capabilities, handles or live grants are serialized. Last entry
    // per backend, keyed by the private workspace, for bounded lookup.
    let index = store().join(format!("index-{}-{}.json", identity(), app));
    crate::atomic_write(&index, node.to_string().as_bytes())?;
    cur.recent.push(node);
    if cur.recent.len() > 16 {
        if let Some(n) = cur.recent.iter().position(|r| r["scope"] != "camera") {
            cur.recent.remove(n);
        }
    }
    Ok(())
}
pub(super) fn find(app: &str) -> Result<Value> {
    let session = state()?;
    if !APPS.contains(&app) || !allowed(&session, app) {
        return Err("EXCLUDED_OR_OFF".into());
    }
    let path = store().join(format!("index-{}-{}.json", identity(), app));
    let entry: Value = serde_json::from_slice(&read(&path, 32768)?).map_err(|_| "INDEX_INVALID")?;
    if entry["app"] != app || entry["schema"] != 1 {
        return Err("INDEX_VERSION".into());
    }
    let same = entry["session"] == life().0;
    Ok(
        json!({"last_observation":entry,"same_session":same,"grants_restored":false,
        "age_ms":now_ms().saturating_sub(entry["observed_ms"].as_u64().unwrap_or_default())}),
    )
}

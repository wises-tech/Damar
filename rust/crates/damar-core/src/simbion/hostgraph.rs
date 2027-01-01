//! HostGraph: durable model of the machine Simbion lives on.
//!
//! Phase 1 of the "Inang" plan. The in-memory registry in host.rs is a
//! snapshot; this module is the part that survives a restart: nodes
//! (windows, processes, files, organs), ownership edges, capability grants
//! (owner-granted or auto-granted after N verified successes) and success
//! counters used by the auto-grant rule.
use super::*;
use rusqlite::{params, Connection};

/// Verified successes of one (target, verb) before an owner grant is no
/// longer required for that pair.
pub(crate) const AUTO_GRANT_AFTER: i64 = 3;
/// Lifetime of a grant, in milliseconds.
pub(crate) const GRANT_TTL_MS: i64 = 24 * 3600 * 1000;

fn db_path() -> PathBuf {
    data_dir().join("simbion-v2").join("host.db")
}

fn conn() -> Result<Connection> {
    let path = db_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| "GRAPH_DIR")?;
    }
    let db = Connection::open(&path).map_err(|_| "GRAPH_OPEN")?;
    db.execute_batch(
        "PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;
         CREATE TABLE IF NOT EXISTS nodes(
           id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT,
           data TEXT, revision TEXT, seen_ms INTEGER);
         CREATE TABLE IF NOT EXISTS edges(
           src TEXT NOT NULL, dst TEXT NOT NULL, rel TEXT NOT NULL,
           seen_ms INTEGER, PRIMARY KEY(src,dst,rel));
         CREATE TABLE IF NOT EXISTS grants(
           target TEXT NOT NULL, verb TEXT NOT NULL,
           granted_ms INTEGER, expires_ms INTEGER, source TEXT,
           ok_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(target,verb));
         CREATE TABLE IF NOT EXISTS procedures(
           id TEXT PRIMARY KEY, goal TEXT, steps TEXT,
           ok_count INTEGER NOT NULL DEFAULT 0,
           created_ms INTEGER, last_ok_ms INTEGER);
         CREATE TABLE IF NOT EXISTS events(
           seq INTEGER PRIMARY KEY AUTOINCREMENT,
           at_ms INTEGER NOT NULL, kind TEXT NOT NULL,
           subject TEXT, detail TEXT);
         CREATE INDEX IF NOT EXISTS events_at ON events(at_ms);
         CREATE INDEX IF NOT EXISTS nodes_seen ON nodes(seen_ms);",
    )
    .map_err(|_| "GRAPH_SCHEMA")?;
    Ok(db)
}

fn insert_event(
    db: &Connection,
    at_ms: i64,
    kind: &str,
    subject: &str,
    detail: &str,
) -> Result<i64> {
    db.execute(
        "INSERT INTO events(at_ms,kind,subject,detail) VALUES(?1,?2,?3,?4)",
        params![at_ms, kind, subject, detail],
    )
    .map_err(|_| "GRAPH_EVENT")?;
    Ok(db.last_insert_rowid())
}

/// Append one durable activity event (HostGraph timeline).
pub(crate) fn add_event(kind: &str, subject: &str, detail: &Value) -> Result<i64> {
    let db = conn()?;
    insert_event(&db, now_ms() as i64, kind, subject, &detail.to_string())
}

/// Append one activity event at an explicit timestamp (imports, tests).
pub(crate) fn add_event_at(
    at_ms: i64,
    kind: &str,
    subject: &str,
    detail: &Value,
) -> Result<i64> {
    let db = conn()?;
    insert_event(&db, at_ms, kind, subject, &detail.to_string())
}

/// Events in `[from_ms, to_ms]` (newest last), optionally filtered by a
/// case-insensitive substring on subject or detail.
pub(crate) fn events_between(
    from_ms: i64,
    to_ms: i64,
    needle: Option<&str>,
    limit: usize,
) -> Vec<Value> {
    let Ok(db) = conn() else { return Vec::new() };
    let limit = limit.clamp(1, 2000) as i64;
    let mut out = Vec::new();
    let needle = needle.map(|n| n.to_ascii_lowercase()).unwrap_or_default();
    // detail column index is 4
    let sql = "SELECT seq,at_ms,kind,subject,detail FROM events
               WHERE at_ms BETWEEN ?1 AND ?2 ORDER BY at_ms DESC, seq DESC";
    if let Ok(mut stmt) = db.prepare(sql) {
        if let Ok(rows) = stmt.query_map(params![from_ms, to_ms], |r| {
            Ok(json!({
                "seq": r.get::<_, i64>(0)?,
                "at_ms": r.get::<_, i64>(1)?,
                "kind": r.get::<_, String>(2)?,
                "subject": r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                "detail": r.get::<_, Option<String>>(4)?
                    .as_deref().and_then(|s| serde_json::from_str::<Value>(s).ok()),
            }))
        }) {
            for row in rows.flatten() {
                if out.len()>=limit as usize {break;}
                if needle.is_empty() {
                    out.push(row);
                } else {
                    let hay = format!(
                        "{} {}", row["subject"].as_str().unwrap_or(""),
                        if row["detail"].is_null() { String::new() } else { row["detail"].to_string() }
                    ).to_ascii_lowercase();
                    if hay.contains(&needle) { out.push(row); }
                }
            }
        }
    }
    out.reverse();
    out
}

/// Nodes whose `seen_ms` is inside the window, optionally by kind prefix and
/// substring on id/label/data.
pub(crate) fn nodes_between(
    from_ms: i64,
    to_ms: i64,
    kind: Option<&str>,
    needle: Option<&str>,
    limit: usize,
) -> Vec<Value> {
    let Ok(db) = conn() else { return Vec::new() };
    let limit = limit.clamp(1, 2000) as i64;
    let mut out = Vec::new();
    let sql = "SELECT id,kind,label,data,revision,seen_ms FROM nodes
               WHERE seen_ms BETWEEN ?1 AND ?2 ORDER BY seen_ms DESC, id";
    if let Ok(mut stmt) = db.prepare(sql) {
        if let Ok(rows) = stmt.query_map(params![from_ms, to_ms], |r| {
            let data: Option<String> = r.get(3)?;
            Ok(json!({
                "id": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?,
                "label": r.get::<_, Option<String>>(2)?,
                "data": data.as_deref().and_then(|s| serde_json::from_str::<Value>(s).ok()),
                "revision": r.get::<_, Option<String>>(4)?,
                "seen_ms": r.get::<_, Option<i64>>(5)?,
            }))
        }) {
            let needle = needle.map(|n| n.to_ascii_lowercase()).unwrap_or_default();
            for row in rows.flatten() {
                if out.len()>=limit as usize {break;}
                if let Some(k) = kind {
                    if row["kind"].as_str().map(|v| v.starts_with(k)).unwrap_or(false) == false {
                        continue;
                    }
                }
                if !needle.is_empty() {
                    let hay = format!(
                        "{} {} {}", row["id"].as_str().unwrap_or(""),
                        row["label"].as_str().unwrap_or(""),
                        if row["data"].is_null() { String::new() } else { row["data"].to_string() }
                    ).to_ascii_lowercase();
                    if !hay.contains(&needle) { continue; }
                }
                out.push(row);
            }
        }
    }
    out.reverse();
    out
}

/// Procedures last replayed inside the window.
pub(crate) fn procedures_between(from_ms: i64, to_ms: i64, limit: usize) -> Vec<Value> {
    let Ok(db) = conn() else { return Vec::new() };
    let limit = limit.clamp(1, 500) as i64;
    let mut out = Vec::new();
    if let Ok(mut stmt) = db.prepare(
        "SELECT id,goal,ok_count,last_ok_ms FROM procedures
         WHERE last_ok_ms BETWEEN ?1 AND ?2 ORDER BY last_ok_ms ASC LIMIT ?3",
    ) {
        if let Ok(rows) = stmt.query_map(params![from_ms, to_ms, limit], |r| {
            Ok(json!({"id": r.get::<_, String>(0)?, "goal": r.get::<_, Option<String>>(1)?,
                "ok_count": r.get::<_, i64>(2)?, "last_ok_ms": r.get::<_, Option<i64>>(3)?}))
        }) {
            out = rows.flatten().collect();
        }
    }
    out
}

fn label_of(n: &Value) -> String {
    for key in ["title", "exe", "path", "name", "label"] {
        if let Some(s) = n[key].as_str() {
            if !s.is_empty() {
                return s.chars().take(160).collect();
            }
        }
    }
    n["id"].as_str().unwrap_or("?").chars().take(160).collect()
}

fn upsert_node(
    tx: &rusqlite::Transaction,
    id: &str,
    kind: &str,
    label: &str,
    data: &Value,
    now: i64,
) -> Result<()> {
    let text = data.to_string();
    let revision = hash(text.as_bytes());
    tx.execute(
        "INSERT INTO nodes(id,kind,label,data,revision,seen_ms) VALUES(?1,?2,?3,?4,?5,?6)
         ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,label=excluded.label,
           data=excluded.data,revision=excluded.revision,seen_ms=excluded.seen_ms",
        params![id, kind, label, text, revision, now],
    )
    .map_err(|_| "GRAPH_NODE")?;
    Ok(())
}

/// Upsert a single node outside the discovery snapshot (e.g. a UI map).
pub(crate) fn put_node(id: &str, kind: &str, label: &str, data: &Value) -> Result<()> {
    let mut db = conn()?;
    let tx = db.transaction().map_err(|_| "GRAPH_TX")?;
    upsert_node(&tx, id, kind, label, data, now_ms() as i64)?;
    tx.commit().map_err(|_| "GRAPH_COMMIT")?;
    Ok(())
}

fn base_name(exe: &str) -> String {
    exe.rsplit(['\\', '/'])
        .next()
        .unwrap_or(exe)
        .trim_matches('"')
        .to_ascii_lowercase()
}

/// Find the installed/registered app that owns a process or window. Prefer an
/// exact executable basename match; otherwise accept a unique title match for
/// packaged apps (e.g. Paint/Notepad) that have no executable in the registry.
pub(crate) fn match_app(apps: &[Value], exe: &str, title: &str) -> Option<String> {
    let base = base_name(exe);
    if !base.is_empty() {
        for a in apps {
            if a["exe"]
                .as_str()
                .filter(|e| !e.is_empty())
                .is_some_and(|e| base_name(e) == base)
            {
                if let Some(id) = a["id"].as_str() {
                    return Some(id.to_string());
                }
            }
        }
    }
    let title = title.trim().to_ascii_lowercase();
    if title.len() < 3 {
        return None;
    }
    let mut found: Option<String> = None;
    for a in apps {
        let Some(name) = a["name"].as_str() else { continue };
        let name = name.trim().to_ascii_lowercase();
        if name.len() < 3 {
            continue;
        }
        if title == name || title.contains(&name) {
            if found.is_some() {
                return None;
            }
            found = a["id"].as_str().map(str::to_string);
        }
    }
    found
}

/// Resolve a friendly window target such as `window:Paint` against the live
/// discovery snapshot. Exact node ids always win; ambiguous aliases are left
/// untouched and fail as UNKNOWN_TARGET instead of guessing.
pub(crate) fn resolve_target(target: &str) -> String {
    if find(target).is_some() {
        return target.to_string();
    }
    let Some(alias) = target.strip_prefix("window:") else {
        return target.to_string();
    };
    let needle = alias.trim().to_ascii_lowercase();
    if needle.is_empty() || needle.chars().all(|c| c.is_ascii_hexdigit()) {
        return target.to_string();
    }
    let snap = super::host::snapshot();
    let processes = snap["processes"].as_array().cloned().unwrap_or_default();
    let mut matches: Vec<String> = Vec::new();
    for w in snap["windows"].as_array().into_iter().flatten() {
        let title = w["title"].as_str().unwrap_or("").to_ascii_lowercase();
        let class = w["class"].as_str().unwrap_or("").to_ascii_lowercase();
        let exe = w["pid"]
            .as_u64()
            .and_then(|pid| {
                processes.iter().find(|p| p["pid"].as_u64() == Some(pid))
            })
            .and_then(|p| p["exe"].as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if title.contains(&needle) || class.contains(&needle) || exe.contains(&needle) {
            if let Some(id) = w["id"].as_str() {
                matches.push(id.to_string());
            }
        }
    }
    if matches.len() == 1 {
        matches.remove(0)
    } else {
        target.to_string()
    }
}

/// Fold one host.rs registry snapshot into the durable graph.
pub(crate) fn sync(snap: &Value) -> Result<()> {
    let mut db = conn()?;
    let now = now_ms() as i64;
    let tx = db.transaction().map_err(|_| "GRAPH_TX")?;
    // Remember which nodes already existed so newly appeared files/apps/startup
    // entries become durable timeline events (S9 knowledge graph).
    let mut existed: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Ok(mut stmt) = tx.prepare("SELECT id FROM nodes") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for id in rows.flatten() { existed.insert(id); }
        }
    }
    upsert_node(
        &tx,
        "core:damar",
        "core",
        "Damar",
        &json!({"host":true}),
        now,
    )?;
    for key in [
        "windows", "processes", "files", "fileNodes", "organs", "startup", "network", "apps",
    ] {
        for n in snap[key].as_array().into_iter().flatten() {
            let id = n["id"].as_str().unwrap_or_default();
            if id.is_empty() {
                continue;
            }
            let kind = n["kind"].as_str().unwrap_or(key);
            let label = label_of(n);
            upsert_node(&tx, id, kind, &label, n, now)?;
            let tracked = id.starts_with("file:") || matches!(kind, "app" | "startup");
            if tracked && !existed.contains(id) {
                let _ = insert_event(&tx, now, "node.appeared", id,
                    &json!({"kind": kind, "label": label}).to_string());
            }
        }
    }
    for w in snap["windows"].as_array().into_iter().flatten() {
        if let (Some(id), Some(pid)) = (w["id"].as_str(), w["pid"].as_u64()) {
            tx.execute(
                "INSERT OR IGNORE INTO edges(src,dst,rel,seen_ms) VALUES(?1,?2,'owned-by',?3)",
                params![id, format!("process:{pid}"), now],
            )
            .ok();
        }
    }
    // App <-> process/window wiring by exe basename and unique title match.
    let apps = snap["apps"].as_array().cloned().unwrap_or_default();
    let mut pid_app: Vec<(u64, String)> = Vec::new();
    let mut pid_exe: Vec<(u64, String)> = Vec::new();
    for p in snap["processes"].as_array().into_iter().flatten() {
        if let (Some(pid), Some(exe)) = (p["pid"].as_u64(), p["exe"].as_str()) {
            pid_exe.push((pid, exe.to_string()));
            if let Some(app) = match_app(&apps, exe, "") {
                tx.execute(
                    "INSERT OR IGNORE INTO edges(src,dst,rel,seen_ms) VALUES(?1,?2,'runs',?3)",
                    params![app, format!("process:{pid}"), now],
                )
                .ok();
                pid_app.push((pid, app));
            }
        }
    }
    for w in snap["windows"].as_array().into_iter().flatten() {
        let (Some(id), Some(pid)) = (w["id"].as_str(), w["pid"].as_u64()) else { continue };
        let exe = pid_exe
            .iter()
            .find(|(p, _)| *p == pid)
            .map(|(_, e)| e.as_str())
            .unwrap_or("");
        let title = w["title"].as_str().unwrap_or("");
        let app = match_app(&apps, exe, title)
            .or_else(|| pid_app.iter().find(|(p, _)| *p == pid).map(|(_, a)| a.clone()));
        if let Some(app) = app {
            tx.execute(
                "INSERT OR IGNORE INTO edges(src,dst,rel,seen_ms) VALUES(?1,?2,'runs',?3)",
                params![app, format!("process:{pid}"), now],
            )
            .ok();
            tx.execute(
                "INSERT OR IGNORE INTO edges(src,dst,rel,seen_ms) VALUES(?1,?2,'of-app',?3)",
                params![id, app, now],
            )
            .ok();
        }
    }
    // Windows and processes churn every tick; drop the ones not seen now.
    tx.execute(
        "DELETE FROM nodes WHERE kind IN ('window','process') AND seen_ms < ?1",
        params![now],
    )
    .ok();
    tx.commit().map_err(|_| "GRAPH_COMMIT")?;
    Ok(())
}

// ---------------------------------------------------------------- procedures
pub(crate) fn proc_save(id: &str, goal: &str, steps: &Value) -> Result<()> {
    let db = conn()?;
    let now = now_ms() as i64;
    db.execute(
        "INSERT INTO procedures(id,goal,steps,ok_count,created_ms,last_ok_ms)
         VALUES(?1,?2,?3,1,?4,?4)
         ON CONFLICT(id) DO UPDATE SET steps=excluded.steps,
           ok_count=procedures.ok_count+1, last_ok_ms=excluded.last_ok_ms",
        params![id, goal, steps.to_string(), now],
    )
    .map_err(|_| "PROC_SAVE")?;
    let _ = insert_event(&db, now, "procedure.saved", id, &json!({"goal": goal}).to_string());
    Ok(())
}

pub(crate) fn proc_get(id: &str) -> Option<Value> {
    let db = conn().ok()?;
    let mut stmt = db
        .prepare("SELECT id,goal,steps,ok_count,created_ms,last_ok_ms FROM procedures WHERE id=?1")
        .ok()?;
    stmt.query_row(params![id], |r| {
        let raw: String = r.get(2)?;
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "goal": r.get::<_, Option<String>>(1)?,
            "steps": serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null),
            "ok_count": r.get::<_, i64>(3)?,
            "created_ms": r.get::<_, Option<i64>>(4)?,
            "last_ok_ms": r.get::<_, Option<i64>>(5)?,
        }))
    })
    .ok()
}

pub(crate) fn proc_bump(id: &str) {
    if let Ok(db) = conn() {
        let now = now_ms() as i64;
        let _ = db.execute(
            "UPDATE procedures SET ok_count=ok_count+1, last_ok_ms=?2 WHERE id=?1",
            params![id, now],
        );
        let _ = insert_event(&db, now, "procedure.replayed", id, &json!({}).to_string());
    }
}

pub(crate) fn proc_list(limit: usize) -> Vec<Value> {
    let Ok(db) = conn() else {
        return Vec::new();
    };
    let limit = limit.clamp(1, 200) as i64;
    let mut out = Vec::new();
    if let Ok(mut stmt) = db.prepare(
        "SELECT id,goal,steps,ok_count,created_ms,last_ok_ms FROM procedures ORDER BY ok_count DESC LIMIT ?1",
    ) {
        if let Ok(rows) = stmt.query_map(params![limit], |r| {
            let raw: String = r.get(2)?;
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "goal": r.get::<_, Option<String>>(1)?,
                "steps": serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null),
                "ok_count": r.get::<_, i64>(3)?,
                "created_ms": r.get::<_, Option<i64>>(4)?,
                "last_ok_ms": r.get::<_, Option<i64>>(5)?,
            }))
        }) {
            out = rows.flatten().collect();
        }
    }
    out
}

pub(crate) fn summary() -> Value {
    let Ok(db) = conn() else {
        return json!({"available": false});
    };
    let count = |sql: &str| -> i64 { db.query_row(sql, [], |r| r.get(0)).unwrap_or(0) };
    let mut kinds = serde_json::Map::new();
    if let Ok(mut stmt) = db.prepare("SELECT kind, COUNT(*) FROM nodes GROUP BY kind") {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
            for row in rows.flatten() {
                kinds.insert(row.0, json!(row.1));
            }
        }
    }
    let last: Option<i64> = db.query_row("SELECT MAX(seen_ms) FROM nodes", [], |r| r.get(0)).ok();
    let last_event: Option<i64> = db.query_row("SELECT MAX(at_ms) FROM events", [], |r| r.get(0)).ok();
    json!({
        "available": true,
        "path": db_path().to_string_lossy(),
        "nodes": count("SELECT COUNT(*) FROM nodes"),
        "edges": count("SELECT COUNT(*) FROM edges"),
        "grants": count("SELECT COUNT(*) FROM grants"),
        "procedures": count("SELECT COUNT(*) FROM procedures"),
        "events": count("SELECT COUNT(*) FROM events"),
        "active_grants": count("SELECT COUNT(*) FROM grants WHERE expires_ms > (strftime('%s','now')*1000)"),
        "kinds": kinds,
        "last_sync_ms": last,
        "last_event_ms": last_event,
        "auto_grant_after": AUTO_GRANT_AFTER,
    })
}

pub(crate) fn nodes(kind: Option<&str>, limit: usize) -> Vec<Value> {
    let Ok(db) = conn() else {
        return Vec::new();
    };
    let limit = limit.clamp(1, 500) as i64;
    let mut out = Vec::new();
    let sql = if kind.is_some() {
        "SELECT id,kind,label,data,revision,seen_ms FROM nodes WHERE kind=?1 ORDER BY seen_ms DESC LIMIT ?2"
    } else {
        "SELECT id,kind,label,data,revision,seen_ms FROM nodes ORDER BY seen_ms DESC LIMIT ?1"
    };
    let map = |r: &rusqlite::Row| -> rusqlite::Result<Value> {
        let data: Option<String> = r.get(3)?;
        Ok(json!({
            "id": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?,
            "label": r.get::<_, Option<String>>(2)?,
            "data": data.as_deref().and_then(|s| serde_json::from_str::<Value>(s).ok()),
            "revision": r.get::<_, Option<String>>(4)?,
            "seen_ms": r.get::<_, Option<i64>>(5)?,
        }))
    };
    if let Some(k) = kind {
        if let Ok(mut stmt) = db.prepare(sql) {
            if let Ok(rows) = stmt.query_map(params![k, limit], map) {
                out = rows.flatten().collect();
            }
        }
    } else if let Ok(mut stmt) = db.prepare(sql) {
        if let Ok(rows) = stmt.query_map(params![limit], map) {
            out = rows.flatten().collect();
        }
    }
    out
}

pub(crate) fn find(target: &str) -> Option<Value> {
    let db = conn().ok()?;
    let mut stmt = db
        .prepare("SELECT id,kind,label,data,revision,seen_ms FROM nodes WHERE id=?1")
        .ok()?;
    stmt.query_row(params![target], |r| {
        let data: Option<String> = r.get(3)?;
        Ok(json!({
            "id": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?,
            "label": r.get::<_, Option<String>>(2)?,
            "data": data.as_deref().and_then(|s| serde_json::from_str::<Value>(s).ok()),
            "revision": r.get::<_, Option<String>>(4)?,
            "seen_ms": r.get::<_, Option<i64>>(5)?,
        }))
    })
    .ok()
}

fn grant_row(db: &Connection, target: &str, verb: &str) -> Option<(i64, i64, String, i64)> {
    db.query_row(
        "SELECT COALESCE(expires_ms,0), COALESCE(ok_count,0), COALESCE(source,''), COALESCE(granted_ms,0)
         FROM grants WHERE target=?1 AND verb=?2",
        params![target, verb],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .ok()
}

fn write_grant(db: &Connection, target: &str, verb: &str, source: &str, ok: i64) -> Result<()> {
    let now = now_ms() as i64;
    db.execute(
        "INSERT INTO grants(target,verb,granted_ms,expires_ms,source,ok_count) VALUES(?1,?2,?3,?4,?5,?6)
         ON CONFLICT(target,verb) DO UPDATE SET granted_ms=excluded.granted_ms,
           expires_ms=excluded.expires_ms, source=excluded.source",
        params![target, verb, now, now + GRANT_TTL_MS, source, ok],
    )
    .map_err(|_| "GRANT_WRITE")?;
    Ok(())
}

/// Decide whether (target, verb) may run now.
///
/// - an unexpired grant (owner or auto) allows the action;
/// - a pair with >= AUTO_GRANT_AFTER verified successes is auto-granted;
/// - otherwise an explicit owner grant (`explicit == true`) creates a grant.
///
/// Returns the grant source: "grant" | "auto-grant" | "owner-grant".
pub(crate) fn authorize(target: &str, verb: &str, explicit: bool) -> Result<String> {
    let db = conn()?;
    let now = now_ms() as i64;
    match grant_row(&db, target, verb) {
        Some((expires, _ok, _src, _)) if expires > now => Ok("grant".into()),
        Some((_, ok, _, _)) if ok >= AUTO_GRANT_AFTER => {
            write_grant(&db, target, verb, "auto", ok)?;
            Ok("auto-grant".into())
        }
        Some((_, ok, _, _)) if explicit => {
            write_grant(&db, target, verb, "owner", ok)?;
            Ok("owner-grant".into())
        }
        None if explicit => {
            write_grant(&db, target, verb, "owner", 0)?;
            Ok("owner-grant".into())
        }
        _ => Err("GRANT_REQUIRED".into()),
    }
}

/// Count one verified success for (target, verb).
pub(crate) fn record_success(target: &str, verb: &str) {
    if let Ok(db) = conn() {
        let _ = db.execute(
            "UPDATE grants SET ok_count = ok_count + 1 WHERE target=?1 AND verb=?2",
            params![target, verb],
        );
    }
}

pub(crate) fn grant_info(target: &str, verb: &str) -> Value {
    let Ok(db) = conn() else {
        return json!({"granted": false, "ok_count": 0});
    };
    let now = now_ms() as i64;
    match grant_row(&db, target, verb) {
        Some((expires, ok, src, _)) => json!({
            "granted": expires > now, "expires_ms": expires, "ok_count": ok,
            "source": src, "auto_grant_after": AUTO_GRANT_AFTER
        }),
        None => json!({"granted": false, "ok_count": 0, "auto_grant_after": AUTO_GRANT_AFTER}),
    }
}

/// `simbion.graph` control surface.
pub(crate) fn query(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("summary") {
        "nodes" => Ok(json!({
            "nodes": nodes(a["kind"].as_str(), a["limit"].as_u64().unwrap_or(50) as usize)
        })),
        "find" => {
            let target = a["target"].as_str().ok_or("TARGET_REQUIRED")?;
            if let Some(node) = find(target) {
                return Ok(node);
            }
            // Label search (e.g. "Paint" -> window / app nodes), exact id wins.
            let db = conn()?;
            let like = format!(
                "%{}%",
                target
                    .to_ascii_lowercase()
                    .replace('%', "")
                    .replace('_', "")
            );
            let mut matches = Vec::new();
            if let Ok(mut stmt) = db.prepare(
                "SELECT id,kind,label FROM nodes WHERE lower(label) LIKE ?1 ORDER BY seen_ms DESC LIMIT 8",
            ) {
                if let Ok(rows) = stmt.query_map(params![like], |r| {
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "kind": r.get::<_, String>(1)?,
                        "label": r.get::<_, Option<String>>(2)?,
                    }))
                }) {
                    matches = rows.flatten().collect();
                }
            }
            Ok(json!({"found": false, "target": target, "matches": matches}))
        }
        "grant" => {
            let target = a["target"].as_str().ok_or("TARGET_REQUIRED")?;
            let verb = a["verb"].as_str().ok_or("VERB_REQUIRED")?;
            Ok(grant_info(target, verb))
        }
        "sql" => {
            let raw = a["query"].as_str().ok_or("QUERY_REQUIRED")?;
            let q = raw.trim().trim_end_matches(';').trim();
            if q.is_empty() || q.len() > 4000 {
                return Err("SQL_BOUNDS".into());
            }
            if q.contains(';') {
                return Err("SQL_SINGLE_STATEMENT_ONLY".into());
            }
            let lower = q.to_ascii_lowercase();
            if !(lower.starts_with("select") || lower.starts_with("with")) {
                return Err("SQL_READ_ONLY_ONLY".into());
            }
            for bad in [
                "insert", "update", "delete", "drop", "alter", "create", "replace", "attach",
                "detach", "pragma", "vacuum", "reindex", "savepoint", "load_extension", "begin",
            ] {
                if lower
                    .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .any(|t| t == bad)
                {
                    return Err("SQL_READ_ONLY_ONLY".into());
                }
            }
            let db = conn()?;
            let limit = a["limit"].as_u64().unwrap_or(50).min(200) as usize;
            let mut stmt = db.prepare(q).map_err(|_| "SQL_PREPARE")?;
            let cols: Vec<String> = stmt
                .column_names()
                .iter()
                .map(|s| s.to_string())
                .collect();
            if cols.is_empty() || cols.len() > 40 {
                return Err("SQL_COLUMNS".into());
            }
            let mut rows_out = Vec::new();
            let mut rows = stmt.query([]).map_err(|_| "SQL_QUERY")?;
            while let Some(row) = rows.next().map_err(|_| "SQL_ROW")? {
                let mut obj = serde_json::Map::new();
                for (i, c) in cols.iter().enumerate() {
                    let v: rusqlite::types::Value =
                        row.get(i).unwrap_or(rusqlite::types::Value::Null);
                    let j = match v {
                        rusqlite::types::Value::Null => Value::Null,
                        rusqlite::types::Value::Integer(n) => json!(n),
                        rusqlite::types::Value::Real(f) => json!(f),
                        rusqlite::types::Value::Text(s) => {
                            json!(s.chars().take(400).collect::<String>())
                        }
                        rusqlite::types::Value::Blob(_) => json!("<blob>"),
                    };
                    obj.insert(c.clone(), j);
                }
                rows_out.push(Value::Object(obj));
                if rows_out.len() >= limit {
                    break;
                }
            }
            Ok(json!({
                "columns": cols, "rows": rows_out, "count": rows_out.len(),
                "limited": rows_out.len() >= limit, "verified": true
            }))
        }
        _ => Ok(summary()),
    }
}

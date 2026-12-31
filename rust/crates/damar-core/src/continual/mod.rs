//! V8.1. A disposable projection of Simbion evidence, never a dispatch queue.
use super::*;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
pub(crate) mod autonomy;
#[cfg(test)]
mod autonomy_tests;
pub(crate) mod body;
pub(crate) mod cognition;
pub(crate) mod continuity;
mod perspective;
mod discovery;
pub(crate) mod grid_memory;
mod guard;
pub(crate) mod induction;
mod ledger;
pub(crate) mod mind;
mod panel;
mod practice;
mod release;
pub(crate) mod research;
mod skills;
#[cfg(test)]
pub(super) mod tests;
mod twin;
pub(crate) mod werkudara;
mod witness;
pub(crate) mod world;
pub(crate) mod visual_probe;
type Fallible<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const MAX_AGE: u64 = 30 * 86400000;
fn path() -> PathBuf {
    data_dir()
        .join("continual-v1")
        .join(format!("{}.sqlite", identity()))
}
fn open(create: bool) -> Fallible<Connection> {
    let file = path();
    if create {
        fs::create_dir_all(file.parent().unwrap())?;
    }
    let mut flags =
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NOFOLLOW;
    if create {
        flags |= rusqlite::OpenFlags::SQLITE_OPEN_CREATE;
    }
    let mut db = Connection::open_with_flags(file, flags)?;
    db.busy_timeout(Duration::from_millis(40))?;
    db.execute_batch("PRAGMA foreign_keys=ON;PRAGMA secure_delete=ON;")?;
    let version =
        |db: &Connection| db.query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0));
    if version(&db)? != 4 {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let v = version(&tx)?;
        if v > 4 || (v == 0 && !create) {
            return Err("UNSUPPORTED_SCHEMA".into());
        }
        if v == 0 {
            tx.execute_batch(include_str!("schema.sql"))?;
            tx.execute(
                "INSERT INTO policy(workspace,generation) VALUES(?,?)",
                [identity(), hex_bytes(&random_bytes(16))],
            )?;
        }
        if tx.query_row("SELECT workspace FROM policy", [], |r| {
            r.get::<_, String>(0)
        })? != identity()
        {
            return Err("WORKSPACE_MISMATCH".into());
        }
        if v < 2 {
            tx.execute_batch(include_str!("forecast.sql"))?;
        }
        if v < 3 {
            tx.execute_batch(include_str!("autonomy.sql"))?;
            tx.execute_batch(
                "INSERT INTO reflections SELECT id,app,opened_utc,
                CASE status WHEN 'confirmed' THEN 'pass' WHEN 'failed' THEN 'fail' ELSE status END,
                'historical_readback',id FROM episodes JOIN receipts ON id=action_id;",
            )?;
        }
        if v < 4 {
            tx.execute_batch(include_str!("release.sql"))?;
            ledger::append(&tx, "migration", &json!({"previous":v,"schema":4}))?;
        }
        tx.commit()?;
    }
    let w: String = db.query_row("SELECT workspace FROM policy", [], |r| r.get(0))?;
    if w != identity() {
        return Err("WORKSPACE_MISMATCH".into());
    }
    Ok(db)
}
fn generation(db: &Connection) -> Fallible<String> {
    Ok(db.query_row("SELECT generation FROM policy", [], |r| r.get(0))?)
}
pub(super) fn tag(intent: &mut Value) {
    let Ok(db) = open(true) else { return };
    let Ok(token) = generation(&db) else { return };
    let Some(app) = intent["target"]["app"].as_str() else {
        return;
    };
    // Pre-dispatch advisory estimate, never input to Authority. Unknown and cancelled
    // attempts have no outcome label and cannot train this estimate.
    let mut estimate=db.query_row(
        "SELECT count(*),count(*) FILTER(WHERE f.outcome=1) FROM forecasts f
         JOIN episodes e ON f.action_id=e.id WHERE e.app=? AND e.opened_utc>=?
         AND f.outcome IS NOT NULL AND f.predictor='readback-beta-1'",
         params![app,now_ms().saturating_sub(MAX_AGE)],|r|Ok((r.get::<_,u64>(0)?,r.get::<_,u64>(1)?))
    ).ok().map(|(n,ok)|json!({"predictor_version":"readback-beta-1","samples":n,
        "expected_fields":{"verified":true},"deadline_ms":120000,"p_success":(ok+1) as f64/(n+2) as f64}));
    if let Some(prediction) = estimate.as_mut() {
        if let Ok(Some(peer)) = autonomy::peer(&db, app, prediction) {
            prediction["peer"] = peer;
        }
    }
    intent["continual"] = json!({"generation":token,"perspective":mind::current(),"monotonic_ms":life().1.elapsed().as_millis(),"prediction":estimate});
}
pub(super) fn pending(intent: &Value) {
    if intent.get("continual").is_some() {
        let _ = project(intent, &json!({"id":intent["id"]}), false, None);
    }
}
pub(crate) fn settle_pending() -> Fallible<()> {
    if !path().is_file() {
        return Ok(());
    }
    let mut db = open(false)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    prune(&tx)?;
    let ids = tx
        .prepare(
            "SELECT action_id FROM receipts JOIN episodes ON episodes.id=receipts.action_id
        WHERE status='unknown' AND cursor<3 ORDER BY opened_utc DESC",
        )?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    tx.commit()?;
    // Only read completed slots, and never retry an effect.
    for id in ids
        .into_iter()
        .filter(|id| valid_id(id) && store().join(id).join("result.json").is_file())
        .take(8)
    {
        recover(&id);
    }
    Ok(())
}
pub(crate) fn summary(dir: &Path) -> Value {
    if dir != data_dir() {
        return Value::Null;
    }
    if !path().exists() {
        return json!({"always_on":true,"episodes":0,"unknown":0});
    }
    run(&json!({"op":"status"}))
        .unwrap_or_else(|_| json!({"always_on":true,"error":"LEARNING_STORE_UNAVAILABLE"}))
}
pub(super) fn observe(intent: &Value, result: &Value, belief: &Value) {
    if intent.get("continual").is_some() {
        // Best effort only. Owner can reconcile from the authoritative journal after a crash.
        let _ = project(intent, result, true, belief["persisted"].as_bool());
    }
}
fn field<'a>(v: &'a Value, k: &str) -> Fallible<&'a str> {
    v[k].as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "INVALID_JOURNAL".into())
}
fn append(
    db: &Connection,
    id: &str,
    seq: u32,
    boot: &str,
    ms: Option<u64>,
    kind: &str,
    payload: &str,
) -> Fallible<()> {
    let key = format!("{id}:{seq}");
    let n = db.execute(
        "INSERT INTO events VALUES(?,?,?,?,?,?,?,1) ON CONFLICT(event_id) DO NOTHING",
        params![key, id, seq, boot, ms, kind, payload],
    )?;
    if n == 0 {
        db.query_row("SELECT 1 FROM events WHERE event_id=? AND boot_id=? AND monotonic_ms IS ? AND kind=? AND payload_ref=?",params![key,boot,ms,kind,payload],|_|Ok(()))?;
    }
    Ok(())
}
fn cursor(db: &Connection, id: &str) -> Fallible<u32> {
    let mut last: u32 =
        db.query_row("SELECT cursor FROM episodes WHERE id=?", [id], |r| r.get(0))?;
    while db
        .query_row(
            "SELECT 1 FROM events WHERE episode_id=? AND seq=?",
            params![id, last + 1],
            |_| Ok(()),
        )
        .optional()?
        .is_some()
    {
        last += 1;
    }
    db.execute("UPDATE episodes SET cursor=? WHERE id=?", params![last, id])?;
    Ok(last)
}
fn prune(tx: &Connection) -> Fallible<()> {
    tx.execute(
        "DELETE FROM reflections WHERE observed<?",
        [now_ms().saturating_sub(MAX_AGE)],
    )?;
    tx.execute(
        "DELETE FROM retention WHERE started<?",
        [now_ms().saturating_sub(90 * 86400000)],
    )?;
    tx.execute(
        "DELETE FROM episodes WHERE opened_utc<?",
        [now_ms().saturating_sub(MAX_AGE)],
    )?;
    tx.execute(
        "DELETE FROM skills WHERE json_extract(body,'$.expires_at')<=?",
        [now_ms()],
    )?;
    release::invalidate(tx)?;
    Ok(())
}
fn project(p: &Value, r: &Value, sent: bool, dnoi: Option<bool>) -> Fallible<Value> {
    let id = field(p, "id")?;
    let t = &p["target"];
    let app = field(t, "app")?;
    let revision = field(t, "revision")?;
    let token = field(&p["continual"], "generation")?;
    let boot = field(p, "session")?;
    let attempt = field(p, "attempt")?;
    let time = p["at_ms"].as_u64().ok_or("INVALID_TIME")?;
    if !valid_id(id)
        || p["schema"] != 1
        || t["workspace"] != identity()
        || !APPS.contains(&app)
        || r["id"] != id
        || time > now_ms()
        || now_ms().saturating_sub(time) > MAX_AGE
    {
        return Err("INVALID_SCOPE".into());
    }
    let complete = r["schema"] == 1
        && r["attempt"] == attempt
        && r["session"] == boot
        && r["revision"] == revision
        && r["target"] == app;
    let status = match (
        sent && complete,
        r["status"].as_str(),
        r["verified"].as_bool(),
    ) {
        (true, Some("VERIFIED"), Some(true)) => "confirmed",
        (true, Some("MISMATCH"), Some(false)) => "failed",
        (true, Some("CANCELLED"), None) => "cancelled",
        _ => "unknown",
    };
    let mut db = open(false)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    prune(&tx)?;
    if generation(&tx)? != token {
        return Err("STALE_GENERATION".into());
    }
    tx.execute("INSERT OR IGNORE INTO episodes(id,app,revision,generation,opened_utc,build) VALUES(?,?,?,?,?,?)",params![id,app,revision,token,time,env!("CARGO_PKG_VERSION")])?;
    tx.query_row(
        "SELECT 1 FROM episodes WHERE id=? AND revision=? AND generation=? AND app=? AND opened_utc=?",
        params![id, revision, token, app, time],
        |_| Ok(()),
    )?;
    append(
        &tx,
        id,
        1,
        boot,
        p["continual"]["monotonic_ms"].as_u64(),
        "intent",
        attempt,
    )?;
    if sent {
        append(&tx, id, 2, boot, None, "dispatch_marker", attempt)?;
    }
    if complete {
        append(
            &tx,
            id,
            3,
            boot,
            r["monotonic_ms"].as_u64(),
            "result",
            attempt,
        )?;
    }
    body::register(&tx, id, p)?;
    let last = cursor(&tx, id)?;
    let artifact = (status == "confirmed").then(|| hash(r["artifacts"].to_string().as_bytes()));
    let prior: Option<(String, Option<String>)> = tx
        .query_row(
            "SELECT status,artifact_ref FROM receipts WHERE action_id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let mismatch = prior
        .as_ref()
        .and_then(|p| p.1.as_ref())
        .zip(artifact.as_ref())
        .is_some_and(|(a, b)| a != b);
    let status = if mismatch { "unknown" } else { status };
    if prior.as_ref().map(|p| p.0.as_str()) != Some(status) {
        tx.execute("DELETE FROM checks WHERE action_id=?", [id])?;
        tx.execute(
            "DELETE FROM verdicts WHERE receipt_ref=? AND verdict_id<>?",
            params![id, id],
        )?;
        ledger::append(&tx, "receipt", &json!([id, status, last, artifact]))?;
    }
    tx.execute("INSERT INTO receipts VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(action_id) DO UPDATE SET status=excluded.status,after_ref=excluded.after_ref,artifact_ref=coalesce(receipts.artifact_ref,excluded.artifact_ref)",params![id,id,attempt,id,status,revision,complete.then_some("result.json"),artifact])?;
    let verified = match status {
        "confirmed" => Some(true),
        "failed" => Some(false),
        _ => None,
    };
    tx.execute("INSERT INTO observations VALUES(?,'artifact_readback',?,?,?) ON CONFLICT(action_id) DO UPDATE SET observed_utc=excluded.observed_utc,verified=excluded.verified,dnoi_persisted=coalesce(excluded.dnoi_persisted,dnoi_persisted)",params![id,now_ms(),verified,dnoi])?;
    cognition::score(&tx, id, &p["continual"]["prediction"], verified)?;
    autonomy::reflect_effect(&tx, id, app, time, status, &p["continual"]["prediction"])?;
    // DNOI records Simbion's readback. It is not a second, independent witness.
    tx.execute("INSERT OR IGNORE INTO verdicts VALUES(?,?,?,NULL,NULL,'insufficient','no independent witness','none')",params![id,id,id])?;
    let audit: Option<String> = tx
        .query_row("SELECT report FROM checks WHERE action_id=?", [id], |r| {
            r.get(0)
        })
        .optional()?;
    let review: Value = audit
        .map(|s| serde_json::from_str(&s))
        .transpose()?
        .unwrap_or(Value::Null);
    let conflict = mismatch || werkudara::disputed(&review);
    if conflict {
        tx.execute(
            "UPDATE reflections SET verdict='fail',reason='conflicting_check' WHERE episode=?",
            [id],
        )?;
    }
    tx.commit()?;
    Ok(
        json!({"action_id":id,"cursor":last,"gap":complete&&!sent,"status":status,"verdict":"insufficient","retry":false,"artifact_review":review,"review_required":conflict||status=="unknown","promotion":false}),
    )
}
pub(super) fn recover(id: &str) {
    if path().is_file() {
        let _ = reconcile(id);
    }
}
fn reconcile(id: &str) -> Fallible<Value> {
    if !valid_id(id) {
        return Err("INVALID_ID".into());
    }
    let dir = scoped(&store(), id)?;
    let p: Value = serde_json::from_slice(&read(&dir.join("intent.json"), 65536)?)?;
    if p["id"] != id
        || p["target"]["workspace"] != identity()
        || field(&p["continual"], "generation")? != generation(&open(false)?)?
    {
        return Err("STALE_GENERATION".into());
    }
    let sent = read(&dir.join("dispatched"), 0).is_ok();
    let r = receipt(id).unwrap_or_else(|_| json!({"id":id}));
    project(&p, &r, sent, None)
}
fn purge(db: &Connection) -> Fallible<()> {
    mind::clear(db)?;
    discovery::clear(db)?;
    world::clear(db)?;
    db.execute_batch("DROP TABLE IF EXISTS cognitive_events;DROP TABLE IF EXISTS grid_votes;DROP TABLE IF EXISTS grid_attempts;DROP TABLE IF EXISTS grid_memories;DROP TABLE IF EXISTS research_outcomes")?;
    db.execute_batch(
        "DELETE FROM heads;DELETE FROM certificates;DELETE FROM quarantine;DELETE FROM reflections;DELETE FROM retention;DELETE FROM episodes;DELETE FROM skills;DELETE FROM trials;DELETE FROM releases;",
    )?;
    Ok(())
}
pub(super) fn control(a: &Value) -> Result<Value> {
    run(a).map_err(|e| {
        if e.downcast_ref::<rusqlite::Error>().is_some() {
            "LEARNING_STORE_UNAVAILABLE".into()
        } else {
            e.to_string()
        }
    })
}
fn run(a: &Value) -> Fallible<Value> {
    let op = field(a, "op")?;
    if op == "panel.check" || op == "subtitle.check" {
        return witness::check(op, a);
    }
    if op == "werkudara.audit" {
        return werkudara::audit(field(a, "id")?);
    }
    if op == "audit.verify" || op.starts_with("release.") {
        let mut db = open(true)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        prune(&tx)?;
        let out = release::run(&tx, a)?;
        tx.commit()?;
        return Ok(out);
    }
    if op == "reconcile" {
        return reconcile(field(a, "id")?);
    }
    if !matches!(
        op,
        "status"
            | "forget"
            | "panel.train"
            | "panel.shadow"
            | "panel.revoke"
            | "source.revoke"
            | "subtitle.train"
            | "twin.import"
            | "twin.replay"
            | "subtitle.shadow"
    ) {
        return Err("UNKNOWN_OPERATION".into());
    }
    let mut db = open(true)?;
    let tx = db.transaction_with_behavior(if op == "status" {
        TransactionBehavior::Deferred
    } else {
        TransactionBehavior::Immediate
    })?;
    if op != "status" {
        prune(&tx)?;
    }
    match op {
        "forget" => {
            purge(&tx)?;
            ledger::append(&tx, "forget", &json!(now_ms()))?;
            tx.execute(
                "UPDATE policy SET generation=?",
                [hex_bytes(&random_bytes(16))],
            )?;
        }
        "status" => {}
        "panel.train" | "panel.shadow" | "panel.revoke" | "source.revoke" | "subtitle.train"
        | "twin.import" | "twin.replay" | "subtitle.shadow" => {
            let token = generation(&tx)?;
            if let Some(version) = a["version"].as_u64() {
                if tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM quarantine WHERE version=?)",
                    [version],
                    |r| r.get::<_, bool>(0),
                )? {
                    return Err("QUARANTINED".into());
                }
            }
            let out = if op.starts_with("twin.") {
                twin::run(&tx, a, &token)?
            } else if op.starts_with("subtitle.") {
                witness::recipe(&tx, op, a, &token)?
            } else {
                panel::run(&tx, op, a, &token)?
            };
            if op.ends_with(".train") || op == "twin.import" || op.ends_with(".revoke") {
                ledger::append(&tx, op, &out)?;
                release::invalidate(&tx)?;
            }
            tx.commit()?;
            return Ok(out);
        }
        _ => return Err("UNKNOWN_OPERATION".into()),
    }

    let (count, unknown): (u64, u64) = tx.query_row(
        "SELECT count(*),count(*) FILTER(WHERE status='unknown') FROM receipts JOIN episodes ON id=action_id WHERE opened_utc>=?",
        [now_ms().saturating_sub(MAX_AGE)],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let world_status = world::summary(&tx)?;
    let mind = mind::summary(&tx)?;
    let releases = release::status(&tx)?;
    let conflicts:u64=tx.query_row("SELECT count(*) FROM checks WHERE EXISTS (SELECT 1 FROM json_each(report,'$.claims') WHERE value IN ('conflict','contradicted'))",[],|r|r.get(0))?;
    let checks: u64 = tx.query_row("SELECT count(*) FROM checks", [], |r| r.get(0))?;
    let autonomy = autonomy::summary(&tx)?;
    let calibration = cognition::metrics(&tx)?;
    tx.commit()?;
    Ok(
        json!({"world":world_status,"mind":mind,"releases":releases,"artifact_conflicts":conflicts,"artifact_reviews":checks,"autonomy":autonomy,"calibration":calibration,"enabled":true,"always_on":true,"mode":"shadow","episodes":count,"unknown":unknown,"promotion":false}),
    )
}

//! Separate process reader. Its coverage is file readability and equality to
//! the original journal digest, plus the fixed document /take contract.
use super::*;

fn combine(known: Option<bool>, same_revision: bool) -> &'static str {
    match (known, same_revision) {
        (_, false) => "conflict",
        (Some(true), true) => "supported",
        (Some(false), true) => "contradicted",
        _ => "insufficient",
    }
}
fn check(id: &str) -> Fallible<Value> {
    if !valid_id(id) {
        return Err("EFFECT_ID".into());
    }
    let slot = scoped(&store(), id)?;
    let intent = read(&slot.join("intent.json"), 65536)?;
    let p: Value = serde_json::from_slice(&intent)?;
    if p["id"] != id || p["target"]["workspace"] != identity() || p["schema"] != 1 {
        return Err("SCOPE".into());
    }
    let result = read(&slot.join("result.json"), 65536)?;
    let r: Value = serde_json::from_slice(&result)?;
    let mut stable = r["id"] == id
        && r["revision"] == p["target"]["revision"]
        && r["attempt"] == p["attempt"]
        && r["session"] == p["session"]
        && r["target"] == p["target"]["app"];
    let mut readable = None;
    let mut same = None;
    let mut numeric = None;
    let mut n = 0;
    if let Some(map) = r["artifacts"]
        .as_object()
        .filter(|v| !v.is_empty() && v.len() <= 16)
    {
        let dir = scoped(&workspace_root(), id)?;
        let mut budget = LIMIT * 2;
        let mut matches = true;
        let mut complete = true;
        for (name, digest) in map {
            if name.is_empty()
                || name == "."
                || name == ".."
                || name.contains(['/', ':', '\\'])
                || !digest
                    .as_str()
                    .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
            {
                return Err("INVALID_ARTIFACT".into());
            }
            let file = dir.join(name);
            let Ok(bytes) = read(&file, LIMIT.min(budget)) else {
                complete = false;
                continue;
            };
            budget -= bytes.len() as u64;
            let observed = hash(&bytes);
            if p["target"]["app"] == "document" && name == "edited.json" && bytes.len() <= 65536 {
                numeric = serde_json::from_slice::<Value>(&bytes)
                    .ok()
                    .and_then(|v| v["take"].as_i64())
                    .map(|take| take == 2);
            }
            matches &= digest == &observed;
            stable &= read(&file, LIMIT).is_ok_and(|second| hash(&second) == observed);
            n += 1;
        }
        if complete {
            readable = Some(true);
            same = Some(matches);
        }
    }
    stable &= read(&slot.join("intent.json"), 65536)? == intent
        && read(&slot.join("result.json"), 65536)? == result;
    Ok(
        json!({"id":id,"target":p["target"]["app"],"revision":p["target"]["revision"],"manifest_digest":hash(r["artifacts"].to_string().as_bytes()),"receipt_digest":hash(&result),
 "checker":"werkudara.file.v1","at":now_ms(),"count":n,"claims":{
 "files_readable":combine(readable,stable),"journal_digest":combine(same,stable),
 "numeric_accuracy":combine(numeric,stable || numeric.is_none()),"ui_method":"insufficient","export_authorized":"insufficient"},
 "numeric_contract":numeric.map(|_|"document.edited.json:/take=2"),"coverage":"local_files_only","promotion":false}),
    )
}
pub(super) fn disputed(report: &Value) -> bool {
    ["journal_digest", "numeric_accuracy", "files_readable"]
        .iter()
        .any(|key| {
            matches!(
                report["claims"][*key].as_str(),
                Some("contradicted" | "conflict")
            )
        })
}
fn unavailable() -> Value {
    json!({"checker":"unavailable","at":now_ms(),"coverage":"none","claims":{"files_readable":"insufficient",
 "journal_digest":"insufficient","numeric_accuracy":"insufficient","ui_method":"insufficient","export_authorized":"insufficient"},"promotion":false})
}
pub(crate) fn child(id: &str) -> Value {
    check(id).unwrap_or_else(|_| unavailable())
}
fn invoke(id: &str) -> Fallible<Value> {
    let mut command = crate::cmd_new(std::env::current_exe()?);
    command
        .arg("--werkudara-readback")
        .arg(id)
        .env_clear()
        .env("DAMAR_WORKSPACE", workspace_root())
        .env("DAMAR_RUST_DATA_DIR", data_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for var in ["SYSTEMROOT", "WINDIR", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(var) {
            command.env(var, value);
        }
    }
    let mut child = command.spawn()?;
    let start = Instant::now();
    while child.try_wait()?.is_none() {
        if start.elapsed() > Duration::from_secs(8) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("WITNESS_TIMEOUT".into());
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let out = child.wait_with_output()?;
    if !out.status.success() || out.stdout.len() > 4096 {
        return Err("UNAVAILABLE".into());
    }
    Ok(serde_json::from_slice(&out.stdout)?)
}
pub(super) fn audit(id: &str) -> Fallible<Value> {
    if !valid_id(id) {
        return Err("ID".into());
    }
    let binding = |db: &Connection| -> Fallible<(String, String, String, Option<String>, String)> {
        Ok(db.query_row("SELECT e.revision,e.generation,r.status,r.artifact_ref,e.app FROM episodes e JOIN receipts r ON r.action_id=e.id WHERE e.id=? AND e.opened_utc>=?",params![id,now_ms().saturating_sub(MAX_AGE)],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?)))?)
    };
    let mut db = open(false)?;
    let previous = binding(&db)?;
    let mut report = invoke(id).unwrap_or_else(|_| unavailable());
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if binding(&tx)? != previous {
        return Err("STALE_AUDIT".into());
    }
    if report["id"] != id
        || report["revision"] != previous.0
        || report["target"] != previous.4
        || report["checker"] != "werkudara.file.v1"
    {
        report = unavailable();
    } else {
        let current = scoped(&store(), id)
            .and_then(|d| read(&d.join("result.json"), 65536))
            .map(|b| hash(&b));
        if previous.3.is_some() && previous.3.as_deref() != report["manifest_digest"].as_str() {
            report["claims"]["journal_digest"] = json!("conflict");
        } else if previous.3.is_none() && report["claims"]["journal_digest"] == "supported" {
            report["claims"]["journal_digest"] = json!("insufficient");
        }
        if current.ok().as_deref() != report["receipt_digest"].as_str() {
            report["claims"]["journal_digest"] = json!("conflict");
            report["claims"]["files_readable"] = json!("conflict");
        }
    }
    if report["claims"]["numeric_accuracy"] != "insufficient"
        && report["claims"]["journal_digest"] != "supported"
    {
        report["claims"]["numeric_accuracy"] = json!("conflict");
    }
    let stamp = now_ms();
    tx.execute(
        "INSERT OR REPLACE INTO checks VALUES(?,?,?,?)",
        params![id, stamp, previous.0, report.to_string()],
    )?;
    for (claim, label) in report["claims"].as_object().ok_or("INVALID_REPORT")? {
        let why = match label.as_str() {
            Some("supported") => "independent artifact read",
            Some("conflict") => "revision changed",
            Some("contradicted") => "artifact mismatch",
            _ => "outside coverage or missing proof",
        };
        tx.execute(
            "INSERT OR REPLACE INTO verdicts VALUES(?,?,?,?,?,?,?,?)",
            params![
                format!("{id}:{claim}"),
                claim,
                id,
                "local_reader",
                field(&report, "checker")?,
                field(&report["claims"], claim)?,
                why,
                field(&report, "coverage")?
            ],
        )?;
    }
    if disputed(&report) {
        tx.execute(
            "UPDATE reflections SET verdict='fail',reason='conflicting_check' WHERE episode=?",
            [id],
        )?;
    }
    ledger::append(&tx, "werkudara", &report)?;
    tx.commit()?;
    Ok(report)
}
pub(crate) fn idle(epoch: u64) -> Fallible<()> {
    if cfg!(test) || !path().is_file() {
        return Ok(());
    }
    let id: Option<String> = open(false)?
        .query_row(
            "SELECT r.action_id FROM receipts r LEFT JOIN checks c USING(action_id)
 WHERE r.status IN ('confirmed','failed') AND (c.checked IS NULL OR c.checked<?)
 ORDER BY c.checked ASC LIMIT 1",
            [now_ms().saturating_sub(autonomy::DAY)],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = id {
        cognition_v5::guard(&data_dir(), Some(epoch))?;
        audit(&id)?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn balanced_claims() {
        let mut matrix = [[0; 4]; 4];
        let labels = ["supported", "contradicted", "insufficient", "conflict"];
        for _ in 0..25 {
            for (i, (known, rev)) in [
                (Some(true), true),
                (Some(false), true),
                (None, true),
                (Some(true), false),
            ]
            .into_iter()
            .enumerate()
            {
                let j = labels
                    .iter()
                    .position(|v| *v == combine(known, rev))
                    .unwrap();
                matrix[i][j] += 1;
            }
        }
        for i in 0..4 {
            assert_eq!(matrix[i][i], 25);
        }
    }
}

//! Hash-chain of metadata digests. A separately saved checkpoint is needed to
//! detect a complete replacement or truncation by an administrator.
use super::*;
fn link(seq: u64, time: u64, kind: &str, payload: &str, prev: &str) -> String {
    hash(
        json!(["damar.v8.1", identity(), seq, time, kind, payload, prev])
            .to_string()
            .as_bytes(),
    )
}
pub(super) fn append(tx: &Connection, kind: &str, payload: &Value) -> Fallible<()> {
    let (last, prev): (u64, String) = tx
        .query_row(
            "SELECT seq,digest FROM audit_chain ORDER BY seq DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .unwrap_or_default();
    let seq = last.checked_add(1).ok_or("LEDGER_FULL")?;
    let time = now_ms();
    let data = hash(payload.to_string().as_bytes());
    let digest = link(seq, time, kind, &data, &prev);
    tx.execute(
        "INSERT INTO audit_chain VALUES(?,?,?,?,?,?)",
        params![seq, time, kind, data, prev, digest],
    )?;
    Ok(())
}
pub(super) fn verify(db: &Connection, anchor: Option<&Value>) -> Fallible<Value> {
    let mut stmt = db.prepare(
        "SELECT seq,at_ms,kind,payload_digest,previous,digest FROM audit_chain ORDER BY seq",
    )?;
    let mut rows = stmt.query([])?;
    let mut n = 0u64;
    let mut prev = String::new();
    let mut seen = anchor.is_none();
    while let Some(r) = rows.next()? {
        n += 1;
        let digest: String = r.get(5)?;
        if r.get::<_, u64>(0)? != n
            || r.get::<_, String>(4)? != prev
            || digest
                != link(
                    n,
                    r.get(1)?,
                    &r.get::<_, String>(2)?,
                    &r.get::<_, String>(3)?,
                    &prev,
                )
        {
            return Err("LEDGER_MISMATCH".into());
        }
        if let Some(a) = anchor {
            if a["seq"] == n && a["digest"] == digest {
                seen = true;
            }
        }
        prev = digest;
    }
    if !seen || n == 0 {
        return Err("LEDGER_ANCHOR_MISSING".into());
    }
    Ok(json!({"seq":n,"digest":prev,"valid":true,"external_anchor":anchor.is_some()}))
}

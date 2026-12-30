//! Immutable, workspace-scoped recipes. Only typed Rust adapters can propose changes.
use super::*;
use std::collections::BTreeSet;

pub(super) fn source(s: &str) -> Fallible<String> {
    if s.trim().is_empty() || s.len() > 128 {
        return Err("SOURCE_ID".into());
    }
    Ok(hash(format!("{}:{s}", identity()).as_bytes()))
}

pub(super) fn register(
    tx: &Connection,
    skill: &str,
    token: &str,
    ids: BTreeSet<String>,
    mut body: Value,
) -> Fallible<Value> {
    if ids.is_empty() {
        return Err("NO_SOURCE".into());
    }
    let version: u64 = tx.query_row(
        "UPDATE policy SET next_version=next_version+1 RETURNING next_version-1",
        [],
        |r| r.get(0),
    )?;
    body["scope"]["workspace"] = json!(identity());
    body["version"] = json!(version);
    body["skill_id"] = json!(skill);
    body["state"] = json!("shadow");
    body["rollback_to"] = json!("baseline");
    body["source_ids"] = json!(ids);
    let limit = now_ms() + MAX_AGE;
    body["expires_at"] = json!(body["expires_at"].as_u64().unwrap_or(limit).min(limit));
    tx.execute(
        "INSERT INTO skills VALUES(?,?,?,?)",
        params![skill, version, token, body.to_string()],
    )?;
    for key in ids {
        if tx.execute("INSERT INTO dependencies SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM revocations WHERE source_id=?)",params![skill,version,key,key])?!=1{
            return Err("SOURCE_REVOKED".into());
        }
    }
    Ok(body)
}
pub(super) fn lookup(
    tx: &Connection,
    skill: &str,
    version: u64,
    token: &str,
) -> Fallible<Option<Value>> {
    let body: Option<String> = tx
        .query_row(
            "SELECT body FROM skills s WHERE skill_id=? AND version=? AND generation=?
        AND NOT EXISTS(SELECT 1 FROM dependencies d JOIN revocations USING(source_id)
            WHERE d.skill_id=s.skill_id AND d.version=s.version)",
            params![skill, version, token],
            |r| r.get(0),
        )
        .optional()?;
    let Some(body) = body else { return Ok(None) };
    let recipe: Value = serde_json::from_str(&body)?;
    if recipe["expires_at"].as_u64().unwrap_or_default() <= now_ms()
        || recipe["scope"]["workspace"] != identity()
        || recipe["skill_id"] != skill
        || recipe["version"] != version
        || recipe["state"] != "shadow"
    {
        return Ok(None);
    }
    let keys = tx
        .prepare(
            "SELECT source_id FROM dependencies WHERE skill_id=? AND version=? ORDER BY source_id",
        )?
        .query_map(params![skill, version], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if keys.is_empty() || recipe["source_ids"] != json!(keys) {
        return Ok(None);
    }
    Ok(Some(recipe))
}

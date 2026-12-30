//! Offline demonstrations only. No UI, shell, export, or actuator capability.
use super::*;
use serde::Deserialize;
use std::collections::BTreeSet;

const SKILL: &str = "panel.reconcile_selection";
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    id: String,
    selected: bool,
    enabled: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    app: String,
    schema: u32,
    revision: u64,
    expected_revision: u64,
    focused: bool,
    expected: Vec<Row>,
    observed: Vec<Row>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Demo {
    source: String,
    before: Snapshot,
    after: Vec<Row>,
}
fn index(rows: &[Row]) -> Fallible<BTreeMap<&str, bool>> {
    if rows.is_empty() || rows.len() > 512 {
        return Err("INVENTORY".into());
    }
    let mut map = BTreeMap::new();
    for r in rows {
        if !r.enabled
            || r.id.is_empty()
            || r.id.len() > 96
            || map.insert(r.id.as_str(), r.selected).is_some()
        {
            return Err("AMBIGUOUS_CONTROL".into());
        }
    }
    Ok(map)
}
fn diff(s: &Snapshot) -> Fallible<Vec<String>> {
    if s.app != "panel-nusa" || s.schema != 1 || s.revision != s.expected_revision || !s.focused {
        return Err("STALE_OR_OUT_OF_SCOPE".into());
    }
    let goal = index(&s.expected)?;
    let actual = index(&s.observed)?;
    if goal.keys().ne(actual.keys()) {
        return Err("INCOMPLETE_INVENTORY".into());
    }
    let mut missing = Vec::new();
    for (id, on) in goal {
        if actual[id] && !on {
            return Err("UNEXPECTED_SELECTION".into());
        }
        if on && !actual[id] {
            missing.push(id.to_owned());
        }
    }
    Ok(missing)
}
use super::skills::source;
pub(super) fn run(tx: &Connection, op: &str, a: &Value, token: &str) -> Fallible<Value> {
    if matches!(op, "panel.revoke" | "source.revoke") {
        let key = source(field(a, "source")?)?;
        tx.execute(
            "INSERT OR IGNORE INTO revocations VALUES(?,?)",
            params![key, now_ms()],
        )?;
        return Ok(json!({"revoked":true,"fallback":"baseline"}));
    }
    if op == "panel.train" {
        if a["split"] != "development" || a["authorized"] != true {
            return Err("DEVELOPMENT_CONSENT_REQUIRED".into());
        }
        let demos = a["demos"]
            .as_array()
            .filter(|v| (7..=64).contains(&v.len()))
            .ok_or("NEED_DEMOS")?;
        let mut ids = BTreeSet::new();
        let mut good = 0;
        for v in demos {
            let d: Demo = serde_json::from_value(v.clone())?;
            let key = source(&d.source)?;
            if !ids.insert(key) {
                return Err("DUPLICATE_SOURCE".into());
            }
            if diff(&d.before)?.is_empty() {
                return Err("NO_CHANGE_DEMO".into());
            }
            let target = index(&d.before.expected)?;
            let after = index(&d.after)?;
            if target.keys().ne(after.keys()) {
                return Err("MISSING_READBACK".into());
            }
            if target == after {
                good += 1;
            }
        }
        if good < 5 || ids.len() - good < 2 {
            return Err("NEED_FIVE_SUCCESS_TWO_FAILURE".into());
        }
        let body = json!({"scope":{"app":"panel-nusa","schema":1},"steps":["observe","diff_by_id","set_if_changed","read_back"],"success":good,"counterexamples":ids.len()-good});
        return super::skills::register(tx, SKILL, token, ids, body);
    }
    let version = a["version"].as_u64().ok_or("VERSION")?;
    let Some(skill) = super::skills::lookup(tx, SKILL, version, token)? else {
        return Ok(json!({"mode":"baseline","dispatched":false}));
    };
    let s: Snapshot = serde_json::from_value(a["snapshot"].clone())?;
    let missing = diff(&s)?;
    Ok(
        json!({"mode":"shadow","skill":skill,"would_select":missing,"read_back_required":true,"export":false,"dispatched":false,"verdict":"insufficient"}),
    )
}

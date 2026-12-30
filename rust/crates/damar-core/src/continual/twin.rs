//! One constrained HT-ATT hypothesis. Replays telemetry, never emits UI input.
use super::*;
use serde::Deserialize;
use std::collections::BTreeSet;

const ID: &str = "panel.attention.after_focus";
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Package {
    schema: u32,
    source_ref: String,
    consent_ref: String,
    recipient: String,
    purpose: String,
    license: String,
    method: String,
    feature: String,
    unit: String,
    sample_size: u32,
    threshold: u32,
    expires_utc_ms: u64,
    tests: Vec<String>,
}
fn pseudonym(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn import(tx: &Connection, a: &Value, token: &str) -> Fallible<Value> {
    let p: Package =
        serde_json::from_value(a["package"].clone()).map_err(|_| "INVALID_TWIN_PACKAGE")?;
    if a["authorized"] != true
        || a["split"] != "development"
        || p.recipient != "damar"
        || p.purpose != "panel.shadow"
        || p.license != "shadow_derivatives"
        || p.expires_utc_ms <= now_ms()
        || !pseudonym(&p.consent_ref)
        || !pseudonym(&p.source_ref)
    {
        return Err("INVALID_TWIN_CONSENT".into());
    }
    if p.schema != 1
        || p.feature != "focus_switches"
        || p.threshold != 1
        || p.unit != "count"
        || p.method != "aggregate_demo"
        || p.sample_size == 0
        || p.tests != ["focus_change", "stable_focus", "shuffle"]
    {
        return Err("UNSUPPORTED_HYPOTHESIS".into());
    }
    let source = skills::source(&p.source_ref)?;
    let consent = skills::source(&p.consent_ref)?;
    let body = json!({"scope":{"app":"panel-nusa","schema":1},"origin":"HUMAN_SOURCE",
        "hypothesis":"reread_on_focus_change","steps":["observe_focus_epoch","propose_read_back"],
        "expires_at":p.expires_utc_ms,"sample_size":p.sample_size,"consent_hash":consent});
    skills::register(tx, ID, token, [source, consent].into_iter().collect(), body)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    case_id: u64,
    focus_switches: u32,
    revision_changed: bool,
    selected_before: Vec<u32>,
    selected_after: Vec<u32>,
}

fn replay(cases: &[Case], seed: u64) -> Fallible<Value> {
    if !(2..=1024).contains(&cases.len()) {
        return Err("NEED_PAIRED_CASES".into());
    }
    let mut ids = BTreeSet::new();
    let mut signals = Vec::new();
    let mut truth = Vec::new();
    for c in cases {
        if !ids.insert(c.case_id) || c.selected_before.len() > 512 || c.selected_after.len() > 512 {
            return Err("INVALID_TRIAL".into());
        }
        let before = c.selected_before.iter().collect::<BTreeSet<_>>();
        let after = c.selected_after.iter().collect::<BTreeSet<_>>();
        if before.len() != c.selected_before.len() || after.len() != c.selected_after.len() {
            return Err("DUPLICATE_ID".into());
        }
        signals.push((
            hash(format!("{seed}:{}", c.case_id).as_bytes()),
            c.focus_switches > 0,
        ));
        truth.push(before != after);
    }
    let mut shuffled = signals.clone();
    shuffled.sort_by(|x, y| x.0.cmp(&y.0));
    // Measure whether an extra inspection would cover drift, plus the probe cost.
    // These are preflight signals, never a substitute for mandatory verification.
    let mut arms = json!({});
    for name in ["baseline", "damar", "twin", "combined", "shuffled"] {
        let mut missed = 0;
        let mut probes = 0;
        for (i, c) in cases.iter().enumerate() {
            let probe = match name {
                "damar" => c.revision_changed,
                "twin" => signals[i].1,
                "combined" => c.revision_changed || signals[i].1,
                "shuffled" => c.revision_changed || shuffled[i].1,
                _ => false,
            };
            probes += usize::from(probe);
            missed += usize::from(!probe && truth[i]);
        }
        arms[name] = json!({"missed_drift":missed,"additional_reads":probes});
    }
    let misses = |arm: &str| arms[arm]["missed_drift"].as_u64().unwrap_or_default();
    let signal = misses("combined") < misses("damar") && misses("combined") < misses("shuffled");
    Ok(
        json!({"arms":arms,"cases":cases.len(),"seed":seed,"scope":"counterfactual_probe_coverage_only",
        "result":if signal{"needs_replication"}else{"inconclusive"},"promotion":false,"dispatched":false}),
    )
}
pub(super) fn run(tx: &Connection, a: &Value, token: &str) -> Fallible<Value> {
    if a["op"] == "twin.import" {
        return import(tx, a, token);
    }
    let version = a["version"].as_u64().ok_or("VERSION")?;
    let Some(skill) = skills::lookup(tx, ID, version, token)? else {
        return Ok(json!({"mode":"baseline","dispatched":false}));
    };
    let seed = a["seed"].as_u64().ok_or("NEED_SEED")?;
    let mut cases: Vec<Case> =
        serde_json::from_value(a["cases"].clone()).map_err(|_| "INVALID_CASES")?;
    cases.sort_by_key(|c| c.case_id);
    let mut result = replay(&cases, seed)?;
    if skill["expires_at"].as_u64().unwrap_or_default() <= now_ms() {
        return Err("EXPIRED".into());
    }
    result["version"] = json!(version);
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn consent_expiry_closed_schema_and_revocation() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch("INSERT INTO policy VALUES('w','g',1)")
            .unwrap();
        let tx = db.transaction().unwrap();
        let source = "a".repeat(32);
        let mut request = json!({"op":"twin.import","authorized":true,"split":"development",
         "package":{"schema":1,"source_ref":source,"consent_ref":"b".repeat(32),"purpose":"panel.shadow","recipient":"damar",
           "feature":"focus_switches","threshold":1,"unit":"count","method":"aggregate_demo","sample_size":30,
           "license":"shadow_derivatives","tests":["focus_change","stable_focus","shuffle"],"expires_utc_ms":1}});
        assert!(run(&tx, &request, "g").is_err());
        request["package"]["expires_utc_ms"] = json!(now_ms() + 60000);
        for field in ["identity", "code", "authority"] {
            let mut bad = request.clone();
            bad["package"][field] = json!("extra");
            assert!(run(&tx, &bad, "g").is_err());
        }
        let skill = run(&tx, &request, "g").unwrap();
        assert_eq!(skill["version"], 1);
        assert_eq!(skill["expires_at"], request["package"]["expires_utc_ms"]);
        assert!(!skill.to_string().contains(&source));
        let cases:Vec<_>=(0..256).map(|i|json!({"case_id":i,"focus_switches":i%2,
            "revision_changed":i%4==0,"selected_before":[1,2],"selected_after":if i%2==1{[1,3]}else{[1,2]}})).collect();
        let mut test = json!({"op":"twin.replay","seed":2712,"version":1,"cases":cases});
        let out = run(&tx, &test, "g").unwrap();
        println!("paired replay {out}");
        assert_eq!(out["arms"]["combined"]["missed_drift"], 0);
        assert_eq!(out["result"], "needs_replication");
        assert_eq!(out["promotion"], false);
        for case in test["cases"].as_array_mut().unwrap() {
            case["focus_switches"] = json!(1);
        }
        assert_eq!(run(&tx, &test, "g").unwrap()["result"], "inconclusive");
        super::super::panel::run(&tx, "source.revoke", &json!({"source":source}), "g").unwrap();
        assert_eq!(run(&tx, &test, "g").unwrap()["mode"], "baseline");
        assert!(run(&tx, &request, "g").is_err());
    }
}

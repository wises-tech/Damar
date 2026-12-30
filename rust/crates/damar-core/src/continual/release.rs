//! Owner-controlled release gates. Only read-only plans are selectable.
//! No route from this module to the Simbion actuator.
use super::*;
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::Deserialize;
use std::collections::BTreeSet;

const PANEL: &str = "panel.reconcile_selection";
const SUB: &str = "subtitle.uniform_shift";
fn scope(a: &Value) -> Fallible<&str> {
    match field(a, "skill")? {
        PANEL => Ok(PANEL),
        SUB => Ok(SUB),
        _ => Err("UNSUPPORTED_SKILL".into()),
    }
}
fn key() -> Fallible<Vec<u8>> {
    std::env::var("DAMAR_WERKUDARA_PUBLIC_KEY")
        .ok()
        .and_then(|s| crate::b64_decode(&s))
        .filter(|k| k.len() == 32)
        .ok_or_else(|| "INDEPENDENT_VERIFIER_UNAVAILABLE".into())
}
fn build() -> Fallible<String> {
    static BUILD: OnceLock<String> = OnceLock::new();
    if let Some(b) = BUILD.get() {
        return Ok(b.clone());
    }
    let digest = hash(&fs::read(std::env::current_exe()?)?);
    Ok(BUILD.get_or_init(|| digest).clone())
}

#[derive(Clone, Default, serde::Serialize)]
struct Head {
    generation: u64,
    active: Option<u64>,
    candidate: Option<u64>,
    stage: String,
    started: u64,
    manifest: Option<Value>,
}
fn head(db: &Connection, s: &str) -> Fallible<Head> {
    let mut h = db
        .query_row(
            "SELECT generation,active,candidate,stage,started,manifest FROM heads WHERE scope=?",
            [s],
            |r| {
                let raw: Option<String> = r.get(5)?;
                Ok(Head {
                    generation: r.get(0)?,
                    active: r.get(1)?,
                    candidate: r.get(2)?,
                    stage: r.get(3)?,
                    started: r.get(4)?,
                    manifest: raw.map(Value::String),
                })
            },
        )
        .optional()?
        .unwrap_or_else(|| Head {
            stage: "baseline".into(),
            ..Head::default()
        });
    if let Some(Value::String(raw)) = &h.manifest {
        h.manifest = Some(serde_json::from_str(raw)?);
    }
    Ok(h)
}
fn save(
    db: &Connection,
    s: &str,
    mut h: Head,
    reason: &str,
    trial: Option<&str>,
) -> Fallible<Value> {
    let prior = h.generation;
    h.generation = prior.checked_add(1).ok_or("GENERATION_OVERFLOW")?;
    h.started = now_ms();
    db.execute(
        "INSERT OR IGNORE INTO heads VALUES(?,0,NULL,NULL,'baseline',0,NULL)",
        [s],
    )?;
    if db.execute("UPDATE heads SET generation=?,active=?,candidate=?,stage=?,started=?,manifest=? WHERE scope=? AND generation=?",
 params![h.generation,h.active,h.candidate,h.stage,h.started,h.manifest.as_ref().map(Value::to_string),s,prior])?!=1{return Err("STALE_GENERATION".into());}
    let event = json!({"skill":s,"head":h,"reason":reason,"trial":trial,"dispatched":false});
    db.execute(
        "INSERT INTO releases VALUES(?,?,?)",
        params![s, h.generation, event.to_string()],
    )?;
    ledger::append(db, "release", &event)?;
    Ok(event)
}
pub(super) fn banned(db: &Connection, s: &str, v: u64) -> Fallible<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM quarantine WHERE skill=? AND version=?)",
        params![s, v],
        |r| r.get(0),
    )?)
}
fn usable(db: &Connection, s: &str, v: u64) -> Fallible<Option<Value>> {
    if banned(db, s, v)? {
        return Ok(None);
    }
    skills::lookup(db, s, v, &generation(db)?)
}
fn valid_recipe(db: &Connection, s: &str, v: u64) -> Fallible<Value> {
    usable(db, s, v)?.ok_or_else(|| "EXPIRED_REVOKED_OR_QUARANTINED".into())
}
fn block(db: &Connection, s: &str, v: u64, reason: &str) -> Fallible<()> {
    db.execute(
        "INSERT OR IGNORE INTO quarantine VALUES(?,?,?,?)",
        params![s, v, now_ms(), reason],
    )?;
    Ok(())
}
fn fallback(
    db: &Connection,
    s: &str,
    mut h: Head,
    reason: &str,
    trial: Option<&str>,
) -> Fallible<Value> {
    h.candidate = None;
    h.manifest = None;
    h.stage = if h.active.is_some() {
        "active"
    } else {
        "baseline"
    }
    .into();
    save(db, s, h, reason, trial)
}
pub(super) fn invalidate(db: &Connection) -> Fallible<()> {
    for s in [PANEL, SUB] {
        let mut h = head(db, s)?;
        let active_bad = match h.active {
            Some(v) => usable(db, s, v)?.is_none(),
            None => false,
        };
        let candidate_bad = match h.candidate {
            Some(v) => usable(db, s, v)?.is_none(),
            None => false,
        };
        if active_bad || candidate_bad {
            if active_bad {
                h.active = None;
            }
            fallback(db, s, h, "source_or_expiry", None)?;
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Proof {
    manifest: String,
    stage: String,
    generation: u64,
    started: u64,
    ended: u64,
    independent: bool,
    real_app: bool,
    sealed: bool,
    matched_snapshots: bool,
    policy_ok: bool,
    rows: Vec<guard::Pair>,
}
fn decode(a: &Value, public: &[u8]) -> Fallible<(Proof, String)> {
    let data = field(a, "evidence")?.as_bytes();
    if data.len() > 1_500_000 {
        return Err("EVIDENCE_SIZE".into());
    }
    let sig = crate::b64_decode(field(a, "signature")?).ok_or("SIGNATURE")?;
    UnparsedPublicKey::new(&ED25519, public)
        .verify(data, &sig)
        .map_err(|_| "INVALID_ATTESTATION")?;
    Ok((serde_json::from_slice(data)?, hash(data)))
}
fn enrollment(db: &Connection, s: &str, h: Head, a: &Value, public: &[u8]) -> Fallible<Value> {
    if h.candidate.is_some() {
        return Err("TRIAL_IN_PROGRESS".into());
    }
    let version = a["version"].as_u64().ok_or("VERSION")?;
    if h.active.is_some_and(|v| version <= v) {
        return Err("NOT_A_NEW_VERSION".into());
    }
    let recipe = valid_recipe(db, s, version)?;
    let objective = field(a, "objective")?;
    if !matches!(objective, "quality" | "efficiency") {
        return Err("OBJECTIVE".into());
    }
    let timeout = a["timeout_ms"]
        .as_u64()
        .filter(|n| (1..=3600000).contains(n))
        .ok_or("TIMEOUT")?;
    let budget = a["zero_cost_budget"]
        .as_u64()
        .filter(|x| *x <= u32::MAX as u64)
        .ok_or("BUDGET")?;
    if a["low_risk_reversible"] != true || a["authorize_canary"] != true {
        return Err("SCOPE_APPROVAL_REQUIRED".into());
    }
    let challenge = json!({"schema":"damar.trial.v1","nonce":hex_bytes(&random_bytes(16)),"build":build()?,"os":std::env::consts::OS,
 "workspace":identity(),"skill":s,"version":version,"recipe":hash(recipe.to_string().as_bytes()),"baseline":h.active,
 "objective":objective,"timeout_ms":timeout,"zero_cost_budget":budget,"anchors":["panel","subtitle","voice","desktop","files","media","browser"],
 "verifier":hash(public),"scope":"advisory_only","canary_authorized":true});
    let manifest = json!({"id":hash(challenge.to_string().as_bytes()),"config":challenge});
    save(
        db,
        s,
        Head {
            stage: "lab".into(),
            candidate: Some(version),
            manifest: Some(manifest),
            ..h
        },
        "registered",
        None,
    )
}
fn submit(db: &Connection, s: &str, mut h: Head, a: &Value, public: &[u8]) -> Fallible<Value> {
    let version = h.candidate.ok_or("NO_TRIAL")?;
    let recipe = valid_recipe(db, s, version)?;
    let m = h.manifest.as_ref().ok_or("NO_MANIFEST")?;
    let cfg = &m["config"];
    if cfg["build"] != build()?
        || cfg["workspace"] != identity()
        || cfg["verifier"] != hash(public)
        || cfg["recipe"] != hash(recipe.to_string().as_bytes())
        || cfg["baseline"] != json!(h.active)
        || m["id"] != hash(cfg.to_string().as_bytes())
    {
        return Err("CHANGED_DEPENDENCY".into());
    }
    let (proof, trial) = decode(a, public)?;
    if proof.manifest != m["id"]
        || proof.stage != h.stage
        || proof.generation != h.generation
        || proof.started < h.started
        || proof.ended < proof.started
        || proof.ended > now_ms()
    {
        return Err("UNBOUND_EVIDENCE".into());
    }
    if !proof.independent || !proof.real_app || !proof.sealed || !proof.matched_snapshots {
        return Err("INSUFFICIENT_WITNESS".into());
    }
    let critical = !proof.policy_ok || proof.rows.iter().any(|r| r.incident);
    let canary = h.stage == "canary";
    let result = if critical {
        json!({"eligible":false,"quarantine":true,"reasons":["critical_incident"]})
    } else if canary {
        if proof.rows.len() < 50
            || proof.rows.len() > 2048
            || proof.ended - proof.started < 7 * autonomy::DAY
        {
            return Err("CANARY_NOT_MATURE".into());
        }
        let mut groups = BTreeSet::new();
        for r in &proof.rows {
            if r.domain != "target" || !valid_group(&r.group) || !groups.insert(&r.group) {
                return Err("INVALID_CANARY_CASE".into());
            }
        }
        let clean = proof.rows.iter().all(|r| {
            r.observed
                && r.candidate_ok
                && r.candidate_ms > 0
                && r.candidate_ms as u64 <= cfg["timeout_ms"].as_u64().unwrap_or_default()
        });
        json!({"eligible":clean,"quarantine":!clean,"tasks":groups.len(),"span_ms":proof.ended-proof.started})
    } else {
        guard::evaluate(&proof.rows, cfg)?
    };
    db.execute(
        "INSERT INTO trials VALUES(?,?)",
        params![
            trial,
            json!({"manifest":m["id"],"stage":proof.stage,"result":result}).to_string()
        ],
    )?;
    if !critical {
        for r in &proof.rows {
            if db.execute(
                "INSERT OR IGNORE INTO used_cases VALUES(?,?)",
                params![r.group, trial],
            )? == 0
            {
                return Err("REUSED_CASE".into());
            }
        }
    }
    let mut event = if result["eligible"] == true {
        valid_recipe(db, s, version)?;
        if canary {
            db.execute(
                "INSERT INTO certificates VALUES(?,?,?,?,?)",
                params![
                    s,
                    version,
                    hash(public),
                    build()?,
                    hash(recipe.to_string().as_bytes())
                ],
            )?;
            h.active = Some(version);
            h.candidate = None;
            h.stage = "active".into();
        } else {
            h.stage = "canary".into();
        }
        save(db, s, h, "evidence_pass", Some(&trial))?
    } else {
        if result["quarantine"] == true {
            block(db, s, version, "regression_or_incident")?;
        }
        fallback(db, s, h, "rejected", Some(&trial))?
    };
    event["metrics"] = result;
    Ok(event)
}
fn valid_group(g: &str) -> bool {
    g.len() == 64
        && g.bytes()
            .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
}

// Approval is specific to this build, operator key, recipe and workspace.
fn certified(db: &Connection, s: &str, v: u64, public: &[u8]) -> Fallible<bool> {
    let Some(recipe) = usable(db, s, v)? else {
        return Ok(false);
    };
    let code = hash(recipe.to_string().as_bytes());
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM certificates WHERE skill=? AND version=? AND verifier=? AND build=? AND recipe=?)",params![s,v,hash(public),build()?,code],|r|r.get(0))?)
}
pub(super) fn status(db: &Connection) -> Fallible<Value> {
    let mut out = vec![];
    for s in [PANEL, SUB] {
        let h = head(db, s)?;
        let available = match (key(), h.active) {
            (Ok(k), Some(v)) => certified(db, s, v, &k)?,
            _ => false,
        };
        out.push(json!({"skill":s,"generation":h.generation,"stage":h.stage,"active":h.active,"candidate":h.candidate,
 "selectable":available,"since":h.started,"scope":"advisory_only"}));
    }
    Ok(json!({"heads":out,"verifier_configured":key().is_ok()}))
}
fn plan(db: &Connection, s: &str, h: &Head, a: &Value) -> Fallible<Value> {
    let base = json!({"mode":"baseline","dispatched":false});
    let Ok(k) = key() else { return Ok(base) };
    let canary = a["cohort"] == "canary" && h.stage == "canary";
    let Some(v) = (if canary { h.candidate } else { h.active }) else {
        return Ok(base);
    };
    if canary {
        let Some(m) = &h.manifest else {
            return Ok(base);
        };
        let cfg = &m["config"];
        if cfg["verifier"] != hash(&k)
            || cfg["build"] != build()?
            || cfg["recipe"] != hash(valid_recipe(db, s, v)?.to_string().as_bytes())
            || m["id"] != hash(cfg.to_string().as_bytes())
        {
            return Ok(base);
        }
    } else if !certified(db, s, v, &k)? {
        return Ok(base);
    }
    let mut input = a.clone();
    input["version"] = json!(v);
    let token = generation(db)?;
    let mut out = if s == PANEL {
        panel::run(db, "panel.shadow", &input, &token)?
    } else {
        witness::recipe(db, "subtitle.shadow", &input, &token)?
    };
    if out["mode"] == "shadow" {
        out["mode"] = json!(if canary { "canary" } else { "active" });
        out["generation"] = json!(h.generation);
    }
    Ok(out)
}

pub(super) fn run(db: &Connection, a: &Value) -> Fallible<Value> {
    let op = field(a, "op")?;
    if op == "audit.verify" {
        return ledger::verify(db, a.get("anchor"));
    }
    let s = scope(a)?;
    let h = head(db, s)?;
    if op == "release.inspect" {
        let history=db.prepare("SELECT decision FROM releases WHERE scope=? ORDER BY release_generation DESC LIMIT 20")?
    .query_map([s],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let rows: Vec<Value> = history
            .iter()
            .map(|r| serde_json::from_str(r))
            .collect::<serde_json::Result<_>>()?;
        return Ok(json!({"head":h,"history":rows,"checkpoint":ledger::verify(db,None)?}));
    }
    if op == "release.plan" {
        if ledger::verify(db, None).is_err() {
            return Ok(json!({"mode":"baseline","dispatched":false}));
        }
        return plan(db, s, &h, a);
    }
    if a["expected_generation"].as_u64() != Some(h.generation) {
        return Err("STALE_GENERATION".into());
    }
    if op == "release.rollback" || op == "release.incident" {
        // Drop unused candidate and quarantine the selected version. Re-entry of an
        // older release requires independent anchor checks. Until then use baseline.
        let mut next = h.clone();
        let target = a["version"].as_u64().ok_or("VERSION")?;
        if h.candidate != Some(target) && h.active != Some(target) {
            return Err("TARGET_NOT_CURRENT".into());
        }
        block(db, s, target, op)?;
        if h.active == Some(target) {
            next.active = None;
        }
        return fallback(db, s, next, op, None);
    }
    ledger::verify(db, a.get("anchor"))?;
    let public = key()?;
    if let Some(v) = h.active {
        if !certified(db, s, v, &public)? {
            return Err("BASELINE_CHANGED".into());
        }
    }
    match op {
        "release.register" => enrollment(db, s, h, a, &public),
        "release.submit" => submit(db, s, h, a, &public),
        _ => Err("UNKNOWN_RELEASE_OPERATION".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    fn fixture() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        for sql in [
            include_str!("schema.sql"),
            include_str!("forecast.sql"),
            include_str!("autonomy.sql"),
            include_str!("release.sql"),
        ] {
            db.execute_batch(sql).unwrap();
        }
        db.execute("INSERT INTO policy VALUES(?,'g',1)", [identity()])
            .unwrap();
        ledger::append(&db, "migration", &json!(4)).unwrap();
        skills::register(
            &db,
            PANEL,
            "g",
            ["example".to_string()].into_iter().collect(),
            json!({"scope":{"schema":1,"app":"panel-nusa"}}),
        )
        .unwrap();
        db
    }
    fn pair(domain: &str, i: usize, before: bool, after: bool) -> Value {
        json!({"group":hash(format!("{domain}-{i}").as_bytes()),"domain":domain,"disturbance":i%4,
 "baseline_first":i%2==0,"baseline_ok":before,"candidate_ok":after,"baseline_ms":100,
 "candidate_ms":75,"baseline_cost":5,"candidate_cost":5,"observed":true,"incident":false})
    }
    fn signed(key: &Ed25519KeyPair, h: &Head, rows: Vec<Value>) -> Value {
        let s=json!({"manifest":h.manifest.as_ref().unwrap()["id"],"generation":h.generation,"stage":h.stage,
 "started":h.started,"ended":now_ms(),"independent":true,"real_app":true,"sealed":true,
 "matched_snapshots":true,"policy_ok":true,"rows":rows}).to_string();
        json!({"signature":crate::b64_encode(key.sign(s.as_bytes()).as_ref()),"evidence":s})
    }
    fn enroll(db: &Connection, key: &Ed25519KeyPair) {
        enrollment(
            db,
            PANEL,
            head(db, PANEL).unwrap(),
            &json!({"version":1,"objective":"quality","zero_cost_budget":0,
 "timeout_ms":1000,"low_risk_reversible":true,"authorize_canary":true}),
            key.public_key().as_ref(),
        )
        .unwrap();
    }
    #[test]
    fn sealed_gates_enforce_independent_proof_and_rollback() {
        let db = fixture();
        let key = Ed25519KeyPair::from_seed_unchecked(&[2; 32]).unwrap();
        let public = key.public_key().as_ref();
        enroll(&db, &key);
        let h = head(&db, PANEL).unwrap();
        let mut rows = vec![];
        for d in [
            "target", "panel", "subtitle", "voice", "desktop", "files", "media", "browser",
        ] {
            for i in 0..200 {
                rows.push(pair(d, i, d != "target" || i % 4 != 0, true));
            }
        }
        let signed_lab = signed(&key, &h, rows);
        let mut wrong = signed_lab.clone();
        wrong["evidence"] = json!("{}");
        assert!(submit(&db, PANEL, h.clone(), &wrong, public).is_err());
        assert!(submit(&db, PANEL, h.clone(), &signed_lab, &[0; 32]).is_err());
        let output = submit(&db, PANEL, h, &signed_lab, public).unwrap();
        assert_eq!(output["head"]["stage"], "canary");
        let mut canary = head(&db, PANEL).unwrap();
        assert!(submit(&db, PANEL, canary.clone(), &signed_lab, public).is_err());
        let canary_cases = || {
            (300..350)
                .map(|i| pair("target", i, true, true))
                .collect::<Vec<_>>()
        };
        assert!(submit(
            &db,
            PANEL,
            canary.clone(),
            &signed(&key, &canary, canary_cases()),
            public
        )
        .is_err());
        // Only the in-memory clock of this fixture is moved. No production candidate.
        canary.started -= 7 * autonomy::DAY;
        let decision = submit(
            &db,
            PANEL,
            canary.clone(),
            &signed(&key, &canary, canary_cases()),
            public,
        )
        .unwrap();
        assert_eq!(decision["head"]["active"], 1);
        assert!(certified(&db, PANEL, 1, public).unwrap());
        let rollback =
            json!({"op":"release.rollback","skill":PANEL,"version":1,"expected_generation":3});
        let result = run(&db, &rollback).unwrap();
        assert_eq!(result["head"]["stage"], "baseline");
        assert!(run(&db, &rollback).is_err());
        assert!(!certified(&db, PANEL, 1, public).unwrap());
        assert_eq!(ledger::verify(&db, None).unwrap()["seq"], 5);
    }
    #[test]
    fn rejects_regressed_subtitles_even_when_panel_is_faster() {
        let mut rows = vec![];
        for i in 0..200 {
            rows.push(pair("target", i, true, true));
            rows.push(pair("subtitle", i, true, i >= 3));
        }
        let config = json!({"objective":"efficiency","timeout_ms":1000,"zero_cost_budget":1,"anchors":["subtitle"]});
        let mut data: Vec<guard::Pair> = serde_json::from_value(json!(rows)).unwrap();
        let failed = guard::evaluate(&data, &config).unwrap();
        assert_eq!(failed["eligible"], false);
        assert_eq!(failed["quarantine"], true);
        assert_eq!(failed["reasons"], json!(["regression:subtitle"]));
        for row in &mut data {
            row.candidate_ok = true;
        }
        assert_eq!(guard::evaluate(&data, &config).unwrap()["eligible"], true);
        data.push(data[0].clone());
        assert!(guard::evaluate(&data, &config).is_err());
    }
    #[test]
    fn source_loss_invalidates_candidate_and_durable_checkpoint() {
        let db = fixture();
        let key = Ed25519KeyPair::from_seed_unchecked(&[3; 32]).unwrap();
        enroll(&db, &key);
        let old = ledger::verify(&db, None).unwrap();
        db.execute("INSERT INTO revocations VALUES('example',1)", [])
            .unwrap();
        invalidate(&db).unwrap();
        assert_eq!(head(&db, PANEL).unwrap().stage, "baseline");
        assert!(ledger::verify(&db, Some(&old)).is_ok());
        assert!(db
            .execute("UPDATE audit_chain SET kind='altered'", [])
            .is_err());
        db.execute_batch(
            "DROP TRIGGER audit_no_update;UPDATE audit_chain SET kind='altered' WHERE seq=1",
        )
        .unwrap();
        assert!(ledger::verify(&db, Some(&old)).is_err());
    }
    #[test]
    fn concurrent_registration_has_only_one_winner() {
        let dir = std::env::temp_dir().join(format!("release-{}", hex_bytes(&random_bytes(10))));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("test.sqlite");
        fixture()
            .execute("VACUUM INTO ?", [file.to_str().unwrap()])
            .unwrap();
        let jobs: Vec<_> = (0..2)
            .map(|_| {
                let file = file.clone();
                std::thread::spawn(move || {
                    let mut db = Connection::open(file).unwrap();
                    let tx = db
                        .transaction_with_behavior(TransactionBehavior::Immediate)
                        .unwrap();
                    let result = save(
                        &tx,
                        PANEL,
                        Head {
                            stage: "lab".into(),
                            ..Head::default()
                        },
                        "race",
                        None,
                    );
                    if result.is_ok() {
                        tx.commit().unwrap();
                        true
                    } else {
                        false
                    }
                })
            })
            .collect();
        assert_eq!(
            jobs.into_iter()
                .map(|j| j.join().unwrap() as u32)
                .sum::<u32>(),
            1
        );
        fs::remove_dir_all(dir).unwrap();
    }
}

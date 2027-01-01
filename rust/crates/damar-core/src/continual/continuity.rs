//! Episodic attribution for workspace actions. A later read is evidence about
//! a file, never proof of who changed it or whether the contents are true.
use super::*;
mod repair;
mod synthesis;
use std::collections::{BTreeMap, BTreeSet};

const SQL: &str = "CREATE TABLE IF NOT EXISTS cognitive_events(
 seq INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, artifact TEXT NOT NULL,
 at_ms INTEGER NOT NULL, binding TEXT NOT NULL, version TEXT NOT NULL,
 origin TEXT NOT NULL, matched INTEGER NOT NULL, missed INTEGER NOT NULL,
 pending TEXT NOT NULL, blocked INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS cognitive_artifact ON cognitive_events(artifact,seq);";

fn exists(db: &Connection) -> Fallible<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='cognitive_events')",
        [],
        |r| r.get(0),
    )?)
}

fn artifact(subject: &str, path: &str) -> String {
    hash(
        json!([subject, path.replace('\\', "/")])
            .to_string()
            .as_bytes(),
    )
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Ticket {
    field: String,
    context: String,
    value: String,
    issued: u64,
}

fn fingerprint(key: &str, v: &Value) -> String {
    hash(json!([key, v]).to_string().as_bytes())
}

// Do not align by row number. Reordering is harmless, duplicate keys or a
// changed predictor invalidate the comparison. Raw rows never enter SQLite.
fn reconcile(key: &str, old: Vec<Ticket>, r: &Value, now: u64) -> (usize, usize, Vec<Ticket>) {
    let Some(text) = r["content"].as_str().filter(|s| s.len() <= 200_000) else {
        return (0, 0, old);
    };
    if old.is_empty()
        && !r["relations"]["suggestions"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    {
        return (0, 0, vec![]);
    }
    let rows = if text.trim_start().starts_with('[') {
        serde_json::from_str::<Vec<Value>>(text).ok()
    } else {
        crate::dnoi::csv_rows(text.as_bytes())
    };
    let Some(rows) = rows else {
        return (0, 0, vec![]);
    };
    if rows.len() > 512
        || rows
            .iter()
            .any(|r| !r.as_object().is_some_and(|o| (3..=4).contains(&o.len())))
    {
        return (0, 0, vec![]);
    }
    let mut needed: BTreeSet<_> = old.iter().map(|p| p.field.clone()).collect();
    let suggestions: Vec<_> = r["relations"]["suggestions"]
        .as_array()
        .into_iter()
        .flatten()
        .take(16)
        .collect();
    for s in &suggestions {
        if s["field"].is_string() {
            needed.insert(fingerprint(key, &s["field"]));
        }
    }
    if needed.is_empty() {
        return (0, 0, vec![]);
    }
    let mut index = BTreeMap::new();
    for row in &rows {
        for (k, v) in row.as_object().unwrap() {
            let f = fingerprint(key, &json!(k));
            if !needed.contains(&f) {
                continue;
            }
            let mut rest = row.clone();
            rest.as_object_mut().unwrap().remove(k);
            let context = fingerprint(key, &rest);
            index
                .entry((f, context))
                .and_modify(|e| *e = None)
                .or_insert(Some(v));
        }
    }
    let (mut matched, mut missed) = (0, 0);
    let mut pending = vec![];
    for p in old
        .into_iter()
        .filter(|p| p.issued <= now && now - p.issued <= MAX_AGE)
    {
        if let Some(Some(v)) = index.get(&(p.field.clone(), p.context.clone())) {
            if v.is_null() {
                pending.push(p);
            } else if v.is_i64() || v.is_string() {
                if fingerprint(key, v) == p.value {
                    matched += 1;
                } else {
                    missed += 1;
                }
            }
        }
    }
    for s in suggestions {
        let (Some(i), Some(k)) = (s["row"].as_u64(), s["field"].as_str()) else {
            continue;
        };
        let Some(mut rest) = rows.get(i as usize).cloned() else {
            continue;
        };
        if rest.as_object_mut().unwrap().remove(k) != Some(Value::Null) {
            continue;
        }
        let f = fingerprint(key, &s["field"]);
        let context = fingerprint(key, &rest);
        if pending.len() >= 16
            || pending.iter().any(|p| p.context == context && p.field == f)
            || !matches!(index.get(&(f.clone(), context.clone())), Some(Some(_)))
        {
            continue;
        }
        pending.push(Ticket {
            field: f,
            context,
            value: fingerprint(key, &s["candidate"]),
            issued: now,
        });
    }
    (matched, missed, pending)
}

pub(super) fn record(
    db: &Connection,
    turn: &str,
    calls: &[Value],
    state: &Value,
    now: u64,
) -> Fallible<()> {
    if !cognition::valid(state) {
        return Ok(());
    }
    let core = &state["core_v8"];
    let subject = mind::subject(db)?;
    if core["mind"]["subject"] != subject {
        return Err("STALE_PERSPECTIVE".into());
    }
    for (i, c) in calls.iter().take(64).enumerate() {
        let write = match c["name"].as_str() {
            Some("workspace_read") => false,
            Some("workspace_write" | "workspace_edit") => true,
            _ => continue,
        };
        let out = &c["result"];
        let r = &out["result"];
        let d = &r["dnoi"];
        if out["ok"] != true
            || d["persisted"] != true
            || d["verified"] != true
            || d["pending"] == true
            || r["dry_run"] == true
            || r["status"] == "SIMULATED"
            || r["task_verified"] == false
            || r["executed"] == false
            || out["procedure"]["matched"] == false
            || (out["witness"].is_object() && out["witness"]["matched"] != true)
        {
            continue;
        }
        let Some(path) = c["args"]["path"].as_str().filter(|p| !p.is_empty()) else {
            continue;
        };
        let Some(version) = r["sha256"]
            .as_str()
            .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        else {
            continue;
        };
        if !out["witness"]["perspective_binding_id"].is_null()
            && out["witness"]["perspective_binding_id"] != core["perspective_binding_id"]
        {
            continue;
        }
        let key = artifact(&subject, path);
        let token = fingerprint(&subject, &json!([turn, i]));
        db.execute_batch(SQL)?;
        let previous:Option<(String,String,u64)>=db.query_row("SELECT version,pending,blocked FROM cognitive_events WHERE artifact=? AND at_ms BETWEEN ? AND ? ORDER BY seq DESC LIMIT 1",
            params![key,now.saturating_sub(MAX_AGE),now],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
        let origin = match &previous {
            _ if write => "verified_action",
            None => "first_observation",
            Some((v, _, _)) if v == version => "unchanged",
            _ => "change_unattributed",
        };
        let (_, old, blocked) = previous.unwrap_or_else(|| (String::new(), "[]".into(), 0));
        let repair::Batch {
            tickets: old,
            mut trial,
        } = repair::Batch::load(&old)?;
        if write || (blocked != 0 && blocked <= now) {
            trial = repair::Trial::default();
        }
        let (matched, missed, pending) = if write {
            (0, 0, vec![])
        } else if r["truncated"] == false
            && r["content"]
                .as_str()
                .is_some_and(|s| hash(s.as_bytes()) == version)
        {
            reconcile(&key, old, r, now)
        } else {
            (0, 0, old)
        };
        let blocked = if missed > 0 {
            trial = trial.after_miss(&key, r, &fingerprint(&subject, &json!(turn)));
            now.saturating_add(MAX_AGE)
        } else {
            if !write
                && (blocked > now
                    || trial.status().is_some()
                    || r["relations"]["suggestions"]
                        .as_array()
                        .is_none_or(Vec::is_empty))
            {
                let hints = if blocked > now {
                    BTreeSet::new()
                } else {
                    synthesis::library(state, &key)
                };
                let diversify = blocked <= now && repair::prefer_diversity(state, &key);
                trial.observe(&key, r, &fingerprint(&subject, &json!(turn)), hints, diversify);
            }
            blocked
        };
        let pending = repair::Batch {
            tickets: pending,
            trial,
        };
        db.execute("INSERT OR IGNORE INTO cognitive_events(token,artifact,at_ms,binding,version,origin,matched,missed,pending,blocked) VALUES(?,?,?,?,?,?,?,?,?,?)",
            params![token,key,now,field(core,"perspective_binding_id")?,version,origin,matched,missed,serde_json::to_string(&pending)?,blocked])?;
    }
    if exists(db)? {
        db.execute("DELETE FROM cognitive_events WHERE at_ms<? OR seq NOT IN (SELECT seq FROM cognitive_events ORDER BY seq DESC LIMIT 512)",[now.saturating_sub(MAX_AGE)])?;
    }
    Ok(())
}

pub(super) fn read(db: &Connection, now: u64) -> Fallible<Value> {
    if !exists(db)? {
        return Ok(Value::Null);
    }
    let mut stmt=db.prepare("SELECT artifact,at_ms,origin,matched,missed,pending,blocked,binding FROM cognitive_events WHERE at_ms BETWEEN ? AND ? ORDER BY seq DESC LIMIT 512")?;
    let mut rows = stmt.query(params![now.saturating_sub(MAX_AGE), now])?;
    let mut seen = BTreeSet::new();
    let mut recent = vec![];
    let mut blocked = vec![];
    let mut agenda = vec![];
    let mut repairs = json!({});
    let (mut matched, mut missed, mut waiting) = (0, 0, 0);
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        matched += r.get::<_, usize>(3)?;
        missed += r.get::<_, usize>(4)?;
        if recent.len() < 5 {
            recent.push(json!({"artifact":id,"at":r.get::<_,u64>(1)?,"origin":r.get::<_,String>(2)?,"binding":r.get::<_,String>(7)?}));
        }
        if seen.insert(id.clone()) {
            let repair::Batch { tickets, trial } = repair::Batch::load(&r.get::<_, String>(5)?)?;
            waiting += tickets
                .iter()
                .filter(|p| p.issued <= now && now - p.issued <= MAX_AGE)
                .count();
            let until = r.get::<_, u64>(6)?;
            let open = tickets
                .iter()
                .filter(|p| p.issued <= now && now - p.issued <= MAX_AGE)
                .count();
            if until > now || open > 0 {
                agenda.push(json!({"artifact":id,"pending":open,"suspended_until":(until>now).then_some(until),
                    "priority":if until>now{100}else{open},"dispatch":false}));
            }
            if let Some(status) = trial.status() {
                // Forecasts in shadow mode are pending even before DNOI
                // has a visible suggestion. Only an ordinary later read
                // can settle the forecast. Scheduling never dispatches tools.
                if let Some(row) = status["probe_row"].as_u64().filter(|_| until <= now) {
                    agenda.push(json!({"artifact":id,"row":row,"priority":17,
                        "objective":"distinguish_programs","dispatch":false}));
                }
                let shadow = status["pending"].as_u64().unwrap_or(0) as usize;
                if shadow > 0 && status["ready"] != true && open == 0 && until <= now {
                    agenda.push(json!({"artifact":id,"pending":shadow,"priority":shadow,
                        "objective":"validate_discovery","dispatch":false}));
                }
                repairs[&id] = status;
            }
            if until > now {
                blocked.push(id);
            }
        }
    }
    agenda.sort_by_key(|x| std::cmp::Reverse(x["priority"].as_u64()));
    agenda.truncate(5);
    Ok(
        json!({"repairs":repairs,"agenda":agenda,"recent":recent,"matched":matched,"missed":missed,"waiting":waiting,"blocked":blocked,
        "scope":"later_file_observation","external_actor_known":false}),
    )
}

pub(crate) fn suppress(before: &Value, args: &Value, out: &mut Value) {
    if out["ok"] != true
        || out["result"]["dnoi"]["verified"] != true
        || out["result"]["dnoi"]["persisted"] != true
    {
        return;
    }
    if !cognition::valid(before) {
        return;
    }
    let m = &before["core_v8"]["mind"];
    let (Some(path), Some(subject)) = (args["path"].as_str(), m["subject"].as_str()) else {
        return;
    };
    let key = artifact(subject, path);
    let blocked = m["continuity"]["blocked"]
        .as_array()
        .is_some_and(|a| a.iter().any(|x| x == &key));
    if blocked
        || out["result"]["relations"]["suggestions"]
            .as_array()
            .is_none_or(Vec::is_empty)
    {
        if let Some(updated) =
            repair::restore(&key, &out["result"], &m["continuity"]["repairs"][&key])
        {
            out["result"]["relations"] = updated;
            return;
        }
        if !blocked || !out["result"]["relations"].is_object() {
            return;
        }
        let r = &mut out["result"]["relations"];
        let withheld = r["suggestions"].as_array().unwrap().len();
        r["suggestions"] = json!([]);
        r["withheld"] = json!(withheld);
        r["reason"] = json!("PRIOR_CONTRADICTION");
    }
}

pub(super) fn integrate(m: &mut Value, model: &Value, goal: &str, slots: &mut Vec<Value>) {
    let x = &model["continuity"];
    if x.is_null() || m["available"] != true {
        return;
    }
    let blocked = x["blocked"].as_array().map_or(0, Vec::len);
    let pending = x["waiting"].as_u64().unwrap_or(0);
    let active =
        blocked > 0 || pending > 0 || x["agenda"].as_array().is_some_and(|a| !a.is_empty());
    let relevant = cognition::matches_goal(goal, "files")
        || goal
            .split(|c: char| !c.is_alphanumeric())
            .any(|w| matches!(w, "json" | "tabel" | "kolom" | "table"));
    let correct = x["matched"].as_u64().unwrap_or(0);
    let wrong = x["missed"].as_u64().unwrap_or(0);
    let count = correct + wrong;
    let rate = (wrong + 1) as f64 / (count + 2) as f64;
    let risk = if count >= 4 { rate } else { 0. };
    let prior = m["affect"]["concern"].as_f64().unwrap_or(0.);
    let concern = if relevant && blocked > 0 {
        prior.max(0.85)
    } else if relevant && pending > 0 {
        prior.max(risk)
    } else {
        prior
    };
    let trials = x["repairs"].as_object();
    let ready = trials.map_or(0, |t| t.values().filter(|r| r["ready"] == true).count());
    let objective = if ready > 0 && ready == blocked {
        "monitor_replacement"
    } else if trials.is_some_and(|t| t.len() > ready) {
        "test_replacement"
    } else if blocked > 0 {
        "resolve_contradiction"
    } else if pending > 0 {
        "check_pending_values"
    } else {
        "monitor"
    };
    if active && relevant {
        slots.push(json!({"id":"memory-check","app":"files","reason":"MEMORY_REVIEW","probe":"workspace_read",
            "salience":if blocked>0 {76.+10.*concern}else{44.+10.*concern}}));
        m["affect"]["concern"] = json!(concern);
    }
    m["continuity"] = x.clone();
    // One-step conditional scenarios with a Beta(1,1) prior. Missing data
    // must not update either branch. Never add a simulation to observations.
    if active && relevant {
        m["imagination"]["table_review"] = json!({"simulation":true,"n":count,
          "estimated_disagreement":(count>=4).then_some(rate),
          "if_match":(wrong+1) as f64/(count+3) as f64,
          "if_mismatch":(wrong+2) as f64/(count+3) as f64,
          "if_unobserved":rate,"causal":false});
        m["epistemic"] = json!((m["epistemic"].as_f64().unwrap_or(0.)
            + 0.2 / (1. + count as f64).sqrt())
        .min(1.));
    }
    m["continuity"]["goal"] = json!({"objective":objective,"target":x["agenda"][0]["artifact"],"related":relevant,"active":active,"dispatch":false,
        "branches":{"agreement":"record_consistency","contradiction":"withhold_suggestions","unmatched":"no_score"}});
    m["continuity"]["intervention"] = json!({"concern_without_feedback":prior,"concern":concern,
        "slot_added":active && relevant,"simulation":true});
}

pub(super) fn describe(m: &Value) -> Option<String> {
    let c = &m["continuity"];
    let n = c["blocked"].as_array()?.len();
    let ready = c["repairs"]
        .as_object()
        .map_or(0, |t| t.values().filter(|r| r["ready"] == true).count());
    Some(format!("Dari pembacaan ulang, {} isian sesuai prediksi, {} berbeda, dan {} belum terkonfirmasi. Aturan awal untuk {n} berkas ditahan. Ada {ready} pengganti yang lolos uji lokal. Perbedaan isi saja tidak mengidentifikasi pelaku perubahan.",c["matched"],c["missed"],c["waiting"]))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(db: &Connection, now: u64) -> Value {
        let mut m = json!({"available":true,"subject":mind::subject(db).unwrap(),"affect":{"concern":0.0},"imagination":{}});
        let mut slots = vec![];
        integrate(
            &mut m,
            &json!({"continuity":read(db,now).unwrap()}),
            "tabel",
            &mut slots,
        );
        mind::focus(&mut m, &slots);
        let mut state = json!({"mind":m,"issued_digest":hash(b"null"),"attention":{"policy":null},
            "report_inputs":{"turns":null,"drive":null,"affect":null,"last":null}});
        state["perspective_binding_id"] = json!(hash(state.to_string().as_bytes()));
        let result = json!({"core_v8":state});
        assert!(cognition::valid(&result));
        result
    }
    fn observation(rows: Value, propose: bool) -> Value {
        let content = rows.to_string();
        let guesses = if propose {
            json!([{"row":0,"field":"expected","candidate":14},{"row":1,"field":"expected","candidate":20}])
        } else {
            json!([])
        };
        json!({"name":"workspace_read","args":{"path":"private.json"},"result":{"ok":true,"result":{
            "dnoi":{"persisted":true,"verified":true},"sha256":hash(content.as_bytes()),
            "truncated":false,"content":content,"relations":{"suggestions":guesses}}}})
    }
    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE policy(generation TEXT); INSERT INTO policy VALUES('example');",
        )
        .unwrap();
        conn
    }
    fn proposed() -> Value {
        observation(
            json!([{"x":2,"secret":7,"expected":null},{"x":4,"secret":5,"expected":null}]),
            true,
        )
    }
    #[test]
    fn binding_and_observation_change_next_policy() {
        let db = db();
        let base = frame(&db, 100);
        let call = proposed();
        record(&db, "a", &[call.clone()], &base, 100).unwrap();
        let next = frame(&db, 101);
        let m = &next["core_v8"]["mind"];
        assert_eq!(m["continuity"]["waiting"], 2);
        assert_eq!(m["strategy"], "verify_first");
        let later = observation(
            json!([{"x":4,"secret":5,"expected":20},{"x":2,"secret":7,"expected":15}]),
            false,
        );
        record(&db, "b", &[later.clone()], &next, 101).unwrap();
        record(&db, "b", &[later], &next, 102).unwrap();
        let after = frame(&db, 103);
        let mind = &after["core_v8"]["mind"];
        let review = &mind["continuity"];
        assert_eq!(review["matched"], 1);
        assert_eq!(review["missed"], 1);
        assert_eq!(review["waiting"], 0);
        assert_eq!(review["recent"][0]["origin"], "change_unattributed");
        assert_eq!(
            review["recent"][0]["binding"],
            next["core_v8"]["perspective_binding_id"]
        );
        assert_eq!(review["recent"].as_array().unwrap().len(), 2);
        assert_eq!(review["goal"]["objective"], "resolve_contradiction");
        assert_eq!(mind["affect"]["concern"], 0.85);
        assert!(mind["imagination"]["table_review"]["estimated_disagreement"].is_null());
        let mut out = call["result"].clone();
        suppress(&after, &json!({"path":"other.json"}), &mut out);
        assert!(out["result"]["relations"]["withheld"].is_null());
        suppress(&after, &call["args"], &mut out);
        assert_eq!(out["result"]["relations"]["withheld"], 2);
        let storage: String = db
            .query_row(
                "SELECT group_concat(pending || artifact) FROM cognitive_events",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!storage.contains("secret") && !storage.contains("private.json"));
        assert_eq!(
            read(&db, 101 + 7 * 86_400_000).unwrap()["blocked"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let expired = read(&db, 101 + MAX_AGE).unwrap();
        assert_eq!(expired["blocked"], json!([]));
        assert_eq!(read(&db, 103 + MAX_AGE).unwrap()["recent"], json!([]));
        db.execute("UPDATE policy SET generation='new'", [])
            .unwrap();
        assert!(record(&db, "stale", &[call], &after, 104).is_err());
    }

    #[test]
    fn duplicate_context_self_write_or_simulation_cannot_confirm() {
        let db = db();
        let base = frame(&db, 100);
        let mut c = proposed();
        c["result"]["result"]["dry_run"] = json!(true);
        record(&db, "sim", &[c], &base, 100).unwrap();
        assert!(read(&db, 100).unwrap().is_null());
        record(&db, "real", &[proposed()], &base, 101).unwrap();
        let ambiguous = observation(
            json!([{"x":2,"secret":7,"expected":14},{"x":2,"secret":7,"expected":14},
            {"x":9,"secret":5,"expected":20}]),
            false,
        );
        record(&db, "dup", &[ambiguous], &base, 102).unwrap();
        assert_eq!(read(&db, 102).unwrap()["matched"], 0);
        record(&db, "new", &[proposed()], &base, 103).unwrap();
        let mut write = observation(json!([{"x":2,"secret":7,"expected":14}]), false);
        write["name"] = json!("workspace_edit");
        record(&db, "edit", &[write], &base, 104).unwrap();
        let state = read(&db, 105).unwrap();
        assert_eq!(state["matched"], 0);
        assert_eq!(state["waiting"], 0);
        assert_eq!(state["recent"][0]["origin"], "verified_action");
    }

    #[test]
    fn csv_predictions_follow_keys_after_restart() {
        let root = std::env::temp_dir().join(hex_bytes(&random_bytes(16)));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("test.db");
        let call = |bytes: &str, guess: bool| {
            let mut c = if guess {
                proposed()
            } else {
                observation(json!([]), false)
            };
            c["args"]["path"] = json!("dataset.csv");
            c["result"]["result"]["content"] = json!(bytes);
            c["result"]["result"]["sha256"] = json!(hash(bytes.as_bytes()));
            c
        };
        {
            let db = Connection::open(&path).unwrap();
            db.execute_batch(
                "CREATE TABLE policy(generation TEXT); INSERT INTO policy VALUES('example');",
            )
            .unwrap();
            let before = frame(&db, 1);
            record(
                &db,
                "one",
                &[call("x,secret,expected\n2,7,\n4,5,\n", true)],
                &before,
                1,
            )
            .unwrap();
        }
        {
            let db = Connection::open(&path).unwrap();
            let before = frame(&db, 2);
            assert_eq!(before["core_v8"]["mind"]["continuity"]["waiting"], 2);
            record(
                &db,
                "two",
                &[call("expected,secret,x\n20,5,4\n14,7,2\n", false)],
                &before,
                2,
            )
            .unwrap();
            assert_eq!(read(&db, 2).unwrap()["matched"], 2);
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn competing_focus_responds_to_forecast_only_if_relevant() {
        for (goal, missed, expect) in [("tabel", 0, false), ("tabel", 6, true), ("musik", 6, false)]
        {
            let model =
                json!({"continuity":{"blocked":[],"waiting":1,"matched":6-missed,"missed":missed}});
            let mut m = json!({"available":true,"affect":{"concern":0.0},"imagination":{}});
            let mut slots = vec![json!({"salience":49})];
            integrate(&mut m, &model, goal, &mut slots);
            assert_eq!(
                slots.iter().any(|v| v["salience"].as_f64().unwrap() > 49.),
                expect
            );
            if goal == "tabel" {
                let sim = &m["imagination"]["table_review"];
                assert!(sim["if_mismatch"].as_f64() > sim["if_match"].as_f64());
            } else {
                assert_eq!(m["affect"]["concern"], 0.0);
            }
        }
    }

    #[test]
    fn full_personal_cycle_in_isolated_processes() {
        const FLAG: &str = "DAMAR_TEST_CONTINUITY";
        if let Ok(stage) = std::env::var(FLAG) {
            let epoch = cognition_v5::guard(&data_dir(), None).unwrap();
            let mut before = cognition_v5::begin_task(&data_dir(), "periksa tabel json");
            let m = before["core_v8"]["mind"].clone();
            assert!(cognition::valid(&before));
            if stage == "verify" {
                assert_eq!(m["continuity"]["waiting"], 1);
            }
            if stage == "blocked" {
                assert_eq!(m["continuity"]["missed"], 1);
                assert_eq!(
                    m["continuity"]["goal"]["objective"],
                    "resolve_contradiction"
                );
                assert_eq!(
                    before["core_v8"]["body"]["artifact_history"],
                    m["continuity"]["recent"]
                );
                assert_eq!(
                    before["core_v8"]["attention"]["selection"]["without_memory_slot"]
                        ["focus_changed"],
                    true
                );
            }
            if stage == "reset" {
                super::super::control(&json!({"op":"forget"})).unwrap();
                let after = cognition_v5::begin_task(&data_dir(), "periksa tabel json");
                assert!(after["core_v8"]["mind"]["continuity"].is_null());
                assert_ne!(after["core_v8"]["mind"]["subject"], m["subject"]);
                return;
            }
            let args = json!({"path":if stage=="train" {"source.json"}else{"target.csv"}});
            let scoped = before.clone();
            let mut out = mind::scoped_turn(&scoped, || {
                crate::execute_with_snapshot("workspace_read", &args, false, &mut before)
            });
            crate::settle_workspace("workspace_read", &args, &mut out);
            assert_eq!(out["result"]["dnoi"]["verified"], true, "{out}");
            if stage == "predict" || stage == "blocked" {
                assert_eq!(
                    out["result"]["relations"]["suggestions"][0]["candidate"], 58,
                    "{out}"
                );
            }
            suppress(&before, &args, &mut out);
            if stage == "replacement" {
                assert_eq!(m["continuity"]["goal"]["objective"], "monitor_replacement");
                assert_eq!(
                    out["result"]["relations"]["scope"], "validated_local_affine",
                    "{out}"
                );
                assert_eq!(
                    out["result"]["relations"]["suggestions"][0]["candidate"],
                    17 * 15 - 13 * (15 * 15 % 19) + 4 * (15 * 15 * 15 % 31) + 31
                );
            }
            if stage == "learn" || stage == "check1" || stage == "withdrawn" {
                assert_eq!(out["result"]["relations"]["suggestions"], json!([]));
            }
            if stage == "withdrawn" {
                assert_eq!(m["continuity"]["missed"], 2);
            }
            if stage == "blocked" {
                assert_eq!(out["result"]["relations"]["withheld"], 1);
                assert_eq!(out["result"]["relations"]["suggestions"], json!([]));
            }
            let call = json!({"name":"workspace_read","args":args,"result":out});
            autonomy::record_bound(&stage, &[call], epoch, &before).unwrap();
            return;
        }
        let root = std::env::temp_dir().join(hex_bytes(&random_bytes(16)));
        let work = root.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let rows: Vec<_> = (0..20)
            .map(|i| {
                let (a, b, c) = (i * 3 + 2, (i * 7) % 13 + 1, i * i % 17 + 3);
                json!({"a":a,"b":b,"c":c,"y":a*b+c})
            })
            .collect();
        std::fs::write(work.join("source.json"), json!(rows).to_string()).unwrap();
        for stage in [
            "train",
            "predict",
            "verify",
            "blocked",
            "learn",
            "check1",
            "check2",
            "replacement",
            "disagree",
            "withdrawn",
            "reset",
        ] {
            let fill = if stage == "verify" { "59" } else { "" };
            let data = format!(
                "left,right,extra,total\n7,12,8,92\n2,13,5,31\n3,4,6,18\n4,2,11,19\n8,7,2,{fill}\n"
            );
            let sizes = match stage {
                "learn" => Some((12, 2)),
                "check1" => Some((14, 1)),
                "check2" => Some((15, 0)),
                "replacement" | "withdrawn" => Some((15, 1)),
                "disagree" => Some((16, 0)),
                _ => None,
            };
            let data = if let Some((n, holes)) = sizes {
                let mut body = String::from("left,right,extra,total\n");
                for i in 0..n + holes {
                    let (a, b, c) = (i, i * i % 19, i * i * i % 31);
                    let total: i64 = 17 * a - 13 * b
                        + 4 * c
                        + 31
                        + if stage == "disagree" && i == 15 { 1 } else { 0 };
                    let value = if i < n {
                        total.to_string()
                    } else {
                        String::new()
                    };
                    body.push_str(&format!("{a},{b},{c},{value}\n"));
                }
                body
            } else {
                data
            };
            std::fs::write(work.join("target.csv"), &data).unwrap();
            let result=std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact","simbion::continual::continuity::tests::full_personal_cycle_in_isolated_processes","--nocapture"])
                .env("DAMAR_WORKSPACE",&work).env("DAMAR_RUST_DATA_DIR",root.join("profile"))
                .env(FLAG,stage).current_dir(&work).output().unwrap();
            assert!(
                result.status.success()
                    && String::from_utf8_lossy(&result.stdout).contains("1 passed"),
                "{stage} {}",
                String::from_utf8_lossy(&result.stderr)
            );
            assert_eq!(
                std::fs::read_to_string(work.join("target.csv")).unwrap(),
                data
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }
    fn linear(start: i64, missing: i64, offset: i64) -> Value {
        let rows: Vec<_> = (0..start + missing)
            .map(|i| {
                let a = i * 3 - 7;
                let b = i * i % 19;
                json!({"x":a,"secret":b,"expected":(i<start).then_some(17*a-13*b+offset)})
            })
            .collect();
        observation(json!(rows), false)
    }
    #[test]
    fn product_rule_survives_restart_without_a_developer_label() {
        const STAGE: &str = "DAMAR_TEST_INTERACTION_STAGE";
        if let Ok(stage) = std::env::var(STAGE) {
            let epoch = cognition_v5::guard(&data_dir(), None).unwrap();
            let mut before = cognition_v5::begin_task(&data_dir(), "periksa berkas tabel");
            let args = json!({"path":"ledger.csv"});
            let snapshot = before.clone();
            let mut out = mind::scoped_turn(&snapshot, || {
                crate::execute_with_snapshot("workspace_read", &args, false, &mut before)
            });
            crate::settle_workspace("workspace_read", &args, &mut out);
            assert_eq!(out["result"]["dnoi"]["verified"], true);
            suppress(&before, &args, &mut out);
            let r = &out["result"]["relations"];
            if stage == "apply" || stage == "transfer" {
                let i: i64 = if stage == "apply" { 16 } else { 17 };
                let z = i * i % 19;
                assert_eq!(r["scope"], "validated_local_interaction", "{r}");
                assert_eq!(
                    r["suggestions"][0]["candidate"],
                    5 * i * z - 8 * i + 11 * z + 9
                );
            } else {
                assert!(r["suggestions"][0].is_null(), "{r}");
            }
            let call = json!({"name":"workspace_read","args":args,"result":out});
            autonomy::record_bound(&stage, &[call], epoch, &before).unwrap();
            return;
        }
        let root = std::env::temp_dir().join(hex_bytes(&random_bytes(16)));
        let work = root.join("work");
        std::fs::create_dir_all(&work).unwrap();
        for (stage, n, holes) in [
            ("observe", 13, 2),
            ("later", 15, 1),
            ("check", 16, 0),
            ("apply", 16, 1),
            ("transfer", 17, 1),
            ("drift", 18, 1),
        ] {
            let mut csv = String::from("u,v,result\n");
            for i in 0..n + holes {
                let z = i * i % 19;
                let y: i64 = 5 * i * z - 8 * i + 11 * z + if stage == "drift" { 10 } else { 9 };
                let label = if i < n { y.to_string() } else { String::new() };
                csv.push_str(&format!("{i},{z},{label}\n"));
            }
            std::fs::write(work.join("ledger.csv"), &csv).unwrap();
            let output=std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact","simbion::continual::continuity::tests::product_rule_survives_restart_without_a_developer_label","--nocapture"])
                .env("DAMAR_WORKSPACE",&work).env("DAMAR_RUST_DATA_DIR",root.join("profile"))
                .env(STAGE,stage).current_dir(&work).output().unwrap();
            assert!(
                output.status.success()
                    && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
                "{stage} {}",
                String::from_utf8_lossy(&output.stderr)
            );
            assert_eq!(
                std::fs::read_to_string(work.join("ledger.csv")).unwrap(),
                csv
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    mod validation {
        include!("continuity/validation.rs");
    }

    #[test]
    fn autonomous_product_learning_without_prior_failure() {
        for seed in 1..=100i64 {
            let db = db();
            let cycle = |turn: u64, n: i64, missing: i64, bias: i64| {
                let mut expected = 0;
                let rows: Vec<_> = (0..n + missing)
                    .map(|i| {
                        let x = i - 5;
                        let z = (i * i + seed) % 23;
                        let value = x * z * (seed % 7 + 1) - 3 * x + z + bias;
                        expected = value;
                        json!({"left":x,"right":z,"total":(i<n).then_some(value)})
                    })
                    .collect();
                let mut c = observation(json!(rows), false);
                let state = frame(&db, turn);
                let args = c["args"].clone();
                suppress(&state, &args, &mut c["result"]);
                record(&db, &turn.to_string(), &[c.clone()], &state, turn).unwrap();
                (
                    c["result"]["result"]["relations"]["suggestions"][0]["candidate"].as_i64(),
                    expected,
                )
            };
            assert_eq!(cycle(1, 13, 2, seed).0, None);
            assert_eq!(cycle(2, 15, 1, seed).0, None);
            cycle(3, 16, 0, seed);
            let (guess, truth) = cycle(4, 16, 1, seed);
            assert_eq!(guess, Some(truth), "seed {seed}");
            assert_eq!(cycle(5, 17, 1, -seed).0, None);
        }
    }

    #[test]
    fn self_repair_needs_fresh_distinct_commitments() {
        let db = db();
        let cycle = |now: u64, mut c: Value| {
            let state = frame(&db, now);
            let args = c["args"].clone();
            suppress(&state, &args, &mut c["result"]);
            record(&db, &now.to_string(), &[c.clone()], &state, now).unwrap();
            c["result"]["result"]["relations"].clone()
        };
        cycle(1, proposed());
        cycle(
            2,
            observation(json!([{"x":2,"secret":7,"expected":15}]), false),
        );
        assert_eq!(cycle(3, linear(12, 3, 31))["suggestions"], json!([]));
        cycle(4, linear(15, 0, 31));
        cycle(5, linear(15, 0, 31));
        let status = || {
            read(&db, 10).unwrap()["repairs"]
                .as_object()
                .unwrap()
                .values()
                .next()
                .unwrap()
                .clone()
        };
        assert_eq!(status()["confirmed"], 3);
        assert_eq!(status()["observations"], 1);
        assert_eq!(cycle(6, linear(15, 1, 31))["suggestions"], json!([]));
        cycle(7, linear(16, 0, 31));
        assert_eq!(status()["ready"], true);
        let restored = cycle(8, linear(16, 1, 31));
        assert_eq!(restored["scope"], "validated_local_affine");
        assert_eq!(
            restored["suggestions"][0]["candidate"],
            17 * (16 * 3 - 7) - 13 * (16 * 16 % 19) + 31
        );
        assert_eq!(cycle(9, linear(17, 1, 55))["suggestions"], json!([]));
        assert_eq!(read(&db, 10).unwrap()["missed"], 2);
        assert!(read(&db, 10).unwrap()["repairs"]
            .as_object()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn replayed_training_examples_and_same_turn_are_not_new_evidence() {
        let mut trial = repair::Trial::default();
        let feed = |t: &mut repair::Trial, n, h, turn: &str| {
            t.advance("k", &linear(n, h, 7)["result"]["result"], turn)
        };
        feed(&mut trial, 15, 1, "start");
        feed(&mut trial, 12, 3, "mask");
        feed(&mut trial, 15, 0, "unmask");
        assert_eq!(trial.status().unwrap()["confirmed"], 0);
        feed(&mut trial, 15, 1, "same");
        feed(&mut trial, 16, 0, "same");
        feed(&mut trial, 16, 0, "repeat");
        assert_eq!(trial.status().unwrap()["confirmed"], 0);
        feed(&mut trial, 16, 1, "fresh");
        feed(&mut trial, 17, 0, "later");
        assert_eq!(trial.status().unwrap()["confirmed"], 1);
    }
    #[test]
    fn self_action_resets_trial() {
        let db = db();
        let before = frame(&db, 1);
        let mut c = linear(13, 0, 11);
        c["name"] = json!("workspace_write");
        for (i, obs) in [
            proposed(),
            observation(json!([{"x":2,"secret":7,"expected":15}]), false),
            linear(12, 1, 11),
            c,
            linear(13, 0, 11),
        ]
        .into_iter()
        .enumerate()
        {
            record(&db, &format!("t{i}"), &[obs], &before, i as u64 + 2).unwrap();
        }
        let state = read(&db, 10).unwrap();
        assert!(state["repairs"].as_object().unwrap().is_empty());
        assert_eq!(state["blocked"].as_array().unwrap().len(), 1);
    }
}

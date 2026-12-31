//! Workspace-scoped recall of explicitly accepted local predictions.
//! An acknowledgement selects a previous candidate; it cannot supply an answer.
use super::*;

const TTL: u64 = 3600000;
fn initialise(db: &Connection) -> Fallible<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS grid_votes(case_id TEXT PRIMARY KEY, stamp INTEGER NOT NULL, winner TEXT NOT NULL, opponents TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS grid_attempts(ticket TEXT PRIMARY KEY, case_id TEXT NOT NULL, stamp INTEGER NOT NULL, outputs TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS grid_memories(case_id TEXT PRIMARY KEY, stamp INTEGER NOT NULL, answer TEXT NOT NULL, digest TEXT NOT NULL, boot TEXT NOT NULL);")?;
    Ok(())
}
fn prune(db: &Connection, now: u64) -> Fallible<()> {
    for (table, age, cap) in [
        ("grid_attempts", TTL, 1024),
        ("grid_memories", MAX_AGE, 2048),
        ("grid_votes", MAX_AGE, 2048),
    ] {
        // A backwards clock adjustment temporarily hides newer records. Do
        // not discard them or let their timestamps defeat the insertion cap.
        db.execute(
            &format!(
                "DELETE FROM {table} WHERE stamp < ? OR rowid NOT IN
                      (SELECT rowid FROM {table} ORDER BY rowid DESC LIMIT {cap})"
            ),
            [now.saturating_sub(age)],
        )?;
    }
    Ok(())
}
fn fingerprint(task: &Value, generation: &str) -> Option<String> {
    let obj = task.as_object()?;
    if obj.len() != 2 {
        return None;
    }
    let rows = task["train"].as_array()?;
    if !(1..=12).contains(&rows.len()) {
        return None;
    }
    let mut demos = Vec::new();
    for r in rows {
        if r.as_object()?.len() != 2 {
            return None;
        }
        demos.push(
            serde_json::to_string(&(
                induction::grid(&r["input"])?,
                induction::grid(&r["output"])?,
            ))
            .ok()?,
        );
    }
    demos.sort();
    let input = induction::grid(&task["input"])?;
    Some(hash(
        serde_json::to_string(&("arc-v1", generation, demos, input))
            .ok()?
            .as_bytes(),
    ))
}
fn recall(db: &Connection, key: &str, now: u64) -> Fallible<Option<Value>> {
    let row:Option<(String,String,u64,String)>=db.query_row("SELECT answer,digest,stamp,boot FROM grid_memories WHERE case_id=? AND stamp BETWEEN ? AND ?",params![key,now.saturating_sub(MAX_AGE),now],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional()?;
    let Some((a, digest, stamp, boot)) = row else {
        return Ok(None);
    };
    if hash(format!("{key}:{a}").as_bytes()) != digest {
        return Err("INVALID_MEMORY".into());
    }
    let v: Value = serde_json::from_str(&a)?;
    if induction::grid(&v).is_none() {
        return Err("INVALID_GRID".into());
    }
    Ok(Some(
        json!({"status":"recalled","scope":"exact_grid","grants":false,"hypotheses":0,"source":"accepted_candidate","age_ms":now-stamp,"cross_process":boot!=life().0,"candidates":[{"grid":v,"origin":"recall","program":["exact_recall"]}]}),
    ))
}
// Transfer only relative preferences between competing rule families.
// No grid or input key is used when ranking a different task.
fn family(c: &Value) -> String {
    let Some(steps) = c["program"].as_array() else {
        return String::new();
    };
    if c["origin"] != "inferred" {
        return String::new();
    }
    if steps.is_empty() {
        return "palette".to_string();
    }
    steps
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join("+")
}
fn personalize(db: &Connection, r: &mut Value, now: u64) -> Fallible<()> {
    let Some(rows) = r["candidates"].as_array_mut() else {
        return Ok(());
    };
    if rows.len() < 2 {
        return Ok(());
    }
    let mut q=db.prepare("SELECT winner,opponents FROM grid_votes WHERE stamp BETWEEN ? AND ? ORDER BY rowid DESC LIMIT 256")?;
    let mut history = q.query(params![now.saturating_sub(MAX_AGE), now])?;
    let names = rows.iter().map(family).collect::<Vec<_>>();
    let mut votes = vec![0i32; names.len()];
    let mut support = 0;
    let mut recent = Vec::new();
    while let Some(v) = history.next()? {
        let winner: String = v.get(0)?;
        let Some(i) = names.iter().position(|x| x == &winner) else {
            continue;
        };
        let losers: Vec<String> = serde_json::from_str(&v.get::<_, String>(1)?)?;
        // Winning against a different runner-up is not evidence against
        // the current leader. Count direct comparisons only.
        if i != 0 && !losers.contains(&names[0]) {
            continue;
        }
        let mut matched = false;
        for (j, name) in names.iter().enumerate() {
            if losers.contains(name) {
                votes[j] -= 1;
                matched = true
            }
        }
        if matched {
            if recent.len() < 3 {
                recent.push(i)
            }
            votes[i] += 1;
            support += 1
        }
    }
    if support >= 3 {
        // A recent contradiction pauses a stale majority. Only switch
        // after three matching outcomes from distinct confirmed tasks.
        if recent.iter().any(|&i| i != recent[0]) {
            r["preference_warning"] = json!("conflicting_feedback");
            return Ok(());
        }
        let newest = recent[0];
        let best = votes.iter().copied().max().unwrap_or_default();
        let shift = votes[newest] < best;
        if newest != 0
            && (shift || (best >= 3 && votes.iter().filter(|&&v| v == best).count() == 1))
        {
            let i = newest;
            let choice = rows.remove(i);
            rows.insert(0, choice);
            r["preference"] = json!({"prior_cases":support,"before":names[0],"after":names[i],"source":"confirmed_rule_comparisons"});
        }
        if shift {
            r["shift_detected"] = json!(true);
        }
    }
    Ok(())
}
fn record(db: &mut Connection, key: &str, subject: &str, r: &Value, now: u64) -> Fallible<String> {
    let outputs = r["candidates"]
        .as_array()
        .ok_or("INVALID_PREDICTION")?
        .iter()
        .map(|v| v["grid"].clone())
        .collect::<Vec<_>>();
    if !(1..=3).contains(&outputs.len()) || outputs.iter().any(|v| induction::grid(v).is_none()) {
        return Err("INVALID_CANDIDATES".into());
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if generation(&tx)? != subject {
        return Err("STALE_SUBJECT".into());
    }
    let ticket = hex_bytes(&random_bytes(16));
    tx.execute(
        "INSERT INTO grid_attempts VALUES(?,?,?,?)",
        params![ticket,key,now,json!({"grids":outputs,"rules":r["candidates"].as_array().unwrap().iter().map(family).collect::<Vec<_>>()}).to_string()],
    )?;
    prune(&tx, now)?;
    tx.commit()?;
    Ok(ticket)
}
fn confirm(db: &mut Connection, ticket: &str, rank: u64, now: u64) -> Fallible<Value> {
    if ticket.len() != 32
        || !ticket.bytes().all(|b| b.is_ascii_hexdigit())
        || !(1..=3).contains(&rank)
    {
        return Err("INVALID_ACK".into());
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (key, outputs): (String, String) = tx.query_row(
        "SELECT case_id,outputs FROM grid_attempts WHERE ticket=? AND stamp BETWEEN ? AND ?",
        params![ticket, now.saturating_sub(TTL), now],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let a: Value = serde_json::from_str(&outputs)?;
    let grids = a.get("grids").unwrap_or(&a);
    let index = (rank - 1) as usize;
    let answer = serde_json::to_string(&induction::grid(&grids[index]).ok_or("INVALID_RANK")?)?;
    if let Some(winner) = a["rules"][index].as_str().filter(|s| !s.is_empty()) {
        let others = a["rules"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|s| !s.is_empty() && *s != winner)
            .collect::<Vec<_>>();
        if !others.is_empty() {
            tx.execute(
                "INSERT OR REPLACE INTO grid_votes VALUES(?,?,?,?)",
                params![key, now, winner, serde_json::to_string(&others)?],
            )?;
        }
    }
    let digest = hash(format!("{key}:{answer}").as_bytes());
    tx.execute(
        "INSERT OR REPLACE INTO grid_memories VALUES(?,?,?,?,?)",
        params![key, now, answer, digest, life().0],
    )?;
    tx.execute("DELETE FROM grid_attempts WHERE case_id=?", [key])?;
    prune(&tx, now)?;
    tx.commit()?;
    Ok(json!({"status":"accepted","rank":rank}))
}
pub(crate) fn predict(task: &Value) -> Option<Value> {
    let mut db = open(true).ok()?;
    initialise(&db).ok()?;
    let subject = generation(&db).ok()?;
    let key = fingerprint(task, &subject)?;
    if let Ok(Some(mut value)) = recall(&db, &key, now_ms()) {
        induction::monitor(&mut value);
        return Some(value);
    }
    let mut r = induction::solve(task, 2)?;
    personalize(&db, &mut r, now_ms()).ok();
    induction::monitor(&mut r);
    r["ticket"] = json!(record(&mut db, &key, &subject, &r, now_ms()).ok());
    Some(r)
}
pub(crate) fn accept(ticket: &str, rank: u64) -> Option<Value> {
    let mut db = open(true).ok()?;
    confirm(&mut db, ticket, rank, now_ms()).ok()
}
pub(crate) fn event(v: &Value) -> Option<Value> {
    if v.as_object()?.len() == 2 && v.get("ticket").is_some() {
        return accept(v["ticket"].as_str()?, v["rank"].as_u64()?);
    }
    predict(v)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn memory_requires_prior_prediction_and_fresh_ack() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE policy(generation TEXT);INSERT INTO policy VALUES('session')",
        )
        .unwrap();
        initialise(&db).unwrap();
        let r = json!({"candidates":[{"grid":[[2]]},{"grid":[[5]]}]});
        let t = record(&mut db, "a", "session", &r, 100).unwrap();
        assert!(recall(&db, "a", 101).unwrap().is_none());
        assert!(confirm(&mut db, &t, 3, 101).is_err());
        confirm(&mut db, &t, 2, 101).unwrap();
        assert!(confirm(&mut db, &t, 1, 102).is_err());
        assert_eq!(
            recall(&db, "a", 102).unwrap().unwrap()["candidates"][0]["grid"],
            json!([[5]])
        );
        assert!(recall(&db, "a", 102 + MAX_AGE).unwrap().is_none());
        assert!(record(&mut db, "x", "old", &r, 102).is_err());
        let t = record(&mut db, "b", "session", &r, 100).unwrap();
        assert!(recall(&db, "a", 100).unwrap().is_none());
        assert!(recall(&db, "a", 102).unwrap().is_some());
        assert!(confirm(&mut db, &t, 1, 101 + TTL).is_err());
        db.execute("UPDATE grid_memories SET answer='[[3]]'", [])
            .unwrap();
        assert!(recall(&db, "a", 103).is_err());
    }
    #[test]
    fn votes_between_alternatives_cannot_replace_an_unseen_leader() {
        let db = Connection::open_in_memory().unwrap();
        initialise(&db).unwrap();
        for i in 0..4 {
            db.execute(
                "INSERT INTO grid_votes VALUES(?,?,?,?)",
                params![i.to_string(), 100, "rotate", "[\"mirror\"]"],
            )
            .unwrap();
        }
        let mut task = json!({"candidates":[
            {"program":["crop"],"origin":"inferred"},
            {"program":["mirror"],"origin":"inferred"},
            {"program":["rotate"],"origin":"inferred"}
        ]});
        let original = task.clone();
        personalize(&db, &mut task, 110).unwrap();
        assert_eq!(task, original);
        db.execute("UPDATE grid_votes SET opponents='[\"crop\"]'", [])
            .unwrap();
        personalize(&db, &mut task, 110).unwrap();
        assert_eq!(task["candidates"][0]["program"], json!(["rotate"]));
    }
    #[test]
    fn confirmed_rules_generalize_without_reading_answers() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE policy(generation TEXT);INSERT INTO policy VALUES('s')")
            .unwrap();
        initialise(&db).unwrap();
        let mut r = json!({"candidates":[{"grid":[[1]],"program":["transpose"],"origin":"inferred"},{"grid":[[2]],"program":["mirror_x"],"origin":"inferred"}]});
        for i in 0..3 {
            let ticket = record(&mut db, &i.to_string(), "s", &r, 100 + i).unwrap();
            confirm(&mut db, &ticket, 2, 100 + i).unwrap();
        }
        db.execute("DELETE FROM grid_memories", []).unwrap();
        r["candidates"][1]["grid"] = json!([[4, 3, 2]]);
        let mut old = r.clone();
        personalize(&db, &mut r, 105).unwrap();
        assert_eq!(r["candidates"][0]["grid"], json!([[4, 3, 2]]));
        personalize(&db, &mut old, 105 + MAX_AGE).unwrap();
        assert!(old["preference"].is_null());
    }
    #[test]
    fn reversal_resists_old_majority() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE policy(generation TEXT);INSERT INTO policy VALUES('s')")
            .unwrap();
        initialise(&db).unwrap();
        let r = json!({"candidates":[{"grid":[[1]],"program":["transpose"],"origin":"inferred"},{"grid":[[2]],"program":["mirror_x"],"origin":"inferred"}]});
        for i in 0..15 {
            let t = record(&mut db, &i.to_string(), "s", &r, 100 + i).unwrap();
            confirm(&mut db, &t, if i < 12 { 2 } else { 1 }, 100 + i).unwrap();
            let mut result = r.clone();
            personalize(&db, &mut result, 120).unwrap();
            if i == 11 {
                assert_eq!(result["candidates"][0]["grid"], json!([[2]]))
            }
            if i == 12 {
                assert_eq!(result["preference_warning"], "conflicting_feedback")
            }
            if i == 14 {
                assert_eq!(result["shift_detected"], true);
                assert_eq!(result["candidates"][0]["grid"], json!([[1]]))
            }
        }
    }
    #[test]
    fn fingerprint_has_no_label_and_distinguishes_transfer() {
        let mut v = json!({"train":[{"input":[[0]],"output":[[1]]},{"input":[[2]],"output":[[3]]}],"input":[[4]]});
        let x = fingerprint(&v, "owner").unwrap();
        v["train"].as_array_mut().unwrap().reverse();
        assert_eq!(fingerprint(&v, "owner").unwrap(), x);
        assert_ne!(fingerprint(&v, "new").unwrap(), x);
        v["input"] = json!([[5]]);
        assert_ne!(fingerprint(&v, "owner").unwrap(), x);
        v["output"] = json!([[6]]);
        assert!(fingerprint(&v, "owner").is_none());
    }
}

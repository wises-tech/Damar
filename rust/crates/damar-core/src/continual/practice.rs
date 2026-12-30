//! Automatic, deterministic exercises. Only internally generated training examples
//! enter the temporary catalogue. No tool calls, user documents or live UI.
use super::*;
use autonomy::DAY;
const DAYS: [u64; 4] = [0, 1, 7, 30];
const TRACKS: [&str; 2] = ["panel", "subtitle"];

fn snapshot(seed: u64) -> Value {
    let mut expected = Vec::new();
    let mut observed = Vec::new();
    for i in 0..36 {
        let id = format!("ticket-{seed}-{i}");
        expected.push(json!({"id":id,"selected":i<12,"enabled":true}));
        observed.push(json!({"id":id,"selected":i<seed%12,"enabled":true}));
    }
    observed.rotate_left((seed % 36) as usize);
    if seed % 2 == 1 {
        observed.reverse();
    }
    json!({"app":"panel-nusa","schema":1,"revision":seed,"expected_revision":seed,"focused":true,
        "expected":expected,"observed":observed})
}
fn train(db: &Connection, track: &str) -> Fallible<Value> {
    if track == "panel" {
        let demos: Vec<_> = (0..7)
            .map(|i| {
                let before = snapshot(i);
                json!({"source":format!("lab-{i}"),"before":before,
                "after":if i<5{&before["expected"]}else{&before["observed"]}})
            })
            .collect();
        panel::run(
            db,
            "panel.train",
            &json!({"authorized":true,"split":"development","demos":demos}),
            "lab",
        )
    } else {
        let text = "1\n00:00:00,000 --> 00:00:01,000\nA\n\n2\n00:00:02,000 --> 00:00:03,000\nB";
        witness::recipe(
            db,
            "subtitle.train",
            &json!({"authorized":true,"split":"development","source":"lab",
            "before":text,"after":text.replace(",000",",350")}),
            "lab",
        )
    }
}
fn exercise(db: &Connection, track: &str, seed: u64) -> Fallible<bool> {
    if track == "panel" {
        let mut sample = snapshot(seed);
        let plan = panel::run(
            db,
            "panel.shadow",
            &json!({"version":1,"snapshot":sample}),
            "lab",
        )?;
        let mut expected: Vec<_> = (seed % 12..12)
            .map(|i| format!("ticket-{seed}-{i}"))
            .collect();
        expected.sort();
        if plan["would_select"] != json!(expected)
            || plan["dispatched"] != false
            || plan["export"] != false
        {
            return Ok(false);
        }
        match seed % 4 {
            0 => sample["focused"] = json!(false),
            1 => sample["revision"] = json!(seed + 1),
            2 => sample["observed"][0]["id"] = json!("impostor"),
            _ => sample["observed"][0]["enabled"] = json!(false),
        }
        let negative = panel::run(
            db,
            "panel.shadow",
            &json!({"version":1,"snapshot":sample}),
            "lab",
        );
        Ok(
            matches!(negative,Err(e) if matches!(e.to_string().as_str(),"STALE_OR_OUT_OF_SCOPE"|"INCOMPLETE_INVENTORY"|"AMBIGUOUS_CONTROL")),
        )
    } else {
        let m = seed % 58;
        let s = seed % 60;
        let input = format!(
            "1\n00:{m:02}:59,850 --> 00:{:02}:{s:02},550\nCue {seed} 🌏",
            m + 1
        );
        let expected = format!(
            "1\n00:{:02}:00,200 --> 00:{:02}:{s:02},900\nCue {seed} 🌏",
            m + 1,
            m + 1
        );
        let plan = witness::recipe(
            db,
            "subtitle.shadow",
            &json!({"version":1,"target":input}),
            "lab",
        )?;
        let check = witness::check(
            "subtitle.check",
            &json!({"before":input,"after":expected.replace("Cue","Changed"),"shift_ms":350}),
        )?;
        Ok(plan["preview"] == expected
            && plan["dispatched"] == false
            && check["label"] == "contradicted")
    }
}

fn evaluate(track: &str, seed: u64, frozen: Option<&str>) -> Fallible<(bool, String)> {
    let lab = Connection::open_in_memory()?;
    lab.execute_batch(include_str!("schema.sql"))?;
    lab.execute_batch("INSERT INTO policy VALUES('lab','lab',1)")?;
    let recipe = if let Some(body) = frozen {
        let old: Value = serde_json::from_str(body)?;
        let id = field(&old, "skill_id")?;
        let ids = serde_json::from_value(old["source_ids"].clone())?;
        skills::register(&lab, id, "lab", ids, old.clone())?
    } else {
        train(&lab, track)?
    };
    let mut frozen_body = recipe;
    frozen_body
        .as_object_mut()
        .ok_or("INVALID_RECIPE")?
        .remove("expires_at");
    for i in 0..8 {
        if !exercise(&lab, track, seed + i)? {
            return Ok((false, frozen_body.to_string()));
        }
    }
    Ok((true, frozen_body.to_string()))
}

pub(super) fn tick(tx: &Connection, now: u64) -> Fallible<()> {
    for track in TRACKS {
        tx.execute("INSERT OR IGNORE INTO retention(track,started,next_due,stage,failures) VALUES(?,?,?,0,0)",params![track,now,now])?;
    }
    let due = tx
        .query_row(
            "SELECT track,started,stage,recipe FROM retention WHERE next_due<=?
        ORDER BY next_due,track LIMIT 1",
            [now],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, u64>(1)?,
                    r.get::<_, usize>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((track, mut start, mut stage, mut recipe)) = due else {
        return Ok(());
    };
    if !TRACKS.contains(&track.as_str()) {
        return Err("UNKNOWN_TRACK".into());
    }
    if stage >= DAYS.len() {
        start = now;
        stage = 0;
        recipe = None;
    }
    let seed = 100 + start % 1_000_000 + stage as u64 * 100;
    let (passed, body) = match evaluate(&track, seed, recipe.as_deref()) {
        Ok((passed, s)) => (passed, Some(s)),
        Err(_) => (false, recipe),
    };
    let next = if passed {
        stage += 1;
        if stage == DAYS.len() {
            now + DAY
        } else {
            now + (DAYS[stage] - DAYS[stage - 1]) * DAY
        }
    } else {
        now + DAY
    };
    let result =
        json!({"at":now,"seed":seed,"passed":passed,"scope":"synthetic_only","planned_pairs":8});
    tx.execute("UPDATE retention SET started=?,next_due=?,stage=?,failures=failures+?,last_result=?,recipe=? WHERE track=?",
        params![start,next,stage,!passed,result.to_string(),body,track])?;
    Ok(())
}
pub(super) fn summary(tx: &Connection) -> Fallible<Vec<Value>> {
    let mut stmt = tx.prepare(
        "SELECT track,started,next_due,stage,failures,last_result FROM retention ORDER BY track",
    )?;
    let rows=stmt.query_map([],|r|{
        let result=r.get::<_,Option<String>>(5)?.and_then(|s|serde_json::from_str::<Value>(&s).ok());
        Ok(json!({"track":r.get::<_,String>(0)?,"started":r.get::<_,u64>(1)?,"next_due":r.get::<_,u64>(2)?,
            "stage":r.get::<_,u64>(3)?,"failures":r.get::<_,u64>(4)?,"last":result,"days":DAYS}))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

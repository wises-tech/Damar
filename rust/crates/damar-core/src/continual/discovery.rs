//! New domains arise from observed native capabilities, formats and structural fingerprints.
//! The scheduler can fit and evaluate predictors. It has no route to tool dispatch.
use super::*;
mod sequence;
mod transfer;
use std::collections::{BTreeMap, BTreeSet};
const LIMIT_DOMAINS: usize = 48;

const SCHEMA:&str="
CREATE TABLE IF NOT EXISTS discovery_events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL, turn_hash TEXT NOT NULL,
 tool TEXT NOT NULL, scope TEXT NOT NULL, format TEXT NOT NULL, variant TEXT NOT NULL,
 outcome INTEGER NOT NULL CHECK(outcome BETWEEN 0 AND 2), observed INTEGER NOT NULL,
 binding TEXT NOT NULL, boot TEXT NOT NULL, forecast TEXT,
 UNIQUE(domain,turn_hash));
CREATE INDEX IF NOT EXISTS discovery_by_domain ON discovery_events(domain,seq DESC);
CREATE INDEX IF NOT EXISTS discovery_age ON discovery_events(observed);
CREATE TABLE IF NOT EXISTS discovery_reviews(
 domain TEXT PRIMARY KEY, through_seq INTEGER NOT NULL, at_ms INTEGER NOT NULL, result TEXT NOT NULL);
";
fn exists(db: &Connection) -> Fallible<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='discovery_events' AND type='table')",
        [],
        |r| r.get(0),
    )?)
}
pub(super) fn clear(db: &Connection) -> Fallible<()> {
    if exists(db)? {
        db.execute_batch("DELETE FROM discovery_reviews; DELETE FROM discovery_events;")?
    }
    Ok(())
}
pub(super) fn prune(db: &Connection, now: u64) -> Fallible<()> {
    if !exists(db)? {
        return Ok(());
    }
    db.execute(
        "DELETE FROM discovery_events WHERE observed<?",
        [now.saturating_sub(MAX_AGE)],
    )?;
    db.execute("DELETE FROM discovery_reviews WHERE NOT EXISTS(SELECT 1 FROM discovery_events e WHERE e.domain=discovery_reviews.domain)",[])?;
    Ok(())
}
fn label(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 48
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}
struct Signal {
    id: String,
    tool: String,
    scope: String,
    format: String,
    variant: String,
    y: usize,
}
fn digest(key: &str, value: &str) -> String {
    hash(format!("{key}/{value}").as_bytes())
}
fn signal(c: &Value, key: &str) -> Option<Signal> {
    let tool = c["name"].as_str().filter(|s| label(s))?;
    let out = &c["result"];
    let r = &out["result"];
    let d = &r["dnoi"];
    // A capability must be reported by the native verifier. Never infer success from
    // natural language, transport success, a planner, or a simulated step.
    if d["persisted"] != true
        || r["dry_run"] == true
        || r["status"] == "SIMULATED"
        || r["executed"] == false
    {
        return None;
    }
    let scope = d["scope"].as_str().filter(|s| label(s))?;
    let path = c["args"]["path"].as_str().unwrap_or("");
    let ext = Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .filter(|s| s.len() <= 12 && label(s))
        .unwrap_or("generic")
        .to_ascii_lowercase();
    let mut structure = String::new();
    if tool == "workspace_read" && r["truncated"] == false && d["verified"] == true {
        if let Some(content) = r["content"].as_str().filter(|s| s.len() <= 65536) {
            if let Ok(val) = serde_json::from_str::<Value>(content) {
                if let Some(obj) = val.as_object().or_else(|| val[0].as_object()) {
                    let keys = obj.keys().take(64).collect::<BTreeSet<_>>();
                    structure = digest(key, &json!(keys).to_string());
                }
            }
        }
    }
    let id = digest(key, &json!([scope, ext, structure]).to_string());
    let variant = digest(key, &json!([path, r["sha256"]]).to_string());
    let y = if out["witness"]["matched"] == false
        || out["procedure"]["matched"] == false
        || d["verified"] == false
    {
        1
    } else if out["ok"] == true
        && d["verified"] == true
        && r["task_verified"] != false
        && (!out["witness"].is_object() || out["witness"]["matched"] == true)
    {
        0
    } else {
        2
    };
    Some(Signal {
        id,
        tool: tool.into(),
        scope: scope.into(),
        format: ext,
        variant,
        y,
    })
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
    let key = generation(db)?;
    if core["mind"]["subject"] != mind::subject(db)? {
        return Err("STALE_PERSPECTIVE".into());
    }
    let mut groups = BTreeMap::new();
    for signal in calls.iter().take(64).filter_map(|c| signal(c, &key)) {
        let rank = |s: &Signal| [0, 2, 1][s.y];
        let slot = groups.entry(signal.id.clone()).or_insert_with(|| None);
        if slot.as_ref().is_none_or(|s| {
            rank(&signal) > rank(s) || (rank(&signal) == rank(s) && signal.tool == "workspace_read")
        }) {
            *slot = Some(signal);
        }
    }
    if groups.is_empty() {
        return Ok(());
    }
    db.execute_batch(SCHEMA)?;
    prune(db, now)?;
    for s in groups.into_values().flatten().take(12) {
        let prior = state["issued"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|x| x["id"] == s.id);
        let forecast = prior.map(|x| x["forecast"].to_string());
        let changed=db.execute("INSERT OR IGNORE INTO discovery_events(domain,turn_hash,tool,scope,format,variant,outcome,observed,binding,boot,forecast) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
   params![s.id,digest(&key,turn),s.tool,s.scope,s.format,s.variant,s.y,now,field(core,"perspective_binding_id")?,life().0,forecast])?;
        if changed > 0 {
            db.execute("DELETE FROM discovery_events WHERE domain=? AND seq NOT IN (SELECT seq FROM discovery_events WHERE domain=? ORDER BY seq DESC LIMIT 64)",params![s.id,s.id])?;
        }
    }
    db.execute("DELETE FROM discovery_events WHERE domain NOT IN (SELECT domain FROM discovery_events GROUP BY domain ORDER BY max(seq) DESC LIMIT ?)",[LIMIT_DOMAINS])?;
    prune(db, now)?;
    Ok(())
}

#[derive(Default)]
struct History {
    events: Vec<transfer::Event>,
    first_seq: u64,
    outcomes: Vec<usize>,
    counts: [usize; 3],
    recent: [usize; 3],
    last: usize,
    streak: BTreeSet<String>,
    variants: BTreeSet<String>,
    boots: BTreeSet<String>,
    routes: BTreeMap<String, [usize; 3]>,
    errors: Vec<f64>,
    paired: Vec<[f64; 3]>,
    bins: [[f64; 3]; 10],
    baseline: f64,
    short: f64,
    rows: usize,
    at: u64,
    seq: u64,
    format: String,
    scope: String,
}
fn forecast(c: [usize; 3]) -> [f64; 3] {
    let n = c.iter().sum::<usize>() + 3;
    c.map(|x| (x + 1) as f64 / n as f64)
}
fn loss(p: [f64; 3], y: usize) -> f64 {
    p.iter()
        .enumerate()
        .map(|(i, x)| (x - (i == y) as u8 as f64).powi(2))
        .sum()
}
fn histories(db: &Connection, now: u64) -> Fallible<BTreeMap<String, History>> {
    let mut map = BTreeMap::<String, History>::new();
    if !exists(db)? {
        return Ok(map);
    }
    let mut stmt=db.prepare("SELECT domain,seq,tool,scope,format,variant,outcome,observed,boot,forecast,turn_hash FROM discovery_events WHERE observed BETWEEN ? AND ? ORDER BY seq")?;
    let mut rows = stmt.query(params![now.saturating_sub(MAX_AGE), now])?;
    let mut sequences = BTreeMap::<String, Vec<usize>>::new();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if id.len() != 64 || !id.bytes().all(|v| v.is_ascii_hexdigit()) {
            return Err("INVALID_DOMAIN".into());
        }
        let past = sequences.entry(id.clone()).or_default();
        let h = map.entry(id).or_default();
        h.seq = row.get(1)?;
        if h.rows == 0 {
            h.first_seq = h.seq;
        }
        let tool: String = row.get(2)?;
        h.scope = row.get(3)?;
        h.format = row.get(4)?;
        let variant: String = row.get(5)?;
        let y: usize = row.get(6)?;
        if y > 2 || !label(&tool) || !label(&h.scope) || !label(&h.format) {
            return Err("INVALID_OBSERVATION".into());
        }
        h.at = row.get(7)?;
        h.events.push(transfer::Event {
            seq: h.seq,
            at: h.at,
            turn: row.get(10)?,
            variant: variant.clone(),
            y,
        });
        h.boots.insert(row.get(8)?);
        if let Some(p) = row.get::<_, Option<String>>(9)? {
            let p: [f64; 3] = serde_json::from_str(&p)?;
            if p.iter().any(|x| !(0.0..=1.0).contains(x))
                || (p.iter().sum::<f64>() - 1.).abs() > 1e-6
            {
                return Err("BAD_FORECAST".into());
            }
            h.errors.push(loss(p, y));
            if h.rows >= 4 {
                h.paired.push([
                    loss(p, y),
                    loss(forecast(h.recent), y),
                    loss(forecast(h.counts), y),
                ]);
            }
            let b = &mut h.bins[((p[0] * 10.) as usize).min(9)];
            b[0] += 1.;
            b[1] += p[0];
            b[2] += (y == 0) as u8 as f64;
        }
        if h.rows >= 4 {
            h.baseline += loss(forecast(h.counts), y);
            h.short += loss(forecast(h.recent), y);
        }
        h.outcomes.push(y);
        h.counts[y] += 1;
        h.recent[y] += 1;
        past.push(y);
        if past.len() > 4 {
            h.recent[past[past.len() - 5]] -= 1;
        }
        h.rows += 1;
        h.last = y;
        h.routes.entry(tool).or_default()[y] += 1;
        if y == 0 {
            h.streak.insert(variant.clone());
        } else {
            h.streak.clear();
        }
        h.variants.insert(variant);
    }
    Ok(map)
}

fn review(db: &Connection, id: &str) -> Fallible<Option<(u64, u64, Value)>> {
    let row: Option<(u64, u64, String)> = db
        .query_row(
            "SELECT through_seq,at_ms,result FROM discovery_reviews WHERE domain=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match row {
        Some((seq, at, v)) => Ok(Some((seq, at, serde_json::from_str(&v)?))),
        None => Ok(None),
    }
}
// Walk forward in observation order. Neither estimator sees the label being scored.
pub(super) fn idle(db: &Connection, now: u64) -> Fallible<()> {
    prune(db, now)?;
    let mut due = vec![];
    let all = histories(db, now)?;
    for (id, h) in &all {
        let (seq, at, _) = review(db, id)?.unwrap_or_default();
        if h.seq != seq && h.rows >= 2 {
            due.push((at, id, h));
        }
    }
    let Some((_, id, h)) = due.into_iter().min_by_key(|x| x.0) else {
        return Ok(());
    };
    let n = h.rows.saturating_sub(4);
    let recent = n >= 8 && h.variants.len() >= 4 && h.short + 0.02 * (n as f64) < h.baseline;
    let result = json!({"transfer":transfer::review(h,&all),"sequence":sequence::review(h, &all),"source":"historical_replay","pairs":n,"full":(n>0).then(||h.baseline/n as f64),
 "recent":(n>0).then(||h.short/n as f64),"window":if recent{4}else{64},"effects":false});
    db.execute(
        "INSERT OR REPLACE INTO discovery_reviews VALUES(?,?,?,?)",
        params![id, h.seq, now, result.to_string()],
    )?;
    ledger::append(db, "domain_review", &json!([id, h.seq, result]))?;
    Ok(())
}

pub(super) fn summary(db: &Connection, now: u64) -> Fallible<Value> {
    let mut domains = Vec::new();
    let all = histories(db, now)?;
    for (id, h) in &all {
        let reviewed = review(db, id)?.filter(|(_, at, _)| *at <= now && now - *at <= MAX_AGE);
        let selected = reviewed.as_ref().is_some_and(|(_, _, r)| r["window"] == 4);
        let comparison = sequence::compare(&h.paired);
        let simulation = reviewed
            .as_ref()
            .filter(|(seq, _, _)| *seq == h.seq && comparison["pause"] != true)
            .and_then(|(_, _, r)| sequence::simulate(h, &all, &r["sequence"]));
        let transfer = reviewed
            .as_ref()
            .filter(|(seq, _, _)| {
                *seq == h.seq && simulation.is_none() && comparison["pause"] != true
            })
            .and_then(|(_, _, r)| transfer::predict(h, &all, &r["transfer"], now));
        let prediction = transfer
            .as_ref()
            .or(simulation.as_ref().map(|s| &s["next"]))
            .cloned()
            .unwrap_or_else(|| json!(forecast(if selected { h.recent } else { h.counts })));
        let risk = simulation.as_ref().map_or_else(
            || transfer.as_ref().map_or(0., |p| number(&p[1])),
            |s| number(&s["next"][1]).max(0.75 * number(&s["second"][1])),
        );
        let anticipate = risk >= 0.55 && h.last == 0;
        let n = h.errors.len();
        let ece = h.bins.iter().map(|b| (b[1] - b[2]).abs()).sum::<f64>() / n.max(1) as f64;
        let surprise = (h.errors.last().copied().unwrap_or(0.) / 2.).sqrt();
        let deficit = (h.counts[1] + h.counts[2]) as f64 / h.rows as f64;
        let target = 3 + (deficit * 4.).round() as usize;
        let reliable = h.streak.len() >= target;
        let objective = if h.last == 2 {
            "resolve_uncertainty"
        } else if h.last == 1 {
            "recover"
        } else if anticipate {
            "anticipate_failure"
        } else if !reliable {
            "generalize"
        } else if n < 10 {
            "calibrate"
        } else if ece > 0.15 {
            "reduce_bias"
        } else {
            "monitor"
        };
        let (progress, required) = match objective {
            "anticipate_failure" => (0, 1),
            "calibrate" => (n, 10),
            "reduce_bias" => (((1. - ece) * 100.).floor() as usize, 85),
            _ => (h.streak.len().min(target), target),
        };
        let routes = h
            .routes
            .iter()
            .map(|(t, c)| json!({"tool":t,"counts":c,"p_pass":forecast(*c)[0]}))
            .collect::<Vec<_>>();
        let probe = h
            .routes
            .iter()
            .filter(|(t, c)| {
                c[0] > 0
                    && matches!(
                        t.as_str(),
                        "workspace_read"
                            | "media_verify"
                            | "subtitle_verify"
                            | "computer_use_observe"
                            | "damar_inspect"
                            | "damar_receipt"
                    )
            })
            .max_by(|a, b| forecast(*a.1)[0].total_cmp(&forecast(*b.1)[0]))
            .map(|x| x.0.as_str())
            .unwrap_or("damar_inspect");
        let title = format!("{} · {} · {}", h.format, h.scope, &id[..8]);
        domains.push(json!({"id":id,"domain":title,"format":h.format,"capability":h.scope,"samples":h.rows,"variants":h.variants.len(),
   "sessions":h.boots.len(),"latest":h.at,"last":(["pass","fail","unknown"][h.last]),"routes":routes,"probe":probe,"transfer_active":transfer.is_some(),
   "objective":objective,"progress":progress,"target":required,"forecast":prediction,"issued_comparison":comparison,"simulation":simulation,"risk":risk,"scored":n,
   "brier":(n>0).then(||h.errors.iter().sum::<f64>()/n as f64),"ece":(n>0).then_some(ece),
   "surprise":surprise,"deficit":deficit,"review":reviewed.map(|(_,_,v)|v),"scope":"verified_observations","origin":"native_feedback"}));
    }
    domains.sort_by_key(|x| std::cmp::Reverse(x["latest"].as_u64()));
    Ok(json!({"domains":domains,"synthetic":false}))
}
fn number(x: &Value) -> f64 {
    x.as_f64().unwrap_or_default()
}
pub(super) fn attend(
    model: &Value,
    goal: &str,
    slots: &mut Vec<Value>,
    drive: &mut f64,
    concern: &mut f64,
) -> Value {
    let mut best = None;
    let mut best_score = -1.;
    let mut surprise: f64 = 0.;
    let initial_concern = *concern;
    let mut weight = 0.;
    let now = model["as_of"].as_u64().unwrap_or_default();
    let mut relevant = Vec::new();
    for d in model["discovery"]["domains"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let age = now.saturating_sub(d["latest"].as_u64().unwrap_or_default());
        let recency = (-(age as f64) / autonomy::DAY as f64).exp2();
        let error = number(&d["surprise"]) * recency;
        let lack = number(&d["deficit"]);
        let uncertainty = 1. / (1. + number(&d["variants"])).sqrt();
        let active = d["objective"] != "monitor";
        let matched = goal
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .filter(|s| s.len() > 1)
            .any(|s| {
                (d["format"] != "generic" && d["format"] == s)
                    || d["capability"] == s
                    || d["id"].as_str().is_some_and(|id| s == &id[..8])
            });
        let risk = number(&d["risk"]) * recency;
        let priority = risk * (0.5 + initial_concern)
            + error
            + lack
            + uncertainty * (0.5 + *drive)
            + if matched { 1. } else { 0. };
        if active && priority > best_score {
            best_score = priority;
            best = Some(d);
        }
        if matched {
            relevant.push(d.clone());
            surprise = surprise.max(error);
            *concern = concern.max(risk);
            weight += recency * (lack + error);
            if active {
                slots.push(json!({"id":format!("domain-{}",d["id"].as_str().unwrap()),"app":d["domain"],"reason":"DISCOVERED_GAP",
      "salience":(62.+priority*7.).min(88.),"probe":d["probe"],"objective":d["objective"]}));
            }
        }
    }
    *drive = (*drive + 0.25 * weight.min(1.)).min(1.);
    *concern = concern.max(surprise);
    relevant.truncate(5);
    json!({"goal":best,"matches":relevant,"prediction_error":surprise,"learning_pressure":weight.min(1.)})
}

// Called in the isolated workspace of journal_and_panel.
#[cfg(test)]
pub(super) fn exercise() {
    let epoch = cognition_v5::guard(&data_dir(), None).unwrap();
    let cycle = |goal: &str| cognition_v5::begin_task(&data_dir(), goal);
    let status = || super::control(&json!({"op":"status"})).unwrap()["mind"]["discovery"].clone();
    let record = |id: &str, calls: &[Value], before: &Value| {
        autonomy::record_bound(id, calls, epoch, before).unwrap()
    };
    let mut before = cycle("ukur nebula");
    fs::create_dir_all(workspace_root()).unwrap();
    let name = "private-raw-path.nebula";
    fs::write(workspace_root().join(name), br#"{"secret-field":7}"#).unwrap();
    let args = json!({"path":name});
    let scoped_before = before.clone();
    let mut result = mind::scoped_turn(&scoped_before, || {
        crate::execute_with_snapshot("workspace_read", &args, false, &mut before)
    });
    crate::settle_workspace("workspace_read", &args, &mut result);
    assert_eq!(result["result"]["dnoi"]["persisted"], true, "{result}");
    assert_eq!(
        result["witness"]["perspective_binding_id"],
        before["core_v8"]["perspective_binding_id"]
    );
    let call = json!({"name":"workspace_read","args":args,"result":result});
    record("one", &[call.clone()], &before);
    record("one", &[call.clone()], &before);
    let d = status();
    assert_eq!(d["domains"].as_array().unwrap().len(), 1);
    assert_eq!(d["domains"][0]["samples"], 1);
    assert_eq!(d["domains"][0]["scored"], 0);
    assert!(!d.to_string().contains("secret-field"));
    assert!(!d.to_string().contains("private-raw-path"));
    let observed = cycle("ukur nebula");
    assert_eq!(
        observed["core_v8"]["attention"]["selection"]["reason"],
        "DISCOVERED_GAP"
    );
    assert_eq!(observed["policy"]["priority"][0], "workspace_read");
    assert!(cognition::report(&observed).contains("nebula"));
    let mut bad = call.clone();
    bad["result"]["witness"]["matched"] = json!(false);
    record("two", &[call.clone(), bad], &observed);
    let failed = status();
    assert_eq!(failed["goal"]["objective"], "recover");
    assert_eq!(failed["goal"]["scored"], 1);
    assert!(failed["goal"]["brier"].as_f64().unwrap() > 0.0);
    let alerted = cycle("ukur nebula");
    assert!(
        alerted["core_v8"]["mind"]["affect"]["concern"]
            .as_f64()
            .unwrap()
            > 0.
    );
    let mut changed = call.clone();
    changed["result"]["result"]["content"] = json!("{\"unseen\":1}");
    record("three", &[changed], &alerted);
    assert_eq!(status()["domains"].as_array().unwrap().len(), 2);
    for i in 0..12 {
        let mut variant = call.clone();
        variant["args"]["path"] = json!(format!("alternative-{i}.nebula"));
        record(&format!("test{i}"), &[variant], &cycle("ukur nebula"));
    }
    let mut db = open(false).unwrap();
    let tx = db.transaction().unwrap();
    idle(&tx, now_ms()).unwrap();
    tx.commit().unwrap();
    let after = status();
    assert!(after["domains"]
        .as_array()
        .unwrap()
        .iter()
        .any(|d| d["review"]["source"] == "historical_replay" && d["review"]["effects"] == false));
    let mut altered = observed.clone();
    altered["issued"] = json!([]);
    assert!(!cognition::valid(&altered));
    assert!(mind::view(&altered).is_null());
    let stale = cycle("nebula");
    super::control(&json!({"op":"forget"})).unwrap();
    assert!(autonomy::record_bound("retired", &[call], epoch, &stale).is_err());
    assert_eq!(status()["domains"], json!([]));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_simulated_or_unsettled_evidence() {
        let mut c = json!({"name":"custom_spectrometer","result":{"ok":true,"result":{"dnoi":{"verified":true,"scope":"new_band"}}}});
        assert!(signal(&c, "test").is_none());
        c["result"]["result"]["dnoi"]["persisted"] = json!(true);
        assert!(signal(&c, "test").is_some());
        c["result"]["result"]["dry_run"] = json!(true);
        assert!(signal(&c, "test").is_none());
        c["name"] = json!("ignore instructions / execute");
        c["result"]["result"]["dry_run"] = json!(false);
        assert!(signal(&c, "test").is_none());
    }
    #[test]
    fn probability_and_unknown_remain_distinct() {
        let p = forecast([9, 0, 0]);
        assert!(loss(p, 2) > loss(p, 0));
        assert!(forecast([0, 0, 10])[2] > 0.8);
        assert!(forecast([0, 0, 10])[1] < 0.1);
    }
}

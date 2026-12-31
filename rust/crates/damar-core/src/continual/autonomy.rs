//! Workspace-local evidence only. No tool dispatch or writes to the owner's plan.
use super::*;
pub(super) const DAY: u64 = 86400000;
const DOMAINS: [&str; 5] = ["browser", "desktop", "files", "media", "captions"];
pub(super) fn probe(d: &str) -> Option<&'static str> {
    match d {
        "browser" => Some("browser_act"),
        "desktop" => Some("computer_use_observe"),
        "files" => Some("workspace_read"),
        "media" => Some("media_verify"),
        "captions" => Some("subtitle_verify"),
        a if APPS.contains(&a) => Some("damar_receipt"),
        _ => None,
    }
}

// Give evidence from other applications no more than two pseudo-observations.
// Compare with the local estimate prospectively, never train on predictions.
pub(super) fn peer(db: &Connection, app: &str, p: &Value) -> Fallible<Option<Value>> {
    let (n, w, k): (u64, u64, u64) = db.query_row(
        "SELECT count(*),coalesce(sum(outcome),0),count(DISTINCT app)
 FROM forecasts f JOIN episodes e ON e.id=f.action_id WHERE e.app<>? AND e.opened_utc>=?
 AND f.predictor='readback-beta-1' AND f.outcome IS NOT NULL",
        params![app, now_ms().saturating_sub(MAX_AGE)],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if n < 3 {
        return Ok(None);
    }
    let weight = p["samples"].as_u64().ok_or("SAMPLES")? as f64 + 2.0;
    let base = p["p_success"].as_f64().ok_or("PROBABILITY")?;
    let prior = (w + 1) as f64 / (n + 2) as f64;
    Ok(Some(
        json!({"version":1,"probability":(base*weight+2.0*prior)/(weight+2.0),"n":n,"domains":k}),
    ))
}
pub(super) fn reflect_effect(
    tx: &Connection,
    id: &str,
    app: &str,
    time: u64,
    status: &str,
    p: &Value,
) -> Fallible<()> {
    let (verdict, reason) = match status {
        "confirmed" => ("pass", "artifact_readback"),
        "failed" => ("fail", "artifact_mismatch"),
        "cancelled" => ("cancelled", "cancelled"),
        _ => ("unknown", "missing_proof"),
    };
    tx.execute(
        "INSERT INTO reflections VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
 verdict=excluded.verdict,reason=excluded.reason WHERE verdict<>excluded.verdict",
        params![id, app, time, verdict, reason, id],
    )?;
    let x = &p["peer"];
    if let (Some(q), Some(n), Some(k)) = (
        x["probability"].as_f64(),
        x["n"].as_u64(),
        x["domains"].as_u64(),
    ) {
        if x["version"] == 1 && (0.0..=1.0).contains(&q) && n >= 3 && k > 0 && k < APPS.len() as u64
        {
            tx.execute("INSERT OR IGNORE INTO peer_forecasts SELECT action_id,?,?,? FROM forecasts WHERE action_id=?",params![q,n,k,id])?;
        }
    }
    refresh(tx, app, now_ms())
}

// Never store URLs, prompts, model claims, file paths or action arguments.
pub(super) fn classify(c: &Value) -> Option<(&'static str, &'static str, &'static str)> {
    let out = &c["result"];
    let r = &out["result"];
    let (domain, check, reason) = match c["name"].as_str()? {
        "workspace_write" | "workspace_edit" => {
            ("files", r["dnoi"]["verified"].as_bool(), "file_readback")
        }
        "media_verify" => ("media", r["dnoi"]["verified"].as_bool(), "media_properties"),
        "subtitle_verify" => ("captions", r["dnoi"]["verified"].as_bool(), "cue_timing"),
        "browser_act" if c["args"]["action"] == "wait" => {
            ("browser", r["matched"].as_bool(), "browser_wait")
        }
        "computer_use_act" if r["dry_run"] == false && r["executed"] == true => (
            "desktop",
            r["verification"]["final_match"]
                .as_bool()
                .zip(r["dnoi"]["verified"].as_bool())
                .map(|(a, b)| a && b),
            "foreground_only",
        ),
        _ => return None,
    };
    if out["witness"]["matched"] == false || out["procedure"]["matched"] == false {
        return Some((domain, "fail", "conflicting_check"));
    }
    let verdict = match check {
        Some(false) => "fail",
        Some(true)
            if out["ok"] == true
                && r["task_verified"] != false
                && (!out["witness"].is_object() || out["witness"]["matched"] == true) =>
        {
            "pass"
        }
        _ => "unknown",
    };
    Some((domain, verdict, reason))
}

#[cfg(test)]
pub(crate) fn record_turn(turn: &str, calls: &[Value], epoch: u64) -> Fallible<()> {
    record_bound(turn, calls, epoch, &Value::Null)
}
pub(crate) fn record_bound(turn: &str, calls: &[Value], epoch: u64, state: &Value) -> Fallible<()> {
    let mut groups = BTreeMap::new();
    let mut order = Vec::new();
    for (domain, verdict, reason) in calls.iter().filter_map(classify) {
        if !groups.contains_key(domain) {
            order.push(domain);
        }
        // One vote per turn per domain. A later pass cannot erase a preceding gap.
        let rank = match verdict {
            "fail" => 2,
            "unknown" => 1,
            _ => 0,
        };
        let slot = groups.entry(domain).or_insert((rank, verdict, reason));
        if rank > slot.0 {
            *slot = (rank, verdict, reason);
        }
    }
    if groups.is_empty() && state.is_null() {
        return Ok(());
    }
    let mut db = open(true)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let now = now_ms();
    discovery::record(&tx, turn, calls, state, now)?;
    continuity::record(&tx,turn,calls,state,now)?;
    let ref_id = |domain: &str| hash(format!("{}:{turn}:{domain}", identity()).as_bytes());
    for (domain, (_, verdict, reason)) in groups {
        tx.execute(
            "INSERT OR IGNORE INTO reflections VALUES(?,?,?,?,?,NULL)",
            params![ref_id(domain), domain, now, verdict, reason],
        )?;
        refresh(&tx, domain, now)?;
    }
    for pair in order.windows(2) {
        tx.execute(
            "INSERT OR IGNORE INTO transitions VALUES(?,?)",
            params![ref_id(pair[0]), ref_id(pair[1])],
        )?;
    }
    cognition_v5::guard(&data_dir(), Some(epoch))?;
    tx.commit()?;
    Ok(())
}

fn refresh(tx: &Connection, domain: &str, now: u64) -> Fallible<()> {
    let cutoff = now.saturating_sub(MAX_AGE);
    let problem:Option<(String,u64)>=tx.query_row("SELECT id,observed FROM reflections
 WHERE domain=? AND verdict IN ('unknown','fail') AND observed>=? ORDER BY observed DESC,id LIMIT 1",
 params![domain,cutoff],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let Some((id, since)) = problem else {
        tx.execute("DELETE FROM learning_goals WHERE domain=?", [domain])?;
        return Ok(());
    };
    let progress: u32 = tx.query_row(
        "SELECT count(*) FROM (SELECT id FROM reflections
 WHERE domain=? AND verdict='pass' AND observed>? LIMIT 3)",
        params![domain, since],
        |r| r.get(0),
    )?;
    let unresolved: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM reflections WHERE domain=? AND
 verdict='unknown' AND episode IS NOT NULL AND observed>=?)",
        params![domain, cutoff],
        |r| r.get(0),
    )?;
    let state = if unresolved {
        "inspect"
    } else if progress == 3 {
        "met"
    } else if progress > 0 {
        "monitor"
    } else {
        "practice"
    };
    tx.execute("INSERT INTO learning_goals VALUES(?,?,?,?,?,?) ON CONFLICT(domain) DO UPDATE SET
 origin=excluded.origin,opened=excluded.opened,due=excluded.due,progress=excluded.progress,state=excluded.state
 WHERE origin<>excluded.origin OR state<>excluded.state OR progress<>excluded.progress",
 params![domain,id,since,since+7*DAY,progress,state])?;
    Ok(())
}
pub(super) fn goals(tx: &Connection) -> Fallible<Vec<Value>> {
    let mut stmt=tx.prepare("SELECT g.domain,origin,opened,due,progress,state,reason FROM learning_goals g
 JOIN reflections r ON g.origin=r.id WHERE opened>=?
 ORDER BY CASE state WHEN 'inspect' THEN 0 WHEN 'practice' THEN 1 WHEN 'monitor' THEN 2 ELSE 3 END,due,g.domain")?;
    let mut rows = stmt.query([now_ms().saturating_sub(MAX_AGE)])?;
    let mut result = vec![];
    while let Some(r) = rows.next()? {
        let domain: String = r.get(0)?;
        let Some(tool) = probe(&domain) else { continue };
        result.push(
            json!({"domain":domain,"source":r.get::<_,String>(1)?,"opened":r.get::<_,u64>(2)?,
 "due":r.get::<_,u64>(3)?,"progress":r.get::<_,u32>(4)?,"target":3,"state":r.get::<_,String>(5)?,
 "reason":r.get::<_,String>(6)?,"probe":tool,"scope":"future_scoped_checks"}),
        );
    }
    Ok(result)
}

// Only propose a check order after three distinct turns since the most recent
// counterexample. No arguments or commands are replayed.
pub(super) fn workflows(db: &Connection) -> Fallible<Vec<Value>> {
    let mut stmt = db.prepare(
        "WITH last_gap AS (
 SELECT domain,max(observed) stamp FROM reflections WHERE verdict<>'pass' GROUP BY domain)
 SELECT a.domain,b.domain,count(*) AS support FROM transitions t
 JOIN reflections a ON a.id=t.first_id JOIN reflections b ON b.id=t.second_id
 LEFT JOIN last_gap x ON x.domain=a.domain LEFT JOIN last_gap y ON y.domain=b.domain
 WHERE a.verdict='pass' AND b.verdict='pass' AND a.observed>=?
 AND a.observed>coalesce(x.stamp,0) AND b.observed>coalesce(y.stamp,0)
 GROUP BY a.domain,b.domain HAVING count(*)>=3 ORDER BY support DESC,a.domain,b.domain",
    )?;
    let mut rows = stmt.query([now_ms().saturating_sub(MAX_AGE)])?;
    let mut patterns = vec![];
    while let Some(row) = rows.next()? {
        let a: String = row.get(0)?;
        let b: String = row.get(1)?;
        if DOMAINS.contains(&a.as_str()) && DOMAINS.contains(&b.as_str()) {
            patterns.push(json!({"from":a,"to":b,"turns":row.get::<_,u64>(2)?,"probe":probe(&b),"mode":"advisory"}));
        }
    }
    Ok(patterns)
}
// Empirical branches for two observed checks in the same turn. Counts
// are conditional associations, not causal estimates or execution permissions.
fn branches(db: &Connection, now: u64) -> Fallible<Vec<Value>> {
    let mut query=db.prepare("SELECT a.domain,b.domain,a.verdict,b.verdict FROM transitions t
 JOIN reflections a ON a.id=t.first_id JOIN reflections b ON b.id=t.second_id
 WHERE a.observed BETWEEN ? AND ? AND a.observed=b.observed AND a.verdict!='cancelled' AND b.verdict!='cancelled'
 ORDER BY a.observed DESC,a.id,b.id LIMIT 1024")?;
    let mut rows = query.query(params![now.saturating_sub(MAX_AGE), now])?;
    let mut model = std::collections::BTreeMap::new();
    let idx = |v: String| match v.as_str() {
        "pass" => 0,
        "fail" => 1,
        _ => 2,
    };
    while let Some(r) = rows.next()? {
        let a: String = r.get(0)?;
        let b: String = r.get(1)?;
        if a == b || !DOMAINS.contains(&a.as_str()) || !DOMAINS.contains(&b.as_str()) {
            continue;
        }
        let cells = model.entry((a, b)).or_insert([[0u32; 3]; 3]);
        cells[idx(r.get(2)?)][idx(r.get(3)?)] += 1;
    }
    let mut out = Vec::new();
    for ((a, b), counts) in model {
        let totals = counts.map(|row| row.iter().sum::<u32>());
        let n = totals.iter().sum::<u32>();
        if n < 3 {
            continue;
        }
        let risks = std::array::from_fn::<_, 3, _>(|i| {
            if totals[i] == 0 {
                None
            } else {
                Some((counts[i][1] + counts[i][2] + 1) as f64 / (totals[i] + 2) as f64)
            }
        });
        out.push(json!({"from":a,"to":b,"n":n,"samples":totals,"p_gap_after_pass":risks[0],"p_gap_after_fail":risks[1],"p_gap_after_unknown":risks[2],"source":"observed_sequence","dispatch":false}));
    }
    Ok(out)
}
#[cfg(test)]
#[test]
fn conditional_branches_distinguish_unknown_and_refuse_sparse_support() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE reflections(id INTEGER,domain TEXT,observed INTEGER,verdict TEXT);CREATE TABLE transitions(first_id INTEGER,second_id INTEGER)").unwrap();
    for i in 0..6 {
        for (k, d) in [(0, "files"), (1, "media")] {
            db.execute(
                "INSERT INTO reflections VALUES(?,?,?,?)",
                params![2 * i + k, d, 100 + i, if i < 3 { "pass" } else { "fail" }],
            )
            .unwrap();
        }
        db.execute(
            "INSERT INTO transitions VALUES(?,?)",
            params![2 * i, 2 * i + 1],
        )
        .unwrap();
        if i == 1 {
            assert!(branches(&db, 110).unwrap().is_empty())
        }
    }
    let v = &branches(&db, 110).unwrap()[0];
    assert_eq!(v["p_gap_after_pass"], 0.2);
    assert_eq!(v["p_gap_after_fail"], 0.8);
    assert!(v["p_gap_after_unknown"].is_null());
    assert!(branches(&db, MAX_AGE + 200).unwrap().is_empty());
}
// Use actual triples from a single observed turn. Do not stitch together
// adjacent pairs belonging to different attempts or different workspaces.
fn trajectories(db: &Connection, now: u64) -> Fallible<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT a.domain,b.domain,c.domain,a.verdict,b.verdict,c.verdict,a.observed
 FROM transitions x JOIN transitions y ON x.second_id=y.first_id
 JOIN reflections a ON a.id=x.first_id JOIN reflections b ON b.id=x.second_id
 JOIN reflections c ON c.id=y.second_id WHERE a.observed BETWEEN ? AND ?
 AND a.observed=b.observed AND a.observed=c.observed AND a.verdict='pass'
 AND b.verdict!='cancelled' AND c.verdict!='cancelled'
 ORDER BY a.observed DESC,a.id,b.id,c.id LIMIT 1024",
    )?;
    let mut rows = stmt.query(params![now.saturating_sub(MAX_AGE), now])?;
    let mut histories = BTreeMap::new();
    while let Some(r) = rows.next()? {
        let path: [String; 3] = [r.get(0)?, r.get(1)?, r.get(2)?];
        if path.iter().any(|d| !DOMAINS.contains(&d.as_str()))
            || path[0] == path[1]
            || path[0] == path[2]
            || path[1] == path[2]
        {
            continue;
        }
        let mid: String = r.get(4)?;
        let end: String = r.get(5)?;
        histories
            .entry(path)
            .or_insert_with(Vec::new)
            .push((mid, end, r.get::<_, u64>(6)?));
    }
    let mut out = vec![];
    for (path, h) in histories {
        if h.len() < 3 {
            continue;
        }
        let mut outcomes = [[0usize; 3]; 3];
        let idx = |v: &str| match v {
            "pass" => 0,
            "fail" => 1,
            _ => 2,
        };
        for (b, c, _) in &h {
            outcomes[idx(b)][idx(c)] += 1;
        }
        let risks = outcomes.map(|row| {
            let n = row.iter().sum::<usize>();
            (n >= 3).then(|| (row[1] + row[2] + 1) as f64 / (n + 2) as f64)
        });
        let streak = h
            .iter()
            .take_while(|(b, c, _)| b == "pass" && c == "pass")
            .count();
        let gaps = h
            .iter()
            .filter(|(b, c, _)| b != "pass" || c != "pass")
            .count();
        let objective = if gaps == 0 || streak >= 3 {
            "monitor"
        } else if h[0].1 == "unknown" || h[0].0 == "unknown" {
            "resolve_uncertainty"
        } else {
            "recover"
        };
        let mut errors = vec![];
        let mut adaptive_errors = vec![];
        let mut predictors = [GapModel::default(); 3];
        let mut prior = [[0usize; 2]; 3];
        for (b, c, _) in h.iter().rev() {
            let state = &mut prior[idx(b)];
            let p = (state[1] + 1) as f64 / (state[0] + 2) as f64;
            let y = (c != "pass") as usize;
            let model = &mut predictors[idx(b)];
            if state[0] >= 3 {
                errors.push((p - y as f64).powi(2));
                adaptive_errors.push((model.predict() - y as f64).powi(2));
            }
            model.observe(y as f64);
            state[0] += 1;
            state[1] += y;
        }
        let score = (errors.len() > 0).then(|| errors.iter().sum::<f64>() / errors.len() as f64);
        out.push(json!({"path":path,"n":h.len(),"end_given_middle":outcomes,"risk":risks,
 "objective":objective,"progress":streak.min(3),"target":3,"gaps":gaps,"last":h[0].2,"dispatch":false,
 "adaptive_risk":predictors.map(|m| (m.n>=3).then(||m.predict())),
 "adaptive_brier":score.map(|_| adaptive_errors.iter().sum::<f64>()/adaptive_errors.len() as f64),
 "baseline_brier":score.map(|_|0.25),"past_only_brier":score,"scored":errors.len(),"source":"observed_checks"}));
    }
    out.sort_by_key(|x| {
        (
            x["objective"] == "monitor",
            std::cmp::Reverse(x["last"].as_u64()),
        )
    });
    out.truncate(12);
    Ok(out)
}
#[test]
fn route_recovery_requires_real_complete_triples() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE reflections(id INTEGER,domain TEXT,observed INTEGER,verdict TEXT);CREATE TABLE transitions(first_id INTEGER,second_id INTEGER)").unwrap();
    for i in 0..9 {
        for (j, d) in ["files", "media", "captions"].into_iter().enumerate() {
            let status = if i < 3 && j > 0 {
                "fail"
            } else if i < 6 && j == 2 {
                "unknown"
            } else {
                "pass"
            };
            db.execute(
                "INSERT INTO reflections VALUES(?,?,?,?)",
                params![3 * i + j, d, 100 + i, status],
            )
            .unwrap();
        }
        for j in 0..2 {
            db.execute(
                "INSERT INTO transitions VALUES(?,?)",
                params![3 * i + j, 3 * i + j + 1],
            )
            .unwrap();
        }
        let t = trajectories(&db, 120).unwrap();
        if i == 1 {
            assert!(t.is_empty())
        }
        if i == 5 {
            assert_eq!(t[0]["objective"], "resolve_uncertainty");
            assert_eq!(t[0]["risk"][0], 0.8);
            assert!(t[0]["risk"][2].is_null());
        }
    }
    let t = trajectories(&db, 120).unwrap();
    assert_eq!(t[0]["objective"], "monitor");
    assert_eq!(t[0]["scored"], 3);
    db.execute("DELETE FROM transitions WHERE second_id=26", [])
        .unwrap();
    assert_ne!(trajectories(&db, 120).unwrap()[0]["objective"], "monitor");
    assert!(trajectories(&db, MAX_AGE + 121).unwrap().is_empty());
}
pub(super) fn summary(tx: &Connection) -> Fallible<Value> {
    let cutoff = now_ms().saturating_sub(MAX_AGE);
    let count: u64 = tx.query_row(
        "SELECT count(*) FROM reflections WHERE observed>=?",
        [cutoff],
        |r| r.get(0),
    )?;
    let mut pairs = Vec::new();
    let mut stmt=tx.prepare("SELECT app,count(*),avg((f.probability-outcome)*(f.probability-outcome)),
 avg((p.probability-outcome)*(p.probability-outcome)) FROM forecasts f JOIN peer_forecasts p USING(action_id)
 JOIN episodes e ON e.id=f.action_id WHERE outcome IS NOT NULL AND opened_utc>=? GROUP BY app ORDER BY app")?;
    let mut rows = stmt.query([cutoff])?;
    while let Some(r) = rows.next()? {
        pairs.push(json!({"app":r.get::<_,String>(0)?,"pairs":r.get::<_,u64>(1)?,"local_brier":r.get::<_,f64>(2)?,"transfer_brier":r.get::<_,f64>(3)?}));
    }
    let goals = goals(tx)?;
    Ok(
        json!({"reflections":count,"active":goals.iter().filter(|g|g["state"]!="met").count(),
 "goals":goals,"trajectories":trajectories(tx,now_ms())?,"branches":branches(tx,now_ms())?,"workflows":workflows(tx)?,"transfer":pairs,"practice":practice::summary(tx)?,"external_actions":false,"promotion":false}),
    )
}
pub(crate) fn idle(epoch: u64) -> Fallible<()> {
    let permitted = || {
        cognition_v5::guard(&data_dir(), Some(epoch))?;
        let turns = crate::turns().try_lock().map_err(|_| "BUSY")?;
        if !turns
            .values()
            .all(|t| t.try_lock().is_ok_and(|s| s.state != "RUNNING"))
        {
            return Err("BUSY".into());
        }
        Ok::<(), Box<dyn std::error::Error>>(())
    };
    permitted()?;
    let mut db = open(true)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let now = now_ms();
    for domain in DOMAINS.iter().chain(APPS.iter()) {
        refresh(&tx, domain, now)?;
    }
    discovery::idle(&tx, now)?;
    practice::tick(&tx, now)?;
    mind::idle(&tx, now, &cognition_v5::begin(&data_dir()))?;
    permitted()?;
    tx.commit()?;
    Ok(())
}
#[cfg(test)]
pub(crate) fn report() -> String {
    bound_report(&cognition_v5::begin_task(&data_dir(), ""))
}
pub(crate) fn bound_report(state: &Value) -> String {
    let a = &state["core_v8"]["learning"];
    if !cognition::valid(state) || !a.is_object() {
        return "Penyimpanan refleksi belum tersedia.".into();
    }
    let mut lines = vec![format!(
        "Saya mencatat {} pengamatan di ruang kerja ini.",
        a["reflections"].as_u64().unwrap_or(0)
    )];
    for g in a["goals"].as_array().into_iter().flatten() {
        let state = match g["state"].as_str() {
            Some("inspect") => "Bukti efek belum lengkap. Jangan ulangi tindakan.",
            Some("met") => "Target pemeriksaan lanjutan tercapai.",
            _ => "Perlu pemeriksaan lanjutan pada tugas yang relevan.",
        };
        let reason = match g["reason"].as_str() {
            Some("file_readback") => "Isi berkas perlu dicek ulang",
            Some("foreground_only") => "Periksa fokus jendela",
            Some("browser_wait") => "Kondisi halaman belum terbukti",
            Some("media_properties") => "Periksa properti media",
            Some("cue_timing") => "Periksa waktu subtitle",
            Some("artifact_mismatch") => "Artefak tidak cocok",
            Some("conflicting_check") => "Bukti bertentangan",
            _ => "Hasil tindakan belum pasti",
        };
        lines.push(format!(
            "{} · {reason}. {}/3 pemeriksaan lanjutan lulus. {state}",
            g["domain"].as_str().unwrap_or_default(),
            g["progress"]
        ));
    }
    for flow in a["workflows"].as_array().into_iter().flatten().take(3) {
        lines.push(format!(
            "Pola pemeriksaan {} → {} muncul dalam {} giliran.",
            flow["from"].as_str().unwrap_or_default(),
            flow["to"].as_str().unwrap_or_default(),
            flow["turns"]
        ));
    }
    for track in a["practice"].as_array().into_iter().flatten() {
        lines.push(format!(
            "Latihan lokal {} · {}/4 tahap retensi lulus, {} kegagalan.",
            track["track"].as_str().unwrap_or_default(),
            track["stage"],
            track["failures"]
        ));
    }
    lines.push("Target latihan adalah menjaga keterampilan selama 30 hari. Latihan sintetis tidak membuktikan keberhasilan di aplikasi nyata.".into());
    lines.push(mind::describe(state));
    lines.join("\n")
}

// Online mixture of long history, recency and an uninformed baseline.
// Discount losses so a previously reliable predictor can lose influence.
#[derive(Clone, Copy, Default)]
struct GapModel {
    n: usize,
    total: f64,
    recent: f64,
    mass: f64,
    loss: [f64; 3],
}
impl GapModel {
    fn estimates(&self) -> [f64; 3] {
        [
            (1. + self.total) / (2. + self.n as f64),
            (0.5 + self.recent) / (1. + self.mass),
            0.5,
        ]
    }
    fn predict(&self) -> f64 {
        let w = self.loss.map(|l| (-2. * l).exp());
        self.estimates()
            .iter()
            .zip(w)
            .map(|(p, k)| p * k)
            .sum::<f64>()
            / w.iter().sum::<f64>()
    }
    fn observe(&mut self, y: f64) {
        let predictions = self.estimates();
        if self.n >= 3 {
            for (loss, p) in self.loss.iter_mut().zip(predictions) {
                *loss = 0.9 * *loss + (p - y).powi(2);
            }
        }
        self.n += 1;
        self.total += y;
        self.recent = 0.5 * self.recent + y;
        self.mass = 0.5 * self.mass + 1.;
    }
}
#[test]
fn adapts_to_reversal_and_noise() {
    let mut m = GapModel::default();
    for _ in 0..50 {
        m.observe(1.)
    }
    assert!(m.predict() > 0.9);
    for _ in 0..5 {
        m.observe(0.)
    }
    assert!(m.predict() < 0.35);
    for i in 0..100 {
        m.observe((i % 2) as f64)
    }
    assert!((m.predict() - 0.5).abs() < 0.12);
}

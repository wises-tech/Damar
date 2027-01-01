//! Operational attention and calibration. This module has no dispatch capability.
use super::*;

const VERSION: &str = "readback-beta-1";
const CAPACITY: usize = 5;

// Preserve the first known read-back. A later change of an artifact affects
// current planning, never the truth label used to evaluate a past prediction.
pub(super) fn score(tx: &Connection, id: &str, p: &Value, verified: Option<bool>) -> Fallible<()> {
    let (Some(prob), Some(n)) = (p["p_success"].as_f64(), p["samples"].as_u64()) else {
        return Ok(());
    };
    if p["predictor_version"] != VERSION || !(0.0..=1.0).contains(&prob) || n > i64::MAX as u64 {
        return Ok(());
    }
    tx.execute(
        "INSERT INTO forecasts VALUES(?,?,?,?,?) ON CONFLICT(action_id) DO NOTHING",
        params![id, VERSION, prob, n, verified],
    )?;
    let (old, count): (f64, u64) = tx.query_row(
        "SELECT probability,samples FROM forecasts WHERE action_id=?",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if (old - prob).abs() > 1e-12 || n != count {
        return Err("PREDICTION_CONFLICT".into());
    }
    if let Some(y) = verified {
        tx.execute(
            "UPDATE forecasts SET outcome=? WHERE action_id=? AND outcome IS NULL",
            params![y, id],
        )?;
    }
    Ok(())
}

pub(super) fn metrics(db: &Connection) -> Fallible<Value> {
    let cutoff = now_ms().saturating_sub(MAX_AGE);
    let mut groups = Vec::new();
    let mut total = 0u64;
    let mut loss = 0.0;
    let mut abs_gap = 0.0;
    let mut query = db.prepare(
        "SELECT e.app,cast(min(9,probability*10) AS INTEGER) AS bucket,
        count(*),sum((probability-outcome)*(probability-outcome)),sum(probability-outcome)
        FROM forecasts f JOIN episodes e ON f.action_id=e.id
        WHERE outcome IS NOT NULL AND predictor=? AND opened_utc>=?
        GROUP BY e.app,bucket ORDER BY e.app,bucket",
    )?;
    let mut rows = query.query(params![VERSION, cutoff])?;
    while let Some(row) = rows.next()? {
        let app: String = row.get(0)?;
        if !APPS.contains(&app.as_str()) {
            continue;
        }
        let n: u64 = row.get(2)?;
        let sum: f64 = row.get(3)?;
        let gap: f64 = row.get(4)?;
        total += n;
        loss += sum;
        abs_gap += gap.abs();
        groups.push(json!({"app":app,"decile":row.get::<_,u8>(1)?,"n":n,"brier":sum/n as f64,"bias":gap/n as f64}));
    }
    Ok(
        json!({"predictor":VERSION,"scope":"first_known_artifact_readback","n":total,
        "brier":(total>0).then(||loss/total as f64),"ece_by_app":(total>0).then(||abs_gap/total as f64),"groups":groups}),
    )
}

fn evidence() -> Fallible<(Value, Vec<Value>)> {
    let mut db = open(true)?;
    let tx = db.transaction()?;
    let mut calibration = metrics(&tx)?;
    calibration["model"] = mind::read_model(&tx, now_ms())?;
    // Local namespace rotates with journal erasure. Never include the key in the report.
    calibration["file_namespace"] = json!(hash(
        format!("inventory/{}/{}", identity(), generation(&tx)?).as_bytes()
    ));
    calibration["effects"] = body::observed(&tx, now_ms())?;
    calibration["research"] = research::history(&tx, now_ms())?;
    calibration["reading"] = world::summary(&tx)?;
    calibration["learning"] = autonomy::summary(&tx)?;
    let mut slots = vec![];
    let now = now_ms();
    for app in APPS {
        // Keep unresolved cases ahead of drift, then use recency within a class.
        let row: Option<(String, String, u64)> = tx
            .query_row(
                "SELECT id,status,opened_utc FROM episodes e JOIN receipts r ON e.id=r.action_id
             WHERE app=? AND opened_utc>=? AND status IN ('failed','unknown')
             ORDER BY status='unknown' DESC,opened_utc DESC,id LIMIT 1",
                params![app, now.saturating_sub(MAX_AGE)],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        if let Some((id, status, at)) = row {
            if valid_id(&id) && at <= now {
                let age = now - at;
                let urgency = if status == "unknown" { 100 } else { 70 };
                let freshness = 1.0 / (1.0 + age as f64 / 86400000.0);
                slots.push(json!({"id":id,"app":app,"reason":if status=="unknown"{"UNRESOLVED_EFFECT"}else{"READBACK_FAILED"},
                    "salience":urgency as f64+freshness,"probe":"damar_receipt"}));
            }
        }
    }
    tx.commit()?;
    Ok((calibration, slots))
}

pub(super) fn matches_goal(goal: &str, domain: &str) -> bool {
    goal.split(|c: char| !c.is_alphanumeric()).any(|s| {
        s == domain
            || matches!(
                (domain, s),
                ("photo", "foto")
                    | ("document", "dokumen")
                    | ("subtitle", "takarir")
                    | ("browser", "web" | "situs" | "halaman")
                    | ("desktop", "aplikasi" | "jendela")
                    | ("files", "berkas" | "file" | "simpan" | "edit")
                    | ("media", "video" | "foto" | "gambar")
                    | ("captions", "subtitle" | "takarir")
            )
    })
}
fn bind(state: &Value) -> String {
    hash(state.to_string().as_bytes())
}
// Preserve safety-related contenders, then prefer a second modality over
// repeated low-priority checks when one domain would consume the workspace.
fn select(slots: &mut Vec<Value>) -> Value {
    select_capacity(slots, CAPACITY)
}
fn select_capacity(slots: &mut Vec<Value>, capacity: usize) -> Value {
    slots.sort_by(|a, b| {
        b["salience"]
            .as_f64()
            .unwrap_or_default()
            .total_cmp(&a["salience"].as_f64().unwrap_or_default())
    });
    let contenders = slots.len();
    let mut covered = std::collections::BTreeSet::new();
    let mut admitted = Vec::new();
    let mut deferred = Vec::new();
    for item in slots.drain(..) {
        let fresh = covered.insert(item["app"].as_str().unwrap_or_default().to_owned());
        if fresh
            || matches!(
                item["reason"].as_str(),
                Some("UNRESOLVED_EFFECT" | "READBACK_FAILED" | "EVIDENCE_UNAVAILABLE")
            )
        {
            admitted.push(item)
        } else {
            deferred.push(item)
        }
    }
    let repeated = deferred.len();
    admitted.extend(deferred);
    admitted.truncate(capacity.min(CAPACITY));
    *slots = admitted;
    json!({"contenders":contenders,"selected":slots.len(),"domains":covered.len(),"repeated":repeated,"policy":"protect_effects_then_diversify",
    "reason":slots.first().map(|s|&s["reason"]),"probe":slots.first().map(|s|&s["probe"])})
}
#[test]
fn graded_access_changes_focus_and_priority() {
    let initial = vec![
        json!({"id":"a","app":"files","reason":"UNRESOLVED_EFFECT","salience":100,"probe":"damar_receipt"}),
        json!({"id":"b","app":"media","reason":"SEQUENCE_GAP","salience":70,"probe":"media_verify"}),
        json!({"id":"c","app":"desktop","salience":40,"probe":"computer_use_observe"}),
    ];
    let mut scores = vec![];
    for capacity in [0, 1, 2, 5] {
        let mut v = initial.clone();
        select_capacity(&mut v, capacity);
        let mut m = json!({"available":true});
        mind::focus(&mut m, &v);
        assert_eq!(m["strategy"], if capacity == 0 { "normal" } else { "hold" });
        scores.push(v.iter().filter(|v| v["probe"].is_string()).count());
    }
    assert_eq!(scores, [0, 1, 2, 3]);
}
pub(crate) fn attach(root: &Path, v: &mut Value, goal: &str) {
    if v.is_null() {
        return;
    }
    let observed = if root == data_dir() {
        evidence()
    } else {
        Ok((json!({"n":0}), vec![]))
    };
    let (calibration, mut slots) =
        observed.unwrap_or_else(|_| (json!({"unavailable":true}), vec![]));
    let goal = goal.to_ascii_lowercase();
    for slot in &mut slots {
        let app = slot["app"].as_str().unwrap_or_default();
        let relevant = goal.split(|c: char| !c.is_alphanumeric()).any(|s| {
            s == app
                || matches!(
                    (s, app),
                    ("foto", "photo") | ("dokumen", "document") | ("takarir", "subtitle")
                )
        });
        if relevant {
            slot["salience"] = json!(slot["salience"].as_f64().unwrap_or_default() + 50.0);
        }
    }
    let mut goals = vec![];
    for g in calibration["learning"]["goals"]
        .as_array()
        .into_iter()
        .flatten()
    {
        if g["state"] == "met" {
            continue;
        }
        let Some(domain) = g["domain"].as_str() else {
            continue;
        };
        let Some(probe) = autonomy::probe(domain) else {
            continue;
        };
        let relevant = matches_goal(&goal, domain);
        if !relevant {
            continue;
        }
        goals.push(json!({"domain":domain,"progress":g["progress"],"target":3,"state":g["state"],"probe":probe}));
        if !APPS.contains(&domain) {
            slots.push(
                json!({"id":format!("review-{domain}"),"app":domain,"reason":"CHECK_PRIOR_GAP",
                "salience":90,"probe":probe}),
            );
        }
    }
    for branch in calibration["learning"]["branches"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let (Some(a), Some(b)) = (branch["from"].as_str(), branch["to"].as_str()) else {
            continue;
        };
        if matches_goal(&goal, a)
            && matches_goal(&goal, b)
            && branch["samples"][0].as_u64().unwrap_or_default() >= 3
            && branch["p_gap_after_pass"]
                .as_f64()
                .is_some_and(|risk| risk >= 0.5)
        {
            slots.push(json!({"id":format!("conditional-{a}-{b}"),"app":b,"from":a,"reason":"DEPENDENCY_RISK","salience":67,"probe":autonomy::probe(b)}));
        }
    }
    for flow in calibration["learning"]["workflows"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let (Some(a), Some(b)) = (flow["from"].as_str(), flow["to"].as_str()) else {
            continue;
        };
        if matches_goal(&goal, a) && matches_goal(&goal, b) {
            slots.push(
                json!({"id":format!("flow-{a}-{b}"),"app":b,"reason":"OBSERVED_CHECK_SEQUENCE",
                "from":a,"turns":flow["turns"],"salience":55,"probe":flow["probe"]}),
            );
        }
    }
    for g in calibration["groups"].as_array().into_iter().flatten() {
        if g["n"].as_u64().unwrap_or(0) >= 10 && g["bias"].as_f64().unwrap_or_default() > 0.20 {
            slots.push(
                json!({"id":format!("bias-{}-{}",g["app"].as_str().unwrap_or_default(),g["decile"]),
                "app":g["app"],"reason":"OVERCONFIDENT","salience":60,"probe":"damar_inspect"}),
            );
        }
    }
    if calibration["unavailable"] == true {
        slots.push(json!({"id":"store","reason":"EVIDENCE_UNAVAILABLE","salience":105,"probe":"damar_inspect"}));
    }
    v["issued"] = json!(calibration["model"]["discovery"]["domains"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| json!({"id":d["id"],"forecast":d["forecast"]}))
        .collect::<Vec<_>>());
    let mut mind = mind::integrate(&calibration["model"], v, &goal, &mut slots);
    let mut agenda = vec![];
    for route in calibration["learning"]["trajectories"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let Some(path) = route["path"].as_array() else {
            continue;
        };
        let relevant = path
            .iter()
            .all(|d| d.as_str().is_some_and(|s| matches_goal(&goal, s)));
        if route["objective"] != "monitor" {
            agenda.push(route.clone());
            if relevant {
                let Some(last) = path[2].as_str() else {
                    continue;
                };
                let urgency = route["adaptive_risk"][0].as_f64().unwrap_or(0.5);
                let boost = 5. * mind["affect"]["concern"].as_f64().unwrap_or_default();
                slots.push(json!({"id":format!("sequence-{}",bind(&route["path"]).get(..12).unwrap_or("")),"app":last,"path":path,"reason":"SEQUENCE_GAP","probe":autonomy::probe(last),"risk":urgency,"concern_boost":boost,"salience":68.+10.*urgency+boost}));
            }
        }
    }
    mind["sequence_goals"] = json!(agenda);
    let alternatives = sequence_interventions(&slots);
    let mut no_feedback = slots.clone();
    no_feedback.retain(|s| s["reason"] != "MEMORY_REVIEW");
    let replay = select(&mut no_feedback);
    let mut selection = select(&mut slots);
    selection["sequence_interventions"] = alternatives;
    selection["without_memory_slot"] = json!({"reason":replay["reason"],"probe":replay["probe"],
        "focus_changed":no_feedback.first().map(|x|&x["id"])!=slots.first().map(|x|&x["id"]),"simulation":true});
    let mut without_focus = mind.clone();
    mind::focus(&mut without_focus, slots.get(1..).unwrap_or_default());
    selection["without_focus"] = json!({"strategy":without_focus["strategy"],"next_probe":slots.get(1).map(|s|&s["probe"]),"simulation":true});
    mind::focus(&mut mind, &slots);
    selection["policy_effect"] = json!(selection["without_focus"]["strategy"] != mind["strategy"]);
    selection["probe_effect"] = json!(
        selection["without_focus"]["next_probe"]
            != slots
                .first()
                .map(|x| x["probe"].clone())
                .unwrap_or_default()
    );
    let mut priority = Vec::new();
    for item in slots
        .iter()
        .map(|x| &x["probe"])
        .chain(v["policy"]["priority"].as_array().into_iter().flatten())
    {
        if !priority.contains(item) {
            priority.push(item.clone());
        }
    }
    v["policy"]["priority"] = json!(priority);
    let cycle = hex_bytes(&random_bytes(12));
    let mut state = json!({"schema":"damar.core_state.v9","mind":mind,"learning":calibration["learning"],"cycle_id":cycle,"boot_id":life().0,
        "created_utc_ms":now_ms(),"mode":"ADVISORY","phenomenal_status":"OPEN_HYPOTHESIS",
        "goals":goals,"workspace":{"capacity":CAPACITY,"slots":slots},
        "attention":{"focus_id":slots.first().map(|x|&x["id"]),"policy":v["policy"]},
        "prediction":{"scope":"artifact_readback","n":calibration["n"],"brier":calibration["brier"],"ece_by_app":calibration["ece_by_app"]},
        "report_inputs":{"turns":v["turns"],"drive":v["drives"],"affect":v["affect"],"last":v["last"]}});
    if calibration["research"].is_object() {
        let mut plan = calibration["research"].clone();
        research::adapt(
            &mut plan,
            state["mind"]["affect"]["concern"]
                .as_f64()
                .unwrap_or_default(),
        );
        state["research"] = plan;
    }
    state["body"] = body::snapshot(
        &goal,
        &calibration["effects"],
        calibration["file_namespace"].as_str(),
    );
    state["body"]["artifact_history"] = state["mind"]["continuity"]["recent"].clone();
    if goal.starts_with("simulasi kognitif perspektif") {
        state["mind"]["perspective_task"] = perspective::simulate(&goal)
            .unwrap_or_else(|| json!({"status":"invalid","dispatch":false}));
    }
    state["public_learning"] = calibration["reading"].clone();
    selection["prediction_error"] = state["mind"]["discovery"]["prediction_error"].clone();
    state["attention"]["selection"] = selection;
    state["issued_digest"] = json!(bind(&v["issued"]));
    state["workspace"]["memory_source"] = json!("observations");
    state["perspective_binding_id"] = json!(bind(&state));
    v["core_v8"] = state;
}
#[cfg(test)]
#[test]
fn attention_limits_monopoly_and_keeps_pending_effects() {
    let mut v = vec![json!({"app":"files","salience":50}); 8];
    v.push(json!({"app":"files","salience":100,"reason":"UNRESOLVED_EFFECT"}));
    v.push(json!({"app":"browser","salience":10}));
    let r = select(&mut v);
    assert_eq!(r["contenders"], 10);
    assert_eq!(r["repeated"], 8);
    assert_eq!(v.len(), CAPACITY);
    assert_eq!(v[0]["reason"], "UNRESOLVED_EFFECT");
    assert_eq!(v[1]["app"], "browser");
}
pub(crate) fn bind_recall(v: &mut Value, recalled: Option<&Value>) {
    if !valid(v) {
        return;
    }
    let s = &mut v["core_v8"];
    s.as_object_mut().unwrap().remove("perspective_binding_id");
    s["memory_context"] = json!({"source":"recall","advisory":true,"digest":recalled.map(bind)});
    s["perspective_binding_id"] = json!(bind(s));
}
pub(crate) fn valid(v: &Value) -> bool {
    let mut state = v["core_v8"].clone();
    let Some(obj) = state.as_object_mut() else {
        return false;
    };
    let Some(binding) = obj.remove("perspective_binding_id") else {
        return false;
    };
    binding == bind(&state)
        && state["issued_digest"] == bind(&v["issued"])
        && state["attention"]["policy"] == v["policy"]
        && state["report_inputs"]
            == json!({"turns":v["turns"],"drive":v["drives"],"affect":v["affect"],"last":v["last"]})
}
/// Renew the desktop focus of an active cycle from a fresh foreground
/// observation. The perspective binding is recomputed so the snapshot stays
/// valid; returns false when there is no usable cycle or no desktop frame.
pub(crate) fn refresh_desktop(v: &mut Value) -> bool {
    let fresh = body::desktop_frame();
    refresh_desktop_from(v, &fresh)
}
/// Replace the turn's desktop frame with a freshly observed one and re-bind the
/// perspective so the snapshot remains valid for subsequent actions.
pub(crate) fn refresh_desktop_from(v: &mut Value, fresh: &Value) -> bool {
    if !valid(v) || fresh.is_null() {
        return false;
    }
    let s = &mut v["core_v8"];
    let Some(obj) = s.as_object_mut() else {
        return false;
    };
    obj.remove("perspective_binding_id");
    s["body"]["desktop"] = fresh.clone();
    s["perspective_binding_id"] = json!(bind(s));
    true
}
pub(crate) fn report(v: &Value) -> String {
    if !valid(v) {
        return "Snapshot V9.0 tidak tersedia.".into();
    }
    let s = &v["core_v8"];
    if let Some(answer) = perspective::describe(&s["mind"]["perspective_task"]) {
        return answer;
    }
    let p = &s["prediction"];
    let n = p["n"].as_u64().unwrap_or(0);
    let confidence=match p["brier"].as_f64(){
        Some(b)=>format!("Skor Brier {b:.3} dari {n} prediksi baca ulang. Semakin kecil skornya, semakin dekat prediksi dengan hasil."),
        None=>"Belum ada skor prediksi yang dapat dilaporkan.".into()
    };
    let focus = match s["workspace"]["slots"][0]["reason"].as_str() {
        Some("DISCOVERED_GAP") => {
            "Prioritas berasal dari riwayat pemeriksaan bidang yang baru ditemukan."
        }
        Some("SEQUENCE_GAP") => {
            "Periksa hasil tahap terakhir karena riwayat urutan ini belum konsisten."
        }
        Some("DEPENDENCY_RISK") => {
            "Pemeriksaan kedua sering bermasalah walaupun pemeriksaan pertama berhasil."
        }
        Some("MEMORY_REVIEW") => "Periksa kembali isian tabel sebelum menggunakan prediksi.",
        Some("PREDICTED_RISK") => "Periksa hasil sebelum menyimpulkan keberhasilan.",
        Some("CHECK_PRIOR_GAP") => "Periksa kembali bukti yang belum lengkap.",
        Some("UNRESOLVED_EFFECT") => "Periksa bukti tindakan yang belum pasti sebelum mengulang.",
        Some("READBACK_FAILED") => "Periksa artefak yang tidak cocok.",
        Some("OVERCONFIDENT") => {
            "Prediksi terlalu optimistis pada sebagian contoh. Periksa sumbernya."
        }
        Some("EVIDENCE_UNAVAILABLE") => "Penyimpanan bukti tidak tersedia.",
        _ => "Tidak ada peringatan Simbion yang terpilih.",
    };
    let r = &s["research"];
    let coverage=match (r["n"].as_u64(),r["ece"].as_f64()){
      (Some(n),Some(ece))=>format!("Dari {n} pencarian terakhir, {} menemukan bahan yang relevan. Galat kalibrasi ketersediaan sumber {ece:.3}. {}",r["covered"],if r["strategy"]=="parallel_translation"{"Saya akan memperluas pencarian lintas bahasa bila terjemahan tersedia."}else{""}),
      _=>"Belum ada riwayat riset yang bisa dinilai.".into()
    };
    format!(
        "{}\n{coverage}\nKognisi V9.0. {focus} {confidence} Status kesadaran subjektif masih hipotesis terbuka.",mind::describe(v)
    )
}

// Replay all contenders before capacity truncation, including displaced probes.
fn sequence_interventions(slots: &[Value]) -> Value {
    let mut out = json!({});
    if !slots.iter().any(|s| s["reason"] == "SEQUENCE_GAP") {
        return out;
    }
    for intervention in ["no_sequence", "neutral_risk", "no_sequence_concern"] {
        let mut v = slots.to_vec();
        v.retain_mut(|s| {
            if s["reason"] != "SEQUENCE_GAP" {
                return true;
            }
            let risk = s["risk"].as_f64().unwrap_or(0.5);
            let boost = s["concern_boost"].as_f64().unwrap_or_default();
            match intervention {
                "no_sequence" => return false,
                "neutral_risk" => s["salience"] = json!(73. + boost),
                _ => s["salience"] = json!(68. + 10. * risk),
            }
            true
        });
        let choice = select(&mut v);
        out[intervention] =
            json!({"probe":choice["probe"],"focus":v.first().map(|s|&s["id"]),"simulation":true});
    }
    out
}

#[test]
fn cause_of_focus_change() {
    let mut slots = vec![
        json!({"id":"base","salience":77,"app":"files"}),
        json!({"id":"route","reason":"SEQUENCE_GAP","risk":0.8,"concern_boost":3,"salience":79,"app":"media"}),
    ];
    let before = sequence_interventions(&slots);
    select(&mut slots);
    assert_eq!(slots[0]["id"], "route");
    for key in ["no_sequence", "neutral_risk", "no_sequence_concern"] {
        assert_eq!(before[key]["focus"], "base");
    }
}

#[test]
fn observing_again_renews_desktop_focus_and_binding() {
    let mut v = json!({
        "issued": {"goal": "demo"},
        "policy": {"mode": "ADVISORY"},
        "turns": 1,
        "drives": {},
        "affect": {},
        "last": null,
        "core_v8": {
            "issued_digest": null,
            "attention": {"policy": {"mode": "ADVISORY"}},
            "report_inputs": {"turns": 1, "drive": {}, "affect": {}, "last": null},
            "body": {"desktop": {"fingerprint": "old", "observed_ms": 1}},
            "perspective_binding_id": null
        }
    });
    v["core_v8"]["issued_digest"] = json!(bind(&v["issued"]));
    let mut state = v["core_v8"].clone();
    state
        .as_object_mut()
        .unwrap()
        .remove("perspective_binding_id");
    v["core_v8"]["perspective_binding_id"] = json!(bind(&state));
    assert!(valid(&v));
    let old_binding = v["core_v8"]["perspective_binding_id"].clone();
    let fresh = json!({"process": "p", "fingerprint": "new", "observed_ms": 2});
    assert!(refresh_desktop_from(&mut v, &fresh));
    assert_eq!(v["core_v8"]["body"]["desktop"]["fingerprint"], "new");
    assert_ne!(v["core_v8"]["perspective_binding_id"], old_binding);
    assert!(valid(&v));
    let still_bound = v["core_v8"]["perspective_binding_id"].clone();
    assert!(!refresh_desktop_from(&mut v, &Value::Null));
    assert_eq!(v["core_v8"]["perspective_binding_id"], still_bound);
}

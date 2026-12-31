//! A workspace perspective over observed outcomes. Never dispatch from this module.
use super::*;
use autonomy::DAY;
use std::cell::RefCell;

const FIELDS: [&str; 5] = ["files", "media", "captions", "desktop", "browser"];
thread_local! { static CURRENT:RefCell<Value>=const {RefCell::new(Value::Null)}; }
pub(crate) fn current() -> Value {
    CURRENT.with(|v| v.borrow().clone())
}
pub(crate) fn view(state: &Value) -> Value {
    if !cognition::valid(state) {
        return Value::Null;
    }
    let c = &state["core_v8"];
    let review=&c["mind"]["continuity"]["goal"];
    let goal=if review["active"]==true && review["related"]==true {
        review["objective"].as_str()
    }else{
        c["mind"]["discovery"]["goal"]["domain"].as_str().or_else(||c["mind"]["goal"]["domain"].as_str())
    };
    json!({"version":"9.0","binding":c["perspective_binding_id"],"subject":c["mind"]["subject"],
 "focus":c["attention"]["focus_id"],"strategy":c["mind"]["strategy"],"goal":goal})
}
pub(crate) fn scoped_turn<T>(state: &Value, f: impl FnOnce() -> T) -> T {
    struct Reset(Value);
    impl Drop for Reset {
        fn drop(&mut self) {
            CURRENT.with(|v| v.replace(self.0.take()));
        }
    }
    let _reset = Reset(CURRENT.with(|v| v.replace(view(state))));
    f()
}

fn unit(x: &Value) -> f64 {
    x.as_f64().unwrap_or(0.).clamp(0., 1.)
}
fn count(x: &Value) -> u64 {
    x.as_u64().unwrap_or_default()
}
pub(super) fn subject(db: &Connection) -> Fallible<String> {
    Ok(hash(
        format!("damar/v9/{}/{}", identity(), generation(db)?).as_bytes(),
    ))
}
fn initialized(db: &Connection) -> Fallible<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='mind_practice')",
        [],
        |r| r.get(0),
    )?)
}
pub(super) fn clear(db: &Connection) -> Fallible<()> {
    if initialized(db)? {
        db.execute("DELETE FROM mind_practice", [])?;
    }
    Ok(())
}

// One observation per episode or tool domain per turn. No raw content or simulated evidence.
pub(super) fn read_model(db: &Connection, now: u64) -> Fallible<Value> {
    let mut world = json!({});
    let mut recent = Vec::new();
    let trained = initialized(db)?;
    let mut stmt = db.prepare(
        "SELECT observed,verdict,id,episode IS NOT NULL FROM reflections
 WHERE domain=? AND observed BETWEEN ? AND ? AND verdict!='cancelled'
 ORDER BY observed DESC,id DESC LIMIT 64",
    )?;
    for d in FIELDS.into_iter().chain(APPS) {
        let mut rows = stmt.query(params![d, now.saturating_sub(MAX_AGE), now])?;
        let mut counts = [0u64; 3];
        let mut newer = None;
        let mut conditional = [[0u64; 3]; 3];
        let mut last = None;
        let mut latest = 0u64;
        while let Some(r) = rows.next()? {
            let verdict: String = r.get(1)?;
            let index = match verdict.as_str() {
                "pass" => 0,
                "fail" => 1,
                _ => 2,
            };
            if last.is_none() {
                latest = r.get(0)?;
                last = Some(index);
                recent.push(json!({"domain":d,"observed":latest,"outcome":verdict,"source":if r.get::<_,bool>(3)?{"effect"}else{"check"},
     "ref":hash(r.get::<_,String>(2)?.as_bytes())}));
            }
            counts[index] += 1;
            if let Some(next) = newer {
                conditional[index][next] += 1;
            }
            newer = Some(index);
        }
        let n = counts.iter().sum::<u64>();
        let after = last.map(|i| conditional[i]).unwrap_or_default();
        let k = after.iter().sum::<u64>();
        // Three-outcome posterior, shrunk toward the marginal when transitions are sparse.
        let probs = std::array::from_fn::<_, 3, _>(|i| {
            let prior = (counts[i] + 1) as f64 / (n + 3) as f64;
            (after[i] as f64 + 4. * prior) / (k + 4) as f64
        });
        let second = std::array::from_fn::<_, 3, _>(|outcome| {
            (0..3)
                .map(|first| {
                    let prior = (counts[outcome] + 1) as f64 / (n + 3) as f64;
                    let row = conditional[first];
                    probs[first] * (row[outcome] as f64 + 4. * prior)
                        / (row.iter().sum::<u64>() + 4) as f64
                })
                .sum::<f64>()
        });
        let mut practice = json!(null);
        if trained && FIELDS.contains(&d) {
            practice=db.query_row("SELECT started,due,passed,attempts FROM mind_practice WHERE domain=?",[d],
       |r|Ok(json!({"started":r.get::<_,u64>(0)?,"due":r.get::<_,u64>(1)?,"passed":r.get::<_,u64>(2)?,"attempts":r.get::<_,u64>(3)?}))).optional()?.unwrap_or(Value::Null);
        }
        world[d] = json!({"n":n,"latest":latest,"counts":counts,"conditional_n":k,"next":probs,"second":second,"practice":practice});
    }
    recent.sort_by_key(|x| std::cmp::Reverse(count(&x["observed"])));
    recent.truncate(5);
    Ok(
        json!({"continuity":continuity::read(db,now)?,"discovery":discovery::summary(db,now)?,"subject":subject(db)?,"memory":recent,"world":world,"as_of":now}),
    )
}

// A counterfactual is an explicit assumption, never a measured treatment effect.
// We estimate the next check and compare the loss of accepting an unchecked result
// to the cost of checking it or withholding judgement.
fn imagine(m: &Value, concern: f64) -> Value {
    let p = &m["next"];
    let bad = unit(&p[1]);
    let gap = unit(&p[2]);
    let loss = 1. + 2. * concern;
    let unchecked = (bad + gap) * loss;
    let verify = 0.22 + 0.35 * gap + 0.15 * bad * loss;
    let wait = 0.52;
    let choice = if count(&m["n"]) == 0 || gap >= 0.5 {
        "seek_evidence"
    } else if verify <= unchecked && verify <= wait {
        "verify_first"
    } else if wait < unchecked {
        "defer"
    } else {
        "normal"
    };
    json!({"kind":"simulation","strategy":choice,"samples":m["n"],"p_next":p,"p_second":m["second"],
 "expected_loss":{"unchecked":unchecked,"check":verify,"wait":wait},
 "if_pass":"keep_evidence","if_fail":"inspect_mismatch","if_unknown":"hold_dependent_steps"})
}

fn motive(model: &Value, drive: f64, concern: f64) -> Value {
    let now = count(&model["as_of"]);
    let mut best = None;
    let mut score = -1.;
    for domain in FIELDS {
        let x = &model["world"][domain];
        if !x.is_object() {
            continue;
        }
        let h = &x["practice"];
        let due = count(&h["due"]);
        if due > now {
            continue;
        }
        let novelty = 1. / (1. + count(&x["n"]) as f64).sqrt();
        let deficit =
            (count(&x["counts"][1]) + count(&x["counts"][2])) as f64 / (1 + count(&x["n"])) as f64;
        let overdue = if due > 0 {
            (now - due) as f64 / DAY as f64
        } else {
            1.
        };
        let explore = novelty * (0.5 + drive);
        let repair = deficit * (1. + 2. * concern);
        let value = explore + repair + overdue;
        if value > score {
            score = value;
            best = Some(
                json!({"domain":domain,"reason":if repair>explore{"repair"}else{"explore"},
     "progress":count(&h["passed"])%3,"target":3,"scope":"synthetic_only","score":score}),
            );
        }
    }
    best.unwrap_or(Value::Null)
}

pub(super) fn integrate(model: &Value, v: &Value, goal: &str, slots: &mut Vec<Value>) -> Value {
    if !model["subject"].is_string() {
        return json!({"available":false});
    }
    let mut simulations = json!({});
    let mut world = json!({});
    let mut concern = unit(&v["affect"]["KHAWATIR"]).max(unit(&v["affect"]["FRUSTRASI"]));
    let mut drive = unit(&v["drives"]["EPISTEMIC"]);
    let mut valence = 0.;
    let now = count(&model["as_of"]);
    for entry in model["memory"].as_array().into_iter().flatten() {
        let weight = (-(now.saturating_sub(count(&entry["observed"])) as f64) / DAY as f64).exp2();
        let sign = match entry["outcome"].as_str() {
            Some("pass") => 1.,
            Some("fail") => -1.,
            _ => -0.5,
        };
        valence += weight * sign;
        concern = concern.max(-weight * sign);
    }
    let discovered = discovery::attend(model, goal, slots, &mut drive, &mut concern);
    for d in FIELDS.into_iter().chain(APPS) {
        let x = &model["world"][d];
        let relevant = cognition::matches_goal(goal, d);
        if !relevant && !slots.iter().any(|a| a["app"] == d) {
            continue;
        }
        let forecast = imagine(x, concern);
        if relevant && FIELDS.contains(&d) && count(&x["n"]) > 0 && forecast["strategy"] != "normal"
        {
            if let Some(probe) = autonomy::probe(d) {
                slots.push(json!({"id":format!("predict-{d}"),"app":d,"reason":"PREDICTED_RISK","probe":probe,
       "salience":32.+18.*concern+4.*drive}));
            }
        }
        world[d] = json!({"n":x["n"],"counts":x["counts"],"conditional_n":x["conditional_n"]});
        simulations[d] = forecast;
    }
    let next = motive(
        model,
        (drive + 0.15_f64 * (valence / 5.)).clamp(0., 1.),
        concern,
    );
    let mut integrated = json!({"discovery":discovered,"available":true,"subject":model["subject"],"memory":model["memory"],"goal":next,
 "self_model":world,"imagination":simulations,"epistemic":drive,
 "affect":{"concern":concern,"valence":(valence/5.).clamp(-1.,1.)},"scope":"observed_checks_only"});
    continuity::integrate(&mut integrated,model,goal,slots);
    integrated
}

pub(super) fn focus(m: &mut Value, slots: &[Value]) {
    if m["available"] != true {
        return;
    }
    let d = slots.first().and_then(|x| x["app"].as_str());
    let reason = slots.first().and_then(|x| x["reason"].as_str());
    let strategy = match reason {
        Some("UNRESOLVED_EFFECT" | "EVIDENCE_UNAVAILABLE") => "hold",
        Some(
            "MEMORY_REVIEW" | "SEQUENCE_GAP" | "DEPENDENCY_RISK" | "DISCOVERED_GAP" | "CHECK_PRIOR_GAP"
            | "READBACK_FAILED" | "OVERCONFIDENT",
        ) => "verify_first",
        _ => d
            .and_then(|d| m["imagination"][d]["strategy"].as_str())
            .unwrap_or("normal"),
    };
    m["strategy"] = json!(strategy);
}
fn rehearsal(domain: &str, seed: u64) -> bool {
    // Deliberately mix contradictory, missing and matching proof. The expected
    // labels are independent of the observer being exercised.
    (0..6).all(|i|{
  let case=(seed.wrapping_add(i))%6;
  let proof=match case{0=>json!(false),1=>Value::Null,_=>json!(true)};
  let (name,r)=match domain{
   "files"=>("workspace_edit",json!({"dnoi":{"verified":proof}})),
   "media"=>("media_verify",json!({"dnoi":{"verified":proof}})),
   "captions"=>("subtitle_verify",json!({"dnoi":{"verified":proof}})),
   "browser"=>("browser_act",json!({"matched":proof})),
   "desktop"=>("computer_use_act",json!({"executed":true,"dry_run":false,"verification":{"final_match":proof},"dnoi":{"verified":true}})),
   _=>return false,
  };
  let mut call=json!({"name":name,"args":{"action":"wait"},"result":{"ok":case!=3,"result":r}});
  if case==2 {call["result"]["witness"]=json!({"matched":false});}
  if case==4 {call["result"]["result"]["task_verified"]=json!(false);}
  let expected=match case{0|2=>"fail",1|3|4=>"unknown",_=>"pass"};
  autonomy::classify(&call).is_some_and(|(d,label,_)|d==domain && label==expected)
 })
}
pub(super) fn idle(db: &Connection, now: u64, state: &Value) -> Fallible<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS mind_practice(domain TEXT PRIMARY KEY,started INTEGER NOT NULL,due INTEGER NOT NULL,passed INTEGER NOT NULL,attempts INTEGER NOT NULL)")?;
    let model = read_model(db, now)?;
    let mind = integrate(&model, state, "", &mut vec![]);
    let Some(domain) = mind["goal"]["domain"].as_str() else {
        return Ok(());
    };
    let old = &model["world"][domain]["practice"];
    let reset = count(&old["passed"]) >= 3;
    let start = if reset || old.is_null() {
        now
    } else {
        count(&old["started"])
    };
    let passed = rehearsal(domain, now);
    let progress = if passed {
        count(&old["passed"]) % 3 + 1
    } else {
        0
    };
    let due = now
        + match progress {
            0 => 3600000,
            1 => DAY,
            2 => 6 * DAY,
            _ => 23 * DAY,
        };
    db.execute(
        "INSERT OR REPLACE INTO mind_practice VALUES(?,?,?,?,?)",
        params![
            domain,
            start,
            due,
            progress,
            if reset {
                1
            } else {
                count(&old["attempts"]) + 1
            }
        ],
    )?;
    ledger::append(
        db,
        "synthetic_observer_check",
        &json!({"subject":model["subject"],"goal":mind["goal"],"progress":progress,"passed":passed,"next":due}),
    )?;
    Ok(())
}
pub(super) fn summary(db: &Connection) -> Fallible<Value> {
    let model = read_model(db, now_ms())?;
    let state = cognition_v5::begin(&data_dir());
    let mut mind = integrate(&model, &state, "", &mut vec![]);
    mind["discovery"]["domains"] = model["discovery"]["domains"].clone();
    mind["domains"] = model["world"].clone();
    Ok(mind)
}
pub(crate) fn describe(state: &Value) -> String {
    if !cognition::valid(state) {
        return "Keadaan kognitif belum tersedia.".into();
    }
    let c = &state["core_v8"];
    let m = &c["mind"];
    if m["available"] != true {
        return "Memori ruang kerja belum tersedia.".into();
    }
    let mut lines = vec![format!(
        "Damar V9.0 · {} pengamatan terakhir. Fokus {}. Indeks kewaspadaan {:.2}.",
        m["memory"].as_array().map_or(0, Vec::len),
        c["workspace"]["slots"][0]["app"]
            .as_str()
            .unwrap_or("belum dipilih"),
        unit(&m["affect"]["concern"])
    )];
    if let Some(summary)=continuity::describe(m) {lines.push(summary);}
    if let Some(reason) = c["attention"]["selection"]["reason"].as_str() {
        let other = &c["attention"]["selection"]["without_focus"];
        lines.push(format!("Pemicu fokus {reason}. Strategi {}. Dalam simulasi tanpa fokus teratas, strategi menjadi {}.",m["strategy"].as_str().unwrap_or("-"),other["strategy"].as_str().unwrap_or("-")));
    }
    for route in m["sequence_goals"].as_array().into_iter().flatten().take(2) {
        let path = route["path"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(" → ");
        let risk = |i: usize| {
            route["risk"][i]
                .as_f64()
                .map(|v| format!("{:.0}%", 100. * v))
                .unwrap_or_else(|| "belum cukup bukti".to_string())
        };
        lines.push(format!("Tujuan dari pengalaman {path} adalah memeriksa tiga urutan berikutnya sampai seluruh langkah berhasil berturut-turut. Kemajuan {}/3. Risiko hasil akhir gagal atau belum pasti jika langkah pertama berhasil dan langkah kedua berhasil {}, gagal {}, belum pasti {}. Ini perkiraan dari riwayat.",route["progress"],risk(0),risk(1),risk(2)));
    }
    for pair in c["learning"]["branches"]
        .as_array()
        .into_iter()
        .flatten()
        .take(3)
    {
        if let (Some(a), Some(b), Some(p)) = (
            pair["from"].as_str(),
            pair["to"].as_str(),
            pair["p_gap_after_pass"].as_f64(),
        ) {
            lines.push(format!("Setelah {a} berhasil, perkiraan risiko hasil {b} gagal atau belum pasti adalah {:.0}% dari {} contoh awal yang berhasil. Hubungan ini belum membuktikan sebab.",100.*p,pair["samples"][0]));
        }
    }
    if let Some(count) = c["public_learning"]["count"].as_u64() {
        lines.push(format!("Ada {count} catatan internet. {} topik terkait sudah ditelusuri. Gunakan “catatan internet” untuk melihat sumber.",c["public_learning"]["related"].as_u64().unwrap_or(0)));
    }
    let g = &m["discovery"]["goal"];
    if let Some(domain) = g["domain"].as_str() {
        let why = match g["objective"].as_str() {
            Some("anticipate_failure") => "memeriksa risiko sebelum kegagalan berulang",
            Some("recover") => "memulihkan pemeriksaan setelah kegagalan",
            Some("resolve_uncertainty") => "melengkapi bukti yang belum pasti",
            Some("calibrate") => "menguji prediksi pada giliran baru",
            Some("reduce_bias") => "memperbaiki kalibrasi prediksi",
            _ => "menguji hasil pada variasi baru",
        };
        lines.push(format!("Tujuan dari pengalaman di {domain} adalah {why}. Kemajuan {} dari {}. Bukti berasal dari {} sesi.",g["progress"],g["target"],g["sessions"]));
    }
    if g["transfer_active"] == true {
        if let Some(source) = g["review"]["transfer"]["capability"].as_str() {
            lines.push(format!("Hasil terbaru dari {source} berkaitan dengan perkiraan risiko gagal {:.0}% pada pemeriksaan berikutnya. Hubungan ini belum membuktikan sebab akibat.", 100. * unit(&g["forecast"][1])));
        }
    }
    if let Some(p) = g["simulation"]["next"][1].as_f64() {
        lines.push(format!("Pola {} hasil terakhir memperkirakan risiko gagal {:.0}% pada pemeriksaan berikut dan {:.0}% pada pemeriksaan kedua. Angka ini hanya menunjukkan hubungan dalam urutan kejadian.",g["review"]["sequence"]["order"],100.*p,100.*unit(&g["simulation"]["second"][1])));
    }
    if let Some(d) = m["goal"]["domain"].as_str() {
        lines.push(format!("Tujuan latihan mandiri berikutnya adalah menguji pemeriksaan {d} secara sintetis. {} dari 3 tahap selesai.",m["goal"]["progress"]));
    } else {
        lines.push("Belum ada latihan baru yang jatuh tempo.".into())
    }
    if let Some(obj) = m["imagination"].as_object() {
        for (d, b) in obj {
            if d=="table_review" {
                if let Some(rate)=b["estimated_disagreement"].as_f64() {
                    lines.push(format!("Berdasarkan {} isian yang dapat dibandingkan, estimasi ketidakcocokan berikutnya {:.0}%. Ini perkiraan dari riwayat, bukan kebenaran isi tabel.",b["n"],100.*rate));
                }
                continue;
            }
            let n = count(&b["samples"]);
            if n == 0 {
                lines.push(format!("{d} belum memiliki bukti untuk perkiraan."));
                continue;
            }
            let recommendation = match b["strategy"].as_str() {
                Some("verify_first") => "Periksa ulang hasil sebelum menyimpulkan.",
                Some("defer" | "seek_evidence") => "Tunda langkah yang bergantung pada bukti ini.",
                _ => "Pertahankan prosedur pemeriksaan biasa.",
            };
            lines.push(format!("Simulasi {d} dari {n} observasi memperkirakan peluang pemeriksaan berikutnya lulus {:.0}%, gagal {:.0}%, belum pasti {:.0}%. Peluang lulus pada pemeriksaan kedua {:.0}%. {recommendation}",100.*unit(&b["p_next"][0]),100.*unit(&b["p_next"][1]),100.*unit(&b["p_next"][2]),100.*unit(&b["p_second"][0])));
        }
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        for script in [
            include_str!("schema.sql"),
            include_str!("forecast.sql"),
            include_str!("autonomy.sql"),
            include_str!("release.sql"),
        ] {
            db.execute_batch(script).unwrap();
        }
        db.execute("INSERT INTO policy VALUES(?,'unit',1)", [identity()])
            .unwrap();
        db
    }
    fn insert(db: &Connection, d: &str, t: u64, v: &str) {
        db.execute(
            "INSERT INTO reflections VALUES(?,?,?,?,?,NULL)",
            params![format!("{d}-{t}"), d, t, v, "test"],
        )
        .unwrap();
    }
    #[test]
    fn profile_v3_focus_ablation_and_rescue() {
        for domain in FIELDS {
            let db = db();
            let now = now_ms();
            for i in 1..=6 {
                insert(&db, domain, now - i, "pass");
            }
            let model = read_model(&db, now).unwrap();
            let observer = json!({"affect":{"KHAWATIR":1.0}});
            let mut slots = vec![];
            let mut mind = integrate(&model, &observer, domain, &mut slots);
            let forecast = mind["imagination"].clone();
            assert_eq!(slots.len(), 1);
            for (connected, expected) in [
                (true, "verify_first"),
                (false, "normal"),
                (true, "verify_first"),
            ] {
                focus(&mut mind, if connected { &slots } else { &[] });
                assert_eq!(mind["strategy"], expected, "{domain}");
                assert_eq!(mind["imagination"], forecast);
            }
            let mut neutral_slots = vec![];
            let mut neutral = integrate(&model, &json!({}), domain, &mut neutral_slots);
            focus(&mut neutral, &neutral_slots);
            assert_eq!(neutral["strategy"], "normal");
            assert_eq!(read_model(&db, now).unwrap(), model);
        }
    }
    #[test]
    fn history_is_bounded_and_simulation_is_not_memory() {
        let db = db();
        let now = now_ms();
        for i in 1..=100 {
            insert(
                &db,
                "files",
                now - i,
                if i % 2 == 0 { "fail" } else { "pass" },
            );
        }
        insert(&db, "files", now, "cancelled");
        insert(&db, "media", now + 1, "pass");
        insert(&db, "browser", now - MAX_AGE - 1, "fail");
        let m = read_model(&db, now).unwrap();
        assert_eq!(m["world"]["files"]["n"], 64);
        assert_eq!(m["memory"].as_array().unwrap().len(), 1);
        let sim = imagine(&m["world"]["files"], 0.);
        assert!(unit(&sim["p_next"][1]) > 0.90);
        assert!(unit(&sim["p_second"][0]) > 0.84);
        for key in ["p_next", "p_second"] {
            let sum: f64 = sim[key].as_array().unwrap().iter().map(unit).sum();
            assert!((sum - 1.).abs() < 1e-9);
        }
        assert_eq!(read_model(&db, now).unwrap(), m);
    }
    #[test]
    fn affect_intervention_changes_probe_not_permission() {
        for i in 0..100 {
            let bad = 0.08 + i as f64 / 1000.;
            let m =
                json!({"subject":"sample","world":{"files":{"n":30,"next":[0.97-bad,bad,0.03]}}});
            let run = |concern: f64| {
                let input =
                    json!({"affect":{"KHAWATIR":concern},"policy":{"priority":["media_verify"]}});
                let mut slots = vec![];
                let mut mind = integrate(&m, &input, "periksa file", &mut slots);
                focus(&mut mind, &slots);
                assert_eq!(input["policy"]["priority"], json!(["media_verify"]));
                assert!(mind.get("permission").is_none());
                (mind, slots)
            };
            let (cold, low) = run(0.);
            let (hot, high) = run(1.);
            assert!(low.is_empty());
            assert_eq!(high[0]["probe"], "workspace_read");
            assert_eq!(cold["strategy"], "normal");
            assert_eq!(hot["strategy"], "verify_first");
            assert_eq!(hot["self_model"], cold["self_model"]);
        }
    }
    #[test]
    fn evidence_changes_intrinsic_goal_and_drive_changes_tradeoff() {
        let db = db();
        let now = now_ms();
        for i in 1..=9 {
            insert(&db, "media", now - i, if i <= 5 { "fail" } else { "pass" });
        }
        let m = read_model(&db, now).unwrap();
        assert_eq!(motive(&m, 0., 0.)["domain"], "media");
        assert_eq!(motive(&m, 1., 0.)["domain"], "files");
        assert_eq!(motive(&m, 1., 1.)["domain"], "media");
        let high = integrate(&m, &json!({}), "hitung", &mut vec![]);
        assert_eq!(high["goal"]["reason"], "repair");
        let later = read_model(&db, now + 4 * DAY).unwrap();
        let low = integrate(&later, &json!({}), "hitung", &mut vec![]);
        assert!(unit(&low["affect"]["concern"]) < 0.07);
    }
    #[test]
    fn practice_is_durable_bounded_and_forgettable() {
        let mut db = db();
        let now = now_ms();
        for day in [0, 1, 7] {
            for _ in 0..6 {
                let tx = db.transaction().unwrap();
                idle(&tx, now + day * DAY, &Value::Null).unwrap();
                tx.commit().unwrap();
            }
        }
        let m = read_model(&db, now + 7 * DAY).unwrap();
        assert!(m["memory"].as_array().unwrap().is_empty());
        for d in FIELDS {
            assert_eq!(m["world"][d]["practice"]["passed"], 3);
            assert_eq!(m["world"][d]["n"], 0);
        }
        assert!(motive(&m, 0., 0.).is_null());
        assert_eq!(ledger::verify(&db, None).unwrap()["seq"], 15);
        assert!(motive(&read_model(&db, now + 30 * DAY).unwrap(), 0., 0.).is_object());
        clear(&db).unwrap();
        assert!(read_model(&db, now).unwrap()["world"]["files"]["practice"].is_null());
    }
    #[test]
    fn rollback_discards_simulated_progress() {
        let mut db = db();
        ledger::append(&db, "migration", &json!({"schema":4})).unwrap();
        let checkpoint = ledger::verify(&db, None).unwrap();
        let t = db.transaction().unwrap();
        idle(&t, now_ms(), &Value::Null).unwrap();
        drop(t);
        assert!(!initialized(&db).unwrap());
        assert_eq!(ledger::verify(&db, None).unwrap(), checkpoint);
    }
    #[test]
    fn nested_and_concurrent_perspectives_do_not_leak() {
        let mut state = json!({"policy":{"priority":[]}});
        cognition::attach(Path::new("unbound-test"), &mut state, "");
        let first = view(&state);
        assert!(first["binding"].is_string());
        cognition::bind_recall(&mut state, Some(&json!({"memory":"private raw string"})));
        assert_ne!(first["binding"], view(&state)["binding"]);
        assert!(!state.to_string().contains("private raw string"));
        scoped_turn(&state, || {
            assert_eq!(current(), view(&state));
            assert!(std::thread::spawn(current).join().unwrap().is_null());
            scoped_turn(&Value::Null, || assert!(current().is_null()));
            assert_eq!(current(), view(&state));
        });
        assert!(current().is_null());
        state["core_v8"]["mind"]["strategy"] = json!("injected");
        assert!(!cognition::valid(&state));
        assert!(view(&state).is_null());
        assert!(!describe(&state).contains("injected"));
    }
}

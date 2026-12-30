//! Offline replay on scalar timings only. There is no input execution in the simulator.
use super::*;

fn skill_id(key: &str) -> String {
    format!("learned-desktop-{key}")
}
fn valid(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|c| c.is_ascii_hexdigit())
}
fn runs(state: &State, key: &str) -> Vec<(u64, u64, u64)> {
    state
        .events
        .iter()
        .rev()
        .filter(|e| e["kind"] == "desktop_expectation" && e["selector"] == key)
        .take_while(|e| e["verified"] == true)
        .filter_map(|e| {
            Some((
                e["elapsed_ms"].as_u64()?.min(8000),
                e["attempts"].as_u64().unwrap_or(1),
                e["seq"].as_u64()?,
            ))
        })
        .take(16)
        .collect()
}
// Model the same capped linear backoff as wait_for. A readiness time is an upper
// bound from an observation, not a reconstruction of application state.
fn cost(ready: u64, interval: u64) -> (u64, u64) {
    let (mut elapsed, mut reads) = (0, 1);
    while elapsed < ready {
        elapsed += (interval * reads).min(125);
        reads += 1
    }
    (elapsed - ready, reads)
}
fn score(rows: &[(u64, u64, u64)], interval: u64) -> u64 {
    rows.iter()
        .filter(|r| r.1 > 1)
        .map(|r| {
            let (delay, reads) = cost(r.0, interval);
            delay + reads * 6
        })
        .sum()
}
fn compare(rows: &[(u64, u64, u64)], base: u64) -> Value {
    let split = rows.len() / 3;
    let (hold, train) = rows.split_at(split);
    let mut options = vec![base, 12, 25, 50, 75, 100];
    for &(ms, _, _) in train {
        for div in [1, 3, 6, 10] {
            options.push((ms / div).clamp(12, 100));
        }
    }
    options.sort_unstable();
    options.dedup();
    let best = *options
        .iter()
        .min_by_key(|&&p| (score(train, p), p.abs_diff(base)))
        .unwrap();
    let baseline = score(hold, base);
    let candidate = score(hold, best);
    let activate = rows.len() >= 6
        && train.iter().filter(|r| r.1 > 1).count() >= 3
        && hold.iter().filter(|r| r.1 > 1).count() >= 2
        && score(train, best) < score(train, base)
        && candidate * 10 <= baseline * 9
        && candidate < baseline
        && hold
            .iter()
            .filter(|r| r.1 > 1)
            .all(|r| cost(r.0, best).0 <= cost(r.0, base).0 + 10);
    json!({"active":activate,"tested":options.len(),"poll_ms":best,"base_ms":base,"held_out":split,"samples":rows.len(),
 "baseline_cost":baseline,"candidate_cost":candidate,"scope":"simulated_delay_plus_6_per_read","schedule":options,
 "replay":rows.iter().enumerate().map(|(i,r)|json!({"seq":r.2,"elapsed_ms":r.0,"attempts":r.1,"holdout":i<split,
 "baseline_delay_reads":cost(r.0,base),"candidate_delay_reads":cost(r.0,best)})).collect::<Vec<_>>()})
}
fn baseline(rows: &[(u64, u64, u64)]) -> u64 {
    let mut times = rows.iter().take(8).map(|r| r.0).collect::<Vec<_>>();
    if times.len() < 3 {
        return 25;
    }
    times.sort_unstable();
    (times[times.len() / 2] / 4).clamp(12, 100)
}
fn evaluate(state: &State) -> Value {
    let mut decisions = serde_json::Map::new();
    for e in state
        .events
        .iter()
        .rev()
        .filter(|e| e["kind"] == "desktop_expectation")
    {
        let Some(key) = e["selector"].as_str().filter(|k| valid(k)) else {
            continue;
        };
        if decisions.contains_key(key) {
            continue;
        }
        let rows = runs(state, key);
        let mut result = compare(&rows, baseline(&rows[rows.len() / 3..]));
        result["last_seq"] = e["seq"].clone();
        decisions.insert(key.to_string(), result);
        if decisions.len() >= 16 {
            break;
        }
    }
    Value::Object(decisions)
}
fn latest(state: &State) -> u64 {
    state
        .events
        .iter()
        .rev()
        .find(|e| e["kind"] == "desktop_expectation")
        .and_then(|e| e["seq"].as_u64())
        .unwrap_or(0)
}
pub(crate) fn train(dir: &Path) -> Result<(), String> {
    let snapshot = load(dir)?;
    let seq = latest(&snapshot);
    if seq == 0 || snapshot.desktop["through"] == seq {
        return Ok(());
    }
    let decisions = evaluate(&snapshot);
    transaction(dir, |state| {
        if latest(state) != seq {
            return json!({"kind":"desktop_lab_stale"});
        }
        let n = decisions
            .as_object()
            .unwrap()
            .values()
            .filter(|s| s["active"] == true)
            .count();
        state.desktop = json!({"through":seq,"decisions":decisions});
        json!({"kind":"desktop_lab","through":seq,"promoted":n})
    })?;
    Ok(())
}
fn applicable(state: &State, key: &str) -> Option<u64> {
    let d = &state.desktop["decisions"][key];
    if d["active"] != true || !valid(key) {
        return None;
    }
    let rows = runs(state, key);
    if rows.len() < 6 || !rows.iter().any(|r| d["last_seq"] == r.2) {
        return None;
    }
    let p = d["poll_ms"].as_u64()?;
    (12..=100).contains(&p).then_some(p)
}
pub(super) fn interval(state: &State, key: &str) -> Option<u64> {
    let p = applicable(state, key)?;
    (!crate::cap_is_disabled("skills", &skill_id(key))).then_some(p)
}
pub(crate) fn catalog(dir: &Path) -> Vec<Value> {
    let Ok(s) = load(dir) else { return vec![] };
    s.desktop["decisions"].as_object().into_iter().flat_map(|m|m.keys()).filter_map(|k|{
 let p=interval(&s,k)?;
 Some(json!({"id":skill_id(k),"name":"Desktop wait strategy","description":"DNOI adaptive foreground verification timing","version":s.desktop["decisions"][k]["last_seq"],"poll_ms":p,"content":format!("Check immediately, then back off by {p} ms per attempt up to 125 ms. Preserve deadline, focus and permission. Never repeat an input.")}))
 }).collect()
}
pub(crate) fn report(dir: &Path) -> String {
    if train(dir).is_err() {
        return "Riwayat latihan tidak tersedia.".into();
    }
    let Ok(s) = load(dir) else {
        return "Riwayat latihan tidak terbaca.".into();
    };
    let mut out=vec![format!("Lab desktop lokal. {} skill aktif. Pengujian hanya memakai simulasi waktu, tanpa input desktop.",catalog(dir).len())];
    for (k, v) in s.desktop["decisions"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.iter())
        .take(16)
    {
        if !valid(k) {
            continue;
        }
        out.push(format!(
            "{} — {} sampel, {} strategi, {} sampel uji. Biaya simulasi {} → {}. {}",
            &k[..8],
            v["samples"],
            v["tested"],
            v["held_out"],
            v["baseline_cost"],
            v["candidate_cost"],
            interval(&s, k)
                .map(|p| format!("Aktif {p} ms."))
                .unwrap_or_else(|| "Tetap gunakan aturan dasar.".into())
        ));
    }
    if out.len() == 1 {
        out.push("Belum ada riwayat wait_for.".into())
    }
    out.join("\n")
}
pub(crate) fn spawn() {
    std::thread::spawn(|| loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
        let dir = crate::data_dir();
        let Ok(epoch) = crate::cognition_v5::guard(&dir, None) else {
            continue;
        };
        let idle = crate::turns()
            .try_lock()
            .map(|ts| {
                ts.values()
                    .all(|t| t.try_lock().is_ok_and(|s| s.state != "RUNNING"))
            })
            .unwrap_or(false);
        if idle {
            let _ = train(&dir);
            let _ = crate::simbion::continual::settle_pending();
            let _ = crate::simbion::continual::werkudara::idle(epoch);
            if let Err(e) = crate::simbion::continual::autonomy::idle(epoch) {
                if e.to_string() != "BUSY" {
                    eprintln!("DNOI: latihan latar tertunda, akan diperiksa saat idle.");
                }
            }
            #[cfg(not(test))]
            let _ = crate::simbion::continual::world::tick(epoch);
        }
    });
}
#[test]
fn isolated_compilation_heldout_and_retirement() {
    let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(12)));
    let key = digest(b"test");
    for _ in 0..6 {
        sample(&dir, &key, 90, true, 25, 4);
    }
    train(&dir).unwrap();
    let s = load(&dir).unwrap();
    assert!(applicable(&s, &key).is_some());
    assert_eq!(catalog(&dir).len(), 1);
    assert_eq!(desktop_poll(&dir, &key), applicable(&s, &key).unwrap());
    assert_eq!(
        s.desktop["decisions"][&key]["replay"]
            .as_array()
            .unwrap()
            .len(),
        6
    );
    train(&dir).unwrap();
    assert_eq!(s.seq, load(&dir).unwrap().seq);
    sample(&dir, &key, 2000, false, 25, 12);
    assert_eq!(desktop_poll(&dir, &key), 25);
    assert!(catalog(&dir).is_empty());
    assert_eq!(compare(&[(0, 1, 1); 8], 25)["active"], false);
    let mut mixed = [(90, 4, 0); 6];
    mixed[0] = (22, 2, 1);
    mixed[1] = (22, 2, 2);
    assert_eq!(compare(&mixed, 22)["active"], false);
    std::fs::remove_dir_all(dir).unwrap();
}
pub(crate) fn sample(
    dir: &Path,
    key: &str,
    elapsed: u64,
    matched: bool,
    poll: u64,
    attempts: u64,
) -> Value {
    transaction(dir,|_|json!({"kind":"desktop_expectation","selector":key,"scope":"foreground_match_within_budget","verified":matched,"elapsed_ms":elapsed,"poll_ms":poll,"attempts":attempts}))
 .unwrap_or_else(|_|json!({"persisted":false}))
}

//! Cross-module acceptance tests. Every write stays in a disposable profile.
use super::*;
use serde_json::json;

fn fixture() -> PathBuf {
    let path = std::env::temp_dir().join(format!("damar-check-{}", hex_bytes(&random_bytes(12))));
    fs::create_dir(&path).unwrap();
    path
}
#[test]
fn contradictory_evidence_cannot_create_a_skill() {
    let dir = fixture();
    let path = dir.join("private.json");
    for n in 0..8 {
        let result = dnoi::runtime::commit(
            &dir,
            "workspace_write",
            &path,
            "private.json",
            json!({"field":n}).to_string().as_bytes(),
        )
        .unwrap();
        assert_eq!(result["dnoi"]["persisted"], false);
        let mut out = json!({"ok":true,"result":result,"witness":{"matched":n%2==0},"procedure":{"matched":n%2==1}});
        dnoi::runtime::settle(&dir, "workspace_write", &path, &mut out);
        assert_eq!(out["result"]["dnoi"]["verified"], false);
        assert_eq!(out["ok"], false);
        let persisted = fs::read(dir.join("dnoi-beliefs.json")).unwrap();
        dnoi::runtime::settle(&dir, "workspace_write", &path, &mut out);
        assert_eq!(fs::read(dir.join("dnoi-beliefs.json")).unwrap(), persisted);
    }
    assert!(dnoi::learning::catalog(&dir).is_empty());
    let result =
        dnoi::runtime::commit(&dir, "workspace_write", &path, "private.json", b"{}").unwrap();
    let mut lost =
        json!({"ok":true,"result":result,"witness":{"matched":null,"gap":"UNAVAILABLE"}});
    dnoi::runtime::settle(&dir, "workspace_write", &path, &mut lost);
    assert!(lost["result"]["dnoi"]["verified"].is_null());
    assert!(dnoi::learning::catalog(&dir).is_empty());
    fs::remove_dir_all(dir).unwrap();
}
#[test]
fn learning_writers_respect_exclusive_locks_and_recover() {
    let dir = fixture();
    let path = dir.join("x.json");
    let beliefs = fs::File::create(dir.join("dnoi-beliefs.lock")).unwrap();
    let procedures = fs::File::create(dir.join("evolution-live.lock")).unwrap();
    beliefs.lock().unwrap();
    procedures.lock().unwrap();
    let record = || dnoi::runtime::record(&dir, "workspace_read", "fresh", "workspace", Some(true));
    let learn = || dnoi::learning::learn(&dir, &path, b"{}", Some(true));
    assert_eq!(record()["persisted"], false);
    assert_eq!(learn()["error"], "EVOLUTION_BUSY");
    drop(beliefs);
    drop(procedures);
    assert_eq!(record()["persisted"], true);
    assert!(learn()["seq"].is_u64());
    fs::remove_dir_all(dir).unwrap();
}
#[test]
fn long_replay_survives_window_eviction() {
    let dir = fixture();
    let before = cognition_v5::begin(&dir);
    let first = cognition_v5::finish(&dir, &before, "first", &[], "neutral").unwrap();
    let path = dir.join("cognition-v5/runtime.json");
    let mut state = read_json_file(&path);
    // Fill the bounded journal without 127 redundant Node launches. Perform
    // the eviction, reload and both attempted replays through the real observer.
    for n in 2..=128 {
        let mut row = first.clone();
        row["id"] = json!(format!("turn-{n}"));
        row["sequence"] = json!(n);
        state["episodes"].as_array_mut().unwrap().push(row);
    }
    state["turns"] = json!(128);
    atomic_write(&path, state.to_string().as_bytes()).unwrap();
    cognition_v5::finish(&dir, &before, "next", &[], "neutral").unwrap();
    let replay = cognition_v5::finish(&dir, &before, "first", &[], "neutral").unwrap();
    assert_eq!(replay["archived"], true);
    assert_eq!(
        cognition_v5::finish(&dir, &before, "first", &[], "different").unwrap_err(),
        "V5_EPISODE_CONFLICT"
    );
    assert_eq!(read_json_file(&path)["turns"], 129);
    fs::remove_dir_all(dir).unwrap();
}
#[test]
#[ignore = "dedicated process for cold versus warm timing and full registry capture"]
fn evidence() {
    let start = std::time::Instant::now();
    let mut result = evolution::summary();
    let cold = start.elapsed().as_micros();
    result["counts"] = json!(false);
    let mut times = vec![];
    for _ in 0..200 {
        let then = std::time::Instant::now();
        let fresh = evolution::summary();
        times.push(then.elapsed().as_nanos());
        assert_ne!(fresh["counts"], false);
    }
    let dir = fixture();
    let prior = dnoi::summary(&dir);
    dnoi::runtime::record(&dir, "observe", "readback", "fixture", Some(true));
    assert_ne!(prior["beliefs"], dnoi::summary(&dir)["beliefs"]);
    fs::remove_dir_all(dir).unwrap();
    let again = std::time::Instant::now();
    let report = evolution::run_suite();
    println!(
        "timings={}",
        json!({"cold_us":cold,"rerun_us":again.elapsed().as_micros(),"warm_ns":times})
    );
    println!("registry={report}");
    assert_eq!(report["failed"], 0);
}

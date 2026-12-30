use super::*;
fn scratch() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    db.execute_batch(include_str!("forecast.sql")).unwrap();
    db.execute_batch(include_str!("autonomy.sql")).unwrap();
    db
}
#[test]
fn spaced_practice_has_no_live_effects_or_instant_catchup() {
    let db = scratch();
    let t = now_ms();
    for (i, d) in [0u64, 1, 7, 30].iter().enumerate() {
        let now = t + d * autonomy::DAY;
        practice::tick(&db, now).unwrap();
        practice::tick(&db, now).unwrap();
        let tracks = practice::summary(&db).unwrap();
        assert_eq!(tracks.len(), 2);
        for tr in &tracks {
            assert_eq!(tr["stage"], i + 1, "{tr}");
            assert_eq!(tr["failures"], 0);
            assert_eq!(tr["last"]["passed"], true);
        }
        practice::tick(&db, now + 1).unwrap();
        assert_eq!(practice::summary(&db).unwrap(), tracks);
    }
    for table in ["episodes", "reflections", "skills", "forecasts", "receipts"] {
        assert_eq!(
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, usize>(0))
                .unwrap(),
            0
        );
    }
    db.execute(
        "UPDATE retention SET stage=1,next_due=0,recipe='corrupt' WHERE track='panel'",
        [],
    )
    .unwrap();
    practice::tick(&db, t + 30 * autonomy::DAY).unwrap();
    let panel = &practice::summary(&db).unwrap()[0];
    assert_eq!(panel["stage"], 1);
    assert_eq!(panel["failures"], 1);
}
#[test]
fn peer_forecast_only_uses_other_domains_with_observed_labels() {
    let db = scratch();
    let p = json!({"samples":0,"p_success":0.5,"predictor_version":"readback-beta-1"});
    for (i, (app, y)) in [
        ("photo", Some(true)),
        ("photo", Some(true)),
        ("video", Some(true)),
        ("document", None),
        ("subtitle", Some(false)),
    ]
    .iter()
    .enumerate()
    {
        let id = format!("id-{i}");
        db.execute(
            "INSERT INTO episodes VALUES(?,?, 'rev','g',?,'b',3)",
            params![id, app, now_ms()],
        )
        .unwrap();
        cognition::score(&db, &id, &p, *y).unwrap();
    }
    let other = autonomy::peer(&db, "subtitle", &p).unwrap().unwrap();
    assert_eq!(other["n"], 3);
    assert_eq!(other["domains"], 2);
    assert_eq!(other["probability"], 0.65);
    let mut predicted = p.clone();
    predicted["peer"] = other;
    autonomy::reflect_effect(&db, "id-4", "subtitle", now_ms(), "failed", &predicted).unwrap();
    let data = autonomy::summary(&db).unwrap();
    assert_eq!(data["transfer"][0]["pairs"], 1);
    assert!(data["transfer"][0]["transfer_brier"].as_f64().unwrap() > 0.25);
    assert_eq!(data["promotion"], false);
    assert!(autonomy::peer(&db, "photo", &p).unwrap().is_none());
}
pub(super) fn live_checks() {
    // Re-open a real v2 workspace, without altering the database in the main fixture.
    let original = workspace_root();
    unsafe {
        std::env::set_var("DAMAR_WORKSPACE", original.join("v2"));
    }
    {
        let db = Connection::open(path()).unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(include_str!("forecast.sql")).unwrap();
        db.execute("INSERT INTO policy VALUES(?, 'old', 1)", [identity()])
            .unwrap();
        db.execute(
            "INSERT INTO episodes VALUES('old','photo','r','old',?,'v2',1)",
            [now_ms()],
        )
        .unwrap();
        db.execute(
            "INSERT INTO receipts(action_id,status) VALUES('old','unknown')",
            [],
        )
        .unwrap();
    }
    let migrated = control(&json!({"op":"status"})).unwrap();
    assert_eq!(migrated["autonomy"]["reflections"], 1);
    assert_eq!(migrated["unknown"], 1);
    autonomy::idle(0).unwrap();
    let reopened = control(&json!({"op":"status"})).unwrap();
    assert_eq!(reopened["autonomy"]["goals"][0]["state"], "inspect");
    unsafe {
        std::env::set_var("DAMAR_WORKSPACE", original);
    }
    let status = || control(&json!({"op":"status"})).unwrap()["autonomy"].clone();
    let epoch = cognition_v5::guard(&data_dir(), None).unwrap();
    let sample = |name: &str, ok: bool| json!({"name":name,"args":{"path":"SECRET-PATH"},"result":{"ok":true,"result":{"dnoi":{"verified":ok}}}});
    let fail = sample("workspace_write", false);
    let pass = sample("workspace_write", true);
    let media = sample("media_verify", true);
    let record = |id: &str, calls: &[Value]| autonomy::record_turn(id, calls, epoch).unwrap();
    assert!(autonomy::record_turn("stale", &[fail.clone()], epoch + 1).is_err());
    assert_eq!(status()["reflections"], 0);
    record("first", &[fail.clone(), pass.clone()]);
    record("first", &[pass.clone()]);
    let a = status();
    assert_eq!(a["reflections"], 1);
    assert_eq!(a["goals"][0]["state"], "practice");
    assert!(!a.to_string().contains("SECRET-PATH"));
    let cycle = cognition_v5::begin_task(&data_dir(), "simpan file");
    assert_eq!(cycle["core_v8"]["goals"][0]["domain"], "files");
    assert_eq!(cycle["policy"]["priority"][0], "workspace_read");
    std::thread::sleep(Duration::from_millis(10));
    for id in ["a", "b", "c"] {
        record(id, &[pass.clone(), media.clone()]);
    }
    assert_eq!(status()["goals"][0]["state"], "met");
    assert_eq!(status()["workflows"][0]["turns"], 3);
    let cycle = cognition_v5::begin_task(&data_dir(), "periksa file video");
    assert_eq!(
        cycle["core_v8"]["workspace"]["slots"][0]["reason"],
        "OBSERVED_CHECK_SEQUENCE"
    );
    assert_eq!(cycle["policy"]["priority"][0], "media_verify");
    let other = cognition_v5::begin_task(&data_dir(), "hitung angka");
    assert!(other["core_v8"]["workspace"]["slots"]
        .as_array()
        .unwrap()
        .is_empty());
    let mut conflict = pass;
    conflict["result"]["witness"] = json!({"matched":false});
    record("later", &[conflict]);
    assert_eq!(status()["workflows"], json!([]));
    assert_eq!(status()["goals"][0]["state"], "practice");
    assert!(autonomy::idle(epoch + 1).is_err());
    assert_eq!(status()["practice"], json!([]));
    autonomy::idle(epoch).unwrap();
    autonomy::idle(epoch).unwrap();
    assert_eq!(status()["practice"][1]["stage"], 1);
    assert!(autonomy::report().contains("1/4"));
    control(&json!({"op":"forget"})).unwrap();
    assert_eq!(status()["reflections"], 0);
    assert_eq!(status()["goals"], json!([]));
    assert_eq!(status()["practice"], json!([]));
}

#[test]
#[ignore = "Runs two real one-minute idle intervals in an isolated process"]
fn unattended_two_intervals() {
    if std::env::var_os("DAMAR_IDLE_CHILD").is_none() {
        let base =
            std::env::temp_dir().join(format!("damar-idle-{}", hex_bytes(&random_bytes(12))));
        fs::create_dir(&base).unwrap();
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "simbion::continual::autonomy_tests::unattended_two_intervals",
                "--ignored",
                "--nocapture",
            ])
            .env("DAMAR_IDLE_CHILD", "1")
            .env("DAMAR_RUST_DATA_DIR", base.join("data"))
            .env("DAMAR_WORKSPACE", base.join("work"))
            .status()
            .unwrap();
        fs::remove_dir_all(&base).unwrap();
        assert!(result.success());
        return;
    }
    assert!(!path().exists());
    crate::dnoi::learning::desktop_lab::spawn();
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(145) {
        std::thread::sleep(Duration::from_secs(2));
        if !path().exists() {
            continue;
        }
        let current = summary(&data_dir());
        if let Some(tracks) = current["autonomy"]["practice"].as_array() {
            if tracks.len() == 2 && tracks.iter().all(|t| t["stage"] == 1) {
                assert_eq!(current["episodes"], 0);
                assert_eq!(current["autonomy"]["reflections"], 0);
                assert!(!workspace_root().exists());
                println!(
                    "idle_seconds={} tracks={tracks:?}",
                    start.elapsed().as_secs()
                );
                return;
            }
        }
    }
    panic!("Expected two scheduled exercises without an incoming message");
}

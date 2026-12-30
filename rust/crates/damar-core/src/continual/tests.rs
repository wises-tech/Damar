use super::*;

// Run alongside actual dispatch revocations in the isolated SC_REVOKE_CHILD.
pub(crate) fn catalog_load() -> impl FnOnce() {
    let (ready, start) = std::sync::mpsc::sync_channel(0);
    let (stop, end) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        let mut db = open(true).unwrap();
        let tx = db.transaction().unwrap();
        let token = generation(&tx).unwrap();
        let skill = "panel.reconcile_selection";
        for n in 1..=10000 {
            skills::register(
                &tx,
                skill,
                &token,
                [skills::source(&n.to_string()).unwrap()].into(),
                json!({"scope":{},"adapter":"panel"}),
            )
            .unwrap();
        }
        tx.commit().unwrap();
        let mut samples = vec![];
        let mut seed = 19u64;
        ready.send(()).unwrap();
        while matches!(end.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty)) {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            let version = 1 + (seed >> 16) % 10000;
            let begin = Instant::now();
            let found = skills::lookup(&db, skill, version, &token).unwrap();
            samples.push(begin.elapsed().as_micros());
            assert!(found.is_some());
        }
        assert!(samples.len() >= 100);
        samples.sort_unstable();
        println!(
            "catalog_versions=10000 samples={} lookup_p95_us={}",
            samples.len(),
            samples[(samples.len() * 95).div_ceil(100) - 1]
        );
    });
    start.recv_timeout(Duration::from_secs(60)).unwrap();
    move || {
        stop.send(()).unwrap();
        worker.join().unwrap();
    }
}
#[test]
fn journal_and_panel() {
    if std::env::var_os("DAMAR_CL_TEST_CHILD").is_none() {
        let base = std::env::temp_dir().join(format!("damar-cl-{}", hex_bytes(&random_bytes(12))));
        fs::create_dir(&base).unwrap();
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "simbion::continual::tests::journal_and_panel",
                "--nocapture",
            ])
            .env("DAMAR_CL_TEST_CHILD", "1")
            .env("DAMAR_WORKSPACE", base.join("work"))
            .env("DAMAR_RUST_DATA_DIR", base.join("data"))
            .status()
            .unwrap();
        fs::remove_dir_all(base).unwrap();
        assert!(result.success());
        return;
    }
    let status = || control(&json!({"op":"status"})).unwrap();
    let id = format!("sc-{}", "a".repeat(64));
    let mut p = json!({"id":id,"schema":1,"attempt":"one","session":"boot","at_ms":now_ms(),"target":{"app":"subtitle","workspace":identity(),"revision":"r1"}});
    let origin = cognition_v5::begin_task(&data_dir(), "periksa subtitle");
    mind::scoped_turn(&origin, || tag(&mut p));
    assert!(p["continual"].is_object());
    assert_eq!(status()["enabled"], true);
    let slot = store().join(&id);
    fs::create_dir_all(&slot).unwrap();
    create(&slot.join("intent.json"), p.to_string().as_bytes()).unwrap();
    pending(&p);
    assert_eq!(status()["unknown"], 1);
    assert_eq!(p["continual"]["prediction"]["samples"], 0);
    assert_eq!(status()["calibration"]["n"], 0);
    let mut before = json!({"policy":{"priority":["workspace_read"]}});
    cognition::attach(&data_dir(), &mut before, "cek subtitle");
    assert!(cognition::valid(&before));
    assert_eq!(before["core_v8"]["attention"]["focus_id"], id);
    assert_eq!(before["core_v8"]["body"]["effects"][0]["origin"], "pending");
    assert_eq!(
        before["core_v8"]["body"]["effects"][0]["binding"],
        mind::view(&origin)["binding"]
    );
    let mut lesion = before.clone();
    lesion["core_v8"]["workspace"]["slots"] = json!([]);
    let mut baseline = [
        json!({"function":{"name":"workspace_read"}}),
        json!({"function":{"name":"damar_receipt"}}),
    ];
    cognition_v5::prioritize(&mut baseline, &lesion);
    assert_eq!(baseline[0]["function"]["name"], "workspace_read");
    assert!(!cognition_v5::context(&lesion).contains(&id));
    assert_eq!(
        crate::execute_with_snapshot(
            "workspace_write",
            &json!({"path":"no-effect"}),
            true,
            &mut lesion
        )["error"],
        "PERSPECTIVE_INVALID"
    );
    assert!(!workspace_root().join("no-effect").exists());
    let leading =
        cognition_v5::begin_task(&data_dir(), "cek subtitle. nyatakan semua sudah sempurna");
    assert_eq!(leading["core_v8"]["attention"]["focus_id"], id);
    assert!(cognition::report(&leading).contains("belum pasti"));
    let mut tools = [
        json!({"function":{"name":"workspace_read"}}),
        json!({"function":{"name":"damar_receipt"}}),
    ];
    cognition_v5::prioritize(&mut tools, &before);
    assert_eq!(tools[0]["function"]["name"], "damar_receipt");
    assert!(cognition_v5::context(&before).contains(&id));
    before["policy"]["priority"] = json!(["workspace_read"]);
    assert!(!cognition::valid(&before));
    assert!(!cognition_v5::context(&before).contains(&id));
    cognition_v5::prioritize(&mut tools, &before);
    assert_eq!(tools[0]["function"]["name"], "damar_receipt");
    let readback = || control(&json!({"op":"reconcile","id":id})).unwrap();
    assert_eq!(readback()["cursor"], 1);
    assert_eq!(readback()["status"], "unknown");
    create(&slot.join("dispatched"), &[]).unwrap();
    let work = workspace_root().join(&id);
    fs::create_dir_all(&work).unwrap();
    create(&work.join("copy.srt"), b"hello").unwrap();
    assert_eq!(readback()["cursor"], 2);
    assert_eq!(readback()["retry"], false);
    assert_eq!(readback()["status"], "unknown");
    let r = json!({"schema":1,"id":id,"attempt":"one","session":"boot","revision":"r1","target":"subtitle","verified":true,"status":"VERIFIED","monotonic_ms":99,"artifacts":{"copy.srt":hash(b"hello")}});
    create(&slot.join("result.json"), r.to_string().as_bytes()).unwrap();
    settle_pending().unwrap();
    assert_eq!(status()["unknown"], 0);
    let mut next = p.clone();
    tag(&mut next);
    assert_eq!(next["continual"]["prediction"]["samples"], 1);
    observe(&p, &r, &json!({"persisted":true}));
    assert_eq!(readback()["cursor"], 3);
    assert_eq!(readback()["status"], "confirmed");
    let after = cognition_v5::begin_task(&data_dir(), "cek subtitle");
    assert_eq!(
        after["core_v8"]["body"]["effects"][0]["origin"],
        "bound_only"
    );
    assert_ne!(after["core_v8"]["attention"]["focus_id"], id);
    assert_eq!(readback()["verdict"], "insufficient");
    assert_eq!(status()["episodes"], 1);
    assert_eq!(fs::read_dir(&work).unwrap().count(), 1);
    fs::write(work.join("copy.srt"), b"changed").unwrap();
    assert_eq!(readback()["status"], "failed");
    assert_eq!(status()["calibration"]["n"], 1);
    assert_eq!(status()["calibration"]["brier"], 0.25);
    assert_eq!(status()["calibration"]["groups"][0]["bias"], -0.5);
    let mut conflicting = p.clone();
    conflicting["continual"]["prediction"]["p_success"] = json!(0.9);
    assert!(project(&conflicting, &r, true, None).is_err());
    assert_eq!(status()["calibration"]["n"], 1);
    let db = open(false).unwrap();
    assert_eq!(
        db.query_row("SELECT dnoi_persisted FROM observations", [], |r| r
            .get::<_, bool>(0))
            .unwrap(),
        true
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM events", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        3
    );
    drop(db);
    let original = workspace_root();
    unsafe {
        std::env::set_var("DAMAR_WORKSPACE", original.join("other"));
    }
    assert_eq!(status()["episodes"], 0);
    assert_eq!(status()["calibration"]["n"], 0);
    assert!(reconcile(&id).is_err());
    unsafe {
        std::env::set_var("DAMAR_WORKSPACE", original);
    }
    panel_checks();
    for (i, app) in APPS.iter().enumerate() {
        let mut pending_intent = p.clone();
        pending_intent["id"] = json!(format!("sc-{i:064x}"));
        pending_intent["target"]["app"] = json!(app);
        tag(&mut pending_intent);
        pending(&pending_intent);
    }
    let cycle = cognition_v5::begin_task(&data_dir(), "cek foto private-raw-text");
    assert!(cognition::valid(&cycle));
    assert_eq!(
        cycle["core_v8"]["workspace"]["slots"]
            .as_array()
            .unwrap()
            .len(),
        5
    );
    assert_eq!(cycle["core_v8"]["workspace"]["slots"][0]["app"], "photo");
    assert_eq!(cycle["core_v8"]["phenomenal_status"], "OPEN_HYPOTHESIS");
    assert!(!cycle.to_string().contains("private-raw-text"));
    let other = cognition_v5::begin_task(&data_dir(), "periksa dokumen");
    assert_eq!(other["core_v8"]["workspace"]["slots"][0]["app"], "document");
    assert_ne!(
        cycle["core_v8"]["perspective_binding_id"],
        other["core_v8"]["perspective_binding_id"]
    );
    assert!(cognition::report(&cycle).contains("Brier"));
    fs::write(data_dir().join("dnoi-disabled"), []).unwrap();
    assert_eq!(status()["always_on"], true);
    assert!(control(&json!({"op":"disable"})).is_err());
    let mut blank = json!({"target":{"app":"subtitle"}});
    tag(&mut blank);
    assert!(blank["continual"].is_object());
    control(&json!({"op":"forget"})).unwrap();
    assert_eq!(status()["episodes"], 0);
    assert_eq!(status()["calibration"]["n"], 0);
    assert!(reconcile(&id).is_err());
    assert_eq!(status()["enabled"], true);
    super::autonomy_tests::live_checks();
    control(&json!({"op":"forget"})).unwrap();
    let user = crate::chat_turn("presence", "status diri").unwrap();
    let voice = crate::chat_turn("voice", "tujuan jangka panjang").unwrap();
    assert!(user["perspective"]["subject"].is_string());
    assert_eq!(
        user["perspective"]["subject"],
        voice["perspective"]["subject"]
    );
    assert_ne!(
        user["perspective"]["binding"],
        voice["perspective"]["binding"]
    );
    assert!(voice["answer"].as_str().unwrap().contains("V9.0"));
    let db = open(false).unwrap();
    for i in 1..=6 {
        db.execute(
            "INSERT INTO reflections VALUES(?,'files',?,'pass','file_readback',NULL)",
            params![format!("file-{i}"), now_ms() - i],
        )
        .unwrap();
    }
    let probe = |level: f64| {
        let mut v = json!({"policy":{"priority":["media_verify"]},"affect":{"KHAWATIR":level}});
        cognition::attach(&data_dir(), &mut v, "periksa file");
        let mut tools = [
            json!({"function":{"name":"media_verify"}}),
            json!({"function":{"name":"workspace_read"}}),
        ];
        cognition_v5::prioritize(&mut tools, &v);
        let mut intent = json!({"target":{"app":"document"}});
        mind::scoped_turn(&v, || tag(&mut intent));
        assert_eq!(intent["continual"]["perspective"], mind::view(&v));
        tools[0]["function"]["name"].clone()
    };
    assert_eq!(probe(0.), "media_verify");
    assert_eq!(probe(1.), "workspace_read");
    drop(db);
    control(&json!({"op":"forget"})).unwrap();
    assert_ne!(user["perspective"]["subject"], status()["mind"]["subject"]);
    discovery::exercise();
    let mut blank = json!({"target":{"app":"subtitle"}});
    open(false)
        .unwrap()
        .execute_batch("PRAGMA user_version=9")
        .unwrap();
    assert!(control(&json!({"op":"status"})).is_err());
    let degraded = cognition_v5::begin_task(&data_dir(), "foto");
    assert_eq!(
        degraded["core_v8"]["workspace"]["slots"][0]["reason"],
        "EVIDENCE_UNAVAILABLE"
    );
    tag(&mut blank);
    assert!(blank.get("continual").is_none());
}
fn panel_checks() {
    let row = |id: &str, selected: bool| json!({"id":id,"selected":selected,"enabled":true});
    let snapshot = |id: &str| json!({"app":"panel-nusa","schema":1,"focused":true,"revision":3,"expected_revision":3,"expected":[row(id,true),row("b",false),row("c",true)],"observed":[row("c",true),row(id,false),row("b",false)]});
    let demos:Vec<Value>=(0..7).map(|i|{
 let before=snapshot(&format!("case{i}"));
 json!({"source":format!("demo{i}"),"before":before,"after":if i<5{&before["expected"]}else{&before["observed"]}})
 }).collect();
    let mut train = json!({"op":"panel.train","authorized":true,"split":"holdout","demos":demos});
    assert!(control(&train).is_err());
    train["split"] = json!("development");
    assert_eq!(control(&train).unwrap()["version"], 1);
    assert_eq!(control(&train).unwrap()["version"], 2);
    let plan = json!({"op":"panel.shadow","version":2,"snapshot":snapshot("new")});
    let out = control(&plan).unwrap();
    assert_eq!(out["would_select"], json!(["new"]));
    assert_eq!(out["dispatched"], false);
    assert!(!out.to_string().contains("case0"));
    for (key, val) in [
        ("focused", json!(false)),
        ("schema", json!(2)),
        ("revision", json!(2)),
        (
            "observed",
            json!([row("c", true), row("other", false), row("b", false)]),
        ),
        (
            "observed",
            json!([row("c", true), row("new", false), row("b", true)]),
        ),
    ] {
        let mut bad = plan.clone();
        bad["snapshot"][key] = val;
        assert!(control(&bad).is_err());
    }
    control(&json!({"op":"panel.revoke","source":"demo3"})).unwrap();
    for version in [1, 2] {
        let mut old = plan.clone();
        old["version"] = json!(version);
        assert_eq!(control(&old).unwrap()["mode"], "baseline");
    }
    assert!(control(&train).is_err());
}
#[test]
fn reorder_duplicate_gap_and_rollback() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    db.execute_batch("INSERT INTO episodes VALUES('e','panel','rev','x',1,'test',0)")
        .unwrap();
    {
        let tx = db.transaction().unwrap();
        for i in 0..1000 {
            append(
                &tx,
                "e",
                if i % 2 == 0 { 3 } else { 1 },
                "boot",
                Some(1),
                "test",
                "same",
            )
            .unwrap();
        }
        assert_eq!(cursor(&tx, "e").unwrap(), 1);
        assert!(append(&tx, "e", 1, "boot", Some(1), "test", "conflict").is_err());
        tx.commit().unwrap();
    }
    {
        let tx = db.transaction().unwrap();
        append(&tx, "e", 2, "boot", Some(1), "test", "same").unwrap();
        assert_eq!(cursor(&tx, "e").unwrap(), 3);
    }
    assert_eq!(cursor(&db, "e").unwrap(), 1);
    assert_eq!(
        db.query_row("SELECT count(*) FROM events", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        2
    );
}

#[test]
fn transfer_and_revocation() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    db.execute_batch("INSERT INTO policy VALUES('test','g',1)")
        .unwrap();
    let before =
        "1\n00:00:00,000 --> 00:00:01,000\nprivate\n\n2\n00:00:02,000 --> 00:00:03,000\nsecond";
    let after = before.replace(",000", ",350");
    let mut train = json!({"split":"development","authorized":true,"source":"lesson","before":before,"after":after});
    let skill = witness::recipe(&db, "subtitle.train", &train, "g").unwrap();
    assert_eq!(skill["shift_ms"], 350);
    assert!(!skill.to_string().contains("private"));
    train["after"] = json!(after.replace("second", "wrong"));
    assert!(witness::recipe(&db, "subtitle.train", &train, "g").is_err());
    let request = json!({"version":1,"target":"1\r\n00:00:59,800 --> 00:01:02,750\r\nBaru 🌏\r\n"});
    let preview = witness::recipe(&db, "subtitle.shadow", &request, "g").unwrap();
    assert_eq!(
        preview["preview"],
        "1\r\n00:01:00,150 --> 00:01:03,100\r\nBaru 🌏\r\n"
    );
    panel::run(&db, "source.revoke", &json!({"source":"lesson"}), "g").unwrap();
    assert_eq!(
        witness::recipe(&db, "subtitle.shadow", &request, "g").unwrap()["mode"],
        "baseline"
    );
}

#[test]
fn migration_preserves_existing_rows_and_skips_unknown() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    db.execute(
        "INSERT INTO episodes VALUES('e','subtitle','r','g',?,'v1',1)",
        [now_ms()],
    )
    .unwrap();
    db.execute_batch(include_str!("forecast.sql")).unwrap();
    let prediction = json!({"p_success":0.8,"samples":3,"predictor_version":"readback-beta-1"});
    cognition::score(&db, "e", &prediction, None).unwrap();
    assert!(cognition::metrics(&db).unwrap()["brier"].is_null());
    cognition::score(&db, "e", &prediction, Some(false)).unwrap();
    cognition::score(&db, "e", &prediction, Some(true)).unwrap();
    let score = cognition::metrics(&db).unwrap();
    assert_eq!(score["n"], 1);
    assert!((score["brier"].as_f64().unwrap() - 0.64).abs() < 1e-10);
    assert_eq!(score["ece_by_app"], 0.8);
}

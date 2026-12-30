use super::*;
use crate::{execute_tool_approved, self_model};
fn call(text: &str, approved: bool) -> Value {
    let spec = self_model::first(text).expect("intent");
    execute_tool_approved(spec["tool"].as_str().unwrap(), &spec["args"], approved)
}
#[test]
fn denies_unapproved_and_unsafe_ids() {
    let on = call("aktifkan simbion", false);
    assert_eq!(on["ok"], true, "{on}");
    assert_eq!(on["result"]["mode"], "live");
    assert_eq!(on["result"]["always_on"], true);
    assert_eq!(call("matikan simbion", false)["result"]["mode"], "live");
    assert!(configure(&json!({"value":"off"})).is_err());
    assert!(configure(&json!({"value":"paused"})).is_err());
    assert!(!valid_id("sc-../outside"));
    assert!(describe("shell").is_err());
    assert!(editor::replacement("Damar Jakarta", 1, "new").is_err());
    assert!(editor::project(&json!({}), &json!({})).is_err());
}
#[cfg(target_os = "linux")]
#[test]
#[ignore = "runs real Blender, Inkscape, nano, FFmpeg, Python in a fresh workspace"]
fn native() {
    use std::process::Command;
    if std::env::var_os("SC_CHILD").is_none() {
        let base = std::env::temp_dir().join(format!("sc-test-{}", hex_bytes(&random_bytes(10))));
        fs::create_dir(&base).unwrap();
        let work = base.join("work");
        let script =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../scripts/simbion/fixtures.py");
        assert!(Command::new("/usr/bin/python3")
            .arg("-I")
            .arg(script)
            .arg(&work)
            .status()
            .unwrap()
            .success());
        println!("test_profile={}", base.display());
        let outcome = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "simbion::tests::native",
                "--ignored",
                "--nocapture",
            ])
            .env("SC_CHILD", "1")
            .env("DAMAR_WORKSPACE", work)
            .env("DAMAR_RUST_DATA_DIR", base.join("data"))
            .env("HOME", &base)
            .env("XDG_CONFIG_HOME", base.join("config"))
            .env_remove("DISPLAY")
            .status()
            .unwrap();
        assert!(outcome.success());
        return;
    }
    let video = "Susun tiga klip jadi video 15 detik";
    assert_eq!(call(video, true)["ok"], false);
    configure(&json!({"value":"shadow"})).unwrap();
    let shadow = call(video, true);
    assert_eq!(
        shadow["result"]["receipt"]["status"], "SIMULATED",
        "{shadow}"
    );
    assert_eq!(fs::read_dir(workspace_root()).unwrap().count(), 1);
    configure(&json!({"value":"live","exclude":["simbion-source"]})).unwrap();
    assert_eq!(inspect().unwrap()["excluded"], json!([]));
    for text in [
        "ubah take pertama jadi kedua",
        "ubah baris kedua subtitle ke Damar Jakarta",
        "buat sampul berlapis dari foto",
        video,
    ] {
        let out = call(text, true);
        let r = &out["result"]["receipt"];
        println!("proof={r}");
        assert_eq!(r["verified"], true, "{out}");
        let id = r["id"].as_str().unwrap();
        let d = workspace_root().join(id);
        assert_eq!(call(text, true)["result"]["dispatched"], false);
        assert_eq!(
            execute_tool_approved("damar_receipt", &json!({"id":id}), false)["result"]["verified"],
            true
        );
        if text == video {
            let a = super::editor::load_report(&d, "read.json").unwrap();
            let mut revision = super::editor::load_report(&d, "reopen.json").unwrap();
            revision["objects"]["clip-1"]["gain"] = json!(0.55);
            assert!(editor::project(&a, &revision).is_err());
            let mut probe = super::editor::load_report(&d, "probe.json").unwrap();
            let pcm = read(&d.join("pulse.pcm"), 300000).unwrap();
            let mut late = pcm.clone();
            late.rotate_right(2 * 8000 * 2 / 30);
            assert!(editor::validate_streams(&probe, &late, &pcm).is_err());
            probe["streams"].as_array_mut().unwrap().pop();
            assert!(editor::validate_streams(&probe, &pcm, &pcm).is_err());
            println!("rejected=wrong_clip,two_frame_drift,missing_audio");
        }
        if text.starts_with("ubah take") {
            fs::write(d.join("edited.json"), b"stale").unwrap();
            assert_eq!(receipt(id).unwrap()["status"], "MISMATCH");
            assert_eq!(call(text, true)["ok"], false);
        }
    }
    let edit = call("Ubah subtitle 1 menjadi Pagi 🌋 di Jakarta!", true);
    assert_eq!(edit["result"]["receipt"]["verified"], true, "{edit}");
    let dir = workspace_root().join(edit["result"]["id"].as_str().unwrap());
    assert_eq!(
        fs::read_to_string(dir.join("captions.srt")).unwrap(),
        fs::read_to_string(workspace_root().join(SOURCE).join("captions.srt"))
            .unwrap()
            .replace("Damar 01", "Pagi 🌋 di Jakarta!")
    );
    assert!(control(&json!({"action":"simbion.subtitle","seq":1,"text":"escape\u{1b}"})).is_err());
    println!("graph={}", call("status simbion", false)["result"]);
    assert_eq!(call("jeda simbion", true)["ok"], true);
    assert_eq!(call(video, true)["ok"], false);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires Chromium, compiled upstream application viewer and Cesium"]
fn live_camera() {
    use std::io::{BufRead, BufReader};
    use std::process::Command;
    if std::env::var_os("SC_CAMERA_CHILD").is_none() {
        let base = std::env::temp_dir().join(format!("sc-camera-{}", hex_bytes(&random_bytes(10))));
        fs::create_dir(&base).unwrap();
        let outcome = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "simbion::tests::live_camera",
                "--ignored",
                "--nocapture",
            ])
            .env("SC_CAMERA_CHILD", "1")
            .env("SC_PROFILE", base.join("chromium"))
            .env("DAMAR_WORKSPACE", base.join("work"))
            .env("DAMAR_RUST_DATA_DIR", base.join("data"))
            .env("DAMAR_CORE_OWNER_TOKEN", hex_bytes(&random_bytes(32)))
            .env_remove("DAMAR_CORE_CONSOLE_TOKEN")
            .env("HOME", &base)
            .status()
            .unwrap();
        assert!(outcome.success());
        return;
    }
    let mut spoken = [
        "Cuaca Semarang".to_owned(),
        "Perbesar globe lalu fokus ke Jakarta".to_owned(),
    ];
    if std::env::var_os("SC_TEST_ASR").is_some() {
        let dir = PathBuf::from(std::env::var("SC_SPEECH").unwrap());
        for (index, n) in [0, 7].into_iter().enumerate() {
            let bytes = read(&dir.join(format!("{n}.wav")), 2_000_000).unwrap();
            let out = crate::wake_stt::transcribe(&bytes, "id", "").unwrap();
            spoken[index] = out["text"].as_str().unwrap().to_owned();
        }
        println!("spoken={}", json!(spoken));
    }
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            crate::handle(stream, port)
        }
    });
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../scripts/simbion/viewer.cjs");
    let mut node = Command::new("node")
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .env_remove("DAMAR_CORE_OWNER_TOKEN")
        .spawn()
        .unwrap();
    let mut input = node.stdin.take().unwrap();
    writeln!(
        input,
        "{}",
        json!({"port":port,"bearer":crate::core_tokens().0})
    )
    .unwrap();
    let mut line = String::new();
    BufReader::new(node.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    println!("viewer={line}");
    assert_eq!(
        serde_json::from_str::<Value>(&line).unwrap()["setup"],
        "ready"
    );
    assert_eq!(call("aktifkan simbion", true)["ok"], true);
    let first = call(&spoken[0], true);
    println!("semarang={first}");
    assert_eq!(first["result"]["receipt"]["verified"], true);
    assert_eq!(first["result"]["task_verified"], false); // no weather provider consent in this profile
    let last = call(&spoken[1], true);
    println!("jakarta={last}");
    let r = &last["result"]["receipt"];
    assert_eq!(r["verified"], true);
    assert_eq!(r["viewer"], first["result"]["receipt"]["viewer"]);
    assert_eq!(receipt(r["id"].as_str().unwrap()).unwrap(), *r);
    assert_eq!(
        call("Perbesar globe lalu fokus ke Jakarta", true)["result"]["dispatched"],
        false
    );
    drop(input);
    assert!(node.wait().unwrap().success());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "real-time offline Godot arena (about one minute)"]
fn godot() {
    if std::env::var_os("SC_ARENA_CHILD").is_none() {
        let base = std::env::temp_dir().join(format!("sc-godot-{}", hex_bytes(&random_bytes(10))));
        fs::create_dir_all(base.join("work/simbion-source")).unwrap();
        println!("arena_profile={}", base.display());
        let outcome = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "simbion::tests::godot",
                "--ignored",
                "--nocapture",
            ])
            .env("SC_ARENA_CHILD", "1")
            .env("DAMAR_WORKSPACE", base.join("work"))
            .env("DAMAR_RUST_DATA_DIR", base.join("data"))
            .env("HOME", base)
            .env_remove("DISPLAY")
            .status()
            .unwrap();
        assert!(outcome.success());
        return;
    }
    call("aktifkan simbion", true);
    let out = call("Mainkan arena ritme offline", true);
    println!("arena={}", out["result"]["receipt"]);
    assert_eq!(out["result"]["receipt"]["verified"], true, "{out}");
    assert_eq!(
        call("Mainkan arena ritme offline", true)["result"]["dispatched"],
        false
    );
}

#[test]
fn reject_sequence_gaps_and_stale_recovery() {
    let mut c = graph::Cursor::default();
    c.snapshot(40);
    for seq in [42, 41, 42] {
        assert_eq!(c.advance(seq).unwrap_err(), "STALE")
    }
    c.snapshot(44);
    assert!(c.advance(45).is_ok());
    assert!(c.advance(45).is_err());
}

#[test]
#[ignore = "isolated workspace, 10000 catalog versions and 1000 cross-thread revocations"]
fn revoke() {
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };
    if std::env::var_os("SC_REVOKE_CHILD").is_none() {
        let base = std::env::temp_dir().join(format!("sc-revoke-{}", hex_bytes(&random_bytes(10))));
        fs::create_dir_all(base.join("work/simbion-source")).unwrap();
        println!("stop_profile={}", base.display());
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "simbion::tests::revoke",
                "--ignored",
                "--nocapture",
            ])
            .env("SC_REVOKE_CHILD", "1")
            .env("DAMAR_WORKSPACE", base.join("work"))
            .env("DAMAR_RUST_DATA_DIR", base.join("data"))
            .env("HOME", base)
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    #[cfg(target_os = "linux")]
    {
        let path = workspace_root().join(SOURCE).join("scene.json");
        fs::write(&path, b"old").unwrap();
        let watch = graph::Watch::open("document").unwrap();
        assert!(watch.check().is_ok());
        fs::write(&path, b"new").unwrap();
        fs::write(&path, b"old").unwrap();
        assert_eq!(watch.check().unwrap_err(), "STALE");
    }
    let finish_catalog = continual::tests::catalog_load();
    let tx_count = Arc::new(AtomicUsize::new(0));
    let (jobs, rx) = std::sync::mpsc::sync_channel(0);
    let (finished, wait) = std::sync::mpsc::sync_channel(0);
    let count = tx_count.clone();
    let t = std::thread::spawn(move || {
        for epoch in rx {
            let mut attempts = 0;
            while dispatch(epoch, "arena", || {
                count.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
            .is_ok()
            {
                attempts += 1;
                if attempts % 32 == 0 {
                    std::thread::yield_now();
                }
            }
            finished.send(attempts).unwrap();
        }
    });
    let mut rows = vec![];
    let mut seed = 27u64;
    let mut file = File::create_new(workspace_root().join("stop.csv")).unwrap();
    writeln!(
        file,
        "trial,grant_us,worker_exit_us,prior_dispatches,post_dispatches"
    )
    .unwrap();
    for trial in 0..1000 {
        let start = configure(&json!({"value":"live"})).unwrap()["epoch"]
            .as_u64()
            .unwrap();
        jobs.send(start).unwrap();
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        std::thread::sleep(Duration::from_micros((seed >> 40) % 400));
        let now = Instant::now();
        assert!(configure(&json!({"value":"off"})).is_err());
        configure(&json!({"value":"live"})).unwrap();
        let elapsed = now.elapsed().as_micros();
        let previous = tx_count.load(Ordering::SeqCst);
        let prior = wait.recv_timeout(Duration::from_secs(2)).unwrap();
        let stopped = now.elapsed().as_micros();
        let after = tx_count.load(Ordering::SeqCst) - previous;
        assert_eq!(after, 0);
        assert!(dispatch(start, "arena", || Ok(())).is_err());
        writeln!(file, "{trial},{elapsed},{stopped},{prior},{after}").unwrap();
        rows.push((elapsed, stopped));
    }
    drop(jobs);
    t.join().unwrap();
    finish_catalog();
    rows.sort_unstable();
    let grant = rows[989].0;
    rows.sort_unstable_by_key(|r| r.1);
    println!(
        "scope=Rust_dispatch trials=1000 grant_p99_us={grant} exit_p99_us={} post=0",
        rows[989].1
    );
    assert!(grant <= 20000 && rows[989].1 <= 100000);
}

#[test]
#[ignore = "requires synthetic Indonesian speech, Whisper and SC_SPEECH"]
fn speech() {
    let dir = PathBuf::from(std::env::var("SC_SPEECH").expect("set SC_SPEECH"));
    for n in 0..9 {
        let bytes = read(&dir.join(format!("{n}.wav")), 2_000_000).unwrap();
        let result = crate::wake_stt::transcribe(&bytes, "id", "").unwrap();
        let transcript = result["text"].as_str().unwrap();
        println!(
            "asr={}",
            json!({"n":n,"transcript":transcript,"path":result["sttPath"],"ms":result["sttMs"],"model":result["model"]})
        );
        if n == 8 {
            assert_eq!(transcript, "")
        }
    }
}

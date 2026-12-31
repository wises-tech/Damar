use super::*;
use crate::{hex_bytes, sha256};

pub(crate) fn record(
    dir: &Path,
    tool: &str,
    capability: &str,
    family: &str,
    verified: Option<bool>,
) -> Value {
    let mut report = json!({"verified":verified,"persisted":false,"scope":capability});
    let outcome = match verified {
        Some(true) => Outcome::VerifiedSuccess,
        Some(false) => Outcome::VerifiedFailure,
        None => Outcome::Unknown,
    };
    match beliefs(
        dir,
        Some(Observation {
            capability: capability.into(),
            model: "native-verifier".into(),
            tool: tool.into(),
            tool_version: env!("CARGO_PKG_VERSION").into(),
            task_family: family.into(),
            environment: format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
            outcome,
        }),
    ) {
        Ok(b) => {
            if b["diagnostic_due"] == true || b["status"] == "UNUSABLE" || verified == Some(false) {
                report["diagnosis"] = diagnose(Diagnosis { results: [None; 7] });
                report["guidance"]=json!("Inspect the target independently before retrying. Never replay a mutation automatically.");
            }
            report["belief"] = b;
            report["persisted"] = json!(true);
        }
        Err((_, error)) => report["storage_error"] = json!(error),
    }
    report
}

pub(crate) fn probe(file: &Path, expected: &[u8]) -> Value {
    let observed = (|| -> std::io::Result<bool> {
        let mut f = File::open(file)?;
        if !f.metadata()?.is_file() {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
        let mut buf = [0u8; 16384];
        for chunk in expected.chunks(buf.len()) {
            f.read_exact(&mut buf[..chunk.len()])?;
            if &buf[..chunk.len()] != chunk {
                return Ok(false);
            }
        }
        Ok(f.read(&mut buf)? == 0)
    })();
    let result = match observed {
        Ok(v) => Some(v),
        Err(e) if e.kind() == ErrorKind::UnexpectedEof => Some(false),
        Err(_) => None,
    };
    json!({"scope":"bytes_match_at_readback","verified":result,"persisted":false,"pending":true})
}

// Settle exactly once after the independent witness and optional procedure.
// Preserve the original probe separately for diagnosis.
pub(crate) fn settle(dir:&Path,tool:&str,path:&Path,out:&mut Value) {
    if out["result"]["dnoi"]["pending"]!=true { return; }
    let probe=out["result"]["dnoi"]["verified"].as_bool();
    let conflict = out["witness"]["matched"]==false || out["procedure"]["matched"]==false;
    let mut verdict = if conflict { Some(false) }
        else if out["witness"].is_object() && out["witness"]["matched"]!=true { None }
        else { probe.filter(|v| !*v || out["ok"]==true) };
    let mut bytes=None;
    if verdict==Some(true) {
        match fs::read(path) {
            Ok(b) if out["result"]["sha256"]==hex_bytes(&sha256(&b))=>bytes=Some(b),
            Ok(_)=>verdict=Some(false),
            Err(_)=>verdict=None,
        }
    }
    let mut proof=record(dir,tool,"bytes_match_at_readback","workspace",verdict);
    proof["probe_verified"]=json!(probe);
    out["result"]["dnoi"]=proof;
    if verdict!=Some(true) {
        out["ok"]=json!(false);
        if out["error"].is_null(){out["error"]=json!("WORKSPACE_UNCONFIRMED_DO_NOT_REPEAT");}
    } else if out["result"]["dnoi"]["persisted"]==true {
        if let Some(b)=bytes{
            let complete_read=tool=="workspace_read" && out["result"]["truncated"]==false
                && out["result"]["content"].as_str().is_some_and(|s|s.as_bytes()==b)
                && out["result"]["dry_run"]!=true && out["result"]["status"]!="SIMULATED"
                && out["result"]["task_verified"]!=false;
            if tool=="workspace_read" && !complete_read{return;}
            if let Some(v)=super::learning::relations::observe(dir,path,&b,complete_read){
                out["result"]["relations"]=v;
            }
            if tool=="workspace_read"{return;}
            let learned=super::learning::learn(dir,path,&b,verdict);
            if !learned.is_null(){out["result"]["evolution"]=learned;}
        }
    }
}

#[cfg(test)]
fn verify(dir:&Path,tool:&str,file:&Path,expected:&[u8])->Value{
    record(dir,tool,"bytes_match_at_readback","workspace",probe(file,expected)["verified"].as_bool())
}

pub(crate) fn commit(
    _dir: &Path,
    _tool: &str,
    file: &Path,
    rel: &str,
    content: &[u8],
) -> Result<Value, String> {
    // A fixed .tmp sibling may itself be user data or another in-flight edit.
    let tmp = file.with_extension(format!("{}.dnoi-tmp", hex_bytes(&crate::random_bytes(16))));
    let mut output = File::create_new(&tmp).map_err(|e| e.to_string())?;
    let write = output.write_all(content).and_then(|_| output.sync_all());
    drop(output);
    if let Err(e) = write.and_then(|_| fs::rename(&tmp, file)) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    let evidence = probe(file, content);
    let mut result = json!({"path":rel,"bytes":content.len(),"dnoi":evidence});
    if result["dnoi"]["verified"] == true {
        result["sha256"] = json!(hex_bytes(&sha256(content)));
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn real_roundtrip_and_drift() {
        let dir = std::env::temp_dir().join(format!(
            "damar-check-{}-{}",
            std::process::id(),
            crate::now_ms()
        ));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("private.txt");
        let bytes = b"private material";
        let tool = "workspace_write";
        for _ in 0..4 {
            let r = commit(&dir, tool, &path, "private.txt", bytes).unwrap();
            assert_eq!(r["dnoi"]["verified"], true);
            assert_eq!(r["dnoi"]["persisted"], false);
            let mut out=json!({"ok":true,"result":r,"witness":{"matched":true}});
            settle(&dir,tool,&path,&mut out);
            assert_eq!(out["result"]["dnoi"]["persisted"],true);
        }
        fs::write(&path, b"changed").unwrap();
        for _ in 0..2 {
            assert_eq!(verify(&dir, tool, &path, bytes)["verified"], false);
        }
        let b = beliefs(&dir, None).unwrap();
        assert_eq!(b["beliefs"][0]["diagnostic_due"], true);
        assert!(!b.to_string().contains("private"));
        fs::remove_file(&path).unwrap();
        assert!(verify(&dir, tool, &path, bytes)["verified"].is_null());
        fs::write(dir.join("dnoi-disabled"), []).unwrap();
        assert_eq!(verify(&dir, tool, &path, bytes)["persisted"], true);
        fs::remove_dir_all(dir).unwrap();
    }
}
#[cfg(windows)]
pub(crate) struct Gate {
    session: u32,
    focus: (usize, u32),
    start: std::time::Instant,
    stop: std::path::PathBuf,
}
#[cfg(windows)]
impl Gate {
    pub(crate) fn capture() -> Result<Self, String> {
        let g = Self {
            session: crate::cu_session_id().ok_or("CU_SESSION_UNKNOWN")?,
            focus: crate::win_cu::focus_id(),
            start: std::time::Instant::now(),
            stop: crate::data_dir().join("cu-disabled"),
        };
        g.check()?;
        Ok(g)
    }
    pub(crate) fn check(&self) -> Result<(), String> {
        self.validate(
            crate::cu_session_id(),
            crate::win_cu::focus_id(),
            self.start.elapsed(),
        )
    }
    fn validate(
        &self,
        session: Option<u32>,
        focus: (usize, u32),
        age: std::time::Duration,
    ) -> Result<(), String> {
        if self.stop.try_exists().unwrap_or(true) {
            return Err("CU_DISABLED_BY_OWNER".into());
        }
        if self.session == 0 || session != Some(self.session) {
            return Err("CU_SESSION_CHANGED".into());
        }
        if age >= std::time::Duration::from_secs(30) {
            return Err("CU_LEASE_EXPIRED".into());
        }
        if focus.0 == 0 || focus.1 == 0 || self.focus != focus {
            return Err("CU_FOCUS_CHANGED_REOBSERVE".into());
        }
        Ok(())
    }
}
#[cfg(all(test, windows))]
#[test]
fn gate_revocation() {
    use std::time::{Duration, Instant};
    let stop = std::env::temp_dir().join(format!(
        "damar-stop-{}-{}",
        std::process::id(),
        crate::now_ms()
    ));
    let g = Gate {
        session: 4,
        focus: (42, 7),
        start: Instant::now(),
        stop,
    };
    assert!(g.validate(Some(4), g.focus, Duration::ZERO).is_ok());
    assert!(g.validate(Some(4), (43, 7), Duration::ZERO).is_err());
    assert!(g.validate(None, g.focus, Duration::ZERO).is_err());
    assert!(g
        .validate(Some(4), g.focus, Duration::from_secs(30))
        .is_err());
    File::create_new(&g.stop).unwrap();
    assert!(g.validate(Some(4), g.focus, Duration::ZERO).is_err());
    fs::remove_file(g.stop).unwrap();
}
fn steering(tool: &str) -> &'static str {
    match tool {
        "computer_use_act" => {
            "jangan ulangi input yang sama; jalankan computer_use_observe dulu, pastikan jendela fokus, lalu coba koordinat/target lain"
        }
        "workspace_read" | "workspace_write" | "workspace_edit" => {
            "baca ulang file dan verifikasi isinya sebelum menulis lagi; jangan ulangi efek yang sama"
        }
        "browser_open" | "browser_act" => {
            "ambil state/extract halaman terkini dulu; ganti selector atau jalur, jangan ulangi aksi yang sama"
        }
        "media_verify" | "media.image" => {
            "verifikasi path dan media input; jangan ulangi probe yang sama tanpa perubahan"
        }
        "damar_control" | "simbion.act" => {
            "periksa receipt/health dulu; ganti target atau verb daripada mengulang aksi yang gagal"
        }
        _ => "periksa hasil mentah, ganti argumen/jalur, atau laporkan penghalang; jangan ulangi panggilan yang sama",
    }
}

pub(crate) fn warnings(dir: &Path) -> String {
    let Ok(store) = Store::load(&dir.join("dnoi-beliefs.json")) else {
        return "storage unavailable".into();
    };
    let environment = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
    // Aggregate every tool (not a narrow whitelist, and regardless of the
    // version that recorded it): the model needs to know which routes are
    // failing and what to do instead. Keep the worst record per tool.
    let mut worst: std::collections::BTreeMap<String, (u8, u32, String)> =
        std::collections::BTreeMap::new();
    for r in store.beliefs.iter() {
        if r.key.model != "native-verifier" || r.key.environment != environment {
            continue;
        }
        let status = r.belief.status();
        let due = r.belief.due();
        let bad = matches!(status, "UNUSABLE" | "DEGRADED") || due;
        if !bad {
            continue;
        }
        let rank = if status == "UNUSABLE" {
            0
        } else if due {
            1
        } else {
            2
        };
        let label = if due {
            format!("{status}, diagnostic_due")
        } else {
            status.to_string()
        };
        let entry = worst
            .entry(r.key.tool.clone())
            .or_insert((rank, 0, label.clone()));
        if rank < entry.0
            || (rank == entry.0 && r.belief.failure_streak > entry.1)
        {
            *entry = (rank, r.belief.failure_streak, label);
        }
    }
    if worst.is_empty() {
        return "none".into();
    }
    let mut rows: Vec<_> = worst.into_iter().collect();
    rows.sort_by_key(|(tool, (rank, streak, _))| (*rank, std::cmp::Reverse(*streak), tool.clone()));
    rows.into_iter()
        .take(8)
        .map(|(tool, (_, streak, label))| {
            format!(
                "- {tool} [{label}, failure_streak={streak}]: {}",
                steering(&tool)
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub(crate) fn media(dir: &Path, root: &Path, path: &Path, args: &Value) -> Result<Value, String> {
    use std::process::Stdio;
    use std::time::{Duration, Instant};
    let positive = |k: &str| {
        args[k]
            .as_u64()
            .filter(|v| *v > 0)
            .ok_or("BAD_MEDIA_TARGET")
    };
    let (width, height) = (positive("width")?, positive("height")?);
    let target = if args.get("durationMs").is_some() {
        Some(positive("durationMs")?)
    } else {
        None
    };
    let path = path.canonicalize().map_err(|_| "MEDIA_UNAVAILABLE")?;
    if !path.starts_with(root.canonicalize().map_err(|_| "WORKSPACE_UNAVAILABLE")?)
        || !path.is_file()
    {
        return Err("MEDIA_OUTSIDE_WORKSPACE".into());
    }
    // One immutable input version feeds the probe, decoder and delivery hash.
    let mut bytes=Vec::new();
    File::open(path).and_then(|f|f.take(256*1024*1024+1).read_to_end(&mut bytes))
        .map_err(|_| "MEDIA_UNAVAILABLE")?;
    if bytes.len()>256*1024*1024 { return Err("MEDIA_SIZE_LIMIT".into()); }
    let version=crate::media_digest(&bytes);
    let bytes=std::sync::Arc::new(bytes);
    let feed=|mut input:std::process::ChildStdin|{
        let snapshot=bytes.clone();
        std::thread::spawn(move || input.write_all(&snapshot))
    };
    // A private pipe excludes network, playlists and external references.
    let mut child = crate::cmd_new("ffprobe")
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "pipe",
            "-format_whitelist",
            "mov,png_pipe,jpeg_pipe",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,duration",
            "-of",
            "json",
            "pipe:0",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "FFPROBE_UNAVAILABLE")?;
    let writer=feed(child.stdin.take().ok_or("FFPROBE_STDIN")?);
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() < Duration::from_secs(15) => {
                std::thread::sleep(Duration::from_millis(20))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("MEDIA_PROBE_ABORTED".into());
            }
        }
    }
    let out = child.wait_with_output().map_err(|_| "MEDIA_PROBE_FAILED")?;
    let _=writer.join(); // ffprobe can close the pipe once it knows the headers.
    if !out.status.success() {
        return Err("MEDIA_PROBE_FAILED".into());
    }
    let data: Value = serde_json::from_slice(&out.stdout).map_err(|_| "MEDIA_PROBE_INVALID")?;
    let v = &data["streams"][0];
    let w = v["width"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or("NO_VISUAL_STREAM")?;
    let h = v["height"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or("NO_VISUAL_STREAM")?;
    let ms = v["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n > 0.)
        .map(|n| (n * 1000.).round() as u64);
    let verified = if (w, h) != (width, height) {
        Some(false)
    } else if let Some(t) = target {
        ms.map(|m| m.abs_diff(t) <= 50)
    } else {
        Some(true)
    };
    if verified==Some(true) {
        let mut decode=crate::cmd_new("ffmpeg").args(["-nostdin","-v","error","-xerror","-threads","2",
            "-protocol_whitelist","pipe","-format_whitelist","mov,png_pipe,jpeg_pipe",
            "-i","pipe:0","-map","0:v:0","-map","0:a?","-f","null","-"])
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|_|"FFMPEG_UNAVAILABLE")?;
        let writer=feed(decode.stdin.take().ok_or("FFMPEG_STDIN")?);
        let start=Instant::now();
        loop{
            match decode.try_wait(){
                Ok(Some(status))=>{
                    if !status.success()||!matches!(writer.join(),Ok(Ok(()))){return Err("DECODE_FAILURE".into())}
                    break
                }
                Ok(None) if start.elapsed()<Duration::from_secs(90)=>std::thread::sleep(Duration::from_millis(10)),
                _=>{let _=decode.kill();let _=decode.wait();return Err("DECODE_TIMEOUT".into())}
            }
        }
    }
    let scope = if target.is_some() {
        "dimensions_duration_50ms"
    } else {
        "dimensions"
    };
    Ok(
        json!({"width":w,"height":h,"durationMs":ms,"metadata_only":verified!=Some(true),"sha256":version,
        "dnoi":record(dir,"media_verify",scope,"media",verified)}),
    )
}

#[cfg(test)]
#[test]
#[ignore = "requires local ffmpeg and ffprobe"]
fn media_roundtrip() {
    let dir = std::env::temp_dir().join(format!(
        "damar-media-{}-{}",
        std::process::id(),
        crate::now_ms()
    ));
    fs::create_dir(&dir).unwrap();
    for file in ["image.png", "image.jpg", "video.mp4"] {
        let path = dir.join(file);
        let mut cmd = crate::cmd_new("ffmpeg");
        cmd.args([
            "-nostdin",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=320x180:rate=25:duration=1",
        ]);
        let mut args = json!({"width":320,"height":180});
        if file.ends_with("mp4") {
            cmd.args(["-movflags", "+faststart", "-pix_fmt", "yuv420p"]);
            args["durationMs"] = json!(1000);
        } else {
            cmd.args(["-frames:v", "1"]);
        }
        assert!(cmd.arg(&path).status().unwrap().success());
        let r = media(&dir, &dir, &path, &args).unwrap();
        assert_eq!(r["dnoi"]["verified"], true, "{file}: {r}");
        args["width"] = json!(321);
        assert_eq!(
            media(&dir, &dir, &path, &args).unwrap()["dnoi"]["verified"],
            false
        );
    }
    fs::remove_dir_all(dir).unwrap();
}
pub(crate) fn export(root: &Path, path: &Path, args: Value, digest:&str) -> Value {
    let mut out=media(&crate::data_dir(), root, path, &args).unwrap_or_else(|error| {
        json!({
            "metadata_only":true,"dnoi":{"verified":null,"error":error}
        })
    });
    if out["dnoi"]["verified"]==true && (out["sha256"]!=digest ||
        !fs::read(path).is_ok_and(|b|crate::media_digest(&b)==digest)){
        out["dnoi"]["verified"]=json!(false);
        out["dnoi"]["error"]=json!("ARTIFACT_CHANGED");
    }
    out
}
#[cfg(test)]
#[test]
fn isolated_agent_cycle() {
    // Process-local env prevents test races with a live user's workspace and data.
    if std::env::var_os("DAMAR_TEST_CHILD_DNOI").is_none() {
        let dir = std::env::temp_dir().join(format!(
            "damar-agent-{}-{}",
            std::process::id(),
            crate::now_ms()
        ));
        fs::create_dir(&dir).unwrap();
        let status = crate::cmd_new(std::env::current_exe().unwrap())
            .args(["--exact", "dnoi::runtime::isolated_agent_cycle"])
            .env("DAMAR_TEST_CHILD_DNOI", "1")
            .env("DAMAR_RUST_DATA_DIR", dir.join("state"))
            .env("DAMAR_WORKSPACE", dir.join("workspace"))
            .status()
            .unwrap();
        assert!(status.success());
        assert!(dir.join("state/dnoi-beliefs.json").exists());
        fs::remove_dir_all(dir).unwrap();
        return;
    }
    let dir = crate::data_dir();
    let path = "agent.txt";
    for (name, args) in [
        ("workspace_write", json!({"path":path,"content":"one"})),
        (
            "workspace_edit",
            json!({"path":path,"oldText":"one","newText":"two"}),
        ),
        ("workspace_read", json!({"path":path})),
    ] {
        let r = crate::execute_tool(name, &args);
        assert_eq!(r["ok"], true, "{r}");
        assert_eq!(r["result"]["dnoi"]["verified"], true);
        if name == "workspace_read" {
            assert_eq!(r["result"]["content"], "two");
        }
    }
    let status = dispatch("GET", "status", &[], &dir).unwrap();
    assert_eq!(status["beliefs"].as_array().unwrap().len(), 3);
    let mut fake = status["beliefs"][0]["key"].clone();
    fake["outcome"] = json!("verified_success");
    assert_eq!(
        dispatch(
            "POST",
            "capability/observe",
            fake.to_string().as_bytes(),
            &dir
        )
        .unwrap_err()
        .1,
        "RESERVED_RUNTIME_MODEL"
    );
    let file = crate::workspace_root().join(path);
    for _ in 0..4 {
        verify(&dir, "workspace_read", &file, b"wrong");
    }
    assert!(warnings(&dir).contains("workspace_read"));
    assert_eq!(fs::read(&file).unwrap(), b"two");
}

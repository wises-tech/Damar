//! Opt-in smoke test of the same executable in an isolated, invisible WebView2.
//! No microphone, desktop input, owner profile, Core HTTP session or chat provider.
use super::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn evaluate(w: &tauri::WebviewWindow, script: String) -> Result<Value, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    w.eval_with_callback(script, move |s| {
        let _ = tx.send(s);
    })
    .map_err(|e| e.to_string())?;
    let s = rx
        .recv_timeout(Duration::from_secs(6))
        .map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| e.to_string())
}

fn turn(text: &str) -> Value {
    let at = now_ms();
    let started = Instant::now();
    let req = json!({"id":format!("voice-{at}"),"capturedAt":at});
    let r = damar_core::voice_message("console", text, &req)
        .unwrap_or_else(|code| json!({"error":code}));
    let out = json!({"answer":r["answer"],"error":r["error"],"action":r["voiceAction"],
        "ui":r["uiAction"],"elapsedMs":started.elapsed().as_millis()});
    std::thread::sleep(Duration::from_millis(3));
    out
}

fn check(
    w: &tauri::WebviewWindow,
    fixtures: &std::path::Path,
    online: bool,
) -> Result<Value, String> {
    evaluate(
        w,
        include_str!("../../../apps/desktop/src/presence/renderer/presence-voice-capture.js")
            .to_owned()
            + "\n;true",
    )?;
    let mut report = json!({"pid":std::process::id(),"visible":w.is_visible().ok(),"wake":[]});
    report["greeting"] = turn("Halo Dam");
    report["browser"] = turn("buka browser");
    report["expired"] = json!(damar_core::voice_message(
        "console",
        "buka youtube",
        &json!({
        "id":"voice-expired","capturedAt":now_ms()-30000})
    )
    .err());
    report["renderer"]=evaluate(w,r#"(()=>{
        const v=window.DamarVoiceCapture,b=v.createBargeInDetector({threshold:.022,sustainMs:155});
        const d=v.createLiveSlap2xDetector(); let slap=false;
        for(let i=0;i<100;i++){
          const a=new Float32Array(160);
          if(i===20||i===55)for(let j=0;j<100;j++)a[j]=.65*Math.sin(1.47*j)*Math.exp(-j/60);
          slap=slap||!!d.feedSamples(a,16000)?.detected;
        }
        return {brief:v.spokenAnswer('Ada tiga hasil di YouTube.\n'+'• Judul video\n'.repeat(60)),slap,
          empty:v.transcriptRejection({text:''}),transient:b.feed(.09,30),interrupt:b.feed(.08,130)}
    })()"#.into())?;
    if online {
        if w.is_visible().unwrap_or(true) {
            return Err("PROBE_WINDOW_VISIBLE".into());
        }
        // Keep the parent hidden, but render the embedded page at normal dimensions.
        damar_core::browser_panel::op(
            "panel",
            &json!({"visible":true,"rectSet":true,
            "x":0,"y":0,"w":1100,"h":690}),
        )?;
        report["search"] = turn("cari di youtube 10 seconds black screen no sound");
        report["page"] = browser_host::probe_page();
        // A cold WebView can still be loading after the command expires.
        // Only observe it. Never retry a timed-out action.
        for _ in 0..46 {
            if report["page"]["results"].as_u64().unwrap_or(0) > 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(650));
            report["page"] = browser_host::probe_page();
        }
        report["scroll"] = turn("scroll ke bawah");
        if report["page"]["results"].as_u64().unwrap_or(0) > 0 {
            report["play"] = turn("putar video");
        }
        report["skip"] = turn("skip iklan");
        let _ = damar_core::browser_panel::op("close", &json!({}));
    }
    // Exercise production click logic on a local, visible-in-layout test
    // control. This fixture is deliberately separate from live YouTube.
    let button = r#"(()=>{
        const location={hostname:'www.youtube.com'};
        document.body.innerHTML='<div id="movie_player" class="ad-showing"><button>Lewati iklan</button></div>';
        let count=0; document.querySelector('button').onclick=()=>count++;
        const before=performance.now();
        const f=__CLICK__;
        const r=f({action:'skip',expiresAt:Date.now()+500});
        return {clicked:count,ok:r.ok,ms:performance.now()-before};
    })()"#;
    report["adFixture"] = evaluate(
        w,
        button.replace("__CLICK__", include_str!("voice_browser.js")),
    )?;
    let html = include_str!("../../../apps/desktop/src/presence/renderer/idle_present.html");
    let start = html
        .find("function capsuleDisplayText(")
        .ok_or("NO_CAPSULE")?;
    let end = html
        .find("// The Authority portal decides in place")
        .ok_or("NO_HANDLER")?;
    let workspace = r#"(()=>{
        document.body.innerHTML='<div id="moduleStage" class="active"><iframe id="godsEyeFrame"></iframe></div><div id="aiDialogueCapsule"></div><div id="aiStreamText"></div>';
        const frame=document.getElementById('godsEyeFrame');
        let currentWorkspace='matadewa', voiceRequestSeq=0, currentVoiceRequest, callModeActive=false,
            turnInFlight=false, uiSurfaceMode='DASHBOARD', liveMicActive=false, voiceTranscribing=false, wakeMuteUntilMs;
        const noop=()=>{},stopSpeech=noop,dismissDialogueCapsule=noop,setDamarState=noop,syncGreetingVisibility=noop,
              resetIdleTimer=noop,stopCallBargeMonitor=noop,start60sCountdown=noop,scheduleWakeWordRearm=noop;
        const returnToOrb=()=>{currentWorkspace=null},executeOrganOpen=()=>{currentWorkspace='browser'};
        const speakWithOrbReactivity=s=>window.probeSpeech=s;
        const canonicalAdapter={refresh:noop,request:async()=>({ok:true,data:{data:__RESULT__}})};
        __HANDLER__
        sendCanonicalConversation('scroll ke bawah',true,{capturedAt:Date.now()}).then(()=>{
          window.probeWorkspace={workspace:currentWorkspace, retained:frame===document.getElementById('godsEyeFrame'),
            spoken:window.probeSpeech};
        }).catch(()=>window.probeWorkspace={error:true});
        return true;
    })()"#;
    let value = if online {
        &report["scroll"]
    } else {
        &report["greeting"]
    };
    evaluate(
        w,
        workspace
            .replace("__HANDLER__", &html[start..end])
            .replace("__RESULT__", &value.to_string()),
    )?;
    report["workspaceFixture"] = evaluate(w, "window.probeWorkspace".to_string())?;
    for i in 0..12 {
        let file = fixtures.join(format!("wake{i}.wav"));
        if !file.is_file() {
            continue;
        }
        let wav = std::fs::read(file).map_err(|e| e.to_string())?;
        let r = damar_core::transcribe_presence(&wav, "id", "", true)?;
        let text = &r["text"];
        let score = &r["avgLogprob"];
        let mut decision=evaluate(w,format!("(()=>{{const v=DamarVoiceCapture,m=v.matchWakePhrase({text}); return {{directed:v.directedWake({text},{score}),english:v.needsDamEnglishDisambiguation(m,{score},'id')}}}})()"))?;
        if decision["english"] == true {
            let en = damar_core::transcribe_presence(&wav, "en", "Damar, Dam, Damn.", false)?;
            decision["englishText"] = en["text"].clone();
            if evaluate(
                w,
                format!(
                    "DamarVoiceCapture.isBareDamEnglishLookalike({})",
                    en["text"]
                ),
            )? == true
            {
                decision["directed"] = json!(false)
            }
        }
        report["wake"].as_array_mut().unwrap().push(json!({"i":i,"text":text,"score":score,"speaker":r["speaker"]["status"],"decision":decision}));
    }
    Ok(report)
}

pub(super) fn run(fixtures: PathBuf, online: bool) -> Result<(), String> {
    let dir = std::env::temp_dir().join(format!("Damar-check-{}-{}", std::process::id(), now_ms()));
    std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
    std::env::set_var("DAMAR_RUST_DATA_DIR", &dir);
    std::fs::write(dir.join("browser-tabs.json"), r#"{"muted":true,"tabs":[]}"#)
        .map_err(|e| e.to_string())?;
    tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            browser_host::init(&handle);
            damar_core::browser_panel::set_host(browser_host::host);
            let w = tauri::WebviewWindowBuilder::new(
                app,
                "presence",
                tauri::WebviewUrl::External("about:blank".parse()?),
            )
            .data_directory(dir.join("probe"))
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .build()?;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(600));
                let report = check(&w, &fixtures, online).unwrap_or_else(|e| json!({"error":e}));
                let _ = std::fs::write(dir.join("report.json"), report.to_string());
                handle.exit(if report["error"].is_null() { 0 } else { 1 });
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .map_err(|e| e.to_string())
}

use super::{cmd_new, hex_bytes, random_bytes, whisper_bin, whisper_model};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Stdio},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

/// Default listener vocabulary prompt (Owner terms + place names) used when the
/// caller sends no prompt. Presence checks for prompt echoes before dispatch.
pub const LISTENING_PROMPT: &str =
    "Damar, Mata Dewa, Semarang, Jakarta, globe, panggilan, cuaca, rapat, catatan, proyek, audit mandiri.";


/// Whisper sometimes loops one sentence many times over steady synthetic or
/// media-backed audio. Collapse an exact word-level repetition (allowing a
/// truncated tail) back to a single utterance instead of dispatching the
/// loop as a command.
fn collapse_repeats(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().collect();
    let norm = |w: &str| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    let n = words.len();
    if n < 8 {
        return text.trim().to_string();
    }
    for period in 3..=n / 2 {
        let head: Vec<String> = words[..period].iter().map(|w| norm(w)).collect();
        if head.iter().all(|w| w.is_empty()) {
            continue;
        }
        let mut matched = 0usize;
        for i in 0..n {
            if norm(words[i]) == head[i % period] {
                matched += 1;
            } else {
                break;
            }
        }
        // At least two full copies and the loop covers nearly everything.
        if matched >= period * 2 && matched >= n.saturating_sub(period) {
            return words[..period].join(" ");
        }
    }
    text.trim().to_string()
}

fn decode(report: &Value) -> Result<Value, String> {
    let segments = report["transcription"]
        .as_array()
        .ok_or("WHISPER_BAD_RESULT")?;
    let mut scores = Vec::new();
    let mut words = Vec::new();
    let mut no_speech = Vec::new();
    for segment in segments {
        words.push(segment["text"].as_str().ok_or("WHISPER_BAD_RESULT")?.trim());
        if let Some(p) = segment["no_speech_prob"].as_f64() {
            if p.is_finite() {
                no_speech.push(p);
            }
        }
        for token in segment["tokens"].as_array().into_iter().flatten() {
            if token["id"].as_u64().is_some_and(|id| id < 50257) {
                if let Some(p) = token["p"].as_f64() {
                    scores.push(p.clamp(1e-10, 1.0).ln());
                }
            }
        }
    }
    let mean = (!scores.is_empty()).then(|| scores.iter().sum::<f64>() / scores.len() as f64);
    let no_speech_prob = (!no_speech.is_empty())
        .then(|| no_speech.iter().sum::<f64>() / no_speech.len() as f64);
    Ok(
        json!({"text": collapse_repeats(&words.join(" ")), "engine":"whisper.cpp", "avgLogprob":mean,
        "noSpeechProb":no_speech_prob}),
    )
}

/// Duration of a PCM16 WAV in milliseconds (0 when the header cannot be read).
pub fn wav_duration_ms(wav: &[u8]) -> u64 {
    if wav.len() < 44 || &wav[..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return 0;
    }
    let u16le = |o: usize| u16::from_le_bytes([wav[o], wav[o + 1]]) as u32;
    let u32le = |o: usize| u32::from_le_bytes([wav[o], wav[o + 1], wav[o + 2], wav[o + 3]]);
    let mut off = 12usize;
    let mut channels = 1u32;
    let mut rate = 16000u32;
    let mut bits = 16u32;
    let mut data_bytes = 0u32;
    while off + 8 <= wav.len() {
        let id = &wav[off..off + 4];
        let size = u32le(off + 4);
        if id == b"fmt " && off + 24 <= wav.len() {
            channels = u16le(off + 10).max(1);
            rate = u32le(off + 12).max(1);
            bits = u16le(off + 22).max(8);
        } else if id == b"data" {
            data_bytes = size.min((wav.len() - off - 8) as u32);
            break;
        }
        let step = 8usize + size as usize + (size as usize % 2);
        if step == 0 {
            break;
        }
        off += step;
    }
    let bytes_per_sec = (rate as u64) * (channels as u64) * ((bits as u64) / 8);
    if bytes_per_sec == 0 {
        return 0;
    }
    (data_bytes as u64) * 1000 / bytes_per_sec
}

/// Whisper encoder audio context scaled to the utterance length (multiple of
/// 64, floor 384 ~= 7.7 s, ceiling 1500 ~= 30 s). Short clips stop paying for
/// 30 s of encoder work; long clips keep the full window. The floor is 384
/// (not 256) because the corpus probe showed `ggml-small.bin` repeating the
/// whole utterance at 256 (c04), while 384/512/768/1024/1500 decoded cleanly.
pub fn whisper_audio_ctx(duration_ms: u64) -> u32 {
    let frames = (duration_ms / 20).saturating_add(64);
    let rounded = ((frames + 63) / 64) * 64;
    rounded.clamp(384, 1500) as u32
}

/// Builds the whisper-cli argument list (after the executable) so the exact
/// decoding contract is unit-testable without spawning a process.
pub fn whisper_cli_args(
    model: &std::path::Path,
    input: &std::path::Path,
    report_base: &std::path::Path,
    lang: &str,
    prompt: &str,
    threads: u32,
    duration_ms: u64,
) -> Vec<String> {
    let audio_ctx = whisper_audio_ctx(duration_ms);
    let mut args: Vec<String> = vec![
        "-m".into(),
        model.to_string_lossy().into_owned(),
        "-f".into(),
        input.to_string_lossy().into_owned(),
        "-l".into(),
        lang.into(),
        "-t".into(),
        threads.to_string(),
        // Single-pass greedy decoding with temperature fallback disabled, plus
        // non-speech suppression and entropy/logprob guards: prevents the
        // repetition/hallucination loops observed with the default fallback.
        "-nt".into(),
        "-np".into(),
        "-ojf".into(),
        "-of".into(),
        report_base.to_string_lossy().into_owned(),
        "-fa".into(),
        "-sns".into(),
        "-bo".into(),
        "1".into(),
        "-bs".into(),
        "1".into(),
        "-et".into(),
        "2.40".into(),
        "-lpt".into(),
        "-2.40".into(),
        "-tp".into(),
        "0".into(),
        "-tpi".into(),
        "0".into(),
        "-ac".into(),
        audio_ctx.to_string(),
    ];
    let clean_prompt: String = prompt
        .chars()
        .filter(|c| !c.is_control())
        .take(256)
        .collect();
    if !clean_prompt.is_empty() {
        args.push("--prompt".into());
        args.push(clean_prompt);
    }
    args
}

/// Decodes whisper-server `verbose_json` output (top-level `text` plus
/// `segments[].avg_logprob` / `segments[].no_speech_prob`).
pub fn decode_verbose(report: &Value) -> Result<Value, String> {
    let segments = report["segments"].as_array();
    let text = report["text"]
        .as_str()
        .map(|s| s.trim().to_string())
        .or_else(|| {
            segments.map(|segs| {
                segs.iter()
                    .filter_map(|s| s["text"].as_str())
                    .map(|s| s.trim())
                    .collect::<Vec<_>>()
                    .join(" ")
                    .trim()
                    .to_string()
            })
        })
        .ok_or("WHISPER_BAD_RESULT")?;
    let mut logprobs = Vec::new();
    let mut no_speech = Vec::new();
    for segment in segments.into_iter().flatten() {
        if let Some(p) = segment["avg_logprob"].as_f64() {
            if p.is_finite() {
                logprobs.push(p);
            }
        }
        if let Some(p) = segment["no_speech_prob"].as_f64() {
            if p.is_finite() {
                no_speech.push(p);
            }
        }
    }
    let mean = (!logprobs.is_empty()).then(|| logprobs.iter().sum::<f64>() / logprobs.len() as f64);
    let no_speech_prob = (!no_speech.is_empty())
        .then(|| no_speech.iter().sum::<f64>() / no_speech.len() as f64);
    Ok(json!({"text": collapse_repeats(&text), "engine":"whisper.cpp", "avgLogprob":mean,
        "noSpeechProb":no_speech_prob}))
}

/// Builds the multipart/form-data body for whisper-server `/inference`.
pub fn whisper_server_multipart(
    boundary: &str,
    wav: &[u8],
    fields: &[(&str, String)],
) -> Vec<u8> {
    let mut body: Vec<u8> = Vec::with_capacity(wav.len() + 512);
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(wav);
    body.extend_from_slice(b"\r\n");
    for (key, value) in fields {
        body.extend_from_slice(
            format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n").as_bytes(),
        );
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

/// Arguments for the resident whisper-server (model loaded once; per-request
/// language/prompt/audio_ctx are sent as form fields).
pub fn whisper_server_args(model: &Path, port: u16, threads: u32) -> Vec<String> {
    vec![
        "-m".into(),
        model.to_string_lossy().into_owned(),
        "--host".into(),
        "127.0.0.1".into(),
        "--port".into(),
        port.to_string(),
        "-t".into(),
        threads.to_string(),
        "-l".into(),
        "id".into(),
        "-nc".into(),
        "-sns".into(),
        "-fa".into(),
        "-bo".into(),
        "1".into(),
        "-bs".into(),
        "1".into(),
        "-et".into(),
        "2.40".into(),
        "-lpt".into(),
        "-2.40".into(),
        "-nt".into(),
    ]
}

struct WarmWhisper {
    model: PathBuf,
    port: u16,
    child: Child,
}

fn warm_whisper_slot() -> &'static Mutex<Option<WarmWhisper>> {
    static SLOT: OnceLock<Mutex<Option<WarmWhisper>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

/// `whisper-server` sits next to `whisper-cli` in the bundled whisper.cpp dir.
pub fn whisper_server_bin() -> Option<PathBuf> {
    let cli = whisper_bin()?;
    let name = if cfg!(windows) {
        "whisper-server.exe"
    } else {
        "whisper-server"
    };
    let candidate = cli.parent()?.join(name);
    candidate.is_file().then_some(candidate)
}

fn free_loopback_port() -> Option<u16> {
    std::net::TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|l| l.local_addr().ok())
        .map(|a| a.port())
}

/// Starts (or reuses) one resident whisper-server per model. Model load for
/// `ggml-small.bin` costs ~12-16 s on a cold spawn, so the warm server removes
/// that from every listening turn; CLI remains the fallback when the server
/// binary is missing or fails.
fn ensure_warm_whisper(model: &Path, threads: u32) -> Option<u16> {
    let server_bin = whisper_server_bin()?;
    let mut guard = warm_whisper_slot().lock().ok()?;
    if let Some(existing) = guard.as_mut() {
        if existing.model == model && matches!(existing.child.try_wait(), Ok(None)) {
            return Some(existing.port);
        }
        if let Some(mut old) = guard.take() {
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
    }
    let port = free_loopback_port()?;
    let mut cmd = cmd_new(&server_bin);
    cmd.args(whisper_server_args(model, port, threads));
    cmd.stdout(Stdio::null()).stderr(Stdio::null());
    let mut child = cmd.spawn().ok()?;
    super::assign_sidecar_to_kill_job(&child);
    let deadline = Instant::now() + Duration::from_secs(45);
    loop {
        if let Ok(Some(_)) = child.try_wait() {
            return None;
        }
        // Any HTTP response (200 or 404/405) means the server is listening; ureq surfaces
        // non-2xx as Error::Status, which is still a live server.
        let ready = matches!(
            ureq::AgentBuilder::new()
                .timeout(Duration::from_millis(600))
                .build()
                .get(&format!("http://127.0.0.1:{port}/"))
                .call(),
            Ok(_) | Err(ureq::Error::Status(_, _))
        );
        if ready {
            *guard = Some(WarmWhisper {
                model: model.to_path_buf(),
                port,
                child,
            });
            return Some(port);
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

/// Warm the resident whisper-server before the first turn. Repeated calls reuse
/// the same locked slot; a failed prewarm never prevents normal transcription.
pub(super) fn prewarm() -> Result<Value, String> {
    if whisper_bin().is_none() {
        return Err("WHISPER_NOT_INSTALLED".into());
    }
    let model = whisper_model().ok_or_else(|| "WHISPER_MODEL_MISSING".to_string())?;
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 8) as u32)
        .unwrap_or(4);
    let port = ensure_warm_whisper(&model, threads)
        .ok_or_else(|| "WHISPER_PREWARM_FAILED".to_string())?;
    Ok(json!({
        "ready": true,
        "engine": "whisper.cpp",
        "path": "warm-server",
        "port": port,
        "model": model
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .trim_start_matches("ggml-"),
    }))
}

fn transcribe_warm(
    port: u16,
    wav: &[u8],
    lang: &str,
    prompt: &str,
    duration_ms: u64,
) -> Result<Value, String> {
    let audio_ctx = whisper_audio_ctx(duration_ms);
    let boundary = format!("----DamarWhisper{}", hex_bytes(&random_bytes(8)));
    let fields: Vec<(&str, String)> = vec![
        ("response_format", "verbose_json".into()),
        ("language", lang.into()),
        ("temperature", "0.0".into()),
        ("temperature_inc", "0.0".into()),
        ("audio_ctx", audio_ctx.to_string()),
        ("prompt", prompt.into()),
    ];
    let body = whisper_server_multipart(&boundary, wav, &fields);
    let resp = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(60))
        .build()
        .post(&format!("http://127.0.0.1:{port}/inference"))
        .set(
            "Content-Type",
            &format!("multipart/form-data; boundary={boundary}"),
        )
        .send_bytes(&body)
        .map_err(|e| match e {
            // The server answered: it is alive, keep it warm. Only a
            // transport failure means the resident server is gone.
            ureq::Error::Status(_, _) => "WHISPER_FAILED",
            _ => "WHISPER_TRANSPORT_FAILED",
        })?;
    let report: Value = resp.into_json().map_err(|_| "WHISPER_BAD_RESULT")?;
    let mut data = decode_verbose(&report)?;
    // The bundled resident server reports the PREVIOUS request's no-speech
    // probability (verified by alternating hum and identical speech). Never
    // attribute that score to this speaker. Token scores are current.
    data["noSpeechProb"] = Value::Null;
    Ok(data)
}

// Skip silence and stationary noise before applying vocabulary bias. Only
// measure contrast on the mono 16 kHz PCM16 format produced by Presence.
fn non_speech_pcm16(wav: &[u8]) -> Option<&'static str> {
    if !wav.starts_with(b"RIFF") || wav.get(8..12) != Some(b"WAVE") {
        return None;
    }
    let mut i = 12;
    let mut pcm = false;
    let mut mono_16k = false;
    while i + 8 <= wav.len() {
        let len = u32::from_le_bytes(wav[i + 4..i + 8].try_into().ok()?) as usize;
        let end = (i + 8).checked_add(len)?;
        let chunk = wav.get(i + 8..end)?;
        match &wav[i..i + 4] {
            b"fmt " if len >= 16 => {
                pcm = chunk[..2] == [1, 0] && chunk[14..16] == [16, 0];
                mono_16k = chunk[2..4] == [1, 0] && chunk[4..8] == 16000u32.to_le_bytes();
            }
            b"data" if pcm && len > 0 && len % 2 == 0 => {
                if chunk.iter().all(|v| *v == 0) {
                    return Some("silent-pcm16");
                }
                // 20 ms windows, at least 400 ms. Even quiet syllables have
                // level changes. Avoid imposing an absolute volume cutoff.
                const FRAME: usize = 320 * 2;
                if !mono_16k || len < 20 * FRAME {
                    return None;
                }
                let (mut low, mut high) = (u64::MAX, 0);
                for frame in chunk.chunks_exact(FRAME) {
                    let energy = frame.chunks_exact(2).map(|s| {
                        let x = i16::from_le_bytes([s[0], s[1]]) as i64;
                        (x * x) as u64
                    }).sum::<u64>();
                    low = low.min(energy);
                    high = high.max(energy);
                    if high > 2 * low {
                        return None;
                    }
                }
                return Some("stationary-pcm16");
            }
            _ => {}
        }
        i = end + len % 2;
    }
    None
}
#[test]
fn steady_hum_is_not_a_command() {
    let mut wav = pcm16_wav(16000, 32000);
    for (i, sample) in wav[44..].chunks_exact_mut(2).enumerate() {
        let hum = (580.0 * (i as f64 * std::f64::consts::PI / 160.0).sin()) as i16;
        sample.copy_from_slice(&hum.to_le_bytes());
    }
    assert_eq!(transcribe(&wav, "id", "").unwrap()["sttMs"], 0);
    // A voiced interval above the hum must still reach recognition.
    wav[16044..32044].fill(32);
    assert_eq!(non_speech_pcm16(&wav), None);
}

#[test]
fn silent_audio_does_not_become_an_intent(){
    let mut wav=pcm16_wav(16000,16000);
    assert_eq!(non_speech_pcm16(&wav), Some("silent-pcm16"));
    assert_eq!(transcribe(&wav,"id","Damar").unwrap()["text"],"");
    wav[44]=1;
    assert_eq!(non_speech_pcm16(&wav), None);
}

pub(super) fn transcribe_presence(wav: &[u8], language: &str, prompt: &str, check: bool) -> Result<Value, String> {
    if !check || wav.len() < 44 || &wav[..4] != b"RIFF" || non_speech_pcm16(wav).is_some() {
        return transcribe(wav, language, prompt);
    }
    with_speaker(check_speaker(wav), wav_duration_ms(wav), || transcribe(wav, language, prompt))
}

pub(super) fn speaker_probe() -> bool {
    // Prove both models load and that silence is rejected, without opening the mic.
    check_speaker(&pcm16_wav(16000, 16000))["status"] == "no-speech"
}

fn check_speaker(wav: &[u8]) -> Value {
    // Never forward audio to a provider or follow redirects from the local sidecar.
    ureq::AgentBuilder::new().redirects(0).timeout(Duration::from_secs(3))
        .build().post(&format!("http://127.0.0.1:{}/speaker-check", super::supertonic_port()))
        .set("Content-Type", "audio/wav").send_bytes(wav).ok()
        .and_then(|r| r.into_json::<Value>().ok())
        .unwrap_or_else(|| json!({"status":"unavailable"}))
}

fn with_speaker(speaker: Value, duration: u64, decode: impl FnOnce() -> Result<Value,String>) -> Result<Value,String> {
    if matches!(speaker["status"].as_str(), Some("mixed" | "no-speech")) {
        return Ok(json!({"speaker":speaker,"text":"","audioMs":duration,"sttMs":0,"sttPath":"speaker-filter"}));
    }
    let mut result = decode()?;
    result["speaker"] = speaker;
    Ok(result)
}

#[test]
fn speaker_filter_precedes_whisper() {
    for status in ["mixed", "no-speech"] {
        let result = with_speaker(json!({"status":status}), 2000, || panic!("must not decode")).unwrap();
        assert_eq!(result["text"], "");
        assert_eq!(result["speaker"]["status"], status);
    }
    for status in ["ok", "unavailable"] {
        let result = with_speaker(json!({"status":status}), 2000, || Ok(json!({"text":"Damar"}))).unwrap();
        assert_eq!(result["text"], "Damar");
        assert_eq!(result["speaker"]["status"], status);
    }
}

pub(super) fn transcribe(wav: &[u8], language: &str, prompt: &str) -> Result<Value, String> {
    if wav.len() < 44 || &wav[..4] != b"RIFF" {
        return Err("BAD_WAV".into());
    }
    if let Some(reason) = non_speech_pcm16(wav) {
        let duration=wav_duration_ms(wav);
        return Ok(json!({"text":"","noSpeechProb":1.0,"audioMs":duration,"sttMs":0,
            "requestedLanguage":language,"audioCtx":whisper_audio_ctx(duration),
            "promptUsed":false,"sttPath":reason}))
    }
    let bin = whisper_bin().ok_or("WHISPER_NOT_INSTALLED")?;
    let model = whisper_model().ok_or("WHISPER_MODEL_MISSING")?;
    let lang = match language {
        "en" | "jv" | "auto" => language,
        _ => "id",
    };
    let clean_prompt: String = prompt
        .chars()
        .filter(|c| !c.is_control())
        .take(256)
        .collect();
    let effective_prompt = if clean_prompt.trim().is_empty() {
        LISTENING_PROMPT
    } else {
        clean_prompt.as_str()
    };
    let duration_ms = wav_duration_ms(wav);
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 8) as u32)
        .unwrap_or(4);
    let start = Instant::now();
    let finish = |mut data: Value, path: &str| -> Value {
        data["requestedLanguage"] = json!(lang);
        data["model"] = json!(model
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .trim_start_matches("ggml-"));
        data["audioCtx"] = json!(whisper_audio_ctx(duration_ms));
        data["audioMs"] = json!(duration_ms);
        data["promptUsed"] = json!(!effective_prompt.trim().is_empty());
        data["sttMs"] = json!(start.elapsed().as_millis());
        data["sttPath"] = json!(path);
        data
    };
    // Warm resident server first (no per-turn model load).
    if let Some(port) = ensure_warm_whisper(&model, threads) {
        match transcribe_warm(port, wav, lang, effective_prompt, duration_ms) {
            Ok(data) => return Ok(finish(data, "warm-server")),
            Err(e) if e == "WHISPER_TRANSPORT_FAILED" => {
                // Resident server died: drop it so the next turn respawns,
                // and fall through to the CLI for this turn.
                if let Ok(mut guard) = warm_whisper_slot().lock() {
                    if let Some(mut old) = guard.take() {
                        let _ = old.child.kill();
                        let _ = old.child.wait();
                    }
                }
            }
            // A live server that rejected one clip stays warm; killing it
            // would make every following turn pay the model reload and
            // expire wake segments. This turn still falls back to the CLI.
            Err(_) => {}
        }
    }
    let base = std::env::temp_dir().join(format!(
        "damar-stt-{}-{}",
        std::process::id(),
        hex_bytes(&random_bytes(12))
    ));
    let input = base.with_extension("wav");
    let report = base.with_extension("json");
    let result = (|| {
        fs::write(&input, wav).map_err(|_| "STT_WRITE_FAILED")?;
        let mut cmd = cmd_new(bin);
        cmd.args(whisper_cli_args(
            &model,
            &input,
            &base,
            lang,
            effective_prompt,
            threads,
            duration_ms,
        ));
        let mut child = cmd
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "WHISPER_SPAWN_FAILED")?;
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break,
                Ok(Some(_)) => return Err("WHISPER_FAILED".into()),
                Ok(None) if start.elapsed() < Duration::from_secs(90) => {
                    std::thread::sleep(Duration::from_millis(15))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("WHISPER_TIMEOUT".into());
                }
            }
        }
        let bytes = fs::read(&report).map_err(|_| "WHISPER_BAD_RESULT")?;
        let data = decode(&serde_json::from_slice(&bytes).map_err(|_| "WHISPER_BAD_RESULT")?)?;
        Ok(finish(data, "cli"))
    })();
    let _ = fs::remove_file(input);
    let _ = fs::remove_file(report);
    result
}

#[test]
fn confidence_excludes_control_tokens() {
    let data = decode(&json!({"transcription":[{"text":" Dam","tokens":[
        {"id":50257,"p":0.001},{"id":42,"p":0.5},{"id":1,"p":0.125}]}]}))
    .unwrap();
    assert_eq!(data["text"], "Dam");
    assert!((data["avgLogprob"].as_f64().unwrap() - 0.25_f64.ln()).abs() < 1e-6);
    assert!(data["noSpeechProb"].is_null());
    assert!(decode(&json!({})).is_err());
}

#[test]
fn decode_reads_segment_no_speech_probability() {
    let data = decode(&json!({"transcription":[
        {"text":" Halo Damar","no_speech_prob":0.1,"tokens":[{"id":42,"p":0.5}]},
        {"text":" apa kabar","no_speech_prob":0.3,"tokens":[{"id":43,"p":0.5}]}]}))
    .unwrap();
    assert_eq!(data["text"], "Halo Damar apa kabar");
    assert!((data["noSpeechProb"].as_f64().unwrap() - 0.2).abs() < 1e-9);
}

fn pcm16_wav(sample_rate: u32, samples: usize) -> Vec<u8> {
    let data_bytes = (samples * 2) as u32;
    let riff_size = (36 + data_bytes).to_le_bytes();
    let mut wav = b"RIFF\x24\x7d\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0".to_vec();
    wav[4..8].copy_from_slice(&riff_size);
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    wav.extend_from_slice(&[2, 0, 16, 0]);
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_bytes.to_le_bytes());
    wav.resize((44 + data_bytes) as usize, 0);
    wav
}

#[test]
fn wav_duration_and_audio_ctx_scale_with_utterance_length() {
    let wav = pcm16_wav(16000, 16000); // 1 second
    assert_eq!(wav_duration_ms(&wav), 1000);
    assert_eq!(wav_duration_ms(b"nope"), 0);
    assert_eq!(whisper_audio_ctx(0), 384);
    assert_eq!(whisper_audio_ctx(1000), 384);
    assert_eq!(whisper_audio_ctx(3344), 384);
    assert_eq!(whisper_audio_ctx(8000), 512);
    assert_eq!(whisper_audio_ctx(60000), 1500);
}

#[test]
fn cli_args_carry_accuracy_and_latency_guards() {
    let model = std::path::Path::new("ggml-small.bin");
    let input = std::path::Path::new("in.wav");
    let base = std::path::Path::new("out");
    let args = whisper_cli_args(model, input, base, "id", "Damar, Mata Dewa.", 4, 1950);
    let joined = args.join(" ");
    for flag in ["-l id", "-t 4", "-nt", "-np", "-ojf", "-fa", "-sns", "-bo 1", "-bs 1", "-et 2.40", "-lpt -2.40", "-tp 0", "-tpi 0", "-ac 384", "--prompt Damar, Mata Dewa."] {
        assert!(joined.contains(flag), "missing {flag} in {joined}");
    }
    // Control characters never reach the command line.
    let cleaned = whisper_cli_args(model, input, base, "id", "Halo\n\rDamar", 4, 1950);
    let pos = cleaned.iter().position(|a| a == "--prompt").unwrap();
    assert_eq!(cleaned[pos + 1], "HaloDamar");
}

#[test]
fn decode_verbose_reads_text_and_segment_probabilities() {
    let data = decode_verbose(&json!({
        "text": " Halo Damar",
        "segments": [
            {"text": " Halo", "avg_logprob": -0.2, "no_speech_prob": 0.1},
            {"text": " Damar", "avg_logprob": -0.4, "no_speech_prob": 0.3}
        ]
    }))
    .unwrap();
    assert_eq!(data["text"], "Halo Damar");
    assert!((data["avgLogprob"].as_f64().unwrap() + 0.3).abs() < 1e-9);
    assert!((data["noSpeechProb"].as_f64().unwrap() - 0.2).abs() < 1e-9);
    assert_eq!(data["engine"], "whisper.cpp");
    assert!(decode_verbose(&json!({})).is_err());
}

#[test]
fn warm_server_args_and_multipart_body_are_stable() {
    let model = std::path::Path::new("ggml-small.bin");
    let args = whisper_server_args(model, 18123, 4).join(" ");
    for flag in ["-m ggml-small.bin", "--host 127.0.0.1", "--port 18123", "-t 4", "-l id", "-nc", "-sns", "-fa", "-bo 1", "-bs 1", "-et 2.40", "-lpt -2.40", "-nt"] {
        assert!(args.contains(flag), "missing {flag} in {args}");
    }
    let body = whisper_server_multipart(
        "----DamarTest",
        &[1, 2, 3],
        &[
            ("response_format", "verbose_json".into()),
            ("language", "id".into()),
            ("audio_ctx", "384".into()),
        ],
    );
    let text = String::from_utf8_lossy(&body);
    assert!(text.starts_with("------DamarTest\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\""));
    assert!(text.contains("Content-Type: audio/wav\r\n\r\n\x01\x02\x03\r\n"));
    assert!(text.contains("name=\"response_format\"\r\n\r\nverbose_json\r\n"));
    assert!(text.contains("name=\"language\"\r\n\r\nid\r\n"));
    assert!(text.contains("name=\"audio_ctx\"\r\n\r\n384\r\n"));
    assert!(text.ends_with("------DamarTest--\r\n"));
}

#[test]
#[ignore = "requires installed whisper-cli and multilingual model"]
fn local_cli_accepts_wake_prompt_and_returns_metadata() {
    // One nonzero sample exercises actual inference past the silence guard.
    let mut wav = pcm16_wav(16000, 16000);
    wav[44]=1;
    for language in ["id", "en"] {
        let result = transcribe(&wav, language, "Damar, Mar.").unwrap();
        assert!(result["sttMs"].is_number());
        assert!(result["audioMs"].is_number());
        assert!(result["audioCtx"].is_number());
        assert!(result["text"].as_str().unwrap().is_empty() || result["avgLogprob"].is_number());
        assert_eq!(result["requestedLanguage"], language);
        if whisper_server_bin().is_some() {
            assert_eq!(result["sttPath"], "warm-server");
            assert!(result["noSpeechProb"].is_null());
        }
    }
}

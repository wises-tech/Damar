use super::{cmd_new, hex_bytes, random_bytes, whisper_bin, whisper_model};
use serde_json::{json, Value};
use std::{
    fs,
    process::Stdio,
    time::{Duration, Instant},
};

fn decode(report: &Value) -> Result<Value, String> {
    let segments = report["transcription"]
        .as_array()
        .ok_or("WHISPER_BAD_RESULT")?;
    let mut scores = Vec::new();
    let mut words = Vec::new();
    for segment in segments {
        words.push(segment["text"].as_str().ok_or("WHISPER_BAD_RESULT")?.trim());
        for token in segment["tokens"].as_array().into_iter().flatten() {
            if token["id"].as_u64().is_some_and(|id| id < 50257) {
                if let Some(p) = token["p"].as_f64() {
                    scores.push(p.clamp(1e-10, 1.0).ln());
                }
            }
        }
    }
    let mean = (!scores.is_empty()).then(|| scores.iter().sum::<f64>() / scores.len() as f64);
    Ok(
        json!({"text": words.join(" ").trim(), "engine":"whisper.cpp", "avgLogprob":mean,
        "noSpeechProb":segments.first().and_then(|s|s["no_speech_prob"].as_f64())}),
    )
}

pub(super) fn transcribe(wav: &[u8], language: &str, prompt: &str) -> Result<Value, String> {
    if wav.len() < 44 || &wav[..4] != b"RIFF" {
        return Err("BAD_WAV".into());
    }
    let bin = whisper_bin().ok_or("WHISPER_NOT_INSTALLED")?;
    let model = whisper_model().ok_or("WHISPER_MODEL_MISSING")?;
    let lang = match language {
        "en" | "jv" | "auto" => language,
        _ => "id",
    };
    let base = std::env::temp_dir().join(format!(
        "damar-stt-{}-{}",
        std::process::id(),
        hex_bytes(&random_bytes(12))
    ));
    let input = base.with_extension("wav");
    let report = base.with_extension("json");
    let start = Instant::now();
    let result = (|| {
        fs::write(&input, wav).map_err(|_| "STT_WRITE_FAILED")?;
        let mut cmd = cmd_new(bin);
        cmd.arg("-m")
            .arg(model)
            .arg("-f")
            .arg(&input)
            .args(["-l", lang, "-t", "4", "-nt", "-np", "-ojf", "-of"])
            .arg(&base);
        if !prompt.is_empty() {
            cmd.arg("--prompt").arg(
                prompt
                    .chars()
                    .filter(|c| !c.is_control())
                    .take(256)
                    .collect::<String>(),
            );
        }
        let mut child = cmd
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "WHISPER_SPAWN_FAILED")?;
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break,
                Ok(Some(_)) => return Err("WHISPER_FAILED".into()),
                Ok(None)
                    if start.elapsed()
                        < Duration::from_secs(if prompt.is_empty() { 90 } else { 15 }) =>
                {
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
        let mut data = decode(&serde_json::from_slice(&bytes).map_err(|_| "WHISPER_BAD_RESULT")?)?;
        data["requestedLanguage"] = json!(lang);
        data["sttMs"] = json!(start.elapsed().as_millis());
        Ok(data)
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
#[ignore = "requires installed whisper-cli and multilingual model"]
fn local_cli_accepts_wake_prompt_and_returns_metadata() {
    // One second of silence, no microphone or running desktop required.
    let mut wav = b"RIFF\x24\x7d\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\x3e\0\0\0\x7d\0\0\x02\0\x10\0data\0\x7d\0\0".to_vec();
    wav.resize(32044, 0);
    for language in ["id", "en"] {
        let result = transcribe(&wav, language, "Damar, Mar.").unwrap();
        assert!(result["sttMs"].is_number());
        assert!(result["text"].as_str().unwrap().is_empty() || result["avgLogprob"].is_number());
        assert_eq!(result["requestedLanguage"], language);
    }
}

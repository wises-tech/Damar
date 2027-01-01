//! Wises runtime, Rust native from the start.
//!
//! Damar and Wises share one Rust workspace so the model runtime is not a
//! sidecar bolted on later. This crate owns the model registry and the
//! inference boundary. It does not fake generation: the engine is the
//! llama.cpp CLI when it is really installed next to valid GGUF weights,
//! and every other state is reported honestly instead of answered around.

use serde::Serialize;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};


// Headless console children: GUI shell must never flash a terminal window
// on the owner desktop when it spawns node/python/powershell helpers.
pub fn cmd_new<S: AsRef<std::ffi::OsStr>>(program: S) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum WisesModel {
    Bromo,
    Merapi,
    Lawu,
    Semeru,
}

impl WisesModel {
    pub fn all() -> [WisesModel; 4] {
        [
            WisesModel::Bromo,
            WisesModel::Merapi,
            WisesModel::Lawu,
            WisesModel::Semeru,
        ]
    }
    /// Public name only. Size is never tied to the release name.
    pub fn name(self) -> &'static str {
        match self {
            WisesModel::Bromo => "Bromo",
            WisesModel::Merapi => "Merapi",
            WisesModel::Lawu => "Lawu",
            WisesModel::Semeru => "Semeru",
        }
    }
    fn env_key(self) -> &'static str {
        match self {
            WisesModel::Bromo => "WISES_BROMO_GGUF",
            WisesModel::Merapi => "WISES_MERAPI_GGUF",
            WisesModel::Lawu => "WISES_LAWU_GGUF",
            WisesModel::Semeru => "WISES_SEMERU_GGUF",
        }
    }
    pub fn from_name(name: &str) -> Option<WisesModel> {
        match name.trim().to_lowercase().as_str() {
            "bromo" => Some(WisesModel::Bromo),
            "merapi" => Some(WisesModel::Merapi),
            "lawu" => Some(WisesModel::Lawu),
            "semeru" => Some(WisesModel::Semeru),
            _ => None,
        }
    }
    /// Every place weights are looked for, in order, as honest labels:
    /// the env var name plus the concrete candidate path when the env
    /// actually supplies one. Status surfaces show this verbatim so a
    /// missing model says where Damar looked, not just "not present".
    pub fn searched_paths(self) -> Vec<String> {
        let mut out = Vec::new();
        match std::env::var(self.env_key()) {
            Ok(raw) if !raw.trim().is_empty() => {
                out.push(format!("env {}={}", self.env_key(), raw.trim()));
            }
            _ => out.push(format!("env {} (tidak diset)", self.env_key())),
        }
        match std::env::var("DAMAR_WISES_DIR") {
            Ok(dir) if !dir.trim().is_empty() => {
                out.push(
                    PathBuf::from(dir.trim())
                        .join(format!("{}.gguf", self.name().to_lowercase()))
                        .to_string_lossy()
                        .into_owned(),
                );
            }
            _ => out.push(format!(
                "env DAMAR_WISES_DIR (tidak diset), kandidat <dir>/{}.gguf",
                self.name().to_lowercase()
            )),
        }
        out
    }

    /// Weights path from the environment, absolute only, or
    /// DAMAR_WISES_DIR/<model>.gguf. No machine path is baked into
    /// product code.
    pub fn weights_path(self) -> Option<PathBuf> {
        if let Ok(raw) = std::env::var(self.env_key()) {
            let path = PathBuf::from(raw);
            if path.is_absolute() && path.is_file() {
                return Some(path);
            }
        }
        if let Ok(dir) = std::env::var("DAMAR_WISES_DIR") {
            let path = PathBuf::from(dir)
                .join(format!("{}.gguf", self.name().to_lowercase()));
            if path.is_absolute() && path.is_file() {
                return Some(path);
            }
        }
        None
    }
}


/// GGUF header facts read from the real weights file. The parser validates
/// magic, version and counts before any engine trusts the file. A renamed
/// text file or truncated download is reported invalid, never ready.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct GgufHeader {
    pub version: u32,
    pub tensor_count: u64,
    pub metadata_kv_count: u64,
}

pub fn parse_gguf_header(path: &Path) -> Option<GgufHeader> {
    let mut f = File::open(path).ok()?;
    let mut head = [0u8; 24];
    f.read_exact(&mut head).ok()?;
    if &head[0..4] != b"GGUF" { return None; }
    let version = u32::from_le_bytes(head[4..8].try_into().ok()?);
    if !(1..=3).contains(&version) { return None; }
    let tensor_count = u64::from_le_bytes(head[8..16].try_into().ok()?);
    let metadata_kv_count = u64::from_le_bytes(head[16..24].try_into().ok()?);
    // Sanity bounds: a corrupt header must not claim absurd counts.
    if tensor_count == 0 || tensor_count > 100_000 || metadata_kv_count > 100_000 {
        return None;
    }
    Some(GgufHeader { version, tensor_count, metadata_kv_count })
}

/// The llama.cpp CLI, from DAMAR_LLAMA_CLI or DAMAR_WISES_DIR. Nothing is
/// downloaded silently and no path is baked in. `llama-completion` is
/// preferred over `llama-cli`: current llama.cpp releases print the
/// interactive banner and chat chrome on stdout from `llama-cli`, while
/// `llama-completion` writes logs to stderr and only the generated text to
/// stdout, so the answer can be consumed as-is.
pub fn llama_cli_path() -> Option<PathBuf> {
    if let Ok(raw) = std::env::var("DAMAR_LLAMA_CLI") {
        let path = PathBuf::from(raw);
        if path.is_file() {
            return Some(path);
        }
    }
    if let Ok(dir) = std::env::var("DAMAR_WISES_DIR") {
        for name in [
            "llama-completion",
            "llama-completion.exe",
            "llama-cli",
            "llama-cli.exe",
        ] {
            let path = PathBuf::from(&dir).join(name);
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

#[derive(Serialize, Clone)]
pub struct ModelStatus {
    pub name: &'static str,
    pub weights_present: bool,
    pub weights_valid_gguf: bool,
    pub weights_bytes: Option<u64>,
    pub gguf: Option<GgufHeader>,
    pub engine: &'static str,
    pub engine_ready: bool,
    pub languages: [&'static str; 3],
    pub context_tokens: u32,
    /// Where weights were searched, per family, verbatim.
    pub searched_paths: Vec<String>,
    /// Why this family is or is not runnable right now, plain words.
    pub reason: String,
    /// Honest stage: a weights file on disk is never labelled final
    /// or release-ready by presence alone; final is an owner verdict
    /// after evaluation, which this status cannot know.
    pub stage: &'static str,
}

pub fn model_status(model: WisesModel) -> ModelStatus {
    let weights = model.weights_path();
    let gguf = weights.as_ref().and_then(|p| parse_gguf_header(p));
    let engine_installed = llama_cli_path().is_some();
    let reason = if weights.is_none() {
        format!(
            "bobot {} belum ditemukan di jalur yang dicari (searched_paths), belum ada yang bisa dijalankan",
            model.name()
        )
    } else if gguf.is_none() {
        format!(
            "berkas bobot {} ditemukan tetapi header GGUF tidak valid, ditolak sebagai bobot",
            model.name()
        )
    } else if !engine_installed {
        format!(
            "bobot GGUF {} valid, tetapi mesin llama.cpp belum terpasang (DAMAR_LLAMA_CLI / DAMAR_WISES_DIR)",
            model.name()
        )
    } else {
        format!(
            "bobot GGUF {} valid dan mesin llama.cpp terpasang, bisa dijalankan; ini bukan vonis final/rilis",
            model.name()
        )
    };
    ModelStatus {
        name: model.name(),
        weights_present: weights.is_some(),
        weights_valid_gguf: gguf.is_some(),
        weights_bytes: weights.as_ref()
            .and_then(|p| std::fs::metadata(p).ok()).map(|m| m.len()),
        // Ready only when valid weights and a real engine are both here.
        engine_ready: gguf.is_some() && engine_installed,
        gguf: gguf.clone(),
        engine: if engine_installed { "llama.cpp" } else { "not-installed" },
        languages: ["en", "id", "jv"],
        context_tokens: 262_144,
        searched_paths: model.searched_paths(),
        reason,
        stage: if gguf.is_some() && engine_installed {
            "weights-present-unverified-final"
        } else if weights.is_some() {
            "weights-present-invalid-or-no-engine"
        } else {
            "weights-missing"
        },
    }
}

pub fn registry() -> Vec<ModelStatus> {
    WisesModel::all().into_iter().map(model_status).collect()
}

#[derive(Debug, PartialEq, Eq)]
pub enum GenerateError {
    NotMigrated,
    WeightsMissing,
    WeightsInvalid,
    EngineMissing,
    EngineFailed,
    EngineTimeout,
}

/// Real generation through llama.cpp when valid GGUF weights and the
/// engine are installed. The child is bounded by a timeout and killed by
/// its own handle on expiry, never by process name. Every missing piece
/// is an honest error, never a fabricated answer.
pub fn generate(model: WisesModel, prompt: &str) -> Result<String, GenerateError> {
    let prompt = prompt.trim();
    if prompt.is_empty() || prompt.chars().count() > 8000 {
        return Err(GenerateError::WeightsMissing);
    }
    let weights = model.weights_path().ok_or(GenerateError::WeightsMissing)?;
    if parse_gguf_header(&weights).is_none() {
        return Err(GenerateError::WeightsInvalid);
    }
    let bin = llama_cli_path().ok_or(GenerateError::EngineMissing)?;
    // `-st` (single turn) makes both llama-completion and llama-cli exit after
    // the prompt instead of waiting for another line on stdin.
    let mut child = cmd_new(&bin)
        .args(["-m", &weights.to_string_lossy(), "-p", prompt,
               "-n", "256", "--no-display-prompt", "--temp", "0.7", "-st"])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn().map_err(|_| GenerateError::EngineFailed)?;
    let timeout = std::env::var("DAMAR_WISES_TIMEOUT_SEC").ok()
        .and_then(|v| v.parse::<u64>().ok()).unwrap_or(300).clamp(5, 3600);
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed() > std::time::Duration::from_secs(timeout) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(GenerateError::EngineTimeout);
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(_) => return Err(GenerateError::EngineFailed),
        }
    }
    let out = child.wait_with_output().map_err(|_| GenerateError::EngineFailed)?;
    if !out.status.success() {
        return Err(GenerateError::EngineFailed);
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let answer = extract_answer(&raw, prompt).ok_or(GenerateError::EngineFailed)?;
    Ok(answer)
}

/// Pull the generated text out of llama.cpp stdout.
/// `llama-completion` writes only the completion to stdout (logs go to
/// stderr), sometimes followed by llama.cpp's EOS marker `[end of text]`.
/// `llama-cli` in current releases prints an interactive banner, echoes the
/// prompt after `> `, then the answer, then timings / `>` / `Exiting...`.
/// Both shapes are reduced to the bare answer, or `None` when no answer is
/// present (an empty completion is never turned into a fabricated answer).
pub(crate) fn extract_answer(raw: &str, prompt: &str) -> Option<String> {
    let normalized = raw.replace("\r\n", "\n");
    let mut text = normalized.as_str();
    let is_cli_chrome = text.contains("available commands:") || text.contains("Loading model...");
    if is_cli_chrome {
        let prompt_normalized = prompt.replace("\r\n", "\n");
        let marker = format!("\n> {}", prompt_normalized);
        let start = match text.find(&marker) {
            Some(i) => i + marker.len(),
            None => return None,
        };
        let after_prompt = &text[start..];
        let mut body = match after_prompt.find('\n') {
            Some(nl) => &after_prompt[nl + 1..],
            None => return None,
        };
        if let Some(end) = body.find("\n[ Prompt:") {
            body = &body[..end];
        } else if let Some(end) = body.find("\nExiting...") {
            body = &body[..end];
        } else if let Some(end) = body.find("\n> ") {
            body = &body[..end];
        }
        text = body;
    }
    let mut cleaned = text.trim_end();
    loop {
        if let Some(rest) = cleaned.strip_suffix("[end of text]") {
            cleaned = rest.trim_end();
        } else {
            break;
        }
    }
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_has_four_public_names() {
        let names: Vec<_> = registry().iter().map(|m| m.name).collect();
        assert_eq!(names, ["Bromo", "Merapi", "Lawu", "Semeru"]);
    }

    #[test]
    fn gguf_header_parser_validates_magic_and_counts() {
        let dir = std::env::temp_dir().join("wises-gguf-test");
        std::fs::create_dir_all(&dir).unwrap();
        let good = dir.join("good.gguf");
        let mut bytes = b"GGUF".to_vec();
        bytes.extend_from_slice(&3u32.to_le_bytes());
        bytes.extend_from_slice(&291u64.to_le_bytes());
        bytes.extend_from_slice(&42u64.to_le_bytes());
        std::fs::write(&good, &bytes).unwrap();
        let h = parse_gguf_header(&good).unwrap();
        assert_eq!(h.version, 3);
        assert_eq!(h.tensor_count, 291);
        assert_eq!(h.metadata_kv_count, 42);
        let bad = dir.join("bad.gguf");
        std::fs::write(&bad, b"not a model at all........").unwrap();
        assert!(parse_gguf_header(&bad).is_none());
        let trunc = dir.join("trunc.gguf");
        std::fs::write(&trunc, b"GGUF").unwrap();
        assert!(parse_gguf_header(&trunc).is_none());
    }

    #[test]
    fn status_names_searched_paths_reason_and_never_claims_final() {
        for m in registry() {
            assert_eq!(m.searched_paths.len(), 2, "{}", m.name);
            assert!(m.searched_paths[0].contains("WISES_"), "{}", m.name);
            assert!(m.searched_paths[1].contains("DAMAR_WISES_DIR")
                || m.searched_paths[1].ends_with(".gguf"), "{}", m.name);
            assert!(!m.reason.is_empty(), "{}", m.name);
            assert!(!m.stage.contains("final-ready"), "{}", m.name);
            if !m.weights_present {
                assert_eq!(m.stage, "weights-missing", "{}", m.name);
                assert!(m.reason.contains("belum ditemukan"), "{}", m.name);
            }
        }
    }

    #[test]
    fn engine_never_fakes_readiness_or_answers() {
        // Ready implies valid weights and an installed engine, always.
        for m in registry() {
            if m.engine_ready {
                assert!(m.weights_valid_gguf && m.engine == "llama.cpp");
            }
        }
        assert!(generate(WisesModel::Bromo, "   ").is_err());
        assert_eq!(WisesModel::from_name("merapi"), Some(WisesModel::Merapi));
        assert_eq!(WisesModel::from_name("bogus"), None);
    }

    #[test]
    fn engine_bridge_runs_installed_cli_on_valid_gguf() {
        // A stand-in llama-cli proves the bridge wiring end to end; real
        // Wises weights replace the synthetic header file when final.
        let dir = std::env::temp_dir().join(format!("wises-engine-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let weights = dir.join("bromo.gguf");
        let mut bytes = b"GGUF".to_vec();
        bytes.extend_from_slice(&3u32.to_le_bytes());
        bytes.extend_from_slice(&291u64.to_le_bytes());
        bytes.extend_from_slice(&42u64.to_le_bytes());
        std::fs::write(&weights, &bytes).unwrap();
        #[cfg(windows)]
        let bin = {
            let p = dir.join("llama-cli.bat");
            std::fs::write(&p, "@echo off\r\necho jawaban mesin uji\r\n").unwrap();
            p
        };
        #[cfg(not(windows))]
        let bin = {
            use std::os::unix::fs::PermissionsExt;
            let p = dir.join("llama-cli");
            std::fs::write(&p, "#!/bin/sh\necho jawaban mesin uji\n").unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p
        };
        std::env::set_var("WISES_BROMO_GGUF", &weights);
        std::env::set_var("DAMAR_LLAMA_CLI", &bin);
        let status = model_status(WisesModel::Bromo);
        assert!(status.weights_valid_gguf && status.engine_ready);
        assert_eq!(generate(WisesModel::Bromo, "halo").unwrap(), "jawaban mesin uji");
        std::env::remove_var("WISES_BROMO_GGUF");
        std::env::remove_var("DAMAR_LLAMA_CLI");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn extract_answer_handles_completion_and_cli_stdout_shapes() {
        // llama-completion stdout: answer plus llama.cpp EOS marker + blank lines.
        assert_eq!(
            extract_answer("Hi! How's everything? [end of text]\n\n\n", "Say hello."),
            Some("Hi! How's everything?".to_string())
        );
        assert_eq!(
            extract_answer("BANANAS is a Caribbean island.\n\n", "Name a fruit."),
            Some("BANANAS is a Caribbean island.".to_string())
        );
        // llama-cli TUI stdout: banner, echoed prompt, answer, timing footer, exit prompt.
        let cli = "\nLoading model...\n\nLOGO\n\nbuild      : b13879-9965d267d\n\
                   \navailable commands:\n  /exit or Ctrl+C     stop or exit\n\n\
                   > Say hello in one short sentence.\nHello there.\n\n\
                   [ Prompt: 978.0 t/s | Generation: 106.5 t/s ]\n\n>\nExiting...\n";
        assert_eq!(
            extract_answer(cli, "Say hello in one short sentence."),
            Some("Hello there.".to_string())
        );
        // llama-cli without timings ends with the exit prompt block.
        let no_timings = "\nLoading model...\n\navailable commands:\n  /exit or Ctrl+C     stop or exit\n\n\
                           > Write one word.\nBANANA\n\nExiting...\n";
        assert_eq!(
            extract_answer(no_timings, "Write one word."),
            Some("BANANA".to_string())
        );
        // A multi-line prompt is echoed across lines; none of it may leak into the answer.
        let multiline = "\nLoading model...\n\navailable commands:\n\n\
                         > Line one\nLine two\nANSWER\n\nExiting...\n";
        assert_eq!(
            extract_answer(multiline, "Line one\nLine two"),
            Some("ANSWER".to_string())
        );
        // No answer means no fabricated answer.
        assert_eq!(extract_answer("\n\n", "hi"), None);
        assert_eq!(extract_answer("[end of text]\n", "hi"), None);
        // A TUI banner without the echoed prompt yields no answer instead of the banner.
        assert_eq!(
            extract_answer("Loading model...\navailable commands:\n", "hi"),
            None
        );
    }

    #[test]
    #[ignore = "requires DAMAR_LLAMA_CLI and WISES_BROMO_GGUF pointing at real llama.cpp and GGUF weights"]
    fn real_llama_cli_generates_text_from_installed_weights() {
        // Real end-to-end proof for S11: valid GGUF weights on disk plus a real
        // llama.cpp binary, generating text through the packaged engine.
        let status = model_status(WisesModel::Bromo);
        assert!(status.weights_present, "{:?}", status.searched_paths);
        assert!(status.weights_valid_gguf, "{}", status.reason);
        assert!(status.engine_ready, "{}", status.reason);
        let gguf = status.gguf.expect("GGUF header");
        assert!(gguf.tensor_count > 0);
        assert!(status.weights_bytes.unwrap_or(0) > 1024);
        assert_eq!(status.engine, "llama.cpp");
        let answer = generate(WisesModel::Bromo, "Reply with one short greeting.")
            .expect("real llama.cpp generation");
        assert!(!answer.trim().is_empty());
        assert!(!answer.contains("[end of text]"), "EOS marker leaked: {answer}");
        assert!(!answer.contains("available commands:"), "TUI chrome leaked: {answer}");
        assert!(!answer.contains("Loading model..."), "TUI banner leaked: {answer}");
        println!("REAL_GGUF_ANSWER_START\n{answer}\nREAL_GGUF_ANSWER_END");
    }
}

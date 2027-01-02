// Provider-agnostic voice TTS & STT (owner 2026-12-25).
// Mirrors apps/desktop/src/core-host/voice-provider.cjs and the voice
// section of core-settings.cjs. STT and TTS are configured separately and can
// each use a different provider, including local engines:
//   - "local"    : local Supertonic TTS + local whisper.cpp STT (neutral default)
//   - "provider" : selected provider/adapters only; failure is an honest error
//   - "auto"     : provider first, automatic fallback to local with an explicit reason
// API keys live only in Core's memory, the existing DPAPI key store or env
// (for tests); no function here returns, logs or embeds a key in an error.

use super::*;
use serde_json::{json, Map, Value};
use std::io::Read as _;
use std::time::{Duration, Instant};

const VOICE_MODES: &[&str] = &["local", "provider", "auto"];
const PRICING_UNITS: &[&str] = &[
    "per_1k_chars",
    "per_1m_chars",
    "per_char",
    "per_minute",
    "per_hour",
    "per_request",
];
const TEST_TTS_TEXT: &str = "Tes koneksi suara Damar.";
const TEST_STT_AUDIO_MS: u64 = 100;

struct AdapterDef {
    id: &'static str,
    label: &'static str,
    default_base_url: Option<&'static str>,
    tts_path: &'static str,
    stt_path: &'static str,
    auth_header: &'static str,
    auth_scheme: &'static str,
    default_tts_model: &'static str,
    default_stt_model: &'static str,
    default_voice: &'static str,
}

const ADAPTERS: &[AdapterDef] = &[
    AdapterDef {
        id: "openai-compatible",
        label: "OpenAI-compatible",
        default_base_url: None,
        tts_path: "/audio/speech",
        stt_path: "/audio/transcriptions",
        auth_header: "authorization",
        auth_scheme: "Bearer",
        default_tts_model: "tts-1",
        default_stt_model: "whisper-1",
        default_voice: "alloy",
    },
    AdapterDef {
        id: "elevenlabs",
        label: "ElevenLabs",
        default_base_url: Some("https://api.elevenlabs.io"),
        tts_path: "/v1/text-to-speech/{voice}",
        stt_path: "/v1/speech-to-text",
        auth_header: "xi-api-key",
        auth_scheme: "",
        // Match the desktop REST adapter. Streaming uses elevenlabs-flash.
        default_tts_model: "eleven_multilingual_v2",
        default_stt_model: "scribe_v2_realtime",
        default_voice: "21m00Tcm4TlvDq8ikWAM",
    },
    AdapterDef {
        id: "soniox-stt", label: "Soniox STT realtime (berbayar)",
        default_base_url: Some("https://stt-rt.soniox.com"),
        tts_path: "", stt_path: "/transcribe-websocket",
        auth_header: "authorization", auth_scheme: "Bearer",
        default_tts_model: "", default_stt_model: "stt-rt-v4", default_voice: "",
    },
    AdapterDef {
        id: "elevenlabs-scribe", label: "ElevenLabs Scribe v2 Realtime (berbayar)",
        default_base_url: Some("https://api.elevenlabs.io"),
        tts_path: "", stt_path: "/v1/speech-to-text/realtime",
        auth_header: "xi-api-key", auth_scheme: "",
        default_tts_model: "", default_stt_model: "scribe_v2_realtime", default_voice: "",
    },
    AdapterDef {
        id: "deepgram-stt", label: "Deepgram Nova-3 (berbayar)",
        default_base_url: Some("https://api.deepgram.com"),
        tts_path: "", stt_path: "/v1/listen",
        auth_header: "authorization", auth_scheme: "Token",
        default_tts_model: "", default_stt_model: "nova-3", default_voice: "",
    },
    AdapterDef {
        id: "cartesia-ink", label: "Cartesia Ink (berbayar)",
        default_base_url: Some("https://api.cartesia.ai"),
        tts_path: "", stt_path: "/stt/turns/websocket",
        auth_header: "x-api-key", auth_scheme: "",
        default_tts_model: "", default_stt_model: "ink-preview", default_voice: "",
    },
    AdapterDef {
        id: "elevenlabs-flash", label: "ElevenLabs Flash v2.5 (berbayar)",
        default_base_url: Some("https://api.elevenlabs.io"),
        tts_path: "/v1/text-to-speech/{voice}/stream-input", stt_path: "",
        auth_header: "xi-api-key", auth_scheme: "",
        default_tts_model: "eleven_flash_v2_5", default_stt_model: "", default_voice: "",
    },
    AdapterDef {
        id: "cartesia-sonic", label: "Cartesia Sonic 3.6 (berbayar)",
        default_base_url: Some("https://api.cartesia.ai"),
        tts_path: "/tts/websocket", stt_path: "",
        auth_header: "x-api-key", auth_scheme: "",
        default_tts_model: "sonic-3.6", default_stt_model: "", default_voice: "",
    },
    AdapterDef {
        id: "fish-tts", label: "Fish Audio S3 Pro (berbayar)",
        default_base_url: Some("https://api.fish.audio"),
        tts_path: "/v1/tts/live", stt_path: "",
        auth_header: "authorization", auth_scheme: "Bearer",
        default_tts_model: "s3-pro", default_stt_model: "", default_voice: "",
    },
];
fn adapter_ids() -> Vec<&'static str> {
    ADAPTERS.iter().map(|a| a.id).collect()
}
fn adapter_def(id: &str) -> Option<&'static AdapterDef> {
    ADAPTERS.iter().find(|a| a.id == id)
}
fn adapter_or_default(id: &str) -> &'static AdapterDef {
    adapter_def(id).unwrap_or(&ADAPTERS[0])
}

#[derive(Debug)]
pub(super) struct VoiceError {
    pub(super) code: String,
    pub(super) status: u16,
    pub(super) detail: Option<String>,
}
impl VoiceError {
    fn new(code: &str, status: u16, detail: Option<String>) -> Self {
        VoiceError { code: code.to_string(), status, detail }
    }
}

// ---------- Validation ----------
fn voice_field_valid_flat(key: &str, v: &Value) -> bool {
    match key {
        "mode" => matches!(v.as_str(), Some("local" | "provider" | "auto")),
        "providerId" => v.as_str().is_some_and(|s| {
            s.len() <= 40
                && s.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        }),
        "providerTtsModel" | "providerSttModel" => v.as_str().is_some_and(|s| {
            (1..=128).contains(&s.len())
                && s.chars().all(|c| {
                    c.is_ascii_alphanumeric()
                        || matches!(c, '.' | '_' | ':' | '/' | '@' | '+' | '-')
                })
        }),
        "providerTtsVoice" => v.as_str().is_some_and(|s| {
            (1..=64).contains(&s.len())
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        }),
        "preset" => v.as_str().is_some_and(|s| normalize_voice_preset(s).is_some()),
        "style" => matches!(v.as_str(), Some("normal" | "jarvis")),
        "pitchSemitones" => voice_half_step_in(v, -12.0, 12.0),
        "jarvisPitchSemitones" => voice_half_step_in(v, -6.0, 0.0),
        "jarvisRingModHz" => voice_int_in(v, 5.0, 120.0),
        "jarvisRingModDepth" => voice_num_in(v, 0.0, 0.9),
        "jarvisReverbWet" => voice_num_in(v, 0.0, 0.5),
        "jarvisReverbDecayMs" => voice_int_in(v, 40.0, 400.0),
        "jarvisEqLowDb" | "jarvisEqPresenceDb" | "jarvisEqHighDb" => voice_num_in(v, -6.0, 6.0),
        "callIdlePromptSec" => voice_int_in(v, 5.0, 600.0),
        "callIdleReplySec" | "callIdleReminderSec" => voice_int_in(v, 5.0, 300.0),
        _ => false,
    }
}

fn voice_service_field_valid(key: &str, v: &Value) -> bool {
    match key {
        "mode" => matches!(v.as_str(), Some("") | Some("local") | Some("provider") | Some("auto")),
        "providerId" => v.as_str().is_some_and(|s| {
            s.len() <= 40
                && s.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        }),
        "adapter" => v.as_str().is_some_and(|s| {
            s.len() <= 32
                && s.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        }),
        "model" => v.as_str().is_some_and(|s| {
            (1..=128).contains(&s.len())
                && s.chars().all(|c| {
                    c.is_ascii_alphanumeric()
                        || matches!(c, '.' | '_' | ':' | '/' | '@' | '+' | '-')
                })
        }),
        "voice" => v.as_str().is_some_and(|s| {
            s.len() <= 64
                && (s.is_empty()
                    || s.chars()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')))
        }),
        "language" => v.as_str().is_some_and(|s| {
            s.is_empty()
                || s == "auto"
                || ((2..=3).contains(&s.len()) && s.chars().all(|c| c.is_ascii_lowercase()))
        }),
        "fallback" => v.is_boolean(),
        _ => false,
    }
}

pub(super) fn voice_field_valid(key: &str, v: &Value) -> bool {
    match key {
        "tts" | "stt" => v
            .as_object()
            .is_some_and(|o| o.iter().all(|(k, val)| voice_service_field_valid(k, val))),
        // GET /api/r9/settings injects both fields into the voice object:
        // enabled is the microphone opt-in the Presence Voice card edits
        // (apply_settings persists it to the profile), wake is read-only
        // status the card echoes back and merge drops. Rejecting them made
        // every save from that card fail VOICE_SETTINGS_INVALID.
        "enabled" => v.is_boolean(),
        "wake" => v.is_object(),
        _ => voice_field_valid_flat(key, v),
    }
}

pub(super) fn voice_settings_valid(obj: &Map<String, Value>) -> bool {
    obj.iter().all(|(k, v)| voice_field_valid(k, v))
}

pub(super) fn valid_voice_provider_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

// ---------- Defaults, sanitize, migration, merge ----------
fn voice_service_defaults(kind: &str) -> Value {
    if kind == "stt" {
        json!({"mode": "", "providerId": "", "adapter": "", "model": "whisper-1",
               "voice": "", "language": "id", "fallback": false})
    } else {
        json!({"mode": "", "providerId": "", "adapter": "", "model": "tts-1",
               "voice": "alloy", "language": "", "fallback": false})
    }
}

/// Canonical Supertonic preset ("supertonic-M1".."supertonic-M5"), accepting
/// the bare short form. Damar's voice is locked male (see voice_preset in
/// lib.rs), so F1-F5 are invalid here too instead of being stored and then
/// failing every synthesis. A bare "M5" must normalize, never silently
/// reset the owner's preset to the M2 default during sanitize.
fn normalize_voice_preset(s: &str) -> Option<String> {
    let low = s.trim().to_ascii_lowercase();
    let short = low.strip_prefix("supertonic-").unwrap_or(&low);
    let b = short.as_bytes();
    if b.len() == 2 && b[0] == b'm' && (b'1'..=b'5').contains(&b[1]) {
        Some(format!("supertonic-M{}", b[1] as char))
    } else {
        None
    }
}

fn flat_voice_defaults() -> Value {
    json!({
        "preset": "supertonic-M2", "mode": "local", "style": "normal",
        "pitchSemitones": 0.0, "providerId": "",
        "providerTtsModel": "tts-1", "providerTtsVoice": "alloy",
        "providerSttModel": "whisper-1",
        "jarvisPitchSemitones": -3.0, "jarvisRingModHz": 30.0,
        "jarvisRingModDepth": 0.25, "jarvisReverbWet": 0.12,
        "jarvisReverbDecayMs": 180.0, "jarvisEqLowDb": 0.0,
        "jarvisEqPresenceDb": 0.0, "jarvisEqHighDb": 0.0,
        "callIdlePromptSec": 45, "callIdleReplySec": 20, "callIdleReminderSec": 15
    })
}

fn fresh_voice_defaults() -> Value {
    let mut v = flat_voice_defaults();
    v["tts"] = voice_service_defaults("tts");
    v["stt"] = voice_service_defaults("stt");
    v
}

fn sanitize_voice_service(kind: &str, raw: Option<&Value>, flat: Option<&Value>) -> Value {
    let mut out = voice_service_defaults(kind);
    if let Some(obj) = raw.and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if voice_service_field_valid(k, v) {
                out[k] = v.clone();
            }
        }
        return out;
    }
    if let Some(flat_obj) = flat.and_then(|v| v.as_object()) {
        let mode = flat_obj
            .get("mode")
            .filter(|v| voice_field_valid_flat("mode", v))
            .cloned()
            .unwrap_or_else(|| json!(""));
        let provider_id = flat_obj
            .get("providerId")
            .filter(|v| voice_field_valid_flat("providerId", v))
            .cloned()
            .unwrap_or_else(|| json!(""));
        out["mode"] = mode.clone();
        out["providerId"] = provider_id;
        out["model"] = if kind == "tts" {
            flat_obj.get("providerTtsModel").cloned().unwrap_or(json!("tts-1"))
        } else {
            flat_obj.get("providerSttModel").cloned().unwrap_or(json!("whisper-1"))
        };
        if kind == "tts" {
            out["voice"] = flat_obj.get("providerTtsVoice").cloned().unwrap_or(json!("alloy"));
        }
        out["fallback"] = json!(mode.as_str() == Some("auto"));
    }
    out
}

fn sanitize_voice(raw: Option<&Value>) -> Value {
    let mut out = flat_voice_defaults();
    if let Some(obj) = raw.and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if voice_field_valid_flat(k, v) {
                out[k] = if k == "preset" {
                    v.as_str()
                        .and_then(normalize_voice_preset)
                        .map(Value::String)
                        .unwrap_or_else(|| v.clone())
                } else {
                    v.clone()
                };
            }
        }
    }
    let flat_for_migration = out.clone();
    let tts_raw = raw.and_then(|r| r.get("tts"));
    let stt_raw = raw.and_then(|r| r.get("stt"));
    out["tts"] = sanitize_voice_service("tts", tts_raw, Some(&flat_for_migration));
    out["stt"] = sanitize_voice_service("stt", stt_raw, Some(&flat_for_migration));
    out
}

pub(super) fn voice_settings_value_internal() -> Value {
    let stored = control_settings_snapshot();
    let raw = stored.get("voice").filter(|v| v.is_object());
    let mut cfg = match raw {
        Some(v) => sanitize_voice(Some(v)),
        None => fresh_voice_defaults(),
    };
    cfg["enabled"] = json!(load_profile().voice_enabled);
    cfg
}

pub(super) fn merge_voice_settings(existing: Option<&Map<String, Value>>, input: &Map<String, Value>) -> Value {
    let mut next = match existing {
        Some(obj) => sanitize_voice(Some(&Value::Object(obj.clone()))),
        None => fresh_voice_defaults(),
    };
    let tts_input = input.get("tts").and_then(|v| v.as_object());
    let stt_input = input.get("stt").and_then(|v| v.as_object());
    let mut flat_input: Map<String, Value> = Map::new();
    for (k, v) in input {
        if k == "tts" || k == "stt" {
            continue;
        }
        if voice_field_valid_flat(k, v) {
            flat_input.insert(k.clone(), v.clone());
        }
    }
    for (k, v) in &flat_input {
        next[k] = if k == "preset" {
            v.as_str()
                .and_then(normalize_voice_preset)
                .map(Value::String)
                .unwrap_or_else(|| v.clone())
        } else {
            v.clone()
        };
    }
    let next_tts = {
        let mut base = next.get("tts").and_then(|v| v.as_object()).cloned().unwrap_or_default();
        if let Some(t) = tts_input {
            for (k, v) in t {
                if voice_service_field_valid(k, v) {
                    base.insert(k.clone(), v.clone());
                }
            }
        }
        Value::Object(base)
    };
    let next_stt = {
        let mut base = next.get("stt").and_then(|v| v.as_object()).cloned().unwrap_or_default();
        if let Some(t) = stt_input {
            for (k, v) in t {
                if voice_service_field_valid(k, v) {
                    base.insert(k.clone(), v.clone());
                }
            }
        }
        Value::Object(base)
    };
    next["tts"] = next_tts;
    next["stt"] = next_stt;

    // Legacy flat fields mirror into the per-service objects only for fields
    // the caller did not send nested.
    let has_tts_key = |k: &str| tts_input.map(|o| o.contains_key(k)).unwrap_or(false);
    let has_stt_key = |k: &str| stt_input.map(|o| o.contains_key(k)).unwrap_or(false);
    if let Some(v) = flat_input.get("mode") {
        if !has_tts_key("mode") {
            next["tts"]["mode"] = v.clone();
        }
        if !has_stt_key("mode") {
            next["stt"]["mode"] = v.clone();
        }
        // Auto means provider first with local fallback. A flat-only save
        // (Presence Voice card) carries no fallback choice, so do not let a
        // stale nested fallback=false from an earlier local save turn auto
        // into provider-only. Explicit nested fallback (Control) still wins.
        if v.as_str() == Some("auto") {
            if !has_tts_key("fallback") {
                next["tts"]["fallback"] = json!(true);
            }
            if !has_stt_key("fallback") {
                next["stt"]["fallback"] = json!(true);
            }
        }
    }
    if let Some(v) = flat_input.get("providerId") {
        if !has_tts_key("providerId") {
            next["tts"]["providerId"] = v.clone();
        }
        if !has_stt_key("providerId") {
            next["stt"]["providerId"] = v.clone();
        }
    }
    if let Some(v) = flat_input.get("providerTtsModel") {
        if !has_tts_key("model") {
            next["tts"]["model"] = v.clone();
        }
    }
    if let Some(v) = flat_input.get("providerTtsVoice") {
        if !has_tts_key("voice") {
            next["tts"]["voice"] = v.clone();
        }
    }
    if let Some(v) = flat_input.get("providerSttModel") {
        if !has_stt_key("model") {
            next["stt"]["model"] = v.clone();
        }
    }

    // Nested per-service updates mirror back into legacy flat fields.
    if let Some(t) = tts_input {
        if let Some(m) = t.get("mode") {
            if !flat_input.contains_key("mode") {
                if let Some(ms) = m.as_str().filter(|s| !s.is_empty()) {
                    next["mode"] = json!(ms);
                }
            }
        }
        if let Some(v) = t.get("providerId") {
            if !flat_input.contains_key("providerId") {
                next["providerId"] = v.clone();
            }
        }
        if let Some(v) = t.get("model") {
            next["providerTtsModel"] = v.clone();
        }
        if let Some(v) = t.get("voice") {
            next["providerTtsVoice"] = v.clone();
        }
    }
    if let Some(t) = stt_input {
        if let Some(m) = t.get("mode") {
            if !flat_input.contains_key("mode") {
                if let Some(ms) = m.as_str().filter(|s| !s.is_empty()) {
                    next["mode"] = json!(ms);
                }
            }
        }
        if let Some(v) = t.get("providerId") {
            if !flat_input.contains_key("providerId") && !has_tts_key("providerId") {
                next["providerId"] = v.clone();
            }
        }
        if let Some(v) = t.get("model") {
            next["providerSttModel"] = v.clone();
        }
    }
    next
}

// ---------- Adapter helpers ----------
fn infer_adapter(adapter_hint: Option<&str>, id: &str, base_url: &str) -> String {
    if let Some(h) = adapter_hint {
        let hint = h.trim().to_ascii_lowercase();
        if !hint.is_empty() {
            return hint;
        }
    }
    if id.to_ascii_lowercase().contains("elevenlabs") {
        return "elevenlabs".to_string();
    }
    if let Some(host) = url_host(base_url) {
        let h = host.to_ascii_lowercase();
        if h == "elevenlabs.io" || h.ends_with(".elevenlabs.io") {
            return "elevenlabs".to_string();
        }
    }
    "openai-compatible".to_string()
}

/// Host part (including brackets for IPv6 literals) of an http(s) URL.
fn url_host(url: &str) -> Option<String> {
    let low = url.trim();
    let rest = if low.len() >= 8 && low[..8].eq_ignore_ascii_case("https://") {
        &low[8..]
    } else if low.len() >= 7 && low[..7].eq_ignore_ascii_case("http://") {
        &low[7..]
    } else {
        return None;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return None;
    }
    // Strip userinfo, keep host/port.
    let hostport = authority.rsplit('@').next().unwrap_or(authority);
    if hostport.starts_with('[') {
        let end = hostport.find(']')?;
        return Some(hostport[..=end].to_string());
    }
    Some(hostport.split(':').next().unwrap_or("").to_string())
}

fn is_loopback_url(url: &str) -> bool {
    let Some(host) = url_host(url) else { return false };
    matches!(host.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost" | "[::1]" | "::1")
}

fn adapter_default_base(adapter_id: &str) -> String {
    if adapter_id == "elevenlabs" {
        for name in ["DAMAR_ELEVENLABS_BASE_URL", "DAMAR_VOICE_ELEVENLABS_BASE_URL"] {
            if let Ok(raw) = std::env::var(name) {
                let t = raw.trim();
                if t.len() >= 7
                    && (t[..7].eq_ignore_ascii_case("http://")
                        || (t.len() >= 8 && t[..8].eq_ignore_ascii_case("https://")))
                {
                    return t.to_string();
                }
            }
        }
    }
    adapter_def(adapter_id)
        .and_then(|a| a.default_base_url)
        .unwrap_or("")
        .to_string()
}

fn normalize_base_url(adapter_id: &str, base_url: &str) -> String {
    let mut base = base_url.trim().trim_end_matches('/').to_string();
    if adapter_id == "elevenlabs" && base.len() >= 3 && base[base.len() - 3..].eq_ignore_ascii_case("/v1") {
        base.truncate(base.len() - 3);
        while base.ends_with('/') {
            base.pop();
        }
    }
    base
}

fn env_key_name(provider_id: &str) -> Option<String> {
    let id = provider_id.trim().to_ascii_lowercase();
    if id.is_empty() {
        return None;
    }
    let up = id.to_ascii_uppercase();
    let mut out = String::new();
    let mut in_sep = false;
    for c in up.chars() {
        if c.is_ascii_uppercase() || c.is_ascii_digit() {
            out.push(c);
            in_sep = false;
        } else if !in_sep {
            out.push('_');
            in_sep = true;
        }
    }
    Some(format!("DAMAR_PROVIDER_{}_API_KEY", out))
}

fn env_key_for(provider_id: &str) -> Option<String> {
    let name = env_key_name(provider_id)?;
    std::env::var(name).ok().and_then(|v| {
        let t = v.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    })
}

fn provider_model_for(adapter_id: &str, service: &str, model: &str) -> String {
    let adapter = adapter_or_default(adapter_id);
    let fallback = if service == "stt" {
        adapter.default_stt_model
    } else {
        adapter.default_tts_model
    };
    let m = model.trim();
    if m.is_empty() {
        return fallback.to_string();
    }
    if adapter_id != "openai-compatible" && (m == "tts-1" || m == "whisper-1") {
        return fallback.to_string();
    }
    m.to_string()
}

fn provider_voice_for(adapter_id: &str, voice: &str) -> String {
    let adapter = adapter_or_default(adapter_id);
    let v = voice.trim();
    if v.is_empty() {
        return adapter.default_voice.to_string();
    }
    // Neutral placeholder inherited from the OpenAI-compatible defaults must
    // not be sent to another provider (e.g. ElevenLabs voice IDs).
    if adapter_id != "openai-compatible" && v == "alloy" {
        return adapter.default_voice.to_string();
    }
    v.to_string()
}

fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~'
            | b'*' | b'\'' | b'(' | b')' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn wav_from_pcm16(pcm: &[u8], sample_rate: u32, channels: u16, bits_per_sample: u16) -> Vec<u8> {
    let mut out = Vec::with_capacity(44 + pcm.len());
    let byte_rate = sample_rate * channels as u32 * (bits_per_sample as u32 / 8);
    let block_align = channels * (bits_per_sample / 8);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36u32.saturating_add(pcm.len() as u32)).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&bits_per_sample.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
    out.extend_from_slice(pcm);
    out
}

// ---------- Secret redaction ----------
fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}
fn is_key_run_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}
/// JS equivalent: out.replace(/\b(sk|xi)[-_][A-Za-z0-9_-]{8,}\b/g, '[redacted]').slice(0, 300)
fn redact_secret(text: &str, secret: Option<&str>) -> String {
    let mut out = text.to_string();
    if let Some(s) = secret {
        if !s.is_empty() {
            out = out.replace(s, "[redacted]");
        }
    }
    let bytes = out.as_bytes();
    let mut result = String::new();
    let mut i = 0usize;
    while i < bytes.len() {
        let boundary_before = i == 0 || !is_word_byte(bytes[i - 1]);
        let prefix_ok = boundary_before
            && i + 2 < bytes.len()
            && ((bytes[i] == b's' && bytes[i + 1] == b'k') || (bytes[i] == b'x' && bytes[i + 1] == b'i'))
            && (bytes[i + 2] == b'-' || bytes[i + 2] == b'_');
        if prefix_ok {
            let run_start = i + 3;
            let mut run_end = run_start;
            while run_end < bytes.len() && is_key_run_byte(bytes[run_end]) {
                run_end += 1;
            }
            // The regex ends on a word boundary: the matched token must end on a word
            // byte (alnum/_), or on a non-word byte followed by a word byte.
            let mut match_end = run_end;
            if match_end > run_start && !is_word_byte(bytes[match_end - 1]) {
                if match_end < bytes.len() && is_word_byte(bytes[match_end]) {
                    // boundary between trailing '-' and a word byte is valid
                } else {
                    while match_end > run_start && !is_word_byte(bytes[match_end - 1]) {
                        match_end -= 1;
                    }
                }
            }
            let token_len = match_end.saturating_sub(run_start);
            if token_len >= 8 && match_end > run_start {
                result.push_str("[redacted]");
                i = match_end;
                continue;
            }
        }
        // Copy one UTF-8 character.
        let ch = out[i..].chars().next().unwrap_or('\0');
        result.push(ch);
        i += ch.len_utf8();
    }
    result.chars().take(300).collect()
}

// ---------- Target resolution ----------
#[derive(Clone, Debug)]
struct Target {
    id: String,
    label: String,
    adapter: String,
    base_url: String,
    api_key: Option<String>,
    key_source: Option<String>,
    configured: bool,
    reason: Option<String>,
    source: String,
}

fn raw_provider_base(p: &Value) -> String {
    let b = item_text(p, &["baseUrl", "base_url", "url"]);
    if !b.is_empty() {
        return b;
    }
    let id = item_text(p, &["id", "provider", "name"]).to_ascii_lowercase();
    if let Some(preset) = provider_preset(&id) {
        return preset.base_url.to_string();
    }
    String::new()
}

fn registry_rows() -> Vec<Value> {
    raw_collection("providers")
        .into_iter()
        .filter(|p| {
            if !p.is_object() {
                return false;
            }
            if p.get("virtual").and_then(|v| v.as_bool()) == Some(true) {
                return false;
            }
            if p.get("configured").and_then(|v| v.as_bool()) == Some(false) {
                return false;
            }
            let id = item_text(p, &["id", "provider", "name"]).to_ascii_lowercase();
            !id.is_empty()
        })
        .collect()
}

fn row_has_raw_key(row: &Value) -> bool {
    for k in ["apiKey", "keySecret"] {
        if let Some(s) = row.get(k).and_then(|v| v.as_str()) {
            if !s.trim().is_empty() {
                return true;
            }
        }
    }
    false
}

fn key_from_sources(row: Option<&Value>, id: &str) -> (Option<String>, Option<String>) {
    if let Some(r) = row {
        for k in ["apiKey", "keySecret"] {
            if let Some(s) = r.get(k).and_then(|v| v.as_str()) {
                let t = s.trim();
                if !t.is_empty() {
                    return (Some(t.to_string()), Some("registry".to_string()));
                }
            }
        }
    }
    if let Some(k) = provider_key_from_vault(id) {
        let t = k.trim();
        if !t.is_empty() {
            return (Some(t.to_string()), Some("key-store".to_string()));
        }
    }
    if let Some(k) = env_key_for(id) {
        return (Some(k), Some("env".to_string()));
    }
    (None, None)
}

fn finish_target(
    id: &str,
    label: &str,
    adapter: &str,
    base_url: &str,
    api_key: Option<String>,
    key_source: Option<String>,
    source: &str,
) -> Target {
    let adapter_id = infer_adapter(Some(adapter), id, base_url);
    let normalized_base = normalize_base_url(&adapter_id, base_url);
    let loopback = is_loopback_url(&normalized_base);
    let mut configured = true;
    let mut reason = None;
    if normalized_base.is_empty() {
        configured = false;
        reason = Some("VOICE_PROVIDER_UNAVAILABLE".to_string());
    } else if api_key.is_none() && !loopback {
        configured = false;
        reason = Some("VOICE_PROVIDER_NOT_CONFIGURED".to_string());
    }
    let eff_key_source = if api_key.is_some() {
        key_source
    } else if loopback {
        Some("loopback".to_string())
    } else {
        None
    };
    Target {
        id: id.to_string(),
        label: if label.is_empty() { id.to_string() } else { label.to_string() },
        adapter: adapter_id,
        base_url: normalized_base,
        api_key,
        key_source: eff_key_source,
        configured,
        reason,
        source: source.to_string(),
    }
}

fn resolve_target(cfg: &Value, service: &str, eff: &Effective) -> Option<Target> {
    let provider_id = eff.provider_id.clone();
    let adapter_hint = eff.adapter.to_ascii_lowercase();
    let _ = (cfg, service);
    let rows = registry_rows();
    let chosen = if !provider_id.is_empty() {
        rows.iter().find(|p| {
            item_text(p, &["id", "provider", "name"]).eq_ignore_ascii_case(&provider_id)
        })
    } else {
        let active = active_selection()
            .and_then(|v| v["provider"].as_str().map(str::to_string))
            .map(|s| catalog_provider_id(&s));
        active
            .as_deref()
            .and_then(|a| {
                rows.iter()
                    .find(|p| item_text(p, &["id", "provider", "name"]).eq_ignore_ascii_case(a))
            })
            .or_else(|| rows.first())
    };
    if let Some(row) = chosen {
        let id = item_text(row, &["id", "provider", "name"]).to_ascii_lowercase();
        let label = item_text(row, &["label", "name"]);
        let base = raw_provider_base(row);
        let row_adapter = row.get("adapter").and_then(|v| v.as_str()).unwrap_or("");
        let hint = if !adapter_hint.is_empty() { adapter_hint.as_str() } else { row_adapter };
        let adapter = infer_adapter(Some(hint), &id, &base);
        let (api, key_source) = key_from_sources(Some(row), &id);
        return Some(finish_target(&id, &label, &adapter, &base, api, key_source, "registry"));
    }
    if provider_id.is_empty() {
        if let Some(def) = adapter_def(&adapter_hint) {
            if def.default_base_url.is_some() {
                let base = adapter_default_base(&adapter_hint);
                let (api, key_source) = key_from_sources(None, &adapter_hint);
                return Some(finish_target(
                    &adapter_hint,
                    def.label,
                    &adapter_hint,
                    &base,
                    api,
                    key_source,
                    "adapter",
                ));
            }
        }
        return None;
    }
    let synthetic = if adapter_def(&provider_id).is_some() {
        Some(provider_id.clone())
    } else if let Some(def) = adapter_def(&adapter_hint) {
        if def.default_base_url.is_some() {
            Some(adapter_hint.clone())
        } else {
            None
        }
    } else {
        None
    };
    if let Some(ad) = synthetic {
        let base = adapter_default_base(&ad);
        let (api, key_source) = key_from_sources(None, &provider_id);
        let label = adapter_def(&ad).map(|d| d.label).unwrap_or(&provider_id);
        return Some(finish_target(
            &provider_id,
            label,
            &ad,
            &base,
            api,
            key_source,
            "adapter",
        ));
    }
    None
}

fn target_reason(target: &Option<Target>) -> Option<String> {
    match target {
        None => Some("VOICE_PROVIDER_UNAVAILABLE".to_string()),
        Some(t) if !t.configured => Some(
            t.reason
                .clone()
                .unwrap_or_else(|| "VOICE_PROVIDER_NOT_CONFIGURED".to_string()),
        ),
        Some(_) => None,
    }
}

// ---------- Effective service config and overrides ----------
#[derive(Clone, Debug)]
struct Effective {
    service: String,
    mode: String,
    provider_id: String,
    adapter: String,
    model: String,
    voice: String,
    language: String,
    fallback: bool,
}

fn pick_nonempty(candidates: &[&str]) -> String {
    candidates
        .iter()
        .find(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_default()
}

fn canonical_overrides(service: &str, opts: &Value) -> Map<String, Value> {
    let kind = if service == "stt" { "stt" } else { "tts" };
    let mut o = Map::new();
    let Some(opts_obj) = opts.as_object() else { return o };
    for k in ["mode", "providerId", "adapter", "language", "fallback"] {
        if let Some(v) = opts_obj.get(k) {
            o.insert(k.to_string(), v.clone());
        }
    }
    let nested = opts_obj.get(kind).and_then(|v| v.as_object());
    if let Some(n) = nested {
        for k in ["mode", "providerId", "adapter", "language", "fallback"] {
            if !o.contains_key(k) {
                if let Some(v) = n.get(k) {
                    o.insert(k.to_string(), v.clone());
                }
            }
        }
    }
    let model = if kind == "tts" && opts_obj.get("providerTtsModel").is_some() {
        opts_obj.get("providerTtsModel")
    } else if kind == "stt" && opts_obj.get("providerSttModel").is_some() {
        opts_obj.get("providerSttModel")
    } else if let Some(m) = opts_obj.get("model") {
        Some(m)
    } else {
        nested.and_then(|n| n.get("model"))
    };
    if let Some(m) = model {
        o.insert("model".to_string(), m.clone());
    }
    let voice = if kind == "tts" {
        if let Some(v) = opts_obj.get("providerTtsVoice") {
            Some(v)
        } else if let Some(v) = opts_obj.get("ttsVoice") {
            Some(v)
        } else {
            nested.and_then(|n| n.get("voice"))
        }
    } else {
        nested.and_then(|n| n.get("voice"))
    };
    if let Some(v) = voice {
        o.insert("voice".to_string(), v.clone());
    }
    o
}

fn effective_service_config(cfg: &Value, service: &str, ov: &Map<String, Value>) -> Effective {
    let kind = if service == "stt" { "stt" } else { "tts" };
    let nested = cfg.get(kind).and_then(|v| v.as_object());
    let nested_str = |k: &str| nested.and_then(|n| n.get(k)).and_then(|v| v.as_str()).unwrap_or("");
    let ov_str = |k: &str| ov.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let cfg_str = |k: &str| cfg.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let raw_mode = pick_nonempty(&[ov_str("mode"), nested_str("mode"), cfg_str("mode")]);
    let mode = if VOICE_MODES.contains(&raw_mode.as_str()) {
        raw_mode
    } else {
        "local".to_string()
    };
    let explicit_fallback = ov.get("fallback").or_else(|| nested.and_then(|n| n.get("fallback")));
    let fallback = if mode == "auto" {
        explicit_fallback.map(|v| v != &Value::Bool(false)).unwrap_or(true)
    } else {
        explicit_fallback.and_then(|v| v.as_bool()).unwrap_or(false)
    };
    let provider_id = pick_nonempty(&[ov_str("providerId"), nested_str("providerId"), cfg_str("providerId")]);
    let adapter = pick_nonempty(&[ov_str("adapter"), nested_str("adapter"), cfg_str("adapter")]).to_ascii_lowercase();
    let default_model = if kind == "stt" { "whisper-1" } else { "tts-1" };
    let cfg_model = if kind == "stt" { cfg_str("providerSttModel") } else { cfg_str("providerTtsModel") };
    let model = pick_nonempty(&[ov_str("model"), nested_str("model"), cfg_model, default_model]);
    let default_voice = if kind == "tts" { "alloy" } else { "" };
    let cfg_voice = if kind == "tts" { cfg_str("providerTtsVoice") } else { "" };
    let voice = pick_nonempty(&[ov_str("voice"), nested_str("voice"), cfg_voice, default_voice]);
    let default_language = if kind == "stt" { "id" } else { "" };
    let language = pick_nonempty(&[ov_str("language"), nested_str("language"), default_language]);
    Effective { service: kind.to_string(), mode, provider_id, adapter, model, voice, language, fallback }
}

// ---------- Pricing ----------
fn default_pricing() -> Value {
    json!({
        "known": false, "amount": null, "currency": null, "unit": null,
        "rate": null, "label": "Tidak diketahui", "reason": "VOICE_PRICING_UNKNOWN"
    })
}

fn pricing_entry_valid(c: Option<&Value>) -> Option<(String, f64, String)> {
    let obj = c?.as_object()?;
    let unit = obj.get("unit")?.as_str()?;
    if !PRICING_UNITS.contains(&unit) {
        return None;
    }
    let amount = match obj.get("amount")? {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    if !amount.is_finite() || amount < 0.0 {
        return None;
    }
    let currency = obj
        .get("currency")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("USD")
        .to_string();
    Some((unit.to_string(), amount, currency))
}

fn find_pricing_entry(pricing: &Value, provider_id: &str, adapter: &str, service: &str) -> Option<(String, f64, String)> {
    if !pricing.is_object() {
        return None;
    }
    let mut candidates: Vec<Option<&Value>> = Vec::new();
    if let Some(pid) = (!provider_id.is_empty()).then_some(provider_id) {
        candidates.push(pricing.get("providers").and_then(|v| v.get(pid)).and_then(|v| v.get(service)));
    }
    if !adapter.is_empty() {
        candidates.push(pricing.get("adapters").and_then(|v| v.get(adapter)).and_then(|v| v.get(service)));
    }
    if let Some(pid) = (!provider_id.is_empty()).then_some(provider_id) {
        candidates.push(pricing.get(service).and_then(|v| v.get(pid)));
        candidates.push(pricing.get(pid).and_then(|v| v.get(service)));
    }
    for c in candidates {
        if let Some(valid) = pricing_entry_valid(c) {
            return Some(valid);
        }
    }
    pricing_entry_valid(pricing.get(service))
}

fn estimate_voice_cost(
    pricing: Option<&Value>,
    provider_id: &str,
    adapter: &str,
    service: &str,
    chars: f64,
    audio_ms: f64,
    requests: f64,
) -> Value {
    let Some(pricing) = pricing else { return default_pricing() };
    let Some((unit, rate, currency)) = find_pricing_entry(pricing, provider_id, adapter, service) else {
        return default_pricing();
    };
    let n_chars = chars.max(0.0);
    let ms = audio_ms.max(0.0);
    let reqs = requests.max(1.0);
    let units = match unit.as_str() {
        "per_1k_chars" => n_chars / 1000.0,
        "per_1m_chars" => n_chars / 1000000.0,
        "per_char" => n_chars,
        "per_minute" => ms / 60000.0,
        "per_hour" => ms / 3600000.0,
        "per_request" => reqs,
        _ => return default_pricing(),
    };
    let amount = (rate * units * 1e6).round() / 1e6;
    let label = format!("{} {}", currency, amount);
    json!({
        "known": true, "amount": amount, "currency": currency,
        "unit": unit, "rate": rate, "label": label, "reason": null
    })
}

fn load_voice_pricing() -> Option<Value> {
    let file = std::env::var("DAMAR_VOICE_PRICING_FILE")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root().join("configs").join("voice-pricing.json"));
    let text = fs::read_to_string(file).ok()?;
    let parsed: Value = serde_json::from_str(&text).ok()?;
    if parsed.is_object() {
        Some(parsed)
    } else {
        None
    }
}

// ---------- HTTP provider calls ----------
enum HttpErr {
    Status(u16, String),
    Timeout(String),
    Unreachable(String),
}

fn transport_is_timeout(t: &ureq::Transport) -> bool {
    let low = t.to_string().to_lowercase();
    if low.contains("timeout") || low.contains("timed out") {
        return true;
    }
    let mut src: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(t);
    while let Some(e) = src {
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            if matches!(io.kind(), std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock) {
                return true;
            }
        }
        let msg = e.to_string().to_lowercase();
        if msg.contains("timeout") || msg.contains("timed out") {
            return true;
        }
        src = e.source();
    }
    false
}

fn classify_ureq_error(err: ureq::Error) -> HttpErr {
    match err {
        ureq::Error::Status(code, resp) => {
            let body = resp.into_string().unwrap_or_default();
            HttpErr::Status(code, body)
        }
        ureq::Error::Transport(t) => {
            let msg = t.to_string();
            if transport_is_timeout(&t) {
                HttpErr::Timeout(msg)
            } else {
                HttpErr::Unreachable(msg)
            }
        }
    }
}

fn read_response_bytes(resp: ureq::Response, limit: u64) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    resp.into_reader()
        .take(limit)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    Ok(buf)
}

fn post_json(
    url: &str,
    headers: &[(&str, &str)],
    body: &Value,
    timeout: Duration,
) -> Result<(u16, Vec<u8>), HttpErr> {
    let mut req = https_agent().post(url).timeout(timeout);
    for (k, v) in headers {
        req = req.set(k, v);
    }
    match req.send_json(body.clone()) {
        Ok(resp) => {
            let status = resp.status();
            let bytes = read_response_bytes(resp, 32 * 1024 * 1024)
                .map_err(HttpErr::Unreachable)?;
            Ok((status, bytes))
        }
        Err(e) => Err(classify_ureq_error(e)),
    }
}

fn post_bytes(
    url: &str,
    headers: &[(&str, &str)],
    body: &[u8],
    timeout: Duration,
) -> Result<(u16, Vec<u8>), HttpErr> {
    let mut req = https_agent().post(url).timeout(timeout);
    for (k, v) in headers {
        req = req.set(k, v);
    }
    match req.send_bytes(body) {
        Ok(resp) => {
            let status = resp.status();
            let bytes = read_response_bytes(resp, 32 * 1024 * 1024)
                .map_err(HttpErr::Unreachable)?;
            Ok((status, bytes))
        }
        Err(e) => Err(classify_ureq_error(e)),
    }
}

fn http_voice_error(prefix: &str, err: HttpErr, secret: Option<&str>) -> VoiceError {
    match err {
        HttpErr::Status(code, body) => {
            let detail = redact_secret(&body, secret);
            let detail: String = detail.chars().take(140).collect();
            VoiceError::new(&format!("{prefix}_HTTP_{code}"), 502, Some(detail))
        }
        HttpErr::Timeout(msg) => VoiceError::new(
            "VOICE_PROVIDER_TIMEOUT",
            504,
            Some(redact_secret(&msg, secret)),
        ),
        HttpErr::Unreachable(msg) => VoiceError::new(
            "VOICE_PROVIDER_UNREACHABLE",
            502,
            Some(redact_secret(&msg, secret)),
        ),
    }
}

fn build_multipart_wav(wav: &[u8], fields: &[(&str, String)]) -> (String, Vec<u8>) {
    let boundary = format!("----DamarVoiceBoundary{}", hex_bytes(&random_bytes(8)));
    let mut body: Vec<u8> = Vec::with_capacity(wav.len() + 512);
    for (name, value) in fields {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )
            .as_bytes(),
        );
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(wav);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (boundary, body)
}

struct SynthOut {
    audio: Vec<u8>,
    engine: String,
    provider_id: String,
    adapter: String,
    model: String,
    voice: String,
    language: Option<String>,
    ms: u64,
    fx_ms: u64,
}

fn synthesize_via_provider_with(
    target: Option<&Target>,
    text: &str,
    model: &str,
    voice: &str,
    language: &str,
    timeout: Duration,
) -> Result<SynthOut, VoiceError> {
    let Some(target) = target else {
        return Err(VoiceError::new("VOICE_PROVIDER_UNAVAILABLE", 503, None));
    };
    if target.base_url.is_empty() {
        return Err(VoiceError::new("VOICE_PROVIDER_UNAVAILABLE", 503, None));
    }
    if !target.configured {
        return Err(VoiceError::new(
            target
                .reason
                .as_deref()
                .unwrap_or("VOICE_PROVIDER_NOT_CONFIGURED"),
            503,
            None,
        ));
    }
    let adapter_id = infer_adapter(Some(&target.adapter), &target.id, &target.base_url);
    if adapter_def(&adapter_id).is_none() {
        return Err(VoiceError::new(
            "VOICE_PROVIDER_ADAPTER_UNKNOWN",
            400,
            Some(adapter_id.clone()),
        ));
    }
    let t0 = Instant::now();
    let eff_model = provider_model_for(&adapter_id, "tts", model);
    let eff_voice = provider_voice_for(&adapter_id, voice);
    let base = normalize_base_url(&adapter_id, &target.base_url);
    let secret = target.api_key.as_deref();
    if super::voice_stream::is_stream_adapter(&adapter_id) {
        let key = secret.unwrap_or("");
        let (pcm, _meta) = super::voice_stream::synthesize_stream(
            &adapter_id, key, text, &eff_model, &eff_voice, language, timeout,
        ).map_err(|e| VoiceError::new("VOICE_PROVIDER_TTS_STREAM", 502, Some(e)))?;
        return Ok(SynthOut {
            audio: wav_from_pcm16(&pcm, 16000, 1, 16),
            engine: format!("provider:{}", target.id),
            provider_id: target.id.clone(),
            adapter: adapter_id,
            model: eff_model,
            voice: eff_voice,
            language: if language.is_empty() { None } else { Some(language.to_string()) },
            ms: t0.elapsed().as_millis() as u64,
            fx_ms: 0,
        });
    }
    let audio_bytes = if adapter_id == "elevenlabs" {
        let url = format!(
            "{}/v1/text-to-speech/{}?output_format=pcm_16000",
            base,
            encode_uri_component(&eff_voice)
        );
        let mut payload = json!({"text": text, "model_id": eff_model});
        if !language.is_empty() && language != "auto" {
            payload["language_code"] = json!(language);
        }
        let mut headers: Vec<(&str, &str)> = vec![
            ("Content-Type", "application/json"),
            ("Accept", "audio/pcm, audio/wav, application/octet-stream"),
        ];
        if let Some(k) = secret {
            headers.push(("xi-api-key", k));
        }
        let res = post_json(&url, &headers, &payload, timeout)
            .map_err(|e| http_voice_error("VOICE_PROVIDER_TTS", e, secret));
        res.map(|(_, bytes)| bytes)
    } else {
        let url = format!("{}/audio/speech", base);
        let payload = json!({
            "model": eff_model, "input": text, "voice": eff_voice, "response_format": "wav"
        });
        let mut headers: Vec<(&str, &str)> = vec![
            ("Content-Type", "application/json"),
            ("Accept", "audio/wav, audio/mpeg, application/octet-stream"),
        ];
        let bearer;
        if let Some(k) = secret {
            bearer = format!("Bearer {}", k);
            headers.push(("authorization", &bearer));
        }
        let res = post_json(&url, &headers, &payload, timeout)
            .map_err(|e| http_voice_error("VOICE_PROVIDER_TTS", e, secret));
        res.map(|(_, bytes)| bytes)
    }?;
    if audio_bytes.is_empty() {
        return Err(VoiceError::new("VOICE_PROVIDER_EMPTY_AUDIO", 502, None));
    }
    let audio = if audio_bytes.len() >= 4 && &audio_bytes[..4] == b"RIFF" && adapter_id == "elevenlabs" {
        audio_bytes
    } else if adapter_id == "elevenlabs" {
        wav_from_pcm16(&audio_bytes, 16000, 1, 16)
    } else {
        audio_bytes
    };
    let ms = t0.elapsed().as_millis() as u64;
    Ok(SynthOut {
        audio,
        engine: format!("provider:{}", target.id),
        provider_id: target.id.clone(),
        adapter: adapter_id,
        model: eff_model,
        voice: eff_voice,
        language: if language.is_empty() {
            None
        } else {
            Some(language.to_string())
        },
        ms,
        fx_ms: 0,
    })
}

struct SttOut {
    text: String,
    engine: String,
    provider_id: String,
    adapter: String,
    model: String,
    language: String,
    stt_ms: u64,
    total_ms: u64,
}

fn transcribe_via_provider_with(
    target: Option<&Target>,
    wav: &[u8],
    model: &str,
    language: &str,
    timeout: Duration,
) -> Result<SttOut, VoiceError> {
    let Some(target) = target else {
        return Err(VoiceError::new("VOICE_PROVIDER_UNAVAILABLE", 503, None));
    };
    if target.base_url.is_empty() {
        return Err(VoiceError::new("VOICE_PROVIDER_UNAVAILABLE", 503, None));
    }
    if !target.configured {
        return Err(VoiceError::new(
            target
                .reason
                .as_deref()
                .unwrap_or("VOICE_PROVIDER_NOT_CONFIGURED"),
            503,
            None,
        ));
    }
    let adapter_id = infer_adapter(Some(&target.adapter), &target.id, &target.base_url);
    if adapter_def(&adapter_id).is_none() {
        return Err(VoiceError::new(
            "VOICE_PROVIDER_ADAPTER_UNKNOWN",
            400,
            Some(adapter_id.clone()),
        ));
    }
    let t0 = Instant::now();
    let eff_model = provider_model_for(&adapter_id, "stt", model);
    let base = normalize_base_url(&adapter_id, &target.base_url);
    let secret = target.api_key.as_deref();
    if super::voice_stream::is_stream_adapter(&adapter_id) {
        let key = secret.unwrap_or("");
        let vocab: Vec<String> = ["Damar","Mata Dewa","CCTV","Simbion","Pandawa","Werkudara",
            "Sadewa","Puntadewa","Nakula","Janaka","YouTube","Denny Caknan","Guyon Waton",
            "Wises","Explorer","scratch","Control"]
            .iter().map(|v| v.to_string()).collect();
        let (text, _meta) = super::voice_stream::transcribe_stream(
            &adapter_id, key, wav, &eff_model, language, &vocab, timeout,
        ).map_err(|e| VoiceError::new("VOICE_PROVIDER_STT_STREAM", 502, Some(e)))?;
        let ms = t0.elapsed().as_millis() as u64;
        return Ok(SttOut {
            text,
            engine: format!("provider:{}", target.id),
            provider_id: target.id.clone(),
            adapter: adapter_id,
            model: eff_model,
            language: if language.is_empty() { "auto".to_string() } else { language.to_string() },
            stt_ms: ms,
            total_ms: ms,
        });
    }
    let (url, fields, auth_header, auth_value) = if adapter_id == "elevenlabs" {
        let mut fields: Vec<(&str, String)> = vec![("model_id", eff_model.clone())];
        if !language.is_empty() && language != "auto" {
            fields.push(("language_code", language.to_string()));
        }
        let headers = (
            format!("{}/v1/speech-to-text", base),
            fields,
            "xi-api-key",
            secret.map(str::to_string),
        );
        headers
    } else {
        let mut fields: Vec<(&str, String)> = vec![("model", eff_model.clone())];
        if !language.is_empty() && language != "auto" {
            fields.push(("language", language.to_string()));
        }
        (
            format!("{}/audio/transcriptions", base),
            fields,
            "authorization",
            secret.map(|k| format!("Bearer {}", k)),
        )
    };
    let (boundary, body) = build_multipart_wav(wav, &fields);
    let content_type = format!("multipart/form-data; boundary={boundary}");
    let mut headers: Vec<(&str, &str)> = vec![
        ("Content-Type", &content_type),
        ("Accept", "application/json"),
    ];
    if let Some(v) = auth_value.as_deref() {
        headers.push((auth_header, v));
    }
    let (_, bytes) = post_bytes(&url, &headers, &body, timeout)
        .map_err(|e| http_voice_error("VOICE_PROVIDER_STT", e, secret))?;
    let data: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let raw_text = data
        .get("text")
        .and_then(|v| v.as_str())
        .or_else(|| data.get("transcript").and_then(|v| v.as_str()))
        .unwrap_or("");
    let text = raw_text.trim().to_string();
    let ms = t0.elapsed().as_millis() as u64;
    Ok(SttOut {
        text,
        engine: format!("provider:{}", target.id),
        provider_id: target.id.clone(),
        adapter: adapter_id,
        model: eff_model,
        language: if language.is_empty() {
            "auto".to_string()
        } else {
            language.to_string()
        },
        stt_ms: ms,
        total_ms: ms,
    })
}

// ---------- Router operations ----------
fn local_synth(payload: &Value, mode: &str, fallback_reason: Option<&str>) -> Result<Value, VoiceError> {
    let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
    if text.is_empty() || text.chars().count() > 2000 {
        return Err(VoiceError::new("VOICE_TEXT_INVALID", 400, None));
    }
    // Empty/missing voice = the owner's saved preset (synthesize_voice_ex
    // resolves it from settings); never force a hardcoded preset here.
    let voice = payload.get("voice").and_then(|v| v.as_str()).unwrap_or("");
    let steps = payload.get("steps").and_then(|v| v.as_i64());
    match synthesize_voice_ex(text, voice, steps) {
        Ok(out) => {
            let wav = b64_encode(&out.audio);
            let mut value = json!({
                "wavBase64": wav, "audioBase64": wav, "bytes": out.audio.len(),
                "voice": format!("supertonic-{}", out.preset),
                "synthesisSource": format!("Supertonic {}", out.preset),
                "engine": "supertonic-3", "steps": out.steps,
                "synthMs": out.synth_ms, "durationMs": out.duration_ms,
                "fxMs": out.fx_ms, "pitchSemitones": out.pitch_semitones,
                "style": out.style, "fxApplied": out.fx_applied,
                "turnId": payload.get("turnId").and_then(|v| v.as_str()),
                "chunkIndex": payload.get("chunkIndex").and_then(|v| v.as_i64()),
                "surface": payload.get("surface").and_then(|v| v.as_str()),
                "mode": mode, "source": "local"
            });
            if let Some(reason) = fallback_reason {
                value["fallbackFrom"] = json!("provider");
                value["fallbackReason"] = json!(reason);
            }
            Ok(value)
        }
        Err(e) => {
            let status = if e == "SUPERTONIC_UNREACHABLE" { 503 } else { 400 };
            Err(VoiceError::new(&e, status, None))
        }
    }
}

fn provider_synth_value(payload: &Value, out: &SynthOut, mode: &str, effective_language: &str) -> Value {
    let wav = b64_encode(&out.audio);
    let language = out
        .language
        .clone()
        .filter(|s| !s.is_empty())
        .or_else(|| (!effective_language.is_empty()).then(|| effective_language.to_string()));
    json!({
        "wavBase64": wav, "audioBase64": wav, "bytes": out.audio.len(),
        "voice": out.voice, "model": out.model, "engine": out.engine,
        "adapter": out.adapter, "providerId": out.provider_id,
        "language": language, "mode": mode, "source": "provider",
        "synthMs": out.ms, "fxMs": out.fx_ms,
        "durationMs": null, "envelope": null,
        "turnId": payload.get("turnId").and_then(|v| v.as_str()),
        "chunkIndex": payload.get("chunkIndex").and_then(|v| v.as_i64()),
        "surface": payload.get("surface").and_then(|v| v.as_str())
    })
}

pub(super) fn synthesize_voice_router(payload: &Value) -> Result<Value, VoiceError> {
    let cfg = voice_settings_value_internal();
    let overrides = canonical_overrides("tts", payload);
    let eff = effective_service_config(&cfg, "tts", &overrides);
    if eff.mode == "local" {
        return local_synth(payload, "local", None);
    }
    // Auto with no explicitly chosen voice provider means the owner's
    // saved local preset speaks from the first chunk. Never borrow the
    // active chat provider (alloy-style voice) and fall back mid-answer.
    if eff.mode == "auto" && eff.provider_id.is_empty() && eff.adapter.is_empty() {
        return local_synth(payload, "auto", None);
    }
    let target = resolve_target(&cfg, "tts", &eff);
    if let Some(reason) = target_reason(&target) {
        if eff.fallback {
            return local_synth(payload, &eff.mode, Some(&reason));
        }
        return Err(VoiceError::new(&reason, 503, None));
    }
    let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
    match synthesize_via_provider_with(
        target.as_ref(),
        text,
        &eff.model,
        &eff.voice,
        &eff.language,
        Duration::from_millis(20000),
    ) {
        Ok(out) => Ok(provider_synth_value(payload, &out, &eff.mode, &eff.language)),
        Err(e) => {
            if eff.fallback {
                local_synth(payload, &eff.mode, Some(&e.code))
            } else {
                Err(e)
            }
        }
    }
}

fn local_transcribe(payload: &Value) -> Result<Value, VoiceError> {
    let raw = payload
        .get("audioBase64")
        .or_else(|| payload.get("wavBase64"))
        .or_else(|| payload.get("audio_base64"))
        .or_else(|| payload.get("wav_base64"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let raw = if raw.starts_with("data:") {
        raw.rsplit(',').next().unwrap_or(raw)
    } else {
        raw
    };
    let Some(wav) = b64_decode(raw) else {
        return Err(VoiceError::new("VOICE_AUDIO_INVALID", 400, None));
    };
    if wav.is_empty() {
        return Err(VoiceError::new("VOICE_AUDIO_INVALID", 400, None));
    }
    let language = payload.get("language").and_then(|v| v.as_str()).unwrap_or("id");
    let prompt = payload.get("prompt").and_then(|v| v.as_str()).unwrap_or("");
    match wake_stt::transcribe(&wav, language, prompt) {
        Ok(data) => Ok(data),
        Err(e) => {
            let status = if e.contains("NOT_INSTALLED") || e.contains("MISSING") {
                503
            } else {
                400
            };
            Err(VoiceError::new(&e, status, None))
        }
    }
}

pub(super) fn transcribe_voice_router(payload: &Value) -> Result<Value, VoiceError> {
    let cfg = voice_settings_value_internal();
    let overrides = canonical_overrides("stt", payload);
    let eff = effective_service_config(&cfg, "stt", &overrides);
    if eff.mode == "auto" && eff.provider_id.is_empty() && eff.adapter.is_empty() {
        let mut out = local_transcribe(payload)?;
        out["mode"] = json!("auto");
        out["source"] = json!("local");
        return Ok(out);
    }
    if eff.mode == "local" {
        let mut out = local_transcribe(payload)?;
        out["mode"] = json!("local");
        out["source"] = json!("local");
        return Ok(out);
    }
    let target = resolve_target(&cfg, "stt", &eff);
    if let Some(reason) = target_reason(&target) {
        if eff.fallback {
            let mut out = local_transcribe(payload)?;
            out["mode"] = json!(eff.mode);
            out["source"] = json!("local");
            out["fallbackFrom"] = json!("provider");
            out["fallbackReason"] = json!(reason);
            return Ok(out);
        }
        return Err(VoiceError::new(&reason, 503, None));
    }
    let raw = payload
        .get("audioBase64")
        .or_else(|| payload.get("wavBase64"))
        .or_else(|| payload.get("audio_base64"))
        .or_else(|| payload.get("wav_base64"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let raw = if raw.starts_with("data:") {
        raw.rsplit(',').next().unwrap_or(raw)
    } else {
        raw
    };
    let Some(wav) = b64_decode(raw) else {
        return Err(VoiceError::new("VOICE_AUDIO_INVALID", 400, None));
    };
    if wav.is_empty() {
        return Err(VoiceError::new("VOICE_AUDIO_INVALID", 400, None));
    }
    let language = if eff.language.is_empty() {
        "id".to_string()
    } else {
        eff.language.clone()
    };
    match transcribe_via_provider_with(
        target.as_ref(),
        &wav,
        &eff.model,
        &language,
        Duration::from_millis(30000),
    ) {
        Ok(out) => {
            let mut value = json!({
                "text": out.text, "engine": out.engine,
                "providerId": out.provider_id, "adapter": out.adapter,
                "model": out.model, "language": out.language,
                "sttMs": out.stt_ms, "totalMs": out.total_ms,
                "mode": eff.mode, "source": "provider"
            });
            value["service"] = json!("stt");
            Ok(value)
        }
        Err(e) => {
            if eff.fallback {
                let mut out = local_transcribe(payload)?;
                out["mode"] = json!(eff.mode);
                out["source"] = json!("local");
                out["fallbackFrom"] = json!("provider");
                out["fallbackReason"] = json!(e.code);
                Ok(out)
            } else {
                Err(e)
            }
        }
    }
}

pub(super) fn test_connection(service: &str, overrides: &Value) -> Result<Value, VoiceError> {
    if service != "tts" && service != "stt" {
        return Err(VoiceError::new("VOICE_SERVICE_INVALID", 400, None));
    }
    let cfg = voice_settings_value_internal();
    let ov = canonical_overrides(service, overrides);
    let eff = effective_service_config(&cfg, service, &ov);
    let target = resolve_target(&cfg, service, &eff);
    let adapter_id = target
        .as_ref()
        .map(|t| t.adapter.clone())
        .unwrap_or_else(|| {
            if eff.adapter.is_empty() {
                "openai-compatible".to_string()
            } else {
                eff.adapter.clone()
            }
        });
    let model = provider_model_for(&adapter_id, service, &eff.model);
    let voice = if service == "tts" {
        Some(provider_voice_for(&adapter_id, &eff.voice))
    } else {
        None
    };
    let language: Option<String> = if service == "stt" {
        Some(if eff.language.is_empty() {
            "id".to_string()
        } else {
            eff.language.clone()
        })
    } else if eff.language.is_empty() {
        None
    } else {
        Some(eff.language.clone())
    };
    let mut base = json!({
        "service": service,
        "providerId": target.as_ref().map(|t| t.id.clone())
            .or_else(|| (!eff.provider_id.is_empty()).then(|| eff.provider_id.clone())),
        "adapter": adapter_id,
        "model": model,
        "voice": voice,
        "language": language,
        "mode": eff.mode
    });
    if let Some(reason) = target_reason(&target) {
        base["ok"] = json!(false);
        base["status"] = json!("not_configured");
        base["error"] = json!(reason);
        base["detail"] = Value::Null;
        base["latencyMs"] = Value::Null;
        base["networkCalled"] = json!(false);
        base["cost"] = default_pricing();
        base["at"] = json!(iso_now());
        return Ok(base);
    }
    if super::voice_stream::is_stream_adapter(&adapter_id) {
        let key = target.as_ref().and_then(|t| t.api_key.clone()).unwrap_or_default();
        let v = voice.clone().unwrap_or_default();
        let lang = language.clone().unwrap_or_default();
        let mut out = super::voice_stream::test_adapter(&adapter_id, &key, &model, &v, &lang);
        if let Some(obj) = out.as_object_mut() {
            for (k, val) in base.as_object().unwrap() {
                obj.entry(k.clone()).or_insert_with(|| val.clone());
            }
            obj.insert("networkCalled".into(), json!(true));
            obj.insert("cost".into(), default_pricing());
            obj.insert("at".into(), json!(iso_now()));
        }
        return Ok(out);
    }
    let pricing = load_voice_pricing();
    let t0 = Instant::now();
    if service == "tts" {
        let lang = language.clone().unwrap_or_default();
        let v = voice.clone().unwrap_or_default();
        match synthesize_via_provider_with(
            target.as_ref(),
            TEST_TTS_TEXT,
            &model,
            &v,
            &lang,
            Duration::from_millis(20000),
        ) {
            Ok(out) => {
                let latency = t0.elapsed().as_millis() as u64;
                base["model"] = json!(out.model);
                base["voice"] = json!(out.voice);
                base["language"] = out
                    .language
                    .clone()
                    .or(language.clone())
                    .map(Value::String)
                    .unwrap_or(Value::Null);
                base["ok"] = json!(true);
                base["status"] = json!("ok");
                base["error"] = Value::Null;
                base["detail"] = Value::Null;
                base["latencyMs"] = json!(latency);
                base["networkCalled"] = json!(true);
                base["audioBytes"] = json!(out.audio.len());
                base["cost"] = estimate_voice_cost(
                    pricing.as_ref(),
                    &out.provider_id,
                    &out.adapter,
                    "tts",
                    TEST_TTS_TEXT.chars().count() as f64,
                    0.0,
                    1.0,
                );
                base["at"] = json!(iso_now());
                Ok(base)
            }
            Err(e) => {
                let latency = t0.elapsed().as_millis() as u64;
                base["ok"] = json!(false);
                base["status"] = json!("error");
                base["error"] = json!(e.code);
                base["detail"] = json!(redact_secret(
                    e.detail.as_deref().unwrap_or(""),
                    target.as_ref().and_then(|t| t.api_key.as_deref())
                ));
                base["latencyMs"] = json!(latency);
                base["networkCalled"] = json!(true);
                base["cost"] = default_pricing();
                base["at"] = json!(iso_now());
                Ok(base)
            }
        }
    } else {
        let wav = tiny_test_wav();
        let lang = language.clone().unwrap_or_else(|| "id".to_string());
        match transcribe_via_provider_with(
            target.as_ref(),
            &wav,
            &model,
            &lang,
            Duration::from_millis(30000),
        ) {
            Ok(out) => {
                let latency = t0.elapsed().as_millis() as u64;
                base["model"] = json!(out.model);
                let reported_language = if out.language.is_empty() {
                    language.clone()
                } else {
                    Some(out.language.clone())
                };
                base["language"] = reported_language.map(Value::String).unwrap_or(Value::Null);
                base["ok"] = json!(true);
                base["status"] = json!("ok");
                base["error"] = Value::Null;
                base["detail"] = Value::Null;
                base["latencyMs"] = json!(latency);
                base["networkCalled"] = json!(true);
                base["audioMs"] = json!(TEST_STT_AUDIO_MS);
                base["cost"] = estimate_voice_cost(
                    pricing.as_ref(),
                    &out.provider_id,
                    &out.adapter,
                    "stt",
                    0.0,
                    TEST_STT_AUDIO_MS as f64,
                    1.0,
                );
                base["at"] = json!(iso_now());
                Ok(base)
            }
            Err(e) => {
                let latency = t0.elapsed().as_millis() as u64;
                base["ok"] = json!(false);
                base["status"] = json!("error");
                base["error"] = json!(e.code);
                base["detail"] = json!(redact_secret(
                    e.detail.as_deref().unwrap_or(""),
                    target.as_ref().and_then(|t| t.api_key.as_deref())
                ));
                base["latencyMs"] = json!(latency);
                base["networkCalled"] = json!(true);
                base["cost"] = default_pricing();
                base["at"] = json!(iso_now());
                Ok(base)
            }
        }
    }
}

fn tiny_test_wav() -> Vec<u8> {
    let samples = 16000usize * (TEST_STT_AUDIO_MS as usize) / 1000;
    wav_from_pcm16(&vec![0u8; samples * 2], 16000, 1, 16)
}

// ---------- ISO time ----------
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    (y + if m <= 2 { 1 } else { 0 }, m, d)
}
fn iso_now() -> String {
    let ms = now_ms();
    let secs = (ms / 1000) as i64;
    let millis = ms % 1000;
    let days = secs / 86400;
    let rem = secs % 86400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        y,
        m,
        d,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60,
        millis
    )
}

// ---------- Key status / save / delete ----------
fn provider_key_stored(id: &str) -> bool {
    if let Ok(keys) = provider_keys_memory().lock() {
        if keys.contains_key(id) {
            return true;
        }
    }
    provider_key_vault_exists(id)
}

fn clear_provider_cache() {
    if let Ok(mut cache) = provider_candidates_cache().lock() {
        *cache = None;
    }
}

fn voice_key_status(provider_id: &str) -> Result<Value, VoiceError> {
    if !valid_voice_provider_id(provider_id) {
        return Err(VoiceError::new("VOICE_PROVIDER_ID_INVALID", 400, None));
    }
    if provider_key_stored(provider_id) {
        return Ok(json!({"providerId": provider_id, "configured": true, "source": "key-store"}));
    }
    if env_key_for(provider_id).is_some() {
        return Ok(json!({"providerId": provider_id, "configured": true, "source": "env"}));
    }
    Ok(json!({"providerId": provider_id, "configured": false, "source": null}))
}

fn save_voice_key(provider_id: &str, api_key: Option<&str>) -> Result<Value, VoiceError> {
    if !valid_voice_provider_id(provider_id) {
        return Err(VoiceError::new("VOICE_PROVIDER_ID_INVALID", 400, None));
    }
    let key = api_key.unwrap_or("").trim();
    if key.is_empty()
        || key.chars().count() > 512
        || key
            .chars()
            .any(|c| c.is_whitespace() || (c as u32) <= 0x1f || c == '\u{7f}')
    {
        return Err(VoiceError::new("INVALID_API_KEY_FORMAT", 400, None));
    }
    provider_key_store(provider_id, key)
        .map_err(|e| VoiceError::new(&e, 503, None))?;
    if let Ok(mut keys) = provider_keys_memory().lock() {
        keys.insert(provider_id.to_string(), key.to_string());
    }
    clear_provider_cache();
    Ok(json!({"providerId": provider_id, "configured": true, "source": "key-store"}))
}

fn delete_voice_key(provider_id: &str) -> Result<Value, VoiceError> {
    if !valid_voice_provider_id(provider_id) {
        return Err(VoiceError::new("VOICE_PROVIDER_ID_INVALID", 400, None));
    }
    for path in [
        data_dir().join("provider-keys").join(format!("{provider_id}.dpapi")),
        data_dir().join(format!("{provider_id}.dpapi")),
    ] {
        let _ = fs::remove_file(path);
    }
    if let Ok(mut keys) = provider_keys_memory().lock() {
        keys.remove(provider_id);
    }
    clear_provider_cache();
    Ok(json!({"providerId": provider_id, "configured": false, "source": null}))
}

// ---------- Providers catalog ----------
fn service_capabilities() -> Value {
    json!({"tts": true, "stt": true})
}

pub(super) fn list_voice_providers() -> Value {
    let adapters: Vec<Value> = ADAPTERS
        .iter()
        .map(|a| {
            let base = adapter_default_base(a.id);
            json!({
                "id": a.id, "label": a.label,
                "defaultBaseUrl": if base.is_empty() { Value::Null } else { json!(base) },
                "defaultTtsModel": a.default_tts_model,
                "defaultSttModel": a.default_stt_model,
                "defaultVoice": a.default_voice,
                "endpoints": {"tts": a.tts_path, "stt": a.stt_path},
                "auth": {"header": a.auth_header, "scheme": a.auth_scheme},
                "capabilities": service_capabilities(),
                "supportsStt": true, "supportsTts": true
            })
        })
        .collect();
    let mut providers: Vec<Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for row in registry_rows() {
        let id = item_text(&row, &["id", "provider", "name"]).to_ascii_lowercase();
        if id.is_empty() {
            continue;
        }
        seen.insert(id.clone());
        let base = raw_provider_base(&row);
        let adapter = infer_adapter(
            row.get("adapter").and_then(|v| v.as_str()),
            &id,
            &base,
        );
        let key_stored = provider_key_stored(&id);
        let has_key = key_stored || env_key_for(&id).is_some() || row_has_raw_key(&row);
        let configured = !base.is_empty() && (has_key || is_loopback_url(&base));
        let reason = if configured {
            Value::Null
        } else if base.is_empty() {
            json!("VOICE_PROVIDER_UNAVAILABLE")
        } else {
            json!("VOICE_PROVIDER_NOT_CONFIGURED")
        };
        let label = {
            let l = item_text(&row, &["label", "name"]);
            if l.is_empty() { id.clone() } else { l }
        };
        providers.push(json!({
            "id": id,
            "label": label,
            "source": "registry",
            "kind": row.get("kind").and_then(|v| v.as_str()).unwrap_or("live"),
            "adapter": adapter,
            "baseUrl": if base.is_empty() { Value::Null } else { json!(base) },
            "hasKey": has_key,
            "keyStored": key_stored,
            "configured": configured,
            "reason": reason,
            "capabilities": service_capabilities(),
            "supportsStt": true, "supportsTts": true
        }));
    }
    for a in ADAPTERS {
        let Some(default_base) = a.default_base_url else { continue };
        if seen.contains(a.id) {
            continue;
        }
        let _ = default_base;
        let base = adapter_default_base(a.id);
        let key_stored = provider_key_stored(a.id);
        let has_key = key_stored || env_key_for(a.id).is_some();
        let configured = !base.is_empty() && (has_key || is_loopback_url(&base));
        seen.insert(a.id.to_string());
        providers.push(json!({
            "id": a.id, "label": a.label, "source": "adapter", "kind": "adapter",
            "adapter": a.id,
            "baseUrl": if base.is_empty() { Value::Null } else { json!(base) },
            "hasKey": has_key, "keyStored": key_stored, "configured": configured,
            "reason": if configured { Value::Null } else { json!("VOICE_PROVIDER_NOT_CONFIGURED") },
            "capabilities": service_capabilities(),
            "supportsStt": true, "supportsTts": true
        }));
    }
    let cfg = voice_settings_value_internal();
    json!({
        "adapters": adapters,
        "providers": providers,
        "defaults": {
            "mode": "local",
            "tts": voice_service_defaults("tts"),
            "stt": voice_service_defaults("stt")
        },
        "current": {
            "mode": cfg.get("mode").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("local"),
            "tts": cfg.get("tts").cloned().unwrap_or_else(|| voice_service_defaults("tts")),
            "stt": cfg.get("stt").cloned().unwrap_or_else(|| voice_service_defaults("stt"))
        },
        "pricing": {"configured": load_voice_pricing().is_some(), "units": PRICING_UNITS,
                    "costCap": null, "usageReportedOnly": true},
        "streaming": super::voice_stream::catalog_json()
    })
}

// ---------- Provider-aware status views ----------
fn service_status(service: &str) -> Value {
    let cfg = voice_settings_value_internal();
    let ov = Map::new();
    let eff = effective_service_config(&cfg, service, &ov);
    let target = resolve_target(&cfg, service, &eff);
    let provider_ready = target.as_ref().map(|t| t.configured).unwrap_or(false);
    let adapter_present = target
        .as_ref()
        .map(|t| t.adapter.clone())
        .filter(|s| !s.is_empty());
    let adapter_id = adapter_present
        .clone()
        .or_else(|| (!eff.adapter.is_empty()).then(|| eff.adapter.clone()))
        .unwrap_or_else(|| "openai-compatible".to_string());
    let local_ready = if service == "stt" {
        whisper_bin().is_some() && whisper_model().is_some()
    } else {
        tts_health()
    };
    let ready = match eff.mode.as_str() {
        "provider" => provider_ready,
        "auto" => provider_ready || local_ready,
        _ => local_ready,
    };
    let model = provider_model_for(&adapter_id, service, &eff.model);
    let voice = if service == "tts" {
        provider_voice_for(&adapter_id, &eff.voice)
    } else {
        eff.voice.clone()
    };
    let language = if eff.language.is_empty() {
        Value::Null
    } else {
        json!(eff.language)
    };
    json!({
        "mode": eff.mode,
        "adapter": adapter_present.or_else(|| (!eff.adapter.is_empty()).then(|| eff.adapter.clone())),
        "providerId": target.as_ref().map(|t| t.id.clone()),
        "providerReady": provider_ready,
        "model": model,
        "voice": voice,
        "language": language,
        "fallback": eff.fallback,
        "ready": ready
    })
}

pub(super) fn tts_provider_status() -> Value {
    service_status("tts")
}
pub(super) fn stt_provider_status() -> Value {
    service_status("stt")
}

pub(super) fn status_fields() -> Value {
    let tts = tts_provider_status();
    let stt = stt_provider_status();
    json!({
        "ttsMode": tts["mode"], "sttMode": stt["mode"],
        "ttsProviderId": tts["providerId"], "sttProviderId": stt["providerId"],
        "ttsAdapter": tts["adapter"], "sttAdapter": stt["adapter"],
        "ttsFallback": tts["fallback"], "sttFallback": stt["fallback"],
        "ttsProvider": tts, "sttProvider": stt
    })
}

// ---------- Route handlers ----------
fn ok_body(data: Value) -> Value {
    json!({"success": true, "data": data})
}
fn err_body(error: &str) -> Value {
    json!({"success": false, "error": error})
}
fn has_query(raw_path: &str) -> bool {
    raw_path.contains('?')
}

pub(super) fn route_providers(raw_path: &str) -> (u16, Value) {
    if has_query(raw_path) {
        return (405, err_body("METHOD_NOT_ALLOWED"));
    }
    (200, ok_body(list_voice_providers()))
}

pub(super) fn route_test(role: Role, raw_path: &str, payload: &Value) -> (u16, Value) {
    if has_query(raw_path) {
        return (405, err_body("METHOD_NOT_ALLOWED"));
    }
    if role != Role::Owner {
        return (403, err_body("OWNER_REQUIRED"));
    }
    let allowed = [
        "service", "mode", "providerId", "adapter", "model", "voice", "language", "fallback",
        "tts", "stt",
    ];
    let Some(obj) = payload.as_object() else {
        return (400, err_body("VOICE_TEST_REQUEST_INVALID"));
    };
    if obj.keys().any(|k| !allowed.contains(&k.as_str())) {
        return (400, err_body("VOICE_TEST_REQUEST_INVALID"));
    }
    let service = obj.get("service").and_then(|v| v.as_str()).unwrap_or("");
    if service != "tts" && service != "stt" {
        return (400, err_body("VOICE_SERVICE_INVALID"));
    }
    match test_connection(service, payload) {
        Ok(data) => (200, ok_body(data)),
        Err(e) => (e.status, err_body(&e.code)),
    }
}

pub(super) fn route_key_status(role: Role, raw_path: &str) -> (u16, Value) {
    if role != Role::Owner {
        return (403, err_body("OWNER_REQUIRED"));
    }
    let q = parse_query(raw_path);
    if q.keys().any(|k| k != "providerId") {
        return (400, err_body("VOICE_KEY_REQUEST_INVALID"));
    }
    if let Some(only) = q.get("providerId").filter(|v| !v.is_empty()) {
        return match voice_key_status(only) {
            Ok(data) => (200, ok_body(data)),
            Err(e) => (e.status, err_body(&e.code)),
        };
    }
    let mut ids: Vec<String> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Some(list) = list_voice_providers().get("providers").and_then(|v| v.as_array()) {
        for p in list {
            if let Some(id) = p.get("id").and_then(|v| v.as_str()) {
                if seen.insert(id.to_string()) {
                    ids.push(id.to_string());
                }
            }
        }
    }
    for id in ["openai-compatible", "elevenlabs"] {
        if seen.insert(id.to_string()) {
            ids.push(id.to_string());
        }
    }
    let mut statuses = Vec::new();
    for id in ids.into_iter().filter(|id| valid_voice_provider_id(id)) {
        let status = voice_key_status(&id).unwrap_or_else(|_| json!({}));
        statuses.push(json!({
            "providerId": id,
            "configured": status["configured"],
            "source": status["source"],
            "keyStored": provider_key_stored(&id)
        }));
    }
    (
        200,
        ok_body(json!({"keyStoreAvailable": true, "providers": statuses})),
    )
}

pub(super) fn route_key_save(role: Role, raw_path: &str, payload: &Value) -> (u16, Value) {
    if role != Role::Owner {
        return (403, err_body("OWNER_REQUIRED"));
    }
    if has_query(raw_path) {
        return (405, err_body("METHOD_NOT_ALLOWED"));
    }
    let Some(obj) = payload.as_object() else {
        return (400, err_body("VOICE_KEY_REQUEST_INVALID"));
    };
    if obj
        .keys()
        .any(|k| !matches!(k.as_str(), "providerId" | "apiKey" | "key"))
    {
        return (400, err_body("VOICE_KEY_REQUEST_INVALID"));
    }
    let provider_id = obj.get("providerId").and_then(|v| v.as_str()).unwrap_or("");
    let api_key = if obj.get("apiKey").is_some_and(|v| v.is_string()) {
        obj.get("apiKey").and_then(|v| v.as_str())
    } else {
        obj.get("key").and_then(|v| v.as_str())
    };
    match save_voice_key(provider_id, api_key) {
        Ok(data) => (200, ok_body(data)),
        Err(e) => (e.status, err_body(&e.code)),
    }
}

pub(super) fn route_key_delete(role: Role, raw_path: &str, payload: &Value) -> (u16, Value) {
    if role != Role::Owner {
        return (403, err_body("OWNER_REQUIRED"));
    }
    let q = parse_query(raw_path);
    let query_provider = q.get("providerId").cloned();
    if has_query(raw_path) && query_provider.as_deref().map(|s| s.is_empty()).unwrap_or(true) {
        return (400, err_body("VOICE_PROVIDER_ID_INVALID"));
    }
    let provider_id = if let Some(id) = query_provider {
        id
    } else {
        let Some(obj) = payload.as_object() else {
            return (400, err_body("VOICE_KEY_REQUEST_INVALID"));
        };
        if obj.keys().any(|k| k != "providerId") {
            return (400, err_body("VOICE_KEY_REQUEST_INVALID"));
        }
        obj.get("providerId").and_then(|v| v.as_str()).unwrap_or("").to_string()
    };
    match delete_voice_key(&provider_id) {
        Ok(data) => (200, ok_body(data)),
        Err(e) => (e.status, err_body(&e.code)),
    }
}

pub(super) fn route_synthesize(role: Role, raw_path: &str, payload: &Value) -> (u16, Value) {
    if has_query(raw_path) {
        return (405, err_body("METHOD_NOT_ALLOWED"));
    }
    if role != Role::Owner {
        return (403, err_body("OWNER_REQUIRED"));
    }
    let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
    if text.is_empty() || text.chars().count() > 2000 {
        return (400, err_body("VOICE_TEXT_INVALID"));
    }
    match synthesize_voice_router(payload) {
        Ok(data) => (200, ok_body(data)),
        Err(e) => (
            e.status,
            json!({"success": false, "error": e.code, "code": e.code, "speechHeld": true}),
        ),
    }
}

pub(super) fn route_transcribe(role: Role, raw_path: &str, payload: &Value) -> (u16, Value) {
    if has_query(raw_path) {
        return (405, err_body("METHOD_NOT_ALLOWED"));
    }
    if role != Role::Owner {
        return (403, err_body("OWNER_REQUIRED"));
    }
    if payload.get("probe").and_then(|v| v.as_bool()) == Some(true) {
        let st = stt_provider_status();
        let ready = st.get("ready").and_then(|v| v.as_bool()).unwrap_or(false);
        let local_ready = whisper_bin().is_some() && whisper_model().is_some();
        let engine = if st.get("mode").and_then(|v| v.as_str()) != Some("local")
            && st.get("providerReady").and_then(|v| v.as_bool()) == Some(true)
        {
            format!("provider:{}", st.get("providerId").and_then(|v| v.as_str()).unwrap_or(""))
        } else if local_ready {
            "whisper.cpp".to_string()
        } else {
            "whisper-not-installed".to_string()
        };
        return (
            200,
            ok_body(json!({"stt": {
                "ready": ready, "engine": engine,
                "mode": st["mode"], "providerId": st["providerId"],
                "adapter": st["adapter"], "fallback": st["fallback"]
            }})),
        );
    }
    let raw = payload
        .get("audioBase64")
        .or_else(|| payload.get("wavBase64"))
        .or_else(|| payload.get("audio_base64"))
        .or_else(|| payload.get("wav_base64"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let raw = if raw.starts_with("data:") {
        raw.rsplit(',').next().unwrap_or(raw)
    } else {
        raw
    };
    if b64_decode(raw).map(|w| w.is_empty()).unwrap_or(true) {
        return (400, err_body("VOICE_AUDIO_INVALID"));
    }
    match transcribe_voice_router(payload) {
        Ok(data) => (200, ok_body(data)),
        Err(e) => (e.status, err_body(&e.code)),
    }
}

#[cfg(test)]
mod voice_preset_tests {
    use super::*;

    #[test]
    fn bare_preset_normalizes_instead_of_resetting_to_default() {
        assert_eq!(normalize_voice_preset("M5").as_deref(), Some("supertonic-M5"));
        assert_eq!(normalize_voice_preset("supertonic-m3").as_deref(), Some("supertonic-M3"));
        assert_eq!(normalize_voice_preset("supertonic-M5").as_deref(), Some("supertonic-M5"));
        // Male-locked synth path: F presets are invalid at validation time,
        // not stored and then failed on every synthesis.
        assert_eq!(normalize_voice_preset("supertonic-F1"), None);
        assert_eq!(normalize_voice_preset("M6"), None);
        assert_eq!(normalize_voice_preset(""), None);
        let cfg = sanitize_voice(Some(&json!({"preset": "M5"})));
        assert_eq!(cfg["preset"], "supertonic-M5");
    }
}

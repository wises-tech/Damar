// Native streaming adapters for paid voice providers (owner 2026-12-28).
// Free local engines stay the default. A paid adapter only runs after the
// user picks it and stores their own key in the DPAPI vault. There is no
// cost cap: usage is reported, never used to stop a chosen provider.
//
// Transport is a small RFC 6455 client over native-tls so Damar needs no
// extra crate. Each provider keeps its native wire format:
//   STT  soniox-stt, elevenlabs-scribe, deepgram-stt, cartesia-ink
//   TTS  elevenlabs-flash, cartesia-sonic, fish-tts
// Google Chirp (gRPC) and Azure Neural (REST/SDK) have no documented raw
// WebSocket framing for a pure Rust client; they are listed honestly in
// the catalog as non-streaming instead of being faked as streaming.

use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::{Duration, Instant};

pub struct StreamDef {
    pub id: &'static str,
    pub label: &'static str,
    pub service: &'static str, // "stt" | "tts"
    pub transport: &'static str, // "websocket" | "grpc" | "rest"
    pub host: &'static str,
    pub default_model: &'static str,
    pub default_voice: &'static str,
    pub price: &'static str,
    pub indonesian: &'static str,
    pub notes: &'static str,
}

pub const STREAM_DEFS: &[StreamDef] = &[
    StreamDef { id: "soniox-stt", label: "Soniox STT realtime", service: "stt", transport: "websocket",
        host: "stt-rt.soniox.com", default_model: "stt-rt-v4", default_voice: "",
        price: "USD 0.12/jam audio", indonesian: "resmi, campur Inggris, kosakata khusus, diarization",
        notes: "Token final/non-final, endpoint token, keepalive. Tanpa free tier sejak 2025-10-27." },
    StreamDef { id: "elevenlabs-scribe", label: "ElevenLabs Scribe v2 Realtime", service: "stt", transport: "websocket",
        host: "api.elevenlabs.io", default_model: "scribe_v2_realtime", default_voice: "",
        price: "USD 0.22/jam audio", indonesian: "resmi, keyterms",
        notes: "Audio base64 JSON, partial dan committed transcript. Tanpa confidence/diarization terdokumentasi." },
    StreamDef { id: "deepgram-stt", label: "Deepgram Nova-3", service: "stt", transport: "websocket",
        host: "api.deepgram.com", default_model: "nova-3", default_voice: "",
        price: "USD 0.0048-0.0077/menit", indonesian: "resmi (id), keyterms, diarization",
        notes: "Frame audio biner, interim results, endpointing, KeepAlive/Finalize/CloseStream." },
    StreamDef { id: "cartesia-ink", label: "Cartesia Ink", service: "stt", transport: "websocket",
        host: "api.cartesia.ai", default_model: "ink-preview", default_voice: "",
        price: "3 kredit/detik", indonesian: "hanya ink-preview; ink-2 tidak mendukung Indonesia",
        notes: "Turn endpoint otomatis atau manual, keyterms, language hints." },
    StreamDef { id: "elevenlabs-flash", label: "ElevenLabs Flash v2.5", service: "tts", transport: "websocket",
        host: "api.elevenlabs.io", default_model: "eleven_flash_v2_5", default_voice: "",
        price: "USD 0.04/1000 karakter", indonesian: "resmi, pilih voice laki-laki Indonesia di akun user",
        notes: "BOS, chunk teks per frasa, flush, EOS. Cancel per ucapan dengan menutup socket." },
    StreamDef { id: "cartesia-sonic", label: "Cartesia Sonic 3.6", service: "tts", transport: "websocket",
        host: "api.cartesia.ai", default_model: "sonic-3.6", default_voice: "",
        price: "1 kredit/karakter", indonesian: "locale id-ID",
        notes: "Context id per ucapan, cancel tanpa menutup socket, chunk PCM mentah." },
    StreamDef { id: "fish-tts", label: "Fish Audio S3 Pro", service: "tts", transport: "websocket",
        host: "api.fish.audio", default_model: "s3-pro", default_voice: "",
        price: "USD 15/1M byte UTF-8", indonesian: "resmi",
        notes: "Frame MessagePack start/text/flush/stop. Cancel dengan menutup socket." },
    StreamDef { id: "google-chirp", label: "Google Chirp 3 HD", service: "tts", transport: "grpc",
        host: "texttospeech.googleapis.com", default_model: "chirp-3-hd", default_voice: "",
        price: "USD 30/1M karakter, 1M pertama/bulan gratis", indonesian: "resmi",
        notes: "Streaming gRPC dua arah dengan OAuth/ADC, bukan WebSocket. Belum diimplementasikan sebagai streaming." },
    StreamDef { id: "azure-neural", label: "Azure Neural", service: "tts", transport: "rest",
        host: "tts.speech.microsoft.com", default_model: "neural-hd-flash", default_voice: "",
        price: "USD 15-22/1M karakter, F0 0.5M/bulan gratis", indonesian: "resmi",
        notes: "Tanpa framing WebSocket publik untuk klien Rust murni; jalur REST chunked atau Speech SDK." },
];

pub fn stream_def(id: &str) -> Option<&'static StreamDef> {
    STREAM_DEFS.iter().find(|d| d.id == id)
}
pub fn is_stream_adapter(id: &str) -> bool {
    stream_def(id).map(|d| d.transport == "websocket").unwrap_or(false)
}

/// Latency gates from Bogor (owner 2026-12-28). An adapter that has not
/// been measured, or misses a gate, is marked honestly and never called
/// maximal.
pub fn gate_catalog() -> Value {
    json!({
        "firstPartialMs": 300,
        "finalTranscriptMs": 700,
        "firstTtsAudioMs": 500,
        "bargeInStopMs": 200,
        "phraseQueueBuildup": false,
        "reconnectKeepsCall": true,
        "localFallbackKeepsCall": true,
        "costCap": null,
        "usageReportedOnly": true
    })
}

pub fn catalog_json() -> Value {
    let rows: Vec<Value> = STREAM_DEFS.iter().map(|d| json!({
        "id": d.id, "label": d.label, "service": d.service,
        "transport": d.transport, "host": d.host,
        "defaultModel": d.default_model, "defaultVoice": d.default_voice,
        "price": d.price, "indonesian": d.indonesian, "notes": d.notes,
        "paid": true, "activeOnlyAfterUserChoice": true,
        "gateStatus": "belum teruji dengan akun user",
        "contract": ["partial","final","confidence","diarization","endpointing",
                     "vocabulary","language","region","model","voice",
                     "audioFormat","latency","cost","health"]
    })).collect();
    json!({
        "localDefault": {
            "label": "Gratis lokal",
            "stt": "whisper.cpp maleo-ai whisper-small-id q8_0, fallback ggml-small",
            "tts": "Supertonic 3 M2, fallback ArboTTS Omar",
            "paid": false
        },
        "paidStreaming": rows,
        "gates": gate_catalog()
    })
}

// ---------- base64 (no extra crate) ----------
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
pub fn b64_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for c in data.chunks(3) {
        let n = c.len();
        let v = ((c[0] as u32) << 16)
            | if n > 1 { (c[1] as u32) << 8 } else { 0 }
            | if n > 2 { c[2] as u32 } else { 0 };
        out.push(B64[(v >> 18) as usize & 63] as char);
        out.push(B64[(v >> 12) as usize & 63] as char);
        out.push(if n > 1 { B64[(v >> 6) as usize & 63] as char } else { '=' });
        out.push(if n > 2 { B64[v as usize & 63] as char } else { '=' });
    }
    out
}
pub fn b64_decode(s: &str) -> Vec<u8> {
    let mut table = [255u8; 256];
    for (i, b) in B64.iter().enumerate() { table[*b as usize] = i as u8; }
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for b in s.bytes() {
        if b == b'=' { break; }
        let v = table[b as usize];
        if v == 255 { continue; }
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}

// ---------- minimal WebSocket client ----------
enum Stream {
    Tls(native_tls::TlsStream<TcpStream>),
    Plain(TcpStream),
}
impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self { Stream::Tls(s) => s.read(buf), Stream::Plain(s) => s.read(buf) }
    }
}
impl Write for Stream {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        match self { Stream::Tls(s) => s.write(buf), Stream::Plain(s) => s.write(buf) }
    }
    fn flush(&mut self) -> std::io::Result<()> {
        match self { Stream::Tls(s) => s.flush(), Stream::Plain(s) => s.flush() }
    }
}

pub struct Ws {
    stream: Stream,
    buf: Vec<u8>,
}

pub enum WsMsg {
    Text(String),
    Binary(Vec<u8>),
    Close,
}

impl Ws {
    /// Connect wss://host[:port]/path with extra headers. Returns the
    /// socket and handshake latency in ms.
    pub fn connect(host: &str, port: u16, path: &str, headers: &[(String, String)], timeout: Duration)
        -> Result<(Ws, u64), String>
    {
        let t0 = Instant::now();
        let addr = format!("{host}:{port}");
        let sock = TcpStream::connect(&addr).map_err(|e| format!("WS_CONNECT {e}"))?;
        sock.set_read_timeout(Some(timeout)).ok();
        sock.set_write_timeout(Some(timeout)).ok();
        sock.set_nodelay(true).ok();
        let mut stream = if port == 443 {
            let connector = native_tls::TlsConnector::new().map_err(|e| format!("WS_TLS {e}"))?;
            let tls = connector.connect(host, sock).map_err(|e| format!("WS_TLS {e}"))?;
            Stream::Tls(tls)
        } else {
            Stream::Plain(sock)
        };
        let key = b64_encode(&super::random_bytes(16));
        let mut req = format!(
            "GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
        );
        for (k, v) in headers { req.push_str(&format!("{k}: {v}\r\n")); }
        req.push_str("\r\n");
        stream.write_all(req.as_bytes()).map_err(|e| format!("WS_SEND {e}"))?;
        let mut resp = Vec::new();
        let mut byte = [0u8; 1];
        while !resp.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).map_err(|e| format!("WS_HANDSHAKE {e}"))?;
            if n == 0 { return Err("WS_HANDSHAKE_EOF".into()); }
            resp.push(byte[0]);
            if resp.len() > 16384 { return Err("WS_HANDSHAKE_TOO_BIG".into()); }
        }
        let head = String::from_utf8_lossy(&resp);
        if !head.starts_with("HTTP/1.1 101") {
            let status = head.lines().next().unwrap_or("").to_string();
            return Err(format!("WS_HANDSHAKE_STATUS {status}"));
        }
        Ok((Ws { stream, buf: Vec::new() }, t0.elapsed().as_millis() as u64))
    }

    pub fn set_timeout(&mut self, timeout: Duration) {
        match &self.stream {
            Stream::Tls(s) => { s.get_ref().set_read_timeout(Some(timeout)).ok(); }
            Stream::Plain(s) => { s.set_read_timeout(Some(timeout)).ok(); }
        }
    }

    fn send_frame(&mut self, opcode: u8, payload: &[u8]) -> Result<(), String> {
        let mask = super::random_bytes(4);
        let mut frame = Vec::with_capacity(payload.len() + 14);
        frame.push(0x80 | opcode);
        let len = payload.len();
        if len < 126 {
            frame.push(0x80 | len as u8);
        } else if len <= 65535 {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            frame.push(0x80 | 127);
            frame.extend_from_slice(&(len as u64).to_be_bytes());
        }
        frame.extend_from_slice(&mask);
        for (i, b) in payload.iter().enumerate() {
            frame.push(b ^ mask[i % 4]);
        }
        self.stream.write_all(&frame).map_err(|e| format!("WS_SEND {e}"))?;
        self.stream.flush().map_err(|e| format!("WS_SEND {e}"))
    }

    pub fn send_text(&mut self, text: &str) -> Result<(), String> { self.send_frame(1, text.as_bytes()) }
    pub fn send_binary(&mut self, data: &[u8]) -> Result<(), String> { self.send_frame(2, data) }
    pub fn close(&mut self) { let _ = self.send_frame(8, &[]); }

    fn fill(&mut self, need: usize) -> Result<(), String> {
        while self.buf.len() < need {
            let mut chunk = [0u8; 8192];
            let n = self.stream.read(&mut chunk).map_err(|e| format!("WS_READ {e}"))?;
            if n == 0 { return Err("WS_EOF".into()); }
            self.buf.extend_from_slice(&chunk[..n]);
        }
        Ok(())
    }

    pub fn recv(&mut self) -> Result<WsMsg, String> {
        let mut assembled: Vec<u8> = Vec::new();
        let mut assembled_op: u8 = 0;
        loop {
            self.fill(2)?;
            let b0 = self.buf[0];
            let b1 = self.buf[1];
            let fin = b0 & 0x80 != 0;
            let opcode = b0 & 0x0f;
            let masked = b1 & 0x80 != 0;
            let mut len = (b1 & 0x7f) as usize;
            let mut off = 2;
            if len == 126 {
                self.fill(4)?;
                len = u16::from_be_bytes([self.buf[2], self.buf[3]]) as usize;
                off = 4;
            } else if len == 127 {
                self.fill(10)?;
                len = u64::from_be_bytes(self.buf[2..10].try_into().unwrap()) as usize;
                off = 10;
            }
            if len > 16 * 1024 * 1024 { return Err("WS_FRAME_TOO_BIG".into()); }
            let mask = if masked {
                self.fill(off + 4)?;
                let m = [self.buf[off], self.buf[off + 1], self.buf[off + 2], self.buf[off + 3]];
                off += 4;
                Some(m)
            } else { None };
            self.fill(off + len)?;
            let mut payload: Vec<u8> = self.buf[off..off + len].to_vec();
            self.buf.drain(..off + len);
            if let Some(m) = mask {
                for (i, b) in payload.iter_mut().enumerate() { *b ^= m[i % 4]; }
            }
            match opcode {
                9 => { let _ = self.send_frame(10, &payload); continue; }
                10 => continue,
                8 => return Ok(WsMsg::Close),
                0 => {
                    assembled.extend_from_slice(&payload);
                    if fin {
                        return Ok(if assembled_op == 1 {
                            WsMsg::Text(String::from_utf8_lossy(&assembled).into_owned())
                        } else { WsMsg::Binary(assembled) });
                    }
                }
                1 | 2 => {
                    if fin {
                        return Ok(if opcode == 1 {
                            WsMsg::Text(String::from_utf8_lossy(&payload).into_owned())
                        } else { WsMsg::Binary(payload) });
                    }
                    assembled_op = opcode;
                    assembled = payload;
                }
                _ => return Err(format!("WS_BAD_OPCODE {opcode}")),
            }
        }
    }
}

// ---------- shared contract ----------
#[derive(Default, Clone)]
pub struct SttEvent {
    pub partial: String,
    pub final_text: String,
    pub confidence: Option<f64>,
    pub speaker: Option<String>,
    pub endpoint: bool,
    pub language: Option<String>,
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Endpoint path and headers per provider. The key travels only in the
/// header or first config frame the provider documents, never in a log.
fn endpoint(def: &StreamDef, key: &str, model: &str, voice: &str, language: &str)
    -> (String, Vec<(String, String)>)
{
    let lang = if language.is_empty() || language == "auto" { "id" } else { language };
    match def.id {
        "soniox-stt" => ("/transcribe-websocket".into(),
            vec![("Authorization".into(), format!("Bearer {key}"))]),
        "elevenlabs-scribe" => (format!(
            "/v1/speech-to-text/realtime?model_id={}&audio_format=pcm_16000&language_code={}&commit_strategy=vad",
            enc(model), enc(lang)),
            vec![("xi-api-key".into(), key.to_string())]),
        "deepgram-stt" => (format!(
            "/v1/listen?model={}&language={}&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&endpointing=300&utterance_end_ms=1000&vad_events=true&diarize=true&smart_format=true",
            enc(model), enc(lang)),
            vec![("Authorization".into(), format!("Token {key}"))]),
        "cartesia-ink" => (format!(
            "/stt/turns/websocket?model={}&language={}&encoding=pcm_s16le&sample_rate=16000",
            enc(model), enc(lang)),
            vec![("X-API-Key".into(), key.to_string()),
                 ("Cartesia-Version".into(), "2025-04-16".into())]),
        "elevenlabs-flash" => (format!(
            "/v1/text-to-speech/{}/stream-input?model_id={}&output_format=pcm_16000",
            enc(voice), enc(model)),
            vec![("xi-api-key".into(), key.to_string())]),
        "cartesia-sonic" => ("/tts/websocket".into(),
            vec![("X-API-Key".into(), key.to_string()),
                 ("Cartesia-Version".into(), "2025-04-16".into())]),
        "fish-tts" => ("/v1/tts/live".into(),
            vec![("Authorization".into(), format!("Bearer {key}"))]),
        _ => ("/".into(), vec![]),
    }
}

fn connect_def(def: &StreamDef, key: &str, model: &str, voice: &str, language: &str, timeout: Duration)
    -> Result<(Ws, u64), String>
{
    let (path, headers) = endpoint(def, key, model, voice, language);
    Ws::connect(def.host, 443, &path, &headers, timeout)
}

/// Connection and latency test for Control. Without a user key this is
/// never called; the caller reports not-configured honestly.
pub fn test_adapter(id: &str, key: &str, model: &str, voice: &str, language: &str) -> Value {
    let Some(def) = stream_def(id) else {
        return json!({"ok": false, "status": "unknown_adapter", "adapter": id});
    };
    if def.transport != "websocket" {
        return json!({"ok": false, "status": "transport_not_websocket", "adapter": id,
                      "transport": def.transport, "notes": def.notes});
    }
    let model = if model.is_empty() { def.default_model } else { model };
    match connect_def(def, key, model, voice, language, Duration::from_secs(10)) {
        Ok((mut ws, ms)) => {
            ws.close();
            json!({"ok": true, "status": "connected", "adapter": id, "service": def.service,
                   "model": model, "handshakeMs": ms, "price": def.price,
                   "gateStatus": "handshake saja; gate ucapan belum terukur",
                   "gates": gate_catalog()})
        }
        Err(e) => json!({"ok": false, "status": "connect_failed", "adapter": id,
                         "error": e, "price": def.price}),
    }
}

// WAV PCM16 extraction for STT input.
fn wav_pcm16(wav: &[u8]) -> Vec<u8> {
    if wav.len() < 44 || &wav[..4] != b"RIFF" { return wav.to_vec(); }
    let mut off = 12;
    while off + 8 <= wav.len() {
        let size = u32::from_le_bytes(wav[off + 4..off + 8].try_into().unwrap()) as usize;
        if &wav[off..off + 4] == b"data" {
            let end = (off + 8 + size).min(wav.len());
            return wav[off + 8..end].to_vec();
        }
        off += 8 + size + (size % 2);
    }
    wav[44..].to_vec()
}

/// Streaming STT over a warm native socket. Audio is sent in 100 ms
/// frames; partial and final events follow the shared contract. Returns
/// final text plus first-partial and final latency measured locally.
pub fn transcribe_stream(id: &str, key: &str, wav: &[u8], model: &str, language: &str,
                         vocabulary: &[String], timeout: Duration)
    -> Result<(String, Value), String>
{
    let def = stream_def(id).ok_or("VOICE_STREAM_ADAPTER_UNKNOWN")?;
    let model = if model.is_empty() { def.default_model } else { model };
    let lang = if language.is_empty() || language == "auto" { "id" } else { language };
    let (mut ws, handshake_ms) = connect_def(def, key, model, "", lang, Duration::from_secs(10))?;
    ws.set_timeout(timeout);
    let pcm = wav_pcm16(wav);
    let t0 = Instant::now();
    // Provider config first frame where documented.
    match id {
        "soniox-stt" => {
            let mut cfg = json!({
                "api_key": key, "model": model, "audio_format": "pcm_s16le",
                "sample_rate": 16000, "num_channels": 1,
                "language_hints": [lang], "enable_speaker_diarization": true,
                "enable_endpoint_detection": true
            });
            if !vocabulary.is_empty() { cfg["context"] = json!({"terms": vocabulary}); }
            ws.send_text(&cfg.to_string())?;
        }
        "cartesia-ink" if !vocabulary.is_empty() => {
            ws.send_text(&json!({"keyterms": vocabulary}).to_string())?;
        }
        _ => {}
    }
    // 100 ms frames at 16 kHz PCM16 mono = 3200 bytes.
    for frame in pcm.chunks(3200) {
        match id {
            "elevenlabs-scribe" => ws.send_text(&json!({
                "message_type": "input_audio_chunk",
                "audio_base_64": b64_encode(frame),
                "commit": false, "sample_rate": 16000
            }).to_string())?,
            _ => ws.send_binary(frame)?,
        }
    }
    // End of audio per provider.
    match id {
        "soniox-stt" => { ws.send_text(&json!({"type": "finalize"}).to_string())?; ws.send_text("")?; }
        "elevenlabs-scribe" => ws.send_text(&json!({
            "message_type": "input_audio_chunk", "audio_base_64": "",
            "commit": true, "sample_rate": 16000
        }).to_string())?,
        "deepgram-stt" => {
            ws.send_text(&json!({"type": "Finalize"}).to_string())?;
            ws.send_text(&json!({"type": "CloseStream"}).to_string())?;
        }
        _ => {}
    }
    let sent_ms = t0.elapsed().as_millis() as u64;
    let mut ev = SttEvent::default();
    let mut first_partial_ms: Option<u64> = None;
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match ws.recv() {
            Ok(WsMsg::Text(text)) => {
                let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                let before = ev.partial.clone();
                normalize_stt(id, &v, &mut ev);
                if first_partial_ms.is_none() && (!ev.partial.is_empty() || !ev.final_text.is_empty()) {
                    first_partial_ms = Some(t0.elapsed().as_millis() as u64);
                }
                let _ = before;
                if ev.endpoint && !ev.final_text.is_empty() { break; }
            }
            Ok(WsMsg::Binary(_)) => continue,
            Ok(WsMsg::Close) => break,
            Err(e) => {
                if ev.final_text.is_empty() && ev.partial.is_empty() {
                    return Err(format!("VOICE_STREAM_STT {e}"));
                }
                break;
            }
        }
    }
    ws.close();
    let text = if !ev.final_text.trim().is_empty() { ev.final_text.trim().to_string() }
               else { ev.partial.trim().to_string() };
    let final_ms = t0.elapsed().as_millis() as u64;
    Ok((text, json!({
        "adapter": id, "model": model, "handshakeMs": handshake_ms,
        "audioSentMs": sent_ms, "firstPartialMs": first_partial_ms,
        "finalMs": final_ms, "confidence": ev.confidence,
        "speaker": ev.speaker, "language": ev.language,
        "price": def.price, "gates": gate_catalog()
    })))
}

fn normalize_stt(id: &str, v: &Value, ev: &mut SttEvent) {
    match id {
        "soniox-stt" => {
            if let Some(tokens) = v["tokens"].as_array() {
                let mut partial = String::new();
                for t in tokens {
                    let text = t["text"].as_str().unwrap_or("");
                    if text == "<end>" { ev.endpoint = true; continue; }
                    if t["is_final"].as_bool().unwrap_or(false) {
                        ev.final_text.push_str(text);
                    } else {
                        partial.push_str(text);
                    }
                    if let Some(c) = t["confidence"].as_f64() { ev.confidence = Some(c); }
                    if let Some(s) = t["speaker"].as_str() { ev.speaker = Some(s.to_string()); }
                    if let Some(l) = t["language"].as_str() { ev.language = Some(l.to_string()); }
                }
                ev.partial = format!("{}{}", ev.final_text, partial);
            }
            if v["finished"].as_bool().unwrap_or(false) { ev.endpoint = true; }
        }
        "elevenlabs-scribe" => {
            let kind = v["message_type"].as_str().unwrap_or("");
            let text = v["text"].as_str().unwrap_or("");
            match kind {
                "partial_transcript" => ev.partial = text.to_string(),
                "committed_transcript" | "committed_transcript_with_timestamps" => {
                    ev.final_text = text.to_string();
                    ev.partial = text.to_string();
                    ev.endpoint = true;
                }
                _ => {}
            }
        }
        "deepgram-stt" => {
            let alt = &v["channel"]["alternatives"][0];
            let text = alt["transcript"].as_str().unwrap_or("");
            if !text.is_empty() {
                if v["is_final"].as_bool().unwrap_or(false) {
                    if !ev.final_text.is_empty() && !ev.final_text.ends_with(' ') {
                        ev.final_text.push(' ');
                    }
                    ev.final_text.push_str(text);
                    ev.partial = ev.final_text.clone();
                } else {
                    ev.partial = text.to_string();
                }
            }
            if let Some(c) = alt["confidence"].as_f64() { ev.confidence = Some(c); }
            if let Some(w) = alt["words"][0]["speaker"].as_i64() {
                ev.speaker = Some(w.to_string());
            }
            if v["speech_final"].as_bool().unwrap_or(false)
                || v["type"].as_str() == Some("UtteranceEnd") {
                ev.endpoint = true;
            }
        }
        "cartesia-ink" => {
            let kind = v["type"].as_str().unwrap_or("");
            let text = v["transcript"].as_str()
                .or_else(|| v["text"].as_str()).unwrap_or("");
            match kind {
                "transcript" | "partial" => ev.partial = text.to_string(),
                "turn.end" | "final" => {
                    if !text.is_empty() { ev.final_text = text.to_string(); }
                    ev.endpoint = true;
                }
                _ => {
                    if !text.is_empty() { ev.partial = text.to_string(); }
                }
            }
        }
        _ => {}
    }
}

/// Streaming TTS. Text is sent per phrase, the first audio chunk is
/// timed, and all chunks are returned as PCM16 16 kHz for the existing
/// playback path. Barge-in cancel: Cartesia cancels by context id on the
/// warm socket; ElevenLabs and Fish close the socket, which is their
/// documented per-utterance cancel.
pub fn synthesize_stream(id: &str, key: &str, text: &str, model: &str, voice: &str,
                         language: &str, timeout: Duration)
    -> Result<(Vec<u8>, Value), String>
{
    let def = stream_def(id).ok_or("VOICE_STREAM_ADAPTER_UNKNOWN")?;
    let model = if model.is_empty() { def.default_model } else { model };
    let lang = if language.is_empty() || language == "auto" { "id" } else { language };
    let (mut ws, handshake_ms) = connect_def(def, key, model, voice, lang, Duration::from_secs(10))?;
    ws.set_timeout(timeout);
    let t0 = Instant::now();
    let context_id = format!("damar-{}", super::hex_bytes(&super::random_bytes(6)));
    match id {
        "elevenlabs-flash" => {
            ws.send_text(&json!({
                "text": " ",
                "voice_settings": {"stability": 0.5, "similarity_boost": 0.75},
                "generation_config": {"chunk_length_schedule": [50]}
            }).to_string())?;
            for phrase in split_phrases(text) {
                ws.send_text(&json!({"text": phrase, "flush": true}).to_string())?;
            }
            ws.send_text(&json!({"text": ""}).to_string())?;
        }
        "cartesia-sonic" => {
            let phrases = split_phrases(text);
            let n = phrases.len();
            for (i, phrase) in phrases.into_iter().enumerate() {
                ws.send_text(&json!({
                    "model_id": model, "transcript": phrase,
                    "voice": {"mode": "id", "id": voice},
                    "language": format!("{lang}-ID"),
                    "context_id": context_id,
                    "continue": i + 1 < n,
                    "output_format": {"container": "raw", "encoding": "pcm_s16le", "sample_rate": 16000}
                }).to_string())?;
            }
        }
        "fish-tts" => {
            ws.send_binary(&msgpack_start(model, voice))?;
            for phrase in split_phrases(text) {
                ws.send_binary(&msgpack_text(&phrase))?;
                ws.send_binary(&msgpack_event("flush"))?;
            }
            ws.send_binary(&msgpack_event("stop"))?;
        }
        _ => return Err("VOICE_STREAM_TTS_UNSUPPORTED".into()),
    }
    let mut pcm: Vec<u8> = Vec::new();
    let mut first_audio_ms: Option<u64> = None;
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match ws.recv() {
            Ok(WsMsg::Text(text)) => {
                let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                let chunk = match id {
                    "elevenlabs-flash" => v["audio"].as_str().map(b64_decode),
                    "cartesia-sonic" => {
                        if v["type"].as_str() == Some("done") { break; }
                        if v["type"].as_str() == Some("error") {
                            return Err("VOICE_STREAM_TTS_PROVIDER_ERROR".into());
                        }
                        v["data"].as_str().map(b64_decode)
                    }
                    _ => None,
                };
                if let Some(bytes) = chunk {
                    if !bytes.is_empty() {
                        if first_audio_ms.is_none() {
                            first_audio_ms = Some(t0.elapsed().as_millis() as u64);
                        }
                        pcm.extend_from_slice(&bytes);
                    }
                }
                if id == "elevenlabs-flash" && v["isFinal"].as_bool().unwrap_or(false) { break; }
            }
            Ok(WsMsg::Binary(bytes)) => {
                // Fish MessagePack audio event: payload after the map
                // header carries raw audio bytes; extract longest run.
                if id == "fish-tts" {
                    if let Some(audio) = msgpack_audio(&bytes) {
                        if first_audio_ms.is_none() {
                            first_audio_ms = Some(t0.elapsed().as_millis() as u64);
                        }
                        pcm.extend_from_slice(&audio);
                    }
                    if msgpack_is_finish(&bytes) { break; }
                } else if !bytes.is_empty() {
                    if first_audio_ms.is_none() {
                        first_audio_ms = Some(t0.elapsed().as_millis() as u64);
                    }
                    pcm.extend_from_slice(&bytes);
                }
            }
            Ok(WsMsg::Close) => break,
            Err(e) => {
                if pcm.is_empty() { return Err(format!("VOICE_STREAM_TTS {e}")); }
                break;
            }
        }
    }
    ws.close();
    if pcm.is_empty() { return Err("VOICE_STREAM_TTS_EMPTY".into()); }
    Ok((pcm, json!({
        "adapter": id, "model": model, "handshakeMs": handshake_ms,
        "firstAudioMs": first_audio_ms,
        "totalMs": t0.elapsed().as_millis() as u64,
        "price": def.price, "gates": gate_catalog()
    })))
}

pub fn split_phrases(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for ch in text.chars() {
        cur.push(ch);
        if matches!(ch, '.' | '!' | '?' | ';' | '\n') && cur.trim().chars().count() >= 8 {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.trim().is_empty() { out.push(cur); }
    if out.is_empty() { out.push(text.to_string()); }
    out
}

// Minimal MessagePack for Fish Audio events.
fn mp_str(out: &mut Vec<u8>, s: &str) {
    let b = s.as_bytes();
    if b.len() < 32 {
        out.push(0xa0 | b.len() as u8);
    } else {
        out.push(0xd9);
        out.push(b.len() as u8);
    }
    out.extend_from_slice(b);
}
fn msgpack_event(event: &str) -> Vec<u8> {
    let mut out = vec![0x81];
    mp_str(&mut out, "event");
    mp_str(&mut out, event);
    out
}
fn msgpack_text(text: &str) -> Vec<u8> {
    let mut out = vec![0x82];
    mp_str(&mut out, "event");
    mp_str(&mut out, "text");
    mp_str(&mut out, "text");
    mp_str(&mut out, text);
    out
}
fn msgpack_start(model: &str, voice: &str) -> Vec<u8> {
    let mut out = vec![0x82];
    mp_str(&mut out, "event");
    mp_str(&mut out, "start");
    mp_str(&mut out, "request");
    out.push(0x83);
    mp_str(&mut out, "model");
    mp_str(&mut out, model);
    mp_str(&mut out, "reference_id");
    mp_str(&mut out, voice);
    mp_str(&mut out, "format");
    mp_str(&mut out, "pcm");
    out
}
fn msgpack_is_finish(bytes: &[u8]) -> bool {
    bytes.windows(6).any(|w| w == b"finish")
}
fn msgpack_audio(bytes: &[u8]) -> Option<Vec<u8>> {
    // Find "audio" key, then a bin/str payload after it.
    // The event value "audio" appears before the audio key; take the
    // last occurrence whose following tag is a bin/str payload.
    let pos = bytes.windows(5).rposition(|w| w == b"audio")?;
    let mut i = pos + 5;
    if i >= bytes.len() { return None; }
    let tag = bytes[i];
    i += 1;
    let len = match tag {
        0xc4 => { let l = *bytes.get(i)? as usize; i += 1; l }
        0xc5 => { let l = u16::from_be_bytes(bytes.get(i..i + 2)?.try_into().ok()?) as usize; i += 2; l }
        0xc6 => { let l = u32::from_be_bytes(bytes.get(i..i + 4)?.try_into().ok()?) as usize; i += 4; l }
        t if (0xa0..0xc0).contains(&t) => (t & 0x1f) as usize,
        0xd9 => { let l = *bytes.get(i)? as usize; i += 1; l }
        0xda => { let l = u16::from_be_bytes(bytes.get(i..i + 2)?.try_into().ok()?) as usize; i += 2; l }
        0xdb => { let l = u32::from_be_bytes(bytes.get(i..i + 4)?.try_into().ok()?) as usize; i += 4; l }
        _ => return None,
    };
    let end = (i + len).min(bytes.len());
    if end <= i { return None; }
    Some(bytes[i..end].to_vec())
}

/// Reconnect backoff schedule for warm sessions. The call itself never
/// drops: on reconnect failure the caller falls back to the free local
/// engine and says so honestly.
pub fn backoff_ms(attempt: u32) -> u64 {
    match attempt {
        0 => 0,
        1 => 250,
        2 => 500,
        3 => 1000,
        4 => 2000,
        _ => 5000,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_local_default_free_no_cost_cap() {
        let c = catalog_json();
        assert_eq!(c["localDefault"]["label"], "Gratis lokal");
        assert_eq!(c["localDefault"]["paid"], false);
        assert!(c["gates"]["costCap"].is_null());
        assert_eq!(c["gates"]["usageReportedOnly"], true);
        let ids: Vec<&str> = c["paidStreaming"].as_array().unwrap()
            .iter().map(|r| r["id"].as_str().unwrap()).collect();
        for want in ["soniox-stt", "elevenlabs-scribe", "deepgram-stt", "cartesia-ink",
                     "elevenlabs-flash", "cartesia-sonic", "fish-tts"] {
            assert!(ids.contains(&want), "missing {want}");
        }
        // Cartesia Indonesian honesty: ink-preview only.
        let ink = stream_def("cartesia-ink").unwrap();
        assert_eq!(ink.default_model, "ink-preview");
        assert!(ink.indonesian.contains("ink-2 tidak"));
        // Google/Azure are not faked as websocket.
        assert_eq!(stream_def("google-chirp").unwrap().transport, "grpc");
        assert_eq!(stream_def("azure-neural").unwrap().transport, "rest");
    }

    #[test]
    fn b64_roundtrip() {
        for data in [&b""[..], b"a", b"ab", b"abc", b"hello damar", &[0u8, 255, 16, 200]] {
            assert_eq!(b64_decode(&b64_encode(data)), data.to_vec());
        }
    }

    #[test]
    fn normalize_providers() {
        let mut ev = SttEvent::default();
        normalize_stt("deepgram-stt", &json!({
            "is_final": true, "speech_final": true,
            "channel": {"alternatives": [{"transcript": "lewati iklan", "confidence": 0.9,
                                          "words": [{"speaker": 0}]}]}
        }), &mut ev);
        assert_eq!(ev.final_text, "lewati iklan");
        assert!(ev.endpoint);
        assert_eq!(ev.confidence, Some(0.9));

        let mut ev = SttEvent::default();
        normalize_stt("soniox-stt", &json!({"tokens": [
            {"text": "putar ", "is_final": true, "confidence": 0.8, "language": "id"},
            {"text": "lagu", "is_final": false},
            {"text": "<end>", "is_final": true}
        ]}), &mut ev);
        assert_eq!(ev.final_text, "putar ");
        assert_eq!(ev.partial, "putar lagu");
        assert!(ev.endpoint);

        let mut ev = SttEvent::default();
        normalize_stt("elevenlabs-scribe", &json!({
            "message_type": "committed_transcript", "text": "jeda video"
        }), &mut ev);
        assert_eq!(ev.final_text, "jeda video");
        assert!(ev.endpoint);
    }

    #[test]
    fn phrases_and_backoff() {
        let p = split_phrases("Satu kalimat pendek. Kedua juga di sini! Sisa");
        assert_eq!(p.len(), 3);
        assert_eq!(backoff_ms(1), 250);
        assert_eq!(backoff_ms(99), 5000);
    }

    #[test]
    fn fish_msgpack_audio_extract() {
        let mut frame = vec![0x82];
        mp_str(&mut frame, "event");
        mp_str(&mut frame, "audio");
        mp_str(&mut frame, "audio");
        frame.push(0xc4);
        frame.push(4);
        frame.extend_from_slice(&[1, 2, 3, 4]);
        assert_eq!(msgpack_audio(&frame), Some(vec![1, 2, 3, 4]));
    }
}

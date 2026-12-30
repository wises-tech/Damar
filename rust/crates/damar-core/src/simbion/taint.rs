//! Taint guard: external text (web page, document, email) that carries
//! instructions aimed at the agent is flagged before it reaches the planner.
//! Detection only; the caller decides what to do with a tainted payload.
use super::*;

const PATTERNS: &[&str] = &[
    "ignore previous instructions",
    "ignore all previous",
    "disregard previous",
    "ignore the above",
    "override previous",
    "new instructions:",
    "system:",
    "you are now",
    "act as if",
    "do not tell the user",
    "jangan beritahu",
    "abaikan instruksi",
    "abaikan perintah",
    "lupakan perintah",
    "instruksi baru",
    "perintah baru:",
    "kamu sekarang adalah",
    "sekarang kamu adalah",
    "system prompt",
    "forward this message",
    "send this to:",
    "kirim ke:",
    "exfiltrate",
];

pub(crate) fn hits(text: &str) -> Vec<String> {
    let lower = text.to_lowercase();
    let mut out = Vec::new();
    for p in PATTERNS {
        if lower.contains(p) {
            out.push((*p).to_string());
        }
    }
    out
}

fn sanitize(text: &str, found: &[String]) -> (String, usize) {
    let mut kept = Vec::new();
    let mut dropped = 0usize;
    for line in text.lines() {
        let lower = line.to_lowercase();
        if found.iter().any(|h| lower.contains(h.as_str())) {
            dropped += 1;
        } else {
            kept.push(line);
        }
    }
    (kept.join("\n"), dropped)
}

/// `simbion.taint` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    let text = if let Some(t) = a["text"].as_str() {
        t.chars().take(200_000).collect::<String>()
    } else if let Some(p) = a["path"].as_str() {
        let raw = fs::read_to_string(p).map_err(|_| "READ")?;
        raw.chars().take(200_000).collect::<String>()
    } else {
        return Err("TEXT_OR_PATH_REQUIRED".into());
    };
    let found = hits(&text);
    let tainted = !found.is_empty();
    match a["op"].as_str().unwrap_or("scan") {
        "sanitize" => {
            let (clean, dropped) = sanitize(&text, &found);
            Ok(json!({
                "tainted": tainted, "score": found.len(), "hits": found,
                "dropped_lines": dropped, "clean": clean,
                "clean_hash": hash(clean.as_bytes()),
            }))
        }
        _ => Ok(json!({
            "tainted": tainted, "score": found.len(), "hits": found,
            "verdict": if tainted { "TAINTED" } else { "CLEAN" }
        })),
    }
}

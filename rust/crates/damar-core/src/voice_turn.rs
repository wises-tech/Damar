//! Owner microphone requests. No queued UI actions, no replay of an old utterance.
use super::*;
use serde_json::{json, Value};
use std::cell::RefCell;

// Freshness bounds how old an utterance may be when its turn begins (STT on a
// long task legitimately takes seconds). Execution bounds how long the agent
// may keep acting on it; a real task with tools runs far past 8 seconds.
// Direct browser actions keep their own short deadline at execution time.
const FRESH_TTL: u64 = 30000;
const EXEC_TTL: u64 = 180000;
const DIRECT_TTL: u64 = 30000;
#[derive(Clone)]
struct Ticket {
    id: String,
    at: u64,
    organs: Vec<String>,
}
#[derive(Default)]
struct Queue {
    last: u64,
    current: Option<Ticket>,
    cancelled: Vec<(String, u64)>,
}
static QUEUE: OnceLock<Mutex<Queue>> = OnceLock::new();
fn queue() -> std::sync::MutexGuard<'static, Queue> {
    QUEUE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}
thread_local! { static ACTIVE: RefCell<Option<Ticket>> = const { RefCell::new(None) }; }
pub(super) fn active() -> bool {
    ACTIVE.with(|a| a.borrow().is_some())
}

/// Organs the owner explicitly asked to open in this utterance. A voice turn
/// must not yank Presence to another page on its own, but an explicit
/// "buka Mata Dewa" inside a longer task is an order, not a page steal.
pub(super) fn organ_allowed(organ: &str) -> bool {
    let raw = organ.to_ascii_lowercase().replace(['-', '_', ' '], "");
    let want = match raw.as_str() {
        "council" | "pandawacouncil" => "pandawa".to_string(),
        "finance" | "keuangan" => "money".to_string(),
        "projects" | "proyek" => "missions".to_string(),
        "memory" | "memori" => "memory".to_string(),
        "models" | "model" => "models".to_string(),
        "capabilities" | "kemampuan" | "simbion" => "capabilities".to_string(),
        "skills" | "skill" => "skills".to_string(),
        "plugins" | "plugin" => "plugins".to_string(),
        "providers" | "provider" => "providers".to_string(),
        "discussions" | "diskusi" => "discussions".to_string(),
        "cyber" => "cybersec".to_string(),
        "automations" | "automation" => "otomasi".to_string(),
        "tasks" | "test" => "tasks".to_string(),
        "mata-dewa" => "matadewa".to_string(),
        "devices" | "perangkat" => "devices".to_string(),
        "diagnostics" | "diagnostik" => "diagnostics".to_string(),
        "authority" | "wewenang" => "authority".to_string(),
        "matadewa" => "matadewa".to_string(),
        other => other.to_string(),
    };
    ACTIVE.with(|a| {
        a.borrow()
            .as_ref()
            .is_some_and(|t| t.organs.iter().any(|o| *o == want))
    })
}

fn explicit_organs(text: &str) -> Vec<String> {
    let input = normalize(text);
    let aliases: &[(&str, &str)] = &[
        ("mata dewa", "matadewa"),
        ("matadewa", "matadewa"),
        ("browser", "browser"),
        ("peramban", "browser"),
        ("cybersec", "cybersec"),
        ("pandawa", "pandawa"),
        ("council", "pandawa"),
        ("keuangan", "money"),
        ("kewangan", "money"),
        ("finance", "money"),
        ("proyek", "missions"),
        ("memori", "memory"),
        ("model", "models"),
        ("kemampuan", "capabilities"), ("capabilities", "capabilities"), ("missions", "missions"), ("developer", "developer"), ("money", "money"), ("dcd", "dcd"), ("authority", "authority"),
        ("simbion", "capabilities"),
        ("perangkat", "devices"),
        ("diagnostik", "diagnostics"),
        ("otomasi", "otomasi"), ("automasi", "otomasi"),
        ("wewenang", "authority"),
        ("presence", "presence"),
        ("orb", "orb"),
        ("notch", "notch"),
        ("kontrol", "control"),
        ("control", "control"),
        ("overview", "overview"), ("activity", "activity"), ("tasks", "tasks"), ("memory", "memory"), ("projects", "missions"), ("diagnostics", "diagnostics"), ("devices", "devices"), ("automations", "otomasi"), ("finance", "money"), ("sessions", "activity"), ("sesi", "activity"),
        ("usage", "tasks"), ("penggunaan", "tasks"), ("norma", "norma"),
        ("discussions", "discussions"), ("diskusi", "discussions"),
        ("evolution", "evolution"), ("evolusi", "evolution"), ("dnoi", "dnoi"),
        ("damar notch", "damar-notch"), ("cyber", "cybersec"),
        ("providers", "providers"), ("provider", "providers"),
        ("skills", "skills"), ("skill", "skills"), ("plugins", "plugins"), ("plugin", "plugins"),
        ("mcp", "mcp"), ("harness", "mcp-harnesses"), ("produktivitas", "mcp-productivity"),
        ("runtime", "runtime"), ("logs", "logs"), ("log", "logs"), ("cli", "cli"),
        ("security", "security"), ("keamanan", "security"), ("settings", "settings"),
        ("pengaturan", "settings"), ("sembunyikan", "hidden"), ("hidden", "hidden"),
    ];
    let mut out = Vec::new();
    // Naming an organ in the command is itself explicit intent to work in it;
    // the guard only stops Damar opening pages the owner never mentioned.
    for (alias, organ) in aliases {
        if input.contains(alias) && !out.iter().any(|o: &String| o == organ) {
            out.push((*organ).to_string());
        }
    }
    for verb in ["buka", "bukakan", "tampilkan", "masuk ke", "pindah ke", "ke kartu"] {
        let mut rest = input.as_str();
        while let Some(pos) = rest.find(verb) {
            let after = &rest[pos + verb.len()..];
            let window: String = after.chars().take(40).collect();
            for (alias, organ) in aliases {
                if window.contains(alias) && !out.iter().any(|o: &String| o == organ) {
                    out.push((*organ).to_string());
                }
            }
            rest = &rest[pos + verb.len()..];
        }
    }
    out
}

impl Queue {
    fn begin(&mut self, t: &Ticket, now: u64) -> Result<(), String> {
        self.cancelled.retain(|(_, until)| *until >= now);
        if !t.id.starts_with("voice-")
            || t.id.len() > 80
            || t.at > now + 500
            || now.saturating_sub(t.at) > FRESH_TTL
            || t.at <= self.last
            || self.cancelled.iter().any(|(id, _)| id == &t.id)
        {
            return Err("VOICE_STALE".into());
        }
        self.last = t.at;
        self.current = Some(t.clone());
        Ok(())
    }
    fn valid(&self, t: &Ticket, now: u64) -> bool {
        self.current
            .as_ref()
            .is_some_and(|c| c.id == t.id && c.at == t.at)
            && now <= t.at + EXEC_TTL
    }
    fn cancel(&mut self, id: &str, now: u64) -> bool {
        if id.starts_with("voice-") && id.len() <= 80 {
            if self.cancelled.len() >= 128 {
                self.cancelled.remove(0);
            }
            self.cancelled.push((id.to_owned(), now + EXEC_TTL));
        }
        if self
            .current
            .as_ref()
            .is_some_and(|c| id.is_empty() || id == c.id)
        {
            self.current = None;
            true
        } else {
            false
        }
    }
}
pub(super) fn remaining_ms() -> Option<u64> {
    ACTIVE.with(|a| a.borrow().as_ref().map(|t| (t.at + EXEC_TTL).saturating_sub(now_ms())))
}
pub(super) fn cancel(id: &str) -> bool {
    queue().cancel(id, now_ms())
}
pub(super) fn check() -> Result<(), String> {
    ACTIVE.with(|a| match a.borrow().as_ref() {
        Some(t) if !queue().valid(t, now_ms()) => Err("VOICE_STALE".into()),
        _ => Ok(()),
    })
}

fn normalize(text: &str) -> String {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .replace("skipiklannya", "skip iklannya").replace("skipiklan", "skip iklan").replace("lewatiiklan", "lewati iklan").replace("lewatiklan", "lewati iklan").replace("lewat iklan", "lewati iklan").replace("lewati klan", "lewati iklan").replace("lewati clan", "lewati iklan").replace("damarski piklanya", "damar skip iklannya").replace("jadafidio", "jeda video").replace("jada fidio", "jeda video").replace("skip klan", "skip iklan").replace("iklanya", "iklannya").replace("you tube", "youtube").replace("puter ", "putar ").replace("puterkan ", "putarkan ").replace("jedha", "jeda").replace("majuan", "majukan").replace("naikan", "naikkan").replace("turungkan", "turunkan").replace("damarski piclanya", "damar skip iklannya").replace("puta lagu", "putar lagu").replace("skipiklanya", "skip iklannya").replace("skippy clownya", "skip iklannya").replace("skippy clanya", "skip iklannya").replace("bukup rangkat", "buka perangkat").replace("automasi", "otomasi").replace("overs u", "overview").replace("bukat untuk", "buka control").replace("insip", "mcp").replace("harnises", "harnesses").replace("ncp", "mcp").replace("control oks", "control logs").replace("control klee", "control cli").replace("capabilitas", "capabilities").replace("control pcd", "control mcp")
}


/// Social/public actions (like, follow, subscribe, comment, send) must never
/// run from an ambiguous or foreign-language STT transcript. The owner speaks
/// Indonesian; "Like and Follow Video" was a mishearing of a volume command
/// and still clicked Like (seg307). Only an explicit Indonesian order with a
/// clear verb and target counts as intent.
pub(super) fn social_explicit(text: &str) -> bool {
    let n = normalize(text);
    let verbs = ["klik", "tekan", "sukai", "beri like", "kasih like", "subscribe channel",
        "langganan channel", "berlangganan", "ikuti channel", "follow channel",
        "tulis komentar", "kirim komentar", "posting komentar", "kirim pesan"];
    verbs.iter().any(|v| n.contains(v))
}
pub(super) fn social_ambiguous(text: &str) -> bool {
    let n = normalize(text);
    let words: Vec<&str> = n.split(' ').collect();
    let social = words.iter().any(|w| matches!(*w,
        "like" | "follow" | "subscribe" | "unsubscribe" | "dislike" | "komentar" | "comment"));
    social && !social_explicit(text)
}
pub(super) fn social_tool_blocked(name: &str, args: &Value, request: &str) -> bool {
    if !active() || social_explicit(request) { return false; }
    if !matches!(name, "browser_act" | "computer_use_act") { return false; }
    let body = args.to_string().to_lowercase();
    ["like-button", "like button", "subscribe", "follow-button", "comment", "komentar"]
        .iter().any(|k| body.contains(k))
}

pub(super) fn greeting(text: &str) -> bool {
    matches!(
        normalize(text).as_str(),
        "halo dam"
            | "halo damar"
            | "halo mar"
            | "hello dam"
            | "hello damar"
            | "hai dam"
            | "hai damar"
    )
}

fn command(text: &str) -> Option<(&'static str, String)> {
    let input = normalize(text);
    // STT sometimes repeats the whole utterance two or more times; fold any
    // exact repetition back to one command before parsing.
    let owned;
    let folded_input = {
        let s = input.as_str();
        let mut folded = None;
        for parts in 2..=8usize {
            if s.len() > parts && (s.len() + 1) % parts == 0 {
                let unit = (s.len() + 1) / parts - 1;
                if unit > 0 && (1..parts).all(|i| {
                    s.as_bytes().get(i * (unit + 1) - 1) == Some(&b' ')
                        && &s[i * (unit + 1)..i * (unit + 1) + unit] == &s[..unit]
                }) {
                    folded = Some(s[..unit].to_owned());
                    break;
                }
            }
        }
        match folded {
            Some(f) => { owned = f; owned.as_str() }
            None => s,
        }
    };
    let mut s = folded_input;
    for prefix in ["halo ", "damar ", "dam ", "mar ", "tolong ", "coba "] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest;
        }
    }
    let s = s.trim_end_matches(" dong").trim_end_matches(" ya");
    let action = match s {
        "skip iklan" | "skip iklannya" | "skip ad" | "skip ads" | "lewati iklan"
        | "lewatkan iklan" | "lewati iklannya" | "skip iklan youtube" => "skip",
        "buka browser" | "buka peramban" | "buka browser damar" => "browser",
        "buka mata dewa" | "buka matadewa" => "matadewa",
        "buka youtube" => "youtube",
        "scroll" | "skrol" | "scroll down" | "scroll bawah" | "scroll ke bawah"
        | "gulir ke bawah" | "skrol ke bawah" => "down",
        "scroll up" | "scroll atas" | "scroll ke atas" | "gulir ke atas" | "skrol ke atas" => "up",
        "putar" | "putar lagu" | "putar videonya" | "putar video" | "play" | "lanjutkan video"
        | "putar yang pertama" => "play",
        "pause" | "jeda video" | "jeda lagu" | "pause video" => "pause",
        "majukan video" | "majukan sepuluh detik" | "seek maju" | "loncat maju" => "seek-forward",
        "mundurkan video" | "mundurkan sepuluh detik" | "seek mundur" | "loncat mundur" => "seek-back",
        "naikkan volume" | "naikkan volume video" | "volume naik" | "besarkan volume" | "besarkan volume video" => "volume-up",
        "turunkan volume" | "turunkan volume video" | "volume turun" | "kecilkan volume" | "kecilkan volume video" => "volume-down",
        "mute" | "bisukan video" | "matikan suara video" => "mute",
        "unmute" | "nyalakan suara video" | "hidupkan suara video" => "unmute",
        "batal" | "batalkan" | "batalkan perintah" | "batalkan perintah tadi" => "cancel",
        _ => {
            for (prefix, action) in [
                ("cari di youtube ", "search"),
                ("cari youtube ", "search"),
                ("buka youtube dan cari ", "search"),
                ("putar lagu ", "search-play"),
                ("putarkan lagu ", "search-play"),
                ("putar di youtube ", "search-play"),
                ("putar video ", "search-play"),
                ("play youtube ", "search-play"),
            ] {
                if let Some(q) = s.strip_prefix(prefix) {
                    let mut q = q;
                    loop {
                        let t = q.trim_end_matches(" di youtube").trim_end_matches(" youtube");
                        if t == q { break; }
                        q = t;
                    }
                    if !q.is_empty() && q.len() <= 180 {
                        return Some((action, q.to_owned()));
                    }
                }
            }
            for (prefix, action) in [
                ("cari ", "search"),
                ("putar ", "search-play"),
                ("putarkan ", "search-play"),
            ] {
                if let Some(q) = s
                    .strip_prefix(prefix)
                    .and_then(|x| x.strip_suffix(" di youtube"))
                {
                    if !q.is_empty() && q.len() <= 180 {
                        return Some((action, q.to_owned()));
                    }
                }
            }
            return None;
        }
    };
    Some((action, String::new()))
}

fn direct(t: &Ticket, action: &str, query: &str) -> Result<Value, String> {
    check()?;
    let answer = |s: &str| local_reason::reply(s.to_string());
    if action == "cancel" {
        return Ok(answer("Perintah sebelumnya dibatalkan."));
    }
    if matches!(action, "browser" | "matadewa") {
        let mut out = answer(if action == "browser" {
            "Membuka browser."
        } else {
            "Membuka Mata Dewa."
        });
        out["uiAction"] = json!({"type":"open_organ","action":"workspace","id":t.id,
            "organ":action,"workspace":action,"expiresAt":now_ms()+DIRECT_TTL});
        return Ok(out);
    }
    if let Some(ui) = self_model::open_action("browser", &t.id) {
        set_pending_ui_action(ui);
    }
    // Search-play after restart or from another workspace intermittently
    // burned the whole 30s deadline while YouTube rendered (seg332/335/343/
    // 400 all died at 29.9s). 75s stays well inside the 180s voice task
    // bound. Skip gets 15s so locate polling plus trusted-input verify fit.
    let ttl = match action {
        "search" | "search-play" | "youtube" => 75000,
        "skip" => 15000,
        _ => DIRECT_TTL,
    };
    let mut args = json!({"action":action,"expiresAt":now_ms()+ttl});
    if action.starts_with("search") {
        args["url"] = json!(format!(
            "https://www.youtube.com/results?search_query={}",
            form_encode(query)
        ));
    } else if action == "youtube" {
        args["url"] = json!("https://www.youtube.com/")
    }
    let status = browser_panel::voice_control(&args);
    let result = match status {
        Ok(r) => r,
        Err(code) => json!({"ok":false,"code":code}),
    };
    let ok = result["ok"] == true;
    let volume_msg = if matches!(action, "volume-up" | "volume-down") {
        let before = result["before"]["volume"].as_f64().map(|v| (v * 100.0).round() as i64);
        let after = result["after"]["volume"].as_f64().map(|v| (v * 100.0).round() as i64);
        match (before, after) {
            (Some(b), Some(a)) if ok => Some(format!("Volume player video berubah dari {b} persen menjadi {a} persen. Volume sistem Windows tidak diubah.")),
            (Some(b), Some(_)) if result["code"] == "VOLUME_AT_MAX" => Some(format!("Volume player video sudah maksimum di {b} persen, jadi tidak dinaikkan lagi. Volume sistem Windows tidak diubah.")),
            (Some(b), Some(_)) if result["code"] == "VOLUME_AT_MIN" => Some(format!("Volume player video sudah minimum di {b} persen, jadi tidak diturunkan lagi. Volume sistem Windows tidak diubah.")),
            _ => None,
        }
    } else { None };
    let msg_owned;
    let msg = if let Some(m) = volume_msg { msg_owned = m; &msg_owned } else { match (ok, action) {
        (true, "skip") => "Iklan dilewati dan sekarang sudah tidak tampil.",
        (true, "search") => "Pencarian YouTube dimulai.",
        (true, "youtube") => "Membuka YouTube.",
        (true, "search-play" | "play") if result["ad"] == true => "Video mulai diputar, iklan sedang tampil.",
        (true, "search-play" | "play") => "Video mulai diputar.",
        (true, "pause") => "Video dijeda.",
        (true, "seek-forward") => "Video dimajukan sepuluh detik.",
        (true, "seek-back") => "Video dimundurkan sepuluh detik.",
        (true, "volume-up") => "Volume video dinaikkan.",
        (true, "volume-down") => "Volume video diturunkan.",
        (true, "mute") => "Suara video dibisukan.",
        (true, "unmute") => "Suara video dinyalakan.",
        (true, _) => "Halaman digulir.",
        (false, _) if result["code"] == "BROWSER_OWNER_TAKEOVER" => {
            "Browser sedang Anda kendalikan."
        }
        (false, _) if result["code"] == "VOICE_STALE" => "Perintah sudah kedaluwarsa.",
        (false, _)
            if result["code"] == "CU_DISABLED_BY_OWNER"
                || result["code"] == "READ_ONLY_PROFILE" =>
        {
            "Kontrol browser sedang dinonaktifkan."
        }
        (false, "skip") if result["code"] == "NO_AD" => "Tidak ada iklan yang sedang tampil, jadi tidak ada yang dilewati.",
        (false, "skip") if result["code"] == "SKIP_UNVERIFIED" => "Tombol lewati iklan sudah ditekan, tetapi iklan belum terbukti hilang.",
        (false, "skip") => "Iklan sedang tampil, tetapi tombol lewati iklan belum tersedia.",
        (false, "play" | "search-play") => "Pemutaran belum terkonfirmasi.",
        (false, "seek-forward" | "seek-back") => "Posisi video belum berubah.",
        (false, "volume-up" | "volume-down" | "mute" | "unmute") => "Suara video belum berubah.",
        (false, "up" | "down") => "Halaman tidak bergeser.",
        _ => "YouTube belum siap.",
    } };
    let mut out = answer(msg);
    out["turnId"] = json!(t.id);
    out["provider"] = json!("voice-control");
    out["turnFailed"] = json!(!ok);
    out["voiceAction"] = result;
    out["uiAction"] = json!(pending_ui_action_value());
    Ok(out)
}

// ---------- Fast voice desktop lane (pre-LLM) ----------
// Common spoken desktop orders ("buka notepad lalu ketik halo lalu tekan enter",
// "klik Simpan") run through the same validated computer-use executor without
// waiting for a model round trip. Anything ambiguous or consequential simply
// returns None and falls through to the normal agent loop, which keeps the
// existing approval-card and authority gate behavior intact.

#[derive(Debug, Clone, PartialEq)]
pub(super) enum DesktopOp {
    Launch(&'static str),
    Cu(Value),
}

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    if text.len() >= prefix.len()
        && text.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
    {
        Some(&text[prefix.len()..])
    } else {
        None
    }
}

fn strip_any_prefix<'a>(text: &'a str, prefixes: &[&str]) -> Option<&'a str> {
    prefixes
        .iter()
        .find_map(|prefix| strip_prefix_ci(text, prefix))
}

fn desktop_clauses(text: &str) -> Option<Vec<&str>> {
    let lower = text.to_ascii_lowercase();
    let seps = [" setelah itu ", " kemudian ", " lalu ", " terus "];
    let mut parts = Vec::new();
    let mut start = 0usize;
    loop {
        let mut best: Option<(usize, usize)> = None;
        for sep in seps {
            if let Some(pos) = lower[start..].find(sep) {
                let abs = start + pos;
                if best.map_or(true, |(p, _)| abs < p) {
                    best = Some((abs, sep.len()));
                }
            }
        }
        match best {
            Some((pos, len)) => {
                parts.push(&text[start..pos]);
                start = pos + len;
            }
            None => {
                parts.push(&text[start..]);
                break;
            }
        }
    }
    if parts.iter().any(|p| p.trim().is_empty()) {
        return None;
    }
    Some(parts)
}

fn voice_key(raw: &str) -> Option<String> {
    let norm = normalize(raw);
    if norm.is_empty() {
        return None;
    }
    let aliases: &[(&str, &str)] = &[
        ("enter", "enter"), ("masuk", "enter"), ("return", "enter"),
        ("ok", "enter"), ("ya", "enter"),
        ("esc", "esc"), ("escape", "esc"), ("keluar", "esc"),
        ("tab", "tab"), ("spasi", "space"), ("space", "space"),
        ("backspace", "backspace"), ("hapus", "backspace"), ("hapus satu", "backspace"),
        ("delete", "delete"), ("del", "delete"),
        ("atas", "up"), ("panah atas", "up"),
        ("bawah", "down"), ("panah bawah", "down"),
        ("kiri", "left"), ("panah kiri", "left"),
        ("kanan", "right"), ("panah kanan", "right"),
        ("home", "home"), ("end", "end"),
        ("page up", "pageup"), ("page down", "pagedown"),
        ("select all", "Control+a"), ("pilih semua", "Control+a"),
        ("copy", "Control+c"), ("salin", "Control+c"),
        ("paste", "Control+v"), ("tempel", "Control+v"),
        ("cut", "Control+x"), ("potong", "Control+x"),
        ("undo", "Control+z"), ("redo", "Control+y"),
        ("save", "Control+s"), ("simpan", "Control+s"),
        ("find", "Control+f"), ("cari", "Control+f"),
        ("print", "Control+p"), ("cetak", "Control+p"),
        ("new", "Control+n"), ("baru", "Control+n"),
        ("refresh", "f5"), ("muat ulang", "f5"),
        ("tutup jendela", "Alt+F4"), ("tutup aplikasi", "Alt+F4"),
        ("ganti jendela", "Alt+Tab"), ("alt tab", "Alt+Tab"),
    ];
    if let Some((_, key)) = aliases.iter().find(|(alias, _)| *alias == norm) {
        return Some((*key).to_string());
    }
    let tokens: Vec<&str> = norm
        .split(|c: char| c == ' ' || c == '+')
        .filter(|t| !t.is_empty())
        .collect();
    if tokens.is_empty() || tokens.len() > 4 {
        return None;
    }
    let last = *tokens.last().unwrap();
    if matches!(
        last,
        "ctrl" | "control" | "kontrol" | "alt" | "shift" | "win" | "windows" | "super" | "meta"
    ) {
        return None;
    }
    let mut parts: Vec<String> = Vec::with_capacity(tokens.len());
    for tok in &tokens {
        let mapped = match *tok {
            "ctrl" | "control" | "kontrol" => "Control".to_string(),
            "alt" => "Alt".to_string(),
            "shift" => "Shift".to_string(),
            "win" | "windows" | "super" | "meta" => "win".to_string(),
            other if cu_key_code(other).is_some() => other.to_string(),
            _ => return None,
        };
        parts.push(mapped);
    }
    let combo = parts.join("+");
    cu_parse_combo(&combo).ok()?;
    Some(combo)
}

fn desktop_clause(raw: &str) -> Option<DesktopOp> {
    let mut head = raw.trim();
    loop {
        head = head
            .trim_start_matches([',', '.', '!', '?'])
            .trim_start();
        let Some(rest) = strip_any_prefix(
            head,
            &["tolong ", "coba ", "damar, ", "damar ", "sekarang ", "langsung "],
        ) else {
            break;
        };
        head = rest.trim_start();
    }
    if head.is_empty() {
        return None;
    }
    if let Some(rest) = strip_any_prefix(
        head,
        &["buka aplikasi ", "jalankan aplikasi ", "jalankan ", "buka ", "start "],
    ) {
        let app = rest.trim().trim_matches(['.', '!', '?']).to_ascii_lowercase();
        let exe = match app.as_str() {
            "notepad" | "notepad windows" | "catatan" | "notes" | "aplikasi catatan" => "notepad.exe",
            "kalkulator" | "calculator" | "calc" => "calc.exe",
            "paint" | "mspaint" | "aplikasi paint" => "mspaint.exe",
            "explorer" | "file explorer" | "penjelajah berkas" | "folder" => "explorer.exe",
            _ => return None,
        };
        return Some(DesktopOp::Launch(exe));
    }
    if let Some(rest) = strip_any_prefix(
        head,
        &["klik kanan tombol ", "klik kanan pada ", "klik kanan "],
    ) {
        let target = rest.trim();
        if target.is_empty() || target.chars().count() > 200 {
            return None;
        }
        return Some(DesktopOp::Cu(
            json!({"kind":"ground_click","name":target,"button":"right"}),
        ));
    }
    if let Some(rest) = strip_any_prefix(
        head,
        &["klik tombol ", "klik pada ", "klik ", "click ", "pilih tombol "],
    ) {
        let target = rest.trim();
        if target.is_empty() || target.chars().count() > 200 {
            return None;
        }
        return Some(DesktopOp::Cu(
            json!({"kind":"ground_click","name":target,"button":"left"}),
        ));
    }
    if let Some(rest) = strip_any_prefix(head, &["ketik ", "tulis ", "type "]) {
        let text = rest.trim_start();
        if text.is_empty() || text.chars().count() > 2000 {
            return None;
        }
        return Some(DesktopOp::Cu(json!({"kind":"type","text":text})));
    }
    if let Some(rest) = strip_any_prefix(head, &["tekan tombol ", "pencet tombol "]) {
        let target = rest.trim();
        if target.is_empty() || target.chars().count() > 200 {
            return None;
        }
        return Some(DesktopOp::Cu(
            json!({"kind":"ground_click","name":target,"button":"left"}),
        ));
    }
    if let Some(rest) = strip_any_prefix(head, &["tekan ", "pencet ", "press "]) {
        let key = voice_key(rest)?;
        return Some(DesktopOp::Cu(json!({"kind":"key","key":key})));
    }
    let norm = normalize(head);
    if matches!(
        norm.as_str(),
        "tutup jendela" | "tutup aplikasi" | "tutup ini"
    ) {
        return Some(DesktopOp::Cu(json!({"kind":"key","key":"Alt+F4"})));
    }
    None
}

pub(super) fn desktop_plan(text: &str) -> Option<Vec<DesktopOp>> {
    if text.trim().is_empty() || text.chars().count() > 2000 {
        return None;
    }
    let clauses = desktop_clauses(text)?;
    let mut ops = Vec::new();
    for clause in clauses {
        ops.push(desktop_clause(clause)?);
    }
    if ops.is_empty()
        || ops
            .iter()
            .filter(|o| matches!(o, DesktopOp::Cu(_)))
            .count()
            > 50
    {
        return None;
    }
    Some(ops)
}

fn desktop_op_label(op: &DesktopOp) -> String {
    match op {
        DesktopOp::Launch(exe) => match *exe {
            "notepad.exe" => "membuka Notepad".to_string(),
            "calc.exe" => "membuka Kalkulator".to_string(),
            "mspaint.exe" => "membuka Paint".to_string(),
            "explorer.exe" => "membuka File Explorer".to_string(),
            other => format!("membuka {other}"),
        },
        DesktopOp::Cu(a) => match a["kind"].as_str().unwrap_or("") {
            "ground_click" => format!("mengklik {}", a["name"].as_str().unwrap_or("")),
            "type" => {
                let text = a["text"].as_str().unwrap_or("");
                let brief: String = text.chars().take(40).collect();
                format!(
                    "mengetik \"{}\"{}",
                    brief,
                    if text.chars().count() > 40 { "..." } else { "" }
                )
            }
            "key" => format!("menekan {}", a["key"].as_str().unwrap_or("")),
            _ => "menjalankan aksi".to_string(),
        },
    }
}

fn desktop_launch(exe: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::process::Stdio;
        let before = win_cu::foreground();
        std::process::Command::new(exe)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "APP_LAUNCH_FAILED".to_string())?;
        // Wait until the newly launched window takes focus so following
        // type/key steps cannot land in the previous application.
        let start = std::time::Instant::now();
        let mut stable = 0u32;
        while start.elapsed() < Duration::from_millis(2200) {
            thread::sleep(Duration::from_millis(40));
            let now = win_cu::foreground();
            if now != before {
                stable += 1;
                if stable >= 2 {
                    break;
                }
            } else {
                stable = 0;
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = exe;
        Err("APP_LAUNCH_UNSUPPORTED".into())
    }
}

fn launch_authorized(mode: &str) -> bool {
    // Launching an app in one voice turn skips the approval card only under the
    // two ordinary modes. "tanya" asks for every consequential step and
    // "read-only" never launches; both fall through to the agent loop card.
    matches!(authority_mode_of(mode), "nonaktif" | "mandat")
}

fn desktop_fast(
    t: &Ticket,
    text: &str,
    sink: Option<&TurnEventSink>,
) -> Option<Result<Value, String>> {
    let ops = desktop_plan(text)?;
    let actions: Vec<Value> = ops
        .iter()
        .filter_map(|o| match o {
            DesktopOp::Cu(a) => Some(a.clone()),
            _ => None,
        })
        .collect();
    let authorized = if actions.is_empty() {
        launch_authorized(authority_mode())
    } else {
        let args = json!({"actions": actions, "dryRun": false});
        matches!(
            authority_gate_decision(authority_mode(), "computer_use_act", &args),
            AuthorityGateDecision::Allow | AuthorityGateDecision::AllowApproved
        )
    };
    if !authorized {
        return None;
    }
    let started = std::time::Instant::now();
    emit_turn_event(sink, json!({"type":"phase","phase":"bertindak"}));
    emit_step_rich(
        sink,
        "voice-desktop",
        "Menjalankan perintah desktop",
        "running",
        &format!("{} langkah", ops.len()),
        None,
    );
    let mut outcomes: Vec<Value> = Vec::new();
    let mut done_labels: Vec<String> = Vec::new();
    let mut failure: Option<String> = None;
    let mut idx = 0usize;
    while idx < ops.len() && failure.is_none() {
        match &ops[idx] {
            DesktopOp::Launch(exe) => {
                match desktop_launch(exe) {
                    Ok(()) => done_labels.push(desktop_op_label(&ops[idx])),
                    Err(e) => failure = Some(e),
                }
                idx += 1;
            }
            DesktopOp::Cu(_) => {
                let mut batch = Vec::new();
                let mut labels = Vec::new();
                while idx < ops.len() {
                    if let DesktopOp::Cu(a) = &ops[idx] {
                        batch.push(a.clone());
                        labels.push(desktop_op_label(&ops[idx]));
                        idx += 1;
                    } else {
                        break;
                    }
                }
                let args = json!({"actions": batch, "dryRun": false});
                let outcome = execute_tool_approved("computer_use_act", &args, true);
                let ok = outcome["ok"] == true;
                if ok {
                    done_labels.extend(labels);
                } else {
                    let code = outcome["error"].as_str().unwrap_or("CU_FAILED");
                    let failed_step = outcome["result"]["steps"]
                        .as_array()
                        .and_then(|steps| steps.iter().find(|s| s["ok"] == false));
                    let step_err = failed_step
                        .and_then(|s| s["error"].as_str())
                        .unwrap_or("");
                    let step_kind = failed_step
                        .and_then(|s| s["kind"].as_str())
                        .unwrap_or("");
                    let step_name = failed_step
                        .and_then(|s| s["name"].as_str())
                        .unwrap_or("");
                    failure = Some(match (step_err.is_empty(), step_name.is_empty()) {
                        (false, false) => {
                            format!("{code}: {step_kind} {step_name} ({step_err})")
                        }
                        (false, true) => format!("{code} ({step_err})"),
                        (true, _) => code.to_string(),
                    });
                }
                outcomes.push(outcome);
            }
        }
    }
    let ok = failure.is_none();
    let summary = done_labels.join(", ");
    let answer = if ok {
        if summary.is_empty() {
            "Selesai.".to_string()
        } else {
            format!("Selesai: {summary}.")
        }
    } else {
        let err = failure.as_deref().unwrap_or("CU_FAILED");
        if summary.is_empty() {
            format!("Gagal: {err}. Saya berhenti dan tidak mengulang.")
        } else {
            format!("Selesai sebagian: {summary}. Gagal pada langkah berikutnya: {err}.")
        }
    };
    emit_step_rich(
        sink,
        "voice-desktop",
        if ok { "Perintah desktop selesai" } else { "Perintah desktop gagal" },
        if ok { "done" } else { "fail" },
        &answer,
        Some(started.elapsed().as_millis() as u64),
    );
    let mut out = local_reason::reply(answer);
    out["turnId"] = json!(t.id);
    out["provider"] = json!("voice-desktop");
    out["turnFailed"] = json!(!ok);
    out["voiceAction"] = json!({
        "ok": ok,
        "route": "desktop-fast",
        "error": failure,
        "outcomes": outcomes
    });
    Some(Ok(out))
}

pub(super) fn run(channel: &str, text: &str, v: &Value) -> Result<Value, String> {
    run_with_sink(channel, text, v, None)
}

pub(super) fn run_with_sink(channel: &str, text: &str, v: &Value,
                             sink: Option<TurnEventSink>) -> Result<Value, String> {
    if !recall::owner_channel(channel) || text.trim().is_empty() || text.len() > 32000 {
        return Err("INVALID_VOICE_TURN".into());
    }
    let t = Ticket {
        id: v["id"].as_str().unwrap_or("").into(),
        at: v["capturedAt"].as_u64().unwrap_or_default(),
        organs: explicit_organs(text),
    };
    queue().begin(&t, now_ms())?;
    ACTIVE.with(|a| *a.borrow_mut() = Some(t.clone()));
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            ACTIVE.with(|a| *a.borrow_mut() = None);
        }
    }
    let _reset = Reset;
    let out = if social_ambiguous(text) {
        // Ambiguous social transcript: ask, never click.
        let mut out = local_reason::reply("Perintah itu terdengar seperti aksi sosial seperti like atau subscribe, tetapi tidak jelas. Saya tidak menekan apa pun. Ulangi dengan jelas, misalnya klik tombol like video ini, atau sebutkan perintah yang sebenarnya.".into());
        out["turnId"] = json!(t.id);
        out["provider"] = json!("voice-guard");
        out["voiceAction"] = json!({"ok":false,"code":"SOCIAL_ACTION_AMBIGUOUS","clicked":false});
        Ok(out)
    } else if let Some((action, q)) = command(text) {
        emit_turn_event(sink.as_ref(), json!({"type":"phase","phase":"bertindak"}));
        direct(&t, action, &q)
    } else if let Some(result) = desktop_fast(&t, text, sink.as_ref()) {
        result
    } else {
        chat_turn_stream(channel, text, sink)
    }?;
    Ok(normalize_turn(out))
}


pub(super) fn speech_summary(raw: &str) -> String {
    fn clean_sentence(input: &str) -> String {
        let mut t = input.trim().trim_matches('*').trim().to_string();
        for (from, to) in [
            ("damar_control", "kontrol internal Damar"),
            ("damar_inspect", "pemeriksaan internal Damar"),
            ("damar_find", "pencarian kemampuan Damar"),
            ("damar_ui", "operasi tampilan Damar"),
            ("organ_open", "membuka organ"),
            ("organ_status", "status organ"),
            ("mata_dewa_query", "data Mata Dewa"),
            ("browser_act", "aksi browser"),
            ("browser_open", "membuka browser"),
            ("computer_use_act", "operasi komputer"),
            ("computer_use_observe", "pengamatan layar"),
            ("workspace_shell", "perintah sistem"),
            ("receipt.verified = true", "hasilnya terverifikasi"),
            ("receipt.verified=true", "hasilnya terverifikasi"),
            ("ui_verified: true", "tampilannya terverifikasi"),
            ("ui_verified=true", "tampilannya terverifikasi"),
            ("launch_requested", "perintah membuka tampilan"),
            ("acknowledgement renderer", "konfirmasi tampilan"),
            ("acknowledgement", "konfirmasi"),
            ("ui_verified true", "tampilannya terverifikasi"),
            ("ui_verified", "verifikasi tampilan"),
            ("port 29623", "port lokal Core"),
            ("127.0.0.1:29623", "Core lokal"),
            ("127.0.0.1:5199", "globe Mata Dewa lokal"),
        ] {
            t = t.replace(from, to);
        }
        t = t.replace('`', "").replace("**", "").replace("__", "");
        while let Some(start) = t.find("http://").or_else(|| t.find("https://")) {
            let tail = &t[start..];
            let end = tail.find(char::is_whitespace).map(|i| start + i).unwrap_or(t.len());
            t.replace_range(start..end, "tautan di layar");
        }
        t.split_whitespace().collect::<Vec<_>>().join(" ")
    }
    let mut lines: Vec<String> = Vec::new();
    let mut fenced = false;
    for line in raw.lines() {
        let t = line.trim().trim_matches('*').trim();
        if t.starts_with("```") { fenced = !fenced; continue; }
        if fenced || t.is_empty() { continue; }
        let low = t.to_lowercase();
        if low.starts_with("catatan werkudara") || low.starts_with("werkudara")
            || low.starts_with("catatan verifikasi") || low.starts_with("toolcalls")
            || low.starts_with("tool output") || low.starts_with("aksi dan hasil verifikasi")
            || low.starts_with("pemeriksaan setelah aksi") || low.starts_with("hasil pemeriksaan")
            || t.starts_with('|')
            || t.starts_with('{') || t.starts_with('[') || t.starts_with('#') {
            continue;
        }
        for part in t.split(". ") {
            let part = part.trim().trim_end_matches('.');
            let plow = part.to_lowercase();
            if plow.starts_with("damar_") || plow.starts_with("organ_") || plow.starts_with("browser_")
                || plow.starts_with("computer_use") || plow.starts_with("workspace_")
                || plow.starts_with("receipt") || plow.starts_with("ui_verified")
                || plow.starts_with("launch_requested") { continue; }
            let clean = clean_sentence(part.trim_start_matches(['-', '*', '•', ' ']).trim());
            if clean.chars().count() >= 4 { lines.push(clean); }
        }
    }
    if lines.len() > 2 && lines[0].chars().count() <= 90
        && !lines[0].ends_with(['.', '!', '?']) {
        lines.remove(0);
    }
    let joined = lines.iter().map(|l| if l.ends_with(['.', '!', '?']) { l.clone() } else { format!("{l}.") }).collect::<Vec<_>>().join(" ");
    let mut sentences: Vec<String> = Vec::new();
    let mut cur = String::new();
    for ch in joined.chars() {
        cur.push(ch);
        if matches!(ch, '.' | '!' | '?') {
            let t = cur.trim().to_string();
            if t.chars().count() >= 4 { sentences.push(t); }
            cur.clear();
        }
    }
    if cur.trim().chars().count() >= 4 { sentences.push(cur.trim().to_string()); }
    let score = |s: &str| -> i32 {
        let low = s.to_lowercase();
        let mut n = 0;
        for word in ["sudah", "berhasil", "gagal", "belum", "karena", "jadi", "artinya",
                     "perlu", "berikutnya", "status", "aktif", "terhubung", "terverifikasi",
                     "tidak", "bisa", "hasil", "sekarang", "selesai"] {
            if low.contains(word) { n += 2; }
        }
        if s.contains('_') { n -= 4; }
        if ["activecard","modulekey","modulesrc","orbhidden","stageactive","ack"].iter().any(|k| low.contains(k)) { n -= 12; }
        if s.contains('=') { n -= 3; }
        if s.contains('{') || s.contains('[') { n -= 5; }
        if s.chars().filter(|c| c.is_ascii_digit()).count() > 18 { n -= 3; }
        if s.chars().count() > 220 { n -= 2; }
        n
    };
    let mut indexed: Vec<(usize, String)> = sentences.into_iter().enumerate().collect();
    indexed.sort_by_key(|(i, s)| (std::cmp::Reverse(score(s)), *i));
    let mut chosen: Vec<(usize, String)> = Vec::new();
    let mut total = 0usize;
    for item in indexed {
        if chosen.len() >= 4 { break; }
        let len = item.1.chars().count();
        if !chosen.is_empty() && total + len > 430 { continue; }
        total += len + usize::from(!chosen.is_empty());
        chosen.push(item);
        if total >= 260 && chosen.len() >= 2 { break; }
    }
    chosen.sort_by_key(|(i, _)| *i);
    let mut brief = chosen.into_iter().map(|(_, s)| s).collect::<Vec<_>>().join(" ");
    if brief.is_empty() { return "Detailnya ada di layar, dan belum ada ringkasan lisan yang cukup jelas.".into(); }
    if brief.chars().count() < 70 && raw.chars().count() > brief.chars().count() + 80 {
        brief.push_str(" Detail lengkapnya ada di layar.");
    }
    if brief.chars().count() <= 460 { return brief; }
    let cut: String = brief.chars().take(420).collect();
    let cut = cut.rsplit_once(' ').map(|(a, _)| a).unwrap_or(&cut).trim();
    format!("{cut}. Detailnya ada di layar.")
}

pub(super) fn normalize_turn(mut out: Value) -> Value {
    let answer = out["answer"].as_str().unwrap_or_default().to_string();
    let speech = out["speech"].as_str().unwrap_or_default().trim().to_string();
    out["speech"] = json!(if speech.is_empty() { speech_summary(&answer) } else { speech_summary(&speech) });
    if out.get("werkudara").is_none() { out["werkudara"] = Value::Null; }
    out
}

pub(super) fn contradiction(
    request: &str,
    answer: &str,
    steps: &[Value],
    audit: &Value,
) -> Option<&'static str> {
    let intent = command(request).map(|(action, _)| action);
    if let Some(wanted @ ("browser" | "matadewa")) = intent {
        if let Some(actual) = steps
            .iter()
            .rev()
            .find(|v| v["name"] == "organ_open" && v["result"]["ok"] == true)
            .and_then(|v| v["args"]["organ"].as_str())
        {
            if normalize(actual).replace(' ', "") != wanted {
                return Some("Organ yang dibuka berbeda dari permintaan Anda. Saya perlu memastikan tujuan yang benar.");
            }
        }
    }
    let lower = answer.to_lowercase();
    if [
        "belum",
        "tidak berhasil",
        "gagal",
        "tidak bisa",
        "tidak dapat",
        "belum selesai",
    ]
    .iter()
    .any(|s| lower.contains(s))
    {
        return None;
    }
    let claimed = [
        "sudah saya",
        "telah saya",
        "berhasil",
        "sudah dibuka",
        "sudah diputar",
        "tugas selesai",
        "sudah selesai",
        "beres",
    ]
    .iter()
    .any(|s| lower.contains(s));
    if claimed && audit["guard"]["flagged"].as_u64().unwrap_or_default() > 0
        && !steps.iter().any(|s| s["result"]["_scaffold"]["verified"] == true
            || s["result"]["result"]["verified"] == true
            || s["result"]["result"]["ui_verified"] == true) {
        return Some("Saya perlu mengoreksi klaim tentang kondisi internal. Data yang tersedia belum mendukungnya.");
    }
    let action_request = ["buka", "putar", "klik", "toggle", "hapus", "simpan", "tutup", "kirim", "buat"]
        .iter().any(|v| normalize(request).split(' ').any(|w| w == *v));
    if claimed && steps.is_empty() && action_request {
        return Some("Saya belum bisa memastikan tindakan tadi berhasil. Tidak ada bukti alat yang mendukung klaim tersebut.");
    }
    if claimed
        && ((intent.is_some() && steps.is_empty())
            || steps.iter().any(|s| {
                s["result"]["ok"] == false
                    || s["result"]["_scaffold"]["verified"] == false
                    || s["result"]["result"]["ui_verified"] == false
                    || s["result"]["result"]["receipt"]["verified"] == false
                    || s["result"]["result"]["verified"] == false
            })
            || (audit["outcome"] == "check_failed"
                && !steps
                    .last()
                    .is_some_and(|s| s["result"]["_scaffold"]["verified"] == true)))
    {
        return Some("Saya belum bisa memastikan tindakan tadi berhasil. Hasil pemeriksaan tidak mendukung klaim tersebut.");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn social_guard() {
        assert!(social_ambiguous("Damar, Like and Follow, Video"));
        assert!(!social_ambiguous("Damar, naikkan volume video"));
        assert!(!social_ambiguous("Damar, klik tombol like video ini"));
        assert!(social_explicit("Damar, klik tombol like video ini"));
        assert!(!social_explicit("like and follow video"));
    }
    #[test]
    fn direct_commands() {
        for (text, k) in [
            ("Dam, skip iklan!", "skip"),
            ("Mar scroll ke bawah", "down"),
            ("cari kucing di YouTube", "search"),
            ("buka browser", "browser"),
            ("putar lagu contoh di youtube", "search-play"),
            ("Batal.", "cancel"),
        ] {
            assert_eq!(command(text).unwrap().0, k);
        }
        for s in [
            "jangan buka youtube",
            "istri saya cari di youtube tadi",
            "kalau ada iklan jangan skip",
            "audit diri kamu",
        ] {
            assert!(command(s).is_none());
        }
        let repeated = command("Damar putar lagu Denny Caknan di YouTube Damar putar lagu Denny Caknan di YouTube Damar putar lagu Denny Caknan di YouTube").unwrap();
        assert_eq!(repeated.0, "search-play");
        assert_eq!(repeated.1, "denny caknan");
        assert_eq!(command("Damar puter lagu Denny Caknan YouTube").unwrap().1, "denny caknan");
        assert_eq!(command("Damar, Skipiklannya").unwrap().0, "skip");
        assert_eq!(command("Damar Lewatiklan").unwrap().0, "skip");
        assert_eq!(command("Damar lewat iklan").unwrap().0, "skip");
        assert!(greeting("Halo, Dam!"));
        assert!(!greeting("Halo Dam, cek waktu"));
    }
    #[test]
    fn deadlines() {
        let mut q = Queue::default();
        let a = Ticket {
            id: "voice-a".into(),
            at: 10,
                organs: Vec::new(),
        };
        let b = Ticket {
            id: "voice-b".into(),
            at: 20,
                organs: Vec::new(),
        };
        q.begin(&a, 11).unwrap();
        assert!(q.valid(&a, 8011));
        assert!(!q.valid(&a, 180011));
        q.begin(&b, 21).unwrap();
        assert!(!q.valid(&a, 22));
        assert!(q.begin(&a, 23).is_err());
        q.cancel(&b.id, 25);
        assert!(!q.valid(&b, 26));
        let c = Ticket {
            id: "voice-c".into(),
            at: 30,
                organs: Vec::new(),
        };
        q.cancel(&c.id, 31);
        assert!(q.begin(&c, 32).is_err());
        assert!(q
            .begin(
                &Ticket {
                    id: "voice-d".into(),
                    at: 33,
                    organs: Vec::new(),
                },
                40000
            )
            .is_err());
    }
    #[test]
    fn speech_summary_explains_without_title_or_werkudara() {
        let s = speech_summary("Status Damar\nCore normal dan organ terhubung. Model aktif dan tool siap dipakai. Authority nonaktif untuk langkah biasa.\nCatatan Werkudara: abaikan.");
        assert!(s.starts_with("Core normal"));
        assert!(s.contains("Authority"));
        assert!(!s.contains("Werkudara"));
        let tech = speech_summary("Hasil teknis\ndamar_control presence.mode = presence: ok, receipt.verified = true. Mode Presence sudah aktif dan tampilannya terverifikasi. Langkah biasa berjalan tanpa kartu izin. Berikutnya owner bisa memberi perintah suara lagi.");
        assert!(!tech.contains("damar_control"));
        assert!(tech.contains("Mode Presence sudah aktif"));
        assert!(tech.chars().count() >= 100);
        assert!(s.chars().count() <= 460);
        let out = normalize_turn(json!({"answer":"Siap. Tugas selesai.","speech":""}));
        assert_eq!(out["speech"], "Siap. Tugas selesai.");
        assert!(out["werkudara"].is_null());
    }
    #[test]
    fn review_only_on_conflict() {
        let bad = json!({"outcome":"check_failed"});
        assert!(contradiction("halo", "Halo!", &[], &bad).is_none());
        assert!(contradiction("buka browser", "Saya belum berhasil.", &[], &bad).is_none());
        assert!(contradiction("buka browser", "Berhasil dibuka.", &[], &bad).is_some());
        assert!(contradiction("tolong buka kartu zzz", "Berhasil, sudah saya buka.", &[], &Value::Null).is_some());
        assert!(contradiction("apa kabar", "Baik, sudah selesai istirahat.", &[], &Value::Null).is_none());
        assert!(contradiction(
            "buka browser",
            "Baik.",
            &[json!({"name":"organ_open","args":{"organ":"matadewa"},"result":{"ok":true}})],
            &Value::Null
        )
        .is_some());
    }
    #[test]
    fn desktop_voice_plan_batches_common_orders() {
        let plan = desktop_plan("Damar, tolong buka notepad lalu ketik Halo Dunia lalu tekan enter").unwrap();
        assert_eq!(
            plan,
            vec![
                DesktopOp::Launch("notepad.exe"),
                DesktopOp::Cu(json!({"kind":"type","text":"Halo Dunia"})),
                DesktopOp::Cu(json!({"kind":"key","key":"enter"})),
            ]
        );
        assert_eq!(
            desktop_plan("klik Simpan").unwrap(),
            vec![DesktopOp::Cu(json!({"kind":"ground_click","name":"Simpan","button":"left"}))]
        );
        assert_eq!(
            desktop_plan("klik kanan Recycle Bin").unwrap(),
            vec![DesktopOp::Cu(json!({"kind":"ground_click","name":"Recycle Bin","button":"right"}))]
        );
        assert_eq!(
            desktop_plan("tekan tombol Simpan").unwrap(),
            vec![DesktopOp::Cu(json!({"kind":"ground_click","name":"Simpan","button":"left"}))]
        );
        assert_eq!(
            desktop_plan("tekan Ctrl S").unwrap(),
            vec![DesktopOp::Cu(json!({"kind":"key","key":"Control+s"}))]
        );
        assert_eq!(
            desktop_plan("tekan alt+f4").unwrap(),
            vec![DesktopOp::Cu(json!({"kind":"key","key":"Alt+f4"}))]
        );
        assert_eq!(
            desktop_plan("tekan f5").unwrap(),
            vec![DesktopOp::Cu(json!({"kind":"key","key":"f5"}))]
        );
        assert_eq!(
            desktop_plan("tutup jendela").unwrap(),
            vec![DesktopOp::Cu(json!({"kind":"key","key":"Alt+F4"}))]
        );
        assert_eq!(
            desktop_plan("buka kalkulator lalu tekan sama dengan").is_none(),
            true
        );
    }
    #[test]
    fn launch_only_fast_lane_needs_ordinary_authority() {
        assert!(launch_authorized("nonaktif"));
        assert!(launch_authorized("mandat"));
        assert!(!launch_authorized("tanya"));
        assert!(!launch_authorized("read-only"));
    }
    #[test]
    fn desktop_voice_plan_declines_when_ambiguous_or_unsupported() {
        for text in [
            "halo damar",
            "buka browser",
            "buka notepad lalu",
            "klik ",
            "ketik ",
            "tekan tombol",
            "tekan spacebar yang tidak dikenal",
            "tolong jelaskan kenapa komputer lambat",
            "klik A lalu entah apa",
        ] {
            assert!(desktop_plan(text).is_none(), "{text} must fall through to the agent loop");
        }
    }
}

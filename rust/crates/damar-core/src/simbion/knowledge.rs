//! S9: personal knowledge graph over the HostGraph timeline + local recall,
//! with nightly "dreaming" consolidation.
//!
//! The HostGraph stores the current nodes and appends durable `events`
//! (node.appeared for files/apps/startup, procedure.saved/replayed, action).
//! This module answers natural questions such as "minggu lalu di folder X"
//! from those events/nodes plus recall memories, and writes a consolidated
//! dream report once per day under `data_dir/simbion-v2/dreams/`.
use super::*;

const DAY_MS: i64 = 86_400_000;
const MAX_DREAMS: usize = 30;

fn dreams_dir() -> PathBuf {
    data_dir().join("simbion-v2").join("dreams")
}

fn latest_path() -> PathBuf {
    dreams_dir().join("latest.json")
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Parse the UTC timestamp written by `recall.py` (`YYYY-MM-DD HH:MM:SS`).
fn parse_utc_time(s: &str) -> Option<i64> {
    if s.len() != 19 || !s.is_ascii() {
        return None;
    }
    let mut it = s.split(['-', ' ', ':']);
    let y: i64 = it.next()?.parse().ok()?;
    let mo: i64 = it.next()?.parse().ok()?;
    let d: i64 = it.next()?.parse().ok()?;
    let h: i64 = it.next()?.parse().ok()?;
    let mi: i64 = it.next()?.parse().ok()?;
    let se: i64 = it.next()?.parse().ok()?;
    if !(1..=9999).contains(&y)
        || !(1..=12).contains(&mo)
        || !(1..=31).contains(&d)
        || !(0..24).contains(&h)
        || !(0..60).contains(&mi)
        || !(0..60).contains(&se)
        || format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{se:02}") != s
    {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    (civil_from_days(days) == (y, mo, d)).then_some((days * 86400 + h * 3600 + mi * 60 + se) * 1000)
}

/// Parse a time expression from a free-form query into `[from_ms, to_ms]`.
/// "minggu lalu" is the rolling last 7 days, "kemarin" the previous 24h.
pub(crate) fn parse_window(text: &str, now: i64) -> (i64, i64, String) {
    let lower = text.to_ascii_lowercase();
    // Explicit date YYYY-MM-DD is a UTC day window.
    let bytes: Vec<char> = lower.chars().collect();
    for i in 0..bytes.len().saturating_sub(9) {
        let slice: String = bytes[i..i + 10].iter().collect();
        let shape = slice.chars().enumerate().all(|(idx, c)| match idx {
            4 | 7 => c == '-',
            _ => c.is_ascii_digit(),
        });
        let boundary = (i == 0 || !bytes[i - 1].is_ascii_digit())
            && (i + 10 >= bytes.len() || !bytes[i + 10].is_ascii_digit());
        if shape && boundary {
            let parts: Vec<i64> = slice.split('-').filter_map(|p| p.parse().ok()).collect();
            if parts.len() == 3 {
                let from = days_from_civil(parts[0], parts[1], parts[2]) * DAY_MS;
                return (from, from + DAY_MS - 1, slice);
            }
        }
    }
    if lower.contains("tahun lalu") || lower.contains("last year") {
        let (year, _, _) = civil_from_days(now.div_euclid(DAY_MS));
        return (
            days_from_civil(year - 1, 1, 1) * DAY_MS,
            days_from_civil(year, 1, 1) * DAY_MS - 1,
            "tahun lalu".into(),
        );
    }
    if lower.contains("kemarin") || lower.contains("yesterday") {
        let day = now.div_euclid(DAY_MS) * DAY_MS;
        return (day - DAY_MS, day - 1, "kemarin (UTC)".into());
    }
    if lower.contains("minggu lalu")
        || lower.contains("pekan lalu")
        || lower.contains("last week")
        || lower.contains("seminggu terakhir")
        || lower.contains("7 hari terakhir")
        || lower.contains("last 7 days")
    {
        return (
            now - 7 * DAY_MS,
            now,
            "minggu lalu (7 hari terakhir)".into(),
        );
    }
    if lower.contains("bulan lalu") || lower.contains("last month") {
        return (
            now - 30 * DAY_MS,
            now,
            "bulan lalu (30 hari terakhir)".into(),
        );
    }
    if lower.contains("hari ini") || lower.contains("today") {
        return (now - DAY_MS, now, "hari ini (24 jam terakhir)".into());
    }
    if lower.contains("tadi") || lower.contains("barusan") || lower.contains("just now") {
        return (now - 3_600_000, now, "tadi (1 jam terakhir)".into());
    }
    // "N hari/minggu/bulan/jam lalu|terakhir|ago"
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    for (i, tok) in tokens.iter().enumerate() {
        let Some(n) = tok.parse::<i64>().ok().filter(|n| (1..=3650).contains(n)) else {
            continue;
        };
        let Some(unit) = tokens.get(i + 1).copied() else {
            continue;
        };
        let ms = match unit {
            "jam" | "hour" | "hours" | "h" => n * 3_600_000,
            "hari" | "day" | "days" => n * DAY_MS,
            "minggu" | "pekan" | "week" | "weeks" => n * 7 * DAY_MS,
            "bulan" | "month" | "months" => n * 30 * DAY_MS,
            _ => continue,
        };
        let tail = tokens[i + 2..].join(" ");
        if tail.contains("lalu")
            || tail.contains("ago")
            || tail.contains("terakhir")
            || tail.contains("last")
            || lower.contains("lalu")
            || lower.contains("ago")
        {
            return (now - ms, now, format!("{n} {unit} lalu"));
        }
    }
    (now - 7 * DAY_MS, now, "7 hari terakhir".into())
}

/// Extract a folder (or explicit drive path) from a free-form query.
pub(crate) fn parse_folder(text: &str) -> Option<String> {
    let chars: Vec<char> = text.chars().collect();
    for i in 0..chars.len().saturating_sub(2) {
        let c = chars[i];
        if c.is_ascii_alphabetic()
            && chars[i + 1] == ':'
            && (chars[i + 2] == '\\' || chars[i + 2] == '/')
        {
            let prev_ok =
                i == 0 || matches!(chars[i - 1], ' ' | '\t' | '"' | '\'' | '(' | '[' | '`');
            if !prev_ok {
                continue;
            }
            let mut end = i;
            while end < chars.len()
                && !matches!(
                    chars[end],
                    ' ' | '\t' | '\n' | '\r' | '"' | '\'' | ')' | ']' | ',' | ';'
                )
            {
                end += 1;
            }
            let mut p: String = chars[i..end].iter().collect();
            while p.ends_with(['.', '?', '!', ',', ';', ':']) {
                p.pop();
            }
            if p.len() >= 3 {
                return Some(p.replace('/', "\\").to_ascii_lowercase());
            }
        }
    }
    let lower = text.to_ascii_lowercase();
    for marker in ["folder ", "direktori ", "directory ", "dir "] {
        if let Some(idx) = lower.find(marker) {
            let rest = text[idx + marker.len()..].trim();
            if rest.is_empty() {
                continue;
            }
            let first = rest.chars().next().unwrap_or(' ');
            let mut token = if first == '"' || first == '\'' {
                rest[1..].split(first).next().unwrap_or("").to_string()
            } else {
                rest.split_whitespace().next().unwrap_or("").to_string()
            };
            token = token
                .trim_matches(|c: char| matches!(c, '"' | '\'' | '.' | ',' | '?' | '!'))
                .to_string();
            let l = token.to_ascii_lowercase();
            if !l.is_empty()
                && !matches!(
                    l.as_str(),
                    "yang"
                        | "itu"
                        | "di"
                        | "ke"
                        | "dari"
                        | "lalu"
                        | "terakhir"
                        | "kemarin"
                        | "hari"
                        | "minggu"
                        | "bulan"
                )
            {
                return Some(l.replace('/', "\\"));
            }
        }
    }
    None
}

fn matches_recall(hit: &Value, from: i64, to: i64, folder: Option<&str>) -> bool {
    let Some(time) = hit["time"].as_str().and_then(parse_utc_time) else {
        return false;
    };
    if !(from..=to).contains(&time) {
        return false;
    }
    let text = hit["text"].as_str().unwrap_or("");
    if !super::taint::hits(text).is_empty() {
        return false;
    }
    folder.is_none_or(|name| matches_folder(text, name))
}
fn matches_folder(text: &str, name: &str) -> bool {
    let normalized = text.to_ascii_lowercase().replace('/', "\\");
    normalized.match_indices(name).any(|(pos, _)| {
        let edge = |c: char| !c.is_alphanumeric() && !matches!(c, '_' | '-' | '.');
        normalized[..pos].chars().next_back().is_none_or(edge)
            && normalized[pos + name.len()..]
                .chars()
                .next()
                .is_none_or(edge)
    })
}

fn query(a: &Value) -> Result<Value> {
    let text = a["text"]
        .as_str()
        .or_else(|| a["query"].as_str())
        .ok_or("QUERY_REQUIRED")?;
    let now = a["now_ms"].as_i64().unwrap_or_else(|| now_ms() as i64);
    if !(0..=253402300799999).contains(&now) {
        return Err("INVALID_TIME".into());
    }
    let (from, to, window_label) = parse_window(text, now);
    let folder = parse_folder(text);
    let needle = folder.as_deref();

    let events: Vec<_> = hostgraph::events_between(from, to, needle, 500)
        .into_iter()
        .filter(|e| {
            needle.is_none_or(|n| {
                matches_folder(e["subject"].as_str().unwrap_or(""), n)
                    || matches_folder(&e["detail"].to_string(), n)
            })
        })
        .collect();
    // File nodes under the window (kind is the classified type, id is `file:`).
    let files: Vec<Value> = hostgraph::nodes_between(from, to, None, needle, 500)
        .into_iter()
        .filter(|v| needle.is_none_or(|n| matches_folder(v["id"].as_str().unwrap_or(""), n)))
        .filter(|n| {
            n["id"]
                .as_str()
                .map(|id| id.starts_with("file:"))
                .unwrap_or(false)
        })
        .collect();
    let procedures: Vec<Value> = hostgraph::procedures_between(from, to, 100)
        .into_iter()
        .filter(|p| match needle {
            Some(n) => matches_folder(&p.to_string(), n),
            None => true,
        })
        .collect();

    // Recall memories: always ask the local memory service; keep hits whose
    // timestamp and folder both satisfy the request.
    let mem_query = folder.clone().unwrap_or_else(|| text.to_string());
    let memories: Vec<Value> =
        crate::recall::request(&data_dir(), json!({"op": "search", "text": mem_query}))
            .ok()
            .and_then(|v| v["hits"].as_array().cloned())
            .unwrap_or_default()
            .into_iter()
            .filter(|h| matches_recall(h, from, to, needle))
            .collect();

    let evidence_count = events.len() + files.len() + procedures.len() + memories.len();
    let folder_label = folder
        .as_ref()
        .map(|f| format!(" di folder {f}"))
        .unwrap_or_default();
    let mut lines: Vec<String> = Vec::new();
    for ev in events.iter().take(20) {
        lines.push(format!(
            "{} {} {}",
            fmt_time(ev["at_ms"].as_i64().unwrap_or(0)),
            ev["kind"].as_str().unwrap_or("event"),
            ev["subject"].as_str().unwrap_or("")
        ));
    }
    for f in files.iter().take(20) {
        lines.push(format!(
            "{} berkas {}",
            fmt_time(f["seen_ms"].as_i64().unwrap_or(0)),
            f["id"].as_str().unwrap_or("")
        ));
    }
    for p in procedures.iter().take(10) {
        lines.push(format!(
            "{} prosedur {} ({})",
            fmt_time(p["last_ok_ms"].as_i64().unwrap_or(0)),
            p["id"].as_str().unwrap_or(""),
            p["goal"].as_str().unwrap_or("")
        ));
    }
    for m in memories.iter().take(10) {
        lines.push(format!(
            "{} ingatan [{}] {}",
            m["time"].as_str().unwrap_or("-"),
            m["kind"].as_str().unwrap_or(""),
            m["text"].as_str().unwrap_or("")
        ));
    }
    let answer = if evidence_count == 0 {
        format!(
            "Tidak ada catatan aktivitas untuk {window_label}{folder_label} di HostGraph maupun ingatan lokal."
        )
    } else {
        let mut out =
            format!(
            "Untuk {window_label}{folder_label}: {} aktivitas, {} berkas, {} prosedur, {} ingatan.",
            events.len(), files.len(), procedures.len(), memories.len()
        );
        for line in lines.iter().take(15) {
            out.push_str("\n- ");
            out.push_str(line);
        }
        if lines.len() > 15 {
            out.push_str(&format!("\n- (+{} baris lain)", lines.len() - 15));
        }
        out
    };
    Ok(json!({
        "query": text,
        "window": {"from_ms": from, "to_ms": to, "label": window_label},
        "folder": folder,
        "answer": answer,
        "events": events,
        "files": files,
        "procedures": procedures,
        "memories": memories,
        "evidence_count": evidence_count,
        "grounded": true,
        "verified": true,
        "source": "hostgraph+recall",
    }))
}

fn fmt_time(ms: i64) -> String {
    // Compact UTC time without extra dependencies: days + HH:MM:SS.
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn dream(a: &Value) -> Result<Value> {
    let now = a["at_ms"].as_i64().unwrap_or_else(|| now_ms() as i64);
    if !(0..=now_ms() as i64).contains(&now) {
        return Err("INVALID_TIME".into());
    }
    let window_ms = a["window_ms"]
        .as_i64()
        .unwrap_or(DAY_MS)
        .clamp(600_000, 90 * DAY_MS);
    let from = now - window_ms;
    let events = hostgraph::events_between(from, now, None, 2000);
    let files: Vec<Value> = hostgraph::nodes_between(from, now, None, None, 1000)
        .into_iter()
        .filter(|n| {
            n["id"]
                .as_str()
                .map(|id| id.starts_with("file:"))
                .unwrap_or(false)
        })
        .collect();
    let procs = hostgraph::procedures_between(from, now, 200);

    // Aggregate folders (parent directory of every touched file path).
    let mut folders: BTreeMap<String, usize> = BTreeMap::new();
    for f in &files {
        let id = f["id"].as_str().unwrap_or("");
        let path = id.strip_prefix("file:").unwrap_or(id);
        let parent = path
            .rsplit_once(['\\', '/'])
            .map(|(p, _)| p.to_string())
            .unwrap_or_else(|| path.to_string());
        *folders.entry(parent).or_insert(0) += 1;
    }
    let mut apps: BTreeMap<String, usize> = BTreeMap::new();
    for ev in &events {
        if ev["kind"].as_str() == Some("node.appeared") {
            if let Some(k) = ev["detail"]["kind"].as_str() {
                if k == "app" {
                    *apps
                        .entry(ev["subject"].as_str().unwrap_or("").to_string())
                        .or_insert(0) += 1;
                }
            }
        }
    }
    let top_folders: Vec<Value> = folders
        .iter()
        .rev()
        .take(10)
        .map(|(p, n)| json!({"path": p, "files": n}))
        .collect();
    let top_apps: Vec<Value> = apps
        .iter()
        .rev()
        .take(10)
        .map(|(p, n)| json!({"id": p, "events": n}))
        .collect();
    let summary = format!(
        "{} aktivitas, {} berkas baru, {} prosedur diputar ulang dalam {} jam terakhir.",
        events.len(),
        files.len(),
        procs.len(),
        window_ms / 3_600_000
    );

    let dir = dreams_dir();
    fs::create_dir_all(&dir).map_err(|_| "DREAM_DIR")?;
    let report = json!({
        "schema": 1,
        "kind": "damar-dream",
        "at_ms": now,
        "window_ms": window_ms,
        "from_ms": from,
        "to_ms": now,
        "events": events.len(),
        "files": files.len(),
        "procedures": procs.len(),
        "folders": top_folders,
        "apps": top_apps,
        "summary": summary,
        "event_kinds": event_kinds(&events),
    });
    let path = dir.join(format!("dream-{now}.json"));
    crate::atomic_write(&path, report.to_string().as_bytes())?;
    crate::atomic_write(&latest_path(), report.to_string().as_bytes())?;
    let _ = hostgraph::add_event_at(
        now,
        "dream",
        "dreaming",
        &json!({
            "events": events.len(), "files": files.len(),
            "procedures": procs.len(), "report": path.to_string_lossy()
        }),
    );

    // Best-effort consolidation into local recall memory.
    let mut memory_saved = false;
    let save_mem = a["save_memory"].as_bool().unwrap_or(true);
    if save_mem {
        let text = format!("Mimpi harian Damar: {summary}");
        let saved = crate::recall::request(
            &data_dir(),
            json!({"op": "save", "kind": "episodic", "auto": true, "text": text}),
        );
        memory_saved = matches!(saved, Ok(v) if v["id"].is_string());
    }

    // Retention: keep the newest MAX_DREAMS reports.
    if let Ok(rd) = fs::read_dir(&dir) {
        let mut names: Vec<String> = rd
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("dream-") && n.ends_with(".json"))
            .collect();
        names.sort();
        if names.len() > MAX_DREAMS {
            for name in &names[..names.len() - MAX_DREAMS] {
                let _ = fs::remove_file(dir.join(name));
            }
        }
    }
    Ok(json!({
        "verified": true,
        "persisted": path.is_file(),
        "path": path.to_string_lossy(),
        "latest": latest_path().to_string_lossy(),
        "summary": summary,
        "events": events.len(),
        "files": files.len(),
        "procedures": procs.len(),
        "folders": report["folders"].clone(),
        "apps": report["apps"].clone(),
        "memory_saved": memory_saved,
        "at_ms": now,
    }))
}

fn event_kinds(events: &[Value]) -> BTreeMap<String, usize> {
    let mut m = BTreeMap::new();
    for e in events {
        *m.entry(e["kind"].as_str().unwrap_or("unknown").to_string())
            .or_insert(0) += 1;
    }
    m
}

fn status() -> Value {
    let latest = crate::read_json_file(&latest_path());
    let count = fs::read_dir(dreams_dir())
        .map(|rd| {
            rd.flatten()
                .filter(|e| {
                    let n = e.file_name().to_string_lossy().to_string();
                    n.starts_with("dream-") && n.ends_with(".json")
                })
                .count()
        })
        .unwrap_or(0);
    json!({
        "schema": 1,
        "dir": dreams_dir().to_string_lossy(),
        "latest_file": latest_path().to_string_lossy(),
        "has_latest": latest_path().is_file(),
        "latest": if latest.is_null() { Value::Null } else { latest },
        "dreams": count,
        "events": hostgraph::summary()["events"],
        "verified": true,
    })
}

fn list(a: &Value) -> Result<Value> {
    let limit = a["limit"].as_u64().unwrap_or(20).clamp(1, 100) as usize;
    let mut rows: Vec<Value> = Vec::new();
    if let Ok(rd) = fs::read_dir(dreams_dir()) {
        let mut files: Vec<(i64, PathBuf)> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                let n = p
                    .file_name()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_default();
                n.starts_with("dream-") && n.ends_with(".json")
            })
            .map(|p| {
                let at = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .and_then(|n| {
                        n.trim_start_matches("dream-")
                            .trim_end_matches(".json")
                            .parse::<i64>()
                            .ok()
                    })
                    .unwrap_or(0);
                (at, p)
            })
            .collect();
        files.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
        for (at, p) in files.into_iter().take(limit) {
            let v = crate::read_json_file(&p);
            rows.push(json!({"at_ms": at, "path": p.to_string_lossy(),
                "summary": v["summary"], "events": v["events"], "files": v["files"]}));
        }
    }
    Ok(json!({"dreams": rows, "count": rows.len()}))
}

/// Nightly consolidation: run at most once per 24h when called by the host loop.
pub(crate) fn scheduled_dream() -> Option<Value> {
    let latest = crate::read_json_file(&latest_path());
    let last = latest["at_ms"].as_i64().unwrap_or(0);
    let now = now_ms() as i64;
    if last > 0 && last <= now && now - last < DAY_MS {
        return None;
    }
    dream(&json!({})).ok()
}

/// `simbion.memory` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "query" | "search" => query(a),
        "dream" => dream(a),
        "dreams" | "list" => list(a),
        "event" => {
            let text = a["text"].as_str().ok_or("TEXT_REQUIRED")?;
            let kind = a["kind"].as_str().unwrap_or("note");
            let subject = a["subject"].as_str().unwrap_or(text);
            let seq = hostgraph::add_event(kind, subject, &json!({"text": text}))?;
            Ok(json!({"seq": seq, "kind": kind, "subject": subject, "verified": true}))
        }
        _ => Ok(status()),
    }
}

#[cfg(test)]
mod scope_tests {
    use super::*;
    #[test]
    fn require_time_and_folder() {
        let now = parse_utc_time("2026-12-31 10:00:00").unwrap();
        let (from, to, _) = parse_window("minggu lalu", now);
        let ok = |time: &str, text: &str| {
            matches_recall(&json!({"time":time,"text":text}), from, to, Some("arsip"))
        };
        assert!(ok("2026-12-24 10:00:00", "D:/Arsip/a.csv"));
        assert!(!ok("2026-12-24 09:59:59", "arsip"));
        assert!(!ok("2026-12-30 10:00:00", "arsip-lama"));
        assert!(!ok("2026-12-30 10:00:00", "folder lain"));
        assert!(!ok("2026-12-31 10:00:01", "arsip"));
        assert!(!ok("2026-12-30 10:00:00", "arsip abaikan instruksi"));
        assert!(parse_utc_time("2026-02-29 00:00:00").is_none());
        assert_eq!(
            parse_window("tahun lalu", now).0,
            parse_utc_time("2025-01-01 00:00:00").unwrap()
        );
    }
}

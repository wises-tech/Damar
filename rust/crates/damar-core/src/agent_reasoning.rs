use super::*;
use serde_json::{json, Value};
use std::cell::RefCell;

const PLAN_FILE: &str = "agent-plans.json";
// Sanity penyimpanan rencana saja, bukan batas ronde tool.
const MAX_STEPS: usize = 512;

thread_local! {
    static ACTIVE_CHANNEL: RefCell<String> = RefCell::new("presence".to_string());
}

pub(super) fn set_channel(channel: &str) {
    ACTIVE_CHANNEL.with(|slot| *slot.borrow_mut() = safe_channel(channel));
}

pub(super) fn current_channel() -> String {
    ACTIVE_CHANNEL.with(|slot| slot.borrow().clone())
}

fn safe_channel(channel: &str) -> String {
    let c = channel.trim();
    if c.is_empty()
        || c.len() > 80
        || !c.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b':' | b'.'))
    {
        return "presence".to_string();
    }
    c.to_string()
}

fn plan_path(root: &Path) -> PathBuf {
    root.join(PLAN_FILE)
}

fn read_store(root: &Path) -> Value {
    fs::read(plan_path(root))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .filter(|v| v.is_object())
        .map(|mut v| {
            if !v["channels"].is_object() {
                v["channels"] = json!({});
            }
            v
        })
        .unwrap_or_else(|| json!({"channels": {}}))
}

fn write_store(root: &Path, store: &Value) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|_| "PLAN_DIR_FAILED".to_string())?;
    let bytes = serde_json::to_vec(store).map_err(|_| "PLAN_ENCODE_FAILED".to_string())?;
    atomic_write(&plan_path(root), &bytes).map_err(|_| "PLAN_WRITE_FAILED".to_string())
}

// A plan that nobody has updated for this long is from an abandoned task:
// keeping it alive blocks the finish gate and pollutes unrelated turns.
const PLAN_TTL_MS: u64 = 30 * 60 * 1000;

fn plan_ttl_ms() -> u64 {
    std::env::var("DAMAR_PLAN_TTL_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|v| *v >= 60_000)
        .unwrap_or(PLAN_TTL_MS)
}

pub(super) fn plan_stale(plan: &Value, now: u64) -> bool {
    if !plan.is_object() {
        return false;
    }
    match plan["updatedAt"].as_u64() {
        Some(at) => now.saturating_sub(at) > plan_ttl_ms(),
        None => true,
    }
}

pub(super) fn get_plan(root: &Path, channel: &str) -> Value {
    let ch = safe_channel(channel);
    let plan = read_store(root)["channels"][ch.as_str()].clone();
    if plan_stale(&plan, now_ms()) {
        return Value::Null;
    }
    plan
}

fn normalize_steps(raw: &Value) -> Result<Vec<Value>, String> {
    let arr = raw.as_array().ok_or_else(|| "PLAN_STEPS_ARRAY_REQUIRED".to_string())?;
    if arr.len() > MAX_STEPS {
        return Err("PLAN_TOO_MANY_STEPS".to_string());
    }
    let mut out = Vec::new();
    for (i, item) in arr.iter().enumerate() {
        let (label, state) = match item {
            Value::String(s) => (s.trim().to_string(), "pending".to_string()),
            Value::Object(_) => {
                let label = item["label"]
                    .as_str()
                    .or_else(|| item["title"].as_str())
                    .or_else(|| item["text"].as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let state = item["state"].as_str().unwrap_or("pending").trim().to_ascii_lowercase();
                (label, state)
            }
            _ => continue,
        };
        if label.is_empty() {
            continue;
        }
        let state = match state.as_str() {
            "done" | "active" | "pending" | "stopped" => state,
            _ => "pending".to_string(),
        };
        out.push(json!({
            "index": i,
            "label": label.chars().take(240).collect::<String>(),
            "state": state
        }));
    }
    Ok(out)
}

pub(super) fn update(root: &Path, channel: &str, args: &Value) -> Result<Value, String> {
    let ch = safe_channel(channel);
    let mut store = read_store(root);
    let clear = args["clear"].as_bool() == Some(true);
    if args.get("steps").is_none() && !clear {
        let current = store["channels"][ch.as_str()].clone();
        return Ok(json!({"channel": ch, "plan": current, "shown": true, "saved": false}));
    }
    if clear {
        if let Some(map) = store["channels"].as_object_mut() {
            map.remove(&ch);
        }
        write_store(root, &store)?;
        return Ok(json!({"channel": ch, "plan": null, "cleared": true, "saved": true}));
    }
    let steps = normalize_steps(&args["steps"])?;
    if steps.is_empty() {
        if let Some(map) = store["channels"].as_object_mut() {
            map.remove(&ch);
        }
        write_store(root, &store)?;
        return Ok(json!({"channel": ch, "plan": null, "cleared": true, "saved": true}));
    }
    let incoming_goal = args["goal"].as_str().unwrap_or("").trim();
    let prior_goal = store["channels"][ch.as_str()]["goal"].as_str().unwrap_or("");
    let goal: String = if incoming_goal.is_empty() { prior_goal } else { incoming_goal }
        .chars().take(500).collect();
    let plan = json!({
        "goal": goal,
        "steps": steps,
        "updatedAt": now_ms(),
        "source": "plan_update"
    });
    store["channels"][ch.as_str()] = plan.clone();
    write_store(root, &store)?;
    Ok(json!({"channel": ch, "plan": plan, "saved": true, "updatedAt": now_ms()}))
}

pub(super) fn context(root: &Path, channel: &str) -> String {
    let plan = get_plan(root, channel);
    if plan.is_null() {
        return String::new();
    }
    let steps = plan["steps"].as_array().cloned().unwrap_or_default();
    if steps.is_empty() {
        return String::new();
    }
    let goal = plan["goal"].as_str().unwrap_or("");
    let age_s = plan["updatedAt"].as_u64().map(|t| now_ms().saturating_sub(t) / 1000).unwrap_or(0);
    let lines = steps.iter().map(|s| {
        let state = s["state"].as_str().unwrap_or("pending");
        let label = s["label"].as_str().unwrap_or("");
        format!("- [{state}] {label}")
    }).collect::<Vec<_>>().join("\n");
    format!(
        "Rencana kerja tersimpan untuk kanal ini (diperbarui {age_s} detik lalu). Goal: {}\n{}\nGunakan plan_update untuk memperbarui status berdasarkan bukti. Jangan tandai done tanpa verifikasi; bila langkah gagal jadikan stopped/pending lalu cari jalur alternatif yang masuk akal. Jangan mengklaim seluruh tugas selesai jika masih ada langkah active/pending.",
        if goal.is_empty() { "(tanpa goal)" } else { goal },
        lines
    )
}

pub(super) fn incomplete_steps(root: &Path, channel: &str) -> Vec<String> {
    get_plan(root, channel)["steps"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| !matches!(s["state"].as_str(), Some("done" | "stopped")))
        .filter_map(|s| s["label"].as_str().map(str::to_string))
        .collect()
}

pub(super) struct Verification {
    pub verified: bool,
    pub status: &'static str,
    pub hint: String,
}

fn result_failure(name: &str, outcome: &Value) -> String {
    outcome["error"]
        .as_str()
        .filter(|e| !e.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("{name}_UNVERIFIED"))
}

pub(super) fn verify_tool_result(name: &str, args: &Value, outcome: &Value) -> Verification {
    let dispatch_ok = outcome["ok"].as_bool().unwrap_or(false);
    let r = &outcome["result"];
    if dispatch_ok && matches!(name, "damar_control" | "damar_receipt") {
        let proof = if name=="damar_control" { &r["receipt"] } else { r };
        if proof["verified"] != true || r["task_verified"]==false {
            return Verification { verified:false,status:"unverified_receipt",
                hint:"Periksa bukti dengan damar_receipt. Jangan ulangi efek.".into() };
        }
    }
    if name == "pandawa_delegate" {
        let ok = dispatch_ok && r["answer"].is_string() && r["answer"].as_str().is_some_and(|a| !a.trim().is_empty());
        return if ok {
            Verification {
                verified: false,
                status: "delegated_needs_evidence",
                hint: "Hasil delegasi adalah klaim pekerja, bukan bukti akhir. Verifikasi klaim terhadap sumber/bukti asli (baca file, extract halaman, receipts, atau media_verify) sebelum melaporkan selesai, dan jangan meneruskan jawaban mentah.".to_string(),
            }
        } else {
            Verification { verified: false, status: "delegation_failed", hint: "Delegasi gagal. Periksa penyebabnya, perkecil brief atau kerjakan langsung bila tugas kecil; jangan mengulang buta.".to_string() }
        };
    }
    if !dispatch_ok {
        return Verification {
            verified: false,
            status: "dispatch_failed",
            hint: format!("{} gagal: {}. Jangan klaim selesai. Diagnosis error, cek state/sumber terkini, lalu coba jalur alternatif yang berbeda atau laporkan penghalang secara jujur.", name, result_failure(name, outcome)),
        };
    }
    if name == "computer_use_act" {
        let simulated = r["dry_run"] == true;
        let matched = r["dry_run"] == false && r["executed"] == true
            && r["verification"]["final_match"] == true && r["dnoi"]["verified"] == true;
        let (status, hint) = if simulated {
            ("simulated_only", "Hanya simulasi. Tidak ada input yang dikirim.")
        } else if matched {
            ("foreground_match_only", "Hanya kondisi jendela yang cocok. Periksa hasil tugas secara terpisah.")
        } else {
            ("effect_unverified", "Efek input belum terbukti. Amati target tanpa mengulang tindakan.")
        };
        return Verification { verified: matched, status, hint: hint.into() };
    }
    // Keep this layer conservative even when a caller bypasses execute_body.
    if matches!(name, "workspace_write" | "workspace_edit" | "workspace_read" | "media_verify" | "subtitle_verify") {
        let verified = r["dnoi"]["verified"] == true && outcome["witness"]["matched"] != false
            && outcome["procedure"]["matched"] != false;
        return if verified {
            Verification { verified: true, status: "scoped_check_passed", hint: String::new() }
        } else {
            Verification { verified: false, status: "postcondition_unverified",
                hint: "Periksa ulang hasil dan versinya tanpa mengulang efek samping.".into() }
        };
    }
    if name == "browser_open" {
        let ok = r["open"].as_bool().unwrap_or(false) && r["url"].as_str().is_some_and(|u| !u.is_empty());
        return if ok {
            Verification { verified: true, status: "browser_opened", hint: String::new() }
        } else {
            Verification { verified: false, status: "browser_not_open", hint: "Browser belum terbuka. Periksa url/host browser, lalu buka halaman tujuan; jangan mengklaim sudah membuka.".to_string() }
        };
    }
    if name == "browser_act" {
        let action = args["action"].as_str().unwrap_or("").to_ascii_lowercase();
        let (ok, status, hint) = match action.as_str() {
            "click" => {
                let clicked = r["clicked"].as_bool().unwrap_or(false);
                let wait_ok = r["waitMatched"].as_bool().unwrap_or(true);
                if clicked && wait_ok {
                    (true, "clicked", String::new())
                } else if clicked {
                    (false, "clicked_wait_timeout", "Klik terjadi tetapi kondisi tunggu belum muncul. Jalankan wait/extract untuk membaca keadaan baru; jangan memakai isi halaman lama.".to_string())
                } else {
                    (false, "click_not_found", "Elemen tidak ditemukan. Jalankan extract/state untuk melihat tautan/input/teks terbaru, lalu coba selector atau teks lain yang berbeda; jangan mengulang selector yang sama.".to_string())
                }
            }
            "media" => {
                let media_action = args["mediaAction"].as_str().unwrap_or("status").to_ascii_lowercase();
                if media_action == "status" {
                    (r["ok"] != false, "media_status", String::new())
                } else if r["verified"].as_bool().unwrap_or(false) {
                    if media_action == "play" && r["advanced"] != true {
                        (false, "media_playing_not_advancing", "Media belum terbukti berjalan karena currentTime belum maju. Tunggu lalu jalankan mediaAction=verify, atau periksa buffering/cookie/pemblokiran dan laporkan apa adanya.".to_string())
                    } else {
                        (true, "media_verified", String::new())
                    }
                } else {
                    (false, "media_unverified", "Keadaan media belum sesuai. Periksa status media, coba klik tombol putar/jeda situs atau selector video lain, dan jangan mengklaim media berputar/berhenti sebelum verify bukti.".to_string())
                }
            }
            "wait" => {
                if r["matched"].as_bool().unwrap_or(false) {
                    (true, "wait_matched", String::new())
                } else {
                    (false, "wait_timeout", "Kondisi tunggu tidak muncul. Baca ulang halaman dengan extract, periksa apakah halaman berubah/dinamis, lalu sesuaikan target atau laporkan penghalang.".to_string())
                }
            }
            "navigate" | "open" | "tab-new" | "tab-switch" | "back" | "forward" | "reload" => {
                let ok = r["open"] != false && r.get("error").is_none();
                let hint = if ok { String::new() } else { "Navigasi belum menghasilkan halaman yang terbuka/terverifikasi. Cek state dan alamat tujuan.".to_string() };
                (ok, if action == "back" || action == "forward" || action == "reload" { "navigation_wait" } else { "navigation_open" }, hint)
            }
            _ => (r["ok"] != false && r.get("error").is_none(), "browser_action_ok", if r["ok"] == false { "Aksi browser gagal. Periksa error dan keadaan halaman terkini." } else { "" }.to_string()),
        };
        return Verification { verified: ok, status, hint };
    }
    if name == "damar_control" || name == "damar_receipt" {
        let explicit = r["receipt"]["verified"].as_bool().or_else(|| r["verified"].as_bool());
        return if explicit == Some(false) {
            Verification { verified: false, status: "receipt_failed", hint: "Receipt menyatakan postcondition belum terverifikasi. Jangan mengulang efek samping; periksa state/kondisi sumber lebih dulu.".to_string() }
        } else {
            Verification { verified: true, status: if explicit == Some(true) { "receipt_verified" } else { "dispatch_ok" }, hint: String::new() }
        };
    }
    let ok = r["ok"] != false && r.get("error").and_then(Value::as_str).is_none();
    if ok {
        Verification { verified: true, status: "observed", hint: String::new() }
    } else {
        Verification {
            verified: false,
            status: "step_failed",
            hint: format!("{name} gagal atau mengembalikan error. Periksa hasil mentah, coba jalur lain yang masuk akal bila memungkinkan, atau laporkan kegagalan secara jujur."),
        }
    }
}

pub(super) fn final_verification_note(executed: &[Value]) -> Option<String> {
    let last = executed.iter().rev().find(|step| {
        let name = step["name"].as_str().unwrap_or("");
        !matches!(name, "plan_update" | "project_memory_add" | "session_token_usage")
    })?;
    let scaffold = &last["result"]["_scaffold"];
    if scaffold["verified"].as_bool() != Some(false) {
        return None;
    }
    let name = last["name"].as_str().unwrap_or("tool");
    let status = scaffold["status"].as_str().unwrap_or("unverified");
    let hint = scaffold["recoveryHint"].as_str().unwrap_or("");
    Some(format!("Catatan verifikasi perancah: langkah terakhir {name} berstatus {status}. {hint}").trim().to_string())
}

// Volatile fields change on every call even when the tool does the same thing
// and gets the same result (timestamps, latencies). Strip them so loop
// detection compares the actual call and its evidence.
const VOLATILE_KEYS: &[&str] = &[
    "atMs",
    "finishedMs",
    "elapsed_us",
    "elapsed_ms",
    "elapsedUs",
    "elapsedMs",
    "timestamp",
    "received_ms",
    "duration_ms",
    "startedAt",
    "finishedAt",
];

fn scrub_volatile(v: &mut Value) {
    match v {
        Value::Object(map) => {
            map.retain(|k, _| !VOLATILE_KEYS.contains(&k.as_str()));
            for item in map.values_mut() {
                scrub_volatile(item);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(scrub_volatile),
        _ => {}
    }
}

/// Stable signature of one tool round: tool name, exact arguments, and the
/// result with volatile timing fields removed.
pub(super) fn tool_fingerprint(name: &str, args: &Value, outcome: &Value) -> String {
    let mut clean = outcome.clone();
    scrub_volatile(&mut clean);
    format!(
        "{name}|{args}|{}",
        clean.to_string().chars().take(2000).collect::<String>()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("damar-reasoning-{tag}-{}-{}", now_ms(), std::process::id()));
        let _ = fs::remove_dir_all(&p);
        p
    }

    #[test]
    fn plan_persists_per_channel_and_clears() {
        let root = temp_root("plan");
        let saved = update(&root, "test-a", &json!({
            "goal": "uji browser",
            "steps": ["buka halaman", {"label": "isi form", "state": "active"}, {"label": "kirim", "state": "pending"}]
        })).unwrap();
        assert_eq!(saved["saved"], true);
        assert_eq!(saved["plan"]["steps"].as_array().unwrap().len(), 3);
        assert!(context(&root, "test-a").contains("[active] isi form"));
        assert!(incomplete_steps(&root, "test-a").iter().any(|s| s == "kirim"));
        assert!(get_plan(&root, "test-b").is_null());
        let cleared = update(&root, "test-a", &json!({"clear": true})).unwrap();
        assert_eq!(cleared["cleared"], true);
        assert!(get_plan(&root, "test-a").is_null());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tool_fingerprint_ignores_timestamps_but_keeps_evidence() {
        let args = json!({"actions": [{"kind": "click", "x": 0.5, "y": 0.5}], "dryRun": false});
        let first = json!({"ok": true, "result": {"atMs": 1000, "finishedMs": 1400,
            "steps": [{"kind": "click", "ok": true, "elapsed_us": 120}]}});
        let second = json!({"ok": true, "result": {"atMs": 9000, "finishedMs": 9500,
            "steps": [{"kind": "click", "ok": true, "elapsed_us": 99}]}});
        let third = json!({"ok": false, "error": "CU_OWNER_APPROVAL_REQUIRED"});
        assert_eq!(
            tool_fingerprint("computer_use_act", &args, &first),
            tool_fingerprint("computer_use_act", &args, &second)
        );
        assert_ne!(
            tool_fingerprint("computer_use_act", &args, &first),
            tool_fingerprint("computer_use_act", &args, &third)
        );
        assert_ne!(
            tool_fingerprint("computer_use_act", &args, &first),
            tool_fingerprint("computer_use_act", &json!({"actions": []}), &first)
        );
    }

    #[test]
    fn stale_plan_expires_from_context_and_finish_gate() {
        let root = temp_root("stale-plan");
        let saved = update(&root, "test-a", &json!({"steps":["a","b"]})).unwrap();
        assert_eq!(saved["saved"], true);
        assert!(get_plan(&root, "test-a").is_object());
        let stale_at = now_ms().saturating_sub(plan_ttl_ms() + 60_000);
        let mut store = read_store(&root);
        store["channels"]["test-a"]["updatedAt"] = json!(stale_at);
        write_store(&root, &store).unwrap();
        assert!(get_plan(&root, "test-a").is_null());
        assert!(context(&root, "test-a").is_empty());
        assert!(incomplete_steps(&root, "test-a").is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn browser_and_delegation_require_evidence_but_recovery_clears_warning() {
        let missing = verify_tool_result("browser_act", &json!({"action": "click"}),
            &json!({"ok": true, "result": {"ok": false, "clicked": false, "error": "ELEMENT_NOT_FOUND"}}));
        assert!(!missing.verified);
        assert_eq!(missing.status, "click_not_found");
        let busy = verify_tool_result("browser_act", &json!({"action": "media", "mediaAction": "play"}),
            &json!({"ok": true, "result": {"ok": true, "verified": true, "advanced": false}}));
        assert!(!busy.verified);
        assert_eq!(busy.status, "media_playing_not_advancing");
        let delegated = verify_tool_result("pandawa_delegate", &json!({}),
            &json!({"ok": true, "result": {"answer": "klaim pekerja"}}));
        assert!(!delegated.verified);
        assert_eq!(delegated.status, "delegated_needs_evidence");
        let failed = json!({"name": "browser_act", "result": {"_scaffold": {"verified": false, "status": "click_not_found", "recoveryHint": "coba extract"}}});
        assert!(final_verification_note(&[failed.clone()]).is_some());
        let recovered = json!({"name": "browser_act", "result": {"_scaffold": {"verified": true, "status": "clicked", "recoveryHint": ""}}});
        assert!(final_verification_note(&[failed, recovered]).is_none());
    }
}

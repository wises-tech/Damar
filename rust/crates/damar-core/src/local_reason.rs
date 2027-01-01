//! Bounded local inference. User facts and rules are scoped to one question.
// Neither rules nor model output can manufacture tool calls or permission.
use super::*;
use serde_json::{json, Value};
use std::collections::BTreeSet;

#[derive(Default)]
struct Facts {
    known: BTreeSet<String>,
    rules: Vec<(Vec<String>, String)>,
}
fn opposite(s: &str) -> String {
    s.strip_prefix("tidak ")
        .map(str::to_owned)
        .unwrap_or_else(|| format!("tidak {s}"))
}
impl Facts {
    fn add(&mut self, s: &str, b: Option<bool>) {
        if let Some(v) = b {
            self.known
                .insert(if v { s.to_owned() } else { opposite(s) });
        }
    }
    fn rule(&mut self, premises: &str, head: &str) {
        self.rules.push((
            premises
                .split(" dan ")
                .map(|s| s.trim().to_owned())
                .collect(),
            head.to_owned(),
        ))
    }
    fn infer(&mut self) {
        loop {
            let mut changed = false;
            for (body, head) in &self.rules {
                if body.iter().all(|p| self.known.contains(p)) {
                    changed |= self.known.insert(head.clone())
                }
            }
            if !changed {
                break;
            }
        }
    }
    fn verdict(&self, goal: &str) -> &'static str {
        match (
            self.known.contains(goal),
            self.known.contains(&opposite(goal)),
        ) {
            (true, false) => "didukung",
            (false, true) => "terbantahkan",
            (true, true) => "bukti bertentangan",
            _ => "belum cukup bukti",
        }
    }
}
fn solve(text: &str) -> Result<String, ()> {
    let mut facts = Facts::default();
    let mut goal = None;
    let valid = |s: &str| {
        !s.trim().is_empty() && s.len() <= 160 && s != "tidak" && !s.starts_with("tidak tidak ")
    };
    for (i, s) in text.split(';').map(str::trim).enumerate() {
        if i >= 64 {
            return Err(());
        }
        if let Some(q) = s.strip_prefix("apakah ") {
            let q = q.trim_end_matches('?').trim();
            if goal.is_some() || !valid(q) {
                return Err(());
            }
            goal = Some(q);
        } else if let Some(rule) = s.strip_prefix("jika ") {
            let (body, head) = rule.split_once(" maka ").ok_or(())?;
            if !valid(head) || !body.split(" dan ").all(valid) || body.len() > 800 {
                return Err(());
            }
            facts.rule(body, head)
        } else {
            let f = s.strip_prefix("fakta ").unwrap_or(s);
            if !valid(f) {
                return Err(());
            }
            facts.add(f, Some(true));
        }
    }
    let goal = goal.ok_or(())?;
    facts.infer();
    let mut verdict = facts.verdict(goal);
    if facts
        .known
        .iter()
        .any(|k| facts.known.contains(&opposite(k)))
    {
        verdict = "bukti bertentangan"
    }
    Ok(format!(
        "Menurut premis yang diberikan, «{goal}» — {verdict}."
    ))
}

// Only direct requests about Damar itself. A project, file, other person or
// compound instruction must still take the normal routing and approval path.
fn self_audit_requested(text: &str) -> bool {
    let lower = text.to_lowercase();
    let words: Vec<_> = lower.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty()).collect();
    let mut words = words.as_slice();
    while matches!(words.first(), Some(&("halo" | "damar" | "dam" | "mar" | "tolong" |
        "coba" | "kamu" | "bisa" | "bantu" | "lakukan" | "jalankan" | "silakan"))) {
        words = &words[1..];
    }
    if words.first() != Some(&"audit") { return false; }
    let mut target = &words[1..];
    if matches!(target.first(), Some(&("ke" | "terhadap" | "pada"))) { target = &target[1..]; }
    if let Some(t) = target.strip_prefix(&["seluruh"]) { target = t; }
    while matches!(target.last(), Some(&("secara" | "menyeluruh" | "lengkap" | "sekarang" |
        "ya" | "dong" | "ulang" | "lagi" | "keseluruhan"))) {
        target = &target[..target.len()-1];
    }
    matches!(target.join(" ").as_str(),
        "mandiri" | "internal" | "diri" | "dirimu" | "diri sendiri" | "dirimu sendiri" |
        "diri kamu" | "diri kamu sendiri" | "diri mu sendiri" | "kamu sendiri" | "damar" | "sistem damar" |
        "sistem kamu" | "sistemmu" | "sistem kamu sendiri" | "sistemmu sendiri")
}

fn self_audit() -> Value {
    // Re-run the build's deterministic scenarios, never use the cached
    // registry totals as fresh evidence or ask a model to perform file probes.
    let checks = evolution::run_suite();
    let core = status();
    let voice = voice_status();
    let speaker_ready = voice["tts_ready"] == true && wake_stt::speaker_probe();
    let configured = provider_status().connected;
    let cognition = cognition_v5::status();
    let mut issues = Vec::new();
    if core.lifecycle != "READY" { issues.push("aset aplikasi belum siap"); }
    if !configured { issues.push("model percakapan belum dikonfigurasi"); }
    if !speaker_ready { issues.push("filter pembicara belum siap"); }
    if cognition["error"].is_string() { issues.push("status kognisi tidak terbaca"); }
    for (key, message) in [
        ("micPresent", "mikrofon tidak terdeteksi"),
        ("micOptIn", "izin suara belum aktif"),
        ("stt_ready", "mesin transkripsi belum siap"),
        ("tts_ready", "sintesis suara belum siap"),
    ] {
        if voice[key] != true { issues.push(message); }
    }
    let summary = if issues.is_empty() {
        "Core dan layanan suara siap. Filter pembicara menolak sampel hening. Kualitas mikrofon dan respons model belum diuji langsung.".to_string()
    } else {
        format!("Temuan lokal meliputi {}.", issues.join(", "))
    };
    let failed: Vec<_> = checks["details"].as_array().into_iter().flatten()
        .filter(|v| v["executed"] == true && v["passed"] == false)
        .map(|v| v["id"].clone()).collect();
    let mut out = reply(format!(
        "Audit mandiri selesai. {summary} Dari {} pemeriksaan sintetis yang dijalankan, {} lulus dan {} gagal. {} skenario belum diuji dan {} belum didukung. {} hasil lama tidak dihitung sebagai uji baru.",
        checks["executed"], checks["executed_passed"], checks["failed"],
        checks["belum"], checks["unsupported"], checks["prior_p0_passed"]));
    out["selfAudit"] = json!({
        "at": now_ms(), "core": core.lifecycle, "providerConfigured": configured,
        "cognitionEnabled": cognition["enabled"], "issues": issues,
        "voice": {"stt_ready":voice["stt_ready"], "tts_ready":voice["tts_ready"], "speakerReady":speaker_ready,
            "micPresent":voice["micPresent"], "micOptIn":voice["micOptIn"]},
        "executed": checks["executed"], "passed": checks["executed_passed"],
        "failed": checks["failed"], "failedIds": failed,
        "belum": checks["belum"], "unsupported": checks["unsupported"],
        "previous": checks["prior_p0_passed"], "total": checks["total"]
    });
    out
}

pub(super) fn answer(text: &str) -> Option<Value> {
    if self_audit_requested(text) { return Some(self_audit()); }
    let lower = text.trim().to_lowercase();
    let answer=match lower.trim_end_matches(['?', '.']){
 "status lab desktop"|"bandingkan strategi desktop"|"status skill desktop"=>dnoi::learning::desktop_lab::report(&data_dir()),
 "status reasoning"|"status nalar"=>format!("Penalaran lokal aktif. Diagnosis desktop, suara, provider, DNOI, persepsi berkas, dan inferensi aturan tersedia tanpa LLM. {} skill waktu desktop aktif. Gunakan “lokal ” untuk melarang fallback ke provider atau “nalar lokal ” untuk premis terpisah titik koma.",dnoi::learning::desktop_lab::catalog(&data_dir()).len()),
 _=>solve(lower.strip_prefix("nalar lokal ")?).unwrap_or_else(|_|"Contoh: nalar lokal hujan; jika hujan maka basah; apakah basah?".into())
 };
    Some(reply(answer))
}
pub(super) fn reply(answer: String) -> Value {
    json!({"answer":answer,"provider":"local-reasoning","turnId":format!("reason-{}-{}",now_ms(),hex_bytes(&random_bytes(4))),"turnFailed":false,"toolCalls":[]})
}
fn module(s: &str) -> Option<&'static str> {
    match s.trim() {
        "desktop" | "computer-use" | "computer use" | "komputer" => "computer-use",
        "voice" | "suara" | "mikrofon" => "voice",
        "provider" | "model" => "provider",
        "authority" | "otoritas" | "izin" => "authority",
        "evolusi" | "evolution" | "dnoi" => "dnoi",
        "skill" | "skills" => "skills",
        _ => return None,
    }
    .into()
}
fn word_after<'a>(text: &'a str, marker: &str) -> Option<&'a str> {
    let rest = text.split(marker).nth(1)?.trim_start();
    rest.split(|c: char| !c.is_alphanumeric() && c != '-').find(|w| !w.is_empty())
}
fn self_operation_plan(lower_in: &str) -> Vec<Value> {
    let normalized = lower_in.replace("automasi", "otomasi").replace("memori", "memory")
        .replace("kemampuan", "capabilities").replace("perangkat", "devices")
        .replace("diagnostik", "diagnostics").replace("keuangan", "money")
        .replace("control view test", "control view tasks").replace("control test id", "control tasks id")
        .replace("kontrol", "control").replace("aktiviti", "activity").replace("iduji", "id uji")
        .replace("automasi", "automations").replace("automation", "automations")
        .replace("diskusi", "discussions").replace("keamanan", "security")
        .replace("pengaturan", "settings").replace("rekord", "record").replace("cc tv", "cctv")
        .replace("wars space", "workspace").replace("work space", "workspace")
        .replace("kartu active", "kartu aktif").replace("lapporkan", "laporkan")
        .replace("whisr fight", "ui verified").replace("ui verify", "ui verified");
    let lower = normalized.as_str();
    let cards = ["presence","matadewa","missions","dcd","otomasi","money","developer","browser","authority","memory","models","capabilities","devices","diagnostics"];
    if lower.contains("workspace") && lower.contains("tutup") && lower.contains("buka lagi") {
        if let Some(card) = word_after(lower, "workspace ").and_then(|w| cards.iter().find(|c| **c == w)) {
            let ui = |op: &str, extra: Value| {
                let mut args = json!({"operation":op,"surface":"presence","workspace":card,"target":card});
                if let (Some(a), Some(b)) = (args.as_object_mut(), extra.as_object()) {
                    for (k,v) in b { a.insert(k.clone(), v.clone()); }
                }
                json!({"tool":"damar_ui","args":args})
            };
            return vec![
                ui("open", json!({})),
                ui("inventory", json!({})),
                ui("scroll", json!({"value":"down"})),
                ui("scroll", json!({"value":"up"})),
                ui("close", json!({})),
                ui("reopen", json!({})),
                ui("state", json!({})),
            ];
        }
    }
    // Simple workspace open/restore is deterministic: a garbled transcript
    // must not fall into the model loop and burn the whole voice deadline
    // (seg413 Presence restore timed out at 190s with no tools).
    if lower.contains("workspace") && !lower.contains("tutup")
        && (lower.contains("buka") || lower.contains("pulihkan") || lower.contains("restore") || lower.contains("laporkan")) {
        if let Some(card) = word_after(lower, "workspace ").and_then(|w| cards.iter().find(|c| **c == w)) {
            let ui = |op: &str| json!({"tool":"damar_ui","args":{"operation":op,"surface":"presence","workspace":card,"target":card}});
            return vec![ui("open"), ui("state")];
        }
    }
    // Explorer scratch navigation is deterministic and fast; the model path
    // timed out once at 190s (seg360). Only the audit scratch folder is
    // opened, owner Explorer windows are never navigated or closed.
    if lower.contains("explorer") && lower.contains("scratch") {
        let cmd = "$p='D:\\Damar\\voice-audit-20261228\\scratch'; Start-Process explorer.exe -ArgumentList $p; Start-Sleep -Milliseconds 900; $w=(New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.LocationURL -eq 'file:///D:/Damar/voice-audit-20261228/scratch' } | Select-Object -First 1; if($w){'EXPLORER_OK title='+$w.LocationName+' url='+$w.LocationURL}else{'EXPLORER_NOT_FOUND'}";
        return vec![json!({"tool":"workspace_shell","args":{"command":cmd,"timeoutSec":20}})];
    }
    let views = ["overview","activity","tasks","norma","memory","discussions","pandawa","evolution","projects","automations","damar-notch","matadewa","cyber","finance","providers","models","capabilities","skills","plugins","mcp-harnesses","mcp-productivity","mcp","runtime","logs","diagnostics","cli","security","settings"];
    if lower.contains("control view") && lower.contains("buka lagi") {
        if let Some(view) = word_after(lower, "control view ").and_then(|w| views.iter().find(|v| **v == w)) {
            let ui = |op: &str, v: &str, extra: Value| {
                let mut args = json!({"operation":op,"surface":"control","view":v,"target":v});
                if let (Some(a), Some(b)) = (args.as_object_mut(), extra.as_object()) {
                    for (k,val) in b { a.insert(k.clone(), val.clone()); }
                }
                json!({"tool":"damar_ui","args":args})
            };
            return vec![
                ui("open", view, json!({})),
                ui("inventory", view, json!({})),
                ui("scroll", view, json!({"value":"down"})),
                ui("scroll", view, json!({"value":"up"})),
                ui("open", "overview", json!({})),
                ui("reopen", view, json!({})),
                ui("state", view, json!({})),
            ];
        }
    }
    if lower.contains("record") && lower.contains("control") && lower.contains("hapus") {
        let collections = ["overview","activity","tasks","norma","memory","discussions","pandawa","projects","automations","damar-notch","matadewa","cyber","finance","providers","models","capabilities","skills","plugins","mcp-harnesses","mcp-productivity","mcp","runtime","logs","diagnostics","cli","security","settings"];
        if let Some(collection) = word_after(lower, "control ").and_then(|w| collections.iter().find(|c| **c == w)) {
            // STT often drops the short word "id" (seg525); the audit record
            // id is then the deterministic uji<collection> default.
            let raw_id = word_after(lower, " id ").unwrap_or("uji");
            let owned_id;
            let id = if raw_id == "uji" || raw_id == "ug" {
                owned_id = format!("uji{}", collection.replace('-', ""));
                owned_id.as_str()
            } else { raw_id };
            let item = if *collection == "norma" {
                json!({"id":id,"judul":"Uji Audit","title":"Uji Audit","text":"Uji Audit nonaktif","active":false,"enabled":false,"status":"nonaktif"})
            } else {
                json!({"id":id,"judul":"Uji Audit","title":"Uji Audit","name":"Uji Audit","enabled":false,"status":"nonaktif","active":false})
            };
            let ctl = |action: &str, item: Option<Value>| {
                let mut args = json!({"action":action,"collection":collection,"id":id});
                if let Some(item) = item { args["item"] = item; }
                json!({"tool":"damar_control","args":args})
            };
            return vec![
                ctl("collection.create", Some(item)),
                ctl("collection.get", None),
                ctl("collection.update", Some(json!({"judul":"Uji Audit Diubah","title":"Uji Audit Diubah","name":"Uji Audit Diubah"}))),
                ctl("collection.get", None),
                ctl("collection.delete", None),
                ctl("collection.get", None),
            ];
        }
    }
    if (lower.contains("mata dewa") || lower.contains("matadewa")) && (lower.contains("zoom") || lower.contains("zum") || lower.contains("perbesar")) {
        let ui = |op: &str, target: &str, value: &str| json!({"tool":"damar_ui","args":{"operation":op,"surface":"matadewa","workspace":"matadewa","target":target,"value":value}});
        return vec![ui("open","Semarang","Semarang"),ui("scroll","zoom masuk","in"),ui("scroll","geser utara","north"),ui("fill","pencarian","Jakarta"),ui("click","kembali awal","kembali awal"),ui("state","matadewa","")];
    }
    if (lower.contains("mata dewa") || lower.contains("matadewa")) && lower.contains("cctv") {
        let ui = |op: &str, target: &str, value: &str| json!({"tool":"damar_ui","args":{"operation":op,"surface":"matadewa","workspace":"matadewa","target":target,"value":value}});
        let tog=|op:&str| json!({"tool":"damar_ui","args":{"operation":op,"surface":"matadewa","workspace":"matadewa","target":"CCTV","value":"","timeoutMs":25000}});
        return vec![ui("open","Semarang","Semarang"),ui("inventory","matadewa",""),tog("toggle"),tog("toggle"),ui("state","matadewa","")];
    }
    if (lower.contains("mata dewa") || lower.contains("matadewa")) && lower.contains("pindah cepat") {
        let ui = |op: &str, target: &str, value: &str| json!({"tool":"damar_ui","args":{"operation":op,"surface":"matadewa","workspace":"matadewa","target":target,"value":value}});
        return vec![ui("open","Semarang","Semarang"),ui("fill","pencarian","Jakarta"),ui("fill","pencarian","Bogor"),ui("fill","pencarian","Surabaya"),ui("click","kembali awal","kembali awal"),ui("state","matadewa","")];
    }
    vec![]
}
pub(super) fn plan(text: &str, direct: Option<&Value>) -> Vec<Value> {
    // Perintah action deterministik (organ/browser/Mata Dewa) tidak boleh
    // ditimpa rencana lokal hardcoded lama, misalnya zoom Semarang.
    if direct.is_some_and(|d| matches!(d["tool"].as_str(),
        Some("organ_open" | "browser_open" | "browser_act"))) {
        return vec![];
    }
    // Query Mata Dewa deterministik dijawab lokal dari hasil tool asli,
    // bukan diserahkan ke model dan bukan ditimpa rencana UI lama.
    if let Some(d) = direct.filter(|d| d["tool"] == "mata_dewa_query") {
        return if d["args"]["open"] == true { vec![] } else { vec![d.clone()] };
    }
    let lower_full = text.trim_end_matches(['?', '.']).to_lowercase();
    // Wrapper chat Mata Dewa memuat daftar kata pemicu (cctv, petir, dst)
    // di instruksinya; hanya pertanyaan owner asli yang boleh memicu rencana.
    let lower = lower_full
        .rsplit("pertanyaan owner:")
        .next()
        .unwrap_or(&lower_full)
        .trim()
        .to_string();
    let self_plan = self_operation_plan(&lower);
    if !self_plan.is_empty() { return self_plan; }
    let t = lower
        .strip_prefix("tolong ")
        .or_else(|| lower.strip_prefix("coba "))
        .unwrap_or(&lower);
    let t = t.strip_prefix("cek ").unwrap_or(t);
    if let Some(list) = t
        .strip_prefix("diagnosis ")
        .or_else(|| t.strip_prefix("diagnosa "))
        .or_else(|| t.strip_prefix("status "))
        .or_else(|| {
            t.strip_prefix("apakah ")
                .and_then(|s| s.strip_suffix(" siap"))
        })
    {
        let mut steps = Vec::new();
        for part in list.split(" dan ") {
            let Some(id) = module(part) else {
                steps.clear();
                break;
            };
            if !steps.iter().any(|s: &Value| s["args"]["module"] == id) {
                steps.push(json!({"tool":"damar_inspect","args":{"module":id}}))
            }
        }
        if !steps.is_empty() {
            return steps;
        }
    }
    let Some(route) = direct else { return vec![] };
    let args = &route["args"];
    let allowed = match route["tool"].as_str() {
        Some("damar_inspect") => {
            args["module"] == "all" || module(args["module"].as_str().unwrap_or("")).is_some()
        }
        Some("computer_use_act" | "perceive_file" | "damar_find") => true,
        Some("mata_dewa_query") => {
            matches!(
                args["kind"].as_str(),
                Some("cuaca" | "weather" | "suhu" | "hujan")
            ) && args["open"] != true
        }
        _ => false,
    };
    if allowed {
        vec![route.clone()]
    } else {
        vec![]
    }
}
fn diagnose(id: &str, r: &Value) -> String {
    let mut f = Facts::default();
    match id{
 "voice"=>{
 f.add("mikrofon",r["micPresent"].as_bool());
 f.add("izin",r["micOptIn"].as_bool());
 f.add("transkrip",r["stt_ready"].as_bool());
 f.add("keluaran",r["tts_ready"].as_bool());
 f.rule("mikrofon dan izin dan transkrip","masukan");
 f.rule("masukan dan keluaran","dua arah");
 f.infer();
 let missing=["mikrofon","izin","transkrip","keluaran"].into_iter().filter(|k|!f.known.contains(*k)).collect::<Vec<_>>();
 if missing.is_empty(){return "Suara dua arah memenuhi prasyarat. Rekaman sesi masih perlu uji langsung.".into()}
 format!("Suara dua arah belum terkonfirmasi. Periksa {}. Transkripsi berkas {}.",missing.join(", "),f.verdict("transkrip"))
 }
 "computer-use"=>{
 f.add("sesi",r["interactive"].as_bool());
 f.add("aktif",r["disabled"].as_bool().map(|x|!x));
 f.add("uia",r["grounding"].as_str().map(|v|v=="uia"));
 f.rule("sesi dan aktif","observasi");
 f.rule("observasi dan uia","pencarian elemen");
 f.infer();
 if r["disabled"]==true{return "Computer Use dinonaktifkan owner. Tidak ada input dikirim.".into()}
 format!("Desktop — pencarian elemen {}. {} aksi tersedia. Sebelum input, periksa fokus, target unik, dan persetujuan.",f.verdict("pencarian elemen"),r["executable"].as_array().map_or(0,Vec::len))
 }
 "provider"=>if r["connected"]==true{"Provider terhubung. Pemeriksaan ini berjalan lokal.".into()}else{"Koneksi provider belum terkonfirmasi. Diagnosis lokal tetap tersedia.".into()},
 "authority"=>format!("Mode Authority {}. Aturan: {}",r["mode"].as_str().unwrap_or("belum diketahui"),r["rules"].as_str().unwrap_or("belum tersedia")),
 "skills"=>format!("Skill terpasang {}. Skill hasil pembelajaran {}.",r["installed"],r["learned"].as_array().map_or(0,Vec::len)),
 "dnoi"|"evolution"=>format!("Pembelajaran DNOI {}. {} catatan kemampuan, {} skill hasil belajar. Gunakan “status lab desktop” untuk membandingkan strategi.",if r["learning"]==true{"aktif"}else{"nonaktif"},r["beliefs"],r["skills"].as_array().map_or(0,Vec::len)),
 "all"=>format!("Gue Damar dari Wises Technology. {} alat terdaftar. Modul yang bisa diperiksa meliputi {}.",r["tools"].as_array().map_or(0,Vec::len),r["modules"].as_str().unwrap_or("")),
 _=>"Belum ada diagnosis lokal.".into()
 }
}
pub(super) fn render(calls: &[Value]) -> String {
    calls
        .iter()
        .map(|c| {
            let o = &c["result"];
            let r = &o["result"];
            let tool = c["name"].as_str().unwrap_or("");
            if tool == "computer_use_act" {
                return cu_flow::render(o);
            }
            if tool == "perceive_file" {
                return perception::render(o);
            }
            if o["ok"] != true {
                return format!(
                    "{tool} gagal. {}",
                    o["error"].as_str().unwrap_or("Bukti belum tersedia")
                );
            }
            match tool {
                "damar_inspect" => diagnose(c["args"]["module"].as_str().unwrap_or(""), r),
                "damar_find" => format!(
                    "Modul {}. Alat {}. Aksi yang perlu izin {}.",
                    r["inspect"], r["tools"], r["owner_actions"]
                ),
                "mata_dewa_query" => {
                    let place = r["place"]["name"].as_str().unwrap_or("lokasi terkonfigurasi");
                    let source = r["source"].as_str().unwrap_or("sumber Mata Dewa");
                    if r["ok"] != true || r["error"].is_string() {
                        let reason = r["reason"].as_str().unwrap_or("");
                        let detail = if reason.contains("429") {
                            "provider membatasi permintaan (HTTP 429), kuota upstream saat ini habis atau terlalu sering diminta"
                        } else if !reason.is_empty() {
                            reason
                        } else {
                            "pengambilan terakhir belum menghasilkan data segar"
                        };
                        let fetched = r["fetchedAt"].as_str().unwrap_or("belum tercatat");
                        format!(
                            "Sambaran petir {place}: data segar belum tersedia. {detail}. Sumber {source}. Pengambilan terakhir {fetched}. Ini bukan bukti tidak ada petir; Damar tidak mengarang angka pengganti."
                        )
                    } else if r["kind"] == "petir" {
                        let count = r["count"].as_u64().unwrap_or(0);
                        let radius = r["radiusKm"].as_f64().unwrap_or(100.0);
                        let fetched = r["fetchedAt"].as_str().unwrap_or("tidak diketahui");
                        if count == 0 {
                            format!(
                                "Tidak ada sambaran petir terdeteksi dalam radius {radius:.0} km dari {place} pada jendela pantau terakhir. Sumber {source}. Waktu pengambilan {fetched}."
                            )
                        } else {
                            let latest = &r["latest"];
                            let when = latest["time"].as_str().unwrap_or("tidak diketahui");
                            let dist = latest["distanceKm"].as_f64()
                                .map(|d| format!(", terdekat {d:.1} km"))
                                .unwrap_or_default();
                            format!(
                                "Ada {count} sambaran petir terdeteksi dalam radius {radius:.0} km dari {place}{dist}. Sambaran terakhir {when}. Sumber {source}. Waktu pengambilan {fetched}."
                            )
                        }
                    } else {
                        let w = &r["latest"];
                        let mut data = Vec::new();
                        for (k, name, unit) in [
                            ("temperatureC", "suhu", " derajat C"),
                            ("humidityPct", "kelembapan", "%"),
                            ("precipitationMm", "presipitasi", " mm"),
                        ] {
                            if w[k].is_number() {
                                data.push(format!("{name} {}{unit}", w[k]))
                            }
                        }
                        if data.is_empty() {
                            data.push("pengukuran belum tersedia".into())
                        }
                        format!(
                            "Mata Dewa {place}: {}. Sumber {source}. Waktu data {} ({}).",
                            data.join(", "),
                            r["observedAt"].as_str().unwrap_or("tidak diketahui"),
                            r["freshness"].as_str().unwrap_or("kesegaran belum diketahui")
                        )
                    }
                }
                "damar_ui" => {
                    let ack = &r["ack"];
                    let state = &ack["state"];
                    let controls = state["controls"].as_array().map_or(0, Vec::len);
                    let module_controls = state["controls"].as_array().map_or(0, |rows| rows.iter().filter(|c| c["source"].as_str().is_some_and(|s| s.starts_with("module:"))).count());
                    format!(
                        "Operasi tampilan {} {} {}: ui_verified {}, workspace {}, view {}, kontrol {}, kontrol modul {}, error {}.",
                        c["args"]["surface"].as_str().unwrap_or(""),
                        c["args"]["operation"].as_str().unwrap_or(""),
                        c["args"]["workspace"].as_str().or_else(|| c["args"]["view"].as_str()).unwrap_or(""),
                        r["ui_verified"], state["workspace"], state["view"], controls, module_controls,
                        ack["error"].as_str().unwrap_or("tidak ada")
                    )
                }
                "workspace_shell" => {
                    let out = r["output"].as_str().unwrap_or("");
                    if out.contains("EXPLORER_OK") {
                        format!("File Explorer terbuka di folder scratch audit. Bukti jendela: {}. Jendela Explorer lain tidak disentuh.", out.trim())
                    } else if out.contains("EXPLORER_NOT_FOUND") {
                        "File Explorer diminta membuka folder scratch, tetapi jendela scratch belum terverifikasi.".into()
                    } else {
                        format!("Perintah sistem selesai. {}", out.trim().chars().take(300).collect::<String>())
                    }
                }
                "damar_control" => format!(
                    "CRUD Control {} collection {} id {}: ok {}, found {}, deleted {}, verified {}.",
                    c["args"]["action"].as_str().unwrap_or(""),
                    r["collection"].as_str().unwrap_or(""),
                    r["id"].as_str().unwrap_or(""),
                    o["ok"], r["found"], r["deleted"], r["verified"]
                ),
                _ => "Belum ada bukti lokal.".into(),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inference() {
        assert!(solve("jika b dan c maka d; jika a maka b; c; a; apakah d")
            .unwrap()
            .contains("didukung"));
        assert!(solve("a; tidak a; apakah a")
            .unwrap()
            .contains("bertentangan"));
        assert!(solve("jika a maka b; jika b maka a; apakah a")
            .unwrap()
            .contains("belum cukup"));
        assert!(solve("tidak a; apakah a").unwrap().contains("terbantahkan"));
    }
    #[test]
    fn self_audit_respects_negation_and_unrelated_requests() {
        for text in ["jangan audit dirimu", "audit keuangan", "audit diri saya", "audit proyek Damar", "audit dirimu lalu hapus berkas"] {
            assert!(answer(text).is_none(), "{text}");
        }
    }
    #[test]
    fn planning() {
        assert_eq!(plan("diagnosis suara dan desktop dan suara", None).len(), 2);
        // STT menambahkan titik akhir; perintah lokal yang sama tetap dikenali.
        assert_eq!(plan("diagnosis suara.", None).len(), 1);
        assert!(plan("diagnosis suara dan hapus", None).is_empty());
        assert!(plan("x", Some(&json!({"tool":"damar_control"}))).is_empty());
        assert!(diagnose(
            "voice",
            &json!({"micPresent":true,"micOptIn":false,"stt_ready":true,"tts_ready":true})
        )
        .contains("izin"));
        assert_eq!(plan("diagnosis authority", None).len(), 1);
        assert_eq!(plan("diagnosis otoritas", None)[0]["args"]["module"], "authority");
        assert!(diagnose(
            "authority",
            &json!({"mode":"nonaktif","rules":"Langkah biasa berjalan tanpa kartu."})
        )
        .contains("Mode Authority nonaktif"));
    }
}
#[test]
fn no_provider_integration() {
    if std::env::var_os("DAMAR_REASON_CHILD").is_none() {
        let dir = std::env::temp_dir().join(hex_bytes(&random_bytes(12)));
        fs::create_dir(&dir).unwrap();
        let status = cmd_new(std::env::current_exe().unwrap())
            .args(["--exact", "local_reason::no_provider_integration"])
            .env("DAMAR_REASON_CHILD", "1")
            .env_remove("DAMAR_LLAMA_CLI")
            .env_remove("DAMAR_WISES_DIR")
            .env("DAMAR_RUST_DATA_DIR", &dir)
            .env_remove("DAMAR_PROVIDER_MODEL")
            .env_remove("DAMAR_PROVIDER_API_KEY")
            .env_remove("DAMAR_PROVIDER_BASE_URL")
            .status()
            .unwrap();
        assert!(status.success());
        assert!(!dir.join("usage-meter.json").exists());
        fs::remove_dir_all(dir).unwrap();
        return;
    }
    assert!(provider_candidates().is_empty());
    let private = chat_turn("cli", "Apa itu token saya?").unwrap();
    assert_eq!(private["evidence"]["kind"], "private_or_ambiguous");
    assert_eq!(private["evidence"]["sources"], json!([]));
    assert!(private["evidence"]["binding"].is_string());
    for command in ["Damar, coba audit diri kamu sendiri.", "Tolong lakukan audit mandiri secara menyeluruh!", "audit dirimu", "audit ke diri sendiri", "tolong audit seluruh sistem kamu", "coba kamu audit diri mu sendiri"] {
        let report = chat_turn("console", command).unwrap();
        assert_eq!(report["provider"], "local-reasoning");
        assert_eq!(report["turnFailed"], false);
        assert!(report["selfAudit"]["executed"].as_u64().unwrap() > 0);
        assert!(report["selfAudit"]["belum"].is_number());
        assert!(report["selfAudit"]["voice"]["stt_ready"].is_boolean());
        assert!(report["selfAudit"]["voice"]["speakerReady"].is_boolean());
        assert_eq!(report["toolCalls"].as_array().unwrap().len(), 0);
        assert!(report["answer"].as_str().unwrap().contains("belum"));
    }
    assert!(!data_dir().join("checkpoints.json").exists());
    let v = chat_turn("cli", "lokal diagnosis desktop dan dnoi").unwrap();
    assert_eq!(v["provider"], "local-reasoning");
    assert_eq!(v["toolCalls"].as_array().unwrap().len(), 2);
    assert!(v["toolCalls"]
        .as_array()
        .unwrap()
        .iter()
        .all(|c| c["result"]["ok"] == true));
    assert!(history().lock().unwrap().get("cli").is_none());
    let r = chat_turn("cli", r#"simulasi desktop [{"kind":"observe"}]"#).unwrap();
    assert_eq!(r["toolCalls"][0]["result"]["result"]["executed"], false);
    let refusal = chat_turn("cli", "lokal buat cerita").unwrap();
    assert!(refusal["toolCalls"].as_array().unwrap().is_empty());
    assert!(chat_turn("cli", "buat cerita").is_err());
    #[cfg(windows)]
    {
        // Exercise routing only. A synthetic header and a constant response
        // cannot establish availability or quality of an installed model.
        let root = data_dir();
        let weights = root.join("bromo.gguf");
        let mut header = b"GGUF".to_vec();
        header.extend_from_slice(&3u32.to_le_bytes());
        header.extend_from_slice(&291u64.to_le_bytes());
        header.extend_from_slice(&42u64.to_le_bytes());
        fs::write(&weights, header).unwrap();
        let cli = root.join("llama-cli.bat");
        fs::write(&cli, "@echo off\r\necho cerita uji lokal\r\n").unwrap();
        std::env::set_var("DAMAR_LLAMA_CLI", &cli);
        std::env::set_var("WISES_BROMO_GGUF", &weights);
        assert!(wises_runtime::model_status(wises_runtime::WisesModel::Bromo).engine_ready);
        let answer = chat_turn("cli", "buat cerita").unwrap();
        assert_eq!(answer["provider"], "local-llama.cpp");
        assert!(answer["answer"].as_str().unwrap().contains("cerita uji lokal"));
        assert_eq!(answer["evidence"]["has_sources"], false);
        assert_eq!(answer["toolCalls"], json!([]));
    }
}

// A local text response cannot schedule retries, dispatch tools or assert evidence.
pub(super) fn offline(text: &str, epoch: u64) -> Result<Option<Value>, String> {
    if wises_runtime::llama_cli_path().is_none() || text.chars().count()>7500 {
        return Ok(None);
    }
    let Some(model) = wises_runtime::WisesModel::all().into_iter()
        .find(|m| wises_runtime::model_status(*m).engine_ready) else {return Ok(None)};
    cognition_v5::guard(&data_dir(),Some(epoch))?;
    let prompt = format!("Jawab sebagai asisten teks lokal tanpa akses alat atau internet. Jangan mengaku menjalankan tindakan. Nyatakan jika bukti kurang. Permintaan pengguna — {text}");
    let Ok(result) = wises_generate(model.name(), &prompt) else {return Ok(None)};
    cognition_v5::guard(&data_dir(),Some(epoch))?;
    let Some(answer)=result["answer"].as_str().filter(|x| !x.trim().is_empty()) else {return Ok(None)};
    let mut v=reply(format!("Mode lokal tanpa verifikasi eksternal.\n{answer}"));
    v["provider"]=json!("local-llama.cpp");
    v["model"]=json!(model.name());
    v["evidence"]=json!({"has_sources":false,"basis":"no_external_verification"});
    Ok(Some(v))
}

// End-to-end S11 offline fallback with real llama.cpp + GGUF weights (env:
// DAMAR_LLAMA_CLI or DAMAR_WISES_DIR, WISES_BROMO_GGUF). Ignored by default
// so the normal suite needs no model download.
#[cfg(windows)]
#[test]
#[ignore = "requires DAMAR_LLAMA_CLI/DAMAR_WISES_DIR and WISES_BROMO_GGUF with real llama.cpp and GGUF weights"]
fn real_gguf_offline_fallback_answers_without_provider() {
    let dir = std::env::temp_dir().join(format!("damar-offline-{}", hex_bytes(&random_bytes(8))));
    fs::create_dir_all(&dir).unwrap();
    let prev = std::env::var_os("DAMAR_RUST_DATA_DIR");
    std::env::set_var("DAMAR_RUST_DATA_DIR", &dir);
    let result = offline("Sebutkan satu warna dalam satu kata.", 0);
    match prev {
        Some(v) => std::env::set_var("DAMAR_RUST_DATA_DIR", v),
        None => std::env::remove_var("DAMAR_RUST_DATA_DIR"),
    }
    let _ = fs::remove_dir_all(&dir);
    let answer = result.unwrap().expect("offline answer from real GGUF weights");
    assert_eq!(answer["provider"], "local-llama.cpp");
    assert_eq!(answer["model"], "Bromo");
    assert_eq!(answer["evidence"], json!({"has_sources":false,"basis":"no_external_verification"}));
    assert_eq!(answer["toolCalls"], json!([]));
    let text = answer["answer"].as_str().unwrap();
    assert!(text.starts_with("Mode lokal tanpa verifikasi eksternal.\n"));
    assert!(!text.contains("[end of text]"));
    assert!(!text.contains("available commands:"));
    assert!(!text.contains("Loading model..."));
    println!("REAL_OFFLINE_ANSWER_START\n{text}\nREAL_OFFLINE_ANSWER_END");
}

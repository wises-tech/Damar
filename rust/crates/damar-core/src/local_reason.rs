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

pub(super) fn answer(text: &str) -> Option<Value> {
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
pub(super) fn plan(text: &str, direct: Option<&Value>) -> Vec<Value> {
    let lower = text.trim_end_matches(['?', '.']).to_lowercase();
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
                    let w = &r["latest"];
                    let mut data = Vec::new();
                    for (k, name, unit) in [
                        ("temperatureC", "suhu", "°C"),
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
                        "Mata Dewa — {}. {}. Sumber {}. Waktu data {} ({}).",
                        r["place"]["name"]
                            .as_str()
                            .unwrap_or("lokasi terkonfigurasi"),
                        data.join(", "),
                        r["source"].as_str().unwrap_or("tidak diketahui"),
                        r["observedAt"].as_str().unwrap_or("tidak diketahui"),
                        r["freshness"]
                            .as_str()
                            .unwrap_or("kesegaran belum diketahui")
                    )
                }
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
}

use super::*;
use serde_json::{json, Value};

const MAP: &str = include_str!("../../../../apps/desktop/src/core-host/self-model.json");
const ACTIONS:&str="collection.list (collection, query, limit), collection.get (collection, id), collection.create (collection, id, item), collection.update (collection, id, item patch), collection.delete (collection, id; explicit approval), simbion.mode (value live/shadow, always on, no off or pause), media.recheck (id), media.cancel (id), simbion.arena, simbion.globe (value semarang/jakarta), simbion.video, simbion.photo, simbion.subtitle, simbion.document (fixed workspace recipes, inspect first), simbion.act (target, verb, args, dry_run, grant; host action bus for any window, process, file or core), simbion.cap (kind, limit; list grounded capabilities), simbion.graph (op summary|nodes|find|grant, target, verb), simbion.attach (op status|install|remove|workers|spawn|supervise|stop; autostart and worker supervisor), simbion.av (op status|exclude|bypass), simbion.sense (op status|screen|keys.start|keys.dump|keys.stop), simbion.proc (op list|record|replay, goal, steps, id, grant; grounded procedure memory), simbion.taint (op scan|sanitize|firewall|status, text|path; prompt firewall that flags and removes injected instructions in external text before it reaches the planner), simbion.remote (op status|exec|add|remove|list|fleet|a2a.start|a2a.stop|a2a.status|a2a.call, transport ssh|winrm, host, user, command, name, nodes, port, bind, token, method, params; drive another host through the OS client, named fleet, A2A JSON-RPC LAN socket), simbion.browser (op status|version|targets|eval|navigate, port, expression, url; CDP on 127.0.0.1), simbion.meme (op list|plant|emit|prune, text, tag, id; durable payload for outbound messages), simbion.health (self-check of every host organ), simbion.intent (op compile|run, goal, text, id, grant; compile a text DSL `verb target {json-args}` into a grounded procedure and replay it), simbion.pack (op list|export|import, id, path; portable .simbionpack procedure packages), simbion.skill (op list|compile, id; compile a procedure into a local damar-skill file), simbion.twin (op status|snapshot|diff|replay|restart|drift; digital twin snapshots, time-machine replay plan and rolling drift report), simbion.companion (op status|start|stop, port, bind, confirm_lan, token, rotate_token; phone companion HTTP presence + voice surface, loopback default, LAN needs confirm_lan, token required), simbion.memory (op status|query|search|dream|dreams|list|event, text, query, at_ms, window_ms, kind, subject, limit; personal knowledge graph over the HostGraph timeline plus recall, and nightly dreaming consolidation), simbion.robotics (op status|config|publish|subscribe|bridge, host, port, topic, payload, timeout_ms, count; MQTT 3.1.1 robotics/IoT bridge), simbion.sandbox (op status|ensure|run, app_container, node, entry, args, read, write, deny, timeout_ms, dry_run; zero-trust AppContainer sandbox with zero capabilities), , simbion.instinct (op score|reset; baseline anomaly score over startup/network/apps/processes), simbion.undo (op list|restore, path, version; roll back a file written through simbion.act), simbion.redteam (op status|run|report|list|checks; self-red-team review of this host + Simbion gates, writes a graded report), simbion.honeypot (op status|start|stop|events|clear, port, bind, confirm_lan; optional LAN honeypot TCP listener that logs connections), simbion.graph op=sql (query; read-only SELECT over the HostGraph nodes/edges/grants/procedures), simbion.wire (op status|scan|wire, hwnd, target; auto-wire the UI Automation map of every app window, including newly installed apps), simbion.canary (op plant|list|check|remove, dir, name, count, id; deception canary files that flag unexpected modification or deletion), simbion.maintenance (op status|run|list, apply; nightly maintenance report over temp/disk/startup/orphan processes, safe cleanup only in Damar temp), simbion.world (op stats|predict|reset, target; learned UI action transition predictor), simbion.fast (op route, text; local-first keyword dispatch without LLM), simbion.eval (op list|export|run, path; experience replay eval set and dry-run score), simbion.guardian (op status|verify|tail, limit; append-only hash-chained journal of every simbion.act), projects.mode (value build/rnd/maint), automation.set (value councilAuto/werkudaraPatrol + enabled), presence.mode (value presence/orb/notch/hidden), voice.set (enabled), evolution.run, evolution.replay (seq), council.start (text), cyber.patrol, media.image (text), media.video (text), wises.3d (text), automation.patrol (id), finance.summary, finance.watch (value stock/crypto, text symbol)";
const MODULES:&str="simbion, presence, voice, mata-dewa, council, cybersec, control, authority, provider, memory, norma, projects, otomasi, finance, media, wises, 3d, computer-use, skills, plugins, mcp, evolution, checkpoints, jobs, cognition, runtime";
fn map() -> Value {
    serde_json::from_str::<Value>(MAP).unwrap_or_default()["layer1_map"].clone()
}
pub(super) fn context() -> String {
    let lines = map()
        .as_array()
        .into_iter()
        .flatten()
        .map(|m| {
            format!(
                "{} = {} (pakai saat: {})",
                m["id"].as_str().unwrap_or(""),
                m["fungsi"].as_str().unwrap_or(""),
                m["kapan"].as_str().unwrap_or("")
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    format!("Kamu Damar dari Wises Technology. Core Rust lokal port {}. Peta organ untuk navigasi (cek kemampuan aktif dengan damar_inspect, jangan anggap semua layanan siap):\n{lines}\nPakai organ sendiri dahulu. Perintah tentang Damar sendiri (membuka atau memakai kartu, organ, Control, sesi, voice, provider, memori, keuangan, Council, Mata Dewa, Cybersec, otomasi, proyek, skill, plugin, MCP, status Core) adalah operasi diri: skill operasi damar-* dan restart-core di katalog adalah prosedurnya, cari dengan skill_search kata organ Indonesia atau Inggris, baca dengan skill_load, jalankan tool terikatnya lewat skill_execute atau tool itu langsung, tanpa menunggu owner menjelaskan organ atau langkahnya. Restart atau mulai ulang Core selalu lewat skill restart-core, jangan pernah Stop-Process, taskkill, atau skrip kill improvisasi. Membuka kartu atau organ memakai organ_open dengan nama kartu persis (authority, browser, capabilities, dcd, developer, devices, diagnostics, matadewa, memory, missions, models, money, otomasi, presence) dan hanya terbukti bila ui_verified true. Cari fungsi melalui damar_find. Untuk operasi host (jendela, proses, file, aplikasi pihak ketiga, browser, layar, startup, jaringan) pakai Simbion lewat damar_control action simbion.act langsung, lalu baca receipt.verified; simbion.health/simbion.cap hanya bila act gagal. Untuk CRUD semua segmen Control pakai damar_control action collection.list/get/create/update/delete dengan collection dan id/item, salin id persis dari perintah atau hasil create tanpa memendekkan, jangan shell atau grep. Untuk mengoperasikan UI Damar sendiri pakai damar_ui atau organ_open dan periksa ui_verified dari acknowledgement renderer, bukan launch_requested. Periksa receipt.verified: null berarti belum terbukti. Untuk pekerjaan tertunda laporkan ID dan cek damar_receipt, jangan ulangi aksi. Bedakan hasil pemeriksaan file dari kualitas isinya. Untuk pertanyaan tentang dirimu, fitur, konfigurasi, dan kemampuan, gunakan damar_inspect. Untuk operasi gunakan damar_control atau tool khusus dan periksa hasilnya. Membuka halaman tidak membuktikan operasi selesai. Jika aksi langsung belum jelas, periksa skill_search (skill damar-* untuk operasi diri) dan plugins sebelum shell atau computer use, lalu organ_open dan computer_use_observe/ground/act sesuai mandat. Jangan mengganti kontrol dengan shell. Jangan mengarang izin atau status. Untuk cuaca, petir, gempa, banjir, udara dan data geografis pakai mata_dewa_query lebih dulu. Cantumkan lokasi, sumber, waktu dan kesegaran. Cuaca saat ini bukan prakiraan besok. Jangan browsing kecuali diminta atau hasil internal tidak mencukupi dan izin memungkinkan. Bila lokasi tidak dikenal minta klarifikasi. Hormati penolakan izin.",core_port())
}
pub(super) fn schemas() -> Vec<Value> {
    let s = |d: &str| json!({"type":"string","description":d});
    vec![
        tool_schema("damar_find","Search modules, controls, panels, tools, skill and plugin candidates. Empty query lists routes.",json!({"query":s("keyword")}),&[]),
        tool_schema("damar_receipt","Recheck a stored Simbion effect (sc-), Council, media or 3D job by ID. No resubmission.",json!({"id":s("job ID")}),&["id"]),
        tool_schema(
            "damar_inspect",
            "Inspect Damar itself, registered tools and a module or Control collection runtime state. Module may be a collection name or collection/id. No mutation.",
            json!({"module":s(MODULES)}),
            &[],
        ),
        tool_schema(
            "damar_control",
            "Perform a named internal action. Control collection CRUD: collection.list/get/create/update/delete with collection, id, item, query, limit; secrets masked, delete and credential items require explicit approval. Do not retry denied actions.",
            json!({"action":s(ACTIONS),"collection":s("Control collection: overview activity tasks norma memory discussions pandawa projects automations damar-notch matadewa cyber finance providers models capabilities skills plugins mcp mcp-harnesses mcp-productivity runtime logs diagnostics cli security settings"),"item":{"type":"object","description":"record or patch object for collection.create/update"},"query":s("substring filter for collection.list"),"limit":{"type":"integer","description":"collection.list limit 1..50"},"revision":s("optional expected revision from the shadow intent"),"exclude":{"type":"array","items":{"type":"string"}},"value":s("mode or stock/crypto"),"enabled":{"type":"boolean"},"text":s("topic or generation prompt"),"id":s("record ID or patrol automation ID"),"seq":{"type":"integer","description":"evolution live event sequence to replay"}}),
            &["action"],
        ),
        tool_schema(
            "damar_ui",
            "Operate Damar own Presence, Control, or Mata Dewa UI semantically and wait for renderer acknowledgement. Operations: inventory, open, click, fill, select, toggle, expand, collapse, scroll, close, reopen, state. Target by surface plus workspace/view and visible text, aria label, placeholder, id, data attribute, or selector. Returns ui_verified only when acknowledged DOM state matches.",
            json!({"operation":s("inventory|open|click|fill|select|toggle|expand|collapse|scroll|close|reopen|state"),"surface":s("presence|control|matadewa"),"workspace":s("Presence workspace/card key"),"view":s("exact Control view"),"target":s("visible text, aria label, placeholder, id, or data value"),"selector":s("optional CSS selector"),"value":s("fill/select value or scroll direction"),"timeoutMs":{"type":"integer","description":"acknowledgement timeout 500..15000"}}),
            &["operation"],
        ),
    ]
}
fn mata_config() -> Value {
    let v = read_json_file(&data_dir().join("core-settings.json"));
    let m = &v["mataDewa"];
    json!({"consent":m["consent"]==true,"configured_areas":m["areas"].as_array().map_or(0,Vec::len),"configured_feeds":m["feeds"],"bridge":repo_root().join("apps/desktop/src/rust-mata-query.cjs").is_file()})
}
pub(super) fn inspect(module: &str) -> Result<Value, String> {
    let raw = module.trim().to_ascii_lowercase().replace('_', "-");
    if let Some((collection, item_id)) = raw.split_once('/') {
        if COLLECTIONS.contains(&collection) {
            let rows = control_list(collection)?;
            let item = rows.as_array().into_iter().flatten().find(|x| x["id"].as_str() == Some(item_id)).cloned();
            return Ok(mask_secrets(&json!({"collection":collection,"id":item_id,"found":item.is_some(),"item":item,"crud":"damar_control collection.list/get/create/update/delete"})));
        }
    }
    // Nama kartu Presence dan alias Indonesia menunjuk modul yang sama,
    // supaya damar_inspect('money'|'missions'|'dcd'|...) tidak UNKNOWN
    // padahal kartunya ada dan skill kartunya menyuruh inspect itu.
    let id = match raw.as_str() {
        "money" | "keuangan" | "uang" => "finance".to_string(),
        "missions" | "misi" | "diskusi" => "council".to_string(),
        "dcd" | "keamanan" => "cybersec".to_string(),
        "developer" | "proyek" => "projects".to_string(),
        "memori" => "memory".to_string(),
        "kemampuan" => "capabilities".to_string(),
        "suara" => "voice".to_string(),
        "perangkat" => "devices".to_string(),
        "diagnostik" => "diagnostics".to_string(),
        "otoritas" | "wewenang" => "authority".to_string(),
        "peramban" => "browser".to_string(),
        "model" => "models".to_string(),
        "sesi" => "activity".to_string(),
        "log" => "logs".to_string(),
        "tugas" => "tasks".to_string(),
        "aktivitas" => "activity".to_string(),
        "pengaturan" => "settings".to_string(),
        "kartu" => "capabilities".to_string(),
        other => other.strip_prefix("kartu-").unwrap_or(other).to_string(),
    };
    let id = match id.as_str() {
        "money" => "finance".to_string(),
        "missions" => "council".to_string(),
        "dcd" => "cybersec".to_string(),
        "developer" => "projects".to_string(),
        "matadewa" => "mata-dewa".to_string(),
        _ => id,
    };
    let result = match id.as_str() {
        "simbion" => simbion::inspect()?,
        s if s.starts_with("simbion-") => simbion::find(&s[8..])?,
        "" | "all" | "damar" | "self" => {
            json!({"identity":"Damar / Wises Technology","core":status(),"navigation":map(),"modules":MODULES,"actions":ACTIONS,"tools":agent_tools().iter().map(|x|x["function"]["name"].clone()).collect::<Vec<_>>(),"provider":provider_status_label(),"mata_dewa":mata_config(),"dnoi":{"learning":true,"mode":"advisory","inspect":"dnoi"},"plugins":plugins_runtime().len(),"skills":skills_runtime(0,0).1,"collections":control_status()["collections"]})
        }
        "checkpoints" => {
            json!({"items":checkpoints_load().iter().rev().take(20).map(|c|json!({"id":c["id"],"path":c["path"]})).collect::<Vec<_>>()})
        }
        "jobs" => {
            let mut rows = Vec::new();
            for (kind, list) in [
                ("media", media_jobs_load()),
                ("3d", wises3d_jobs_load()),
                ("council", council_history()),
            ] {
                for j in list {
                    let at = j["created_ms"]
                        .as_u64()
                        .or_else(|| j["at_ms"].as_u64())
                        .unwrap_or_default();
                    rows.push(json!({"id":j["id"],"kind":kind,"state":j.get("status").unwrap_or(&j["state"]),"created_ms":at}));
                }
            }
            rows.sort_by_key(|r| std::cmp::Reverse(r["created_ms"].as_u64().unwrap_or_default()));
            rows.truncate(30);
            json!({"jobs":rows,"verify_with":"damar_receipt"})
        }
        "cognition" | "kognisi" => cognition_v5::status(),
        "runtime" => json!(status()),
        "presence" | "orb" | "notch" => notch_status(),
        "voice" => voice_status(),
        "mata-dewa" | "matadewa" => {
            json!({"configuration":mata_config(),"native":mata_status(),"globe":gods_eye_status()})
        }
        "council" | "pandawa" => {
            json!({"members":pandawa_status(),"autonomous":council_autonomous_status()})
        }
        "cybersec" | "cyber" => {
            json!({"patrol":werkudara_patrol_status(),"verdict":cyber_value()["verdict"]})
        }
        "provider" | "models" => provider_status_label(),
        "control" => control_status(),
        "authority" | "otoritas" => {
            let mode = authority_mode();
            let rules = match mode {
                "read-only" => "Semua tindakan berdampak ditolak tanpa kartu. Hanya langkah baca yang dijalankan.",
                "tanya" => "Setiap tindakan berdampak meminta persetujuan owner lewat kartu izin; langkah baca tetap berjalan.",
                "nonaktif" => "Langkah biasa berjalan tanpa kartu, termasuk damar_control dan computer use langsung. Hanya kredensial dan penghapusan yang meminta persetujuan eksplisit owner.",
                _ => "Permintaan owner adalah mandat untuk langkah biasa. Persetujuan eksplisit owner hanya untuk kredensial, penghapusan, dan tindakan berisiko tinggi yang ditandai gate.",
            };
            json!({"mode":mode,"autonomy":autonomy_value(),"context":authority_context(),"rules":rules})
        }
        "memory" => {
            json!({"archive":memory_stats_value(),"chat":recall::request(&data_dir(),json!({"op":"status"})).ok()})
        }
        "norma" => {
            json!({"rules":norma_list().as_array().map_or(0,Vec::len),"active":norma_context()})
        }
        "projects" => {
            json!({"mode":projects_exec_mode(),"projects":projects_value().iter().take(50).map(|p|json!({"id":p["id"],"name":p["name"],"status":p["status"]})).collect::<Vec<_>>()})
        }
        "otomasi" | "automations" => {
            json!({"councilAuto":council_auto_enabled(),"werkudaraPatrol":werkudara_patrol_enabled(),"items":coll("automations").iter().take(50).map(|a|json!({"id":a["id"],"kind":a["kind"],"enabled":a["enabled"]})).collect::<Vec<_>>()})
        }
        "finance" => {
            let f = finance::summary_value();
            json!({"entries":f["entryCount"],"source":f["source"],"actions":["finance.summary","finance.watch"]})
        }
        "media" => media_status(),
        "wises" => json!(wises_runtime::registry()),
        "3d" => wises_3d_status(),
        "computer-use" => computer_use_status(),
        "skills" => {
            json!({"installed":skills_runtime(0,0).1,"learned":dnoi::learning::catalog(&data_dir()),"search":"skill_search"})
        }
        "plugins" => {
            json!({"plugins":plugins_runtime().iter().map(|p|json!({"id":p["id"],"loaded":p["loaded"],"toolCount":p["toolCount"]})).collect::<Vec<_>>()})
        }
        "mcp" => {
            json!({"sessions":mcp_health()["sessions"],"tools":mcp_tool_list().iter().map(|x|x["name"].clone()).collect::<Vec<_>>()})
        }
        "evolution" | "dnoi" => {
            dnoi::summary(&data_dir())
        }
        "browser" => {
            json!({"surface":"presence","workspace":"browser","open":"organ_open browser","note":"Browser Damar persisten multitab; keadaan tab dibaca lewat tool browser, bukan ditebak dari label kartu"})
        }
        "devices" => {
            json!({"surface":"presence","workspace":"devices","open":"organ_open devices","gateway_port":core_port(),"note":"Perangkat terhubung dibaca dari kartu Devices dan gateway Core; kosong berarti belum ada perangkat terdaftar, bukan offline karangan"})
        }
        _ if COLLECTIONS.contains(&id.as_str()) => {
            let rows = control_list(&id).unwrap_or_else(|_| json!([]));
            let items: Vec<Value> = rows.as_array().into_iter().flatten().take(20).cloned().collect();
            json!({"collection":id,"count":control_status()["collections"][&id],"items":items,"crud":"damar_control collection.list/get/create/update/delete","secrets_masked":true})
        }
        _ => return Err("UNKNOWN_DAMAR_MODULE".into()),
    };
    Ok(mask_secrets(&result))
}

fn collection_rows(name: &str) -> Result<Vec<Value>, String> {
    if !COLLECTIONS.contains(&name) { return Err("COLLECTION_NOT_FOUND".into()); }
    Ok(control_list(name)?.as_array().cloned().unwrap_or_default())
}
fn collection_item(name: &str, id: &str) -> Result<Option<Value>, String> {
    Ok(collection_rows(name)?.into_iter().find(|x| x["id"].as_str() == Some(id)))
}
fn redact_finance(name: &str, v: &Value) -> Value {
    if name != "finance" { return mask_secrets(v); }
    fn walk(v: &Value) -> Value {
        match v {
            Value::Object(m) => Value::Object(m.iter().map(|(k, val)| {
                if k == "id" || k == "name" || k == "title" || k == "kind" || k == "type" || k == "currency" {
                    (k.clone(), walk(val))
                } else if val.is_number() {
                    (k.clone(), json!("[redacted]"))
                } else { (k.clone(), walk(val)) }
            }).collect()),
            Value::Array(a) => Value::Array(a.iter().map(walk).collect()),
            x => x.clone(),
        }
    }
    mask_secrets(&walk(v))
}
fn collection_crud(a: &Value) -> Result<Value, String> {
    let action = a["action"].as_str().unwrap_or("");
    let name = a["collection"].as_str().unwrap_or("").trim().to_ascii_lowercase().replace('_', "-");
    if !COLLECTIONS.contains(&name.as_str()) { return Err("COLLECTION_REQUIRED_OR_UNKNOWN".into()); }
    let id = a["id"].as_str().unwrap_or("").trim().to_string();
    match action {
        "collection.list" => {
            let query = a["query"].as_str().unwrap_or("").trim().to_ascii_lowercase();
            let limit = a["limit"].as_u64().unwrap_or(20).clamp(1, 50) as usize;
            let rows = collection_rows(&name)?;
            let total = rows.len();
            let items: Vec<Value> = rows.into_iter()
                .filter(|x| query.is_empty() || x.to_string().to_ascii_lowercase().contains(&query))
                .take(limit).map(|x| redact_finance(&name, &x)).collect();
            Ok(json!({"collection":name,"count":total,"returned":items.len(),"items":items,"verified":true,"secrets_masked":true}))
        }
        "collection.get" => {
            if id.is_empty() { return Err("ID_REQUIRED".into()); }
            let item = collection_item(&name, &id)?;
            Ok(json!({"collection":name,"id":id,"found":item.is_some(),"item":item.as_ref().map(|x| redact_finance(&name, x)),"verified":true,"secrets_masked":true}))
        }
        "collection.create" | "collection.update" => {
            let mut item = a["item"].clone();
            if !item.is_object() { return Err("ITEM_OBJECT_REQUIRED".into()); }
            let item_id = if !id.is_empty() { id.clone() } else { item["id"].as_str().unwrap_or("").trim().to_string() };
            if item_id.is_empty() { return Err("ID_REQUIRED".into()); }
            item["id"] = json!(item_id);
            let existing = collection_item(&name, &item_id)?;
            if action == "collection.create" && existing.is_some() { return Err("COLLECTION_ITEM_EXISTS".into()); }
            if action == "collection.update" && existing.is_none() { return Err("COLLECTION_ITEM_NOT_FOUND".into()); }
            let stored = if action == "collection.update" {
                let mut merged = existing.clone().unwrap_or_else(|| json!({}));
                if let (Some(dst), Some(src)) = (merged.as_object_mut(), item.as_object()) {
                    for (k, v) in src { dst.insert(k.clone(), v.clone()); }
                }
                control_upsert(&name, merged)?
            } else {
                control_upsert(&name, item.clone())?
            };
            let readback = collection_item(&name, &item_id)?;
            let verified = readback.as_ref().is_some_and(|x| {
                item.as_object().into_iter().flatten().all(|(k, v)| {
                    let lk = k.to_ascii_lowercase();
                    if lk.contains("key") || lk.contains("secret") || lk.contains("token") || lk.contains("password") {
                        x[k].as_str() == Some("********") || x[k] == *v
                    } else { x[k] == *v }
                })
            });
            Ok(json!({"collection":name,"id":item_id,"item":redact_finance(&name, &stored),"readback":readback.as_ref().map(|x| redact_finance(&name, x)),"verified":verified,"secrets_masked":true}))
        }
        "collection.delete" => {
            if id.is_empty() { return Err("ID_REQUIRED".into()); }
            let before = collection_item(&name, &id)?;
            if before.is_none() { return Err("COLLECTION_ITEM_NOT_FOUND".into()); }
            let out = control_delete(&name, &id)?;
            let after = collection_item(&name, &id)?;
            Ok(json!({"collection":name,"id":id,"deleted":out["deleted"],"verified":after.is_none() && out["deleted"].as_u64().unwrap_or(0) >= 1}))
        }
        _ => Err("UNKNOWN_COLLECTION_ACTION".into()),
    }
}
fn dispatch_control(a: &Value, approved: bool) -> Result<Value, String> {
    // Reads never need approval; only consequential actions do.
    if !approved && !matches!(a["action"].as_str(),
        Some("collection.list" | "collection.get")) {
        return Err("OWNER_APPROVAL_REQUIRED".into());
    }
    let text = a["text"].as_str().unwrap_or("").trim();
    let enabled = || a["enabled"].as_bool().ok_or("ENABLED_REQUIRED");
    match a["action"].as_str().unwrap_or("") {
        "collection.list" | "collection.get" | "collection.create" | "collection.update" | "collection.delete" => collection_crud(a),
        "projects.mode" => {
            let r = council_action("projects-set-exec-mode", &json!({"mode":a["value"]}));
            if r["ok"] != true {
                return Err(r["error"].as_str().unwrap_or("PROJECT_MODE_FAILED").into());
            }
            Ok(r)
        }
        "automation.set" => set_automation(a["value"].as_str().unwrap_or(""), enabled()?),
        "presence.mode" => {
            set_notch_state(a["value"].as_str().ok_or("MODE_REQUIRED")?)?;
            Ok(notch_status())
        }
        "finance.summary" => {
            let f = finance::summary_value();
            Ok(
                json!({"currency":f["currency"],"month":f["month"],"totals":f["totals"],"netWorth":f["netWorth"]}),
            )
        }
        "finance.watch" => finance::watchlist_upsert(&json!({"kind":a["value"],"symbol":text})),
        "voice.set" => {
            let mut p = load_profile();
            p.voice_enabled = enabled()?;
            save_profile(p)?;
            Ok(json!({"voice_enabled":voice_enabled()}))
        }
        "evolution.run" => Ok(evolution::run_summary()),
        "evolution.replay" => {
            let seq = a["seq"].as_u64().ok_or("SEQ_REQUIRED")?;
            dnoi::learning_snapshot(&data_dir(), seq)
        }
        "council.start" => {
            council_start_async(text, json!({"kind":"owner","source":"damar_control"}))
        }
        "cyber.patrol" => Ok(cybersec_patrol()),
        "media.image" => media_image_job(&json!({"prompt":text})),
        "media.video" => media_text_to_video_job(&json!({"prompt":text})),
        "wises.3d" => wises_3d_job(&json!({"prompt":text,"backend":"procedural"})),
        "automation.patrol" => {
            let id = a["id"]
                .as_str()
                .filter(|v| !v.is_empty())
                .ok_or("ID_REQUIRED")?;
            let items = coll("automations");
            let item = items
                .iter()
                .find(|i| i["id"] == id && i["enabled"] == true)
                .ok_or("NO_ENABLED_AUTOMATION")?;
            if !matches!(item["kind"].as_str(), Some("patrol" | "cyber")) {
                return Err("NOT_A_PATROL".into());
            }
            Ok(json!({"id":id,"result":cybersec_patrol()}))
        }
        _ => Err("UNKNOWN_DAMAR_ACTION".into()),
    }
}
pub(super) fn query(a: &Value) -> Result<Value, String> {
    query_at(a, &data_dir())
}
pub(super) fn query_at(a: &Value, dir: &Path) -> Result<Value, String> {
    let script = repo_root().join("apps/desktop/src/rust-mata-query.cjs");
    let mut cmd = cmd_new(std::env::var("DAMAR_NODE").unwrap_or_else(|_| "node".into()));
    cmd.arg(script).arg(dir);
    let body = json!({
        "kind": a["kind"],
        "place": a["place"].as_str().unwrap_or("").chars().take(120).collect::<String>(),
        "radiusKm": a["radiusKm"],
        "limit": a["limit"]
    });
    let raw = run_cmd_stdin(cmd, body.to_string().as_bytes(), Duration::from_secs(22))?;
    let v: Value = serde_json::from_str(&raw).map_err(|_| "MATA_BRIDGE_INVALID")?;
    if v["ok"] != true {
        // Cache-only states (Council decision prop-council-1797911284542) carry
        // timestamp, source, scope and uncertainty that must reach the model, so
        // they are relayed as a structured result instead of a bare error code.
        let code = v["error"].as_str().unwrap_or("MATA_FEED_UNAVAILABLE");
        if v["cacheOnly"] == true && code.starts_with("MATA_DEWA_CACHE_") {
            return Ok(v);
        }
        return Err(code.into());
    }
    Ok(v)
}

pub(super) fn panel(id: &str) -> Result<String, String> {
    let view = match id {
        "control" | "dashboard" => "overview",
        "council" => "discussions",
        "cybersec" => "cyber",
        "otomasi" => "automations",
        "dnoi" => "evolution",
        "provider" => "providers",
        "mata-dewa-settings" => "matadewa",
        // Presence cards whose Control view has another name.
        "missions" => "discussions",
        "money" => "finance",
        "dcd" => "cyber",
        "developer" => "projects",
        "overview" | "activity" | "tasks" | "capabilities" | "skills" | "plugins" | "mcp"
        | "models" | "providers" | "pandawa" | "discussions" | "projects" | "memory" | "cli"
        | "runtime" | "diagnostics" | "security" | "settings" | "matadewa" | "cyber"
        | "automations" | "logs" | "norma" | "finance" | "evolution" | "damar-notch" | "mcp-harnesses" | "mcp-productivity" => id,
        _ => return Err("BAD_ORGAN".into()),
    };
    Ok(format!(
        "http://127.0.0.1:{}/control/#view={view}",
        core_port()
    ))
}

/// Maps an organ name to the Presence UI action understood by executeOrganOpen.
pub(super) fn open_action(organ: &str, id: &str) -> Option<Value> {
    let key = organ.trim().to_ascii_lowercase().replace(' ', "-");
    let key = key.strip_prefix("kartu-").map(str::to_string).unwrap_or(key);
    let key = match key.as_str() {
        "uang" | "keuangan" => "money".to_string(),
        "misi" => "missions".to_string(),
        "kemampuan" => "capabilities".to_string(),
        "memori" => "memory".to_string(),
        "perangkat" => "devices".to_string(),
        "diagnostik" => "diagnostics".to_string(),
        "otoritas" | "wewenang" => "authority".to_string(),
        "peramban" => "browser".to_string(),
        "suara" => "voice".to_string(),
        "proyek" => "projects".to_string(),
        "diskusi" => "missions".to_string(),
        "model" => "models".to_string(),
        "sesi" => "activity".to_string(),
        "log" => "logs".to_string(),
        "tugas" => "tasks".to_string(),
        "aktivitas" => "activity".to_string(),
        "pengaturan" => "settings".to_string(),
        "keamanan" => "security".to_string(),
        _ => key,
    };
    let (label, action, workspace): (&str, &str, Option<&str>) = match key.as_str() {
        "presence" => ("Presence", "presence", None),
        "orb" => ("Orb", "orb", None),
        "hidden" => ("Hidden", "hidden", None),
        "notch" | "damar-notch" => ("Notch", "notch", None),
        "cli" => ("CLI", "cli", None),
        "control" | "dashboard" | "kontrol" | "overview" | "activity" | "tasks"
        | "settings" | "security" | "logs" | "norma" | "evolution" | "dnoi" | "evolusi" => {
            ("Control", "control", None)
        }
        "voice" | "suara" => ("Voice", "workspace", Some("presence")),
        "authority" | "otoritas" => ("Authority", "workspace", Some("authority")),
        "memory" | "memori" => ("Memory", "workspace", Some("memory")),
        "models" | "model" | "providers" | "provider" => ("Models", "workspace", Some("models")),
        "capabilities" | "kemampuan" | "skills" | "skill" | "plugins" | "plugin"
        | "mcp" | "mcp-harnesses" | "mcp-productivity" => {
            ("Capabilities", "workspace", Some("capabilities"))
        }
        "devices" | "perangkat" => ("Devices", "workspace", Some("devices")),
        "diagnostics" | "diagnostik" | "runtime" => ("Diagnostics", "workspace", Some("diagnostics")),
        "mata-dewa" | "matadewa" | "mata-dewa-settings" => ("Mata Dewa", "workspace", Some("matadewa")),
        "council" | "pandawa" | "pandawa-council" | "discussions" | "diskusi" => ("Pandawa Council", "workspace", Some("missions")),
        "cybersec" | "cyber" | "dcd" => ("Cybersec", "workspace", Some("dcd")),
        "otomasi" | "automation" | "automations" => ("Otomasi", "workspace", Some("otomasi")),
        "finance" | "keuangan" | "money" | "uang" => ("Finance", "workspace", Some("money")),
        "missions" | "misi" => ("Missions", "workspace", Some("missions")),
        "projects" | "project" | "proyek" | "developer" => ("Projects", "workspace", Some("developer")),
        "browser" | "peramban" => ("Browser", "workspace", Some("browser")),
        _ => return None,
    };
    let view = match key.as_str() {
        "control" | "dashboard" | "kontrol" => Some("overview"),
        "overview" | "activity" | "tasks" | "settings" | "security" | "logs" | "norma"
        | "evolution" | "dnoi" | "evolusi" => Some(match key.as_str() {
            "dnoi" | "evolusi" => "evolution", other => other,
        }),
        _ => None,
    };
    Some(json!({"type":"open_organ","organ":key,"label":label,
        "action":action,"workspace":workspace,"view":view,"id":id}))
}
pub(super) fn open_control_view(view: &str, id: &str) -> Option<Value> {
    let url = panel(view).ok()?;
    let view = url.rsplit("view=").next()?.to_string();
    Some(json!({"type":"open_organ","organ":view,"label":"Control",
        "action":"control","workspace":null,"view":view,"id":id}))
}
/// Canonical organ name for a cleaned Indonesian/English target phrase.
/// One alias table for deterministic routing, status, and cek, so a new
/// card name works in every phrasing instead of one exact string.
pub(super) fn organ_alias(cleaned: &str) -> String {
    let mut c = cleaned.trim();
    loop {
        let before = c;
        for lead in ["kartu ", "panel ", "organ ", "workspace ", "ruang ",
                     "the ", "menu ", "halaman "] {
            c = c.strip_prefix(lead).unwrap_or(c);
        }
        for tail in [" sekarang", " dulu", " dong", " ya", " damar",
                     " presence", " yang terpasang"] {
            // "presence" is only a tail after a card name, never alone.
            if tail == " presence" && !c.contains(' ') { continue; }
            c = c.strip_suffix(tail).unwrap_or(c);
        }
        if c == before { break; }
    }
    match c {
        "mata dewa" | "matadewa" | "gods eye" | "god's eye" => "mata-dewa",
        "kemampuan" | "skills" | "skill" => "capabilities",
        "memori" => "memory",
        "uang" => "money",
        "keuangan" => "finance",
        "perangkat" => "devices",
        "diagnostik" => "diagnostics",
        "otoritas" | "wewenang" => "authority",
        "proyek" => "projects",
        "diskusi" | "council" | "pandawa" => "council",
        "misi" => "missions",
        "suara" | "pengaturan suara" | "pengaturan voice" => "voice",
        "sesi" | "sesi percakapan" | "sessions" | "session" | "aktivitas" => "activity",
        "plugin" => "plugins",
        "model" => "models",
        "provider" => "providers",
        "peramban" => "browser",
        "kontrol" | "dashboard" => "control",
        "evolusi" | "dnoi" => "evolution",
        "log" => "logs",
        "tugas" => "tasks",
        "pengaturan" => "settings",
        "keamanan" => "cybersec",
        "otomasi" | "automation" => "otomasi",
        other => return other.replace(' ', "-"),
    }.to_string()
}

/// damar_inspect module that reads the real state behind an organ name.
pub(super) fn inspect_module(organ: &str) -> Option<&'static str> {
    Some(match organ {
        "money" | "finance" => "finance",
        "missions" | "council" | "discussions" | "pandawa" => "council",
        "dcd" | "cybersec" | "cyber" => "cybersec",
        "developer" | "projects" => "projects",
        "capabilities" | "skills" => "skills",
        "plugins" => "plugins",
        "models" | "providers" => "provider",
        "voice" => "voice",
        "memory" => "memory",
        "mata-dewa" | "matadewa" => "mata-dewa",
        "otomasi" | "automations" => "otomasi",
        "authority" => "authority",
        "browser" => "browser",
        "devices" => "devices",
        "diagnostics" => "diagnostics",
        "presence" | "orb" | "notch" => "presence",
        "control" => "control",
        "evolution" => "evolution",
        "mcp" => "mcp",
        "norma" => "norma",
        "activity" => "activity",
        "logs" => "logs",
        "tasks" => "tasks",
        "settings" => "settings",
        "security" => "security",
        "cli" => "cli",
        "runtime" => "runtime",
        "core" | "damar" => "runtime",
        _ => return None,
    })
}

pub(super) fn first(text: &str) -> Option<Value> {
    // Preserve the spelling, punctuation and case of owner-supplied captions.
    let input=text.trim();
    if input.get(..14).is_some_and(|x|x.eq_ignore_ascii_case("ubah subtitle ")){
        let (cue,line)=input[14..].split_once(" menjadi ")?;
        let seq=cue.parse::<u64>().ok()?;
        return Some(json!({"tool":"damar_control","args":{"action":"simbion.subtitle","seq":seq,"text":line}}))
    }
    let lower = text.trim().trim_end_matches(['?', '!', '.']).to_lowercase()
        .replace([',', ';', ':'], " ");
    let lower = lower.split_whitespace().collect::<Vec<_>>().join(" ");
    // Wrapper chat Mata Dewa: klasifikasikan pertanyaan owner aslinya saja,
    // bukan instruksi pembungkus yang memuat daftar kata pemicu.
    let lower = lower
        .rsplit("pertanyaan owner ")
        .next()
        .unwrap_or(&lower)
        .trim()
        .to_string();
    let lower = [" dong", " ya", " please"].iter()
        .fold(lower, |acc, tail| acc.strip_suffix(tail).map(str::to_string).unwrap_or(acc));
    let mut t = lower.as_str();
    // Filler pembuka dibuang berulang: "damar tolong coba tampilkan ..."
    // dan "please show ..." masuk kelas routing yang sama.
    loop {
        let before = t;
        for lead in ["coy ", "bro ", "broo ", "damar ", "tolong ", "mohon ",
                     "coba ", "bantu ", "bisa ", "please ", "dong "] {
            t = t.strip_prefix(lead).unwrap_or(t);
        }
        if t == before { break; }
    }
    // Kata kerja tampil/cek lama tetap dinormalisasi untuk matcher cuaca
    // dan status, tetapi "buka/show/open" dipertahankan untuk organ.
    let had_cek = t.starts_with("cek ") || t.starts_with("check ");
    for lead in ["cek ", "check "] {
        t = t.strip_prefix(lead).unwrap_or(t);
    }
    // Restart Core deterministik lewat skill restart-core, bukan kill
    // improvisasi model. Helper lepas menunggu giliran ini selesai, lalu
    // endpoint lifecycle dan task DamarAutoStart yang menyalakan lagi.
    if matches!(t, "restart core" | "restart damar" | "restart core damar"
        | "mulai ulang core" | "mulai ulang damar" | "reboot core"
        | "restartcore" | "restart-core") {
        let helper = repo_root()
            .join("apps/desktop/skills/restart-core/scripts/restart-core.ps1");
        let command = format!(
            "Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'",
            helper.to_string_lossy());
        return Some(json!({"tool":"skill_execute","args":{
            "id":"restart-core","task":"restart core",
            "tool":"workspace_shell","toolArgs":{"command":command}}}));
    }
    if matches!(t,"cuaca semarang"|"perbesar globe lalu fokus ke jakarta"|"zoom ke jakarta"|"fokus ke jakarta"|"perbesar peta jakarta"|"perbesar globe, lalu fokus ke jakarta") && simbion::globe_enabled(){
        let city=if t=="cuaca semarang"{"semarang"}else{"jakarta"};
        return Some(json!({"tool":"damar_control","args":{"action":"simbion.globe","value":city}}))
    }
    let action = match t {
        "mainkan arena ritme offline"=>Some("simbion.arena"),
        "status simbion" => return Some(json!({"tool":"damar_inspect","args":{"module":"simbion"}})),
        "susun tiga klip jadi video 15 detik" | "susun video 15 detik dari tiga klip" => Some("simbion.video"),
        "ubah baris kedua subtitle ke damar jakarta" => Some("simbion.subtitle"),
        "buat sampul berlapis dari foto" => Some("simbion.photo"),
        "ubah take pertama jadi kedua" => Some("simbion.document"),
        "aktifkan simbion" | "jeda simbion" | "matikan simbion" | "amati simbion" | "simbion selalu aktif" =>
            return Some(json!({"tool":"damar_inspect","args":{"module":"simbion"}})),
        _ => None,
    };
    if let Some(action)=action { return Some(json!({"tool":"damar_control","args":{"action":action}})); }
    let organ_target = ["buka ", "bukain ", "tampilkan ", "tampilin ",
        "perlihatkan ", "lihat ", "liatin ", "show ", "open ",
        "masuk ke ", "pindah ke ", "ke panel "]
        .iter().find_map(|v| t.strip_prefix(v));
    if let Some(target) = organ_target {
        let cleaned = target.strip_prefix("panel ").unwrap_or(target)
            .strip_prefix("the ").unwrap_or(target.strip_prefix("panel ").unwrap_or(target));
        if matches!(organ_alias(cleaned).as_str(), "browser") {
            return Some(json!({"tool":"browser_open","args":{"url":"about:blank"}}));
        }
        if let Some(view) = cleaned.strip_prefix("control ").or_else(|| cleaned.strip_prefix("kontrol ")) {
            let view = organ_alias(view);
            let view = match view.as_str() {
                "money" | "finance" => "finance".to_string(),
                "missions" | "council" => "discussions".to_string(),
                "cybersec" | "dcd" => "cyber".to_string(),
                "otomasi" => "automations".to_string(),
                "mata-dewa" => "matadewa".to_string(),
                "developer" => "projects".to_string(),
                "capabilities" => "capabilities".to_string(),
                "voice" => "settings".to_string(),
                other => other.to_string(),
            };
            if panel(&view).is_ok() {
                return Some(json!({"tool":"organ_open","args":{"organ":view,"view":view}}));
            }
        }
        let organ = organ_alias(cleaned);
        if panel(&organ).is_ok()
            || DESKTOP_ORGANS.contains(&organ.as_str()) || organ=="mata-dewa"
            || open_action(&organ, "route-probe").is_some()
        {
            return Some(json!({"tool":"organ_open","args":{"organ":organ}}));
        }
    }
    // "cek kartu uang" / "cek provider": baca keadaan asli organ itu,
    // jangan ceramah dan jangan membuka kartu yang tidak diminta.
    if had_cek {
        let organ = organ_alias(t);
        if let Some(module) = inspect_module(&organ) {
            return Some(json!({"tool":"damar_inspect","args":{"module":module}}));
        }
    }
    // "buka cuaca Semarang" asks Damar to use its own Mata Dewa organ,
    // not an external weather site. Let the weather matcher below treat
    // it the same as "cek cuaca Semarang".
    let want_open = organ_target.is_some();
    let t = organ_target.unwrap_or(t);
    if let Some(q) = t
        .strip_prefix("cari kemampuan ")
        .or_else(|| t.strip_prefix("cari fitur "))
    {
        return Some(json!({"tool":"damar_find","args":{"query":q}}));
    }
    if matches!(
        t,
        "status pekerjaan" | "daftar pekerjaan" | "pekerjaan terakhir"
    ) {
        return Some(json!({"tool":"damar_inspect","args":{"module":"jobs"}}));
    }
    if let Some(id) = t.strip_prefix("status pekerjaan ") {
        return Some(json!({"tool":"damar_receipt","args":{"id":id}}));
    }
    if let Some(mode) = t
        .strip_prefix("ubah mode proyek ke ")
        .filter(|v| matches!(*v, "build" | "rnd" | "maint"))
    {
        return Some(
            json!({"tool":"damar_control","args":{"action":"projects.mode","value":mode}}),
        );
    }
    for (prefix, enabled) in [("aktifkan ", true), ("nonaktifkan ", false)] {
        if let Some(item) = t.strip_prefix(prefix) {
            let key = match item {
                "patroli werkudara" => "werkudaraPatrol",
                "council otomatis" => "councilAuto",
                _ => continue,
            };
            return Some(
                json!({"tool":"damar_control","args":{"action":"automation.set","value":key,"enabled":enabled}}),
            );
        }
    }
    if let Some(seq) = t
        .strip_prefix("replay evolution ")
        .or_else(|| t.strip_prefix("putar ulang evolution "))
        .and_then(|v| v.trim().parse::<u64>().ok())
    {
        return Some(json!({"tool":"damar_control","args":{"action":"evolution.replay","seq":seq}}));
    }
    if matches!(
        t,
        "jalankan suite evolution" | "jalankan suite dnoi" | "uji evolution" | "uji dnoi"
    ) {
        return Some(json!({"tool":"damar_control","args":{"action":"evolution.run"}}));
    }
    let action = match t {
        "aktifkan suara" | "nyalakan suara" => Some(("voice.set", true)),
        "matikan suara" | "nonaktifkan suara" => Some(("voice.set", false)),

        _ => None,
    };
    if let Some((name, enabled)) = action {
        return Some(json!({"tool":"damar_control","args":{"action":name,"enabled":enabled}}));
    }
    let inspect = |id: &str| json!({"tool":"damar_inspect","args":{"module":id}});
    if matches!(
        t,
        "siapa kamu"
            | "siapa dirimu"
            | "kamu bisa apa"
            | "apa saja kemampuanmu"
            | "kemampuanmu"
            | "kemampuan damar"
            | "fitur damar"
            | "status damar"
            | "status dirimu"
    ) {
        return Some(inspect("all"));
    }
    if let Some(id) = t.strip_prefix("status ") {
        if MODULES
            .split(", ")
            .chain(["mata dewa", "pandawa", "dnoi"])
            .any(|m| m == id)
        {
            return Some(inspect(&id.replace(' ', "-")));
        }
        let organ = organ_alias(id);
        if let Some(module) = inspect_module(&organ) {
            return Some(inspect(module));
        }
        if matches!(organ.as_str(), "core" | "damar") {
            return Some(inspect("runtime"));
        }
    }
    // Grounding perintah CCTV ke organ nyata: "perlihatkan cctv ke arah
    // Tugu Kujang Bogor" harus jadi query Mata Dewa + tampilkan, bukan
    // sekadar membuka workspace globe pada kamera awal.
    if t.contains("cctv") || t.contains("kamera") {
        let mut place = t;
        for lead in ["perlihatkan ", "tampilkan ", "tampilin ", "buka ", "bukain ", "lihat ", "liatin ", "show ", "open ", "cek ", "carikan ", "cari "] {
            place = place.strip_prefix(lead).unwrap_or(place);
        }
        for lead in ["cctv ", "kamera cctv ", "kamera "] {
            place = place.strip_prefix(lead).unwrap_or(place);
        }
        for lead in ["ke arah ", "mengarah ke ", "arah ", "di ", "ke "] {
            place = place.strip_prefix(lead).unwrap_or(place);
        }
        let place = place.trim();
        if !place.is_empty() && place.split_whitespace().count() <= 6 {
            return Some(json!({"tool":"mata_dewa_query","args":{"kind":"cctv","place":place,"open":true,"show":true}}));
        }
    }

    // Grounding aksi lokasi Mata Dewa: landmark/infrastruktur/koordinat
    // harus dieksekusi organ, bukan dijelaskan model. Geocode dilakukan
    // query Mata Dewa (lokal, Photon, Overpass), lalu UI ack membuktikan
    // kamera globe benar-benar bergerak.
    {
        let watchpoint = t.contains("titik pantau") || t.contains("simpan lokasi") || t.contains("tambahkan lokasi");
        let location_action = t.contains("mata dewa") || t.contains("omnibar") || t.contains("globe")
            || t.contains("fokus ke") || t.contains("zoom ke") || t.contains("terbang ke")
            || t.contains("arahkan ke") || t.contains("arah ke") || watchpoint
            || ((t.starts_with("tampilkan ") || t.starts_with("tampilin ") || t.starts_with("perlihatkan ") || t.starts_with("buka ") || t.starts_with("bukain ") || t.starts_with("lihat ") || t.starts_with("liatin ") || t.starts_with("show ") || t.starts_with("open "))
                && ["lokasi ", "tempat ", "gi ", "gardu induk ", "tugu ", "monas", "stasiun ", "bandara ", "pelabuhan ", "jembatan ", "waduk ", "bendungan ", "pembangkit "].iter().any(|k| t.contains(k)));
        let question = ["apa ", "bagaimana ", "kenapa ", "mengapa ", "jelaskan ", "what ", "why ", "how "]
            .iter().any(|q| t.starts_with(q))
            || ["bisa mengakses apa", "bisa apa", "apa saja", "akses apa", "fitur apa", "kemampuan apa"]
                .iter().any(|q| t.contains(q));
        if location_action && !question && !t.contains("cctv") && !t.contains("kamera") && !t.contains("petir") && !t.contains("cuaca") && !t.contains("gempa") && !t.contains("banjir") {
            let mut place = t.to_string();
            for cut in [" di google maps", " google maps", " lalu masukkan", " lalu tampilkan", " kemudian masukkan", " kemudian tampilkan", " ke omnibar", " di omnibar", " ke mata dewa", " di mata dewa", " pada mata dewa"] {
                if let Some(i) = place.find(cut) { place.truncate(i); }
            }
            for lead in ["cari alamat ", "carikan alamat ", "cari lokasi ", "tampilkan lokasi ", "perlihatkan lokasi ", "buka lokasi ", "lihat lokasi ",
                         "tampilkan ", "tampilin ", "perlihatkan ", "buka ", "bukain ", "lihat ", "liatin ", "show ", "open ", "fokus ke ", "zoom ke ", "terbang ke ", "arahkan ke ", "arah ke ",
                         "masukkan koordinat ", "masukkan ", "simpan titik pantau ", "tambahkan titik pantau ", "simpan lokasi ", "tambahkan lokasi ",
                         "mata dewa ke ", "mata dewa ", "globe ke ", "globe ", "omnibar "] {
                if let Some(x) = place.strip_prefix(lead) { place = x.to_string(); }
            }
            for marker in ["gi ", "gardu induk ", "tugu ", "stasiun ", "bandara ", "pelabuhan ", "jembatan ", "waduk ", "bendungan ", "pembangkit ", "rumah sakit ", "universitas ", "kantor ", "masjid ", "gereja ", "terminal "] {
                if let Some(i) = place.find(marker) {
                    if i > 0 { place = place[i..].to_string(); }
                    break;
                }
            }
            for tail in [" di mata dewa", " ke mata dewa", " di globe", " ke globe", " sekarang", " dong", " ya"] {
                if let Some(x) = place.strip_suffix(tail) { place = x.to_string(); }
            }
            let place = place.trim().trim_matches([',', '.', ';']).trim();
            if !place.is_empty() && place.split_whitespace().count() <= 8 {
                return Some(json!({"tool":"mata_dewa_query","args":{"kind":"tempat","place":place,"open":true,"show":true,"watchpoint":watchpoint}}));
            }
        }
    }
    for (word, kind) in [
        ("cuaca", "cuaca"),
        ("weather", "cuaca"),
        ("kualitas udara", "udara"),
        ("sambaran petir", "petir"),
        ("geledek", "petir"),
        ("petir", "petir"),
        ("banjir", "banjir"),
        ("gempa", "gempa"),
    ] {
        if t != word && !t.starts_with(&format!("{word} ")) {
            continue;
        }
        let mut loc = t[word.len()..].trim();
        loc = loc.strip_prefix("di ").unwrap_or(loc);
        for suffix in ["gimana", "bagaimana", "sekarang", "hari ini", "saat ini", "dong", "ya"] {
            loc = loc.strip_suffix(suffix).unwrap_or(loc).trim();
        }
        for suffix in ["hari ini", "saat ini", "sekarang"] {
            loc = loc.strip_suffix(suffix).unwrap_or(loc).trim();
        }
        if loc.split_whitespace().count() > 3
            || !loc.chars().all(|c| c.is_alphabetic() || c == ' ')
            || loc.split_whitespace().any(|w| {
                matches!(
                    w,
                    "web"
                        | "bmkg"
                        | "google"
                        | "besok"
                        | "dan"
                        | "atau"
                        | "jangan"
                        | "tanpa"
                        | "browsing"
                        | "dari"
                        | "pakai"
                        | "untuk"
                        | "kemarin"
                        | "website"
                        | "via"
                        | "sumber"
                )
            })
        {
            return None;
        }
        return Some(json!({"tool":"mata_dewa_query","args":{"kind":kind,"place":loc,"open":want_open}}));
    }
    None
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn self_map_and_routes() {
        assert!(context().contains("mata-dewa =") && context().contains("finance"));
        let cctv = first("perlihatkan cctv ke arah Tugu Kujang Bogor").unwrap();
        assert_eq!(cctv["tool"], "mata_dewa_query");
        assert_eq!(cctv["args"]["kind"], "cctv");
        assert_eq!(cctv["args"]["place"], "tugu kujang bogor");
        assert_eq!(cctv["args"]["show"], true);
        let gi = first("tampilkan GI Kedungbadak Bogor di Mata Dewa").unwrap();
        assert_eq!(gi["args"]["kind"], "tempat");
        assert_eq!(gi["args"]["place"], "gi kedungbadak bogor");
        assert_eq!(gi["args"]["show"], true);
        let omni = first("cari alamat GI Kedungbadak di Google Maps lalu masukkan koordinatnya ke omnibar Mata Dewa").unwrap();
        assert_eq!(omni["args"]["place"], "gi kedungbadak");
        let wp = first("simpan titik pantau GI Kedungbadak Bogor").unwrap();
        assert_eq!(wp["args"]["watchpoint"], true);
        assert_eq!(
            first("Cek cuaca di Semarang sekarang?").unwrap()["args"]["place"],
            "semarang"
        );
        assert_eq!(
            first("buka cuaca Semarang").unwrap()["tool"],
            "mata_dewa_query"
        );
        assert_eq!(
            first("buka cuaca Semarang").unwrap()["args"]["place"],
            "semarang"
        );
        assert_eq!(first("cuaca Bogor hari ini gimana").unwrap()["tool"], "mata_dewa_query");
        assert_eq!(first("cuaca Bogor hari ini gimana").unwrap()["args"]["place"], "bogor");
        assert_eq!(first("tampilin sesi percakapan").unwrap()["tool"], "organ_open");
        assert_eq!(first("buka pengaturan suara").unwrap()["args"]["organ"], "voice");
        assert_eq!(first("liatin plugin yang terpasang").unwrap()["args"]["organ"], "plugins");
        assert_eq!(
            first("buka browser").unwrap()["tool"],
            "browser_open"
        );
        assert_eq!(
            open_action("browser", "ui-1").unwrap()["workspace"],
            "browser"
        );
        assert_eq!(first("status voice").unwrap()["args"]["module"], "voice");
        // Matriks variasi bahasa kelas action, bukan satu contoh.
        for (text, organ) in [
            ("tolong tampilkan kemampuan", "capabilities"),
            ("damar, bukain panel memori dong", "memory"),
            ("please show diagnostics", "diagnostics"),
            ("liatin keuangan", "finance"),
            ("masuk ke cybersec", "cybersec"),
            ("pindah ke browser", "browser"),
            ("open mata dewa", "mata-dewa"),
            ("tampilin perangkat", "devices"),
        ] {
            let r = first(text).unwrap_or_else(|| panic!("route missing: {text}"));
            if organ == "browser" {
                assert_eq!(r["tool"], "browser_open", "{text}");
            } else {
                assert_eq!(r["tool"], "organ_open", "{text}");
                assert_eq!(r["args"]["organ"], organ, "{text}");
            }
        }
        for text in [
            "tolong tampilkan GI Kedungbadak Bogor di Mata Dewa",
            "damar, tampilin GI Kedungbadak Bogor di mata dewa dong",
            "please show GI Kedungbadak Bogor in Mata Dewa",
        ] {
            let r = first(text).unwrap_or_else(|| panic!("location route missing: {text}"));
            assert_eq!(r["args"]["kind"], "tempat", "{text}");
            assert_eq!(r["args"]["show"], true, "{text}");
        }
        let cctv2 = first("tolong liatin cctv arah Tugu Kujang Bogor").unwrap();
        assert_eq!(cctv2["args"]["kind"], "cctv");
        assert!(first("apa itu mata dewa").is_none());
        assert!(first("jelaskan kemampuan damar").is_none() || first("jelaskan kemampuan damar").unwrap()["tool"] != "organ_open");
        assert!(first("cek cuaca via BMKG").is_none());
        assert!(first("buat aplikasi cuaca").is_none());
        assert_eq!(
            first("buka panel finance").unwrap()["args"]["organ"],
            "finance"
        );
        // Kelas kartu/organ lengkap: nama kartu Presence persis, alias
        // Indonesia, dan frasa kartu/panel/organ harus membuka organ yang
        // sama tanpa owner menjelaskan. missions dan money dulu
        // BAD_ORGAN padahal skill kartunya menyuruh organ_open itu.
        for (text, organ) in [
            ("buka kartu uang", "money"),
            ("tampilkan kartu misi", "missions"),
            ("buka missions", "missions"),
            ("buka money", "money"),
            ("buka kartu dcd", "dcd"),
            ("buka developer", "developer"),
            ("tampilkan panel keuangan sekarang", "finance"),
            ("buka organ mata dewa", "mata-dewa"),
            ("liatin log", "logs"),
            ("buka tugas", "tasks"),
            ("tampilkan aktivitas", "activity"),
            ("buka pengaturan", "settings"),
            ("buka kartu kemampuan", "capabilities"),
            ("buka control keuangan", "finance"),
            ("buka control log", "logs"),
            ("tolong bukain kartu perangkat dong", "devices"),
        ] {
            let r = first(text).unwrap_or_else(|| panic!("route missing: {text}"));
            assert_eq!(r["tool"], "organ_open", "{text}");
            assert_eq!(r["args"]["organ"], organ, "{text}");
            assert!(open_action(organ, "ui-1").is_some(), "open_action {organ}");
        }
        for id in ["authority", "browser", "capabilities", "dcd", "developer",
                   "devices", "diagnostics", "matadewa", "memory", "missions",
                   "models", "money", "otomasi", "presence"] {
            let act = open_action(id, "ui-1")
                .unwrap_or_else(|| panic!("kartu open_action missing {id}"));
            assert!(matches!(act["action"].as_str(), Some("workspace" | "presence")),
                "{id} action {}", act["action"]);
            assert!(inspect(id).is_ok(), "inspect kartu {id}");
        }
        // Status dan cek organ membaca keadaan asli, bukan ceramah.
        for (text, module) in [
            ("status kartu uang", "finance"),
            ("status provider", "provider"),
            ("cek kartu uang", "finance"),
            ("cek provider", "provider"),
            ("status core", "runtime"),
            ("cek status core", "runtime"),
        ] {
            let r = first(text).unwrap_or_else(|| panic!("status route missing: {text}"));
            assert_eq!(r["tool"], "damar_inspect", "{text}");
            assert_eq!(r["args"]["module"], module, "{text}");
        }
        // Restart Core lewat skill restart-core, bukan kill improvisasi.
        for text in ["restart core", "tolong restart Damar dong",
                     "mulai ulang core"] {
            let r = first(text).unwrap_or_else(|| panic!("restart route missing: {text}"));
            assert_eq!(r["tool"], "skill_execute", "{text}");
            assert_eq!(r["args"]["id"], "restart-core", "{text}");
            assert_eq!(r["args"]["tool"], "workspace_shell", "{text}");
            let cmd = r["args"]["toolArgs"]["command"].as_str().unwrap();
            assert!(cmd.contains("restart-core.ps1"), "{text}: {cmd}");
            assert!(!cmd.to_ascii_lowercase().contains("stop-process"), "{text}");
            assert!(!cmd.to_ascii_lowercase().contains("taskkill"), "{text}");
        }
        assert!(first("jangan restart core").is_none());
        assert!(first("jangan buka kartu uang").is_none());
        assert!(context().contains("restart-core")
            && context().contains("missions")
            && context().contains("money"));
        assert_eq!(first("matikan suara").unwrap()["args"]["enabled"], false);
        assert!(first("jangan matikan suara").is_none());
        assert!(panel("finance").unwrap().ends_with("#view=finance"));
        assert!(panel("council").unwrap().ends_with("#view=discussions"));
        assert!(panel("control&other").is_err());
        assert!(inspect("all").unwrap()["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t == "damar_control"));
        assert!(first("jangan cek cuaca").is_none());
        assert!(first("dengan mata dewa lu bisa mengakses apa saja ?").is_none());
        assert_eq!(
            execute_tool(
                "damar_control",
                &json!({"action":"voice.set","enabled":false})
            )["ok"],
            false
        );
        assert_eq!(
            execute_tool("damar_inspect", &json!({"module":"runtime"}))["ok"],
            true
        );
        assert_eq!(
            execute_tool("mata_dewa_query", &json!({"kind":"invalid"}))["ok"],
            false
        );
    }

    #[test]
    fn open_action_covers_panels_and_aliases() {
        let real_cards = [
            "presence", "matadewa", "missions", "dcd", "otomasi", "money",
            "developer", "browser", "authority", "memory", "models",
            "capabilities", "devices", "diagnostics",
        ];
        for id in PANELS.split(", ").chain(DESKTOP_ORGANS.iter().copied()).chain([
            "control", "dashboard", "council", "cybersec", "otomasi", "dnoi",
            "provider", "mata-dewa-settings", "evolution", "damar-notch",
            "mcp-harnesses", "mcp-productivity",
        ]) {
            let act = open_action(id, "ui-1").unwrap_or_else(|| panic!("open_action missing {id}"));
            assert_eq!(act["type"], "open_organ");
            // Alias Indonesia dinormalisasi ke nama organ kanonis.
            let canonical = match id {
                "perangkat" => "devices",
                "suara" => "voice",
                other => other,
            };
            assert_eq!(act["organ"], canonical.replace(' ', "-"), "{id}");
            if act["action"] == "workspace" {
                let ws = act["workspace"].as_str().unwrap();
                assert!(real_cards.contains(&ws), "{id} -> unknown workspace {ws}");
                assert_ne!(ws, "evolution");
            }
        }
        assert_eq!(open_action("control", "ui-1").unwrap()["action"], "control");
        assert_eq!(open_action("skills", "ui-1").unwrap()["workspace"], "capabilities");
        assert_eq!(open_action("providers", "ui-1").unwrap()["workspace"], "models");
        assert_eq!(open_action("discussions", "ui-1").unwrap()["workspace"], "missions");
        assert_eq!(open_action("evolution", "ui-1").unwrap()["action"], "control");
        assert!(open_action("tidak-ada", "ui-1").is_none());
    }

    #[test]
    fn authority_inspect_exposes_mode_rules_and_alias() {
        let r = inspect("authority").unwrap();
        let mode = r["mode"].as_str().unwrap();
        assert!(matches!(mode, "mandat" | "tanya" | "nonaktif" | "read-only"));
        assert!(r["autonomy"].as_str().is_some());
        assert!(authority_mode_of(r["autonomy"].as_str().unwrap()) == mode);
        assert!(r["context"].as_str().unwrap().contains("Mode Authority"));
        assert!(r["rules"].as_str().unwrap().contains("owner"));
        assert_eq!(inspect("otoritas").unwrap()["mode"], r["mode"]);
        assert!(MODULES.split(", ").any(|m| m == "authority"));
    }

}

#[cfg(test)]
#[test]
fn isolated_controls() {
    if std::env::var_os("DAMAR_SELF_TEST").is_none() {
        let dir = std::env::temp_dir().join(hex_bytes(&random_bytes(16)));
        fs::create_dir(&dir).unwrap();
        let status = cmd_new(std::env::current_exe().unwrap())
            .args(["--exact", "self_model::isolated_controls"])
            .env("DAMAR_SELF_TEST", "child")
            .env("DAMAR_RUST_DATA_DIR", &dir)
            .status()
            .unwrap();
        assert!(status.success());
        assert!(dir.join("profile.json").is_file());
        fs::remove_dir_all(dir).unwrap();
        return;
    }
    assert!(data_dir().starts_with(std::env::temp_dir()));
    assert!(!profile_path().exists());
    for enable in [true, false, true] {
        let voice = json!({"action":"voice.set","enabled":enable});
        let before = voice_enabled();
        assert_eq!(execute_tool("damar_control", &voice)["ok"], false);
        assert_eq!(voice_enabled(), before);
        assert_eq!(
            execute_tool_approved("damar_control", &voice, true)["ok"],
            true
        );
        assert_eq!(voice_enabled(), enable);
        assert_eq!(inspect("evolution").unwrap()["learning"], true);
    }
    for mode in ["presence", "orb", "notch", "presence"] {
        assert!(control(&json!({"action":"presence.mode","value":mode}), true).is_ok());
        assert_eq!(notch_state(), mode);
    }
    assert!(control(
        &json!({"action":"finance.watch","value":"stock","text":"MSFT"}),
        true
    )
    .is_ok());
    assert_eq!(
        finance::watchlist_list()["items"].as_array().unwrap().len(),
        1
    );
    for key in ["werkudaraPatrol", "councilAuto"] {
        let change = json!({"action":"automation.set","value":key,"enabled":false});
        assert!(control(&change, false).is_err());
        assert_eq!(control(&change, true).unwrap()["receipt"]["verified"], true);
    }
    assert!(!werkudara_patrol_enabled() && !council_auto_enabled());
    let route = first("ubah mode proyek ke rnd").unwrap();
    assert_eq!(
        control(&route["args"], true).unwrap()["receipt"]["verified"],
        true
    );
    assert_eq!(inspect("projects").unwrap()["mode"], "rnd");
    assert!(control(&json!({"action":"projects.mode","value":"bad"}), true).is_err());
    let job = control(&json!({"action":"wises.3d","text":"damar orb"}), true).unwrap();
    assert_eq!(job["receipt"]["verified"], true);
    let id = job["id"].as_str().unwrap();
    fs::write(wises3d_output_dir().join(format!("{id}.glb")), b"broken").unwrap();
    assert_eq!(receipt(id).unwrap()["verified"], false);
    assert_eq!(
        execute_tool("damar_receipt", &json!({"id":id}))["ok"],
        false
    );
    assert!(receipt("../settings").is_err());
    assert_eq!(inspect("jobs").unwrap()["jobs"][0]["id"], id);
    assert_eq!(find("suara")["inspect"][0], "voice");
    assert_eq!(find("keuangan")["inspect"][0], "finance");
    assert_eq!(find("gambar")["inspect"][0], "media");
    assert!(find("projects")["owner_actions"].as_array().unwrap().len() > 0);
    for id in PANELS.split(", ") {
        assert!(panel(id).is_ok(), "{id}");
    }
    for id in DESKTOP_ORGANS {
        assert!(panel(id).is_err(), "{id}");
        assert!(open_action(id,"isolated").is_some(), "{id}");
    }
    assert!(control(&json!({"action":"unknown"}), true).is_err());
}

// Only persisted receipts can confirm an asynchronous action. Polling is read-only.
pub(super) fn receipt(id: &str) -> Result<Value, String> {
    if id.is_empty() || id.len() > 80 {
        return Err("JOB_ID_REQUIRED".into());
    }
    if id.starts_with("sc-") || id.starts_with("cam-") { return simbion::receipt(id); }
    if id.starts_with("council-") {
        let r = council_history()
            .into_iter()
            .find(|r| r["id"] == id)
            .ok_or("DISCUSSION_NOT_FOUND")?;
        let state = r["state"].as_str().unwrap_or("UNKNOWN");
        let verified = match state {
            "COMPLETED" => Some(
                r["synthesis"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty()),
            ),
            "FAILED" | "CANCELLED" => Some(false),
            _ => None,
        };
        return Ok(
            json!({"id":id,"state":state,"verified":verified,"scope":"stored_synthesis_present"}),
        );
    }
    if id.starts_with("w3d-") {
        let j = wises_3d_job_get(id)?;
        let metrics = if j["status"] == "completed" {
            wises_3d_output_bytes(id)
                .and_then(|b| wises_3d_inspect_glb(&b))
                .ok()
        } else {
            None
        };
        let checked = match j["status"].as_str() {
            Some("completed") => Some(metrics.is_some()),
            Some("failed") => Some(false),
            _ => None,
        };
        return Ok(
            json!({"id":id,"state":j["status"],"verified":checked,"scope":"reopened_glb","metrics":metrics}),
        );
    }
    let j = media_job_get(id)?;
    let mut verified = None;
    if j["status"] == "failed" {
        verified = Some(false)
    }
    if j["status"] == "completed" {
        let ext = if j["kind"] == "text-to-image" {
            "jpg"
        } else {
            "mp4"
        };
        let root = data_dir().join("media");
        let file = root.join(format!("{id}.{ext}"));
        let mut args = json!({"width":j["width"],"height":j["height"]});
        if let Some(duration) = j["duration_sec"].as_u64() {
            args["durationMs"] = json!(duration.saturating_mul(1000));
        }
        if file.is_file() {
            let Some(digest)=j["output_sha256"].as_str().filter(|_|j["artifact_version"]==1) else {
                return Ok(json!({"id":id,"verified":null,"scope":"legacy_unbound","state":"RECHECK_REQUIRED"}));
            };
            let probe = dnoi::runtime::export(&root, &file, args,digest);
            verified = probe["dnoi"]["verified"].as_bool();
        } else {
            verified = Some(false)
        }
    }
    Ok(json!({"id":id,"state":j["status"],"verified":verified,"scope":"media_version_and_decode"}))
}

fn set_automation(key: &str, enabled: bool) -> Result<Value, String> {
    if !matches!(key, "councilAuto" | "werkudaraPatrol") {
        return Err("UNKNOWN_AUTOMATION".into());
    }
    // Preserve sibling values, including settings not exposed by the agent.
    static WRITE: Mutex<()> = Mutex::new(());
    let _guard = WRITE.lock().map_err(|_| "SETTINGS_BUSY")?;
    let mut rows: Vec<Value> = match fs::read(store_path("settings")) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "INVALID_SETTINGS")?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        _ => return Err("SETTINGS_UNAVAILABLE".into()),
    };
    let mut row = rows
        .drain(..)
        .find(|r| r["id"] == "/api/r9/settings")
        .unwrap_or_else(|| json!({"id":"/api/r9/settings","values":{}}));
    if !row["values"].is_object()
        || (!row["values"]["automation"].is_null() && !row["values"]["automation"].is_object())
    {
        return Err("INVALID_AUTOMATION_SETTINGS".into());
    }
    row["values"]["automation"][key] = json!(enabled);
    control_upsert("settings", row)?;
    Ok(json!({"key":key,"enabled":automation_bool(key,!enabled)}))
}

pub(super) fn control(a: &Value, approved: bool) -> Result<Value, String> {
    if matches!(a["action"].as_str(),Some("media.recheck"|"media.cancel")){
        if !approved{return Err("OWNER_APPROVAL_REQUIRED".into())}
        let id=a["id"].as_str().ok_or("MEDIA_ID")?;
        return if a["action"]=="media.cancel"{media_receipt::cancel(id)}else{media_receipt::recheck(id)}
    }
    if a["action"].as_str().is_some_and(|x|x.starts_with("simbion.")) {
        if !approved && !simbion::action_observational(a) {
            return Err("OWNER_APPROVAL_REQUIRED".into())
        }
        if approved && a["action"] == "simbion.act" && a.get("grant").is_none() {
            let mut req = a.clone();
            req["grant"] = json!(true);
            return simbion::control(&req);
        }
        return simbion::control(a);
    }
    let mut out = dispatch_control(a, approved)?;
    let action = a["action"].as_str().unwrap_or("");
    let evidence = match action {
        "collection.list" | "collection.get" | "collection.create" | "collection.update" | "collection.delete" => {
            json!({"scope":"control_collection_real_store_readback","verified":out["verified"]})
        }
        "council.start" | "media.image" | "media.video" | "wises.3d" => {
            let id = out["id"].as_str().unwrap_or("");
            receipt(id).unwrap_or_else(
                |e| json!({"id":id,"verified":null,"error":e,"scope":"receipt_unavailable"}),
            )
        }
        "voice.set" => {
            json!({"scope":"profile_flag","verified":voice_enabled()==a["enabled"].as_bool().unwrap()})
        }
        "presence.mode" => json!({"scope":"core_state_only","verified":a["value"]==notch_state()}),
        "projects.mode" => {
            json!({"scope":"stored_mode","verified":read_json_file(&data_dir().join("projects-ui-state.json"))["execMode"]==a["value"]})
        }
        "automation.set" => {
            json!({"scope":"stored_switch","verified":out["enabled"]==a["enabled"]})
        }
        "evolution.run" => {
            json!({"scope":"synthetic_suite","verified":out["failed"].as_u64()==Some(0)&&out["executed"].as_u64().unwrap_or(0)>0})
        }
        "evolution.replay" => {
            json!({"scope":"historical_snapshot_present","verified":out["event"].is_object()})
        }
        "finance.watch" => {
            let found = finance::watchlist_list()["items"]
                .as_array()
                .is_some_and(|rows| rows.contains(&out["item"]));
            out = json!({"item":out["item"]});
            json!({"scope":"stored_watchlist_entry","verified":found})
        }
        "finance.summary" => {
            json!({"scope":"local_summary_read","verified":out["totals"].is_object()})
        }
        "automation.patrol" | "cyber.patrol" => {
            let report = if action == "cyber.patrol" {
                &out
            } else {
                &out["result"]
            };
            if report["source"] == "unavailable" {
                return Err("PATROL_UNAVAILABLE".into());
            }
            json!({"scope":"socket_inventory_only","verified":report["listeners"].is_array()})
        }
        _ => return Err("UNREGISTERED_ACTION".into()),
    };
    let result = evidence["verified"].as_bool();
    let scope = evidence["scope"].as_str().unwrap_or("unknown");
    out["dnoi"] = dnoi::runtime::record(&data_dir(), action, scope, "self_control", result);
    out["receipt"] = evidence;
    Ok(out)
}

pub(super) fn find(query: &str) -> Value {
    let q = query.trim().to_lowercase();
    let aliases: &[&str] = match q.as_str() {
        "suara" | "mikrofon" | "bicara" => &["voice"],
        "proyek" | "project" => &["projects"],
        "keuangan" | "saham" | "kripto" | "saldo" => &["finance"],
        "gambar" | "foto" => &["media.image", "media_verify"],
        "video" => &["media.video", "media_verify"],
        "3d" => &["wises"],
        "memori" | "ingatan" => &["memory"],
        "patroli" | "keamanan" => &["cyber", "patrol", "security"],
        "otomasi" | "jadwal" => &["automation", "otomasi"],
        "cuaca" | "hujan" | "gempa" | "petir" | "mata dewa" => {
            &["mata_dewa", "mata-dewa", "matadewa"]
        }
        "pembelajaran" | "belajar" | "dnoi" | "evolution" | "evolusi" => &["evolution", "dnoi", "skill"],
        "pekerjaan" => &["jobs", "damar_receipt"],
        "crud" | "collection" | "collections" | "segmen" | "control" | "kontrol" => &["collection", "damar_control", "damar_ui"],
        "ui" | "klik" | "kartu" | "presence" => &["damar_ui", "organ_open"],
        "uang" | "money" => &["finance", "money", "damar-kartu-money"],
        "misi" | "missions" | "diskusi" => &["council", "missions", "damar-kartu-missions"],
        "restart" | "mulai ulang" => &["restart-core", "runtime", "control"],
        "log" | "logs" => &["logs", "diagnostics", "damar-diagnostics-log"],
        "sesi" | "session" => &["activity", "damar-sesi"],
        "perangkat" | "devices" => &["devices", "damar-kartu-devices"],
        "kemampuan" | "capabilities" => &["capabilities", "skills", "damar-kartu-capabilities"],
        "keamanan" | "dcd" => &["cyber", "cybersec", "dcd", "damar-kartu-dcd"],
        "provider" | "model" => &["providers", "models", "damar-provider-oauth"],
        "notch" => &["notch", "damar-notch"],
        "orb" => &["orb", "damar-orb"],
        "cli" | "terminal" => &["cli", "damar-cli"],
        "core" | "status core" => &["runtime", "damar-core-status", "restart-core"],
        _ => &[],
    };
    let hit = |s: &str| {
        let v = s.to_lowercase();
        q.is_empty() || v.contains(&q) || aliases.iter().any(|a| v.contains(a))
    };
    let tools = agent_tools()
        .into_iter()
        .filter_map(|t| {
            let f = &t["function"];
            if hit(&f.to_string()) {
                Some(f["name"].clone())
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    let plugins = plugins_runtime()
        .into_iter()
        .filter(|p| hit(&format!("{} {} {}", p["id"], p["name"], p["description"])))
        .take(30)
        .map(|p| json!({"id":p["id"],"entry_present":p["loaded"],"declared_tools":p["toolCount"]}))
        .collect::<Vec<_>>();
    let mut actions = ACTIONS.split(", ").filter(|s| hit(s)).collect::<Vec<_>>();
    if q.is_empty() || q.contains("crud") || q.contains("collection") || q.contains("segmen") || COLLECTIONS.contains(&q.as_str()) {
        for a in ["collection.list", "collection.get", "collection.create", "collection.update", "collection.delete"] {
            if !actions.iter().any(|x| x.starts_with(a)) { actions.push(a); }
        }
    }
    let modules = MODULES
        .split(", ")
        .filter(|s| hit(s) || aliases.iter().any(|a| a.starts_with(&format!("{}.", s))))
        .collect::<Vec<_>>();
    let panels = PANELS.split(", ").chain(DESKTOP_ORGANS.iter().copied()).filter(|s| hit(s)).collect::<Vec<_>>();
    let skills = if q.is_empty() {
        vec![]
    } else {
        skill_search(&q, 8)
            .into_iter()
            .map(|s| s["id"].clone())
            .collect()
    };
    json!({"inspect":modules,"owner_actions":actions,"tools":tools,"open_only":panels,"plugin_candidates":plugins,"skill_candidates":skills,"availability":"registered only; check runtime before claiming success"})
}
const PANELS:&str="overview, activity, tasks, capabilities, skills, plugins, mcp, models, providers, pandawa, discussions, projects, memory, cli, runtime, diagnostics, security, settings, matadewa, cyber, automations, logs, norma, finance, otomasi, evolution, missions, money, dcd, developer";
const DESKTOP_ORGANS:&[&str]=&["devices","perangkat","authority","browser","presence","orb","notch","hidden","voice","suara"];

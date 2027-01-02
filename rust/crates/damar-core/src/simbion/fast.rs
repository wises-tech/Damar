//! Local-first dispatch: simple host commands are routed to a Simbion action
//! with keyword rules and zero LLM calls. Unmatched text returns matched:false
//! so the normal planner handles it. This is the fast path for routine
//! Indonesian/English commands; it never executes the action itself.
use super::*;

pub(crate) fn route(text: &str) -> Value {
    let t = text.trim().to_ascii_lowercase();
    let table: [(&[&str], Value); 14] = [
        (
            &["bersihkan temp", "clean temp", "maintenance"],
            json!({"action":"simbion.maintenance","op":"run"}),
        ),
        (
            &["lapor pagi", "laporan pagi", "maintenance status"],
            json!({"action":"simbion.maintenance","op":"status"}),
        ),
        (
            &["cek anomali", "instinct"],
            json!({"action":"simbion.instinct","op":"score"}),
        ),
        (
            &["cek canary", "periksa canary", "canary"],
            json!({"action":"simbion.canary","op":"check"}),
        ),
        (
            &["ambil snapshot", "snapshot"],
            json!({"action":"simbion.twin","op":"snapshot"}),
        ),
        (
            &["cek drift", "drift"],
            json!({"action":"simbion.twin","op":"drift"}),
        ),
        (
            &["dream", "mimpi"],
            json!({"action":"simbion.memory","op":"dream"}),
        ),
        (
            &["daftar pack", "list pack", "packs"],
            json!({"action":"simbion.pack","op":"list"}),
        ),
        (
            &["market", "pasar pack"],
            json!({"action":"simbion.pack","op":"market"}),
        ),
        (
            &["status simbion", "kesehatan simbion", "simbion health"],
            json!({"action":"simbion.health"}),
        ),
        (
            &["status host", "status jaringan", "inventaris"],
            json!({"action":"simbion.graph","op":"summary"}),
        ),
        (
            &["redteam", "red team"],
            json!({"action":"simbion.redteam","op":"report"}),
        ),
        (
            &["eval", "replay"],
            json!({"action":"simbion.eval","op":"run"}),
        ),
        (
            &["posture", "klasifikasi app"],
            json!({"action":"simbion.av","op":"posture"}),
        ),
    ];
    for (keys, action) in table.iter() {
        if keys.iter().any(|k| t.contains(k)) {
            return json!({
                "matched": true, "local": true, "llm": false,
                "action": action["action"].clone(),
                "args": action, "text": text
            });
        }
    }
    json!({"matched": false, "local": true, "llm": false, "text": text})
}

/// `simbion.fast` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("route") {
        "route" | "dispatch" => {
            let text = a["text"].as_str().ok_or("TEXT_REQUIRED")?;
            Ok(route(text))
        }
        _ => Err("UNKNOWN_FAST_OP".into()),
    }
}

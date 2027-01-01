//! A registry is a declaration. A historical effect and a live sample are separate evidence.
use super::*;
pub(super) fn register(db: &Connection, id: &str, p: &Value) -> Fallible<()> {
    let v = &p["continual"]["perspective"];
    if v["subject"] != mind::subject(db)? {
        return Ok(());
    }
    let Some(binding) = v["binding"]
        .as_str()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    else {
        return Ok(());
    };
    db.execute_batch("CREATE TABLE IF NOT EXISTS perspective_links(id TEXT PRIMARY KEY REFERENCES episodes(id) ON DELETE CASCADE, binding TEXT NOT NULL,attempt TEXT NOT NULL)")?;
    db.execute(
        "INSERT OR IGNORE INTO perspective_links VALUES(?,?,?)",
        params![id, binding, field(p, "attempt")?],
    )?;
    Ok(())
}
pub(super) fn observed(db: &Connection, now: u64) -> Fallible<Value> {
    let links: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='perspective_links')",
        [],
        |r| r.get(0),
    )?;
    let join = if links {
        "LEFT JOIN perspective_links p ON p.id=e.id AND p.attempt=r.attempt"
    } else {
        "LEFT JOIN (SELECT NULL binding) p ON 1=1"
    };
    let mut stmt=db.prepare(&format!("SELECT e.app,e.id,e.opened_utc,r.status,p.binding,c.report FROM episodes e JOIN receipts r ON e.id=r.action_id LEFT JOIN checks c ON e.id=c.action_id {join} WHERE e.opened_utc BETWEEN ? AND ? ORDER BY e.opened_utc DESC LIMIT 8"))?;
    let mut rows = stmt.query(params![now.saturating_sub(MAX_AGE), now])?;
    let mut effects = vec![];
    while let Some(row) = rows.next()? {
        let app: String = row.get(0)?;
        let id: String = row.get(1)?;
        if !APPS.contains(&app.as_str()) || !valid_id(&id) {
            continue;
        }
        let binding: Option<String> = row.get(4)?;
        let receipt: String = row.get(3)?;
        let witness: Value = row
            .get::<_, Option<String>>(5)?
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_default();
        let origin = if binding.is_none() {
            "unattributed"
        } else if werkudara::disputed(&witness) {
            "disputed"
        } else if receipt == "confirmed" && witness["claims"]["journal_digest"] == "supported" {
            "bound_and_checked"
        } else if receipt == "unknown" {
            "pending"
        } else {
            "bound_only"
        };
        effects.push(json!({"app":app,"effect":id,"binding":binding,"at":row.get::<_,u64>(2)?,"origin":origin,
    "receipt":receipt,"source":"journal","historic":true,"retry":false}));
    }
    Ok(json!(effects))
}
fn frame(v: &Value) -> Value {
    let f = &v["foreground"];
    let screen = &v["virtual_screen"];
    if f["pid"].as_u64().unwrap_or(0) == 0 || screen["width"].as_i64().unwrap_or(0) < 1 {
        return Value::Null;
    }
    let fingerprint = hash(
        json!([
            life().0,
            v["session_id"],
            f["pid"],
            f["class"],
            f["title"],
            screen
        ])
        .to_string()
        .as_bytes(),
    );
    json!({"process":hash(format!("{}-{}",life().0,f["pid"]).as_bytes()),"fingerprint":fingerprint,"observed_ms":now_ms(),"source":"win32_foreground","live_grant":false})
}
/// Fresh desktop frame for the current foreground window. Used to renew the
/// turn's observed focus after the agent itself observes or acts.
pub(crate) fn desktop_frame() -> Value {
    frame(&crate::computer_use_observe())
}
/// Build a desktop frame from an already-observed value, avoiding a second
/// observation when the caller has one.
pub(crate) fn frame_from(v: &Value) -> Value {
    frame(v)
}
// Metadata only. Never follow symlinks or open user file contents.
fn scan(root: &Path, namespace: &str) -> Value {
    let Ok(items) = std::fs::read_dir(root) else {
        return json!({"observed":false});
    };
    let mut nodes = Vec::new();
    let mut truncated = false;
    let mut skipped = 0;
    for (i, item) in items.enumerate() {
        if i >= 64 {
            truncated = true;
            break;
        }
        let Ok(item) = item else {
            skipped += 1;
            continue;
        };
        let p = item.path();
        if item.file_name().to_string_lossy().starts_with('.')
            || !item.file_type().is_ok_and(|t| t.is_file())
        {
            skipped += 1;
            continue;
        }
        let Ok(m) = std::fs::symlink_metadata(&p) else {
            skipped += 1;
            continue;
        };
        if !m.is_file() {
            skipped += 1;
            continue;
        }
        let kind = match p
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "py" | "go" | "rs" | "js" | "cpp" | "ts" | "java" | "cs" => "source",
            "dll" | "exe" | "so" | "dylib" => "binary",
            _ => "file",
        };
        let id = hash(format!("{}:{:?}", namespace, item.file_name()).as_bytes());
        let stamp = hash(format!("{}:{}:{:?}", id, m.len(), m.modified().ok()).as_bytes());
        nodes.push(json!({"id":id,"kind":kind,"stamp":stamp}));
    }
    nodes.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    json!({"observed":true,"nodes":nodes,"observed_ms":now_ms(),"truncated":truncated,"skipped":skipped,"recursive":false})
}
pub(super) fn snapshot(goal: &str, history: &Value, namespace: Option<&str>) -> Value {
    let tools = crate::agent_tools();
    let names = tools
        .iter()
        .filter_map(|v| v["function"]["name"].as_str())
        .collect::<Vec<_>>();
    let desktop = if cognition::matches_goal(goal, "desktop") || goal.contains("peta tubuh") {
        frame(&crate::computer_use_observe())
    } else {
        Value::Null
    };
    let mut edges = Vec::new();
    let process = hash(format!("{}-{}", life().0, std::process::id()).as_bytes());
    if let Ok(path) = std::env::current_exe() {
        edges.push(json!({"from":process,"relation":"running_binary","to":hash(format!("{}:{:?}",life().0,path).as_bytes()),"at":now_ms()}))
    }
    let files = if cognition::matches_goal(goal, "files") || goal.contains("peta tubuh") {
        scan(&crate::workspace_root(), namespace.unwrap_or(&life().0))
    } else {
        Value::Null
    };
    for node in files["nodes"].as_array().into_iter().flatten() {
        edges.push(json!({"from":"workspace","relation":"contains","to":node["id"],"at":files["observed_ms"]}))
    }
    if desktop.is_object() {
        edges.push(json!({"from":desktop["process"],"relation":"foreground_window","to":desktop["fingerprint"],"at":desktop["observed_ms"]}));
    }
    for effect in history.as_array().into_iter().flatten() {
        edges.push(json!({"from":effect["app"],"relation":"historical_receipt","to":effect["effect"],"at":effect["at"]}));
        if effect["binding"].is_string() {
            edges.push(json!({"from":effect["binding"],"relation":effect["origin"],"to":effect["effect"],"at":effect["at"]}));
        }
    }
    json!({"edges":edges,"tools":names,"registered":names.len(),"desktop":desktop,"effects":history,"grants":false,
 "files":files,"current_process":process,"os":std::env::consts::OS})
}
pub(crate) fn same_focus(state: &Value) -> bool {
    let old = &state["core_v8"]["body"]["desktop"]["fingerprint"];
    if old.is_null() {
        return true;
    }
    if now_ms()
        .checked_sub(
            state["core_v8"]["body"]["desktop"]["observed_ms"]
                .as_u64()
                .unwrap_or_default(),
        )
        .is_none_or(|age| age > 30_000)
    {
        return false;
    }
    let fresh = desktop_frame();
    old.is_string() && fresh["fingerprint"] == *old
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn historic_edges_preserve_disputes_and_stale_frames_fail() {
        let graph = snapshot(
            "",
            &json!([{"app":"photo","effect":"e","binding":"b","origin":"disputed","at":100}]),
            None,
        );
        assert!(graph["edges"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["relation"] == "disputed"));
        assert_eq!(graph["grants"], false);
        assert!(!same_focus(
            &json!({"core_v8":{"body":{"desktop":{"observed_ms":1,"fingerprint":"stale"}}}})
        ));
    }
    #[test]
    fn file_map_detects_changes_without_paths() {
        let root = std::env::temp_dir().join(hex_bytes(&random_bytes(16)));
        std::fs::create_dir(&root).unwrap();
        let p = root.join("private-name.rs");
        std::fs::write(&p, "private contents").unwrap();
        let first = scan(&root, "session");
        assert!(!first.to_string().contains("private"));
        assert_ne!(
            first["nodes"][0]["id"],
            scan(&root, "after-erase")["nodes"][0]["id"]
        );
        std::fs::write(&p, "x").unwrap();
        let next = scan(&root, "session");
        assert_eq!(first["nodes"][0]["id"], next["nodes"][0]["id"]);
        assert_ne!(first["nodes"][0]["stamp"], next["nodes"][0]["stamp"]);
        std::fs::remove_file(p).unwrap();
        assert_eq!(scan(&root, "session")["nodes"], json!([]));
        std::fs::remove_dir(root).unwrap()
    }
    #[test]
    fn foreground_is_sensitive_to_process_and_display_but_does_not_copy_titles() {
        let mut v = json!({"foreground":{"pid":4,"title":"private","class":"A"},"virtual_screen":{"width":800}});
        let first = frame(&v);
        assert!(!first.to_string().contains("private"));
        v["foreground"]["pid"] = json!(5);
        assert_ne!(frame(&v)["fingerprint"], first["fingerprint"]);
        v["foreground"]["pid"] = json!(4);
        v["virtual_screen"]["width"] = json!(900);
        assert_ne!(frame(&v)["fingerprint"], first["fingerprint"]);
        assert!(frame(&Value::Null).is_null());
    }
}

//! Skill compile: turn a grounded procedure into a local `damar-skill` file
//! under `data_dir/simbion-v2/skills/` so the same step list can be replayed
//! by the local runtime without asking the LLM again.
use super::*;

fn skills_dir() -> PathBuf {
    data_dir().join("simbion-v2").join("skills")
}

/// `simbion.skill` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("list") {
        "compile" => {
            let id = a["id"].as_str().ok_or("ID_REQUIRED")?;
            let proc = hostgraph::proc_get(id).ok_or("UNKNOWN_PROCEDURE")?;
            let steps = proc["steps"]
                .as_array()
                .cloned()
                .ok_or("BAD_PROCEDURE")?;
            if steps.is_empty() || steps.len() > 24 {
                return Err("STEPS_BOUNDS".into());
            }
            let goal = proc["goal"].as_str().unwrap_or("").to_string();
            let skill = json!({
                "schema": 1, "kind": "damar-skill", "learned": "simbion",
                "id": id, "goal": goal, "steps": steps,
                "ok_count": proc["ok_count"],
                "compiled_ms": now_ms(), "source": "procedure",
            });
            let dir = skills_dir();
            fs::create_dir_all(&dir).map_err(|_| "SKILL_DIR")?;
            let path = dir.join(format!("{id}.skill.json"));
            let body = skill.to_string();
            crate::atomic_write(&path, body.as_bytes())?;
            Ok(json!({
                "id": id, "path": path.to_string_lossy(), "steps": steps.len(),
                "compiled": true, "verified": path.is_file()
            }))
        }
        _ => {
            let mut list = Vec::new();
            if let Ok(rd) = fs::read_dir(skills_dir()) {
                for e in rd.flatten() {
                    let name = e.file_name().to_string_lossy().to_string();
                    if !name.ends_with(".skill.json") {
                        continue;
                    }
                    let bytes = e.metadata().map(|m| m.len()).unwrap_or(0);
                    list.push(json!({
                        "id": name.trim_end_matches(".skill.json"),
                        "file": name, "bytes": bytes,
                        "path": e.path().to_string_lossy(),
                    }));
                }
            }
            Ok(json!({"skills": list, "count": list.len()}))
        }
    }
}

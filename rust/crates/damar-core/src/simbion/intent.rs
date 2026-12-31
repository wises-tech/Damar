//! Intent compiler: a tiny text DSL compiled to a grounded procedure.
//!
//!   goal: tulis dan baca catatan
//!   write file:C:\tmp\note.txt {"content":"hello"}
//!   read  file:C:\tmp\note.txt {"limit":200}
//!
//! Each line is `verb target [json-args]`. Every step is validated against
//! the capability registry before the procedure is stored, then replayed
//! through the same grant-gated bus as any other host action.
use super::*;

fn parse_line(line: &str) -> Result<Value> {
    let mut parts = line.splitn(3, char::is_whitespace);
    let verb = parts.next().unwrap_or("").trim();
    let target = parts.next().unwrap_or("").trim();
    if verb.is_empty() || target.is_empty() {
        return Err("INTENT_LINE_SHAPE".into());
    }
    let args = match parts.next().map(str::trim) {
        Some("") | None => json!({}),
        Some(j) => serde_json::from_str::<Value>(j).map_err(|_| "INTENT_BAD_ARGS")?,
    };
    Ok(json!({"target": target, "verb": verb, "args": args}))
}

pub(crate) fn compile(a: &Value) -> Result<Value> {
    let text = a["text"].as_str().ok_or("TEXT_REQUIRED")?;
    let mut goal: Option<String> = a["goal"].as_str().map(String::from);
    let mut steps = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(g) = line.strip_prefix("goal:") {
            goal = Some(g.trim().to_string());
            continue;
        }
        if line.starts_with("goal ") && line.len() > 5 && line.as_bytes()[4] == b':' {
            goal = Some(line[5..].trim().to_string());
            continue;
        }
        steps.push(parse_line(line)?);
        if steps.len() > 24 {
            return Err("STEPS_BOUNDS".into());
        }
    }
    if steps.is_empty() {
        return Err("NO_STEPS".into());
    }
    let goal = goal.ok_or("GOAL_REQUIRED")?;
    if goal.trim().is_empty() {
        return Err("GOAL_REQUIRED".into());
    }
    // Validate each step against the capability registry before storing.
    for s in &steps {
        let target = s["target"].as_str().unwrap_or("");
        let verb = s["verb"].as_str().unwrap_or("");
        affordance::resolve(target, verb)?;
    }
    let id = format!("pr-{}", &hash(goal.trim().as_bytes())[..16]);
    hostgraph::proc_save(&id, &goal, &json!(steps))?;
    Ok(json!({
        "id": id, "goal": goal, "steps": steps.len(), "compiled": true,
        "steps_preview": steps, "verified": true
    }))
}

fn run(a: &Value) -> Result<Value> {
    let mut req = a.clone();
    req["op"] = json!("replay");
    proc::control(&req)
}

/// `simbion.intent` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("compile") {
        "run" | "replay" => run(a),
        "compile" => compile(a),
        _ => Err("UNKNOWN_INTENT_OP".into()),
    }
}

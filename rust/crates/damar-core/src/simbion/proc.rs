//! Procedures: record a verified multi-step host action sequence and replay
//! it later through the same grounded bus (grant, capability, receipt).
use super::*;

const MAX_STEPS: usize = 24;

fn run_steps(steps: &[Value], grant: bool) -> Result<(Vec<Value>, bool)> {
    let mut receipts = Vec::new();
    for step in steps {
        let mut req = step.clone();
        req["grant"] = json!(grant);
        let out = bus::act(&req)?;
        let verified = out["receipt"]["verified"].as_bool().unwrap_or(false);
        receipts.push(json!({
            "id": out["id"], "target": step["target"], "verb": step["verb"],
            "verified": verified
        }));
        if !verified {
            return Ok((receipts, false));
        }
    }
    Ok((receipts, true))
}

/// `simbion.proc` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("list") {
        "record" => {
            let goal = a["goal"].as_str().ok_or("GOAL_REQUIRED")?;
            let steps = a["steps"].as_array().ok_or("STEPS_REQUIRED")?.clone();
            if steps.is_empty() || steps.len() > MAX_STEPS {
                return Err("STEPS_BOUNDS".into());
            }
            let grant = a["grant"].as_bool().unwrap_or(true);
            let id = format!("pr-{}", &hash(goal.as_bytes())[..16]);
            let (receipts, all_ok) = run_steps(&steps, grant)?;
            if !all_ok {
                return Ok(json!({
                    "id": id, "goal": goal, "stored": false,
                    "failed": receipts.last().cloned().unwrap_or(Value::Null),
                    "receipts": receipts
                }));
            }
            hostgraph::proc_save(&id, goal, &json!(steps))?;
            Ok(json!({
                "id": id, "goal": goal, "stored": true, "steps": steps.len(),
                "receipts": receipts, "verified": true
            }))
        }
        "replay" => {
            let id = a["id"].as_str().ok_or("ID_REQUIRED")?;
            let proc = hostgraph::proc_get(id).ok_or("UNKNOWN_PROCEDURE")?;
            let steps = proc["steps"].as_array().cloned().ok_or("BAD_PROCEDURE")?;
            if steps.is_empty() || steps.len() > MAX_STEPS {
                return Err("STEPS_BOUNDS".into());
            }
            let grant = a["grant"].as_bool().unwrap_or(false);
            let (receipts, all_ok) = run_steps(&steps, grant)?;
            if all_ok {
                hostgraph::proc_bump(id);
            }
            Ok(json!({
                "id": id, "goal": proc["goal"], "replayed": true,
                "verified": all_ok, "receipts": receipts,
                "ok_count": hostgraph::proc_get(id).map(|p| p["ok_count"].clone()).unwrap_or(Value::Null)
            }))
        }
        _ => Ok(json!({"procedures": hostgraph::proc_list(50)})),
    }
}

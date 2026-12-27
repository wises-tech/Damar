//! Explicit local, one-shot commands. No shell, provider call, or HTTP listener.
use super::*;
use crate::{authority_gate_decision, execute_tool_approved, self_model, AuthorityGateDecision};

pub(crate) fn run(args: &[String]) -> Result<Value> {
    let (flag, rest) = args.split_first().ok_or("NEED_--shadow_OR_--approve")?;
    let live = match flag.as_str() {
        "--shadow" => false,
        "--approve" => true,
        _ => return Err("NEED_--shadow_OR_--approve".into()),
    };
    if std::env::var_os("DAMAR_WORKSPACE").is_none() {
        return Err("EXPLICIT_WORKSPACE_REQUIRED".into());
    }
    let text = rest.join(" ");
    let request = self_model::first(&text).ok_or("UNKNOWN_SIMBION_INTENT")?;
    let name = request["tool"].as_str().ok_or("TOOL")?;
    let input = &request["args"];
    if name != "damar_control"
        || !matches!(
            input["action"].as_str(),
            Some(
                "simbion.document"
                    | "simbion.video"
                    | "simbion.photo"
                    | "simbion.subtitle"
                    | "simbion.arena"
            )
        )
    {
        return Err("LOCAL_RECIPE_REQUIRED".into());
    }
    if matches!(
        authority_gate_decision(authority_mode(), name, input),
        AuthorityGateDecision::Deny
    ) {
        return Err("READ_ONLY_PROFILE".into());
    }
    // --approve is explicit approval of this single named effect. This
    // process never reuses a live grant from a running desktop session.
    configure(&json!({"value":if live{"live"}else{"shadow"}}))?;
    let out = execute_tool_approved(name, input, true);
    Ok(out)
}

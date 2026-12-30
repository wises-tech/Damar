//! Capability registry: what the host node actually affords.
//!
//! Phase 2 of the "Inang" plan. A capability is a grounded descriptor
//! (target id + verb + risk + how the result is verified) derived from the
//! durable HostGraph, never from a screenshot.
use super::*;

pub(crate) const WINDOW_VERBS: &[&str] = &[
    "focus", "close", "type", "uia.inventory", "uia.invoke", "uia.set", "uia.read",
];
pub(crate) const PROCESS_VERBS: &[&str] = &["inspect", "kill"];
pub(crate) const FILE_VERBS: &[&str] = &["read", "write", "list", "open"];
pub(crate) const ROOT_VERBS: &[&str] = &["list"];
pub(crate) const ORGAN_VERBS: &[&str] = &["open", "state"];
pub(crate) const CORE_VERBS: &[&str] = &[
    "shell", "net", "launch", "screen", "keys.start", "keys.dump", "keys.stop",
];

fn file_kind(kind: &str) -> bool {
    matches!(
        kind,
        "file" | "document"
            | "data"
            | "code"
            | "web"
            | "image"
            | "video"
            | "audio"
            | "archive"
            | "application"
            | "folder"
    )
}

pub(crate) fn verbs_for(kind: &str) -> Vec<&'static str> {
    if kind == "window" {
        WINDOW_VERBS.to_vec()
    } else if kind == "process" {
        PROCESS_VERBS.to_vec()
    } else if kind == "file-root" {
        ROOT_VERBS.to_vec()
    } else if kind == "organ" {
        ORGAN_VERBS.to_vec()
    } else if kind == "core" {
        CORE_VERBS.to_vec()
    } else if matches!(kind, "net" | "ui") {
        vec!["inspect"]
    } else if kind == "app" {
        vec!["inspect", "launch"]
    } else if kind == "startup" {
        vec!["inspect", "remove"]
    } else if file_kind(kind) {
        FILE_VERBS.to_vec()
    } else {
        Vec::new()
    }
}

pub(crate) fn risk(verb: &str) -> &'static str {
    match verb {
        "read" | "list" | "inspect" | "state" | "uia.inventory" | "uia.read" | "keys.dump"
        | "screen" | "net" => "read",
        "kill" | "close" | "write" | "shell" | "launch" | "uia.invoke" | "uia.set" | "type"
        | "keys.start" | "keys.stop" | "open" | "focus" => "write",
        _ => "destructive",
    }
}

fn verify_for(verb: &str) -> &'static str {
    match verb {
        "read" | "list" => "bytes read back equal metadata",
        "write" => "re-read hash equals written bytes",
        "shell" => "child exit status captured",
        "launch" => "child pid observed alive after spawn",
        "kill" => "pid gone from process table",
        "focus" => "GetForegroundWindow equals target hwnd",
        "close" => "IsWindow(target) becomes 0",
        "type" => "UIA worker confirmed SendWait completed",
        "uia.inventory" | "uia.read" => "UIA worker returned element tree",
        "uia.invoke" | "uia.set" => "UIA worker confirmed pattern call",
        "screen" => "capture file exists with non-zero length",
        "keys.start" | "keys.stop" => "key sensor thread state toggled",
        "keys.dump" => "key log file read back",
        "net" => "HTTP response status and body size read back",
        _ => "state read back",
    }
}

/// Resolve a target id to a grounded capability descriptor.
pub(crate) fn resolve(target: &str, verb: &str) -> Result<Value> {
    let target = hostgraph::resolve_target(target);
    let node = hostgraph::find(&target).ok_or_else(|| "UNKNOWN_TARGET".to_string())?;
    let kind = node["kind"].as_str().unwrap_or("");
    let allowed = verbs_for(kind);
    if !allowed.contains(&verb) {
        return Err("VERB_NOT_ALLOWED".into());
    }
    Ok(json!({
        "target": target, "kind": kind, "label": node["label"], "verb": verb,
        "risk": risk(verb), "verify": verify_for(verb),
        "grant": hostgraph::grant_info(&target, verb),
    }))
}

/// `simbion.cap` control surface.
pub(crate) fn list(a: &Value) -> Result<Value> {
    let kind = a["kind"].as_str();
    let limit = a["limit"].as_u64().unwrap_or(60).min(500) as usize;
    let nodes = hostgraph::nodes(kind, limit);
    let caps: Vec<Value> = nodes
        .iter()
        .filter_map(|n| {
            let k = n["kind"].as_str().unwrap_or("");
            let verbs = verbs_for(k);
            if verbs.is_empty() {
                return None;
            }
            Some(json!({
                "target": n["id"], "kind": k, "label": n["label"],
                "verbs": verbs,
                "risk": verbs.iter().map(|v| json!({"verb": v, "risk": risk(v), "verify": verify_for(v)})).collect::<Vec<_>>(),
                "revision": n["revision"],
            }))
        })
        .collect();
    Ok(json!({
        "count": caps.len(),
        "capabilities": caps,
        "always_on": true,
        "note": "capability descriptors derived from the durable HostGraph, not screenshots",
        "graph": hostgraph::summary(),
    }))
}

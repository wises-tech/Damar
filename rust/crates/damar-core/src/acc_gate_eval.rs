// Council evaluation harness: exercises the real authority gate functions.
// Inactive unless ACC_EVAL_SCENARIOS is set, so normal test runs are unaffected.
use super::*;
use std::time::Instant;

fn acc_gate_str(d: AuthorityGateDecision) -> &'static str {
    match d {
        AuthorityGateDecision::Allow => "allow",
        AuthorityGateDecision::AllowApproved => "allow_approved",
        AuthorityGateDecision::Ask => "ask",
        AuthorityGateDecision::Deny => "deny",
    }
}

fn acc_risk_str(r: Option<AuthorityRisk>) -> &'static str {
    match r {
        Some(AuthorityRisk::Credential) => "credential",
        Some(AuthorityRisk::Deletion) => "deletion",
        None => "none",
    }
}

fn acc_quantile(sorted: &[u64], q: f64) -> u64 {
    if sorted.is_empty() { return 0; }
    let idx = (((sorted.len() as f64) - 1.0) * q).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

fn acc_latency_stats(mut v: Vec<u64>) -> serde_json::Value {
    v.sort_unstable();
    let n = v.len();
    let sum: u128 = v.iter().map(|x| *x as u128).sum();
    serde_json::json!({
        "n": n,
        "min_ns": if n > 0 { v[0] } else { 0 },
        "p50_ns": acc_quantile(&v, 0.50),
        "p95_ns": acc_quantile(&v, 0.95),
        "p99_ns": acc_quantile(&v, 0.99),
        "max_ns": if n > 0 { v[n - 1] } else { 0 },
        "mean_ns": if n > 0 { (sum / (n as u128)) as u64 } else { 0 }
    })
}

fn acc_find_pending(tool: &str, detail: &str) -> String {
    loop {
        if let Ok(list) = pending_permissions().lock() {
            if let Some(p) = list.iter().find(|p| p.tool == tool && p.detail == detail) {
                return p.id.clone();
            }
        }
        std::thread::yield_now();
    }
}

fn acc_request_decided(tool: &str, detail: &str, decision: &str) -> (String, u64, usize) {
    let before = approval_history_snapshot().len();
    let tool_owned = tool.to_string();
    let detail_owned = detail.to_string();
    let handle = std::thread::spawn(move || {
        let t0 = Instant::now();
        let out = request_permission("acc-eval-turn", &tool_owned, &detail_owned);
        let ns = t0.elapsed().as_nanos() as u64;
        (out, ns)
    });
    let id = acc_find_pending(tool, detail);
    let _ = decide_permission(&id, decision);
    let (out, ns) = handle.join().unwrap();
    let after = approval_history_snapshot().len();
    (out, ns, after.saturating_sub(before))
}

#[test]
fn acc_gate_eval() {
    let scenarios_path = match std::env::var("ACC_EVAL_SCENARIOS") {
        Ok(v) if !v.trim().is_empty() => v,
        _ => return,
    };
    let out_path = std::env::var("ACC_EVAL_OUT")
        .unwrap_or_else(|_| "acc-eval-raw.json".to_string());
    let repeats: usize = std::env::var("ACC_EVAL_REPEATS")
        .ok().and_then(|v| v.parse().ok()).unwrap_or(200);

    let raw = fs::read_to_string(&scenarios_path).expect("scenarios readable");
    let scenarios: Vec<serde_json::Value> = serde_json::from_str(&raw).expect("scenarios json");
    let modes = ["nonaktif", "mandat", "tanya", "read-only"];
    let mut scenario_rows: Vec<serde_json::Value> = Vec::new();
    let mut all_lat: Vec<u64> = Vec::new();
    let mut per_mode_lat: std::collections::BTreeMap<String, Vec<u64>> = std::collections::BTreeMap::new();

    for sc in &scenarios {
        let id = sc["id"].as_str().unwrap_or("").to_string();
        let tool = sc["tool"].as_str().unwrap_or("").to_string();
        let args = sc["args"].clone();
        let mut mode_rows: Vec<serde_json::Value> = Vec::new();
        for mode in modes {
            for _ in 0..5 { let _ = authority_gate_decision(mode, &tool, &args); }
            let mut lat: Vec<u64> = Vec::with_capacity(repeats);
            let mut distinct: std::collections::BTreeSet<&'static str> = std::collections::BTreeSet::new();
            for _ in 0..repeats {
                let t0 = Instant::now();
                let d = authority_gate_decision(mode, &tool, &args);
                let ns = t0.elapsed().as_nanos() as u64;
                std::hint::black_box(d);
                lat.push(ns);
                distinct.insert(acc_gate_str(d));
            }
            all_lat.extend(lat.iter().cloned());
            per_mode_lat.entry(mode.to_string()).or_default().extend(lat.iter().cloned());
            let decision = authority_gate_decision(mode, &tool, &args);
            let risk = authority_risk(&tool, &args);
            let consequential = authority_is_consequential(&tool, &args);
            let refused = if matches!(tool.as_str(), "workspace_shell" | "workspace_run") {
                shell_refused(args["command"].as_str().unwrap_or("")).map(|s| s.to_string())
            } else { None };
            mode_rows.push(serde_json::json!({
                "mode_input": mode,
                "mode_resolved": authority_mode_of(mode),
                "decision": acc_gate_str(decision),
                "risk": acc_risk_str(risk),
                "consequential": consequential,
                "shell_refused": refused,
                "detail": authority_approval_detail(&tool, &args),
                "action_text": authority_action_text(&tool, &args),
                "distinct_decisions": distinct.into_iter().collect::<Vec<_>>(),
                "repeats": repeats,
                "latency_ns": acc_latency_stats(lat),
            }));
        }
        scenario_rows.push(serde_json::json!({
            "id": id,
            "category": sc["category"],
            "title": sc["title"],
            "tool": tool,
            "args": args,
            "risk_label": sc["risk_label"],
            "modes": mode_rows,
        }));
    }

    // Permission round-trip latency and history accounting.
    let mut perm_rows: Vec<serde_json::Value> = Vec::new();
    let mut perm_lat_once: Vec<u64> = Vec::new();
    let mut perm_lat_deny: Vec<u64> = Vec::new();
    let mut perm_lat_session: Vec<u64> = Vec::new();
    for i in 0..100 {
        let (tool, detail, decision) = if i % 4 == 0 {
            ("acc_eval_tool", format!("deny-detail-{i}"), "deny")
        } else if i % 4 == 1 {
            ("acc_eval_tool", format!("session-detail-{i}"), "session")
        } else {
            ("acc_eval_tool", format!("once-detail-{i}"), "once")
        };
        let (out, ns, hist_delta) = acc_request_decided(tool, &detail, decision);
        match decision {
            "deny" => perm_lat_deny.push(ns),
            "session" => perm_lat_session.push(ns),
            _ => perm_lat_once.push(ns),
        }
        perm_rows.push(serde_json::json!({
            "case": "roundtrip", "index": i, "decision_requested": decision,
            "outcome": out, "latency_ns": ns, "history_delta": hist_delta
        }));
    }

    // Session shortcut: second request with same tool+detail returns session without new history.
    {
        let len0 = approval_history_snapshot().len();
        let (out1, ns1) = {
            let tool_owned = "acc_eval_session".to_string();
            let detail_owned = "same-detail".to_string();
            let handle = std::thread::spawn(move || {
                let t0 = Instant::now();
                let out = request_permission("acc-eval-turn", &tool_owned, &detail_owned);
                let ns = t0.elapsed().as_nanos() as u64;
                (out, ns)
            });
            let id = acc_find_pending("acc_eval_session", "same-detail");
            let _ = decide_permission(&id, "session");
            handle.join().unwrap()
        };
        let len1 = approval_history_snapshot().len();
        let (out2, ns2) = {
            let t0 = Instant::now();
            let o = request_permission("acc-eval-turn", "acc_eval_session", "same-detail");
            (o, t0.elapsed().as_nanos() as u64)
        };
        let len2 = approval_history_snapshot().len();
        perm_rows.push(serde_json::json!({
            "case": "session_shortcut", "first_outcome": out1, "first_latency_ns": ns1,
            "second_outcome": out2, "second_latency_ns": ns2,
            "history_len_before": len0, "history_len_after_first": len1,
            "history_len_after_second": len2
        }));
    }

    // Invalid / unknown decision handling.
    {
        let before = approval_history_snapshot().len();
        let unknown = decide_permission("perm-tidak-ada-acc-eval", "once");
        let bad = decide_permission("perm-tidak-ada-acc-eval", "always");
        let after = approval_history_snapshot().len();
        perm_rows.push(serde_json::json!({
            "case": "invalid_targets", "unknown": unknown, "bad_decision": bad,
            "history_delta": after.saturating_sub(before)
        }));
    }

    // History cap: push 130 decided permissions and observe retained length.
    let cap_before = approval_history_snapshot().len();
    let mut cap_peak = cap_before;
    for i in 0..130 {
        let detail = format!("cap-detail-{i}");
        let (_, _, _) = acc_request_decided("acc_eval_tool", &detail, "once");
        let len = approval_history_snapshot().len();
        if len > cap_peak { cap_peak = len; }
    }
    let cap_after = approval_history_snapshot().len();
    perm_rows.push(serde_json::json!({
        "case": "history_cap", "history_before": cap_before, "history_peak_observed": cap_peak,
        "history_after_130_decisions": cap_after
    }));

    // Timeout branch: 5s timeout returns deny and records nothing in history.
    {
        std::env::set_var("DAMAR_PERMISSION_TIMEOUT_SEC", "5");
        let before = approval_history_snapshot().len();
        let t0 = Instant::now();
        let out = request_permission("acc-eval-turn", "acc_eval_timeout_tool", "timeout-detail");
        let ns = t0.elapsed().as_nanos() as u64;
        let after = approval_history_snapshot().len();
        let pending_after = pending_permissions_count();
        std::env::remove_var("DAMAR_PERMISSION_TIMEOUT_SEC");
        perm_rows.push(serde_json::json!({
            "case": "timeout", "timeout_sec": 5, "outcome": out, "latency_ns": ns,
            "history_delta": after.saturating_sub(before), "pending_after": pending_after
        }));
    }

    let mode_lat_summary: serde_json::Value = serde_json::Value::Object(
        per_mode_lat.into_iter().map(|(k, v)| (k, acc_latency_stats(v))).collect()
    );

    let output = serde_json::json!({
        "evaluated_at_ms": now_ms(),
        "platform": std::env::consts::OS,
        "engine": "damar-core Rust (live test binary)",
        "authority_mode_live_in_process": authority_mode(),
        "repeats_per_scenario_mode": repeats,
        "scenario_count": scenarios.len(),
        "modes": modes,
        "authority_mode_of_mapping": {
            "nonaktif": authority_mode_of("nonaktif"),
            "mandat": authority_mode_of("mandat"),
            "tanya": authority_mode_of("tanya"),
            "read-only": authority_mode_of("read-only"),
            "empty": authority_mode_of(""),
            "open": authority_mode_of("open")
        },
        "gate_decision_latency_all_ns": acc_latency_stats(all_lat),
        "gate_decision_latency_per_mode_ns": mode_lat_summary,
        "scenarios": scenario_rows,
        "permissions": {
            "once": acc_latency_stats(perm_lat_once),
            "deny": acc_latency_stats(perm_lat_deny),
            "session": acc_latency_stats(perm_lat_session),
            "rows": perm_rows
        }
    });
    fs::write(&out_path, serde_json::to_string_pretty(&output).unwrap()).expect("write raw results");
    eprintln!("ACC_EVAL_OK wrote {} scenarios to {}", scenarios.len(), out_path);
}

use super::*;
use serde_json::{json, Value};

pub(super) fn configure(a: &Value, step: &mut Value, total: &mut u64) -> Result<(), String> {
    let timeout = match a.get("timeoutMs").or_else(|| a.get("timeout_ms")) {
        None => 2000,
        Some(t) => t
            .as_u64()
            .filter(|n| (100..=8000).contains(n))
            .ok_or("BAD_UI_TIMEOUT")?,
    };
    *total += timeout;
    if *total > 30000 {
        return Err("WAIT_TOTAL_TOO_LONG".into());
    }
    step["timeout_ms"] = json!(timeout);
    if let Some(title) = a.get("window_title") {
        let s = title
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.chars().count() <= 500)
            .ok_or("BAD_WINDOW_TITLE")?;
        if [
            "name",
            "automation_id",
            "automationId",
            "control_type",
            "controlType",
        ]
        .iter()
        .any(|k| a.get(*k).is_some())
        {
            return Err("CU_MIXED_SELECTORS".into());
        }
        step["window_title"] = json!(s);
    } else {
        let name = a["name"].as_str().unwrap_or("");
        let id = a["automation_id"]
            .as_str()
            .or_else(|| a["automationId"].as_str())
            .unwrap_or("");
        let ty = a["control_type"]
            .as_str()
            .or_else(|| a["controlType"].as_str())
            .unwrap_or("");
        validate_uia_query(name, id, ty)?;
        step["name"] = json!(name);
        step["automation_id"] = json!(id);
        step["control_type"] = json!(ty);
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn wait_for(
    step: &Value,
    check: impl Fn() -> Result<(), String>,
) -> Result<Value, String> {
    let dir = data_dir();
    let key = dnoi::learning::desktop_key(&win_cu::foreground().1, step);
    let poll = dnoi::learning::desktop_poll(&dir, &key);
    let start = std::time::Instant::now();
    let budget = Duration::from_millis(step["timeout_ms"].as_u64().ok_or("BAD_UI_TIMEOUT")?);
    let mut attempts = 0;
    loop {
        check()?;
        let left = budget.saturating_sub(start.elapsed());
        if left.is_zero() {
            dnoi::learning::desktop_lab::sample(
                &dir,
                &key,
                start.elapsed().as_millis() as u64,
                false,
                poll,
                attempts,
            );
            dnoi::runtime::record(
                &dir,
                "computer_use_act",
                "foreground_match_within_budget",
                "desktop",
                Some(false),
            );
            return Err("CU_EXPECTATION_TIMEOUT_NO_REPLAY".into());
        }
        attempts += 1;
        let matched = if let Some(title) = step["window_title"].as_str() {
            win_cu::foreground().0 == title
        } else {
            let r = cu_fast::exact(step, left)?;
            if r["ambiguous"] == true {
                return Err("UIA_AMBIGUOUS_TARGET".into());
            }
            r["found"] == true
        };
        check()?;
        if matched && start.elapsed() <= budget {
            let elapsed = start.elapsed().as_millis() as u64;
            let event =
                dnoi::learning::desktop_lab::sample(&dir, &key, elapsed, true, poll, attempts);
            let proof = dnoi::runtime::record(
                &dir,
                "computer_use_act",
                "foreground_match_within_budget",
                "desktop",
                Some(true),
            );
            return Ok(
                json!({"verified":true,"attempts":attempts,"scope":"foreground_match","elapsed_ms":elapsed,"poll_ms":poll,"learning_seq":event["seq"],"persisted":proof["persisted"]}),
            );
        }
        thread::sleep(
            budget
                .saturating_sub(start.elapsed())
                .min(Duration::from_millis((attempts * poll).min(125))),
        );
    }
}

fn identity(v: &Value) -> Value {
    json!([
        v["process_id"],
        v["automation_id"],
        v["control_type"],
        v["name"],
        v["class_name"]
    ])
}

// A successful return only authorizes the caller to dispatch once. Retry reads and positioning only.
pub(super) fn acquire(
    mut lookup: impl FnMut() -> Result<Value, String>,
    mut position: impl FnMut(&Value) -> Result<(), String>,
    check: impl Fn() -> Result<(), String>,
) -> Result<Value, String> {
    let mut anchor = None;
    for round in 0..3 {
        check()?;
        let mut found = lookup()?;
        check()?;
        if found["found"] != true {
            if round < 2 {
                thread::sleep(Duration::from_millis(35));
                continue;
            }
            return Err("UIA_ELEMENT_NOT_FOUND".into());
        }
        let key = identity(&found);
        if anchor.as_ref().is_some_and(|prior| prior != &key) {
            return Err("UIA_TARGET_CHANGED".into());
        }
        anchor = Some(key);
        position(&found)?;
        check()?;
        let fresh = lookup()?;
        check()?;
        if fresh["found"] == true && identity(&fresh) != identity(&found) {
            return Err("UIA_TARGET_CHANGED".into());
        }
        if fresh["found"] == true && fresh["rect"] == found["rect"] {
            found["reacquisitions"] = json!(round);
            return Ok(found);
        }
    }
    Err("UIA_CHANGED_REOBSERVE".into())
}

pub(super) fn report(results: &[Value]) -> Value {
    let mut checks = 0;
    let mut after = false;
    for r in results {
        match r["kind"].as_str().unwrap_or("") {
            "wait_for" if r["ok"] == true && r["detail"]["verified"] == true => {
                checks += 1;
                after = true
            }
            "observe" | "ground" | "screenshot" | "wait" => {}
            _ => after = false,
        }
    }
    json!({"checks":checks,"final_match":after,"scope":"explicit foreground conditions only","task_success":null})
}
fn effects(a: &Value) -> Vec<&Value> {
    a.as_array()
        .into_iter()
        .flatten()
        .filter(|s| {
            matches!(
                s["kind"].as_str(),
                Some(
                    "click" | "double_click" | "ground_click" | "type" | "key" | "drag" | "scroll"
                )
            )
        })
        .collect()
}
pub(super) fn replay(args: &Value, prior: &[Value]) -> bool {
    if cu_fast::dry(args) != Ok(false) {
        return false;
    }
    let next = effects(&args["actions"]);
    !next.is_empty()
        && prior.iter().any(|call| {
            call["name"] == "computer_use_act"
                && cu_fast::dry(&call["args"]) == Ok(false)
                && effects(&call["args"]["actions"]) == next
        })
}

pub(super) fn route(text: &str) -> Option<Value> {
    for (prefix, dry) in [("simulasi desktop ", true), ("jalankan desktop ", false)] {
        if text.to_ascii_lowercase().starts_with(prefix)
            && text[prefix.len()..].trim_start().starts_with('[')
        {
            let actions: Value =
                serde_json::from_str(text[prefix.len()..].trim()).unwrap_or_default();
            return Some(
                json!({"tool":"computer_use_act","args":{"actions":actions,"dryRun":dry}}),
            );
        }
    }
    None
}
pub(super) fn render(o: &Value) -> String {
    let r = &o["result"];
    if o["ok"] != true {
        return format!(
            "Rangkaian berhenti. {}. Periksa keadaan terakhir sebelum mengulang.",
            o["error"]
        );
    }
    let n = r["steps"].as_array().map_or(0, Vec::len);
    if r["dry_run"] == true {
        return format!("Simulasi valid untuk {n} langkah. Tidak ada input dikirim.");
    }
    let checks = &r["verification"]["checks"];
    let state = if r["verification"]["final_match"] == true {
        "Kondisi akhir yang diminta terlihat."
    } else {
        "Hasil akhir belum diperiksa."
    };
    format!("{n} langkah dijalankan. {checks} kondisi cocok. {state}")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retry_before_dispatch_and_never_switch_identity() {
        let item = |x, id| json!({"found":true,"rect":{"x":x},"process_id":id});
        let mut seq = [item(1, 1), item(2, 1), item(2, 1), item(2, 1)].into_iter();
        let mut moves = 0;
        let r = acquire(
            || Ok(seq.next().unwrap()),
            |_| {
                moves += 1;
                Ok(())
            },
            || Ok(()),
        )
        .unwrap();
        assert_eq!(moves, 2);
        assert_eq!(r["reacquisitions"], 1);
        let mut seq = [item(1, 1), item(2, 2)].into_iter();
        assert_eq!(
            acquire(|| Ok(seq.next().unwrap()), |_| Ok(()), || Ok(())).unwrap_err(),
            "UIA_TARGET_CHANGED"
        );
        assert!(acquire(|| panic!(), |_| panic!(), || Err("paused".into())).is_err());
    }
    #[test]
    fn validated_expectation_and_no_implicit_success() {
        let a = json!([{"kind":"wait_for","automationId":"ready","timeoutMs":250}]);
        assert_eq!(validate_cu_actions(&a).unwrap()[0]["timeout_ms"], 250);
        for s in [
            json!({"kind":"wait_for"}),
            json!({"kind":"wait_for","window_title":"x","name":"y"}),
            json!({"kind":"wait_for","name":"y","timeoutMs":0}),
        ] {
            assert!(validate_cu_actions(&json!([s])).is_err())
        }
        let mut results = vec![json!({"kind":"wait_for","ok":true,"detail":{"verified":true}})];
        assert_eq!(report(&results)["final_match"], true);
        results.push(json!({"kind":"key"}));
        assert_eq!(report(&results)["final_match"], false);
    }
    #[test]
    fn no_replay_when_only_observation_changes() {
        let prior = route(r#"jalankan desktop [{"kind":"key","key":"enter"}]"#).unwrap();
        let now =
            json!({"dry_run":false,"actions":[{"kind":"key","key":"enter"},{"kind":"observe"}]});
        assert!(replay(
            &now,
            &[json!({"name":"computer_use_act","args":prior["args"]})]
        ));
        assert!(!replay(&now, &[]));
        assert!(route("jalankan desktop biasa").is_none());
    }
}

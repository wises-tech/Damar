use super::*;
#[path = "desktop_lab.rs"]
pub(crate) mod desktop_lab;
use crate::{hex_bytes, sha256};
use std::collections::BTreeMap;
type Shape = BTreeMap<String, String>;
fn digest(bytes: &[u8]) -> String {
    hex_bytes(&sha256(bytes))
}
fn shape(bytes: &[u8]) -> Option<Shape> {
    if bytes.len() > 2_000_000 {
        return None;
    }
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let obj = v.as_object()?;
    if obj.is_empty() || obj.len() > 128 {
        return None;
    }
    Some(
        obj.iter()
            .map(|(key, v)| {
                (
                    digest(key.as_bytes()),
                    match v {
                        Value::Bool(_) => "bool",
                        Value::String(_) => "string",
                        Value::Number(_) => "number",
                        Value::Object(_) => "object",
                        Value::Array(_) => "array",
                        Value::Null => "null",
                    }
                    .into(),
                )
            })
            .collect(),
    )
}
#[derive(Default, Serialize, Deserialize)]
struct Skill {
    version: u64,
    active: bool,
    samples: Vec<String>,
    checks: Shape,
    regressions: u64,
}
#[derive(Default, Serialize, Deserialize)]
struct State {
    #[serde(default)]
    desktop: Value,
    #[serde(default)]
    procedures: BTreeMap<String, Procedure>,
    seq: u64,
    skills: BTreeMap<String, Skill>,
    events: Vec<Value>,
}
fn load(dir: &Path) -> Result<State, String> {
    let file = dir.join("evolution-live-v1.json");
    match File::open(file) {
        Ok(f) => serde_json::from_reader(f.take(8_388_608)).map_err(|_| "EVOLUTION_CORRUPT".into()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(State::default()),
        _ => Err("EVOLUTION_UNAVAILABLE".into()),
    }
}
fn transaction(dir: &Path, change: impl FnOnce(&mut State) -> Value) -> Result<Value, String> {
    if dir.join("dnoi-disabled").try_exists().unwrap_or(true) {
        return Ok(json!({"disabled":true}));
    }
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| "EVOLUTION_BUSY")?;
    fs::create_dir_all(dir).map_err(|_| "EVOLUTION_DIRECTORY")?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .read(true)
        .open(dir.join("evolution-live.lock"))
        .map_err(|_| "EVOLUTION_LOCK")?;
    lock.try_lock().map_err(|_| "EVOLUTION_BUSY")?;
    if dir.join("dnoi-disabled").try_exists().unwrap_or(true) {
        return Ok(json!({"disabled":true}));
    }
    let mut state = load(dir)?;
    state.seq = state.seq.checked_add(1).ok_or("EVOLUTION_FULL")?;
    let mut event = change(&mut state);
    event["seq"] = json!(state.seq);
    event["at_ms"] = json!(crate::now_ms());
    state.events.push(event.clone());
    while state.events.len() > 128 {
        state.events.remove(0);
    }
    let data = serde_json::to_vec(&state).map_err(|_| "EVOLUTION_ENCODE")?;
    if data.len() > 8_000_000 {
        return Err("EVOLUTION_FULL".into());
    }
    let tmp = dir.join(format!(
        "evolution-{}.tmp",
        hex_bytes(&crate::random_bytes(12))
    ));
    let mut f = File::create_new(&tmp).map_err(|_| "EVOLUTION_WRITE")?;
    let r = f.write_all(&data).and_then(|_| f.sync_all());
    drop(f);
    if r.and_then(|_| fs::rename(&tmp, dir.join("evolution-live-v1.json")))
        .is_err()
    {
        let _ = fs::remove_file(tmp);
        return Err("EVOLUTION_WRITE".into());
    }
    if let Some(obj) = event.as_object_mut() {
        obj.remove("fixture");
    }
    Ok(event)
}
fn matches_shape(plan: &Shape, input: &Shape) -> bool {
    !plan.is_empty() && plan.iter().all(|(k, t)| input.get(k) == Some(t))
}
fn replay(plan: &Shape) -> bool {
    !plan.is_empty()
        && matches_shape(plan, plan)
        && plan.keys().all(|key| {
            let mut altered = plan.clone();
            altered.remove(key);
            !matches_shape(plan, &altered)
        })
}
pub(crate) fn learn(dir: &Path, path: &Path, bytes: &[u8], verified: Option<bool>) -> Value {
    if !path
        .extension()
        .is_some_and(|x| x.eq_ignore_ascii_case("json"))
    {
        return Value::Null;
    }
    let id = format!("learned-json-{}", digest(path.to_string_lossy().as_bytes()));
    let sample = digest(bytes);
    let input = shape(bytes);
    let change = |state: &mut State| {
        if !state.skills.contains_key(&id) && state.skills.len() >= 128 {
            return json!({"status":"capacity"});
        }
        let skill = state.skills.entry(id.clone()).or_default();
        let prior = skill.active;
        let checks_before = skill.checks.len();
        let test = if prior || skill.samples.len() == 3 {
            input
                .as_ref()
                .map(|fields| json!({"required":skill.checks,"observed":fields}))
        } else {
            None
        };
        let mut status = "incomplete";
        let mut anomaly = false;
        if verified == Some(true) {
            if let Some(fields) = input {
                if prior {
                    if matches_shape(&skill.checks, &fields) {
                        status = "matched"
                    } else {
                        anomaly = true;
                    }
                } else if !skill.samples.contains(&sample) {
                    if skill.samples.is_empty() {
                        skill.checks = fields;
                        skill.version += 1;
                    } else if skill.samples.len() < 3 {
                        skill.checks.retain(|k, t| fields.get(k) == Some(t));
                    } else if matches_shape(&skill.checks, &fields) && replay(&skill.checks) {
                        skill.active = true;
                    } else {
                        anomaly = true;
                    }
                    if !anomaly {
                        skill.samples.push(sample.clone());
                        status = if skill.active {
                            "activated"
                        } else if skill.samples.len() == 3 {
                            "compiled"
                        } else {
                            "collecting"
                        };
                    }
                } else {
                    status = "duplicate";
                }
            } else if prior {
                anomaly = true;
            }
        } else if prior {
            anomaly = true;
        }
        if anomaly {
            skill.regressions += 1;
            skill.active = false;
            skill.checks.clear();
            skill.samples.clear();
            status = if prior {
                "rolled_back"
            } else {
                "candidate_rejected"
            };
        }
        let mut e = json!({"id":id,"version":skill.version,"status":status,"previous_checks":checks_before,
 "checks":skill.checks.len(),"active":skill.active,"sample":sample,"verified":verified,
 "scope":"advisory_json_structure","replay":"no_side_effects"});
        if let Some(test) = test {
            e["fixture"] = test;
        }
        if anomaly {
            e["proposal"] = json!({"hypothesis":"Schema changed or evidence is incomplete","baseline":"byte readback only","metric":"held-out shape mismatches","budget":4,"stop":"first mismatch","action":"inspect independently before reuse"});
        }
        e
    };
    transaction(dir, change).unwrap_or_else(|e| json!({"error":e}))
}
pub(crate) fn catalog(dir: &Path) -> Vec<Value> {
    if dir.join("dnoi-disabled").try_exists().unwrap_or(true) {
        return vec![];
    }
    let mut catalog = desktop_lab::catalog(dir);
    catalog.extend(load(dir).unwrap_or_default().skills.into_iter().filter(|(id,s)|s.active&&id.starts_with("learned-json-")&&id.len()==77&&id[13..].bytes().all(|x|x.is_ascii_hexdigit()))
 .map(|(id,s)|json!({"id":id,"name":"Learned JSON structure check","description":"Automatic local JSON field type validation after verified writes","version":s.version,"checks":s.checks.len(),"content":"Advisory only. Inspect schema drift. Never repeat a write to fix a warning."})));
    catalog
}
pub(super) fn status(dir: &Path) -> ApiResult {
    let state = load(dir).map_err(|_| (503, "EVOLUTION_UNAVAILABLE"))?;
    let procedures=state.procedures.iter().map(|(id,p)|json!({"id":id,"version":p.version,"active":p.active,"trials":p.trials,"mismatches":p.mismatches,"transfers":p.transfers,"distinct_examples":p.paths.len()})).collect::<Vec<_>>();
    Ok(
        json!({"desktop_lab":state.desktop,"procedures":procedures,"sequence":state.seq,"events":state.events,"skills":catalog(dir),"history_limit":128,"mode":"advisory"}),
    )
}

pub(crate) fn observe(dir: &Path, model: &str, tool: &str, out: &Value) -> Value {
    if !matches!(
        tool,
        "workspace_read"
            | "workspace_write"
            | "workspace_edit"
            | "media_verify"
            | "computer_use_act"
            | "computer_use_observe"
            | "computer_use_ground"
    ) {
        return Value::Null;
    }
    if tool == "computer_use_act" && out["result"]["dry_run"] == true {
        return Value::Null;
    }
    let proof = &out["result"]["dnoi"];
    let ok = out["ok"].as_bool() == Some(true);
    // Preserve the tool's own proof in the raw outcome, but never train the
    // channel on a positive sample contradicted by the independent readback.
    let verified = if out["witness"]["matched"] == false || out["procedure"]["matched"] == false {
        Some(false)
    } else {
        proof["verified"].as_bool().filter(|v| ok || !*v)
    };
    let reason = match out["error"]
        .as_str()
        .and_then(|e| e.split_whitespace().next())
    {
        Some("CU_EXPECTATION_TIMEOUT_NO_REPLAY") => "foreground_deadline_missed",
        Some("UIA_AMBIGUOUS_TARGET" | "UIA_TARGET_CHANGED" | "UIA_TARGET_OCCLUDED_OR_DISABLED") => {
            "target_changed"
        }
        Some("OLD_TEXT_NOT_UNIQUE") => "ambiguous_edit",
        Some("CU_FOCUS_CHANGED_REOBSERVE" | "CU_POINTER_MOVED") => "target_changed",
        Some("PERMISSION_DENIED_BY_OWNER" | "CU_DISABLED_BY_OWNER") => "permission",
        Some("MEDIA_PROBE_FAILED" | "FFPROBE_UNAVAILABLE") => "missing_probe",
        _ if verified == Some(false) => "postcondition_mismatch",
        _ if !ok => "unresolved",
        _ if verified.is_none() => "unverified",
        _ => "verified",
    };
    let change = |state: &mut State| {
        let prior = state
            .events
            .iter()
            .rev()
            .filter(|v| v["tool"] == tool)
            .take(16)
            .collect::<Vec<_>>();
        let samples = prior.iter().filter(|v| v["verified"].is_boolean()).count();
        let failures = prior.iter().filter(|v| v["verified"] == false).count();
        let channel = if samples < 4 {
            "insufficient_evidence"
        } else if samples * 2 < prior.len() {
            "sparse"
        } else if failures * 4 >= samples {
            "degraded"
        } else {
            "observable"
        };
        let handoff = prior
            .first()
            .is_some_and(|p| p["model_hash"] != digest(model.as_bytes()));
        let mut event = json!({"signal":channel,"model_changed":handoff,"tool":tool,"model_hash":digest(model.as_bytes()),"verified":verified,"reason":reason,
 "previous_verified_samples":samples,"previous_failures":failures,"dispatched_ok":ok});
        if handoff || channel == "degraded" || channel == "sparse" {
            event["continuity"]=json!("Recheck the current target. Historical evidence does not establish a pending operation or permission.");
        }
        if !ok || verified == Some(false) {
            event["guidance"]=json!("Stop. Inspect the target and permissions before any new action. Do not retry automatically.");
            if prior.iter().any(|e| e["reason"] == reason) {
                event["proposal"] = json!({"hypothesis":reason,"baseline":"previous 16 observations","metric":"same failure rate","budget":4,"stop":"any new failure","mode":"observe_only"});
            }
        }
        event
    };
    transaction(dir, change).unwrap_or_else(|e| json!({"error":e}))
}
pub(super) fn snapshot(dir: &Path, seq: u64) -> ApiResult {
    let state = load(dir).map_err(|_| (503, "EVOLUTION_UNAVAILABLE"))?;
    let event = state
        .events
        .iter()
        .find(|e| e["seq"] == seq)
        .ok_or((404, "SNAPSHOT_UNAVAILABLE"))?;
    let replayed = if let Some(test) = event.get("fixture") {
        let required: Shape =
            serde_json::from_value(test["required"].clone()).map_err(|_| (503, "BAD_FIXTURE"))?;
        let observed: Shape =
            serde_json::from_value(test["observed"].clone()).map_err(|_| (503, "BAD_FIXTURE"))?;
        json!({"matches":matches_shape(&required,&observed),"negative_controls":replay(&required)})
    } else {
        Value::Null
    };
    Ok(json!({"event":event,"replay":replayed,"mode":"historical_only","executed":false}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lifecycle() {
        let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(16)));
        fs::create_dir(&dir).unwrap();
        let p = dir.join("private.json");
        for i in 0..4 {
            let b = json!({"private_field":i}).to_string();
            let v = super::super::runtime::commit(
                &dir,
                "workspace_write",
                &p,
                "private.json",
                b.as_bytes(),
            )
            .unwrap();
            let mut result=json!({"ok":true,"result":v,"witness":{"matched":true}});
            super::super::runtime::settle(&dir,"workspace_write",&p,&mut result);
            assert_eq!(result["result"]["evolution"]["active"], i == 3);
        }
        assert_eq!(catalog(&dir).len(), 1);
        let old = snapshot(&dir, 4).unwrap();
        assert_eq!(old["replay"]["matches"], true);
        assert_eq!(
            learn(&dir, &p, br#"{"private_field":true}"#, Some(true))["status"],
            "rolled_back"
        );
        assert!(catalog(&dir).is_empty());
        assert_eq!(old, snapshot(&dir, 4).unwrap());
        assert_eq!(snapshot(&dir, 5).unwrap()["replay"]["matches"], false);
        assert!(!status(&dir).unwrap().to_string().contains("private"));
        let bad = json!({"ok":false,"error":"OLD_TEXT_NOT_UNIQUE"});
        observe(&dir, "m1", "workspace_edit", &bad);
        assert!(observe(&dir, "m2", "workspace_edit", &bad)["proposal"].is_object());
        fs::write(dir.join("dnoi-disabled"), []).unwrap();
        assert_eq!(learn(&dir, &p, b"{}", Some(true))["disabled"], true);
        fs::remove_dir_all(dir).unwrap();
    }
}
#[derive(Default, Serialize, Deserialize)]
struct Procedure {
    paths: Vec<String>,
    turns: Vec<String>,
    trials: u64,
    mismatches: u64,
    transfers: u64,
    active: bool,
    version: u64,
}

#[derive(Default)]
pub(crate) struct Session {
    read: Option<String>,
    pending: Option<(String, String, String)>,
    turn: String,
}
fn check(expected: &str, observed: &str) -> bool {
    expected.len() == 64 && expected.bytes().all(|b| b.is_ascii_hexdigit()) && expected == observed
}
impl Session {
    pub(crate) fn step(&mut self, dir: &Path, tool: &str, args: &Value, result: &Value) -> Value {
        let previous = self.pending.take();
        let read = self.read.take();
        if dir.join("dnoi-disabled").try_exists().unwrap_or(true) {
            return Value::Null;
        }
        let Some(path) = args["path"].as_str().filter(|s| !s.is_empty()) else {
            return Value::Null;
        };
        let suffix = Path::new(path)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(
            suffix.as_str(),
            "json" | "md" | "txt" | "csv" | "rs" | "js" | "py" | "ts" | "toml" | "yaml"
        ) {
            return Value::Null;
        }
        let key = digest(path.as_bytes());
        let valid = result["ok"] == true && result["result"]["dnoi"]["verified"] == true;
        let hash = result["result"]["sha256"].as_str().unwrap_or_default();
        if tool == "workspace_read" {
            if valid {
                self.read = Some(key.clone());
            }
            let Some((id, target, expected)) = previous else {
                return Value::Null;
            };
            if target != key {
                return Value::Null;
            }
            if self.turn.is_empty() {
                self.turn = hex_bytes(&crate::random_bytes(16));
            }
            let matched = valid && check(&expected, hash);
            let experiment = transaction(dir, |state| {
                let p = state.procedures.entry(id.clone()).or_default();
                let was_active = p.active;
                let fresh = !p.paths.contains(&key) && !p.turns.contains(&self.turn);
                p.trials += 1;
                // Paired in-memory control: substitute one nibble in the observed digest.
                // Neither the baseline nor the candidate can dispatch a tool.
                let mut changed = expected.clone();
                changed.replace_range(..1, if expected.starts_with('0') { "1" } else { "0" });
                let rejects_change = !check(&expected, &changed);
                let mut status = "repeat";
                if !matched || !rejects_change {
                    p.mismatches += 1;
                    p.active = false;
                    p.paths.clear();
                    p.turns.clear();
                    status = if was_active { "retired" } else { "reset" };
                } else if fresh {
                    if p.paths.len() == 16 {
                        p.paths.remove(0);
                        p.turns.remove(0);
                    }
                    p.paths.push(key);
                    p.turns.push(self.turn.clone());
                    if was_active {
                        p.transfers += 1;
                        status = "transfer_verified";
                    } else if p.paths.len() >= 4 {
                        p.version += 1;
                        p.active = true;
                        status = "activated";
                    } else {
                        status = "training";
                    }
                }
                json!({"procedure":id,"version":p.version,"status":status,"matched":matched,
                     "control":{"synthetic":true,"changed_digest_rejected":rejects_change,
                     "write_receipt_alone_detects_later_change":false},"executed_mutations":0})
            });
            return experiment.unwrap_or_else(|e| json!({"error":e}));
        }
        if !valid || !check(hash, hash) {
            return Value::Null;
        }
        let kind = match tool {
            "workspace_write" => "write-read",
            "workspace_edit" if read.as_ref() == Some(&key) => "read-edit-read",
            _ => return Value::Null,
        };
        let id = format!("{kind}.{suffix}");
        self.pending = Some((id.clone(), key, hash.into()));
        if load(dir)
            .ok()
            .and_then(|s| s.procedures.get(&id).map(|p| p.active))
            .unwrap_or(false)
        {
            return json!({"procedure":id,"next":"workspace_read","guidance":"Verify this same path by reading once. Never repeat the mutation."});
        }
        Value::Null
    }
}
#[cfg(test)]
#[test]
fn independent_tasks_and_drift() {
    let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(16)));
    fs::create_dir(&dir).unwrap();
    for kind in ["workspace_write", "workspace_edit"] {
        for i in 0..6 {
            let path = format!("{i}.txt");
            let args = json!({"path":path});
            let mut session = Session::default();
            let good =
                json!({"ok":true,"result":{"sha256":digest(b"expected"),"dnoi":{"verified":true}}});
            if kind == "workspace_edit" {
                session.step(&dir, "workspace_read", &args, &good);
            }
            let next = session.step(&dir, kind, &args, &good);
            assert_eq!(next.is_object(), i >= 4);
            let mut observed = good.clone();
            if i == 5 {
                observed["result"]["sha256"] = json!(digest(b"changed"));
            }
            let event = session.step(&dir, "workspace_read", &args, &observed);
            assert_eq!(
                event["status"],
                [
                    "training",
                    "training",
                    "training",
                    "activated",
                    "transfer_verified",
                    "retired"
                ][i]
            );
            assert_eq!(event["control"]["changed_digest_rejected"], true);
        }
    }
    assert!(load(&dir)
        .unwrap()
        .procedures
        .values()
        .all(|p| !p.active && p.transfers == 1));
    fs::remove_dir_all(dir).unwrap();
}

// Reuse only timing history of the same window class and selector. Never store labels.
pub(crate) fn desktop_key(class: &str, step: &Value) -> String {
    digest(
        json!([
            class,
            step["name"],
            step["automation_id"],
            step["control_type"],
            step["window_title"]
        ])
        .to_string()
        .as_bytes(),
    )
}
pub(crate) fn desktop_poll(dir: &Path, key: &str) -> u64 {
    if dir.join("dnoi-disabled").try_exists().unwrap_or(true) {
        return 25;
    }
    let Ok(state) = load(dir) else { return 25 };
    if let Some(p) = desktop_lab::interval(&state, key) {
        return p;
    }
    let mut times = Vec::new();
    for e in state
        .events
        .iter()
        .rev()
        .filter(|e| e["kind"] == "desktop_expectation" && e["selector"] == key)
        .take(8)
    {
        if e["verified"] != true {
            break;
        }
        if let Some(ms) = e["elapsed_ms"].as_u64() {
            times.push(ms)
        }
    }
    if times.len() < 3 {
        return 25;
    }
    times.sort_unstable();
    (times[times.len() / 2] / 4).clamp(12, 100)
}
#[cfg(test)]
fn desktop_sample(dir: &Path, key: &str, elapsed: u64, matched: bool, poll: u64) -> Value {
    transaction(dir,|_|json!({"kind":"desktop_expectation","selector":key,"scope":"foreground_match_within_budget","verified":matched,"elapsed_ms":elapsed,"poll_ms":poll}))
 .unwrap_or_else(|_|json!({"persisted":false}))
}
#[test]
fn desktop_learning_is_scoped_persistent_and_revocable() {
    let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(12)));
    let step = json!({"name":"private button","control_type":"Button"});
    let key = desktop_key("window", &step);
    for ms in [380, 400, 420] {
        assert_eq!(desktop_poll(&dir, &key), 25);
        desktop_sample(&dir, &key, ms, true, 25);
    }
    assert_eq!(desktop_poll(&dir, &key), 100);
    assert_eq!(desktop_poll(&dir, &desktop_key("other", &step)), 25);
    assert!(!fs::read_to_string(dir.join("evolution-live-v1.json"))
        .unwrap()
        .contains("private button"));
    desktop_sample(&dir, &key, 2000, false, 100);
    assert_eq!(desktop_poll(&dir, &key), 25);
    for _ in 0..3 {
        desktop_sample(&dir, &key, 10, true, 25);
    }
    assert_eq!(desktop_poll(&dir, &key), 12);
    let seq = load(&dir).unwrap().seq;
    fs::write(dir.join("dnoi-disabled"), []).unwrap();
    assert_eq!(desktop_poll(&dir, &key), 25);
    desktop_sample(&dir, &key, 5, true, 25);
    assert_eq!(load(&dir).unwrap().seq, seq);
    fs::remove_dir_all(dir).unwrap();
}

//! Offline checks of supplied lab artifacts. No claim about who produced them.
use super::*;
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    id: String,
    selected: bool,
}
fn mapping(v: &Value) -> Option<BTreeMap<String, bool>> {
    let rows: Vec<Selection> = serde_json::from_value(v.clone()).ok()?;
    if rows.is_empty() || rows.len() > 512 {
        return None;
    }
    let mut map = BTreeMap::new();
    for row in rows {
        if row.id.trim().is_empty() || map.insert(row.id, row.selected).is_some() {
            return None;
        }
    }
    Some(map)
}
fn panel(a: &Value) -> Option<&'static str> {
    let goal = mapping(&a["expected"])?;
    let first = mapping(&a["readback"])?;
    if let Some(other) = a.get("second_readback") {
        if mapping(other)? != first {
            return Some("conflict");
        }
    }
    Some(if goal == first {
        "supported"
    } else {
        "contradicted"
    })
}

fn millis(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() != 12
        || b[2] != b':'
        || b[5] != b':'
        || b[8] != b','
        || !b
            .iter()
            .enumerate()
            .all(|(i, c)| matches!(i, 2 | 5 | 8) || c.is_ascii_digit())
    {
        return None;
    }
    let hour: i64 = s[..2].parse().ok()?;
    let min: i64 = s[3..5].parse().ok()?;
    let sec: i64 = s[6..8].parse().ok()?;
    let fraction: i64 = s[9..].parse().ok()?;
    (min < 60 && sec < 60).then_some(((hour * 60 + min) * 60 + sec) * 1000 + fraction)
}
#[derive(PartialEq)]
struct Cue<'a> {
    id: &'a str,
    start: i64,
    end: i64,
    text: Vec<&'a str>,
}
fn cues(s: &str) -> Option<Vec<Cue<'_>>> {
    let mut out = vec![];
    for block in s.trim_end_matches('\n').split("\n\n") {
        let mut lines = block.lines();
        let id = lines.next()?;
        if id.parse::<usize>().ok()? != out.len() + 1 {
            return None;
        }
        let (start, end) = lines.next()?.split_once(" --> ")?;
        let cue = Cue {
            id,
            start: millis(start)?,
            end: millis(end)?,
            text: lines.collect(),
        };
        if cue.text.is_empty() || cue.start >= cue.end {
            return None;
        }
        out.push(cue);
    }
    Some(out)
}
fn subtitle(a: &Value) -> Option<&'static str> {
    let before = a["before"].as_str()?.replace("\r\n", "\n");
    let after = a["after"].as_str()?.replace("\r\n", "\n");
    let mut target = cues(&before)?;
    let delta = a["shift_ms"].as_i64()?;
    for cue in &mut target {
        cue.start = cue.start.checked_add(delta)?;
        cue.end = cue.end.checked_add(delta)?;
        if cue.start < 0 {
            return None;
        }
    }
    Some(if target == cues(&after)? {
        "supported"
    } else {
        "contradicted"
    })
}
pub(super) fn check(op: &str, a: &Value) -> Fallible<Value> {
    let (claim, label) = if op == "panel.check" {
        ("exact_id_mapping", panel(a))
    } else {
        ("srt_uniform_shift", subtitle(a))
    };
    Ok(
        json!({"claim":claim,"label":label.unwrap_or("insufficient"),"checker_version":1,"coverage":"supplied_artifacts_only","method_verified":false,"promotion":false}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn equal_counts_are_not_proof() {
        let a = json!([{"id":"a","selected":true},{"id":"b","selected":false}]);
        let b = json!([{"id":"b","selected":true},{"id":"a","selected":false}]);
        assert_eq!(
            panel(&json!({"expected":a,"readback":b})),
            Some("contradicted")
        );
        assert_eq!(
            panel(&json!({"expected":a,"readback":a,"second_readback":b})),
            Some("conflict")
        );
        assert_eq!(panel(&json!({"expected":a})), None);
        assert_eq!(
            panel(&json!({"expected":a,"readback":a})),
            Some("supported")
        );
    }
    #[test]
    fn subtitle_transfer_checks_every_cue() {
        let before="1\n00:00:00,800 --> 00:00:02,000\nJakarta\n\n2\n00:00:59,900 --> 00:01:02,400\nDamar\n🌋";
        let after="1\n00:00:01,150 --> 00:00:02,350\nJakarta\n\n2\n00:01:00,250 --> 00:01:02,750\nDamar\n🌋";
        let verify = |v: &str| subtitle(&json!({"before":before,"after":v,"shift_ms":350}));
        assert_eq!(verify(after), Some("supported"));
        assert_eq!(
            verify(&after.replace("Jakarta", "Bogor")),
            Some("contradicted")
        );
        assert_eq!(verify(&after.replace("750", "751")), Some("contradicted"));
        assert_eq!(verify(""), None);
    }
}

const TIMING: &str = "subtitle.uniform_shift";
fn stamp(ms: i64) -> Fallible<String> {
    if !(0..360_000_000).contains(&ms) {
        return Err("TIMESTAMP_OUT_OF_RANGE".into());
    }
    Ok(format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3600000,
        ms / 60000 % 60,
        ms / 1000 % 60,
        ms % 1000
    ))
}
fn normalized(a: &Value, key: &str) -> Fallible<String> {
    let s = field(a, key)?;
    if s.len() > 1_000_000 || s.contains('\0') {
        return Err("INVALID_SRT".into());
    }
    let s = s.replace("\r\n", "\n");
    if s.contains('\r') {
        return Err("INVALID_NEWLINE".into());
    }
    Ok(s)
}
pub(super) fn recipe(tx: &Connection, op: &str, a: &Value, token: &str) -> Fallible<Value> {
    if op == "subtitle.train" {
        if a["authorized"] != true || a["split"] != "development" {
            return Err("DEVELOPMENT_CONSENT_REQUIRED".into());
        }
        let key = skills::source(field(a, "source")?)?;
        let before = normalized(a, "before")?;
        let after = normalized(a, "after")?;
        let x = cues(&before).ok_or("INVALID_BEFORE")?;
        let y = cues(&after).ok_or("INVALID_AFTER")?;
        if x.len() < 2 || x.len() != y.len() {
            return Err("NEED_MATCHING_CUES".into());
        }
        let delta = y[0].start - x[0].start;
        if delta == 0
            || x.iter().zip(&y).any(|(b, c)| {
                b.text != c.text
                    || b.id != c.id
                    || c.start - b.start != delta
                    || c.end - b.end != delta
            })
        {
            return Err("NOT_UNIFORM_SHIFT".into());
        }
        let body = json!({"scope":{"format":"srt","schema":1},"steps":["parse","shift","read_back"],"shift_ms":delta,"examples":x.len()});
        return skills::register(tx, TIMING, token, [key].into_iter().collect(), body);
    }
    let version = a["version"].as_u64().ok_or("VERSION")?;
    let Some(skill) = skills::lookup(tx, TIMING, version, token)? else {
        return Ok(json!({"mode":"baseline","dispatched":false}));
    };
    let delta = skill["shift_ms"]
        .as_i64()
        .filter(|n| n.unsigned_abs() < 360_000_000)
        .ok_or("INVALID_SHIFT")?;
    let input = normalized(a, "target")?;
    let rows = cues(&input).ok_or("INVALID_TARGET")?;
    let mut output = String::new();
    for row in rows {
        if !output.is_empty() {
            output.push_str("\n\n");
        }
        output.push_str(&format!(
            "{}\n{} --> {}\n{}",
            row.id,
            stamp(row.start + delta)?,
            stamp(row.end + delta)?,
            row.text.join("\n")
        ));
    }
    output.push_str(&input[input.trim_end_matches('\n').len()..]);
    if subtitle(&json!({"before":input,"after":output,"shift_ms":delta})) != Some("supported") {
        return Err("READBACK_FAILED".into());
    }
    if a["target"].as_str().is_some_and(|s| s.contains("\r\n")) {
        output = output.replace("\n", "\r\n");
    }
    Ok(
        json!({"mode":"shadow","dispatched":false,"skill":skill,"preview":output,"coverage":"in_memory_srt_only","promotion":false}),
    )
}

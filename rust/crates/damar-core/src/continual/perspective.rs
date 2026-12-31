//! A bounded, explicit observation model. The scenario is never a real event.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

fn label(s: &str) -> bool {
    !s.is_empty() && s.len() <= 32 && s.chars().all(|c| c.is_alphanumeric() || c == '_')
}

pub(super) fn simulate(goal: &str) -> Option<Value> {
    let script = goal.strip_prefix("simulasi kognitif perspektif ")?;
    if script.len() > 4096 {
        return None;
    }
    let mut present = BTreeSet::new();
    let mut actual = BTreeMap::new();
    let mut distracted = BTreeSet::new();
    let mut messages = BTreeMap::new();
    let mut prior = BTreeMap::new();
    let mut prior_nested = BTreeMap::new();
    let mut belief = BTreeMap::new();
    let mut nested = BTreeMap::new();
    let mut last_seen = BTreeMap::new();
    let mut lines = script
        .trim_end_matches(['?', '.'])
        .split(';')
        .enumerate()
        .peekable();
    while let Some((step, line)) = lines.next() {
        if step >= 64 {
            return None;
        }
        let words = line.split_whitespace().collect::<Vec<_>>();
        if !words.iter().all(|s| label(s)) {
            return None;
        }
        match words.as_slice() {
            ["hadir", who] if present.len() < 16 => {
                present.insert(*who);
            }
            ["pergi", who] if present.remove(*who) => {
                distracted.remove(*who);
            }
            ["abaikan", who] if present.contains(*who) => {
                distracted.insert(*who);
            }
            ["fokus", who] if present.contains(*who) => {
                distracted.remove(*who);
            }
            // A private message is an attributed claim, not direct evidence.
            ["pesan", from, to, item, place] if from != to => {
                messages.insert((*to, *item), (*from, *place, step));
            }
            ["lokasi", item, place] => {
                actual.insert(*item, *place);
                for &a in &present {
                    if distracted.contains(a) {
                        continue;
                    }
                    prior.insert((a, *item), belief.get(&(a, *item)).copied());
                    belief.insert((a, *item), *place);
                    last_seen.insert((a, *item), step);
                    for &b in &present {
                        if distracted.contains(b) {
                            continue;
                        }
                        prior_nested.insert((a, b, *item), nested.get(&(a, b, *item)).copied());
                        nested.insert((a, b, *item), *place);
                    }
                }
            }
            ["tanya", who, item] if lines.peek().is_none() => {
                let expected = belief.get(&(*who, *item));
                let truth = actual.get(item);
                let message = messages.get(&(*who, *item)).map(|&(from, place, at)| {
                    json!({
                        "sender":from,"claimed_location":place,"step":at,
                        "contradicts_observation":expected.map(|p|*p!=place),
                        "after_last_observation":last_seen.get(&(*who,*item)).map(|t|at>*t)
                    })
                });
                return Some(
                    json!({"simulation":true,"dispatch":false,"agent":who,"item":item,
                    "actual":truth,"belief":expected,"message":message,
                    "without_last_observation":prior.get(&(*who,*item)),"last_observation":last_seen.get(&(*who,*item)),
                    "divergent":expected.zip(truth).map(|(x,y)|x!=y),"level":1}),
                );
            }
            ["tanya", who, other, item] if lines.peek().is_none() && who != other => {
                let expected = nested.get(&(*who, *other, *item));
                let truth = belief.get(&(*other, *item));
                return Some(
                    json!({"simulation":true,"dispatch":false,"agent":who,"other":other,
                    "item":item,"actual":actual.get(item),"belief":expected,"other_belief":truth,
                    "without_last_observation":prior_nested.get(&(*who,*other,*item)),
                    "divergent":expected.zip(truth).map(|(x,y)|x!=y),"level":2}),
                );
            }
            _ => return None,
        }
    }
    None
}

pub(super) fn describe(v: &Value) -> Option<String> {
    if v["status"] == "invalid" {
        return Some("Contoh simulasi kognitif perspektif hadir ani; hadir budi; lokasi buku meja; pergi ani; lokasi buku rak; tanya ani buku".into());
    }
    if v["simulation"] != true {
        return None;
    }
    let text = |k: &str| v[k].as_str().unwrap_or("belum diketahui");
    let who = text("agent");
    let item = text("item");
    let actual = text("actual");
    let expected = text("belief");
    let mut result = if v["level"] == 2 {
        format!("Dalam simulasi, menurut {who}, {} memperkirakan lokasi {item} di {expected}. Perkiraan {} sendiri adalah {}. Lokasi terakhir dalam skenario adalah {actual}.",text("other"),text("other"),text("other_belief"))
    } else {
        format!("Dalam simulasi, perkiraan {who} tentang lokasi {item} adalah {expected}. Lokasi terakhir dalam skenario adalah {actual}.")
    };
    if let Some(from) = v["message"]["sender"].as_str() {
        result.push_str(&format!(
            " {from} menyebut lokasi {} dalam pesan pribadi. Belum diketahui apakah {who} percaya.",
            v["message"]["claimed_location"].as_str().unwrap_or("-")
        ));
    }
    if let Some(other) = v["without_last_observation"].as_str() {
        result.push_str(&format!(
            " Jika pengamatan terakhir dihilangkan, perkiraan sebelumnya adalah {other}."
        ));
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hearsay_does_not_override_direct_evidence() {
        let prefix="simulasi kognitif perspektif hadir ana; hadir ben; lokasi tas meja; abaikan ana; lokasi tas rak; fokus ana; pesan ben ana tas kotak;";
        let first = simulate(&format!("{prefix} tanya ana tas")).unwrap();
        assert_eq!(first["actual"], "rak");
        assert_eq!(first["belief"], "meja");
        assert_eq!(first["message"]["contradicts_observation"], true);
        assert_eq!(first["message"]["after_last_observation"], true);
        assert!(describe(&first).unwrap().contains("kotak"));
        let nested = simulate(&format!("{prefix} tanya ben ana tas")).unwrap();
        assert_eq!(nested["belief"], "meja");
        assert!(nested["message"].is_null());
        let later = simulate(&format!("{prefix} lokasi tas toko; tanya ana tas")).unwrap();
        assert_eq!(later["belief"], "toko");
        assert_eq!(later["message"]["after_last_observation"], false);
        assert_eq!(later["without_last_observation"], first["belief"]);
        let alone =
            simulate("simulasi kognitif perspektif pesan ben ana tas toko; tanya ana tas").unwrap();
        assert!(alone["actual"].is_null() && alone["belief"].is_null());
    }

    #[test]
    fn visibility_intervention() {
        for i in 0..40 {
            for left in [true, false] {
                let event = if left { "pergi a;" } else { "" };
                let story=format!("simulasi kognitif perspektif hadir a; hadir b; lokasi x{i} awal; {event} lokasi x{i} akhir; hadir a;");
                let first = simulate(&format!("{story} tanya a x{i}")).unwrap();
                let second = simulate(&format!("{story} tanya a b x{i}")).unwrap();
                for r in [&first, &second] {
                    assert_eq!(r["divergent"], left);
                    assert_eq!(r["actual"], "akhir");
                    assert_eq!(r["belief"], if left { "awal" } else { "akhir" });
                    assert_eq!(r["dispatch"], false);
                }
                assert_eq!(second["other_belief"], "akhir");
            }
        }
    }
    #[test]
    fn no_access_to_hidden_information() {
        let missing =
            simulate("simulasi kognitif perspektif lokasi tas laci; hadir lia; tanya lia tas")
                .unwrap();
        assert!(missing["belief"].is_null() && missing["divergent"].is_null());
        assert!(simulate("simulasi kognitif perspektif tanya a x; lokasi x y").is_none());
        assert!(
            simulate("simulasi kognitif perspektif hadir a; perintah shell; tanya a x").is_none()
        );
    }
}

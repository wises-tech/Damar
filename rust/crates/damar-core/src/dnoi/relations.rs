//! Learn anonymous integer and label relations from complete tables. A new table must
//! independently demonstrate a donor relation before it can receive a suggestion.
use super::*;
#[path = "identifiers.rs"]
mod identifiers;
use std::collections::BTreeSet;

const AGE: u64 = 30 * 86_400_000;
const OPS: [Op; 6] = [
    Op::Add,
    Op::Subtract,
    Op::Reverse,
    Op::Multiply,
    Op::Min,
    Op::Max,
];

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
enum Op {
    Add,
    Subtract,
    Reverse,
    Multiply,
    Min,
    Max,
}
impl Op {
    fn run(self, a: i64, b: i64) -> Option<i64> {
        match self {
            Self::Add => a.checked_add(b),
            Self::Subtract => a.checked_sub(b),
            Self::Reverse => b.checked_sub(a),
            Self::Multiply => a.checked_mul(b),
            Self::Min => Some(a.min(b)),
            Self::Max => Some(a.max(b)),
        }
    }
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
struct Program(Op, Option<Op>);
type Row = Vec<Option<i64>>;
impl Program {
    fn eval(self, row: &Row, [a, b, c]: [usize; 3]) -> Option<i64> {
        let x = self.0.run(row[a]?, row[b]?)?;
        match self.1 {
            Some(op) => op.run(x, row[c]?),
            None => Some(x),
        }
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct Lesson {
    workspace: String,
    at: u64,
    programs: BTreeSet<Program>,
    #[serde(default)]
    patterns: BTreeSet<identifiers::Pattern>,
}
impl Lesson {
    fn live(&self, workspace: &str, now: u64) -> bool {
        self.workspace == workspace && self.at <= now && now - self.at <= AGE
    }
}

struct Table {
    keys: Vec<String>,
    complete: Vec<Row>,
    holes: Vec<(usize, usize, Row)>,
}
// Deliberately narrow CSV dialect. Reject quoting, duplicate headers,
// ragged rows and floats instead of guessing how to parse them.
pub(crate) fn csv_rows(bytes: &[u8]) -> Option<Vec<Value>> {
    if bytes.len() > 200_000 {
        return None;
    }
    let mut lines = std::str::from_utf8(bytes).ok()?.lines();
    let keys: Vec<_> = lines
        .next()?
        .trim_start_matches('\u{feff}')
        .split(',')
        .map(str::trim)
        .collect();
    if !(3..=4).contains(&keys.len())
        || keys
            .iter()
            .any(|s| s.is_empty() || s.len() > 128 || s.contains('"'))
        || keys.iter().collect::<BTreeSet<_>>().len() != keys.len()
    {
        return None;
    }
    let mut rows = vec![];
    for line in lines {
        if rows.len() >= 512 {
            return None;
        }
        let mut fields = line.split(',');
        let mut obj = serde_json::Map::new();
        for name in &keys {
            let value = fields.next()?.trim();
            obj.insert(
                name.to_string(),
                if value.is_empty() {
                    Value::Null
                } else {
                    json!(value.parse::<i64>().ok()?)
                },
            );
        }
        if fields.next().is_some() {
            return None;
        }
        rows.push(Value::Object(obj));
    }
    Some(rows)
}

impl Table {
    fn csv(bytes: &[u8]) -> Option<Self> {
        Self::from_rows(&csv_rows(bytes)?)
    }

    fn parse(bytes: &[u8]) -> Option<Self> {
        if bytes.len() > 200_000 {
            return None;
        }
        let v: Value = serde_json::from_slice(bytes).ok()?;
        Self::from_rows(v.as_array()?)
    }
    fn from_rows(rows: &[Value]) -> Option<Self> {
        if !(4..=512).contains(&rows.len()) {
            return None;
        }
        let keys: Vec<_> = rows[0].as_object()?.keys().cloned().collect();
        if !(3..=4).contains(&keys.len()) {
            return None;
        }
        let mut seen = BTreeSet::new();
        let mut complete = vec![];
        let mut holes = vec![];
        for (i, r) in rows.iter().enumerate() {
            let obj = r.as_object()?;
            if obj.len() != keys.len() {
                return None;
            }
            let mut row = vec![];
            let mut hole = None;
            for (j, k) in keys.iter().enumerate() {
                let x = obj.get(k)?;
                if x.is_null() {
                    if hole.replace(j).is_some() {
                        return None;
                    }
                    row.push(None);
                } else {
                    row.push(Some(x.as_i64()?));
                }
            }
            if let Some(j) = hole {
                if holes.len() >= 16 {
                    return None;
                }
                holes.push((i, j, row));
            } else if seen.insert(row.clone()) {
                complete.push(row);
            }
        }
        if complete.len() < 4 {
            return None;
        }
        Some(Self {
            keys,
            complete,
            holes,
        })
    }

    // Every input is used once. Resolve roles from the observed rows, never
    // from field names, file extensions, or a list of domains.
    fn bindings(&self, target: usize) -> Vec<[usize; 3]> {
        let inputs: Vec<_> = (0..self.keys.len()).filter(|&i| i != target).collect();
        if inputs.len() == 2 {
            return vec![[inputs[0], inputs[1], 0]];
        }
        let [a, b, c] = [inputs[0], inputs[1], inputs[2]];
        vec![[a, b, c], [a, c, b], [b, c, a]]
    }
    fn diverse(&self, n: usize) -> bool {
        (0..self.keys.len()).all(|k| {
            self.complete[..n]
                .iter()
                .map(|r| r[k])
                .collect::<BTreeSet<_>>()
                .len()
                >= 3
        })
    }
    fn induce(&self) -> BTreeSet<Program> {
        let mut learned = BTreeSet::new();
        if !self.holes.is_empty() || self.complete.len() < 12 {
            return learned;
        }
        let split = self.complete.len() - 4;
        if !self.diverse(split) {
            return learned;
        }
        for y in 0..self.keys.len() {
            for binding in self.bindings(y) {
                for op in OPS {
                    let tails = if self.keys.len() == 3 {
                        vec![None]
                    } else {
                        OPS.map(Some).to_vec()
                    };
                    for tail in tails {
                        let p = Program(op, tail);
                        let ok = |r: &Row| p.eval(r, binding) == r[y];
                        if self.complete[..split].iter().all(ok)
                            && self.complete[split..].iter().all(ok)
                        {
                            // Reject rules whose output is just an input column.
                            if binding[..self.keys.len() - 1]
                                .iter()
                                .all(|&i| self.complete.iter().any(|r| r[i] != r[y]))
                            {
                                learned.insert(p);
                                if matches!(op, Op::Subtract | Op::Reverse) {
                                    learned.insert(Program(
                                        if op == Op::Subtract {
                                            Op::Reverse
                                        } else {
                                            Op::Subtract
                                        },
                                        tail,
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        }
        learned
    }

    fn apply(&self, programs: &BTreeSet<Program>) -> Value {
        let mut suggestions = vec![];
        if self.diverse(self.complete.len()) {
            for (index, y, row) in &self.holes {
                let mut answers = BTreeSet::new();
                let mut witness = None;
                for binding in self.bindings(*y) {
                    for &p in programs {
                        if p.1.is_some() != (self.keys.len() == 4) {
                            continue;
                        }
                        if self.complete.iter().all(|r| p.eval(r, binding) == r[*y]) {
                            answers.insert(p.eval(row, binding));
                            witness = Some((p, binding));
                        }
                    }
                }
                if answers.len() != 1 {
                    continue;
                }
                if let (Some(Some(value)), Some((program, binding))) = (answers.first(), witness) {
                    let fields: Vec<_> = binding[..self.keys.len() - 1]
                        .iter()
                        .map(|&i| &self.keys[i])
                        .collect();
                    suggestions.push(json!({"row":index,"field":self.keys[*y],"candidate":value,
                        "inputs":fields,"operations":program}));
                }
            }
        }
        json!({"scope":"advisory_integer_relation","complete_rows":self.complete.len(),
            "abstained":self.holes.len()-suggestions.len(),"suggestions":suggestions,"modified":false})
    }
}

fn workspace() -> String {
    digest(crate::workspace_root().to_string_lossy().as_bytes())
}
pub(super) fn catalog(state: &State) -> Vec<Value> {
    let scope = workspace();
    let now = crate::now_ms();
    state.relations.iter().filter(|(_,r)|r.live(&scope,now)).map(|(key,r)|
        json!({"id":format!("learned-json-relation-{key}"),"name":"Learned table relations",
        "version":r.at,"checks":r.programs.len()+r.patterns.len(),"content":"Proposes missing values on verified table reads. No edits."})).collect()
}

pub(in crate::dnoi) fn observe(
    dir: &Path,
    path: &Path,
    bytes: &[u8],
    complete_read: bool,
) -> Option<Value> {
    let csv = path.extension()?.eq_ignore_ascii_case("csv");
    if !csv && !path.extension()?.eq_ignore_ascii_case("json") {
        return None;
    }
    let scope = workspace();
    let key = digest(format!("{scope}/{}", path.to_string_lossy()).as_bytes());
    let table = if complete_read {
        if csv {
            Table::csv(bytes)
        } else {
            Table::parse(bytes)
        }
    } else {
        None
    };
    let now = crate::now_ms();
    let state = load(dir).ok()?;
    let mut response = None;
    let mut programs = BTreeSet::new();
    let mut patterns = BTreeSet::new();
    if let Some(t) = table {
        if t.holes.is_empty() {
            programs = t.induce();
        } else {
            let donors = state
                .relations
                .iter()
                .filter(|(id, r)| **id != key && r.live(&scope, now))
                .flat_map(|(_, r)| r.programs.iter().copied())
                .collect();
            response = Some(t.apply(&donors));
        }
    } else if complete_read && !csv {
        let sources = state
            .relations
            .iter()
            .filter(|(id, r)| **id != key && r.live(&scope, now))
            .flat_map(|(_, r)| r.patterns.iter().copied())
            .collect();
        if let Some((learned, answer)) = identifiers::process(bytes, &sources) {
            patterns = learned;
            response = answer;
        }
    }
    if patterns.is_empty() && programs.is_empty() && !state.relations.contains_key(&key) {
        return response;
    }
    if state
        .relations
        .get(&key)
        .is_some_and(|r| r.live(&scope, now) && r.programs == programs && r.patterns == patterns)
    {
        return response;
    }
    let count = programs.len() + patterns.len();
    let event = transaction(dir, |s| {
        s.relations.retain(|_, r| now.saturating_sub(r.at) <= AGE);
        s.relations.remove(&key);
        if count > 0 {
            if s.relations.len() >= 64 {
                if let Some(old) = s
                    .relations
                    .iter()
                    .min_by_key(|(_, r)| r.at)
                    .map(|(k, _)| k.clone())
                {
                    s.relations.remove(&old);
                }
            }
            s.relations.insert(
                key,
                Lesson {
                    workspace: scope,
                    at: now,
                    programs,
                    patterns,
                },
            );
        }
        json!({"scope":"table_relation","programs":count,"modified":false})
    })
    .ok()?;
    response.or(Some(event))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dnoi::runtime;
    fn sample(n: i64) -> (i64, i64, i64) {
        (n * 3 + 2, (n * 7) % 13 + 1, n * n % 17 + 3)
    }
    fn donor() -> Value {
        Value::Array((0..20).map(|i|{
            let (a,b,c)=sample(i);
            json!({"private_rate":a,"private_hours":b,"private_fee":c,"private_total":a*b+c})
        }).collect())
    }
    fn settle(dir: &Path, path: &Path, v: Value, matched: bool) -> Value {
        let raw = v.to_string();
        fs::write(path, &raw).unwrap();
        let mut out = json!({"ok":true,"witness":{"matched":matched},"result":{
            "truncated":false,"content":raw,"sha256":digest(raw.as_bytes()),
            "dnoi":runtime::probe(path,raw.as_bytes())}});
        runtime::settle(dir, "workspace_read", path, &mut out);
        out["result"]["relations"].clone()
    }

    #[test]
    fn verified_transfer_across_renamed_tables_and_revocation() {
        let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(16)));
        fs::create_dir(&dir).unwrap();
        let source = dir.join("payroll.json");
        let target = dir.join("warehouse.json");
        let mut rows = vec![];
        let mut expected = vec![];
        for i in 50..70 {
            let (a, b, c) = sample(i);
            let total = a * b + c;
            rows.push(json!({"available":(i<54).then_some(total),"reserve":c,"boxes":b,"size":a}));
            if i >= 54 {
                expected.push(total);
            }
        }
        let data = json!(rows);
        let cold = settle(&dir, &target, data.clone(), true);
        assert_eq!(cold["abstained"], 16);
        assert!(settle(&dir, &source, donor(), false).is_null());
        assert_eq!(settle(&dir, &target, data.clone(), true), cold);
        let lesson = settle(&dir, &source, donor(), true);
        assert!(lesson["programs"].as_u64().unwrap() > 0);
        let result = settle(&dir, &target, data.clone(), true);
        let guesses: Vec<_> = result["suggestions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["candidate"].as_i64().unwrap())
            .collect();
        assert_eq!(guesses, expected);
        assert_eq!(fs::read_to_string(&target).unwrap(), data.to_string());
        let persisted = fs::read_to_string(dir.join("evolution-live-v1.json")).unwrap();
        for s in ["private", "warehouse", "payroll", "reserve", "candidate"] {
            assert!(!persisted.contains(s));
        }
        let mut broken = donor();
        broken[19]["private_total"] = json!(-99);
        assert_eq!(settle(&dir, &source, broken, true)["programs"], 0);
        assert_eq!(settle(&dir, &target, data, true), cold);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn abstain_on_ambiguous_or_incomplete_evidence() {
        let mut rows: Vec<_> = (1..=4).map(|i| json!({"x":i,"y":i,"z":i})).collect();
        rows.push(json!({"x":7,"y":9,"z":null}));
        let table = Table::parse(json!(rows).to_string().as_bytes()).unwrap();
        let rules = BTreeSet::from([Program(Op::Max, None), Program(Op::Min, None)]);
        assert_eq!(table.apply(&rules)["abstained"], 1);
        assert!(table.induce().is_empty());
        assert!(Table::parse(json!(vec![rows[0].clone(); 20]).to_string().as_bytes()).is_none());
        assert_eq!(Op::Multiply.run(i64::MAX, 2), None);
    }

    #[test]
    fn csv_json_transfer_requires_distinct_source_in_same_workspace() {
        let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(16)));
        fs::create_dir(&dir).unwrap();
        let p = dir.join("thermal.csv");
        let q = dir.join("velocity.json");
        let mut text = String::from("cold,hot,delta\r\n");
        let mut json_rows = vec![];
        for i in 0..21 {
            let base = i * i + 14;
            let change = 3 * i + 9;
            text.push_str(&format!("{base},{},{change}\r\n", base + change));
            json_rows.push(json!({"speed":base+change,"start":base,"difference":change}));
        }
        let csv_target = format!(
            "{}20,35,\n",
            text.lines()
                .take(7)
                .map(|l| format!("{l}\n"))
                .collect::<String>()
        );
        let mut target = json_rows[..6].to_vec();
        target.push(json!({"speed":114,"start":81,"difference":null}));
        let read = |path: &Path, bytes: &[u8]| observe(&dir, path, bytes, true).unwrap();
        let target = json!(target).to_string();
        assert_eq!(read(&p, text.as_bytes())["modified"], false);
        assert_eq!(
            read(&q, target.as_bytes())["suggestions"][0]["candidate"],
            33
        );
        // The same path must not act as its own donor.
        assert_eq!(read(&p, csv_target.as_bytes())["abstained"], 1);
        read(&q, json!(json_rows).to_string().as_bytes());
        assert_eq!(
            read(&p, csv_target.as_bytes())["suggestions"][0]["candidate"],
            15
        );
        let mut state = load(&dir).unwrap();
        assert_eq!(catalog(&state).len(), 1);
        let lesson = state.relations.values_mut().next().unwrap();
        assert!(!lesson.live("elsewhere", lesson.at));
        assert!(!lesson.live(&lesson.workspace, lesson.at + AGE + 1));
        fs::remove_dir_all(dir).unwrap();
        for bad in ["a,a,b\n", "a,b,c\n1,2,3,4", "a,b,c\n1.1,2,3", "a,b,c\n1,2"] {
            assert!(Table::csv(bad.as_bytes()).is_none());
        }
    }

    #[test]
    fn labels_transfer_without_persisting_strings() {
        let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(16)));
        fs::create_dir(&dir).unwrap();
        let source = dir.join("events.json");
        let target = dir.join("stock.json");
        let training:Vec<_>=(0..16).map(|i|json!({"city":format!("Paris{i}"),"stage":format!("Blue{i}"),"event":format!("PARIS{i}_blue{i}")})).collect();
        let test:Vec<_>=(0..18).map(|i|json!({"code":(i<6).then(||format!("RACK{i}_green{i}")),"color":format!("Green{i}"),"location":format!("Rack{i}")})).collect();
        assert_eq!(settle(&dir, &target, json!(test), true)["abstained"], 12);
        settle(&dir, &source, json!(training), true);
        let result = settle(&dir, &target, json!(test), true);
        assert_eq!(result["suggestions"].as_array().unwrap().len(), 12);
        for r in result["suggestions"].as_array().unwrap() {
            let i = &r["row"];
            assert_eq!(r["candidate"], format!("RACK{i}_green{i}"));
        }
        let saved = fs::read_to_string(dir.join("evolution-live-v1.json"))
            .unwrap()
            .to_lowercase();
        for s in ["paris", "rack", "blue", "green", "stage", "location"] {
            assert!(!saved.contains(s));
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn learned_text_cuts_transfer_and_withhold_on_change() {
        let dir = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(16)));
        fs::create_dir(&dir).unwrap();
        let source = dir.join("training.json");
        let target = dir.join("stock.json");
        let donor:Vec<_>=(0..16).map(|i|json!({"lab":format!("p{i:02}aris"),"batch":format!("DeltaX{i:02}"),"key":format!("P{i:02}_x{i:02}")})).collect();
        let mut test:Vec<_>=(20..44).map(|i|json!({"code":(i<24).then(||format!("R{i:02}_y{i:02}")),"color":format!("NewY{i:02}"),"shelf":format!("r{i:02}ack")})).collect();
        // More than sixteen holes must decline the entire batch.
        assert!(settle(&dir,&target,json!(test),true).is_null());
        test.truncate(20);
        assert_eq!(settle(&dir, &target, json!(test), true)["abstained"], 16);
        settle(&dir, &source, json!(donor), true);
        let response = settle(&dir, &target, json!(test), true);
        assert_eq!(response["suggestions"].as_array().unwrap().len(), 16);
        for suggestion in response["suggestions"].as_array().unwrap() {
            let i = suggestion["row"].as_u64().unwrap() + 20;
            assert_eq!(suggestion["candidate"], format!("R{i:02}_y{i:02}"));
        }
        test[2]["code"] = json!("changed");
        assert_eq!(settle(&dir, &target, json!(test), true)["abstained"], 16);
        let state = fs::read_to_string(dir.join("evolution-live-v1.json")).unwrap();
        for value in ["DeltaX", "p00aris", "NewY", "shelf", "R24_y24"] {
            assert!(!state.contains(value));
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn synthetic_unseen_bindings() {
        let mut hits = 0;
        for f in 0..5 {
            let equation = |a: i64, b: i64, c: i64| match f {
                0 => (a - b) * c,
                1 => a * b + c,
                2 => c - a * b,
                3 => a + b + c,
                _ => a * b * c,
            };
            let train: Vec<_> = (0..24)
                .map(|i| {
                    let (a, b, c) = sample(i);
                    json!({"w":a,"x":b,"y":c,"z":equation(a,b,c)})
                })
                .collect();
            let programs = Table::parse(json!(train).to_string().as_bytes())
                .unwrap()
                .induce();
            for j in 0..8 {
                let mut expected = vec![];
                let rows:Vec<_>=(0..14).map(|i|{
                    let (a,b,c)=sample(100+i+j*17);
                    let y=equation(a,b,c);
                    if i>=6{expected.push(y);}
                    let mut inputs=[a,b,c];
                    inputs.rotate_left((j%3) as usize);
                    json!({"score":(i<6).then_some(y),"alpha":inputs[1],"beta":inputs[0],"gamma":inputs[2]})
                }).collect();
                let t = Table::parse(json!(rows).to_string().as_bytes()).unwrap();
                let result = t.apply(&programs);
                for v in result["suggestions"].as_array().unwrap() {
                    assert_eq!(
                        v["candidate"],
                        expected[v["row"].as_u64().unwrap() as usize - 6]
                    );
                    hits += 1;
                }
            }
        }
        println!("Synthetic transfer {hits}/320");
        assert_eq!(hits, 320);
    }

    #[test]
    fn real_reader_across_processes() {
        const FLAG: &str = "DAMAR_TEST_TABLE_STAGE";
        if let Ok(stage) = std::env::var(FLAG) {
            let path = if stage == "source" {
                "source.json"
            } else {
                "target.csv"
            };
            let result = crate::execute_tool("workspace_read", &json!({"path":path}));
            assert_eq!(result["ok"], true, "{result}");
            let v = &result["result"]["relations"];
            match stage.as_str() {
                "source" => assert!(v["programs"].as_u64().is_some_and(|n| n > 0), "{result}"),
                "warm" => assert_eq!(v["suggestions"][0]["candidate"], 58, "{result}"),
                "cold" | "other" => assert_eq!(v["abstained"], 1, "{result}"),
                _ => panic!("unknown stage"),
            }
            return;
        }
        let root = std::env::temp_dir().join(hex_bytes(&crate::random_bytes(16)));
        let a = root.join("a");
        let b = root.join("b");
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        let target = "left,right,extra,total\n7,12,8,92\n2,13,5,31\n3,4,6,18\n4,2,11,19\n8,7,2,\n";
        fs::write(a.join("source.json"), donor().to_string()).unwrap();
        for work in [&a, &b] {
            fs::write(work.join("target.csv"), target).unwrap();
        }
        for stage in ["cold", "source", "warm", "other"] {
            let work = if stage == "other" { &b } else { &a };
            let result = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "dnoi::learning::relations::tests::real_reader_across_processes",
                    "--nocapture",
                ])
                .env("DAMAR_WORKSPACE", work)
                .env("DAMAR_RUST_DATA_DIR", root.join("profile"))
                .env(FLAG, stage)
                .current_dir(work)
                .output()
                .unwrap();
            assert!(
                result.status.success()
                    && String::from_utf8_lossy(&result.stdout).contains("1 passed"),
                "{stage} {}",
                String::from_utf8_lossy(&result.stderr)
            );
            assert_eq!(fs::read_to_string(work.join("target.csv")).unwrap(), target);
        }
        fs::remove_dir_all(root).unwrap();
    }
}

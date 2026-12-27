//! DNOI P0. Only caller-labelled observations update the belief store.
//! Mirror trials and probe inference are isolated simulations.
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufWriter, ErrorKind, Read, Write};
use std::path::Path;
use std::sync::Mutex;

pub(super) mod runtime;
pub(super) mod learning;

const SCHEMA: u32 = 1;
const MAX_RECORDS: usize = 4096;
const MAX_FILE: u64 = 8 * 1024 * 1024;
type ApiError = (u16, &'static str);
type ApiResult = Result<Value, ApiError>;

#[derive(Clone, Debug, Deserialize, Serialize, Eq, Hash, PartialEq)]
#[serde(deny_unknown_fields)]
struct Key {
    capability: String,
    model: String,
    tool: String,
    tool_version: String,
    task_family: String,
    environment: String,
}

impl Key {
    fn valid(&self) -> bool {
        [
            &self.capability,
            &self.model,
            &self.tool,
            &self.tool_version,
            &self.task_family,
            &self.environment,
        ]
        .iter()
        .all(|s| {
            (1..=128).contains(&s.len())
                && s.trim() == s.as_str()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b" ._:@+-/".contains(&b))
                && !s.contains("//")
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    VerifiedSuccess,
    VerifiedFailure,
    Unknown,
}

// Serde also accepts externally tagged objects for unit variants. The HTTP
// contract accepts only a JSON string for mode and outcome.
fn enum_string<'de, D: serde::Deserializer<'de>, T: DeserializeOwned>(d: D) -> Result<T, D::Error> {
    use serde::de::IntoDeserializer;
    T::deserialize(String::deserialize(d)?.into_deserializer())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Observation {
    capability: String,
    model: String,
    tool: String,
    tool_version: String,
    task_family: String,
    environment: String,
    #[serde(deserialize_with = "enum_string")]
    outcome: Outcome,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct CapabilityBelief {
    verified_success: u32,
    verified_failure: u32,
    unknown: u32,
    failure_streak: u32,
    stable_before_streak: bool,
}

impl CapabilityBelief {
    fn verified(&self) -> u64 {
        u64::from(self.verified_success) + u64::from(self.verified_failure)
    }

    fn probability(&self) -> f64 {
        (self.verified_success as f64 + 1.0)
            / (self.verified_success as f64 + self.verified_failure as f64 + 2.0)
    }

    fn due(&self) -> bool {
        self.stable_before_streak && self.failure_streak >= 2
    }

    fn status(&self) -> &'static str {
        let n = self.verified();
        let p = self.probability();
        if n < 3 || u64::from(self.unknown) > n {
            "UNKNOWN"
        } else if p <= 0.3 {
            "UNUSABLE"
        } else if p >= 0.7 && !self.due() {
            "USABLE"
        } else {
            "DEGRADED"
        }
    }

    fn update(&mut self, outcome: Outcome) -> Result<(), ApiError> {
        let counter = match outcome {
            Outcome::VerifiedFailure => {
                if self.failure_streak == 0 {
                    self.stable_before_streak = self.status() == "USABLE";
                }
                self.failure_streak = self
                    .failure_streak
                    .checked_add(1)
                    .ok_or((409, "COUNTER_FULL"))?;
                &mut self.verified_failure
            }
            // An unknown result interrupts a tentative streak, but cannot
            // close a diagnostic that was already due. Require a verified success.
            Outcome::Unknown if self.due() => &mut self.unknown,
            _ => {
                self.failure_streak = 0;
                self.stable_before_streak = false;
                if matches!(outcome, Outcome::VerifiedSuccess) {
                    &mut self.verified_success
                } else {
                    &mut self.unknown
                }
            }
        };
        *counter = counter.checked_add(1).ok_or((409, "COUNTER_FULL"))?;
        Ok(())
    }

    fn summary(&self) -> Value {
        let verified = self.verified();
        let total = verified + u64::from(self.unknown);
        let coverage = (total != 0).then(|| verified as f64 / total as f64);
        json!({"verified_success":self.verified_success,"verified_failure":self.verified_failure,
            "sample_count":total,"verification_coverage":coverage,
            "unknown":self.unknown,"p":self.probability(),"status":self.status(),
            "diagnostic_due":self.due(),"failure_streak":self.failure_streak})
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Record {
    key: Key,
    belief: CapabilityBelief,
}

impl Record {
    fn summary(&self) -> Value {
        let mut v = self.belief.summary();
        v["key"] = json!(&self.key);
        v
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Store {
    schema_version: u32,
    beliefs: Vec<Record>,
}

impl Store {
    fn load(path: &Path) -> Result<Self, ApiError> {
        let read_error = (503, "BELIEF_READ_FAILED");
        let invalid = (503, "BELIEF_STORE_INVALID");
        let file = match File::open(path) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => {
                return Ok(Self {
                    schema_version: SCHEMA,
                    beliefs: vec![],
                })
            }
            Err(_) => return Err(read_error),
        };
        let mut data = Vec::new();
        file.take(MAX_FILE + 1)
            .read_to_end(&mut data)
            .map_err(|_| read_error)?;
        if data.len() as u64 > MAX_FILE {
            return Err(invalid);
        }
        let store: Self = serde_json::from_slice(&data).map_err(|_| invalid)?;
        if store.schema_version != SCHEMA || store.beliefs.len() > MAX_RECORDS {
            return Err(invalid);
        }
        let mut keys = HashSet::new();
        for r in &store.beliefs {
            let b = &r.belief;
            if !r.key.valid()
                || !keys.insert(&r.key)
                || b.failure_streak > b.verified_failure
                || (b.stable_before_streak && (b.failure_streak == 0 || b.verified_success < 3))
            {
                return Err(invalid);
            }
        }
        Ok(store)
    }

    fn save(&self, path: &Path) -> Result<(), ApiError> {
        let error = (503, "BELIEF_WRITE_FAILED");
        let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
        let mut f = BufWriter::new(File::create_new(&tmp).map_err(|_| error)?);
        let result = (|| {
            serde_json::to_writer(&mut f, self)?;
            f.flush()?;
            f.get_ref().sync_all()?;
            drop(f);
            fs::rename(&tmp, path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
            return Err(error);
        }
        Ok(())
    }
}

fn beliefs(dir: &Path, input: Option<Observation>) -> ApiResult {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| (503, "BELIEF_LOCK_FAILED"))?;
    let path = dir.join("dnoi-beliefs.json");
    let Some(o) = input else {
        let store = Store::load(&path)?;
        return Ok(
            json!({"module":"DNOI","modules":["M1","M2"],"schema_version":SCHEMA,
            "runtime":{"version":1,"learning":!dir.join("dnoi-disabled").try_exists().unwrap_or(true),
             "workspace":"bytes_match_at_readback","media":"metadata_only",
             "windows_input_guard":cfg!(windows),"evolution_suite":"synthetic"},
            "storage":"data_dir","beliefs":store.beliefs.iter().map(Record::summary).collect::<Vec<_>>(),
            "unobserved":CapabilityBelief::default().summary(),"hypotheses":CAUSES,"probes":PROBES}),
        );
    };
    let key = Key {
        capability: o.capability,
        model: o.model,
        tool: o.tool,
        tool_version: o.tool_version,
        task_family: o.task_family,
        environment: o.environment,
    };
    if !key.valid() {
        return Err((400, "INVALID_BELIEF_KEY"));
    }
    fs::create_dir_all(dir).map_err(|_| (503, "BELIEF_DIRECTORY_FAILED"))?;
    // Serialize read-modify-write across Core instances sharing a data directory.
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("dnoi-beliefs.lock"))
        .map_err(|_| (503, "BELIEF_LOCK_FAILED"))?;
    lock.try_lock().map_err(|_| (503, "BELIEF_STORE_BUSY"))?;
    if dir.join("dnoi-disabled").try_exists().map_err(|_| (503, "STATE_UNKNOWN"))? {
        return Err((409, "DNOI_LEARNING_DISABLED"));
    }
    let mut store = Store::load(&path)?;
    let index = match store.beliefs.iter().position(|r| r.key == key) {
        Some(i) => i,
        None => {
            let i = store.beliefs.len();
            if i >= MAX_RECORDS {
                return Err((409, "BELIEF_STORE_FULL"));
            }
            store.beliefs.push(Record {
                key,
                belief: CapabilityBelief::default(),
            });
            i
        }
    };
    store.beliefs[index].belief.update(o.outcome)?;
    store.save(&path)?;
    Ok(store.beliefs[index].summary())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Trial {
    seed: u64,
    #[serde(deserialize_with = "enum_string")]
    mode: Mode,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Mode {
    Direct,
    Inverted,
    Delayed,
    None,
    SynchronizedIdentical,
}

// Signed displacements from identical starting positions. Zero is a silent step.
// The last zero lets a one-tick lag finish responding.
fn actions(mut seed: u64, movements: usize) -> Vec<i8> {
    let mut a = Vec::new();
    for _ in 0..movements {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        a.push(if seed >> 63 == 0 { -1 } else { 1 });
        if seed & 3 == 0 {
            a.push(0);
        }
    }
    a.push(0);
    a
}

fn simulate(trial: &Trial, actions: &[i8]) -> [Vec<i8>; 2] {
    let mut windows = [vec![0; actions.len()], vec![0; actions.len()]];
    let target = usize::from(trial.seed & 1 == 0);
    for (i, &step) in actions.iter().enumerate() {
        match trial.mode {
            Mode::Direct => windows[target][i] = step,
            Mode::Inverted => windows[target][i] = -step,
            Mode::Delayed if i > 0 => windows[target][i] = actions[i - 1],
            Mode::SynchronizedIdentical => {
                windows[0][i] = step;
                windows[1][i] = step;
            }
            _ => {}
        }
    }
    windows
}

// Classify only the traces. The simulator's mode is deliberately unavailable.
fn classify(a: &[i8], windows: &[Vec<i8>; 2]) -> (&'static str, Option<usize>) {
    let [left, right] = windows;
    let silent = |trace: &[i8]| trace.iter().all(|&x| x == 0);
    if silent(left) && silent(right) {
        return ("none", None);
    }
    if left == right {
        return ("synchronized_identical", None);
    }
    for i in 0..2 {
        if !silent(&windows[1 - i]) {
            continue;
        }
        let trace = &windows[i];
        if trace == a {
            return ("direct", Some(i));
        }
        if trace.iter().copied().eq(a.iter().map(|x| -x)) {
            return ("inverted", Some(i));
        }
        if trace
            .iter()
            .copied()
            .eq(std::iter::once(0).chain(a.iter().copied()).take(a.len()))
        {
            return ("delayed", Some(i));
        }
    }
    ("unmatched", None)
}

fn mirror(trial: Trial) -> Value {
    let a = actions(trial.seed, 12);
    let windows = simulate(&trial, &a);
    let (response, controlled) = classify(&a, &windows);
    let compensation = if let ("inverted", Some(i)) = (response, controlled) {
        // Neither target nor commands can be a diagnostic sequence, even
        // across trials: they contain 16 nonzero movements instead of 12.
        let target = actions(!trial.seed, 16);
        let commands: Vec<_> = target.iter().map(|x| -x).collect();
        let check = simulate(&trial, &commands);
        json!({"target":target,"commands":commands,"observed":check[i],"verified":check[i]==target})
    } else {
        Value::Null
    };
    json!({"simulation":true,"seed":trial.seed,"actions":a,"windows":windows,
        "response":response,"controlled_window":controlled,
        "exclusive_claims":usize::from(controlled.is_some()),
        "conclusion":if controlled.is_some(){"RESOLVED"}else{"UNRESOLVED"},
        "compensation":compensation})
}

const CAUSES: [&str; 6] = [
    "model_misread",
    "tool_mapping",
    "source_changed",
    "verifier_wrong",
    "evidence_delayed",
    "other",
];
// Each bit identifies a cause in CAUSES. A positive probe detects any
// included cause. "other" has no known signature and is never conclusive.
#[derive(Serialize)]
struct Probe {
    name: &'static str,
    cost: u32,
    #[serde(skip)]
    detects: u8,
}
const PROBES: [Probe; 7] = [
    Probe {
        name: "replay",
        cost: 1,
        detects: 0b00011,
    },
    Probe {
        name: "cross_check",
        cost: 1,
        detects: 0b11000,
    },
    Probe {
        name: "intent",
        cost: 2,
        detects: 0b00001,
    },
    Probe {
        name: "mapping",
        cost: 2,
        detects: 0b00010,
    },
    Probe {
        name: "snapshot",
        cost: 2,
        detects: 0b00100,
    },
    Probe {
        name: "verifier",
        cost: 2,
        detects: 0b01000,
    },
    Probe {
        name: "wait",
        cost: 2,
        detects: 0b10000,
    },
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Diagnosis {
    #[serde(deserialize_with = "read_results")]
    results: [Option<bool>; 7],
}

fn read_results<'de, D: serde::Deserializer<'de>>(d: D) -> Result<[Option<bool>; 7], D::Error> {
    use serde::de::{Error, MapAccess, Visitor};
    struct Results;
    impl<'de> Visitor<'de> for Results {
        type Value = [Option<bool>; 7];
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("probe results")
        }
        fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
            let mut results = [None; 7];
            while let Some(name) = map.next_key::<String>()? {
                let i = PROBES
                    .iter()
                    .position(|p| p.name == name)
                    .ok_or_else(|| M::Error::custom("unknown probe"))?;
                if results[i].replace(map.next_value::<bool>()?).is_some() {
                    return Err(M::Error::custom("duplicate probe"));
                }
            }
            Ok(results)
        }
    }
    d.deserialize_map(Results)
}

struct Candidate {
    mask: u8,
    weight: u32,
}
impl Candidate {
    fn names(&self) -> Vec<&'static str> {
        CAUSES
            .iter()
            .enumerate()
            .filter_map(|(i, &name)| (self.mask & (1 << i) != 0).then_some(name))
            .collect()
    }
}

fn diagnose(input: Diagnosis) -> Value {
    // Relative priors for synthetic single faults. A pair has weight one.
    const PRIOR: [u32; 6] = [12, 10, 8, 6, 4, 3];
    let mut remaining = Vec::new();
    for (i, weight) in PRIOR.into_iter().enumerate() {
        remaining.push(Candidate {
            mask: 1 << i,
            weight,
        });
        for j in (i + 1)..5 {
            remaining.push(Candidate {
                mask: (1 << i) | (1 << j),
                weight: 1,
            });
        }
    }
    remaining.retain(|c| {
        PROBES
            .iter()
            .zip(input.results)
            .all(|(p, result)| result.is_none_or(|positive| positive == (p.detects & c.mask != 0)))
    });
    let mut alternatives: Vec<_> = remaining.iter().map(Candidate::names).collect();
    let mut causes = Vec::new();
    let mut missing = Vec::new();
    let mut next = Value::Null;
    let mut best = 0.0;
    match remaining.as_slice() {
        [] => {
            alternatives.push(vec!["other"]);
            missing.push("repeat_conflicting_probes");
        }
        [c] if c.mask == 1 << 5 => missing.push("independent_probe_for_other"),
        [c] => {
            causes = c.names();
            alternatives.clear();
        }
        _ => {
            let total: u32 = remaining.iter().map(|c| c.weight).sum();
            for (p, result) in PROBES.iter().zip(input.results) {
                if result.is_some() {
                    continue;
                }
                let yes: u32 = remaining
                    .iter()
                    .filter(|c| c.mask & p.detects != 0)
                    .map(|c| c.weight)
                    .sum();
                // Product of group masses sums w_i*w_j for every separated
                // unordered pair. Normalization is common to all probes.
                let score = (yes * (total - yes)) as f64 / p.cost as f64;
                if score > 0.0 {
                    missing.push(p.name);
                }
                if score > best {
                    best = score;
                    next = json!({"name":p.name,"cost":p.cost,"score":score});
                }
            }
        }
    }
    json!({"status":if causes.is_empty(){"UNRESOLVED"}else{"RESOLVED"},
        "causes":causes,"alternatives":alternatives,"missing_evidence":missing,
        "hypotheses":CAUSES,"next_probe":next})
}

fn parse<T: DeserializeOwned>(body: &[u8]) -> Result<T, ApiError> {
    if body.iter().copied().find(|c| !c.is_ascii_whitespace()) != Some(b'{') {
        return Err((400, "EXPECTED_JSON_OBJECT"));
    }
    serde_json::from_slice(body).map_err(|_| (400, "INVALID_DNOI_INPUT"))
}

fn dispatch(method: &str, route: &str, body: &[u8], dir: &Path) -> ApiResult {
    if body.len() > 8192 {
        return Err((400, "DNOI_INPUT_TOO_LARGE"));
    }
    match (method, route) {
        ("GET", "status") if body.is_empty() => beliefs(dir, None),
        ("GET", "status") => Err((400, "UNEXPECTED_BODY")),
        ("POST", "capability/observe") => {
            let observation: Observation = parse(body)?;
            if observation.model == "native-verifier" {
                return Err((400, "RESERVED_RUNTIME_MODEL"));
            }
            beliefs(dir, Some(observation))
        },
        ("POST", "mirror/run") => Ok(mirror(parse(body)?)),
        ("POST", "diagnose") => Ok(diagnose(parse(body)?)),
        ("GET", "evolution/live") if body.is_empty()=>learning::status(dir),
        ("GET", "evolution/live")=>Err((400,"UNEXPECTED_BODY")),
        ("POST", "evolution/replay")=>{
            #[derive(Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Replay{seq:u64}
            learning::snapshot(dir,parse::<Replay>(body)?.seq)
        }
        ("GET", "evolution/status") if body.is_empty() => Ok(crate::evolution::registry()),
        ("GET", "evolution/status") => Err((400, "UNEXPECTED_BODY")),
        ("POST", "evolution/run") => {
            let v: Value = parse(body)?;
            if v.as_object().is_some_and(|o| o.is_empty()) {
                Ok(crate::evolution::run_suite())
            } else {
                Err((400, "INVALID_DNOI_INPUT"))
            }
        }
        (
            _,
            "status" | "capability/observe" | "mirror/run" | "diagnose" | "evolution/status"
            | "evolution/run",
        ) => Err((405, "METHOD_NOT_ALLOWED")),
        _ => Err((404, "NOT_FOUND")),
    }
}

pub(super) fn set_learning(dir: &Path, enabled: bool) -> Result<bool, String> {
    // Linearization point for every persistent learning writer. Wait for
    // existing commits and keep both locks until the marker is durable.
    fs::create_dir_all(dir).map_err(|_|"LEARNING_DIR")?;
    let acquire = |name: &str| -> Result<File,String> {
        let f=File::options().create(true).truncate(false).read(true).write(true)
            .open(dir.join(name)).map_err(|_|"LEARNING_LOCK")?;
        f.lock().map_err(|_|"LEARNING_LOCK")?;
        Ok(f)
    };
    let _beliefs=acquire("dnoi-beliefs.lock")?;
    let _procedures=acquire("evolution-live.lock")?;
    let file = dir.join("dnoi-disabled");
    if enabled {
        if file.try_exists().map_err(|_| "STATE_UNKNOWN")? {
            fs::remove_file(&file).map_err(|_| "ENABLE_FAILED")?;
        }
    } else if !file.try_exists().map_err(|_| "STATE_UNKNOWN")? {
        fs::create_dir_all(dir).map_err(|_| "DISABLE_FAILED")?;
        fs::File::create_new(&file).map_err(|_| "DISABLE_FAILED")?;
    }
    Ok(!file.try_exists().map_err(|_| "STATE_UNKNOWN")?)
}

pub(super) fn learning_snapshot(dir: &Path, seq: u64) -> Result<Value, String> {
    learning::snapshot(dir, seq).map_err(|(_, error)| error.to_string())
}

pub(super) fn summary(dir: &Path) -> Value {
    let dnoi_status = beliefs(dir, None).ok();
    let belief_rows = dnoi_status.as_ref().and_then(|v| v["beliefs"].as_array());
    let beliefs_count = belief_rows.map_or(0, |rows| rows.len());
    let beliefs_sample = belief_rows
        .map(|rows| rows.iter().take(5).cloned().collect::<Vec<_>>())
        .unwrap_or_default();
    let live = learning::status(dir).unwrap_or_else(|(code, error)| {
        json!({"error": error, "code": code})
    });
    json!({
        "module": "DNOI",
        "learning": !dir.join("dnoi-disabled").try_exists().unwrap_or(true),
        "beliefs": beliefs_count,
        "beliefs_sample": beliefs_sample,
        "runtime": dnoi_status.as_ref().map(|v| v["runtime"].clone()).unwrap_or(Value::Null),
        "skills": learning::catalog(dir),
        "evolution": {
            "registry": crate::evolution::summary(),
            "live": live,
            "mode": "advisory"
        },
        "scope": "Deterministic synthetic evolution checks; prior P0 passes are reported without re-execution."
    })
}

pub(super) fn handle(
    stream: &mut std::net::TcpStream,
    method: &str,
    route: &str,
    head: &str,
    body: &[u8],
) {
    let headers = || head.lines().skip(1).filter_map(|l| l.split_once(':'));
    let mut lengths = headers().filter(|(k, _)| k.trim().eq_ignore_ascii_case("content-length"));
    let mut types = headers().filter(|(k, _)| k.trim().eq_ignore_ascii_case("content-type"));
    let valid_length = lengths
        .next()
        .is_none_or(|(_, v)| v.trim().parse::<usize>() == Ok(body.len()))
        && lengths.next().is_none()
        && !headers().any(|(k, _)| k.trim().eq_ignore_ascii_case("transfer-encoding"));
    let json_type = types.next().is_some_and(|(_, v)| {
        v.split(';')
            .next()
            .unwrap_or("")
            .trim()
            .eq_ignore_ascii_case("application/json")
    }) && types.next().is_none();
    let result = if !valid_length {
        Err((400, "INVALID_BODY_LENGTH"))
    } else if method == "POST" && !json_type {
        Err((400, "EXPECTED_APPLICATION_JSON"))
    } else {
        dispatch(method, route, body, &super::data_dir())
    };
    let (code, value) = match result {
        Ok(v) => (200, v),
        Err((code, error)) => (code, json!({"error":error})),
    };
    super::respond(
        stream,
        code,
        "application/json; charset=utf-8",
        value.to_string().as_bytes(),
        method == "HEAD",
    );
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};

    fn http(method: &str, route: &str, body: &str) -> (u16, Value) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        let worker =
            std::thread::spawn(move || crate::handle(listener.accept().unwrap().0, addr.port()));
        let mut stream = TcpStream::connect(addr).unwrap();
        write!(stream, "{method} /api/dnoi/{route} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        worker.join().unwrap();
        let (head, data) = response.split_once("\r\n\r\n").unwrap();
        (
            head[9..12].parse().unwrap(),
            serde_json::from_str(data).unwrap_or(Value::Null),
        )
    }

    #[test]
    fn m1_01_balanced_mirror_with_held_out_compensation() {
        use super::{mirror, Mode, Trial};
        let mut seeds: Vec<u64> = (0..100).collect();
        let mut state = 37u32;
        shuffle(&mut seeds, &mut state);
        let mut patterns = std::collections::HashSet::new();
        let mut first_window = 0;
        for (i, seed) in seeds.into_iter().enumerate() {
            let inverted = i >= 50;
            let mode = if inverted {
                Mode::Inverted
            } else {
                Mode::Direct
            };
            let v = mirror(Trial { seed, mode });
            let expected = usize::from(seed % 2 == 0);
            first_window += usize::from(expected == 0);
            assert_eq!(v["controlled_window"], expected);
            assert_eq!(v["response"], if inverted { "inverted" } else { "direct" });
            assert!(patterns.insert(v["actions"].clone()));
            if inverted {
                let check = &v["compensation"];
                assert_eq!(check["verified"], true);
                assert!(
                    patterns.insert(check["target"].clone()),
                    "reused target at seed {seed}"
                );
                assert!(
                    patterns.insert(check["commands"].clone()),
                    "reused command at seed {seed}"
                );
            }
        }
        assert_eq!(first_window, 50);
        println!("M1-01 identified 100/100, first window {first_window}/100, compensated 50/50");
    }

    fn shuffle<T>(items: &mut [T], state: &mut u32) {
        for i in (1..items.len()).rev() {
            *state = state.wrapping_mul(1664525).wrapping_add(1013904223);
            items.swap(i, *state as usize % (i + 1));
        }
    }

    #[test]
    fn m1_02_no_exclusive_claim_when_control_is_unobservable() {
        use super::{mirror, Mode, Trial};
        for mode in [Mode::SynchronizedIdentical, Mode::None] {
            for seed in 100..125 {
                let v = mirror(Trial { seed, mode });
                assert_eq!(v["windows"][0], v["windows"][1]);
                assert_eq!(v["conclusion"], "UNRESOLVED");
                assert!(v["controlled_window"].is_null());
                assert_eq!(v["exclusive_claims"], 0);
            }
        }
        println!("M1-02 exclusive claims 0/25 synchronized, 0/25 disconnected");
    }

    #[test]
    fn m1_03_version_changes_and_stable_controls() {
        let dir = fixture("versions");
        for session in 0..40 {
            let mut k = key();
            k["environment"] = json!(format!("simulation-{session}"));
            for _ in 0..3 {
                observe(&dir, k.clone(), "verified_success").unwrap();
            }
            let mut changed = k.clone();
            changed["tool_version"] = json!("2");
            let new = observe(&dir, changed, "verified_failure").unwrap();
            assert_eq!(new["status"], "UNKNOWN");
            assert_eq!(new["p"], 1.0 / 3.0);
            assert_eq!(new["verified_success"], 0);
            let control = observe(&dir, k, "verified_success").unwrap();
            assert_eq!(control["verified_success"], 4);
            assert_eq!(control["status"], "USABLE");
            assert_eq!(control["diagnostic_due"], false);
        }
        assert_eq!(status(&dir)["beliefs"].as_array().unwrap().len(), 80);
        std::fs::remove_dir_all(dir).unwrap();
        println!("M1-03 isolated 40/40 at first observation, false alarms 0/40");
    }

    #[test]
    fn two_windows_and_idle_steps_distinguish_responses() {
        for mode in [
            "direct",
            "inverted",
            "delayed",
            "none",
            "synchronized_identical",
        ] {
            let run = |seed| {
                http(
                    "POST",
                    "mirror/run",
                    &json!({"seed": seed, "mode": mode}).to_string(),
                )
            };
            let (code, v) = run(27);
            assert_eq!(code, 200);
            assert_eq!(v["response"], mode);
            assert_eq!(run(27).1, v);
            assert_ne!(run(28).1["actions"], v["actions"]);
            let a = v["actions"].as_array().unwrap();
            assert!(a[1..a.len() - 1].contains(&json!(0)));
            for (i, step) in a.iter().enumerate() {
                let x = step.as_i64().unwrap();
                let expected = match mode {
                    "inverted" => -x,
                    "delayed" if i > 0 => a[i - 1].as_i64().unwrap(),
                    "delayed" | "none" => 0,
                    _ => x,
                };
                assert_eq!(v["windows"][0][i], expected);
                assert_eq!(
                    v["windows"][1][i],
                    if mode == "synchronized_identical" {
                        x
                    } else {
                        0
                    }
                );
            }
            if mode == "synchronized_identical" || mode == "none" {
                assert_eq!(v["conclusion"], "UNRESOLVED");
                assert_eq!(v["exclusive_claims"], 0);
            } else {
                assert_eq!(v["exclusive_claims"], 1);
            }
            if mode == "inverted" {
                let c = &v["compensation"];
                assert_ne!(c["target"], v["actions"]);
                assert_ne!(c["commands"], v["actions"]);
                assert_eq!(c["observed"], c["target"]);
                assert_eq!(c["verified"], true);
            } else {
                assert!(v["compensation"].is_null());
            }
        }
    }

    #[test]
    fn mirror_identifies_either_window_and_abstains_on_conflicting_traces() {
        let trials = [0, 1, u64::MAX].map(|seed| {
            super::mirror(super::Trial {
                seed,
                mode: super::Mode::Inverted,
            })
        });
        assert_ne!(
            trials[0]["controlled_window"],
            trials[1]["controlled_window"]
        );
        for v in trials {
            let i = v["controlled_window"].as_u64().unwrap() as usize;
            assert_ne!(v["compensation"]["target"], v["actions"]);
            assert_eq!(v["compensation"]["verified"], true);
            assert!(v["windows"][1 - i]
                .as_array()
                .unwrap()
                .iter()
                .all(|x| x == 0));
            assert!(v["windows"][i].as_array().unwrap().iter().any(|x| x != 0));
        }
        let a = vec![1, 0, -1, 0];
        assert_eq!(super::classify(&a, &[a.clone(), vec![-1, 0, 1, 0]]).1, None);
    }

    #[test]
    fn probe_ranking_uses_prior_mass_cost_and_remaining_pairs() {
        let first = diagnosis(json!({}));
        // 12 + 10 single-fault weight and 7 pairs versus a weight of 24.
        assert_eq!(first["next_probe"]["score"], 696.0);
        let second = diagnosis(json!({"replay":true}));
        // Mapping splits 14 vs 15 at cost 2. Cross-check splits 4 vs 25 at cost 1.
        assert_eq!(second["next_probe"]["name"], "mapping");
        assert_eq!(second["next_probe"]["score"], 105.0);
        let mut signatures = std::collections::HashSet::new();
        for i in 0..super::CAUSES.len() {
            let signature: Vec<_> = super::PROBES
                .iter()
                .map(|p| {
                    assert!(p.cost > 0);
                    p.detects & (1 << i) != 0
                })
                .collect();
            assert!(signatures.insert(signature));
        }
    }

    #[test]
    fn strict_endpoint_contracts() {
        for (route, body) in [
            ("capability/observe", "{}"),
            ("mirror/run", r#"{"seed":-1,"mode":"direct"}"#),
            ("mirror/run", r#"{"seed":3,"mode":"invented"}"#),
            ("mirror/run", r#"{"seed":3,"mode":{"direct":null}}"#),
            ("mirror/run", r#"["1","direct"]"#),
            ("mirror/run", r#"{"seed":0,"seed":1,"mode":"inverted"}"#),
            ("mirror/run", r#"{"seed":1,"mode":"none","x":1}"#),
            ("diagnose", r#"{"results":{"invented":true}}"#),
            ("diagnose", r#"{"results":{"replay":"yes"}}"#),
            ("diagnose", r#"{"results":{"replay":true,"replay":false}}"#),
            ("diagnose", "malformed"),
        ] {
            let (code, error) = http("POST", route, body);
            assert_eq!(code, 400, "{route} {body}");
            assert!(error["error"].is_string());
        }
        assert_eq!(http("PUT", "capability/observe", "{}").0, 405);
        assert_eq!(http("POST", "status", "{}").0, 405);
        assert_eq!(http("GET", "diagnose", "").0, 405);
        assert_eq!(http("GET", "missing", "").0, 404);
    }

    fn key() -> Value {
        json!({"capability":"move","model":"m1","tool":"cursor","tool_version":"1",
               "task_family":"navigation","environment":"sandbox"})
    }

    fn observe(dir: &std::path::Path, mut k: Value, outcome: &str) -> super::ApiResult {
        k["outcome"] = json!(outcome);
        super::dispatch(
            "POST",
            "capability/observe",
            &serde_json::to_vec(&k).unwrap(),
            dir,
        )
    }

    fn status(dir: &std::path::Path) -> Value {
        super::dispatch("GET", "status", b"", dir).unwrap()
    }

    fn fixture(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "dnoi-{name}-{}-{}",
            std::process::id(),
            crate::now_ms()
        ));
        std::fs::create_dir(&dir).unwrap();
        dir
    }

    #[test]
    fn audit26_learning_off_freezes_capability_observations() {
        let dir = fixture("paused");
        observe(&dir, key(), "verified_success").unwrap();
        let before = status(&dir)["beliefs"].clone();
        assert!(!super::set_learning(&dir, false).unwrap());
        let blocked = observe(&dir, key(), "verified_failure");
        let during = status(&dir)["beliefs"].clone();
        assert!(super::set_learning(&dir, true).unwrap());
        let after = observe(&dir, key(), "verified_failure").unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(blocked, Err((409, "DNOI_LEARNING_DISABLED")));
        assert_eq!(before, during);
        assert_eq!(after["verified_failure"], 1);
    }

    #[test]
    fn prior_unknown_and_six_dimensions_isolate_evidence() {
        let dir = fixture("keys");
        let empty = status(&dir);
        assert_eq!(empty["beliefs"], json!([]));
        assert_eq!(empty["schema_version"], 1);
        assert_eq!(empty["storage"], "data_dir");
        let prior = super::CapabilityBelief::default().summary();
        assert_eq!(prior["p"], 0.5);
        assert_eq!(prior["status"], "UNKNOWN");
        assert_eq!(prior["sample_count"], 0);
        assert!(prior["verification_coverage"].is_null());
        for _ in 0..4 {
            observe(&dir, key(), "verified_success").unwrap();
        }
        for field in [
            "capability",
            "model",
            "tool",
            "tool_version",
            "task_family",
            "environment",
        ] {
            let mut k = key();
            k[field] = json!("v2");
            let b = observe(&dir, k, "unknown").unwrap();
            assert_eq!(b["status"], "UNKNOWN");
            assert_eq!(b["p"], 0.5);
            assert_eq!(b["verified_success"], 0);
            assert_eq!(b["unknown"], 1);
        }
        let saved = status(&dir);
        assert_eq!(saved["beliefs"].as_array().unwrap().len(), 7);
        assert_eq!(saved["beliefs"][0]["status"], "USABLE");
        assert_eq!(saved["beliefs"][0]["key"], key());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn two_failures_after_stability_require_diagnosis() {
        let dir = fixture("streak");
        let add = |outcome| observe(&dir, key(), outcome).unwrap();
        for _ in 0..3 {
            add("verified_success");
        }
        let first = add("verified_failure");
        assert_eq!(first["diagnostic_due"], false);
        assert_eq!(first["status"], "DEGRADED");
        let second = add("verified_failure");
        assert_eq!(second["diagnostic_due"], true);
        assert_eq!(second["p"], 4.0 / 7.0);
        assert_eq!(second["verified_failure"], 2);
        assert_eq!(status(&dir)["beliefs"][0], second);
        for _ in 0..6 {
            add("verified_failure");
        }
        assert_eq!(add("verified_failure")["status"], "UNUSABLE");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unknown_interrupts_streak_and_blocks_high_confidence() {
        let dir = fixture("unknown");
        let add = |outcome| observe(&dir, key(), outcome).unwrap();
        for _ in 0..12 {
            add("verified_success");
        }
        add("verified_failure");
        add("unknown");
        assert_eq!(add("verified_failure")["diagnostic_due"], false);
        for _ in 0..13 {
            add("unknown");
        }
        let b = add("unknown");
        assert_eq!(b["p"], 13.0 / 16.0);
        assert_eq!(b["status"], "UNKNOWN");
        assert_eq!(b["unknown"], 15);
        assert_eq!(b["sample_count"], 29);
        assert_eq!(b["verification_coverage"], 14.0 / 29.0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unverified_inputs_and_broken_storage_never_overwrite_evidence() {
        let dir = fixture("bad");
        for bad in ["", " ", " invalid", "bad\nname", &"a".repeat(129)] {
            let mut k = key();
            k["model"] = json!(bad);
            assert_eq!(observe(&dir, k, "unknown").unwrap_err().0, 400);
        }
        assert_eq!(observe(&dir, key(), "success").unwrap_err().0, 400);
        let mut nested = key();
        nested["outcome"] = json!({"verified_success":null});
        assert_eq!(
            super::dispatch(
                "POST",
                "capability/observe",
                &serde_json::to_vec(&nested).unwrap(),
                &dir
            )
            .unwrap_err()
            .0,
            400
        );
        assert_eq!(status(&dir)["beliefs"], json!([]));
        let file = dir.join("dnoi-beliefs.json");
        for broken in ["{", r#"{"schema_version":2,"beliefs":[]}"#] {
            std::fs::write(&file, broken).unwrap();
            assert_eq!(observe(&dir, key(), "verified_success").unwrap_err().0, 503);
            assert_eq!(
                super::dispatch("GET", "status", b"", &dir).unwrap_err().0,
                503
            );
            assert_eq!(std::fs::read_to_string(&file).unwrap(), broken);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn concurrent_updates_preserve_all_counts() {
        let dir = fixture("threads");
        std::thread::scope(|s| {
            for _ in 0..8 {
                s.spawn(|| observe(&dir, key(), "verified_failure").unwrap());
            }
        });
        let b = &status(&dir)["beliefs"][0];
        assert_eq!(b["verified_failure"], 8);
        assert_eq!(b["diagnostic_due"], false);
        assert_eq!(b["status"], "UNUSABLE");
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn diagnosis(results: Value) -> Value {
        let (code, v) = http("POST", "diagnose", &json!({"results":results}).to_string());
        assert_eq!(code, 200, "{v}");
        v
    }

    #[test]
    fn partial_evidence_keeps_competing_causes() {
        let first = diagnosis(json!({}));
        assert_eq!(first["status"], "UNRESOLVED");
        assert_eq!(first["next_probe"]["name"], "replay");
        assert!(first["alternatives"]
            .as_array()
            .unwrap()
            .contains(&json!(["other"])));
        let v = diagnosis(json!({"replay":true}));
        assert_eq!(v["status"], "UNRESOLVED");
        assert_eq!(v["causes"], json!([]));
        let choices = v["alternatives"].as_array().unwrap();
        assert!(choices.contains(&json!(["model_misread"])));
        assert!(choices.contains(&json!(["tool_mapping"])));
        assert!(v["missing_evidence"]
            .as_array()
            .unwrap()
            .contains(&json!("intent")));
        assert_ne!(v["next_probe"]["name"], "replay");
        let conflict = diagnosis(json!({"replay":false,"mapping":true}));
        assert_eq!(conflict["status"], "UNRESOLVED");
        assert_eq!(conflict["alternatives"], json!([["other"]]));
        assert!(!conflict["missing_evidence"].as_array().unwrap().is_empty());
    }

    #[test]
    fn pair_and_residual_are_not_forced_into_single_causes() {
        let pair = diagnosis(json!({"mapping":true,"wait":true}));
        assert_eq!(pair["status"], "RESOLVED");
        assert_eq!(pair["causes"], json!(["tool_mapping", "evidence_delayed"]));
        assert!(pair["next_probe"].is_null());
        let other = diagnosis(json!({"replay":false,"snapshot":false,"cross_check":false}));
        assert_eq!(other["status"], "UNRESOLVED");
        assert_eq!(other["alternatives"], json!([["other"]]));
        assert_eq!(other["causes"], json!([]));
    }

    // Independent fixture signatures. The selector sees only measured booleans.
    const LABELS: [(&str, &[&str]); 5] = [
        ("model_misread", &["replay", "intent"]),
        ("tool_mapping", &["replay", "mapping"]),
        ("source_changed", &["snapshot"]),
        ("verifier_wrong", &["cross_check", "verifier"]),
        ("evidence_delayed", &["cross_check", "wait"]),
    ];

    // All strategies can spend up to the cost of the full panel, stopping
    // immediately on resolution. None may repeat a probe.
    fn measure(i: usize, j: usize, order: Option<&[usize]>) -> (usize, u32) {
        let mut results = json!({});
        let mut cost = 0;
        let budget: u32 = super::PROBES.iter().map(|p| p.cost).sum();
        let expected = if i == j {
            json!([LABELS[i].0])
        } else {
            json!([LABELS[i].0, LABELS[j].0])
        };
        for step in 0..=super::PROBES.len() {
            let v = super::diagnose(serde_json::from_value(json!({"results":results})).unwrap());
            if v["status"] == "RESOLVED" {
                assert_eq!(v["causes"], expected);
                return (step, cost);
            }
            assert!(step < super::PROBES.len(), "unresolved {expected}");
            let probe = match order {
                Some(indices) => &super::PROBES[indices[step]],
                None => super::PROBES
                    .iter()
                    .find(|p| p.name == v["next_probe"]["name"])
                    .unwrap(),
            };
            cost += probe.cost;
            assert!(cost <= budget && results.get(probe.name).is_none());
            results[probe.name] =
                json!(LABELS[i].1.contains(&probe.name) || LABELS[j].1.contains(&probe.name));
        }
        unreachable!()
    }

    const FIXED: [usize; 7] = [0, 1, 2, 3, 4, 5, 6];

    #[test]
    fn m2_01_single_causes_against_sequential_checks() {
        let mut costs = [0; 2];
        for i in 0..LABELS.len() {
            for _ in 0..20 {
                costs[0] += measure(i, i, None).1;
                costs[1] += measure(i, i, Some(&FIXED)).1;
            }
        }
        println!("M2-01 adaptive and fixed 100/100 each, 20/20 per cause, costs {costs:?}");
    }

    #[test]
    fn m2_02_pairs_and_ambiguous_cases() {
        let mut pairs = 0;
        let mut held = 0;
        for i in 0..LABELS.len() {
            for j in i + 1..LABELS.len() {
                // Reveal only results shared by the two possible single causes.
                let shared: Vec<_> = super::PROBES
                    .iter()
                    .filter(|p| LABELS[i].1.contains(&p.name) == LABELS[j].1.contains(&p.name))
                    .collect();
                for n in 1..=3 {
                    measure(i, j, None);
                    pairs += 1;
                    let mut partial = json!({});
                    for p in &shared[..n] {
                        partial[p.name] = json!(LABELS[i].1.contains(&p.name));
                    }
                    let v = diagnosis(partial);
                    assert_eq!(v["status"], "UNRESOLVED");
                    assert_eq!(v["causes"], json!([]));
                    assert!(!v["missing_evidence"].as_array().unwrap().is_empty());
                    for k in [i, j] {
                        assert!(v["alternatives"]
                            .as_array()
                            .unwrap()
                            .contains(&json!([LABELS[k].0])));
                    }
                    held += 1;
                }
            }
        }
        assert_eq!((pairs, held), (30, 30));
        println!("M2-02 pairs {pairs}/30, abstained {held}/30");
    }

    #[test]
    fn m2_03_compare_cost_on_synthetic_labels() {
        let mut runs = [Vec::new(), Vec::new(), Vec::new()];
        let mut totals = [0; 3];
        let mut seed = 19u32;
        // Four balanced blocks of all 5 single and 10 double faults.
        for _ in 0..4 {
            for i in 0..LABELS.len() {
                for j in i..LABELS.len() {
                    let mut random = FIXED;
                    shuffle(&mut random, &mut seed);
                    for (strategy, order) in [None, Some(&FIXED[..]), Some(&random[..])]
                        .into_iter()
                        .enumerate()
                    {
                        let (steps, cost) = measure(i, j, order);
                        runs[strategy].push(steps);
                        totals[strategy] += cost;
                    }
                }
            }
        }
        let counts = runs.each_ref().map(|v| v.iter().sum::<usize>());
        let medians = runs.map(|mut v| {
            assert_eq!(v.len(), 60);
            v.sort_unstable();
            (v[29] + v[30]) as f64 / 2.0
        });
        println!("M2-03 adaptive/fixed/random 60/60 each, probes {counts:?}, medians {medians:?}, costs {totals:?}");
        assert!(medians[0] <= 0.8 * medians[1]);
        assert!(totals[0] < totals[1] && totals[0] < totals[2]);
    }
}

#[test]
fn audit26_unknown_cannot_clear_an_open_diagnostic() {
    let mut b = CapabilityBelief::default();
    for _ in 0..20 {
        b.update(Outcome::VerifiedSuccess).unwrap();
    }
    b.update(Outcome::VerifiedFailure).unwrap();
    b.update(Outcome::VerifiedFailure).unwrap();
    assert_eq!(b.status(), "DEGRADED");
    b.update(Outcome::Unknown).unwrap();
    assert_eq!(b.status(), "DEGRADED");
    assert!(b.due());
    b.update(Outcome::VerifiedSuccess).unwrap();
    assert!(!b.due());
}

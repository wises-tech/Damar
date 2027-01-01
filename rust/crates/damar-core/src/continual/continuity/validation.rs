// End-to-end replay through normal continuity records. The scorer retains
// answers outside the read result until the next independent observation.
use super::*;

fn dataset(seed: i64, source: bool, n: usize, holes: usize, changed: bool) -> (Value, i64) {
    let mut rng = (seed as u64 + 1) * 9137 + if source { 37 } else { 1009 };
    let mut draw = || {
        rng = rng
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((rng >> 32) % 37) as i64 - 18
    };
    let mut seen = BTreeSet::new();
    let mut rows = vec![];
    let mut answer = 0;
    while rows.len() < n + holes {
        let (x, y) = (draw(), draw());
        if !seen.insert((x, y)) {
            continue;
        }
        let (a, b) = if source {
            (seed + 2, -5)
        } else {
            (-7, seed + 9)
        };
        let nonlinear = match seed % 4 {
            0 => a * x * x + b * x * y,
            1 => a * x * y * y + b * y * y,
            2 => a * (x - y).abs() + b * x * y,
            _ => a * x * x * x + b * y * y * y,
        };
        answer = nonlinear + 3 * x - 4 * y + if source { 8 } else { 91 };
        let value = (rows.len() < n).then_some(answer + i64::from(changed && rows.len() == n - 1));
        rows.push(if source {
            json!({"current":x,"time":y,"energy":value})
        } else {
            json!({"units":x,"discount":y,"cost":value})
        });
    }
    let mut call = observation(json!(rows), false);
    call["args"]["path"] = json!(if source { "lab.json" } else { "sales.json" });
    (call, answer)
}
fn step(db: &Connection, now: u64, mut call: Value) -> Value {
    let state = frame(db, now);
    let args = call["args"].clone();
    suppress(&state, &args, &mut call["result"]);
    record(db, &now.to_string(), &[call.clone()], &state, now).unwrap();
    call["result"]["result"]["relations"].clone()
}

#[test]
fn cross_domain_discovery() {
    let mut hits = 0;
    let mut false_guesses = 0;
    let mut later = 0;
    for seed in 0..100 {
        let warm = db();
        let cold = db();
        for (time, n, h) in [(1, 16, 2), (2, 18, 1), (3, 19, 0), (4, 19, 1)] {
            let (event, truth) = dataset(seed, true, n, h, false);
            let r = step(&warm, time, event);
            if time == 4 {
                assert_eq!(r["suggestions"][0]["candidate"], truth, "source {seed} {r}");
            } else {
                assert!(r["suggestions"][0].is_null());
            }
        }
        for (time, n, h) in [(5, 12, 2), (6, 14, 1), (7, 15, 0), (8, 15, 1)] {
            let (event, truth) = dataset(seed, false, n, h, false);
            let baseline = step(&cold, time, event.clone());
            assert!(baseline["suggestions"][0].is_null(), "{seed} {baseline}");
            let r = step(&warm, time, event);
            if time == 8 {
                if r["suggestions"][0]["candidate"] == truth && r["transferred"] == true {
                    hits += 1;
                } else if !r["suggestions"][0].is_null() {
                    false_guesses += 1
                } else {
                    println!("withheld seed={seed}");
                }
            } else {
                assert!(r["suggestions"][0].is_null());
            }
        }
        // Use identical later arrivals for every run, including abstentions.
        for n in 16..=19 {
            let (event, truth) = dataset(seed, false, n, 1, false);
            let result = step(&warm, n as u64, event.clone());
            let control = step(&cold, n as u64, event);
            for r in [&result, &control] {
                if !r["suggestions"][0].is_null() {
                    assert_eq!(r["suggestions"][0]["candidate"], truth);
                }
            }
            if n == 19 && result["suggestions"][0]["candidate"] == truth {
                later += 1;
            }
        }
        let (event, _) = dataset(seed, false, 19, 1, true);
        assert!(step(&warm, 20, event)["suggestions"][0].is_null());
    }
    println!(
        "synthetic only: hits={hits}/100 wrong={false_guesses} later={later}/100 cold=0/100 drift_withheld=100/100"
    );
    assert_eq!(false_guesses, 0);
    assert!(hits >= 90);
    assert_eq!(later, 100);
}

#[test]
fn no_donor_from_unverified_or_self_generated_data() {
    let db = db();
    for (time, n, h) in [(1, 16, 2), (2, 18, 1), (3, 19, 0)] {
        let (mut event, _) = dataset(9, true, n, h, false);
        if time == 2 {
            event["result"]["result"]["dnoi"]["verified"] = json!(false);
        }
        step(&db, time, event);
    }
    assert!(synthesis::library(&frame(&db, 4), "other").is_empty());
    let (mut edit, _) = dataset(9, true, 19, 0, false);
    edit["name"] = json!("workspace_write");
    step(&db, 4, edit);
    assert!(read(&db, 5).unwrap()["repairs"]
        .as_object()
        .unwrap()
        .is_empty());
}

#[test]
fn transfer_after_restart() {
    replay_after_restart(false);
}

#[test]
fn program_after_restart() {
    replay_after_restart(true);
}

fn replay_after_restart(program: bool) {
    let flag = if program {
        "DAMAR_V14_TEST_STAGE"
    } else {
        "DAMAR_V13_TEST_STAGE"
    };
    let replay = |source: bool, n: usize, h: usize, changed: bool| {
        if !program {
            return dataset(5, source, n, h, changed);
        }
        let (mut event, _) = dataset(37, source, n + 8, h, false);
        let raw = event["result"]["result"]["content"].as_str().unwrap();
        let mut rows = serde_json::from_str::<Vec<Value>>(raw).unwrap();
        let mut truth = 0;
        for (i, r) in rows.iter_mut().enumerate() {
            let (a, b, c) = if source {
                ("current", "time", "energy")
            } else {
                ("units", "discount", "cost")
            };
            let (x, y) = (r[a].as_i64().unwrap(), r[b].as_i64().unwrap());
            let base = (x * x - y).abs() * y;
            truth = if source {
                base + 4 * x
            } else {
                (base - x).abs() * y - 37
            };
            r[c] = json!((i < n + 8).then_some(truth + i64::from(changed && i == n + 7)));
        }
        event = observation(json!(rows), false);
        (event, truth)
    };
    if let Ok(stage) = std::env::var(flag) {
        let i: usize = stage.parse().unwrap();
        let epoch = cognition_v5::guard(&data_dir(), None).unwrap();
        let mut before = cognition_v5::begin_task(&data_dir(), "periksa berkas tabel");
        let args = json!({"path":if i<4{"lab.csv"}else{"sales.json"}});
        let snapshot = before.clone();
        let mut out = mind::scoped_turn(&snapshot, || {
            crate::execute_with_snapshot("workspace_read", &args, false, &mut before)
        });
        crate::settle_workspace("workspace_read", &args, &mut out);
        assert_eq!(out["result"]["dnoi"]["verified"], true);
        suppress(&before, &args, &mut out);
        let r = &out["result"]["relations"];
        if i == 3 || i == 7 {
            assert_eq!(r["scope"], "validated_composition", "stage {i} {r}");
            assert_eq!(r["transferred"], i == 7);
            let (_, truth) = replay(i == 3, if i == 3 { 19 } else { 15 }, 1, false);
            assert_eq!(r["suggestions"][0]["candidate"], truth);
        } else {
            assert!(r["suggestions"][0].is_null(), "stage {i} {r}");
        }
        let call = json!({"name":"workspace_read","args":args,"result":out});
        autonomy::record_bound(&stage, &[call], epoch, &before).unwrap();
        return;
    }
    let root = std::env::temp_dir().join(hex_bytes(&random_bytes(16)));
    let work = root.join("work");
    std::fs::create_dir_all(&work).unwrap();
    for (i, (n, h)) in [
        (16, 2),
        (18, 1),
        (19, 0),
        (19, 1),
        (12, 2),
        (14, 1),
        (15, 0),
        (15, 1),
        (15, 1),
    ]
    .into_iter()
    .enumerate()
    {
        let (event, _) = replay(i < 4, n, h, i == 8);
        let raw = event["result"]["result"]["content"].as_str().unwrap();
        let (name, content) = if i < 4 {
            let mut csv = String::from("current,time,energy\n");
            for r in serde_json::from_str::<Vec<Value>>(raw).unwrap() {
                csv.push_str(&format!(
                    "{},{},{}\n",
                    r["current"],
                    r["time"],
                    r["energy"]
                        .as_i64()
                        .map(|v| v.to_string())
                        .unwrap_or_default()
                ));
            }
            ("lab.csv", csv)
        } else {
            ("sales.json", raw.to_owned())
        };
        std::fs::write(work.join(name), &content).unwrap();
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                if program {
                    "simbion::continual::continuity::tests::validation::program_after_restart"
                } else {
                    "simbion::continual::continuity::tests::validation::transfer_after_restart"
                },
                "--nocapture",
            ])
            .env("DAMAR_WORKSPACE", &work)
            .env("DAMAR_RUST_DATA_DIR", root.join("profile"))
            .env(flag, i.to_string())
            .current_dir(&work)
            .output()
            .unwrap();
        assert!(
            output.status.success() && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
            "stage {i} {}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(std::fs::read_to_string(work.join(name)).unwrap(), content);
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn invented_operation_transfer() {
    for seed in 1..=12 {
        let warm = db();
        let cold = db();
        for stage in 0..=2 {
            let n = if stage == 0 { 22 } else { 20 };
            for (i, count, h) in [
                (1, n, 2),
                (2, n + 2, 1),
                (3, n + 3, 0),
                (4, n + 3, 1),
                (5, n + 3, 1),
            ] {
                let mut rows = vec![];
                let mut rng = 991991u64 * seed + stage;
                let mut draw = || {
                    rng = rng
                        .wrapping_mul(6364136223846793005)
                        .wrapping_add(1442695040888963407);
                    ((rng >> 32) % 61) as i64 - 30
                };
                let mut truth = 0;
                for j in 0..count + h {
                    // Include cancellation and both signs in every training
                    // prefix. On a one-sided sample a shorter affine correction
                    // can be indistinguishable from the outer absolute value.
                    let random = (draw(), draw(), draw());
                    let k = seed as i64 + stage as i64 + 5;
                    let (x, y, z) = match j {
                        0 => (k, k, k),
                        1 => (1, k, 0),
                        2 => (-k, -k, -k),
                        _ => random,
                    };
                    let base = match seed % 4 {
                        0 => (x * y - z).abs() * x,
                        1 => (x + y - z).abs() * y,
                        2 => ((x - y).abs() * z - x).abs(),
                        _ => ((y - z).abs() + x).abs_diff(z) as i64,
                    };
                    let projected = (base - y).abs();
                    truth = match stage {
                        0 => base * 3 + z - 12,
                        1 => projected * 7 - x + 85,
                        _ => projected * z - 2 * y + 37,
                    };
                    let label = (j < count).then_some(truth + i64::from(i == 5 && j == count - 1));
                    rows.push(match stage {
                        0 => json!({"gain":x,"signal":y,"offset":z,"result":label}),
                        1 => json!({"units":x,"cost":y,"credit":z,"balance":label}),
                        _ => json!({"width":x,"height":y,"pixels":z,"score":label}),
                    });
                }
                let mut event = observation(json!(rows), false);
                event["args"]["path"] = json!(format!("task-{stage}.json"));
                let time = stage * 10 + i;
                if stage > 0 {
                    let control = step(&cold, time, event.clone());
                    assert!(control["suggestions"][0].is_null());
                }
                if stage == 0 && i == 5 {
                    continue;
                }
                let r = step(&warm, time, event);
                if i == 4 {
                    assert_eq!(
                        r["suggestions"][0]["candidate"], truth,
                        "seed {seed} stage {stage} {r}"
                    );
                    assert_eq!(r["transferred"], stage != 0);
                    assert_eq!(
                        r["features"][0]["expression"]["steps"]
                            .as_array()
                            .unwrap()
                            .len(),
                        stage as usize + 3,
                        "seed {seed} stage {stage} {r}"
                    );
                } else {
                    assert!(r["suggestions"][0].is_null());
                }
            }
        }
    }
    println!("12 donors, 24 deeper transfers, 24 cold abstentions, 24 drift abstentions");
}

#[test]
fn disagreement_probe() {
    let db = db();
    let mut rows = vec![];
    for i in 0i64..22 {
        let (x, y, z) = if i < 12 {
            (i - 5, i * i - 9, i * i - 9)
        } else {
            (if i % 2 == 0 { 1 } else { -1 }, i - 9, i * i - 301)
        };
        rows.push(json!({"x":x,"y":y,"z":z,"out":(x*y-z).abs()}));
    }
    rows.push(json!({"x":4,"y":7,"z":3,"out":null}));
    let r = step(&db, 1, observation(json!(rows), false));
    assert!(r["suggestions"][0].is_null());
    let info = read(&db, 1).unwrap();
    assert_eq!(
        info["agenda"][0]["objective"], "distinguish_programs",
        "{info}"
    );
    assert_eq!(info["agenda"][0]["row"], 22);
    assert_eq!(info["agenda"][0]["dispatch"], false);
    rows[22]["out"] = json!(25);
    // Move the discriminating point past the veto boundary and wait for
    // three independent new labels after the ambiguity disappears.
    for (time, count, holes) in [(2, 27, 2), (3, 29, 1), (4, 30, 0), (5, 30, 1)] {
        let mut next = rows.clone();
        let mut truth = 0;
        for i in 23i64..count + holes {
            let (x, y, z) = (i - 11, i - 27, i + 2);
            truth = (x * y - z).abs();
            next.push(json!({"x":x,"y":y,"z":z,"out":(i<count).then_some(truth)}));
        }
        let r = step(&db, time, observation(json!(next), false));
        if time == 5 {
            assert_eq!(r["suggestions"][0]["candidate"], truth, "{r}");
        } else {
            assert!(r["suggestions"][0].is_null());
        }
    }
}

#[test]
fn durations_to_file_sizes() {
    use std::time::Duration;
    // Sizes are measured from the checkout. No filenames or source bytes
    // enter the learner. Score on a concatenation read independently.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/continual");
    let mut files = std::fs::read_dir(dir)
        .unwrap()
        .map(|f| f.unwrap().path())
        .filter(|p| p.extension().is_some_and(|s| s == "rs"))
        .collect::<Vec<_>>();
    files.sort();
    let mut measured = vec![];
    let mut seen = BTreeSet::new();
    for i in 0..files.len() {
        let a = &files[i];
        let b = &files[(i * 7 + 3) % files.len()];
        let c = &files[(i * 13 + 11) % files.len()];
        let (x, y, z) = (
            a.metadata().unwrap().len(),
            b.metadata().unwrap().len(),
            c.metadata().unwrap().len(),
        );
        if !seen.insert((x, y, z)) {
            continue;
        }
        let mut bytes = std::fs::read(a).unwrap();
        bytes.extend(std::fs::read(b).unwrap());
        measured.push((
            x,
            y,
            z,
            bytes.len().abs_diff(std::fs::read(c).unwrap().len()),
        ));
    }
    // Alternate both directions to avoid an affine-only training prefix.
    let (mut larger, mut smaller): (Vec<_>, Vec<_>) =
        measured.into_iter().partition(|(x, y, z, _)| x + y > *z);
    let mut data = vec![];
    while !larger.is_empty() || !smaller.is_empty() {
        if let Some(r) = larger.pop() {
            data.push(r)
        }
        if let Some(r) = smaller.pop() {
            data.push(r)
        }
    }
    let warm = db();
    let cold = db();
    for phase in 0..=1 {
        let n = if phase == 0 { 21 } else { 13 };
        for (i, count, h) in [
            (1, n, 2),
            (2, n + 2, 1),
            (3, n + 3, 0),
            (4, n + 3, if phase == 0 { 1 } else { 12 }),
        ] {
            let mut rows = vec![];
            for j in 0..count + h {
                if phase == 0 {
                    let start = Duration::from_secs((j as u64 * 43 + 12) % 101);
                    let elapsed = Duration::from_secs((j as u64 * 19 + 3) % 73);
                    let deadline = Duration::from_secs((j as u64 * 77 + 109) % 141);
                    let error = (start + elapsed).abs_diff(deadline).as_secs();
                    rows.push(json!({"start":start.as_secs(),"elapsed":elapsed.as_secs(),"deadline":deadline.as_secs(),"error":(j<count).then_some(error)}));
                } else {
                    let (x, y, z, d) = data[j];
                    rows.push(json!({"a":x,"b":y,"reference":z,"bytes":(j<count).then_some(d)}));
                }
            }
            let mut event = observation(json!(rows), false);
            event["args"]["path"] = json!(if phase == 0 {
                "schedule.json"
            } else {
                "sizes.json"
            });
            let time = phase * 10 + i;
            if phase == 1 {
                assert!(step(&cold, time, event.clone())["suggestions"][0].is_null());
            }
            let result = step(&warm, time, event);
            if i == 4 && phase == 1 {
                assert_eq!(result["transferred"], true, "{result}");
                for k in 0..h {
                    assert_eq!(result["suggestions"][k]["candidate"], data[count + k].3);
                }
                println!(
                    "duration to file-size discrepancy: 12/12 observed byte gaps, cold abstained"
                );
            }
        }
    }
}

// Generate the answer outside the learner and score every cell, including
// general chains that cannot be represented at the available depth.
#[test]
#[ignore = "100 randomized compositions, paired comparison across three profiles"]
fn randomized_programs() {
    benchmark(false);
}

#[test]
#[ignore = "paired future targets, frozen versus updating memory"]
fn strategy_benchmark() {
    benchmark(true);
}

fn benchmark(follow: bool) {
    // Skipped rows are not wrong guesses and cannot shift the answer key.
    fn score_rows(r: &Value, start: usize, truth: &[i64]) -> (usize, usize, usize) {
        let mut seen = BTreeSet::new();
        let mut hits = 0;
        for s in r["suggestions"].as_array().into_iter().flatten() {
            let index = (s["row"].as_u64().unwrap() as usize)
                .checked_sub(start)
                .unwrap();
            assert!(seen.insert(index));
            hits += usize::from(s["candidate"] == truth[index]);
        }
        let class = if hits == truth.len() {
            0
        } else if hits == seen.len() {
            1
        } else {
            2
        };
        (class, hits, seen.len())
    }
    let seed = std::env::var("DAMAR_BENCH_SEED")
        .ok()
        .map(|s| s.parse::<u64>().unwrap())
        .unwrap_or(73190462);
    let mut state = seed;
    let mut next = |n: u64| {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
        (state >> 32) % n
    };
    let mut summary = [[0usize; 4]; 3];
    let mut paired = [[0usize; 3]; 3];
    let mut cells = [0usize; 2];
    let mut answered = [0usize; 2];
    let mut retries = [0usize; 3];
    let mut distinct = BTreeSet::new();
    for index in 0..100 {
        let mut code = vec![];
        for j in 0..5 {
            code.push((
                if j == 2 || j == 4 {
                    1 + next(2)
                } else {
                    next(3)
                },
                next(3) as usize,
            ));
        }
        distinct.insert(code.clone());
        let mut hints = BTreeSet::new();
        for trial in 0..3 {
            let mut memory = repair::Trial::default();
            let key = if trial == 0 { "a" } else { "b" };
            let mut rows = vec![];
            let mut truth = vec![];

            // Regenerate one target set, identical for experienced and cold trials.
            let mut local = if trial == 0 {
                next(100000)
            } else {
                (index + 1) as u64 * 12345
            };
            while rows.len() < 54 {
                let x: [i64; 3] = std::array::from_fn(|_| {
                    local = local
                        .wrapping_mul(2862933555777941757)
                        .wrapping_add(3037000493);
                    ((local >> 32) % 91) as i64 - 45
                });
                let mut a = x[0];
                for &(kind, idx) in &code[..if trial == 0 { 3 } else { 5 }] {
                    a = match kind {
                        0 => a + x[idx],
                        1 => (a - x[idx]).abs(),
                        _ => a * x[idx],
                    };
                }
                truth.push(if trial == 0 {
                    a * 7 + x[1] + 11
                } else {
                    a * (-3) + 2 * x[2] - 31
                });
                rows.push(if trial == 0 {
                    json!({"a":x[0],"b":x[1],"c":x[2]})
                } else {
                    json!({"cost":x[1],"rate":x[2],"units":x[0]})
                });
            }
            for (at, n, h) in [(1, 24, 2), (2, 26, 1), (3, 27, 0), (4, 27, 12)] {
                let mut data = rows[..n + h].to_vec();
                for (j, r) in data.iter_mut().enumerate() {
                    r["out"] = json!((j < n).then_some(truth[j]))
                }
                let raw = json!(data).to_string();
                let obs = json!({"content":raw,"truncated":false,"sha256":hash(raw.as_bytes())});
                if at == 4 {
                    let approved = memory.status().unwrap_or(Value::Null);
                    let result = repair::restore(key, &obs, &approved).unwrap_or(Value::Null);
                    if trial == 0 {
                        let prior =
                            json!({"core_v8":{"mind":{"continuity":{"repairs":{"a":approved}}}}});
                        hints = synthesis::library(&prior, "b");
                    }
                    let (class, count, _) = score_rows(&result, n, &truth[n..n + h]);
                    summary[trial][class] += 1;
                    summary[trial][3] += count;
                    if follow && trial == 1 {
                        // Both policies receive identical future rows 42..54.
                        // Only the updating arm can see outcomes 27..42.
                        let make = |known: usize, start: usize, holes: usize| {
                            let mut data = rows[..known].to_vec();
                            for (j, r) in data.iter_mut().enumerate() {
                                r["out"] = json!(truth[j]);
                            }
                            for r in &rows[start..start + holes] {
                                let mut r = r.clone();
                                r["out"] = Value::Null;
                                data.push(r);
                            }
                            let raw = json!(data).to_string();
                            json!({"content":raw,"truncated":false,"sha256":hash(raw.as_bytes())})
                        };
                        let score = |n, model: &Value| {
                            let r = repair::restore(key, &make(n, 42, 12), model)
                                .unwrap_or(Value::Null);
                            score_rows(&r, n, &truth[42..54])
                        };
                        let (f, fc, fa) = score(27, &approved);
                        for (turn, k, h) in [(4, 27, 12), (5, 39, 2), (6, 41, 1), (7, 42, 0)] {
                            let observation = make(k, k, h);
                            memory.learn(key, &observation, &turn.to_string(), hints.clone());
                            memory = serde_json::from_slice(&serde_json::to_vec(&memory).unwrap())
                                .unwrap();
                        }
                        let updated = memory.status().unwrap_or(Value::Null);
                        let (a, ac, aa) = score(42, &updated);
                        answered[0] += fa;
                        answered[1] += aa;
                        cells[0] += fc;
                        cells[1] += ac;
                        paired[f][a] += 1;
                        if updated["strategy"]["depth"].as_u64().unwrap_or_default() > 0 {
                            retries[a] += 1;
                        }
                    }
                } else {
                    memory.learn(
                        key,
                        &obs,
                        &at.to_string(),
                        if trial == 1 {
                            hints.clone()
                        } else {
                            BTreeSet::new()
                        },
                    );
                }
            }
        }
    }
    println!(
        "{}",
        json!({"unique_chains":distinct.len(),"seed":seed,"columns":["all12","abstained","any_wrong","correct_cells"],"donor":summary[0],"transfer":summary[1],"cold":summary[2]})
    );

    if follow {
        println!(
            "{}",
            json!({"seed":seed,"frozen_to_adaptive":paired,"correct_cells":cells,"answered":answered,"expanded":retries})
        );
        assert_eq!(paired.iter().flatten().sum::<usize>(), 100);
    }
    assert!(summary[1][0] > summary[2][0]);
    assert!(summary.iter().all(|r| r[0] + r[1] + r[2] == 100));
}

#[test]
fn learned_sampling_policy_transfers_without_formula() {
    let warm = db();
    let cold = db();
    let make = |source: bool, count: i64, h: i64, drift: bool| {
        let mut rows = vec![];
        let mut expected = 0;
        for i in 0..count + h {
            // The initial segment alone cannot separate the roles.
            let x = i - 8;
            let y = if i < 16 {
                2 * x
            } else {
                (i * i + 5 * i + 8) % 31
            };
            expected = if source {
                5 * x - 7 * y + 4
            } else {
                x * y - 2 * x + 31
            };
            let label = (i < count).then_some(expected + i64::from(drift && i == count - 1));
            rows.push(if source {
                json!({"height":x,"width":y,"area":label})
            } else {
                json!({"duration":x,"load":y,"charge":label})
            });
        }
        let mut call = observation(json!(rows), false);
        call["args"]["path"] = json!(if source {
            "dimensions.json"
        } else {
            "meter.json"
        });
        (call, expected)
    };
    for (t, n, h) in [
        (1, 27, 2),
        (2, 27, 2),
        (3, 28, 2),
        (4, 30, 1),
        (5, 31, 0),
        (6, 31, 1),
    ] {
        let (call, y) = make(true, n, h, false);
        let r = step(&warm, t, call);
        if t == 6 {
            assert_eq!(r["suggestions"][0]["candidate"], y, "{r}");
        } else {
            assert!(r["suggestions"][0].is_null());
        }
    }
    let state = frame(&warm, 7);
    assert!(synthesis::library(&state, "unrelated").is_empty());
    assert!(repair::prefer_diversity(&state, "unrelated"));
    for (t, n, h) in [(7, 27, 2), (8, 29, 1), (9, 30, 0), (10, 30, 1)] {
        let (call, y) = make(false, n, h, false);
        let control = step(&cold, t, call.clone());
        let r = step(&warm, t, call);
        assert!(control["suggestions"][0].is_null());
        if t == 10 {
            assert_eq!(r["suggestions"][0]["candidate"], y, "{r}");
        } else {
            assert!(r["suggestions"][0].is_null());
        }
    }
    let (call, _) = make(true, 31, 1, true);
    assert!(step(&warm, 11, call)["suggestions"][0].is_null());
    assert!(!repair::prefer_diversity(&frame(&warm, 12), "unrelated"));
}

#[test]
fn deep_strategy_needs_new_evidence_and_survives_reload() {
    let mut trial = repair::Trial::default();
    for (time, n, h) in [
        (1, 28, 2),
        (2, 28, 2),
        (3, 29, 2),
        (4, 31, 1),
        (5, 32, 0),
        (6, 32, 1),
        (7, 32, 1),
    ] {
        let mut rows = vec![];
        let mut answer = 0;
        let mut rng = 901u64;
        for i in 0..n + h {
            let mut draw = || {
                rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1);
                ((rng >> 32) % 41) as i64 - 20
            };
            let (x, y, z) = (draw(), draw(), draw());
            answer = ((x * y - z).abs() * x - y).abs() * z + 4 * y - 21;
            rows.push(json!({"x":x,"y":y,"z":z,"out":(i<n).then_some(answer+i64::from(time==7 && i==n-1))}));
        }
        let event = observation(json!(rows), false);
        let data = &event["result"]["result"];
        let status = trial.status().unwrap_or(Value::Null);
        let r = repair::restore("k", data, &status);
        if time == 6 {
            assert_eq!(status["strategy"]["depth"], 5, "{status}");
            assert_eq!(status["strategy"]["searches"], 1);
            assert_eq!(r.unwrap()["suggestions"][0]["candidate"], answer);
        } else {
            assert!(r.is_none());
        }
        trial.advance("k", data, &time.to_string());
        let raw = serde_json::to_string(&trial).unwrap();
        assert!(!raw.contains("out"));
        trial = serde_json::from_str(&raw).unwrap();
        if time <= 2 || time == 7 {
            assert!(trial.status().is_none());
        }
    }
}

#[test]
fn competing_explanations_only_veto_disputed_rows() {
    let mut trial = repair::Trial::default();
    for (turn, n, h) in [(1, 29, 2), (2, 31, 1), (3, 32, 0), (4, 32, 2)] {
        let mut records = vec![];
        for i in 0i64..n + h {
            let (x, y, z) = match i {
                32 => (-17, 19, 3),
                33 => (17, 19, 3),
                _ => (i + 1, (13 * i + 9) % 23 + 1, (7 * i + 4) % 31 + 1),
            };
            records.push(json!({"x":x,"y":y,"z":z,"out":(i<n).then_some(x*y+z)}));
        }
        let e = observation(json!(records), false);
        let data = &e["result"]["result"];
        if turn == 4 {
            let r = repair::restore("a", data, &trial.status().unwrap()).unwrap();
            assert_eq!(r["disputed_rows"], json!([32]), "{r}");
            assert_eq!(r["suggestions"][0]["row"], 33);
            assert_eq!(r["suggestions"][0]["candidate"], 326);
        } else {
            trial.advance("a", data, &turn.to_string());
        }
    }
}

#[test]
fn veto_is_not_a_search_signal() {
    let mut trial = repair::Trial::default();
    for n in [28i64, 31, 35] {
        let mut records = vec![];
        for i in 0..=n {
            let (x, y) = (i, (i * i + 17) % 23);
            records.push(json!({"x":x,"y":y,"out":(i<n).then_some(2*x+y+i64::from(i==n-1))}));
        }
        let e = observation(json!(records), false);
        trial.advance("a", &e["result"]["result"], &n.to_string());
        let saved = serde_json::to_value(&trial).unwrap();
        assert_eq!(saved["strategy"]["failed"], 0);
        assert_eq!(saved["strategy"]["searches"], 0);
        assert!(trial.status().is_none());
    }
}

#[test]
fn change_point_needs_intact_past_and_fresh_confirmations() {
    for corrupt in [false, true] {
        let db = db();
        for (turn, n, h) in [
            (1, 24, 2),
            (2, 26, 1),
            (3, 27, 0),
            (4, 27, 12),
            (5, 39, 2),
            (6, 41, 1),
            (7, 42, 0),
            (8, 42, 1),
            (9, 42, 1),
        ] {
            let mut rows = vec![];
            let mut truth = 0;
            for i in 0i64..n + h {
                let x = i - 20;
                let y = (i * i + 7 * i + 8) % 37 - 13;
                truth = if i < 27 {
                    3 * x - 5 * y + 13
                } else {
                    7 * x + 4 * y - 191
                };
                let tamper = i == 1 && ((turn >= 5 && corrupt) || turn == 9);
                rows.push(json!({"x":x,"y":y,"out":(i<n).then_some(truth+i64::from(tamper))}));
            }
            let r = step(&db, turn, observation(json!(rows), false));
            if turn == 4 {
                assert!(!r["suggestions"][0].is_null());
            } else if turn == 8 && !corrupt {
                assert_eq!(r["suggestions"][0]["row"], 42, "{r}");
                assert_eq!(r["suggestions"][0]["candidate"], truth);
            } else {
                assert!(r["suggestions"][0].is_null(), "turn {turn} {r}");
            }
            if turn == 5 {
                let state = read(&db, turn).unwrap();
                assert_eq!(state["blocked"].as_array().unwrap().len(), 1);
                if !corrupt {
                    let trial = state["repairs"]
                        .as_object()
                        .unwrap()
                        .values()
                        .next()
                        .unwrap();
                    assert_eq!(trial["confirmed"], 0);
                    assert_eq!(trial["ready"], false);
                }
            }
        }
    }
}

#[test]
fn streaming_change_suspends_old_rule_before_learning_replacement() {
    let db = db();
    for count in 23i64..=41 {
        let mut records = vec![];
        let mut answer = 0;
        for i in 0..=count {
            let y = (i * i - 4 * i) % 31;
            answer = if i < 27 {
                5 * i - 2 * y
            } else {
                3 * i + y + 600
            };
            records.push(json!({"a":i,"b":y,"z":(i<count).then_some(answer)}));
        }
        let now = count as u64;
        let r = step(&db, now, observation(json!(records), false));
        if count == 27 {
            assert!(!r["suggestions"][0].is_null());
        } else if count == 41 {
            assert_eq!(r["suggestions"][0]["candidate"], answer, "{r}");
        } else {
            assert!(r["suggestions"][0].is_null(), "n={count} {r}");
        }
        if (28..37).contains(&count) {
            assert!(read(&db, now).unwrap()["repairs"]
                .as_object()
                .unwrap()
                .is_empty());
        }
    }
}

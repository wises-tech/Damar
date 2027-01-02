# Reproduksi eksperimen V15

## Pustaka dan CLI

Jalankan dari akar repositori dengan PowerShell dan dependensi Cargo lokal. Pastikan build yang dibandingkan dapat diidentifikasi dengan hash. Direktori target selain bawaan memerlukan penyesuaian jalur biner.

```powershell
$env:DAMAR_RUST_ROOT = (Get-Location).Path
$tc = '+stable-x86_64-pc-windows-msvc'
$test = @('test','--offline','--locked','--manifest-path','rust/Cargo.toml','-p','damar-core','--lib')
cargo $tc @test -- --test-threads=2
cargo $tc @test 'continuity::' -- --nocapture --test-threads=2
cargo $tc @test unattended_two_intervals -- --ignored --nocapture
foreach ($seed in 95210643,20133390) {
    $env:DAMAR_BENCH_SEED = "$seed"
    cargo $tc @test strategy_benchmark -- --ignored --nocapture
}
cargo $tc build --offline --locked --manifest-path rust/Cargo.toml -p damar --bin damar
$exe = 'rust/target/debug/damar.exe'
python -B scripts/simbion/profile_vision.py $exe --previous rust/target/v10-generalize/damar.exe --design rust/functional-v5/design.json > rust/target/v15-vision.json
python -B scripts/simbion/cognitive_profile.py $exe --vision rust/target/v15-vision.json
python -B scripts/simbion/check_v12.py $exe
```

Profil visual memerlukan biner lokal V10 yang dipakai sebagai pembanding.

## Percobaan terisolasi

Setiap pelaksana mengompilasi salinan tiga modul yang sama dengan pustaka. Gunakan dua direktori Cargo sementara di luar repositori. Masing-masing memerlukan `src/repair.rs`, `src/synthesis.rs`, dan `src/strategy.rs` dari `rust/crates/damar-core/src/continual/continuity`. Simpan manifes berikut sebagai `Cargo.toml`. Ubah nama paket menjadi `stress15` untuk direktori kedua. Pilih blok main.rs yang sesuai. Pelaksana ini menguji pemrosesan JSON dalam memori. SQLite, tiket, pembaca CSV dan proses CLI diuji terpisah di pustaka.

```toml
[package]
name="adaptive15"
version="0.1.0"
edition="2021"
[dependencies]
serde={version="1",features=["derive"]}
serde_json="1"
sha2="0.11"
```

Tiap percobaan membaca `DAMAR_BENCH_SEED` dan mencetak dua baris JSON. Jalankan `cargo +stable-x86_64-pc-windows-msvc run --release --offline` per seed dari direktori sementara yang sesuai. Daftar seed per kelompok tersimpan dalam [experiments.json](experiments.json). Tiga kelompok pertama menggunakan adaptive15. Untuk stress15 gunakan `STRESS_MODE=unseen` bagi kelompok varied, `shift` bagi perubahan konstanta dan `unavailable` bagi pembagian bulat.

Baris pertama mencatat putaran awal. Kolom `abstained` menghitung kasus yang tidak lengkap tanpa kesalahan. Baris kedua mencatat hasil 12 baris masa depan. Matriks memakai baris untuk profil beku dan kolom untuk profil yang menerima 15 label tambahan. Urutan kelas untuk kedua sumbu adalah lengkap, tidak lengkap tanpa kesalahan, lalu mengandung kesalahan. Vektor `answered` dan `correct_cells` masing-masing berurutan beku dan diperbarui.

Untuk kontrol data sama, gunakan dua salinan tambahan di direktori sementara. Pada salinan repair.rs saja, cari `let proposal = match table.select` lalu ubah satu cabang berikut

```rust
None => {
    self.strategy
        .retry(key, &rows, turn, &mut self.probe, &hints, prefer_diversity)
}
```

menjadi `None => None,`. Jalankan lagi empat kelompok utama dengan seed identik dan periksa bahwa `expanded` selalu nol. Empat puluh pasang hasil disimpan di [ablation.json](ablation.json). Perubahan kontrol ini hanya untuk pengujian terisolasi.

## adaptive15 · src/main.rs

```rust

#![allow(dead_code)]
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
type Fallible<T> = Result<T, serde_json::Error>;
type Ticket = Value;
fn hash(b: &[u8]) -> String {
    Sha256::digest(b)
        .iter()
        .map(|v| format!("{v:02x}"))
        .collect()
}
fn fingerprint(key: &str, v: &Value) -> String {
    hash(json!([key, v]).to_string().as_bytes())
}
mod dnoi {
    pub fn csv_rows(_: &[u8]) -> Option<Vec<serde_json::Value>> {
        None
    }
}
mod repair;
mod synthesis;
impl repair::Trial {fn learn(&mut self,key:&str,r:&Value,turn:&str,h:BTreeSet<synthesis::Basis>){self.observe(key,r,turn,h,false)}} fn main(){benchmark(true)}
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
```

## stress15 · src/main.rs

```rust
#![allow(dead_code)]
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
type Fallible<T> = Result<T, serde_json::Error>;
type Ticket = Value;
fn hash(b: &[u8]) -> String {
    Sha256::digest(b)
        .iter()
        .map(|v| format!("{v:02x}"))
        .collect()
}
fn fingerprint(key: &str, v: &Value) -> String {
    hash(json!([key, v]).to_string().as_bytes())
}
mod dnoi {
    pub fn csv_rows(_: &[u8]) -> Option<Vec<serde_json::Value>> {
        None
    }
}
mod repair;
mod synthesis;
impl repair::Trial {
    fn learn(&mut self, key: &str, r: &Value, turn: &str, h: BTreeSet<synthesis::Basis>) {
        self.observe(key, r, turn, h, false)
    }
}
fn main() {
    benchmark(true)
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
    let mode = std::env::var("STRESS_MODE").unwrap();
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
                (index + 1) as u64 * 12345 + seed * 7919
            };
            while rows.len() < 54 {
                let x: [i64; 3] = std::array::from_fn(|_| {
                    local = local
                        .wrapping_mul(2862933555777941757)
                        .wrapping_add(3037000493);
                    ((local >> 32) % 147) as i64 - 68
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
                    match mode.as_str() {
                        "unseen" => {
                            a * (-2 - index as i64 % 7)
                                + (seed as i64 % 13 + 1) * x[2]
                                + index as i64
                                - 66
                        }
                        "unavailable" => (x[0] * x[1] - x[2]).div_euclid(7),
                        "shift" => {
                            3 * x[0] - 5 * x[1] + 4 * x[2] + if rows.len() >= 27 { 191 } else { 13 }
                        }
                        _ => panic!("invalid test"),
                    }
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
    if mode == "unseen" {
        assert!(summary[1][0] > summary[2][0]);
    } else {
        assert_eq!(summary[1][2], summary[2][2]);
    }
    assert!(summary.iter().all(|r| r[0] + r[1] + r[2] == 100));
}
```

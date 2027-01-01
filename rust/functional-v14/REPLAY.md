# Pengamatan tambahan setelah prediksi

Pengujian terpisah ini hanya menggunakan tabel JSON di memori. Dua modul produksi disalin tanpa perubahan. Pemuatan CSV, tiket, SQLite dan CLI tidak diuji di sini. Hasil ronde pertama diperiksa terhadap semua sepuluh hasil tes di damar-core sebelum menyimpan matriks transisi.

Buat direktori sementara di luar repositori. Salin repair.rs dan synthesis.rs dari rust/crates/damar-core/src/continual/continuity ke src di direktori sementara. Simpan dua blok berikut di Cargo.toml dan src/main.rs. Jalankan cargo run --release --offline dari direktori sementara.

```toml
[package]
name="holdout14"
version="0.1.0"
edition="2021"
[dependencies]
serde={version="1",features=["derive"]}
serde_json="1"
sha2="0.11"
```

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
fn main() {
    for seed in [
        95210643, 41893371, 32701181, 90534437, 61105472, 23189265, 81494639, 12098631, 76921102,
        37115228,
    ] {
        let mut state: u64 = seed;
        let mut changes = [[0usize; 3]; 3];
        let mut next = |n: u64| {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
            (state >> 32) % n
        };
        let mut summary = [[0usize; 4]; 3];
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
                let mut first = 0;
                for (at, n, h) in [
                    (1, 24, 2),
                    (2, 26, 1),
                    (3, 27, 0),
                    (4, 27, 12),
                    (5, 39, 2),
                    (6, 41, 1),
                    (7, 42, 0),
                    (8, 42, 12),
                ] {
                    if at > 4 && trial != 1 {
                        break;
                    }
                    let mut data = rows[..n + h].to_vec();
                    for (j, r) in data.iter_mut().enumerate() {
                        r["out"] = json!((j < n).then_some(truth[j]))
                    }
                    let raw = json!(data).to_string();
                    let obs =
                        json!({"content":raw,"truncated":false,"sha256":hash(raw.as_bytes())});
                    if at == 4 || at == 8 {
                        let approved = memory.status().unwrap_or(Value::Null);
                        let result = repair::restore(key, &obs, &approved).unwrap_or(Value::Null);
                        if trial == 0 {
                            let prior = json!({"core_v8":{"mind":{"continuity":{"repairs":{"a":approved}}}}});
                            hints = synthesis::library(&prior, "b");
                        }
                        let count = (0..h)
                            .filter(|&i| result["suggestions"][i]["candidate"] == truth[n + i])
                            .count();
                        let class = if count == h {
                            0
                        } else if result["suggestions"][0].is_null() {
                            1
                        } else {
                            2
                        };
                        if at == 8 {
                            changes[first][class] += 1;
                            break;
                        }
                        first = class;
                        summary[trial][class] += 1;
                        summary[trial][3] += count;
                    }
                    if at != 8 {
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
            json!({"unique_chains":distinct.len(),"seed":seed,"transitions":changes,"columns":["all12","abstained","any_wrong","correct_cells"],"donor":summary[0],"transfer":summary[1],"cold":summary[2]})
        );
    }
}

```

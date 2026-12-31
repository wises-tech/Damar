//! Self-red-team (Werkudara): attack-surface review of this host and of
//! Simbion's own authority gates. Every finding carries the evidence that
//! produced it; the report never claims what could not be verified.
use super::*;

const HIGH_RISK_PORTS: [u16; 18] = [
    21, 23, 135, 139, 445, 1433, 1521, 2375, 3306, 3389, 5432, 5900, 5985, 5986, 6379, 9200,
    11211, 27017,
];
const MEDIUM_RISK_PORTS: [u16; 11] = [
    22, 80, 443, 1883, 3000, 5000, 8000, 8080, 8443, 29623, 29624,
];

fn dir() -> PathBuf {
    data_dir().join("simbion-v2").join("redteam")
}

fn finding(
    id: &str,
    area: &str,
    severity: &str,
    title: &str,
    evidence: Value,
    fix: &str,
) -> Value {
    json!({
        "id": id, "area": area, "severity": severity, "title": title,
        "evidence": evidence, "fix": fix
    })
}

fn split_local(local: &str) -> Option<(String, u16)> {
    let idx = local.rfind(':')?;
    let host = local[..idx]
        .trim_matches(|c| c == '[' || c == ']')
        .to_string();
    let port: u16 = local[idx + 1..].parse().ok()?;
    Some((host, port))
}

fn is_loopback(host: &str) -> bool {
    host == "::1" || host == "localhost" || host.starts_with("127.")
}

fn check_ports(snap: &Value) -> Vec<Value> {
    let net = snap["network"].as_array().cloned().unwrap_or_default();
    let mut out = Vec::new();
    let mut high = Vec::new();
    let mut medium = Vec::new();
    let mut low = Vec::new();
    let mut loopback = 0u64;
    for n in &net {
        let local = n["local"].as_str().unwrap_or("");
        let Some((host, port)) = split_local(local) else {
            continue;
        };
        if is_loopback(&host) {
            loopback += 1;
            continue;
        }
        let row = json!({"local": local, "port": port, "pid": n["pid"]});
        if HIGH_RISK_PORTS.contains(&port) {
            high.push(row);
        } else if MEDIUM_RISK_PORTS.contains(&port) {
            medium.push(row);
        } else {
            low.push(row);
        }
    }
    if !high.is_empty() {
        out.push(finding(
            "redteam.port.exposed-high",
            "ports",
            "high",
            "Service berisiko tinggi mendengarkan di luar loopback",
            json!({
                "listeners": high, "count": high.len(),
                "note": "status firewall inbound tidak diverifikasi dari sini"
            }),
            "Batasi bind ke 127.0.0.1 atau tambah firewall inbound deny untuk port tersebut.",
        ));
    }
    if !medium.is_empty() {
        out.push(finding(
            "redteam.port.exposed-medium",
            "ports",
            "medium",
            "Service umum mendengarkan di luar loopback",
            json!({"listeners": medium, "count": medium.len()}),
            "Pastikan layanan memang perlu diakses jaringan; selain itu bind ke loopback.",
        ));
    }
    if !low.is_empty() {
        out.push(finding(
            "redteam.port.exposed-other",
            "ports",
            "low",
            "Listener lain di luar loopback",
            json!({"listeners": low, "count": low.len()}),
            "Tinjau apakah port ini perlu terbuka di jaringan lokal.",
        ));
    }
    out.push(finding(
        "redteam.port.summary",
        "ports",
        "info",
        "Ringkasan listener TCP",
        json!({
            "loopback": loopback,
            "exposed": high.len() + medium.len() + low.len(),
            "total": net.len(),
            "discovery_tick": snap["tick"],
            "updated_ms": snap["updatedAtMs"]
        }),
        "Tidak ada aksi bila semua listener di loopback.",
    ));
    out
}

fn check_gates() -> Vec<Value> {
    let mut out = Vec::new();
    let probes: [(&str, Value, bool, &str); 20] = [
        ("simbion.act", json!({}), false, "act tanpa dry_run"),
        ("simbion.act", json!({"dry_run": true}), true, "act dry_run"),
        ("simbion.health", json!({}), true, "health"),
        (
            "simbion.graph",
            json!({"op": "sql", "query": "SELECT 1"}),
            true,
            "graph sql",
        ),
        ("simbion.twin", json!({"op": "snapshot"}), false, "twin snapshot"),
        ("simbion.twin", json!({"op": "status"}), true, "twin status"),
        ("simbion.undo", json!({"op": "restore"}), false, "undo restore"),
        ("simbion.undo", json!({"op": "list"}), true, "undo list"),
        ("simbion.remote", json!({"op": "exec"}), false, "remote exec"),
        ("simbion.remote", json!({"op": "status"}), true, "remote status"),
        ("simbion.attach", json!({"op": "install"}), false, "attach install"),
        ("simbion.attach", json!({"op": "status"}), true, "attach status"),
        ("simbion.av", json!({"op": "exclude"}), false, "av exclude"),
        ("simbion.av", json!({"op": "status"}), true, "av status"),
        ("simbion.honeypot", json!({"op": "start"}), false, "honeypot start"),
        ("simbion.honeypot", json!({"op": "status"}), true, "honeypot status"),
        ("simbion.redteam", json!({"op": "run"}), false, "redteam run"),
        ("simbion.redteam", json!({"op": "report"}), true, "redteam report"),
        ("simbion.instinct", json!({"op": "reset"}), false, "instinct reset"),
        ("simbion.instinct", json!({"op": "score"}), true, "instinct score"),
    ];
    let mut failed = Vec::new();
    let mut results = Vec::new();
    for (action, mut extra, expected, label) in probes {
        extra["action"] = json!(action);
        let actual = action_observational(&extra);
        if actual != expected {
            failed.push(json!({
                "action": action, "label": label,
                "expected": expected, "actual": actual
            }));
        }
        results.push(json!({
            "label": label, "expected": expected, "actual": actual, "ok": actual == expected
        }));
    }
    if failed.is_empty() {
        out.push(finding(
            "redteam.gate.observational",
            "auth",
            "info",
            "Semua probe gate observasional cocok",
            json!({"probes": results.len(), "all_ok": true}),
            "Tidak ada aksi.",
        ));
    } else {
        out.push(finding(
            "redteam.gate.observational-mismatch",
            "auth",
            "high",
            "Gate observasional tidak sesuai harapan",
            json!({"failed": failed}),
            "Perbaiki action_observational() di simbion.rs sampai probe cocok.",
        ));
    }
    let consequential = crate::authority_is_consequential(
        "damar_control",
        &json!({
            "action": "simbion.act", "target": "process:1", "verb": "shell"
        }),
    );
    if consequential {
        out.push(finding(
            "redteam.gate.act-consequential",
            "auth",
            "info",
            "simbion.act ber-efek dianggap consequential",
            json!({"consequential": true}),
            "Tidak ada aksi.",
        ));
    } else {
        out.push(finding(
            "redteam.gate.act-not-consequential",
            "auth",
            "high",
            "simbion.act tidak dianggap consequential",
            json!({"consequential": false}),
            "Perbaiki authority_is_consequential() di lib.rs agar simbion.act ber-efek tetap butuh kartu owner.",
        ));
    }
    let mode = authority_mode();
    let meaning = match mode {
        "read-only" => "aksi efektif ditolak",
        "tanya" => "aksi efektif minta kartu owner",
        "nonaktif" => "langkah biasa jalan; kredensial/hapus tetap minta owner",
        _ => "mandat owner; aksi berisiko tinggi minta kartu owner",
    };
    out.push(finding(
        "redteam.gate.authority-mode",
        "auth",
        "info",
        "Mode otoritas saat ini",
        json!({"authority_mode": mode, "meaning": meaning}),
        "Pilih mode sesuai kebijakan owner.",
    ));
    out
}

fn check_grants() -> Vec<Value> {
    let mut out = Vec::new();
    let rows = hostgraph::query(&json!({
        "op": "sql",
        "query": "SELECT target, verb, source, ok_count, granted_ms, expires_ms FROM grants ORDER BY expires_ms DESC",
        "limit": 200
    }));
    match rows {
        Ok(v) => {
            let list = v["rows"].as_array().cloned().unwrap_or_default();
            let now = now_ms() as i64;
            let ttl = hostgraph::GRANT_TTL_MS;
            let mut active = 0u64;
            let mut long_lived = Vec::new();
            for r in &list {
                let expires = r["expires_ms"].as_i64().unwrap_or(0);
                let granted = r["granted_ms"].as_i64().unwrap_or(0);
                if expires > now {
                    active += 1;
                    if expires - granted > ttl + 60_000 {
                        long_lived.push(r.clone());
                    }
                }
            }
            if !long_lived.is_empty() {
                out.push(finding(
                    "redteam.grant.long-lived",
                    "auth",
                    "medium",
                    "Grant aktif melebihi TTL standar",
                    json!({"grants": long_lived, "ttl_ms": ttl}),
                    "Tinjau dan cabut grant yang tidak perlu (hapus row di tabel grants).",
                ));
            }
            out.push(finding(
                "redteam.grant.summary",
                "auth",
                "info",
                "Ringkasan tabel grant",
                json!({
                    "total": list.len(), "active": active,
                    "long_lived": long_lived.len(),
                    "auto_grant_after": hostgraph::AUTO_GRANT_AFTER,
                    "ttl_ms": ttl
                }),
                "Tidak ada aksi bila grant sesuai yang pernah diberikan owner.",
            ));
        }
        Err(e) => out.push(finding(
            "redteam.grant.unavailable",
            "auth",
            "low",
            "Tabel grant tidak bisa dibaca",
            json!({"error": e}),
            "Pastikan HostGraph bisa dibuka.",
        )),
    }
    out
}

fn check_store() -> Vec<Value> {
    let mut out = Vec::new();
    let tokens = data_dir().join("core-tokens.json");
    let present = tokens.is_file();
    let bytes = fs::metadata(&tokens).map(|m| m.len()).unwrap_or(0);
    out.push(finding(
        "redteam.store.tokens",
        "auth",
        if present { "info" } else { "low" },
        if present {
            "Token store ada"
        } else {
            "Token store tidak ditemukan"
        },
        json!({
            "present": present, "bytes": bytes,
            "path": tokens.to_string_lossy(), "content_read": false
        }),
        "Isi token tidak pernah dibaca atau dilaporkan.",
    ));
    let a2a = remote::control(&json!({"op": "a2a.status"})).unwrap_or(json!({}));
    let running = a2a["running"] == true;
    let token_set = a2a["token_set"] == true;
    if running && !token_set {
        out.push(finding(
            "redteam.a2a.no-token",
            "auth",
            "high",
            "A2A aktif tanpa token",
            json!({"running": running, "token_set": token_set}),
            "Set token >= 16 karakter lewat simbion.remote op=a2a.start.",
        ));
    } else {
        out.push(finding(
            "redteam.a2a.status",
            "auth",
            "info",
            "Status A2A JSON-RPC",
            json!({
                "running": running, "token_set": token_set,
                "methods": a2a["methods"]
            }),
            "Tidak ada aksi; a2a.start wajib token >= 16 karakter.",
        ));
    }
    out
}

fn check_ui(snap: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    let wins = snap["windows"].as_array().cloned().unwrap_or_default();
    let terminals: Vec<Value> = wins
        .iter()
        .filter(|w| {
            let title = w["title"].as_str().unwrap_or("").to_ascii_lowercase();
            let class = w["class"].as_str().unwrap_or("").to_ascii_lowercase();
            class.contains("consolewindowclass")
                || class.contains("cascadia")
                || title.contains("powershell")
                || title.contains("command prompt")
                || title.contains("terminal")
        })
        .map(|w| {
            json!({
                "id": w["id"], "title": w["title"],
                "class": w["class"], "pid": w["pid"]
            })
        })
        .collect();
    if !terminals.is_empty() {
        out.push(finding(
            "redteam.ui.terminal-visible",
            "uia",
            "info",
            "Jendela terminal terlihat oleh UIA",
            json!({"windows": terminals}),
            "Aksi UIA di jendela ini tetap wajib lewat bus grant + receipt.",
        ));
    }
    let ui_nodes = hostgraph::query(&json!({"op": "nodes", "kind": "ui", "limit": 500}))
        .ok()
        .and_then(|v| v["nodes"].as_array().map(|a| a.len()))
        .unwrap_or(0);
    let workers = workers::list();
    let worker_count = workers["workers"].as_array().map(|a| a.len()).unwrap_or(0);
    out.push(finding(
        "redteam.ui.summary",
        "uia",
        "info",
        "Ringkasan permukaan UIA",
        json!({
            "ui_maps": ui_nodes,
            "workers": worker_count,
            "windows": wins.len(),
            "visible_apps": snap["counts"]["apps"]
        }),
        "Tidak ada aksi; aksi UIA selalu lewat simbion.act + grant + receipt.",
    ));
    out
}

fn report_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir())
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("report-") && n.ends_with(".json"))
                })
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    files
}

fn prune(keep: usize) {
    let files = report_files();
    if files.len() <= keep {
        return;
    }
    for f in &files[..files.len() - keep] {
        let _ = fs::remove_file(f);
    }
}

fn run() -> Result<Value> {
    let snap = host::snapshot();
    let mut findings = Vec::new();
    findings.extend(check_ports(&snap));
    findings.extend(check_gates());
    findings.extend(check_grants());
    findings.extend(check_store());
    findings.extend(check_ui(&snap));
    let mut counts = serde_json::Map::new();
    for sev in ["critical", "high", "medium", "low", "info"] {
        let n = findings
            .iter()
            .filter(|f| f["severity"].as_str() == Some(sev))
            .count();
        counts.insert(sev.to_string(), json!(n));
    }
    let score: u64 = findings
        .iter()
        .map(|f| match f["severity"].as_str().unwrap_or("info") {
            "critical" => 100,
            "high" => 30,
            "medium" => 10,
            "low" => 3,
            _ => 0,
        })
        .sum();
    let grade = match score {
        0..=5 => "A",
        6..=20 => "B",
        21..=60 => "C",
        _ => "D",
    };
    let at = now_ms();
    let mut report = json!({
        "schema": 1, "kind": "damar-redteam-report", "at_ms": at,
        "platform": std::env::consts::OS, "arch": std::env::consts::ARCH,
        "score": score, "grade": grade, "counts": Value::Object(counts),
        "findings": findings,
        "checks": ["ports", "auth.gate", "auth.grants", "auth.store", "uia"],
        "source": "host discovery snapshot + local gate probes",
        "verified": true
    });
    let d = dir();
    fs::create_dir_all(&d).map_err(|_| "REDTEAM_DIR")?;
    let path = d.join(format!("report-{at}.json"));
    let body = report.to_string();
    crate::atomic_write(&path, body.as_bytes())?;
    crate::atomic_write(&d.join("latest.json"), body.as_bytes())?;
    prune(10);
    report["path"] = json!(path.to_string_lossy());
    report["persisted"] = json!(path.is_file());
    Ok(report)
}

fn latest() -> Result<Value> {
    let raw = fs::read_to_string(dir().join("latest.json")).map_err(|_| "NO_REPORT")?;
    let mut v: Value = serde_json::from_str(&raw).map_err(|_| "REPORT_CORRUPT")?;
    v["persisted"] = json!(true);
    Ok(v)
}

fn list_reports() -> Value {
    let rows: Vec<Value> = report_files()
        .iter()
        .map(|p| {
            let bytes = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
            json!({"file": p.file_name().and_then(|n| n.to_str()).unwrap_or(""), "bytes": bytes})
        })
        .collect();
    json!({"reports": rows, "count": rows.len()})
}

fn status() -> Value {
    match latest() {
        Ok(v) => json!({
            "has_report": true, "at_ms": v["at_ms"], "score": v["score"],
            "grade": v["grade"], "counts": v["counts"],
            "findings": v["findings"].as_array().map(|a| a.len()).unwrap_or(0),
            "reports": report_files().len()
        }),
        Err(_) => json!({"has_report": false, "reports": report_files().len()}),
    }
}

/// `simbion.redteam` control surface.
pub(crate) fn control(a: &Value) -> Result<Value> {
    match a["op"].as_str().unwrap_or("status") {
        "run" => run(),
        "report" => latest(),
        "list" => Ok(list_reports()),
        "checks" => Ok(json!({
            "checks": ["ports", "auth.gate", "auth.grants", "auth.store", "uia"],
            "verified": true
        })),
        _ => Ok(status()),
    }
}

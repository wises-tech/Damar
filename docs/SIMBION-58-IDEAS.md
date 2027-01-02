# DAMAR — Peta Status 58 Ide (Simbion & Ekosistem)

Terakhir diperbarui: 2027-01-02. Sumber: kode di `rust/crates/damar-core/src/simbion/`
dan `apps/desktop/src` + hasil `cargo test simbion::` (`267 passed; 0 failed; 12 ignored`).

Status: **selesai** = ada kode + test/klaim ground; **sebagian** = ada jalur inti,
bagian lain belum; **belum** = belum ada implementasi.

## 1. Simbion tulang punggung OS (1–10)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 1 | Simbion Mesh | sebagian | `simbion.remote fleet` paralel (thread per node) + A2A JSON-RPC; `fleet.json` kosong; merge HostGraph lintas node belum |
| 2 | Simbion di HP | sebagian | `src/android/tools.js` ADB (tap/swipe/type/open_app/screenshot/shell); Shizuku & node mesh belum |
| 3 | Simbion di browser (ekstensi) | belum | masih CDP `simbion.browser` |
| 4 | Digital Twin Machine | sebagian | `simbion.twin snapshot/diff/replay/restart/drift`; registry belum; replay dry-run |
| 5 | Time-machine host | sebagian | `simbion.undo` file versi lama; startup/service belum |
| 6 | Instinct engine | sebagian | `simbion.instinct score/reset/contain` (rencana containment + event alert); auto-block belum |
| 7 | Simbion packs + marketplace | selesai | `simbion.pack export/import/publish/market/install/rate` (`pack.rs`); test `pack_market_publish_and_install_roundtrip` |
| 8 | Autonomous maintenance | selesai | `simbion.maintenance run/status/list` (`maintenance.rs`), nightly di host loop; cleanup hanya temp Damar; test `maintenance_run_reports_and_persists` |
| 9 | Good-app posture | selesai | `simbion.av posture` (klasifikasi owner-good-app + signature) + `selfcheck`/`trust`; test `av_posture_classifies_owner_good_app`, `binary_selfcheck_detects_change_and_trusts` |
| 10 | HostGraph queryable | selesai | `simbion.graph op=sql` read-only; test `hostgraph_sql_is_read_only_and_returns_rows` |

## 2. Agen autopilot (11–20)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 11 | Intent Compiler | sebagian | `simbion.intent compile|run` memakai DSL teks; kalimat natural → DSL belum |
| 12 | Procedural memory compiler | sebagian | `simbion.skill compile` → file `damar-skill`; otomatis dari continual belum |
| 13 | Predictive computer-use | sebagian | `simbion.world stats|predict|reset` (`world.rs`) belajar transisi aksi; auto-run belum |
| 14 | Pandawa × Simbion | belum | `pandawa_delegate` ada, belum terhubung ke bus Simbion |
| 15 | Autopilot inbox | sebagian | Gmail MCP tools (`src/mcp/productivity/servers/google.js`) |
| 16 | Self-healing laptop | sebagian | `src/autonomy/SelfHealingEngine.js`; diagnosa event log/UIA + winget driver belum |
| 17 | Agent bertanya balik | sebagian | kartu izin `allow-once/allow-session/deny`; clarification engine belum |
| 18 | Local-first dispatch | selesai | `simbion.fast route` (`fast.rs`) table kata kunci tanpa LLM; test `fast_routes_commands_locally_without_llm` |
| 19 | Agent audit trail | sebagian | receipt `sa-…`, `hostgraph` events, `simbion.guardian` journal hash-chain; UI rewind belum |
| 20 | Consent manager visual | selesai | `damar-island.js` kartu izin + auto-grant 3 sukses (`AUTO_GRANT_AFTER=3`) |

## 3. Mata Dewa (21–24)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 21 | OSINT fusion | sebagian | `apps/desktop/src/mata-dewa/feeds.cjs` (ADS-B, AIS, BMKG, CCTV, cuaca/satelit) + `proactive/alert-rules.cjs` |
| 22 | Personal geodesic | belum | — |
| 23 | Live map of the machine | belum | globe masih untuk feed dunia |
| 24 | Witness system (webcam) | belum | `camera.rs` = kamera globe Semarang/Jakarta, bukan webcam |

## 4. Werkudara & Cybersec (25–29)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 25 | Self-red-team | selesai | `simbion.redteam`, test `redteam_report_is_grounded_and_persisted` |
| 26 | Honeypot lokal | selesai | `simbion.honeypot`, test `honeypot_logs_connections` |
| 27 | Deception engine (canary) | selesai | `simbion.canary plant/list/check/remove` (`canary.rs`), test `canary_plant_check_and_modify_triggers` |
| 28 | Drift detector | selesai | `simbion.twin drift` 24 jam + `PresenceView.drift` |
| 29 | Cyber range | belum | hanya `sandbox.rs` AppContainer dan konstanta `cyber_range: SIMULATED` |

## 5. Presence & Voice (30–35)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 30 | Presence 3D | selesai | `damar-iron.html/js` + `damar-iron.glb` + lip-sync |
| 31 | Voice-first OS | sebagian | `wake_stt` + TTS Supertonic; uji mic/speaker fisik belum |
| 32 | Companion HP | sebagian | HTTP `companion.rs` port 29625 (bukan WebRTC) |
| 33 | Ambient presence overlay | sebagian | modul presence ada; overlay receipt/verified di notch belum |
| 34 | Face/voice identity | belum | — |
| 35 | Selfie mode | belum | — |

## 6. Memori & Belajar (36–40)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 36 | Personal Knowledge Graph | selesai | `simbion.memory` + `knowledge.rs` |
| 37 | Dreaming | sebagian | konsolidasi nightly; latihan sintetis/prune belum |
| 38 | Experience replay | selesai | `simbion.eval export/run/list` (`eval.rs`), test `eval_exports_procedures_and_scores_dry_run` |
| 39 | World model kecil | selesai | `simbion.world` (`world.rs`), test `world_predicts_next_action_from_observed_transitions` |
| 40 | Recall streaming | sebagian | `recall.rs` + `recall.py`; embedding/stream belum |

## 7. Hardware & frontier (41–50)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 41 | Damar Robotics (MQTT) | selesai | `simbion.robotics` MQTT 3.1.1, test roundtrip |
| 42 | Damar Rover (ROS2) | belum | butuh hardware/ROS2 |
| 43 | Smart home brain | sebagian | `src/services/homeService.js` + `homeTools.js` + MQTT; otomasi kondisional belum |
| 44 | AR HUD | belum | butuh perangkat |
| 45 | Damar on a stick | belum | — |
| 46 | MCP server + client | selesai | 32 tool `simbion.*` di `/mcp` (live summary 71 total) + `mcpClientManager.js` |
| 47 | A2A protocol | sebagian | JSON-RPC bertoken (`remote.rs`); mDNS belum |
| 48 | Distributed council | belum | — |
| 49 | Agent economy | sebagian | market lokal + rating (`simbion.pack rate`); wallet/tip belum |
| 50 | Damar Shell | sebagian | `simbion.fast route` untuk perintah rutin; bahasa penuh belum |

## 8. Meta & keamanan (51–58)

| # | Ide | Status | Bukti / sisa |
|---|---|---|---|
| 51 | Guardian WORM + hash chain | selesai | `simbion.guardian status/verify/tail` (`guardian.rs`), dicatat setiap `simbion.act`; test `guardian_journal_chain_verifies_and_detects_tamper` |
| 52 | Two-man rule | selesai | `bus.rs::two_man_gate`: `remove`, kill proses sistem, shell destruktif → challenge nonce `TWO_MAN_REQUIRED:<nonce>`; test `two_man_rule_challenges_removal_until_confirmed` |
| 53 | Self-protect signed binary | selesai | `simbion.av selfcheck/trust` + cek saat bootstrap; test `binary_selfcheck_detects_change_and_trusts` |
| 54 | Zero-trust sandbox | selesai | `simbion.sandbox` AppContainer, live test `sandbox_run_enforces_network_read_write_and_deny` |
| 55 | Prompt-injection firewall | selesai | `taint.rs::firewall`, test `prompt_firewall_blocks_injected_tool_output` |
| 56 | Offline fallback | selesai | `local_reason.rs` / `local-llama.cpp`; GGUF nyata belum diuji (tidak ada di mesin) |
| 57 | Multi-OS | sebagian | autostart Linux/macOS di `attach.rs`; Wayland AT-SPI/macOS AX belum |
| 58 | Benchmark harness | selesai | `scripts/s12-bench.ps1` + `artifacts/s12-bench/report.json` (`ok:true`) |

## Ringkasan hitung

- Selesai penuh: 23 ide
- Sebagian: 23 ide
- Belum: 12 ide (hardware/OS-specific: 3, 14, 22, 23, 24, 29, 34, 35, 42, 44, 45, 48)

# DAMAR — Program Pembangunan Lengkap (dari 58 ide)

Status: rencana induk. Semua ide dari sesi brainstorming dipetakan ke 8 program (A–H)
dengan urutan sprint, file sentuh, dan gerbang terima. Aset `damar-iron.glb` sudah
diperiksa (lihat §5) dan masuk Program B.

---

## 0. Aturan tetap (tidak boleh dilanggar oleh program apa pun)

- Tidak merusak OS atau Damar sendiri: semua aksi efek lewat `simbion.act` (grant +
  receipt + rate gate) atau jalur `computer_use_*` yang sudah ber-otoritas.
- Setiap kemampuan baru punya `verified` dari state nyata; screenshot bukan bukti.
- Test: `cargo +stable-x86_64-pc-windows-msvc test -p damar-core --target x86_64-pc-windows-msvc simbion::`
  + test JS yang relevan harus lulus sebelum sprint ditutup.
- Rahasia/identitas tidak ditulis ke log atau file output.

---

## 1. Peta 8 program

| Prog | Nama | Isi (nomor ide) | Inti |
|---|---|---|---|
| A | Intent Compiler & Procedure Pack | 11, 12, 13, 18, 19, 42, 44, 58 | Bahasa natural → prosedur tersimpan → replay cepat tanpa LLM; pack `.simbionpack` |
| B | Presence 3D + Voice-first OS | 30, 31, 32, 33, 34, 35, 44 | `damar-iron.glb` jadi wajah 3D, lip-sync/emosi, TTS lokal, companion HP |
| C | Simbion Mesh | 1, 2, 3, 45, 47, 48 | Banyak node (PC, HP, browser, USB), A2A LAN, distributed council |
| D | Digital Twin + Time Machine | 4, 5, 6, 28, 20, 52 | Snapshot host, undo file/startup, deteksi drift, dua-orang rule |
| E | Instinct Engine & Self-heal | 6, 8, 16, 17, 53, 56 | Anomali proaktif, perbaikan otonom, fallback offline |
| F | Mata Dewa + Werkudara | 21–29 | OSINT fusion, self-red-team, honeypot, deception, cyber range |
| G | Memori & Belajar | 36–40, 39, 10 | Knowledge graph pribadi, dreaming, replay, world-model UI |
| H | Ekosistem & Ekonomi | 41, 43, 46, 49, 50, 54, 55, 57 | Robotics/IoT, MCP server, A2A marketplace, Zero-trust, prompt firewall |

Dependensi: **A → (D, E) → F**; **B paralel**; **C setelah A** (butuh prosedur untuk
remote); **G setelah D** (butuh data twin+hostgraph); **H terakhir**.

---

## 2. Sprint (2–5 hari kerja per sprint)

| Sprint | Program | Deliverable | Gate |
|---|---|---|---|
| S1 | A | `simbion.intent` (compile rencana→prosedur), `.simbionpack` import/export, replay cepat | 1 prosedur dari chat → replay 3× tanpa LLM, receipt VERIFIED |
| S1′ | B | Renderer WebGL `presence/renderer/damar-iron.html` memuat `damar-iron.glb` (idle bob + orbit), hotkey buka | Model tampil, 0 error console, tidak memblokir UI lama |
| S2 | A | DNOI compile skill (prosedur→skill lokal), `simbion.sql` view | skill lokal jalan tanpa provider |
| S2′ | B | Lip-sync dari audio voice + state machine emosi (idle/listen/speak/think), TTS lokal | Audio+animasi sinkron; matriks emosi diuji |
| S3 | D | `simbion.snapshot` (metadata host) + `simbion.undo` (versi file tulis) | undo 1 file & 1 startup revert; twin diff tampil |
| S4 | E | `simbion.instinct` anomaly score dari discovery-diff; alert presence | injeksi proses/startup palsu → skor naik, bukan FP di baseline |
| S5 | C | Mesh 2 node (PC+PC via ssh/winrm) + `simbion.remote fleet`; A2A JSON-RPC LAN | 1 perintah → 2 node, graph merge |
| S6 | F | Self-red-team job (port/auth/UIA abuse) + laporan; honeypot LAN opsional | temuan nyata + fixusulan; tidak ada false critical |
| S7 | D | Time-machine restart: replay perubahan; drift harian ke presence | drift report 24 jam tersimpan |
| S8 | B | Companion HP (WebRTC/HTTP presence) | kontrol voice dari HP |
| S9 | G | Knowledge graph pribadi (`recall` + hostgraph), dreaming nightly | query "minggu lalu di folder X" dapat jawaban |
| S10 | H | MCP server damar (simbion.* ke luar), robotics MQTT bridge | klien MCP eksternal memanggil simbion.health |
| S11 | H | Prompt firewall (taint gate wajib), zero-trust sandbox, offline fallback (llama.cpp) | injection test diblokir; provider mati → tetap jawab |
| S12 | semua | Benchmark E2E harness (notepad/paint/explorer/chrome) + docs | suite hijau, metrik tercatat |

---

## 3. Perubahan kode yang diharapkan (rings)

- `simbion/intent.rs` — compiler rencana → prosedur; `simbion/pack.rs` — `.simbionpack`.
- `simbion/hostgraph.rs` — tabel `procedures` (ada), `snapshots`, `file_versions`.
- `simbion/bus.rs` — `simbion.undo`, `simbion.snapshot`.
- `simbion/instinct.rs` — scoring discovery-diff.
- `simbion/remote.rs` — `fleet` multi-host.
- `simbion/taint.rs` — dipanggil sebagai gate sebelum prompt.
- `apps/desktop/src/presence/renderer/damar-iron.html + damar-iron.js` — viewer 3D.
- `apps/desktop/src/presence/renderer/presence-adapter.js` — event emosi.
- `rust/crates/damar-core/src/cu_flow.rs` / `self_model.rs` — benchmark hooks.

---

## 4. Urutan eksekusi sekarang

1. **S1 (A): Intent Compiler + Pack** — karena semua program lain menumpang di situ.
2. **S1′ (B): damar-iron viewer** — paralel, aset sudah ada.
3. Lanjut tabel sprint di atas.

---

## 5. `damar-iron.glb` — hasil inspeksi

| Properti | Nilai |
|---|---|
| Path | `C:\Workspace\Damar\damar-iron.glb` |
| Ukuran | 32.377.808 byte (32.4 MB) |
| Format | glTF 2.0 binary, generator `gltfpack 0.25` |
| Isi | 1 scene, 2 node, 1 mesh, 1 material, 3 texture (WebP) |
| Rig/animasi | **tidak ada** (skins 0, animations 0) |
| Ekstensi | `KHR_mesh_quantization`, `KHR_texture_transform`, `EXT_texture_webp` |
| Implikasi | Animasi harus prosedural (bob/rotasi/scale) atau rig ditambahkan kemudian; renderer wajib WebGL + dukungan WebP & mesh quantization (three.js ≥ r150 / model-viewer / babylon support) |

Rencana integrasi:
1. Salin ke `apps/desktop/src/presence/renderer/assets/damar-iron.glb` (disajikan
   oleh presence server yang sama, tanpa CDN).
2. `damar-iron.html` + `damar-iron.js`: muat dengan `<model-viewer>` atau three.js
   (`GLTFLoader`, `KHR_mesh_quantization` didukung sejak r128), backdrop transparan,
   Idle: bob sinus + rotasi pelan Y; state dari presence-adapter (listen/speak/think).
3. Fallback: jika WebGL gagal → tampilkan PNG poster; **tidak pernah** crash.
4. Test: buka halaman lewat presence, cek console 0 error, screenshot tersimpan di
   `artifacts\damar-iron-viewer.png`.

---

## 6. Catatan risiko

- `damar-iron.glb` 32 MB → muat pertama bisa lambat; kompres draco/ktx2 nanti atau
  lazy-load di belakang idle.
- Sprint C/F menyentuh host lain → butuh izin host-level eksplisit dari owner.
- Sprint H (robotics/IoT) = hardware; tidak bisa diuji di mesin ini saja.

---

## 7. Status eksekusi

| Sprint | Status | Bukti utama |
|---|---|---|
| S1 | selesai | `simbion.intent` (compile|run), `simbion.pack` (list|export|import); test `intent_compiles_dsl_and_runs_through_bus`, `pack_export_import_roundtrip` |
| S1' | selesai | `presence/renderer/damar-iron.html` + `damar-iron.js`; Playwright `loaded:true hasWebGL:true canvas:true` |
| S2 | selesai | `simbion.skill` (list|compile), `simbion.graph op=sql` read-only; test `skill_compiles_from_procedure`, `hostgraph_sql_is_read_only_and_returns_rows` |
| S2' | selesai | damar-iron state machine `idle|listen|speak|think`, emosi `neutral|happy|angry|focus|curious`, lip-sync (`setAmplitude`/`attachAudio`), hook di `damar-island.js` saat voice aktif |
| S3 | selesai | `simbion.twin` (status|snapshot|diff), `simbion.undo` (list|restore) + backup sebelum write di bus; test `twin_snapshot_and_instinct_score_run`, `undo_restores_previous_file_version` |
| S4 | selesai | `simbion.instinct` (score|reset) baseline startup/network/apps/processes; test `twin_snapshot_and_instinct_score_run` |
| S5 | selesai | `simbion.remote` (exec|add|remove|list|fleet|a2a.start|stop|status|call); test `remote_fleet_and_a2a_roundtrip` |
| S6 | selesai | `simbion.redteam` (status|run|report|list|checks) self-red-team host + gate probes + laporan bergradasi; `simbion.honeypot` (status|start|stop|events|clear, loopback default, LAN wajib `confirm_lan`); test `redteam_report_is_grounded_and_persisted`, `honeypot_logs_connections` |
| S7 | selesai | `simbion.twin` (status|snapshot|diff|replay|restart|drift): replay kronologis dry-run (`applied:false`), restart plan `twin/restart.json`, drift 24 jam (level `calm|notice|warn|alert`, timeline, persist `drift-*.json` + `drift-latest.json`), snapshot kosong diabaikan; `PresenceView.drift` + event `damar-presence-drift`; host loop snapshot tiap 600 tick dan drift tiap 300 tick; test `twin_snapshot_and_instinct_score_run` |
| S8 | selesai | Companion HP HTTP presence (`companion.rs`): loopback default `127.0.0.1:29625`, LAN wajib `confirm_lan`, token minimal 16 karakter (disimpan di `simbion-v2/companion/companion.json`), endpoint publik `/health` + `/companion.html` + `/companion.js`, endpoint token `state|voice|say|speak|listen|token`, UI mobile `companion.html` + `companion.js`; test `companion_http_roundtrip_with_token`; live `GET /health` 200, halaman 200, tanpa token 401, dengan token 200 |
| S9 | selesai | Knowledge graph pribadi + dreaming: `simbion.memory` (query/dream/events), `simbion/knowledge.rs` (`parse_window`/`parse_folder` grounded, timeline hostgraph, konsolidasi dreaming); test `knowledge_query_and_dream_consolidate`; lihat [bukti V12](../rust/COGNITION-V12.md) |
| S10 | selesai | MCP server: 26 tool `simbion.*` lewat `mcp_tool_list()`/`mcp_call_tool`; robotics MQTT 3.1.1 bridge (`simbion/robotics.rs`); test `mcp_exposes_simbion_tools`, `robotics_mqtt_publish_and_subscribe_roundtrip`; live `POST /mcp` (`scratch/verify_mcp_live.ps1`, ringkasan `scratch/mcp-live-summary.json`): `initialize` 200 + sesi, `tools/list` 71 tool termasuk 26 `simbion.*`, 6 `tools/call` ok — `simbion.health` (`always_on:true`, 25 kapabilitas), `simbion.memory` (`op:list`, count 1), `simbion.taint` (`op:firewall` payload injeksi -> `tainted:true`, `verdict:TAINTED`, `dropped_lines:1`), `simbion.robotics` (`protocol:MQTT 3.1.1`, `verified:true`), `simbion.sandbox` (`app_container:Damar.Simbion.Sandbox`, `capabilities:0`, `verified:true`), `simbion.remote` (`op:list`, count 0, nodes `[]`) |
| S11 | selesai (model GGUF nyata belum diuji di mesin ini: tidak ada llama-cli/GGUF terpasang) | Prompt firewall wajib (`taint.rs::firewall` di loop tool + `simbion.taint`), offline fallback (`local_reason::offline` / `local-llama.cpp`), sandbox AppContainer (`simbion/sandbox.rs` + `native/sandbox-host/host.cs`); test `prompt_firewall_blocks_injected_tool_output`, `offline_fallback_or_honest_not_configured_without_provider`, `sandbox_status_and_dry_run_are_zero_capability`, live `sandbox_run_enforces_network_read_write_and_deny`; bukti live: network/DNS/TCP denied, file grant read/write OK, ungranted & deny `EPERM`; `native\sandbox-host\sandbox-host.exe --app-container "Damar.Simbion.Sandbox" --ensure` -> `SANDBOXHOST ensure ready acl-caps=0` (exit 0) |
| S12 | selesai (browser Chrome fallback Edge; owner menerima Edge) | Harness `scripts/s12-bench.ps1` + `live_s12_inventory`; report `artifacts/s12-bench/report.json` (`ok:true`, `cargo_exit:0`, 4 app wired/verified, `browser_used:edge`, `browser_fallback:true`, `cleanup:true`); demo Paint agent live `scratch/run_paint_demo.ps1` -> `scratch/paint-demo-summary.json` (`ok:true`, 4 tool call verified, receipt `uia.invoke` VERIFIED, `diff.changed:766`, `diff.ink:563`, screenshot `artifacts/paint-demo-damar.png`, turn `turn-1798793030122-b060f92f`); Chrome tidak terpasang di mesin ini |
| LAN exposure | selesai | Node daemon (`src/server.js` port 3000) bind `0.0.0.0:3000` lewat `HOST=0.0.0.0` di `.env`; `DAMAR_CORS_ORIGINS=http://<lan-ip>:3000,http://<tailscale-ip>:3000`; `ensure_dcd_daemon` tidak lagi memaksa `HOST=127.0.0.1` (memakai `.env`, override opsional `DAMAR_DCD_HOST`), test `dcd_daemon_bind_host_reads_env_override`. Rust Core (`rust/crates/damar-core/src/lib.rs`) bind via `DAMAR_RUST_HOST` (`0.0.0.0` di `%APPDATA%\Damar\launch-damar.ps1`; default tetap `127.0.0.1`), `DAMAR_RUST_ALLOWED_HOSTS` opsional untuk hostname; guard `peer_loopback` + `http_authorized`: peer non-loopback hanya boleh `/health` tanpa token, `/api/*`/`/mcp`/`/v1/*` wajib Bearer, `/api/r9/control/session-recover` dan `/control*` loopback-only; test `core_bind_addr_reads_env_and_defaults_loopback`, `host_allowlist_accepts_ip_literals_and_configured_hostnames`, `lan_peer_requires_token_and_never_recovers_session`. Firewall inbound Allow `Damar Core (Rust) 29623` (TCP 29623, program `damar.exe`, Private/Public) + rule `Node.js JavaScript Runtime`; bukti `scratch/verify_lan_exposure.ps1` -> `scratch/lan-exposure-summary.json` (`ok:true`) dan `scratch/verify_core_lan.ps1` -> `scratch/core-lan-summary.json` (`ok:true`): listener `0.0.0.0:3000` dan `0.0.0.0:29623`; `/health` 200 via `127.0.0.1`, `<lan-ip>`, `<tailscale-ip>`; API tanpa/salah token 401, dengan token 200; `session-recover` dengan Origin loopback palsu dari LAN 401; statis tanpa token 401; `/control/` dari LAN 403; Host spoof `evil.example` 403; dari WSL (network stack terpisah) `/health` LAN 200, `/health` Tailscale 200, API tanpa token 401 |

| Simbion batch 2 (58 ide) | selesai sebagian | `docs/SIMBION-58-IDEAS.md` memetakan 58 ide (23 selesai, 23 sebagian, 12 belum). Batch baru 2027-01-02: `simbion.canary` (deception canary, test `canary_plant_check_and_modify_triggers`), `simbion.maintenance` (laporan nightly + cleanup hanya temp Damar; test `maintenance_run_reports_and_persists`), `simbion.world` (prediktif transisi aksi UI; test `world_predicts_next_action_from_observed_transitions`), `simbion.fast` (local-first dispatch tanpa LLM; test `fast_routes_commands_locally_without_llm`), `simbion.eval` (experience replay eval set dry-run; test `eval_exports_procedures_and_scores_dry_run`), `simbion.pack publish/market/install/rate` (test `pack_market_publish_and_install_roundtrip`), `simbion.av posture` (test `av_posture_classifies_owner_good_app`), `simbion.av selfcheck/trust` + cek saat bootstrap (test `binary_selfcheck_detects_change_and_trusts`), `simbion.guardian` WORM hash-chain journal yang dicatat setiap `simbion.act` (test `guardian_journal_chain_verifies_and_detects_tamper`), `two_man_gate` di `bus.rs` (remove, kill proses sistem, shell destruktif) dengan challenge nonce `TWO_MAN_REQUIRED:<nonce>` (test `two_man_rule_challenges_removal_until_confirmed`), `remote fleet` paralel per node (`parallel:true`), `instinct contain` mengembalikan rencana + event alert (test `instinct_contain_returns_plan_without_applying`); MCP tool `simbion.*` naik 26 -> 32 |

Test terakhir (2027-01-01): `DAMAR_RUST_ROOT=C:\Workspace\Damar` + `cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust\Cargo.toml --workspace --locked -- --test-threads=1` -> EXIT 0; damar-core `478 passed; 0 failed; 19 ignored`; `simbion::` `267 passed; 0 failed; 12 ignored` (2027-01-02, batch baru) / `256 passed; 0 failed; 12 ignored` (2027-01-01, termasuk `dcd_bind_host_tests::dcd_daemon_bind_host_reads_env_override`).

Live (2027-01-01): core port 29623 `/health` READY (`engine: Rust native`, `ui: Tauri`, pid 22012, `D:\CargoTarget\damar\release\damar.exe` 31.873.024 B, SHA256 `E2A707C5534D2A39DC3CD6C2D2C2E7C776815CA767D8C5F729C2EE01A33DB5AB`) listen `0.0.0.0:29623`; Node daemon port 3000 listen `0.0.0.0:3000` (`HOST=0.0.0.0` dari `.env`) dan `/health` 200 via `127.0.0.1`, `<lan-ip>`, dan `<tailscale-ip>`; MCP live (`scratch/mcp-live-summary.json`): 71 tool termasuk 26 `simbion.*`, 6 `tools/call` ok (`MCP_EXIT=0`); `GET /api/presence` memuat `view.drift`; Companion port 29625 `health=200`, `page=200`, `js=200`, `noauth=401`, `auth=200`, `token_check={"authorized":true,"ok":true}`; Paint demo live turn `turn-1798793030122-b060f92f` COMPLETED.

Keputusan owner (2027-01-01):
- F-07: **biarkan seperti sekarang** — `riskPolicy.enforcement.enabled=false`, `pathPolicy.READ_ONLY=[]` tidak diubah.
- CORS/LAN: **ekspos LAN** — Node daemon port 3000 bind `0.0.0.0` (token `DAMAR_TOKEN` tetap wajib; uji tanpa token 401) dengan origin CORS terbatas `http://<lan-ip>:3000` dan `http://<tailscale-ip>:3000`; Rust Core port 29623 diekspos lewat `DAMAR_RUST_HOST=0.0.0.0` di `%APPDATA%\Damar\launch-damar.ps1` dengan guard peer: peer non-loopback wajib Bearer, `/api/r9/control/session-recover` dan `/control*` loopback-only, same-origin hanya dipercaya dari loopback; firewall inbound rule `Damar Core (Rust) 29623` aktif.
- Remote sprint C/F: **izinkan host terkonfigurasi** — `fleet.json` saat ini `[]` dan `simbion.remote list` mengembalikan `count:0`, jadi tidak ada host terkonfigurasi untuk dijalankan; operasi remote hanya untuk daftar fleet yang dikonfigurasi owner.
- Chrome S12: **terima Edge** sebagai bukti browser (Chrome tidak terpasang di mesin ini).
- Model GGUF lokal: belum ada `llama-cli`/`*.gguf` terpasang; jalur `local-llama.cpp` belum bisa diuji nyata di mesin ini.

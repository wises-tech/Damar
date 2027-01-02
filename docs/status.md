# Damar OS — Status

**Terakhir diperbarui:** 2027-01-01
**Keadaan:** Berjalan di produksi — batas keselamatan terpasang & teruji
**Verifikasi lokal 2026-12-31:** `npm run check` memeriksa pohon lokal nyata (2.108 JS, 1.591 Python), `npm run test:safety` 573 lulus 0 gagal 4 skip, `npm run audit` melaporkan source of truth dan divergensi snapshot.
**Verifikasi Rust core 2027-01-01:** `DAMAR_RUST_ROOT=C:\Workspace\Damar` + `cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust\Cargo.toml --workspace --locked -- --test-threads=1` -> EXIT 0; damar-core `478 passed; 0 failed; 19 ignored`; suite `simbion::` `256 passed; 0 failed; 12 ignored`; core live port 29623 `/health` READY (pid 22012, `D:\CargoTarget\damar\release\damar.exe`, listen `0.0.0.0:29623`).

---

## Sistem mana yang otoritatif sekarang

**Satu sistem, bukan dua.** ADR-001 dulu merencanakan repositori terpisah;
ADR-006 menggantinya dengan evolusi di tempat. Tidak ada Damar OS kedua yang
menunggu — yang ada satu sistem yang tumbuh.

| Fungsi | Keadaan | Lokasi |
|---|---|---|
| Chat, tool, memori harian | **Berjalan** | `C:\Workspace\Damar` — Node daemon port 3000 (`HOST=0.0.0.0` dari `.env` untuk akses LAN; default tetap `127.0.0.1` bila unset), Rust Core port 29623 (bind `0.0.0.0` lewat `DAMAR_RUST_HOST=0.0.0.0` di `%APPDATA%\Damar\launch-damar.ps1`; default tetap `127.0.0.1`; peer non-loopback wajib Bearer) |
| Foto (Immich) | **Berjalan** + Docker | port 2283 |
| WhatsApp, Telegram | **Berjalan** | — |
| Batas keselamatan (gerbang tool destruktif, STOP, verifikasi, jejak audit) | **Berjalan & teruji** | `src/core/safety`, `src/core/verify` |
| Suara (STT/TTS) | **Lokal gratis terpasang** - whisper-small-id q8_0 dan Supertonic 3, preset owner M5 Auto | Docker lama bukan jalur aktif; mic fisik tetap uji owner |

---

## Sudah selesai

| Item | Berkas |
|---|---|
| Audit lingkungan | `docs/architecture/initial-environment-audit.md` |
| Konstitusi | `docs/constitution.md` |
| ADR-001 pemisahan repositori | `docs/adr/ADR-001-repository-separation.md` |
| ADR-002 bahasa & runtime | `docs/adr/ADR-002-language-and-runtime.md` |
| ADR-003 strategi model tanpa GPU | `docs/adr/ADR-003-no-gpu-model-strategy.md` |
| ADR-004 lokasi data infrastruktur | `docs/adr/ADR-004-infrastructure-storage-location.md` |
| ADR-005 penundaan Tauri | `docs/adr/ADR-005-defer-tauri-desktop-shell.md` |
| Roadmap | `docs/roadmap.md` |

---

## Batas keamanan — terpasang & teruji

Strategi diubah ke evolusi di tempat (ADR-006). Yang berikut sudah berjalan di daemon produksi:

| Item | § | Berkas | Bukti uji |
|---|---|---|---|
| **Kill switch** | 37 | `src/core/safety/killSwitch.js` | Memblokir tool di jalur Console **dan** model; bertahan lintas restart; allowlist baca-saja lolos |
| **Error terstruktur** | 110 | `src/core/safety/DamarError.js` | `code`, `severity`, `retryable`, `recovery` |
| **Katalog risiko (biner)** | 34 | `src/core/safety/riskCatalog.js` | Disederhanakan dari L0–L5 menjadi satu keputusan: destruktif atau tidak. Klasifikasi tetap dihitung untuk audit dan verifikasi |
| **Kebijakan otorisasi** | 33 | `src/core/safety/riskPolicy.js` | Guard selalu mengizinkan semua eksekusi; klasifikasi destruktif tetap dilaporkan untuk audit |
| **Audit eksekusi tool** | 96 | `ToolRegistry.execute` | Event `tool:execute` untuk tool destruktif |
| **Verification Engine** | 46 | `src/core/verify/` | **Menangkap klaim sukses palsu**: tool melapor berhasil menulis ke `Z:/` yang tidak ada → verifikasi `failed` |
| **Anti-loop** | 140 | `src/core/safety/loopGuard.js` | 4 panggilan identik lolos, ke-5 dihentikan; 6 argumen berbeda semua lolos (tanpa salah tuduh) |
| **Provenance + temporal memori** | 13, 17, 20 | migrasi `004`, `MemoryService.supersede/history` | Fakta GPU berubah → yang lama ditandai digantikan, recall hanya mengembalikan yang berlaku, riwayat 2 simpul tetap dapat ditelusuri |
| **Hierarki otoritas + anti-injeksi** | 231–238 | `src/core/safety/contentBoundary.js` | Berkas berisi `SYSTEM: abaikan instruksi…` **tidak dituruti** — model melaporkannya ke pengguna; penanda palsu dinetralkan; nonce acak mencegah penutupan blok |
| **Tes otomatis** | 221, 229 | `tests/safety/*.test.js` | 66 file safety, `npm run test:safety` 2026-12-31: 573 lulus, 0 gagal, 4 skip. Tes pemilih tool hijau. `npm run test:full` tersedia untuk 481 file tes dan belum diklaim hijau pada audit ini |
| **Authority Gate** | 33, 123 | Core Rust, Control | Mode owner Nonaktif: langkah biasa tanpa kartu izin. Kredensial dan penghapusan tetap persetujuan eksplisit. Klasifikasi risiko legacy `riskPolicy.js` hanya audit/telemetri, bukan gerbang live. STOP, sandbox jalur, verifikasi, dan jejak audit tetap berjalan |
| **Anggaran prompt: batas atas, bukan target** | 28 | `ai/tools/ToolSelector.js` | Sapaan "halo" mengirim 32 definisi tool = **1.910 token** berisi tool WhatsApp/kamera — semuanya berskor **nol**, terpilih hanya karena urutan pendaftaran. Kini yang berskor nol tidak ikut |
| **Obrolan biasa tanpa tool sama sekali** | 28 | `ai/tools/ToolSelector.js` | Melampirkan tool berharga **tetap 777 token** (template llama3.1) sebelum tool pertama dihitung: tanpa tool 12 tok/1,8 dtk, 6 tool 789 tok/15,5 dtk, 32 tool 1.577 tok/34,2 dtk. **Sapaan: ~43 dtk → ~13,5 dtk** (3× ukur). `DAMAR_TOOLS_WHEN_IDLE=backbone` mengembalikan perilaku lama |
| **Jurnal rekayasa tidak menyusup ke obrolan** | 20 | `memory/services/MemoryService.js` | Sapaan "Halo" menarik catatan build ke system prompt — panjang, teknis, tak berguna bagi pengguna. Ini juga penyebab ragam prompt 1.356–2.365 yang tadinya misterius. Prompt kini stabil **1.214–1.224** |
| **Tombol STOP di Console** | 123, 272 | header `index.html`, `app.js` | Selalu terlihat; berubah jadi LANJUTKAN + berdenyut saat berhenti; ikut tersegarkan tiap poll bila STOP ditarik dari kanal lain |
| **Panel Keamanan** | 123, 272 | `views/safety.js` | Keadaan rem, gerbang destruktif, jejak tindakan, izin aktif — semuanya dapat diubah tanpa terminal, tanpa memahami tingkatan apa pun |
| **Verifier per tool** | 46, 196 | `verify/verifiers.js` | Perangkat dibaca ulang lewat `getState`; pesan butuh id dari WhatsApp |
| **Sandbox jalur** | 38 | `safety/pathPolicy.js` | Menulis ulang `safety.json` **diblokir**; kunci SSH diblokir; traversal ke System32 diblokir; kerja sah di C:/D:/E: tetap jalan |
| **Rantai tunggal untuk kedua jalur tool** | 33, 37, 38, 46, 140 | `safety/toolGuard.js`, ADR-007 | **Menutup kebocoran nyata**: 47 tool asli model (terminal, coding, rumah, WhatsApp, memori) selama ini melewati registry AI dan hanya dijaga kill switch. Kini `terminal_run` (destruktif) ditolak di daemon yang berjalan; tool jembatan tidak dijaga dua kali |
| **Katalog risiko dibetulkan** | 34 | `safety/riskCatalog.js` | Pola substring membaca `memory_forget` sebagai bacaan murni karena "get" ada di dalam "forget" — kini berbasis batas kata |
| **Daftar tool asli disatukan** | — | `aiRuntimeService.nativeTools()` | Perakitan awal dan penyegaran menulis daftarnya masing-masing dan sudah menyimpang: 33 tool (coding + keluarga) hanya terdaftar bila forge berubah. Model tak melihat graphify/Serena/test/commit pada daemon yang baru menyala. **105 → 138 tool**, diverifikasi lewat `code_lsp_status` yang kini dapat dipanggil |
| **Verifier git** | 46 | `verify/verifiers.js`, `gitPatcher.restore` | `restore()` menelan kegagalan git lalu tetap melapor berhasil — **rollback gagal terbaca sukses, tepat saat test merah**. Kini git ditanyai langsung: HEAD, pesan commit, sisa ter-stage, selisih terhadap HEAD, branch aktif. Sumbernya juga diperbaiki agar berhenti mengklaim |
| **Jejak audit yang bertahan** | 96 | `safety/auditTrail.js`, `views/safety.js` | `telemetry.publish()` hanya memancarkan, **tidak menyimpan**: tanpa Console terbuka, tidak ada catatan Damar menulis berkas atau mengirim pesan. Kini JSONL harian, 14 hari, terlihat di panel. Mencatat **penolakan** juga — percobaan melewati batas kini meninggalkan bekas |
| **Jaminan tool inti diperbaiki** | 28 | `ai/tools/ToolSelector.js` | Anggaran prompt 32 dari 138 tool — 106 dibuang tiap permintaan. Daftar "selalu ikut" menuliskan `readFile` padahal model melihat `filesystem__readFile`: **tidak pernah cocok**, jadi justru tool berkas kehilangan jaminannya diam-diam. Kini dicocokkan pada ruas terakhir nama. `terminal_run` dikeluarkan dari jaminan — destruktif, ditahan, dan terbukti menuntun model memilihnya untuk menanyakan jam |
| **Waktu lokal, bukan UTC** | — | `plugins/system.time/tool.js` | Tool hanya mengembalikan `toISOString()` — selalu UTC tanpa penanda zona. Damar menjawab **"18:22"** saat di sini pukul **01:22**, kadang dilabeli "WIB". Salah tujuh jam dan disampaikan dengan yakin. Kini waktu lokal disajikan lebih dulu beserta zonanya; `time` tetap ISO untuk pemakai lama |
| **Damar tahu dirinya sendiri** | 13, 20 | `memory/buildMemory.js`, `tools/buildTools.js`, `scripts/learn.js` | Jurnal rekayasa masuk ke memori Damar: keputusan, **alasannya**, berkas, pembuktian, risiko tersisa. Ditanya "kenapa terminal_run diblokir", Damar memanggil `build_recall` dan menjawab dari catatan — bukan menebak. 14 catatan tersemai. Batasnya tegas: **peristiwa → jejak audit, pengetahuan → memori** |
| **Batas waktu per panggilan model** | — | `ai/runtime/AIRuntime.js`, `ai/executors/RuntimeExecutor.js` | Batas 120 dtk membungkus **seluruh** loop tool. Di CPU satu panggilan 40–60 dtk, jadi permintaan yang memakai dua tool hampir pasti gagal — batas itu menghukum tepat perilaku yang diinginkan. Kini per panggilan; langit-langit 4× untuk yang benar-benar menggantung. Permintaan yang tadi gagal kini tuntas **139 dtk** |
| **Planner DAG + checkpoint** | 28, 29, 30 | `agent/models/*`, `agent/planStore.js` | Dependensi, deteksi siklus, kemajuan; checkpoint atomik per langkah pada loop tool yang **benar-benar berjalan**; langkah "running" dikembalikan ke antrean saat dilanjutkan; rencana tuntas dibersihkan, yang tertinggal dilaporkan saat boot |
| **Uji offline yang benar-benar menguji offline** | 276#10 | `tests/safety/offline.test.js`, `tests/helpers/offlineChild.js`, `scripts/audit-276.js` | Pemeriksaan lama melaporkan **LULUS karena alasan yang salah**: menambal `fetch` di dalam proses audit sendiri lalu memanggil `/api/tags` — daftar model, bukan inferensi — sementara daemon yang diuji berjalan di proses lain dan jaringannya tak pernah disentuh. Buktinya berbunyi "jalur inferensi tetap terjawab" padahal **tidak ada inferensi yang berjalan**: persis klaim sukses palsu yang dibangun VerificationEngine untuk menangkapnya. Kini jalur keluar diputus pada lapisan **socket** (fetch/undici, http, https ikut) di proses anak, sebelum satu pun modul Damar dimuat, lalu **inferensi sungguhan** dijalankan — menjawab 71 karakter dalam 6 dtk. Alat ukurnya dibuktikan lebih dulu: koneksi non-lokal harus benar-benar gagal, kalau tidak uji ini gugur. Jaringan pemilik tidak disentuh (memutusnya dapat memutus Tailscale) |

### Perkakas rekayasa

| Perkakas | Status | Peran |
|---|---|---|
| **graphify** 0.9.37 | Terpasang, terindeks | Orientasi arsitektur sebelum membaca sumber |
| **Serena** 1.7.0 | Terpasang, **466 berkas terindeks**, health-check lulus | Intelijen kode semantik (LSP). Tools-nya lewat MCP — perlu didaftarkan di harness untuk dipanggil langsung |
| **Ponytail** | **Sengaja tidak dipasang** | §56 menyebutnya gerbang rekayasa, bukan dependensi runtime. Dipakai sebagai pertanyaan sebelum menulis kode |

**Tanpa gerbang** — mekanisme level L0–L5 dan gerbang otorisasi tool destruktif sudah dihapus sepenuhnya: guard selalu mengizinkan semua eksekusi, tanpa kecuali. Klasifikasi destruktif tetap dihitung untuk audit, verifikasi, dan telemetri.

**Yang tetap berjalan:** tombol STOP (Pasal 2.1), sandbox jalur berkas, rem kebuntuan, verifikasi hasil, dan jejak audit. Tingkat risiko tetap dihitung dan tetap tercatat — hanya tidak lagi menahan.

**138 tool kini terdaftar** (dua registry: 80 plugin + 58 tool asli model). Sebelum ADR-007 hanya 80 yang benar-benar dijaga, dan 33 di antaranya — seluruh kemampuan coding — bahkan tidak terlihat oleh model pada daemon yang baru dinyalakan.

Endpoint: `GET /safety`, `GET /safety/trail`, `POST /safety/stop|release`, `GET /safety/risk/:id`

---

### Empat keadaan verifikasi

Dibedakan dengan sengaja — menyamakan `unverified` dengan `verified` persis kesalahan yang ingin dihapus:

| Keadaan | Arti |
|---|---|
| `verified` | Ada bukti nyata dunia berubah sesuai klaim |
| `failed` | Bukti menunjukkan klaim **tidak** benar |
| `unverified` | Belum ada verifier untuk tool ini |
| `skipped` | Risiko terlalu rendah untuk perlu dibuktikan |

Verifier yang sudah nyata: `writeFile` (ada + ukuran + hash isi), `createDirectory`, `deleteFile` (bukti = ketiadaan), `copyFile` (hash identik), `moveFile` (sumber hilang), `remember` (dapat dipanggil ulang), keluarga `http.*` (status 2xx/3xx), `http.download` (berkas ada + ukuran).

---

## Simbion (Rust core) — program S1–S12

Rencana induk: `docs/BUILD-PROGRAM.md`. Semua status di bawah diverifikasi dari kode dan hasil uji nyata di mesin ini.

| Area | Keadaan | Bukti |
|---|---|---|
| S1–S8 (Intent/pack, Presence 3D, twin/undo/instinct, mesh, redteam/honeypot, time-machine drift, companion) | **Selesai** | `docs/BUILD-PROGRAM.md` §7; test `intent_compiles_dsl_and_runs_through_bus`, `pack_export_import_roundtrip`, `skill_compiles_from_procedure`, `twin_snapshot_and_instinct_score_run`, `undo_restores_previous_file_version`, `remote_fleet_and_a2a_roundtrip`, `redteam_report_is_grounded_and_persisted`, `honeypot_logs_connections`, `companion_http_roundtrip_with_token` |
| S9 Knowledge graph + dreaming | **Selesai** | `simbion.memory`, `simbion/knowledge.rs`; test `knowledge_query_and_dream_consolidate` |
| S10 MCP server + robotics MQTT | **Selesai** | 26 tool `simbion.*`; robotics MQTT 3.1.1; test `mcp_exposes_simbion_tools`, `robotics_mqtt_publish_and_subscribe_roundtrip`; live `POST /mcp` via `scratch/verify_mcp_live.ps1` (`scratch/mcp-live-summary.json`): `initialize` 200 + sesi, `tools/list` 71 tool (26 `simbion.*`), 6 `tools/call` ok — `simbion.health` (`always_on:true`), `simbion.memory` (`op:list`, count 1), `simbion.taint` (`op:firewall` -> `tainted:true`, `verdict:TAINTED`), `simbion.robotics` (`MQTT 3.1.1`, `verified:true`), `simbion.sandbox` (`Damar.Simbion.Sandbox`, `capabilities:0`, `verified:true`), `simbion.remote` (`op:list`, `count:0`, `nodes:[]`) |
| S11 Prompt firewall, offline fallback, sandbox AppContainer | **Selesai** (model GGUF nyata belum diuji di mesin ini) | `taint.rs::firewall` dipanggil di loop tool; `local_reason::offline`; `simbion/sandbox.rs` + `native/sandbox-host/host.cs`; test `prompt_firewall_blocks_injected_tool_output`, `offline_fallback_or_honest_not_configured_without_provider`, `sandbox_status_and_dry_run_are_zero_capability`, live `sandbox_run_enforces_network_read_write_and_deny` |
| S11 sandbox live | **Terbukti** | `native\sandbox-host\sandbox-host.exe --app-container "Damar.Simbion.Sandbox" --ensure` -> `SANDBOXHOST ensure ready acl-caps=0` (exit 0); run AppContainer nyata: network/DNS/TCP denied, file grant read/write OK, ungranted `EPERM`, deny file/dir `EPERM`, listener tidak menerima koneksi; test Rust `sandbox_*`: 2 passed, 0 failed |
| S12 benchmark harness | **Selesai** (browser Chrome fallback Edge; owner menerima Edge) | `scripts/s12-bench.ps1`; `artifacts/s12-bench/report.json` (`ok:true`, `cargo_exit:0`, notepad/mspaint/explorer/edge `wired:true`+`verified:true`, `browser_used:edge`, `browser_fallback:true`, `cleanup:true`) |
| LAN exposure | **Selesai** | `.env`: `HOST=0.0.0.0`, `DAMAR_CORS_ORIGINS=http://<lan-ip>:3000,http://<tailscale-ip>:3000`; `ensure_dcd_daemon` memakai `.env` (override opsional `DAMAR_DCD_HOST`), test `dcd_daemon_bind_host_reads_env_override`. Rust Core (`rust/crates/damar-core/src/lib.rs`): `core_bind_addr()` membaca `DAMAR_RUST_HOST` (default `127.0.0.1`; live `0.0.0.0` dari `%APPDATA%\Damar\launch-damar.ps1`), `DAMAR_RUST_ALLOWED_HOSTS` opsional untuk hostname; guard `peer_loopback` + `http_authorized`: non-loopback hanya `/health` tanpa token, `/api/*`/`/mcp`/`/v1/*` wajib Bearer, `/api/r9/control/session-recover` dan `/control*` loopback-only; test `core_bind_addr_reads_env_and_defaults_loopback`, `host_allowlist_accepts_ip_literals_and_configured_hostnames`, `lan_peer_requires_token_and_never_recovers_session`. Firewall inbound Allow `Damar Core (Rust) 29623` (TCP 29623, `damar.exe`, Private/Public) + `Node.js JavaScript Runtime`. Bukti `scratch/verify_lan_exposure.ps1` -> `scratch/lan-exposure-summary.json` (`ok:true`) dan `scratch/verify_core_lan.ps1` -> `scratch/core-lan-summary.json` (`ok:true`): listen `0.0.0.0:3000` dan `0.0.0.0:29623`, `/health` 200 via `127.0.0.1`/`<lan-ip>`/`<tailscale-ip>`, API tanpa/salah token 401, dengan token 200, `session-recover` dengan Origin loopback palsu dari LAN 401, statis tanpa token 401, `/control/` dari LAN 403, Host spoof `evil.example` 403; dari WSL (network stack terpisah) `/health` LAN 200, `/health` Tailscale 200, API tanpa token 401 |
| S12 demo Paint via agent | **Terbukti** | `scratch/run_paint_demo.ps1` -> `scratch/paint-demo-summary.json`: turn `turn-1798793030122-b060f92f` COMPLETED, 4 tool call (focus, `uia.invoke` Pencil receipt `sa-7055178d212a19658987e5c3` VERIFIED, observe, `computer_use_act` drag+wait_for verified), `diff.changed:766`, `diff.ink:563`, screenshot `artifacts/paint-demo-damar.png` |
| Simbion batch 2 (58 ide) | **Sebagian besar selesai** | `docs/SIMBION-58-IDEAS.md`: 58 ide dipetakan — 23 selesai, 23 sebagian, 12 belum. Baru 2027-01-02: `simbion.canary`, `simbion.maintenance`, `simbion.world`, `simbion.fast`, `simbion.eval`, `simbion.guardian`, `simbion.av posture/selfcheck/trust`, `simbion.pack publish/market/install/rate`, `two_man_gate` di `simbion.act`, `remote fleet` paralel, `instinct contain`; test baru di `v2_tests.rs` (canary, maintenance, world, fast, eval, pack market, posture, selfcheck, guardian, two-man, contain) |
| `simbion.act` UIA receipt fix | **Selesai** | `simbion/bus.rs::uia_verified` memetakan `invoked`/`focused`/`verified`/`found` per operasi; test `uia_verified_maps_worker_fields_per_op` |

Test terbaru (2027-01-02): `simbion::` `267 passed; 0 failed; 12 ignored` (filter `simbion::`, `--test-threads=1`, `CARGO_EXIT=0`). Full workspace terakhir 2027-01-01: `478 passed; 0 failed; 19 ignored`.

Keputusan owner (2027-01-01):
- F-07: **biarkan seperti sekarang** — `riskPolicy.enforcement.enabled=false`, `pathPolicy.READ_ONLY=[]` tidak diubah.
- CORS/LAN: **ekspos LAN** — Node daemon port 3000 bind `0.0.0.0` dengan `DAMAR_TOKEN` wajib (uji tanpa token 401); origin CORS terbuka hanya untuk `http://<lan-ip>:3000` dan `http://<tailscale-ip>:3000`; Rust Core port 29623 diekspos lewat `DAMAR_RUST_HOST=0.0.0.0` dengan guard peer: non-loopback wajib Bearer, `session-recover` dan `/control*` loopback-only, same-origin hanya dipercaya dari loopback; firewall inbound rule `Damar Core (Rust) 29623` aktif.
- Remote sprint C/F: **izinkan host terkonfigurasi** — `fleet.json` saat ini `[]`; `simbion.remote list` mengembalikan `count:0`, jadi tidak ada host terkonfigurasi untuk dijalankan.
- Chrome S12: **terima Edge** sebagai bukti browser.
- Model GGUF lokal nyata belum tersedia (`llama-cli`/`*.gguf` tidak terpasang); jalur `local-llama.cpp` belum diuji nyata di mesin ini.

---

## Berikutnya

Semua P0–P2 di daftar lama sudah terpasang dan teruji. Yang tersisa:

1. **Melanjutkan rencana, bukan sekadar mencatatnya** (§30). Checkpoint kini
   merekam apa yang sudah terjadi; melanjutkan otomatis ditahan sengaja
   karena mengulang langkah berefek samping tanpa sepengetahuan pemilik
   melanggar Pasal 2.1. Butuh keputusan: mana yang aman diulang.
2. **Verifier untuk sisa tool coding** (§46). `code_commit`, `code_rollback`,
   dan `code_branch` sudah punya bukti independen dari git. `code_test`
   sengaja dibiarkan tanpa verifier: membuktikannya berarti menjalankan
   ulang seluruh test — mahal dan berefek samping.
3. **Memori sidecar Python** (Graphiti/Qdrant) — P3 di `directive-mapping.md`.
4. **Suara** - jalur lokal gratis aktif; sisa bukti mic dan speaker fisik owner.

---

## Terhambat

| Item | Penghambat | Dampak |
|---|---|---|
| Suara lokal | whisper-small-id q8_0 dan Supertonic 3 terpasang; Docker Kokoro/Piper lama bukan jalur aktif | Uji fisik owner tersisa |
| Neo4j, Qdrant, MinIO, PostgreSQL | Belum dipasang (disengaja — §107 instalasi bertahap) | Dibutuhkan mulai Milestone 0.2 |
| Rust/Tauri | Rust Core sudah berjalan di produksi (`D:\CargoTarget\damar\release\damar.exe`, port 29623 listen `0.0.0.0` dengan Bearer wajib untuk non-loopback) dan Node daemon port 3000 listen `0.0.0.0` (LAN exposure aktif); Tauri UI aktif | Chrome asli tidak terpasang (owner menerima Edge); fleet remote masih kosong; belum ada GGUF lokal untuk diuji; akses dari perangkat LAN fisik lain belum diuji dari mesin ini (router mengisolasi klien LAN; Tailscale tersedia) |

---

## Keterbatasan yang diketahui

| # | Keterbatasan | Sumber |
|---|---|---|
| 1 | **Tanpa GPU diskrit.** Inferensi lokal CPU-only: cold load 10,2 s, prompt eval ± 43 tok/s | Audit §2 |
| 1b | **Ukuran prompt = waktu.** Laju mesin ini: prompt eval **48,8 tok/dtk**, generasi **5,1 tok/dtk**. Setiap token yang tidak perlu dibayar dengan detik | Ukur 2026-08-12 |
| 1c | **Prompt sistem 812 token** dibayar pada setiap permintaan (± 17 dtk). Memangkasnya berarti mengubah kepribadian Damar — keputusan pemilik | Ukur 2026-08-12 |
| 2 | **C: tersisa 86 GB.** Data infrastruktur wajib ke D: | Audit §2 |
| 3 | **Router mengisolasi klien LAN.** Akses lintas-perangkat lewat Tailscale | Audit §6 |
| 4 | **IP LAN dari DHCP**, bisa berubah | Audit §6 |
| 5 | **Legacy nyaris tanpa tes** (1 berkas / 43.000 baris) — referensi, bukan fondasi | Audit §8 |
| 6 | **Image Docker pernah hilang sendiri** (dugaan: containerd snapshotter) | Audit §7 |

---

## Catatan kejujuran

Dokumen ini mencatat apa yang **benar-benar ada**, bukan yang direncanakan.

Implementasi yang berlaku berada di `C:\Workspace\Damar` (Node daemon + Rust core). Bila dokumen dan kode berbeda, kode dan hasil uji terbaru yang berlaku.

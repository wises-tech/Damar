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
| S9 | lulus lokal | Riwayat waktu dan folder, konsolidasi terjadwal. Lihat [bukti V12](../rust/COGNITION-V12.md). |
| S10 | terpisah | Belum dievaluasi dalam pengujian ini. |
| S11 | sebagian | Firewall dan jalur offline diuji. Model GGUF nyata dan cakupan sandbox penuh belum diverifikasi. |
| S12 | sebagian | Pengujian Edge terisolasi lulus. Penerimaan empat aplikasi Windows masih terbuka. |

Test terakhir: `cargo +stable-x86_64-pc-windows-msvc test -p damar-core --target x86_64-pc-windows-msvc simbion::` -> 228 passed; 0 failed; 9 ignored; `companion::` -> 1 passed; 0 failed.
Live: core port 29623 `/health` READY; `GET /api/presence` memuat `view.drift`; Companion port 29625 `health=200`, `page=200`, `js=200`, `noauth=401`, `auth=200`, `token_check={"authorized":true,"ok":true}`.

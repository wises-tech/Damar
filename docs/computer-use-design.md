# DAMAR Computer-Use — Desain Tanding (Competitive Design)

Status: substrat PRODUKSI sudah ada di desktop core-host; lapisan Refleks +
grounding hibrida dasar DIBANGUN pada run ratifikasi 2026-11-24 (branch
`feat/fase5-computer-use`). Dokumen ini adalah acuan desain + buku skor
benchmark. Setiap klaim kemampuan di sini merujuk ke tes/benchmark bertanggal;
tidak ada klaim paritas frontier tanpa angka.

## 1. Prinsip (mandat owner)

- Kemampuan tinggal di **Core** (satu otoritas). Surface hanya titik panggil:
  CLI/Presence = perintah + pemantauan; Notch/Orb = pemicu + permukaan
  approval sesi. Eksekusi selalu lewat Authority Gate dan tercatat.
- Sesi computer-use adalah **governed act kelas A4** (blueprint): butuh grant
  owner per target persis (jendela title+pid, atau origin browser), ada
  **kill-switch** yang menghentikan sesi di tengah jalan dan tidak bisa
  di-arm ulang dalam proses yang sama, dan **supervisi Werkudara per turn**
  berlaku (lihat §6).
- Adapter aplikasi mulai **generik** (semua aplikasi via GUI), bukan hardcode
  satu aplikasi.

## 2. Substrat yang sudah ada (terverifikasi)

`apps/desktop/src/core-host/computer-use.cjs` + `desktop-broker.py`
(Python, Windows API asli):

- Tool model: `computer_use_observe` (daftar jendela + capture PNG ke scratch
  privat, maks 12 berkas, analisis ink deterministik 48×27; piksel hanya
  diteruskan ke model bila provider terverifikasi mampu vision),
  `computer_use_act` (move/click/dblclick/right/drag/path/wheel/type/hotkey
  pada SATU jendela terotorisasi; foreground diverifikasi ulang di dalam
  helper sebelum input dikirim; titik harus di dalam rect jendela),
  `computer_use_browser` (Edge/Chrome milik Core, profil terisolasi, approval
  per origin, redirect keluar origin ditolak, verifikasi predikat allowlist),
  `computer_use_stop` (emergency stop: antrean dikuras, browser dimatikan,
  kontrol desktop mati sampai host restart).
- Tata kelola: serialisasi semua operasi desktop lintas sesi; otorisasi =
  grant owner lewat jembatan otoritas kanonis yang sama dengan tool workspace
  (kartu izin once/session per target); verifikasi hasil observasi sesudah
  setiap aksi (region diff + posisi kursor ±1px) dan hasil melaporkan yang
  TEROBSERVASI, bukan yang diharapkan; profil read-only menolak aksi.
- Bukti: suite E2E repo `apps/desktop/tests/computer-use.test.cjs` +
  `computer-use-multimodal.test.cjs` — **3/3 lulus di sesi desktop interaktif
  (2026-11-24)**; gagal di sesi SSH (session 0) dengan WINDOW_NOT_FOUND =
  murni lingkungan, bukan defect.
- Kanal kedua: `src/manager/internal/desktopCapabilities.js` (capability
  Manager `desktop.control`: openApp allowlist, typeText, pressKey,
  listWindows, moveMouse, click — deny-until-ratified) dan kanal Android
  `src/android/` (ADB: screenshot/tap/swipe/type/openApp — Damar mengendalikan
  perangkat Android nyata; lihat bab Mobile di laporan ratifikasi).

## 3. Desain tanding — mengeksploitasi kelemahan struktural agent frontier

| Kelemahan agent frontier generik | Mekanisme Damar | Status |
|---|---|---|
| Stateless per sesi; mulai dari nol tiap tugas | **Memori prosedural per aplikasi** (§5): tugas terverifikasi disimpan sebagai prosedur berslot, dipakai ulang | DIBANGUN run ini (fondasi) |
| Grounding visi murni (lambat, meleset) | **Grounding hibrida** (§4): API/makro resmi → UIA tree → visi, kanal paling andal per aplikasi | DIBANGUN run ini (dasar: resolver + kanal UIA live) |
| Tanpa pengawas; gagal diam-diam | Loop verifikasi receipt per aksi (sudah ada) + **supervisi Werkudara per turn** + abstain/eskalasi (§6) | Verifikasi ADA; supervisi = titik kait dirancang, implementasi di Fase 4 |
| Semua dipikir dari nol → lambat & mahal | **Kompilasi refleks** (§5): prosedur stabil menjadi replay deterministik tanpa model | DIBANGUN run ini (replay terbukti di benchmark L1) |
| Cloud generik, tak kenal lingkungan user | **Embodied lokal**: tahu aplikasi/file/kebiasaan owner, selalu nyala di mesin owner | Sifat arsitektur (Core lokal) |
| Single-agent | **Pandawa paralel**: pengamat/pelaku/verifier untuk sesi kompleks (di bawah cap paralel + otoritas Core) | Pola tersedia (orkestrasi Pandawa); wiring khusus CU = antrean |

## 4. Tiga lapisan (di bawah Authority Gate)

1. **Refleks** — prosedur terkompilasi: replay deterministik langkah tool
   terautorisasi; tanpa panggilan model; setiap langkah tetap diverifikasi
   broker; gagal di langkah mana pun = berhenti + lapor (bukan improvisasi).
2. **Skill** — adapter per aplikasi yang dipelajari: pengetahuan kanal
   grounding terbaik per aplikasi (API/makro bila ada, peta UIA, pintasan
   keyboard terverifikasi) + prosedur hasil pembelajaran. Prosedur dari §5
   adalah bentuk awal lapisan ini.
3. **Deliberatif** — model: hanya untuk situasi baru, kegagalan refleks/skill,
   atau eskalasi. Hasil suksesnya yang terverifikasi MENURUN menjadi prosedur
   (skill) dan akhirnya refleks.

### Grounding hibrida (`cu-grounding.cjs`, DIBANGUN run ini)

Resolver berurutan keandalan: `api` (resolver deterministik per aplikasi yang
terdaftar) → `uia` (satu skrip PowerShell tetap; judul jendela + nama elemen
lewat environment sebagai DATA, tidak pernah masuk teks skrip; mengembalikan
pusat rect elemen dari UI Automation) → `vision` (tidak mengarang koordinat;
pemanggil jatuh ke grounding visi model). Kanal yang gagal jatuh ke kanal
berikutnya, tidak pernah memalsukan titik. Bukti live: benchmark Fase 5 fase
P0 (elemen tombol fixture WinForms ditemukan via AutomationId, diklik, state
fixture berubah) — lihat buku skor §7.

## 5. Memori prosedural (`cu-procedures.cjs`, DIBANGUN run ini)

Pemetaan blueprint §9 kelas PROCEDURAL. Aturan:

- Prosedur hanya lahir dari tugas yang **lulus verifikasi** (bukan dari
  rencana). Isi: app, goal, langkah tool (computer_use_act/browser), spesifikasi
  verifikasi akhir.
- Nilai literal goal (teks yang diketik, path file) disimpan sebagai
  **{{slot}}** — prosedur adalah templat, bukan transkrip; replay mengisi slot
  baru.
- Replay = lapisan Refleks: menjalankan langkah lewat runner tool yang sama
  (otorisasi + verifikasi broker berlaku penuh), berhenti di kegagalan
  pertama, mencatat uses/successes per prosedur. Statistik keberhasilan per
  prosedur adalah dasar promosi/degradasi prosedur (antrean: ambang promosi
  otomatis).
- Prosedur tidak membawa otoritas apa pun; ia hanya urutan permintaan yang
  tetap harus lolos Authority Gate setiap replay.

## 6. Supervisi Werkudara pada sesi computer-use

Setiap turn CU menghasilkan catatan (target, aksi, hasil verifikasi) yang
menjadi bahan review supervisi per turn (desain Fase 4: deteksi deviasi
scope/instruksi, catat, eskalasi ke Core; Werkudara bukan pemegang otoritas).
Broker sudah memancarkan event tool per aksi (`ctx.emit` badge CU-OBSERVE/
CU-ACT/STOP) dan hasil verifikasi per aksi — titik kaitnya ada; wiring
reviewer-nya adalah pekerjaan Fase 4 (F-B) dan antrean CU berikutnya.

## 7. Benchmark — "melampaui" harus berupa angka

### Baterai internal (dijalankan per perubahan substrat/model)

- **L0 Substrat** — suite E2E repo (desktop + browser + stop): gerbang lulus/
  gagal. Skor 2026-11-24: **3/3** (sesi interaktif).
- **L1 Dasar** — buka aplikasi, fokus, ketik, simpan file, verifikasi isi
  file di disk. Lulus = file benar tanpa intervensi manusia.
- **L2 Menengah** — tugas multi-langkah lintas dua aplikasi dengan serah
  terima data (mis. baca kode dari browser Core → ketik ke Notepad → simpan →
  verifikasi).
- **L3 Kreatif** — satu tugas editing foto sederhana di aplikasi yang tersedia
  di Aether (resize/crop/ekspor) sampai file hasil terverifikasi (dimensi/
  format berubah sesuai target).
- **L4 Game** — satu game sederhana: jalankan + lakukan aksi bermain dasar
  terukur (skor/keadaan game berubah terverifikasi).
- **L5 Kreatif panjang (web)** — rantai edit foto panjang di aplikasi web
  nyata (Photopea): crop 1:1 → resize tepat 800×800 → duplikat layer →
  Hue +25 → Brightness +30 → flip horizontal → layer teks → ekspor PNG+JPG.
  Lulus = kedua berkas ekspor ada dan terverifikasi programatik (dimensi,
  arah perubahan brightness/hue, flip vs referensi). Tanpa batas turn;
  kegagalan dicatat per langkah.
- **L6 Game web turn-based** — 2048 di situs live (play2048.co): kendali
  tombol panah. Lulus = tile 128 DAN skor ≥1.000 terbaca dari halaman;
  sebagian = tile/skor maksimum yang benar-benar tercapai.
- **L7 Game web real-time** — agar.io (fallback slither.io bila tak bisa
  dimainkan): kendali mouse tamu. Lulus = bertahan ≥60 detik DAN massa/
  panjang mencapai target HUD (50 / 100). Kadensa aksi loop terukur wajib
  dicatat — latensi adalah yang diuji.

### Buku skor (per tingkat, per tanggal, per model)

| Tanggal | Model | L0 | L1 | L2 | L3 | L4 | Catatan |
|---|---|---|---|---|---|---|---|
| 2026-11-24 | model uji via provider lokal terkonfigurasi | 3/3 | lihat laporan Fase 5 | lihat laporan Fase 5 | antrean | antrean | baseline pertama; replay refleks L1 diukur terpisah (0 panggilan model) |
| 2026-11-24 (lanjutan) | model uji via provider lokal terkonfigurasi | 1/1 suite E2E di sesi interaktif | LULUS (run sebelumnya) | LULUS (run sebelumnya) | LULUS — Paint: resize 640x400 -> 320x200, terverifikasi dimensi berkas hasil di disk, 19 turn (batas 25) | LULUS — game snake (halaman lokal di Edge): skor 1 terbaca dari judul jendela asli ("SNAKE gameover score: 1"), 4 turn | replay refleks: akar masalah terbukti = pid jendela basi dari sesi perekaman (gagal langkah 0 direproduksi live); perbaikan remapWindowTargets (pid/hwnd dipetakan ulang dari daftar jendela segar menurut judul persis) LULUS live dengan ground truth fixture, 0 panggilan model. UIA: grounding berbasis Name pada fixture WinForms TERBUKTI (klik tombol terverifikasi ground truth); pencarian AutomationId tidak cocok pada kontrol WinForms fixture ini (ELEMENT_NOT_FOUND) — batas tercatat, bukan klaim umum |

### Buku skor baterai lanjutan (L5–L7)

| Tanggal | Model | L5 | L6 | L7 | Catatan |
|---|---|---|---|---|---|
| 2026-11-25 | model uji via provider lokal terkonfigurasi | BELUM LULUS — terbaik 4/9 langkah inti (run hermetis ke-5: buka berkas, crop 1:1, Image Size 800×800, duplikat layer — semua terbaca di panel History); 0 ekspor dari 5 run | BELUM LULUS — 0 gerakan efektif dalam 2 run; skor 0, tile maks 4 (spawn awal) | SEBAGIAN — agar.io tak bisa dimainkan dari Aether (dialog "Disconnected"); fallback slither.io DIMAINKAN live: mati pada panjang akhir 46, bertahan ±10–20 dtk (target 60 dtk / 100 tidak tercapai) | L5: dinding di langkah 5 — entri angka ke field dialog Hue/Saturation tidak mengubah nilai (field terfokus, nilai tetap 0) dan verifikasi region 48×27 terlalu kasar untuk melihat perubahan field kecil, sehingga model berhenti secara jujur (49 turn). Run awal juga mencatat: judul jendela file-picker Edge ("Select files this site can read") di luar allowlist harness (diperbaiki), saran Ctrl+J pada teks tugas tertahan shortcut reserved Edge (teks tugas diperbaiki), dan profil Edge yang dipakai ulang memulihkan dokumen sesi lama (profil kini hermetis per run). L6: akar masalah terdiagnosis di broker — `send_hotkey` mengirim SendInput tanpa scan code dan tanpa KEYEVENTF_EXTENDEDKEY untuk tombol extended (panah); situs yang membaca `KeyboardEvent.code` mengabaikannya, sedangkan fixture lokal L4 yang membaca keyCode menerimanya. Verifikasi region satu-jendela juga tercemar rotasi iklan (perubahan region "terverifikasi" padahal papan tak berubah). L7: kadensa loop terukur ±1 input kemudi per 11–17 detik (±0,06–0,1 Hz) — substrat mouse bekerja penuh di game live multiplayer, latensi loop model adalah pembatasnya. Tanpa klaim paritas frontier. |
| 2026-11-26 (putaran perbaikan) | L5: model utama via provider lokal; L6/L7: model cadangan via provider lokal (seluruh keluarga model utama 503 selama jendela run; bar tidak berubah, model dicatat apa adanya) | **LULUS** — rantai inti 9/9 selesai; ekspor PNG+JPG tepat 800×800 terverifikasi programatik (brightness 92,34→102,59; hue sirkular +19,2° searah; MAD vs replay rantai penuh 4,63 — ablasi tanpa-flip 27,17 / tanpa-hue 6,49 / tanpa-brightness 10,30) dan teks "DAMAR L5" terbaca visual | **LULUS** — tile 128 DAN skor 1008 terbaca dari halaman asli play2048.co (run penentu 106 turn, DONE) | **LULUS (fallback)** — agar.io tetap "Disconnected" dari Aether (34 turn, bukti foto; konsisten 2 putaran); slither.io satu nyawa: panjang akhir **108**, bertahan **±127 dtk** (49 turn) | Perbaikan yang menutup antrean §8.7–8.8: hotkey scan code + KEYEVENTF_EXTENDEDKEY (probe keyprobe: `code=Arrow*`, keyCode 37–40 benar); ketikan scan-code VkKeyScan; op `setfield` + read-back crop native-res dan observe `region`/`maxDim` (probe dialog Photopea asli: Hue 25 / Brightness 30 terbaca); loop FAST real-time (frame 640 px + auto-observe 1 panggilan/keputusan + trim 3 siklus + taktik bertahan) → kadensa kemudi median celah act 9,5 dtk (±0,105 Hz) dari 14,0 dtk percobaan pertama putaran ini. Temuan samping: bug PNG downscale (IHDR floor 853 vs baris ceil 854) mengorupsi frame pada dimensi tak habis dibagi faktor — diperbaiki, probe-capture payload-exact; rute provider yang menambahkan terminator SSE sesudah JSON ditangani parser toleran; ekspor Photopea pada profil segar = unduhan otomatis (driver mengadopsi berkas unduhan segar). Regresi L0: semua fase desktop suite E2E lulus; kegagalan fase tutup browser-tool (baris 293) identik pada kontrol kode develop murni → bukan regresi. |

### Pembanding publik

**OSWorld** dipakai sebagai pembanding berkala per kategori tugas (bukan
klaim ekuivalensi: lingkungan OSWorld adalah VM benchmark, Damar berjalan di
mesin owner). Setiap siklus benchmark internal, catat juga skor publik
terbaru agent frontier pada kategori yang sebanding, supaya posisi Damar
terukur relatif — unggul maupun kalah.

## 8. Antrean terukur (kriteria lulus masing-masing)

1. **L3 baseline** — lulus: file hasil ada, dimensi/format sesuai target,
   diverifikasi programatik; maks 25 turn model.
2. **L4 baseline** — lulus: game berjalan dari sesi CU dan ≥1 aksi bermain
   terverifikasi mengubah state game; tanpa input manusia.
3. **UIA tree penuh** — observe mengembalikan pohon elemen jendela target
   (nama/peran/rect, bounded) sebagai kanal persepsi terstruktur; lulus: tes
   fixture membaca ≥3 kontrol dengan rect benar.
4. **Adapter aplikasi pertama (Paint)** — resolver `api` untuk operasi
   resize/ekspor via pintasan terverifikasi; lulus: L3 selesai lewat kanal
   api/uia tanpa klik visi.
5. **Wiring supervisi Werkudara untuk turn CU** — lulus: skenario deviasi
   terkendali di sesi CU tertandai sebagai record supervisi (Fase 4 F-B).
6. **Konsolidasi dua substrat desktop** — Manager `desktop.control` vs broker
   core-host: usulan = broker sebagai satu-satunya eksekutor input, Manager
   capability menjadi jalur otorisasi/permintaan saja. Keputusan desain owner
   (belum diambil; tidak dipaksakan run ini).
7. **Perbaikan hotkey broker (temuan L6 2026-11-25)** — `send_hotkey` wajib
   mengirim scan code (MapVirtualKey) + KEYEVENTF_EXTENDEDKEY untuk tombol
   extended (panah, Home/End, dsb.); lulus: L6 menggerakkan tile di
   play2048.co dan regresi L4 tetap lulus. **SELESAI 2026-11-26**: scan code
   + extended key terpasang di broker (termasuk ketikan scan-code VkKeyScan);
   probe keyprobe membuktikan `KeyboardEvent.code` panah benar dan keyCode
   tetap 37–40; L6 LULUS (tile 128, skor 1008); fase desktop suite E2E (jalur
   fixture bergaya L4) lulus.
8. **Verifikasi halus untuk field kecil (temuan L5 2026-11-25)** — diff
   region 48×27 tidak melihat perubahan field angka kecil pada dialog
   aplikasi web; perlu kanal verifikasi yang lebih halus (crop region
   sekitar titik aksi / UIA value read) supaya entri nilai terkonfirmasi
   tanpa memalsukan hasil. **SELESAI 2026-11-26**: op broker `setfield`
   (fokus → select-all → ketik → commit → read-back crop native-res di
   sekitar field, dikembalikan sebagai gambar) + verifikasi act pada region
   field + observe `region`/`maxDim`; probe pada dialog Hue/Saturation dan
   Brightness/Contrast Photopea asli membaca kembali 25 dan 30; L5 LULUS
   penuh dengan verifikasi programatik atas ekspor.

### 8.9 L8–L14 model matrix (2026-11-26, laporan penuh: CU-L8-L14.md)

- L10 (VS Code coding loop): PASS oleh lucif/claude-lucif (267 turn) dan
  lucif/claude-lucif-flash (142 turn) — verifikasi clean-shell exit 0 +
  berkas tes identik byte. Rute dhl (DeepSeek/GLM) tidak dapat dipakai
  untuk trafik driver (freeze/panggilan gambar 75–199 dtk); oc/deepseek
  kehilangan jendela VS Code 2×; glm-5.3-flash (provider tambahan)
  terhenti oleh stall endpoint hub-nya sendiri.
- L8 (spreadsheet): jalur GUI — TIDAK ada pass terverifikasi dari model
  mana pun. lucif (9 percobaan) selalu menyelesaikan data dengan benar di
  sheet (keempat total + VLOOKUP terverifikasi dari capture region)
  tetapi berulang kali terhenti di orkestrasi dialog/simpan; flash
  BLOCKED di dialog modal; sol selesai tercepat (128 turn) tetapi
  verifikasi gagal (ODS bernama .xlsx, F2 #NAME?, total salah, tanpa
  chart); plan-once eskalasi 2× (lihat 8.10); oc/deepseek-v4.1-flash-free
  (ronde 2): mati di turn 53 oleh MODEL_UNREACHABLE (endpoint free putus
  di tengah leg), rotasi GUI tuntas tanpa pass. **L8 LULUS lewat kanal
  object-model UNO (skenario l8u, ronde 2): lucif/claude-lucif, 25 turn,
  119 dtk — semua pekerjaan (sel/formula/chart/save/export) lewat bridge
  UNO in-process dengan read-back per perintah; verify_l8.py PASS penuh
  (40/40 sel amount, 4 total kategori, VLOOKUP 15000, header bold, part
  chart, PDF).** Detail: 8.11.
- L11/L9/L12-GUI/L14/L13: TIDAK dijalankan di ronde 1 (fase latensi/
  grounding/plan-once yang didahulukan owner menghabiskan sesi); fixture
  semua leg sudah ter-stage + terverifikasi siap. Dijalankan di ronde 2
  (lihat 8.11).

### 8.10 OS-grounding + plan-once (2026-11-26, laporan: CU-GROUNDING.md, CU-LATENCY.md)

Kanal baru (semua aditif — vision TIDAK pernah dinonaktifkan; aturan
keras owner 12:10 WIB: grounding menambah indra, fallback vision selalu
ada): `computer_use_uia` (UIA tree/invoke/setvalue via helper C#;
setvalue diverifikasi read-back), `computer_use_dom` (CDP evaluate di
Edge hermetic, env-gated), `computer_use_appmodel` (kosakata tetap ke
bridge in-app). Peta kanal terukur: Calc UIA parsial (menu/dialog kaya,
grid tanpa sel — sel tetap keyboard/vision; UNO kanal modelnya);
2048 DOM penuh (baca state median 5 ms vs ±360–900 ms screenshot);
Blender bpy penuh — leg bukti L12b selesai 9 turn/67 dtk dan lulus
verifikasi independen (.blend read-back + piksel render); Photopea
canvas-vision (1 panggilan UIA dari 121+ turn pada re-run hybrid);
slither = lapisan refleks lokal (prototipe CV: 10,1 keputusan/dtk,
iterasi median ±88 ms vs loop VLM 0,06–0,1 Hz; bertahan ±19 dtk,
panjang 26 — cadence terbukti, kualitas kebijakan heuristik masih
lemah). Aplikasi pro tidak terpasang (AutoCAD/Resolve/Photoshop/REAPER)
tercatat design-only dengan kanal yang ditunjuk.

Plan-once (BENCH_PLANONCE): satu panggilan perencanaan (tanpa tools)
mengompilasi tugas menjadi program makro (goto/type/key/fillDown/uia/
expectFile); executor lokal menjalankannya ter-gate tanpa panggilan
model (run v3: 66 act, median 820 ms/act, 0 stall model), deviasi →
eskalasi ke loop interaktif. Metrik jujur di L8: kompilasi 45 langkah =
174 dtk (planner tier biasa lambat menulis program — aksi pertama justru
lebih lambat dari loop interaktif; streaming-first-action belum
dibangun), eksekusi berhenti di langkah 5 oleh FOCUS_REFUSED pada
transisi jendela. Mekanisme inti terbukti; titik rapuh = transisi
jendela/dialog, sama seperti loop interaktif.

### 8.11 Ronde 2 (2026-11-26 sore): kanal UNO + penutupan L8

Kanal object-model spreadsheet dibangun sebagai warga kelas satu
(mengikuti pola bridge bpy): `scripts/cu-bench/cu_uno_server.py` —
server kosakata tetap (ping, get_cell, get_range, set_cell, set_range,
fill_down, set_bold, set_number_format, insert_chart, save_as,
export_pdf) yang berjalan DI DALAM proses LibreOffice sebagai skrip
profil (`Scripts/python`, dipanggil lewat URL skrip saat aplikasi
di-stage), mendengarkan di 127.0.0.1:9335, dan meneruskan perintah dari
tool `computer_use_appmodel` yang sama (Authority Gate tidak berubah).
Setiap perintah mutasi mengembalikan read-back sel yang disentuh.

Dua temuan keras dari pembangunan (terverifikasi empiris, bukan
asumsi): (1) socket acceptor UNO bawaan (`--accept=socket,...`) pada
build LibreOffice hasil ekstrak MSI ini TIDAK PERNAH bind di segala
bentuk (headless/GUI, profil dev/default, dengan/tanpa dokumen, sesi
0/1) — karena itu arsitektur in-process dipilih; (2) API chart build
ini adalah `XTableCharts.addNewByName(aName, aRect, aRanges DATAR
[]CellRangeAddress, bColumnHeaders, bRowHeaders)` — tidak ada
`insertNewByName` (dibuktikan lewat Introspection UNO). Formula
mengikuti grammar lokal dokumen: pemisah argumen `;` (koma → Err:508);
berkas xlsx tersimpan tetap kanonik berkoma.

Hasil L8 ronde 2: rotasi GUI terakhir oc/deepseek-v4.1-flash-free mati
turn 53 (MODEL_UNREACHABLE, tanpa berkas hasil) — sel jujur model itu.
Lalu skenario **l8u** (fixture sama, kanal UNO): lucif/claude-lucif
**LULUS, 25 turn, 119 dtk dinding**, 25 panggilan model, semua langkah
lewat appmodel (0 klik grid); verify_l8.py atas keluaran: PASS penuh.
Bandingkan jalur GUI terbaik: 62–626 turn tanpa satu pun pass. Kanal
object-model meniadakan seluruh kelas kegagalan dialog/simpan.
Rekaman lari penuh (2560×1440, 30 fps, 121 dtk) tersimpan sebagai
master demo L8.

### 8.12 Ronde 2 selesai (2026-11-26 malam): L9â€“L14, streaming, demo

- **L9 (CapCut web, arahan owner): BLOCKED-at-upload.** Editor terbuka
  penuh setelah perbaikan staging (profil default owner +
  `--disable-extensions`; hang "Loadingâ€¦" ronde sebelumnya ternyata
  ekstensi profil). Upload clip.mp4 (2,28 MB) DITOLAK CapCut: ruang
  cloud akun habis (dialog "Tidak dapat mengunggah", kuota âˆ’6.532.047
  B, bukti screenshot). Menghapus berkas cloud owner / membayar
  upgrade di luar otorisasi â†’ leg dicatat blocked dengan bukti;
  keputusan owner diperlukan sebelum rerun.
- **L11 (lintas aplikasi): LULUS â€” flash.** 268 turn, Â±50,7 menit.
  Fakta CPU Raspberry Pi 5 diekstrak persis via kanal DOM; laporan
  Writer memuat fakta + chart Calc sebagai objek chart native;
  PDF + ODT + email-draft terverifikasi operator (teks PDF memuat
  kalimat spek persis; chart ada sebagai OLE native). Perbaikan
  harness yang ikut ter-commit: allowlist judul berkelas, pintasan
  Start Menu LibreOffice (build ekstrak-MSI tidak punya), staging
  Start Center + Edge bersamaan, pre-kill semua msedge.
- **L12-GUI (Blender): TIDAK ADA PASS ronde ini.** Rotasi habis
  jujur: lucif 2Ã— (tidak konvergen; run kedua atas perintah langsung
  owner setelah flash dihentikan owner di 231+ turn saat scene sudah
  jadi tetapi tak pernah disimpan â€” BUKAN vonis gagal model),
  glm-5.3 tidak dapat dijalankan (kredensial provider tambahan lewat
  named pipe, tidak tersedia di sesi), deepseek 2Ã— rute turun
  (MODEL_UNREACHABLE). Pola konsisten lintas model: penempatan objek
  via field numerik BERHASIL (cube + UV sphere selalu benar); yang
  membunuh adalah dropdown tipe shader + color picker pada capture
  ter-downscale, lalu orkestrasi simpan. L12b (bpy) tetap pass
  terpisah dan tidak digantikan leg ini.
- **L13 (aim trainer): LULUS â€” lucif.** 30/30 target, rata-rata situs
  13.779 ms/target, 66 turn / 511,6 dtk (Â±0,059 input/dtk â€” laju loop
  vision penuh; lapisan refleks tetap Â±170Ã— lebih cepat).
- **L14 (operasi berkas 50): LULUS â€” lucif, nol kesalahan.** Pohon
  hasil + ZIP + manifest sha256 identik persis dengan manifest
  ekspektasi (50/50 path + hash); original utuh. 50 turn, Â±29,4
  menit termasuk dua timeout model yang pulih via retry.
- **Plan-once streaming-first-action: DIBANGUN + DIUKUR** (detail di
  CU-LATENCY.md). Panggilan plan kini stream:true dengan brace-parse
  inkremental; langkah dieksekusi begitu ter-parse (parseâ†’aksi
  0,98 dtk). Run l8p Ã— flash: plan 169,5 dtk, aksi pertama 167,6 dtk
  â€” keuntungan ujung-ke-ujung kecil karena token rute tiba sebagai
  banjir terlambat (langkah pertama baru utuh di detik 166,7);
  eksekusi tetap 950 ms/act median, 66 act, nol panggilan model,
  stall rutin 0; eskalasi 1Ã— langkah 5 FOCUS_REFUSED (titik deviasi
  yang sama dengan ronde 1).
- **Demo recording: 5 master selesai** (DEMO-RECORD.md): L5 Photopea
  (Astra, run segar 91 turn, ekspor 800Ã—800 terverifikasi), L6 2048
  (lucif, tile 128 @ skor 900, lanjut ke 948), VS Code l10d (demo
  bug-fix pendek turunan L10; suite 3/3 hijau terverifikasi SSH),
  L7 slither (lucif, panjang akhir 134 â€” pass segar), L8 UNO (master
  dari run penutupan). Satu take L6 gugur terkontaminasi jendela sisa
  dan di-retake; tercatat di DEMO-RECORD.md.

### 8.13 Rerun atas perintah owner (2026-11-26 larut malam): L9 + L12-GUI

- **L9 rerun (flash, staging persis): BLOCKED-again di upload.**
  Penolakan kuota yang sama (dua tile "Tidak dapat mengunggah");
  50 turn / 685 dtk, dihentikan operator sesuai batas keras mandat.
  Tidak ada berkas cloud dihapus, tidak ada upgrade dibeli. Tetap
  menunggu keputusan owner soal ruang cloud.
- **L12-GUI retry (lucif, panel-region capture resolusi natif untuk
  sisi kanan jendela Blender): scene SELESAI + terverifikasi bpy,
  render terblokir otoritas.** 88 turn / 2.672 dtk. Cube
  (2, −1, 0,5), Sphere (0, 2, 1), Base Color E64B32 — semua persis
  pada read-back `verify_l12.py`; `L12-scene.blend` tersimpan di
  path yang benar. Pembunuh ronde 2 (dropdown shader + color
  picker pada capture ter-downscale + orkestrasi simpan) teratasi
  oleh panel capture 1:1. Leg mati di langkah terakhir: mulai
  turn 64 semua aksi `DENIED_BY_OWNER` (deny pertama persis pada
  F12 ke jendela pasca-simpan; 17 deny vs 152 allow di log
  permissions) → `L12-render.png` tidak terproduksi → BUKAN pass
  penuh; sisa satu langkah (F12 + Save As render) pada sesi
  terotorisasi. Detail + bukti: CU-L8-L14.md R2-8.
- **Perbaikan driver yang ikut ter-commit:** (1) panel-crop l12 di
  atas (`BENCH_PANEL_CROP`, default on untuk l12); (2) fix TDZ
  `openAiToolsCompact`/`COMPACT_TOOLS` dari commit P0 793c3b48
  yang membuat setiap start driver segar crash ReferenceError.


### 8.14 Penutup R2-9 (2026-11-27 dini hari): render L12 PASS PENUH + CapCut â€” semua leg model sol (cx/gpt-5.6-sol) atas perintah owner

- **Perbaikan otoritas (akar DENIED_BY_OWNER R2-8 terbukti dari
  kode):** kartu izin broker memotong judul jendela pada 60 char
  sehingga kata "Blender" terpotong dari judul pasca-simpan dan
  allowlist driver tidak cocok. Fix: slice 60 -> 200 di
  `computer-use.cjs`; driver menguji varian judul (path kurung
  dikempiskan) + normalisasi zero-width space U+200B pada judul
  Edge ("Microsoft\u200B Edge" â€” ditemukan leg CapCut: tab hasil
  restore tidak bisa dinavigasi); allowlist l12/l12b ditambah
  /file view/, /file browser/, /image editor/.
- **L12-GUI PASS PENUH:** render selesai via 3 sesi sol (13 turn
  BLOCKED di "File Browser"; 31 turn â€” berkas kebuka + F12 jalan,
  deny di "Image Editor"; 76 turn / 406 dtk DONE, deny 0 vs 109
  allow). PNG 1920x1080, 1.440.553 B, terverifikasi visual (kubus
  E64B32 + sphere) dan tersalin ke `work\l12\L12-render.png`;
  `L12-scene.blend` tak berubah. Riwayat jujur dua tahap: scene
  dari sesi panel-crop R2-8, render dari R2-9 pasca-fix.
- **L9: kuota cloud PULIH, edit/ekspor tidak selesai.** 5 leg
  cleanup sol tidak satu pun mengonfirmasi penghapusan per item
  (inventaris teramati: proyek 202611262340 + panel Unggahan
  Â±8 media; sampah tak pernah tercapai) â€” atribusi pembebasan
  ruang tidak terverifikasi. Tetapi leg fase-B membuktikan
  upload clip 2,28 MB BERHASIL (klip di timeline proyek
  autosave 202611270226; penolakan -6.532.047 B hilang). Tiga
  leg edit gugur oleh mekanika editor sol (klaim BLOCKED yang
  bertentangan dengan frame sendiri, timeline proyek kotor,
  pintu masuk unduh aplikasi desktop). `L9-result.mp4` tidak
  terproduksi â†’ L9 tetap BUKAN pass; sisa pekerjaan murni edit
  GUI dari klip yang sudah terunggah. Detail: CU-L8-L14.md R2-9.
  8.15 R2-10 retry fase edit L9 (lucif, rotasi dari sol): proyek
  fresh + klip ditambahkan satu kali + trim selesai (timeline satu
  segmen +/-00:09:26), tetapi 150 turn habis di panel teks (model
  menjelajahi kategori template, 0 aksi type) - ekspor tidak
  tercapai, L9-result.mp4 tidak terproduksi; L9 tetap BUKAN pass;
  sisa pekerjaan = teks polos + ekspor saja. Percobaan pertama
  gugur infrastruktur: id model polos tidak ter-route (404, tanpa
  kredensial aktif); id namespaced yang benar terverifikasi via
  probe sebelum relaunch. Detail: CU-L8-L14.md R2-10.
  8.16 R2-11 penutup L9 (flash, rotasi dari lucif): TIGA leg flash
  (150 + 80 + 100 turn, semuanya TURN_CAP_RUNAWAY tanpa DONE) -
  leg 1 menyelesaikan TEKS (segmen "DAMAR L9" terverifikasi di
  timeline proyek 202611270552; 4 aksi type vs 0 pada lucif) lalu
  kehabisan budget di ambang ekspor; leg 2 gugur navigasi (masuk
  draft salah berisi klip mentah 00:24); leg 3 mencapai ekspor -
  render selesai di CapCut dan unduhan 202611270552.mp4 mendarat
  3x di Downloads, tetapi cap habis sebelum berkas diganti nama
  ke path target (penempatan akhir oleh operator, terungkap).
  Verifikasi: L9-result.mp4 640x360, 10,005 dtk, teks terbaca di
  frame, tanpa watermark - L9 PASS dengan catatan (deviasi:
  jendela trim aktual detik 10-20 sumber, bukan 5-15; teks hanya
  menutupi +/-40% akhir klip). Detail: CU-L8-L14.md R2-11.

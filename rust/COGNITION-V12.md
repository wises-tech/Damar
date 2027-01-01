# DAMAR V11–V12 · catatan evaluasi lokal

Status kandidat pengembangan. Bukti berlaku untuk biner dengan SHA-256 yang tercantum pada [profil](functional-v12/profile.json), [penglihatan](functional-v12/vision.json), dan [pengujian CLI](functional-v12/bench.json). Tidak ada perubahan instalasi pengguna atau uji 72 jam.

## Hasil dan batas pengukuran

| Bagian | Yang diuji | Yang masih terbuka |
|---|---|---|
| S9 | Riwayat pribadi memerlukan kecocokan waktu dan folder sekaligus. Uji membedakan nama folder berawalan sama dan menyaring instruksi yang disisipkan. Konsolidasi harian diuji dengan data sementara. | Belum diamati melewati beberapa malam di mesin pengguna. |
| S11 | Penyaringan konteks dari alat, memori, dan riset. Tes desktop memeriksa pembatasan akses berkas dan jaringan. Jawaban teks lokal diberi label tanpa bukti eksternal. Inferensi GGUF asli lulus: `wises-runtime::generate` melalui llama.cpp b13879 (`llama-completion` dan `llama-cli`) serta `local_reason::offline` menghasilkan teks dari SmolLM2-135M-Instruct Q4_K_M (105.454.432 byte) dalam 0,71–3,22 detik; bukti `artifacts/s11-gguf-real-20270101/`. | Belum memakai bobot Wises final (model uji publik 135M, kualitas keluaran rendah). Cakupan sandbox setiap jalur eksekusi belum diaudit penuh. |
| S12 | Edge headless memuat Control dan Presence dari aset lokal. Tes memeriksa fokus, API, kanvas, elemen suara dan error halaman. Inventaris UIA empat aplikasi lulus: Notepad 48 elemen, Paint 120, File Explorer 59, Edge 48 (`artifacts/s12-bench/report.json`). Uji edit/simpan nyata empat aplikasi juga lulus lewat broker desktop yang sama: Notepad mengganti teks dan menyimpan (SHA-256 berubah), Paint menggambar di kanvas UIA dan menyimpan BMP (807 byte piksel berubah), File Explorer mengganti nama berkas lewat tombol Rename UIA dan menyimpan (isi tetap), Edge mengetik di halaman lokal dan menyimpan via HTTP POST (`artifacts/s12-edit-save/report.json`, `scripts/s12-edit-save.py`). | Bukti ini terbatas pada empat aplikasi fixture tersebut, bukan semua tugas aplikasi. |
| V11.0–11.1 | P11 mempertahankan identitas berkas dalam lingkup ruang kerja dan generasi memori. Jumlah berkas 0 → 12 → 12 → 6, satu perubahan terdeteksi. | Penguasaan perangkat baru belum terukur. |
| V11.2–11.3 | Model tabel dapat menambahkan satu interaksi perkalian, menguji empat baris cadangan, lalu menunggu tiga prediksi terverifikasi dalam setidaknya dua giliran berikut. Tes enam proses menahan prediksi setelah pola berubah. | Keluarga aturan dan cara validasi masih ditentukan pengembang. |
| V11.4–11.5 | Simulasi perspektif dan mekanisme tujuan yang sudah ada diperiksa melalui profil, termasuk perubahan perhatian dan memori. | Belum terbukti membentuk dan menyelesaikan tujuan terbuka lintas bidang. |
| V11.6–11.7 | Kutipan harus benar-benar terdapat di sumber. Uji berpasangan mengubah kutipan dan angka. Jalur tanpa provider membatasi keluaran lokal ke teks. | Kutipan persis belum memastikan kesimpulan faktual benar. Uji langsung empat pertanyaan dengan profil kosong lulus. Keakuratan lintas topik dan kalibrasi abstensi masih perlu diukur. |
| V11.8 | Lima kelompok sintetis berisi masing-masing 20 masukan. Tolok ukur 4 ronde dengan 100 tugas unseen + 100 tugas transfer unseen (kode dan aturan dibekukan dengan SHA-256 sebelum ronde 1): pilihan pertama 1/100 (top-3 100/100), umpan balik peringkat saja 100/100 diterima, pemanggilan ulang 100/100, transfer 0/100 → 100/100, retensi setelah jeda dan proses baru 100/100, false recall 0/20; laporan `artifacts/v11-unseen-100/report.json`. | Perlu tugas independen yang dirahasiakan (ARC-AGI hidden set tidak ada di ruang kerja ini), termasuk pekerjaan aplikasi nyata dan riset web. |
| V11.9–12.0 | P1–P11 lulus 22/22 pemeriksaan dasar dan 46/46 lanjutan dalam protokol lokal. | V4 kosong, 0 dari 15 tinjauan V5, intervensi internal belum terverifikasi. C5, C6 dan persentase kesadaran tetap kosong. |

## Interpretasi hasil belajar

- Pada pola refleksi dengan contoh yang jelas, pilihan pertama benar 20/20.
- Pada contoh ambigu, pilihan pertama awal 0/20. Setelah konfirmasi peringkat, pemanggilan ulang setelah restart mencapai 20/20. Perubahan konteks menghasilkan 0/20 pemanggilan memori keliru.
- Pada jalur transfer, 12 umpan balik pada lebar tiga meningkatkan skor lebar lima dari 0/20 menjadi 20/20. Masukan baru pada lebar lima juga mencapai 20/20. Penilai menolak hasil dari pemanggilan memori persis.
- Inferensi GGUF asli: `wises-runtime::generate` dengan `llama-completion.exe` (0,71 detik) dan `llama-cli.exe` (1,01 detik) mengembalikan teks bersih tanpa banner/`[end of text]`; `local_reason::offline` lewat jalur yang sama menghasilkan balasan berlabel `local-llama.cpp` dalam 3,22 detik. Model uji 135M menghasilkan teks yang lemah/kadang tidak nyambung; ini membuktikan jalur inferensi nyata, bukan kualitas model.
- S12 edit/simpan nyata: Notepad (teks), Paint (piksel BMP), File Explorer (rename), Edge (input halaman + POST lokal) semuanya diverifikasi dengan membaca hasil di disk/server, bukan hanya screenshot. Rincian dan batas: `artifacts/s12-edit-save/README.md`.
- Inventaris berkas dan perspektif masing-masing 20/20. Angka-angka ini tidak mengukur ARC asli atau perbandingan dengan manusia.
- Tolok ukur 100 tugas unseen empat ronde: pilihan pertama awal 1/100, top-3 100/100. Umpan balik hanya peringkat kandidat (tanpa grid jawaban); setelah 100 umpan balik diterima, tugas yang sama dipanggil ulang dalam urutan acak pada proses baru 100/100. Transfer ke 100 tugas unseen baru dengan empat bentuk baru: 0/100 (profil dingin) menjadi 100/100 (profil terlatih), tanpa pemanggilan memori persis. Retensi setelah jeda 5 detik dan proses baru: 100/100 untuk himpunan awal dan 100/100 untuk himpunan transfer. Kontrol konteks yang diubah: false recall 0/20. Ini bukti sintetis untuk keluarga aturan refleksi ambiguitas 2×2, bukan skor ARC-AGI hidden set, bukan perbandingan manusia, dan bukan bukti kesadaran subjektif. Rincian: `artifacts/v11-unseen-100/REPORT.md`.

## Reproduksi dari akar repositori

```powershell
cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust/Cargo.toml --locked --offline -p damar-core --lib -- --test-threads=1
cargo +stable-x86_64-pc-windows-msvc build --manifest-path rust/Cargo.toml --locked --offline -p damar --bin damar
python -B scripts/simbion/check_v12.py rust/target/debug/damar.exe
python -B scripts/simbion/benchmark_v11_unseen.py rust/target/debug/damar.exe --out artifacts/v11-unseen-100 --delay-seconds 5
python -B scripts/simbion/check_webviews.py
python -B -m unittest discover -s scripts/simbion -p "test_*profile.py"
node apps/desktop/scripts/safety-mutations.cjs --preflight
```

Untuk profil P1–P11 ikuti [protokol V5](functional-v5/README.md) dengan biner pembanding yang dibekukan. Tes browser memerlukan Playwright Python dan Edge. Semua permintaan jaringan halaman dicegat. Hasil tidak mencakup jembatan Tauri asli.

Untuk S11 jalur offline nyata, unduh satu model GGUF dan rilis llama.cpp lalu arahkan `WISES_BROMO_GGUF` dan `DAMAR_WISES_DIR` (atau `DAMAR_LLAMA_CLI`). Test nyata ini `#[ignore]` agar suite biasa tidak memerlukan model. Bukti dan batas: `artifacts/s11-gguf-real-20270101/`.

```powershell
$env:WISES_BROMO_GGUF = '<path>\SmolLM2-135M-Instruct-Q4_K_M.gguf'
$env:DAMAR_WISES_DIR = '<path>\llama'
cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust/Cargo.toml --offline --locked -p wises-runtime --lib -- --ignored --exact tests::real_llama_cli_generates_text_from_installed_weights --nocapture --test-threads=1
cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust/Cargo.toml --offline --locked -p damar-core --lib -- --ignored --exact local_reason::real_gguf_offline_fallback_answers_without_provider --nocapture --test-threads=1
```

Untuk inventaris S12 siapkan satu jendela uji per aplikasi di sesi Windows terpisah. Judul Notepad, Paint, Explorer dan Chrome masing-masing harus memuat `DAMAR-S12-FIXTURE`. Gunakan hanya data contoh. Perintah ini membaca pohon UI tanpa mengirim input dan melaporkan jumlah elemen serta durasi per aplikasi.

```powershell
cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust/Cargo.toml -p damar-core --lib live_s12_inventory -- --ignored --nocapture
```

Untuk pembuktian edit/simpan nyata empat aplikasi (Notepad, Paint, File Explorer, Edge) di sesi desktop interaktif:

```powershell
python -X utf8 scripts/s12-edit-save.py --out artifacts/s12-edit-save
```

## Audit desktop

- G2 memeriksa 52 perintah, 7 alias, dan 31 entri HUD. Perbandingan historis membutuhkan arsip W5 asli melalui `DAMAR_W5_ARCHIVE`. Gate tetap gagal jika arsip hilang.
- G6 memeriksa kecocokan 93 pola tanpa menjalankan mutasi. Pemeriksaan ulang menemukan 0 pola usang dan 0 berkas hilang. Laporan terpisah `artifacts/g6-external-20270101/report.json` mencatat 93/93 mutasi terdeteksi dalam salinan terisolasi. Gate resmi masih menandai literal port. Enam rujukan port yang tersisa terdapat di tes dengan transport tiruan atau pemeriksaan alamat bawaan. Kegagalan meluncurkan proses dan timeout tidak dihitung sebagai keberhasilan deteksi.
- Empat pengujian integrasi memakai profil sementara, port dinamis, dan provider uji. Skenario tugas bersamaan memeriksa total token, duplikasi, penggunaan yang tidak diketahui dan pemulihan setelah restart.
- Skor OpenCode 69/100 berasal dari audit awal. Belum ada penilaian ulang independen.

## Pemeriksaan tambahan pada 1 Januari 2027

- Pengujian tanpa instruksi selama dua interval 60 detik memulai dua jalur latihan. Pengukuran ini tidak membuktikan keberlanjutan selama 72 jam.
- Uji terpisah dengan seed 120314 memakai biner yang sama dengan profil. Pilihan pertama benar 199/220 untuk tata letak, 118/120 untuk reduksi dan 130/140 untuk spasial. Gabungan 447/480 untuk pilihan pertama dan 459/480 untuk tiga kandidat. Lihat [tata letak](functional-v12/layout.json), [reduksi](functional-v12/reduction.json) dan [spasial](functional-v12/spatial.json). Seluruh contoh sintetis.
- `scripts/simbion/check_research.py` menguji jalur obrolan desktop dengan provider kosong setelah perbaikan riset. Statistik publik, kutipan topik satu kata, penolakan kueri pribadi, abstensi saat sumber kurang, dan adaptasi setelah restart lulus. Sepuluh intervensi sintetis pada umpan balik riset juga lulus. Hasil ini berasal dari kompilasi pustaka yang lebih baru daripada biner profil.
- `artifacts/unit-baseline-20270101/report.json` membandingkan sepuluh berkas pada commit 832e984c dan salinan kerja saat pengukuran. Masing-masing mencatat 19 kegagalan. `artifacts/final-unit-20270101/FINAL_REGRESSION.tap` mencatat 532 lulus, 24 gagal dan 1 dilewati dari 557. Lingkup dan waktu kedua laporan berbeda. Keduanya belum membuktikan semua pengujian desktop lulus di HEAD sekarang.
## Replikasi di build baru

Biner `d7195b2fac0c0793d6f61641fa005f5acc03bc4590375ec948d0538d937b6dbb` dibangun di salinan kerja lokal dengan HEAD d33457d6 dan perubahan yang belum dikomit. Identitas biner menjadi acuan karena beberapa proses mengubah sumber di workspace yang sama. Bukti sesi lama tetap menggunakan hash masing-masing.

- [V11.8 dengan seed baru](functional-v12/replication/transfer.json) menggunakan seed 809311 dan 44500131. Dua proses evaluasi dengan folder sementara berbeda memakai tugas dan aturan dengan hash sama. Skor awal 1/100 pada pilihan pertama dan 100/100 pada tiga kandidat. Peringkat yang dikonfirmasi 100/100. Transfer 0/100 sebelum latihan dan 100/100 sesudahnya. Setelah restart kedua kumpulan mencapai 100/100, dengan 0/20 pemanggilan keliru. Jalur biner di JSON ditulis relatif terhadap repositori.
- [Lima kelompok pemeriksaan](functional-v12/replication/bench.json) lulus. Pengujian ini terpisah dari uji empat ronde.
- Rust Core lulus 452 tes, 16 dilewati. Uji putar ulang percakapan memastikan permintaan berdasarkan ingatan tetap masuk ke jalur memori. Satu tes khusus terpisah memeriksa dua interval latihan otomatis pada build sebelumnya.
- Tujuh suite Node lulus 69 tes di direktori sementara standar. Sebelumnya pengujian dengan direktori sementara alternatif di drive D gagal memulai host Control. Tes penggantian direktori saat penulisan sempat meninggalkan berkas sementara di luar workspace uji. Setelah penguncian direktori, kasus itu lulus dalam dua suite dan tiga kali pengulangan khusus. Peluncur menahan handle direktori sampai proses penulis keluar. Pembuatan direktori baru berjalan bertahap di dalam sandbox.
- Pengukuran pada 480 variasi menunjukkan kelemahan terbesar pada penempatan objek di pusat area (`centroid`, 0/20) dan pemilihan aturan penggabungan bersyarat (`conditional_join`, 11/20 pilihan pertama). Perlu evaluasi dengan bentuk dan contoh baru sebelum menyimpulkan transfer yang lebih luas.
- [Profil replikasi](functional-v12/replication/profile.json) dan [uji penglihatan](functional-v12/replication/vision.json) memiliki hash yang cocok dengan biner replikasi. Skor dasar 22/22 dan lanjutan 46/46. P11 lulus 2/2 dengan 12 identitas tertaut, satu perubahan dan enam tersisa. V4 masih kosong dan V5 memiliki 0/15 tinjauan.

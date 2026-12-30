# Damar Simbion V8.1 — pembelajaran berkelanjutan

## Perilaku

DNOI terus belajar selama Core berjalan dan menerima bukti yang sesuai. Perintah chat dan sakelar desktop lama sudah dihapus. Berkas dnoi-disabled tidak lagi berpengaruh. Klien lama yang memanggil POST /api/r9/evolution/learning menerima HTTP 410. Penghentian input, pemeriksaan izin dan pembatasan sumber tetap berlaku. Tidak ada perubahan bobot model saat tugas berjalan.

Simbion tetap memegang jurnal tindakan. Sebelum efek salinan workspace, Damar mencatat prediksi keberhasilan baca ulang per aplikasi dari riwayat workspace 30 hari terakhir. Estimasi memakai (sukses + 1) / (sukses + gagal + 2). Hasil unknown dan cancelled dikecualikan. Prediksi ini belum dikalibrasi dan tidak memberi izin tindakan.

SQLite di direktori data Core, continual-v1/<hash-workspace>.sqlite, menyimpan proyeksi per efek. Urutan 1, 2, 3 masing-masing menandai intent, penanda dispatch dan hasil. Penanda dispatch tidak membuktikan efek terjadi. DNOI mencatat hasil pemeriksaan yang sama sehingga tidak dihitung sebagai saksi kedua. Kegagalan SQLite tidak membatalkan aksi yang sudah selesai. Jika proyeksi awal gagal, gunakan rekonsiliasi berdasarkan ID untuk intent bertanda generasi yang masih sah. Saat idle, lab desktop memeriksa sampai delapan hasil tertunda setiap putaran. Tidak ada pengulangan efek.

Episode dan kandidat kedaluwarsa setelah 30 hari. Pembersihan berjalan saat penulisan atau pemeliharaan idle. Simbion dan DNOI lama memiliki penyimpanan tersendiri. Lindungi direktori data lokal beserta cadangannya.

## API owner

Kirim JSON melalui POST /api/r9/simbion/continual dengan autentikasi owner Core. Semua operasi memakai workspace proses saat ini.

| op | Data dan perilaku |
| --- | --- |
| status | Jumlah episode dan hasil yang belum pasti |
| reconcile | id efek sc- dari jurnal, hanya membaca bukti |
| forget | Menghapus pengalaman dan kandidat V8.1 workspace ini serta mengganti generasi. Hash pencabutan tetap berlaku. Tidak menghapus jurnal operasional atau riwayat DNOI lama |
| panel.train | authorized true, split development, demos berisi source pseudonim unik, before berupa snapshot dan after berupa daftar kontrol. Minimal lima hasil tepat dan dua kontra-contoh. Mendaftarkan versi strategi tetap dalam shadow |
| panel.shadow | version dan snapshot. Mengembalikan would_select tanpa klik atau ekspor. Jika versi dicabut atau kedaluwarsa, kembali ke baseline |
| panel.revoke | source yang dipakai saat latihan. Memblokir semua versi terkait dan impor ulang |
| panel.check | expected, readback dan second_readback opsional, masing-masing daftar pasangan id dan selected tanpa field lain. Membandingkan seluruh pemetaan |
| subtitle.check | before dan after berupa teks SRT serta shift_ms integer. Memeriksa urutan, teks, waktu awal dan akhir tiap cue |

Contoh snapshot untuk panel.shadow

```json
{"op":"panel.shadow","version":1,"snapshot":{"app":"panel-nusa","schema":1,"focused":true,"revision":3,"expected_revision":3,"expected":[{"id":"A","enabled":true,"selected":true}],"observed":[{"id":"A","enabled":true,"selected":false}]}}
```

Hanya gunakan contoh pengembangan berizin. Label split dan asal demonstrasi merupakan deklarasi owner. Pemeriksa lokal memeriksa artefak yang diberikan, tanpa memverifikasi asal, tindakan UI atau pengawas eksternal. Kandidat panel tidak dipromosikan ke produksi.

## Kognisi operasional V8.1

Perintah lokal pemilik **status kognisi** menampilkan fokus pemeriksaan serta skor prediksi. **status kognisi v5** tetap tersedia. Giliran personal yang melewati loop agen menggunakan snapshot V8.1 bila pengamat kognisi tersedia. Jalur lokal yang selesai lebih awal tidak semuanya melewati loop ini.

Snapshot menerapkan sebagian kontrak CoreStateV8. Satu cycle_id, boot_id dan perspective_binding_id mengikat ringkasan dengan urutan alat. Pengurutan hanya berlaku pada alat yang telah tersedia. Perubahan snapshot yang tidak konsisten membuat prioritas itu diabaikan. Hash menguji konsistensi data dan tidak memberi otorisasi. Episode V5 menyimpan pengikat untuk audit.

Sampai lima peringatan dipilih dari efek belum pasti, kegagalan verifikasi, ketidaktersediaan bukti dan prediksi terlalu optimistis. Pemilihan mempertimbangkan waktu dan kecocokan nama aplikasi dengan tujuan. Kata-kata pengguna tidak disalin ke slot. Ambang sementara untuk peringatan kalibrasi adalah minimal 10 hasil dalam kelompok aplikasi dan desil yang sama serta rata-rata prediksi melampaui frekuensi aktual lebih dari 0,20. Belum ada optimasi ambang terhadap data lapangan. Status fenomenal tetap OPEN_HYPOTHESIS.

### Kalibrasi

Migrasi SQLite dari versi 1 ke 2 menambah forecasts. Prediksi yang belum pernah direkam tidak dibuat ulang berdasarkan hasil. Riwayat sebelum migrasi tidak masuk skor secara otomatis. Label prediksi dibekukan pada hasil baca ulang pertama yang diketahui. Perubahan artefak selanjutnya tetap memengaruhi status pemeriksaan terkini. Operasi status mengembalikan calibration dengan jumlah sampel n, Brier rata-rata, ECE berbobot per aplikasi dan desil, serta bias per kelompok. Nilai kosong berarti belum ada hasil yang bisa dinilai. Skor tidak mengukur mutu jawaban, keberhasilan tugas secara keseluruhan atau kesadaran.

## Transfer keterampilan pada API owner

Panel dan subtitle berbagi mekanisme versi, ketergantungan, kedaluwarsa dan pencabutan. Gunakan source.revoke dengan source yang sama untuk mencabut materi terkait lintas versi. Katalog menyimpan hash referensi sumber. Jalur latihan menerima data sintetis atau demonstrasi yang diizinkan. Versi shadow tidak punya akses pengiriman tindakan.

| Operasi | Masukan dan hasil |
| --- | --- |
| subtitle.train | authorized true, split development, source, before dan after berisi SRT. Minimal dua cue. Semua waktu awal dan akhir wajib bergeser sama, tanpa perubahan teks atau ID. Hanya parameter pergeseran dan metadata tersimpan |
| subtitle.shadow | version dan target SRT. Mengembalikan preview dalam memori setelah membaca ulang hasil. Tidak menulis berkas |
| twin.import | authorized true, split development, package sesuai contoh. Masa berlaku dibatasi waktu izin atau 30 hari, mana yang lebih singkat |
| twin.replay | version, seed bilangan bulat nonnegatif dan cases sebanyak 2–1024. Setiap kasus memiliki case_id, focus_switches, revision_changed, selected_before dan selected_after. ID pilihan berupa bilangan bulat nonnegatif unik |

Contoh paket hipotetis. Ganti referensi dengan ID pseudonim heksadesimal 32 karakter dan gunakan waktu kedaluwarsa UTC milidetik yang sah. Nilai 0 sengaja ditolak. Deklarasi izin berasal dari pemilik, tanpa pemeriksaan tanda tangan pihak ketiga.

```json
{
  "op": "twin.import",
  "authorized": true,
  "split": "development",
  "package": {
    "schema": 1,
    "source_ref": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "consent_ref": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "recipient": "damar",
    "purpose": "panel.shadow",
    "license": "shadow_derivatives",
    "method": "aggregate_demo",
    "feature": "focus_switches",
    "unit": "count",
    "sample_size": 30,
    "threshold": 1,
    "expires_utc_ms": 0,
    "tests": ["focus_change", "stable_focus", "shuffle"]
  }
}
```

Hanya hipotesis HT-ATT tentang pemeriksaan tambahan sesudah fokus berubah yang diterima. Deklarasi identitas, kode, otoritas dan field paket tidak dikenal ditolak. Pencabutan berlaku untuk source_ref dan consent_ref. Strategi ini hanya tersedia untuk simulasi offline.

## Verifikasi lokal

Windows x64, MSVC. Jalankan dari rust/crates/damar-core.

```powershell
cargo +stable-x86_64-pc-windows-msvc build --offline
cargo +stable-x86_64-pc-windows-msvc test --offline --lib
cargo +stable-x86_64-pc-windows-msvc test --offline --lib continual:: -- --nocapture
```

Baseline tahap kedua 173 lulus, 3 gagal, 4 diabaikan. Hasil tahap kedua 179 lulus, 0 gagal, 4 diabaikan. Ketujuh tes continual lulus. Navigasi memisahkan organ desktop dari panel Control. Adaptor REST ElevenLabs standar kembali mengikuti desktop dengan eleven_multilingual_v2. Model eksplisit tetap dihormati dan streaming Flash tetap terpisah.

### Simulasi HT-ATT dengan seed 2712

Sebanyak 256 kasus berpasangan. Pada 128 kasus ganjil, fokus berpindah dan satu ID pilihan berubah. Pada kasus kelipatan empat, penanda revisi berubah tanpa perubahan pilihan. Angka ini mengukur cakupan usulan pemeriksaan awal. Semua strategi mempertahankan kewajiban verifikasi akhir.

| Sinyal pemeriksaan tambahan | Usulan baca | Perubahan di luar cakupan |
| --- | ---: | ---: |
| Tanpa sinyal tambahan | 0 | 128 |
| Revisi | 64 | 128 |
| Fokus | 128 | 0 |
| Revisi atau fokus | 192 | 0 |
| Revisi atau sinyal fokus yang diacak | 163 | 61 |

Korelasi fokus dengan perubahan dibangun ke dalam data. Hasil ini menguji perhitungan dan biaya pemeriksaan. Tidak ada bukti keunggulan strategi pada pengguna atau aplikasi nyata. Saat semua sinyal fokus sama, kontrol acak menghasilkan cakupan setara dan eksperimen melaporkan inconclusive.

Belum dilakukan penghentian paksa proses pada setiap batas transaksi, pengamatan UI nyata, pengukuran manfaat pada holdout tersegel, integrasi putusan Werkudara independen, transfer dari demonstrasi manusia nyata, canary atau uji 72 jam. Kesiapan produksi dan kesetaraan kesadaran manusia belum terbukti.

### Pemeriksaan tambahan di Windows

Keempat tes yang diabaikan oleh suite default dijalankan satu per satu dengan --ignored --exact dan semuanya lulus. Total 183 tes unik, termasuk 179 tes default.

| Uji | Cakupan |
| --- | --- |
| audit27::evidence | Registry dan pembaruan ringkasan keyakinan |
| dnoi::runtime::media_roundtrip | Pemeriksaan PNG, JPEG dan MP4 sintetis melalui FFmpeg serta FFprobe |
| wake_stt::local_cli_accepts_wake_prompt_and_returns_metadata | Metadata Whisper lokal untuk id dan en dengan ggml-base |
| simbion::tests::speech | Delapan perintah bahasa Indonesia dan satu kontrol hening. Suara Microsoft Andika Windows menggantikan eSpeak untuk frasa di scripts/simbion/speech.py. WAV mono 16 kHz, tambahan hening 0,6 detik, tanpa mikrofon |

Uji terakhir mensyaratkan respons ASR yang terbaca dan transkrip kosong untuk hening. Hanya dua dari delapan kalimat yang sama setelah normalisasi kapitalisasi dan tanda baca. Contoh salah dengar adalah “Zoom ke Jakarta” menjadi “Zung ke Jakarta”. Belum ada dasar untuk menganggap pengenalan suara cukup akurat bagi tindakan sensitif. Hasil ini terbatas pada satu suara sintetis dan model base.

## Tahap otonomi V8.1

Core Rust menjalankan pekerja DNOI saat layanan desktop aktif. Pekerja menunggu 60 detik per putaran. Ketika tidak ada giliran aktif, pekerja memeriksa bukti tertunda dan memilih paling banyak satu latihan jatuh tempo. Nomor sesi dan status sibuk diperiksa kembali sebelum transaksi latihan disimpan. Sesi yang dijeda atau diinterupsi tidak boleh menghasilkan komit latihan baru dari putaran lama. Tidak ada proses pelatihan ketika Damar ditutup.

Di percakapan pemilik, gunakan **refleksi**, **status belajar**, **tujuan belajar** atau **tujuan jangka panjang** untuk melihat laporan tanpa memanggil model. Membaca laporan tidak memulai latihan. Tampilan Evolution di Control menampilkan status tujuan, jadwal latihan dan pola pemeriksaan. Presence menampilkan ringkasannya.

### Cara Damar membentuk tujuan

1. Setelah satu giliran pribadi, klasifikasikan cek berkas, properti media, timing subtitle, kondisi tunggu browser dan kecocokan jendela. Gunakan hasil pemeriksa, tanpa mengandalkan pernyataan model. Untuk setiap bidang, ambil paling banyak satu hasil per giliran. Kegagalan didahulukan atas ketidakpastian, dan ketidakpastian didahulukan atas keberhasilan.
2. Untuk efek Simbion, gunakan satu observasi per ID efek. Perbarui status saat bukti yang lebih lengkap tersedia. Tanpa bukti efek, pertahankan status yang memerlukan pemeriksaan. Jangan mengirim ulang.
3. Bentuk sasaran mendapatkan tiga pemeriksaan berikutnya yang lulus di bidang yang bermasalah. Tanggal peninjauan adalah tujuh hari setelah sumber masalah. Kegagalan berikutnya mengulang hitungan. Sasaran ini bersifat operasional dan tidak menimpa rencana proyek pengguna. Kemajuan berupa tiga cek terpisah tidak membuktikan tugas asal selesai.
4. Pada giliran relevan berikutnya, masukkan tujuan ke snapshot kognitif dan utamakan alat verifikasi yang tersedia. Alat tetap melewati aturan otoritas masing-masing. Tidak ada izin tambahan untuk mengakses dokumen atau bertindak di aplikasi.
5. Uji ulang strategi panel dan subtitle dalam SQLite terpisah di memori. Contoh dibuat secara lokal. Setiap tahap menjalankan delapan pasangan uji positif dan negatif per jalur. Panel memuat 36 kontrol yang diurutkan ulang, sebagian telah dipilih. Subtitle menguji pergeseran lintas menit dan kerusakan isi. Resep latihan disimpan untuk pengujian ulang pada hari 1, 7 dan 30. Jika tahap gagal, coba lagi paling cepat sehari kemudian tanpa menaikkan tahap. Saat aplikasi lama tidak aktif, jeda antarujian tetap berlaku. Tidak ada kredit untuk hari yang terlewat. Setelah tahap keempat, siklus baru bisa dimulai sehari kemudian.

### Transfer lintas aplikasi

Urutan dua bidang pemeriksaan masuk daftar saran jika terlihat pada sedikitnya tiga giliran berbeda yang lolos setelah kendala terakhir di kedua bidang. Contohnya verifikasi berkas diikuti pemeriksaan media. Urutan hanya dipertimbangkan ketika dua bidang relevan dengan tujuan saat ini. Masalah baru pada salah satu bidang menghapus saran dari hasil pencarian. Ini adalah korelasi observasi. Nama alat merupakan petunjuk bagi perencana, tanpa pemutaran ulang argumen, URL, isi berkas atau klik.

Secara terpisah, bila setidaknya tiga label baca ulang dari aplikasi lain tersedia, Damar mencatat prediksi kedua sebelum efek. Kontribusi aplikasi lain dibatasi setara dua pengamatan. Skor Brier dibandingkan pada pasangan tindakan identik. Label unknown dan cancelled tidak melatih prediksi. Pembanding tetap dalam shadow walaupun skornya lebih baik.

### Penyimpanan, API dan batas bukti

Migrasi transaksional v3 menambah reflections, learning_goals, transitions, peer_forecasts dan retention. Satu database per workspace. Refleksi berumur paling lama 30 hari dalam pengambilan data. Penghapusan fisik berlangsung saat pemeliharaan. Resep latihan sintetis memiliki batas pembersihan 90 hari sejak awal siklus. Operasi forget mengosongkan turunan baru beserta latihan, sementara pencabutan sumber tetap tersimpan. Pembelajaran berikutnya dapat dimulai kembali dari bukti baru.

Respons status dari POST /api/r9/simbion/continual menyertakan autonomy dengan goals, workflows, transfer dan practice. Scope metadata terbatas pada bidang pemeriksaan, waktu, hash referensi dan status. Jangan mengartikan kecocokan jendela sebagai bukti hasil kerja di dalam aplikasi.

### Bukti tahap otonomi

Pada Windows x64, 181 tes default lulus. Lima tes tambahan dijalankan terpisah dan lulus, termasuk audit registry, media, dua tes suara dan unattended_two_intervals. Total 186 tes unik. Tes dengan profil kosong menjalankan pekerja produksi selama 120 detik tanpa pesan masuk. Panel dan subtitle mencapai tahap pertama, belum ada efek eksternal, dan tidak ada penambahan episode nyata. Tes lain memajukan waktu secara sintetis untuk memastikan jadwal hari 0, 1, 7 dan 30, termasuk penolakan resep rusak. Hasil simulasi bukan bukti retensi selama 30 hari nyata.

```powershell
cargo +stable-x86_64-pc-windows-msvc test --offline --locked --lib
cargo +stable-x86_64-pc-windows-msvc test --offline --locked --lib unattended_two_intervals -- --ignored --nocapture
```

Batas yang masih terbuka meliputi penilaian independen Werkudara, pengujian aplikasi nyata lintas OS, holdout tersegel 200 pasangan per keluarga dan platform, uji 72 jam pada tiga set seed tertutup, retensi kalender dan canary berizin. Pekerja ini tidak melatih bobot model, memasang aplikasi, membuat izin atau merilis keterampilan otomatis.

### Build lama dengan skema v3

Berkas Windows x64 berada di rust/target/v8.1/damar.exe dalam repo. SHA-256 E953F332B7EB0C47612489D79A1C47F892F84AAF1C7A6B64A39243D4F05B832A. Server aktif saat kompilasi tidak dihentikan. Gunakan satu proses Damar pada satu waktu. Setelah sesi lama selesai, keluar dari ikon tray lalu buka executable V8.1 di repo. Panel dan halaman Presence dibaca dari repo. Jangan memindahkan executable sendirian ke direktori tanpa aset desktop. Label paket internal tetap damar-core 0.1.0.

CLI release mengenali 32 alat, termasuk enam alat pemeriksaan pada agenda. Daftar alat tidak menjamin semua layanan eksternal tersedia. Build lama yang hanya mendukung skema v2 akan menolak membuka penyimpanan pembelajaran yang sudah dimigrasi ke v3. Jangan menurunkan versi database secara manual.

## Kandidat V8.1 dengan skema v4

Build Windows x64 MSVC tersedia di `rust/target/v8.1-release/damar.exe` dari akar repo. Pertahankan aset desktop di repo. Berkas `SHA256SUMS.txt` di direktori yang sama menyimpan SHA-256 `0261D63F8C6B5BA7D34C56633B1F85B580FD99305B8D49893A76FCEF8472AB2D`. Build memakai `cargo +stable-x86_64-pc-windows-msvc build -p damar --release --locked --offline` dari direktori rust.

Verifikasi akhir dengan `cargo +stable-x86_64-pc-windows-msvc test -p damar-core --offline --locked --lib -- --include-ignored --test-threads=1` mencatat 192 eksekusi lulus, 0 gagal dan 0 dilewati dalam 181,04 detik. Jumlah tersebut termasuk enam tes tambahan dan satu fungsi lama `voice_turn::tests::social_guard` dengan atribut tes ganda. Uji suara memakai konfigurasi Whisper dan SC_SPEECH di atas.

Pemeriksaan CLI langsung pada salinan release juga lulus. Uji tersebut memakai dua workspace sementara, tanpa menutup aplikasi yang sedang berjalan. Pemeriksaan rantai lokal mencakup 15 entri dan tidak memakai titik acuan eksternal. Aplikasi desktop yang sedang aktif tetap menjalankan versi sebelumnya.

Pembaruan skema berjalan dalam satu transaksi saat Core pertama kali membuka penyimpanan workspace. Cadangkan profil sebelum berpindah versi. Proses lama yang hanya mengenali skema v3 tidak bisa membaca hasil migrasi. Pengujian release menggunakan profil sementara.

### Pemeriksaan lokal

Werkudara membuka ulang hasil dalam proses anak tanpa mewarisi konfigurasi penyedia model. Saat idle, pekerja mengambil satu hasil yang belum diperiksa atau yang pemeriksaannya berumur satu hari. Laporan mencakup keterbacaan berkas, kesesuaian dengan manifest awal dan, untuk resep dokumen, apakah nilai bilangan bulat di `edited.json` pada `/take` sama dengan 2. Nilai lain, cara mengoperasikan UI dan izin ekspor tetap belum terbukti. Proses anak memakai executable yang sama. Penilaian eksternal tetap diperlukan untuk rilis.

Jika manifest dan berkas diganti sekaligus, rekonsiliasi mempertahankan sidik jari pertama dan menahan hasil sebagai `unknown`. Pemeriksaan yang gagal atau bertentangan memicu refleksi. Kolom `artifact_review` pada rekonsiliasi menunjukkan laporan terakhir beserta waktu pengambilan. Pemeriksaan baru dapat diminta dengan `werkudara.audit`. Angka di Control dan Presence menghitung tindakan dengan laporan terakhir, termasuk laporan tanpa bukti yang cukup.

Jalankan dari akar repo dengan Python 3 untuk membuat workspace sementara, menjalankan resep dokumen, memeriksa pergantian berkas dan revisi, serta menguji laporan untuk angka yang salah.

```powershell
python scripts/simbion/check_release.py rust/target/v8.1-release/damar.exe
```

CLI juga menyediakan `continual status`, `continual reconcile ID`, `continual werkudara.audit ID`, `continual release.inspect SKILL` dan `continual audit.verify`. Simpan pasangan `seq` dan `digest` hasil verifikasi di luar profil. Kirim kembali sebagai `anchor` pada operasi API `audit.verify` untuk mendeteksi pemotongan riwayat. Rantai lokal saja tidak dapat mendeteksi penggantian seluruh basis data.

### Penilaian keterampilan

Endpoint pemilik `POST /api/r9/simbion/continual` menerima objek JSON. Keterampilan yang didukung adalah `panel.reconcile_selection` dan `subtitle.uniform_shift`. Tahap `active` hanya memilih rencana baca-saja. DNOI tetap belajar tanpa kunci penilai. Promosi memerlukan kunci publik Ed25519 penilai independen dalam `DAMAR_WERKUDARA_PUBLIC_KEY` (32 byte mentah yang dikodekan Base64). Kunci privat tetap di penilai.

1. Baca `release.inspect` dengan `skill`. Kirim `release.register` dengan `skill`, `version`, `expected_generation` sesuai head, `objective` bernilai `quality` atau `efficiency`, `timeout_ms`, `zero_cost_budget`, `low_risk_reversible` dan `authorize_canary`. Dua nilai terakhir harus benar dan memerlukan keputusan pemilik.
2. Penilai mengikat hasil ke `head.manifest.id`, tahap dan generasi yang diterbitkan. Format tepatnya ada di [Proof](crates/damar-core/src/continual/release.rs) dan [Pair](crates/damar-core/src/continual/guard.rs). Waktu mulai dan selesai memakai milidetik Unix. Kirim `release.submit` dengan `skill`, `expected_generation`, `evidence` berupa string JSON UTF-8 persis seperti saat ditandatangani dan `signature` Base64. Setiap grup independen memakai ID 64 digit heksadesimal kecil yang belum digunakan.
3. Laboratorium membutuhkan minimal 200 grup per domain untuk target dan tujuh domain pembanding. Tiap domain mencakup empat kondisi dan kedua urutan eksekusi. Evaluasi memakai 10.000 sampel bootstrap berpasangan. Peningkatan kualitas minimal lima poin persentase atau penghematan waktu median minimal 15 persen harus memenuhi batas statistik dan anggaran. Regresi lebih dari satu poin persentase atau insiden kritis mengarantina versi.
4. Setelah lolos, `release.plan` dengan `cohort` bernilai `canary` dapat memilih kandidat untuk pratinjau. Promosi berikutnya memerlukan laporan baru dengan setidaknya 50 tugas bersih selama minimal tujuh hari. `release.incident` atau `release.rollback` memakai `skill`, `version` dan `expected_generation` untuk mengarantina versi. Penarikan kandidat mempertahankan versi aktif yang sah. Penarikan versi aktif mengembalikan baseline.

Tes bertanda tangan menggunakan kunci sementara dan data sintetis. Keduanya tidak memberi sertifikat untuk profil pengguna. Belum ada hasil holdout eksternal, canary kalender, retensi 30 hari atau pengujian lintas OS pada build ini. Uji 72 jam ditunda.

### Peta bukti CL.10 pada Windows

Status di bawah membedakan hasil yang terlihat dari bagian yang masih perlu dibuktikan. Jumlah tes Rust tidak sama dengan jumlah syarat penerimaan yang terpenuhi.

| Kasus | Hasil dan batas |
| --- | --- |
| CL01–02 | Uji jurnal mengirim 1.000 peristiwa duplikat dan tak berurutan. CLI diuji dengan ID yang sama di dua workspace. Generasi dan status terpisah. |
| CL03 | Disesuaikan dengan permintaan DNOI selalu aktif. Interupsi membatalkan pekerjaan sesi lama. Tidak tersedia sakelar belajar. |
| CL04–06, CL18 | CLI memproses ulang jurnal buatan pada batas intent, dispatch dan hasil terlambat tanpa membuat salinan baru. Pemutusan daya pada setiap instruksi belum diuji. |
| CL07–11 | Panel sintetis memeriksa ID, kontrol hilang, perubahan struktur dan perbedaan hasil. Verifikasi DPI, monitor dan fokus pada aplikasi nyata masih diperlukan. |
| CL12–13 | Whisper lokal mengenali hening. Dua dari delapan frasa sintetis sesuai setelah normalisasi. Pemisahan kesalahan perencana dan suara serta pemutusan jaringan belum lengkap. |
| CL14–16 | Pengujian pembatalan lintas thread mengukur penghentian pengiriman Rust. Jeda suara, pembatalan cabang dan injeksi lewat audio memerlukan pengujian tersendiri. |
| CL17, CL19 | Adaptor tetap mempertahankan pemeriksaan hasil. Pembaruan semua turunan setelah koreksi harga dan periode pada PDF belum dibuktikan. |
| CL20–23 | Uji impor, pencabutan dan kontrol acak menggunakan data sintetis. Belum ada bukti kausal transfer strategi manusia di lingkungan nyata. |
| CL24–26 | Uji bertanda tangan mencakup regresi subtitle, pendaftaran bersamaan, bukti yang tidak sah dan pembatalan. Pengawas eksternal produksi belum terhubung. |
| CL27–28 | Proses anak membedakan berkas yang utuh dari nilai take salah, revisi berubah dan bukti hilang. Kontrak angka hanya menjangkau resep dokumen tersebut. |
| CL29 | Uji migrasi skema 1–3, versi lebih baru dan konflik tabel. Ruang penuh dan penghentian mesin virtual masih perlu diuji. |
| CL30 | Dua pengukuran pada build tes Windows dengan 10.000 versi dan 1.000 interupsi per pengukuran. P95 pencarian 526 dan 454 mikrodetik. P99 waktu sampai pekerja berhenti 1.054 dan 1.915 mikrodetik. Tidak ada pengiriman setelah pencabutan. Belum mengukur selisih overhead dari baseline tanpa katalog di aplikasi penuh. |
| CL31–32 | Dua interval nyata selama 120 detik melatih panel dan subtitle sintetis. Hasil kalender hari 1, 7 dan 30 belum tersedia. Pengujian 72 jam belum dijalankan. |

Untuk mengulang pengukuran CL30 saja, jalankan dari `rust/crates/damar-core`.

```powershell
cargo +stable-x86_64-pc-windows-msvc test --offline --locked --lib simbion::tests::revoke -- --exact --ignored --nocapture
```

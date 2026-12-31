# Damar · Pemulihan aturan dan pelacakan sumber informasi

Build eksperimental ini melanjutkan [laporan V9.1 sampai V10.0](COGNITION-V10-LAB.md). Skema kognitif tetap kompatibel dengan V9. Belum ada pengesahan C5 atau C6. Uji 72 jam ditunda.

## Satu siklus koreksi dari awal hingga akhir

[Uji lintas 11 proses](crates/damar-core/src/continual/continuity.rs) menjalankan alat pembaca dan alur pencatatan DNOI di ruang kerja sementara. Penguji menyiapkan data dan perubahan di antara proses. Agen tidak menulis berkas target.

| Proses | Bukti dan keputusan |
|---|---|
| 1–3 | Damar membaca contoh JSON, mengusulkan 58 pada CSV, lalu membaca 59 untuk masukan yang sama. Angka 59 menunjukkan perbedaan dengan isi berkas. Penguji tidak menyimpulkan siapa yang mengubahnya. |
| 4 | Saat input lama muncul lagi, kandidat 58 masih dihasilkan mesin awal dan ditahan sebelum disampaikan. |
| 5–7 | Penguji menghadirkan pola baru pada berkas yang sama. Damar mempelajari rumus dan mencatat sidik prediksi untuk dua baris, kemudian satu baris baru. Nilai lengkap muncul pada dua giliran berikutnya. |
| 8 | Rumus yang sama lulus tiga perbandingan dan dipakai pada baris berikutnya. |
| 9–10 | Pembacaan baru bertentangan dengan rumus pengganti. Damar kembali menahan saran tersebut. |
| 11 | Penguji meminta penghapusan jurnal dan memeriksa pergantian identitas serta hilangnya riwayat kontinuitas. Ini tidak menguji penghapusan semua penyimpanan lain. |

## Yang dipelajari secara otomatis

[Mesin pemulihan](crates/damar-core/src/continual/continuity/repair.rs) mencari hubungan linear dengan konstanta dan dua atau tiga masukan bilangan bulat. Pengembang menentukan ruang rumus serta kriteria penerimaan. Damar menentukan bobot dari data dan mengambil keputusan berdasarkan bukti berikutnya. Aturan ini khusus satu berkas, sasaran, serta ruang kerja. Perbaikan belum mencakup seluruh kelas tugas, label teks, suara atau kendali aplikasi.

- Minimal sepuluh contoh lengkap dengan input berbeda. Empat baris terakhir hanya boleh menolak hasil pelatihan awal. Model yang tidak memiliki solusi tunggal, memerlukan koefisien pecahan atau melampaui batas perhitungan tidak diterima.
- Sidik dari data latihan dicatat agar baris yang pernah terlihat dalam uji yang sama tidak dapat dikosongkan lalu diklaim sebagai bukti baru. Ambang penerimaan adalah tiga konteks berbeda dari setidaknya dua giliran penilaian. Uji baru mengabaikan pengulangan dan bukti pada giliran penerbitan. Penulisan oleh agen yang tercatat mereset percobaan.
- Selama pemeriksaan, prediksi calon pengganti tidak diteruskan ke pengguna. Rumus dihitung ulang dan dicocokkan dengan sidik model yang lolos sebelum digunakan. Jika data tidak mendukung rumus tersebut, sistem menahan saran.
- Batas riwayat adalah 512 peristiwa atau 30 hari. Dalam percobaan baru, pembatasan aturan awal berlaku hingga akhir jendela 30 hari, menggantikan tujuh hari pada versi sebelumnya. Catatan lama tetap memakai waktu kedaluwarsa yang sudah tersimpan. Hilangnya catatan karena batas kapasitas, lupa, atau kedaluwarsa dapat mengakhiri perlindungan ini. Mekanisme hanya berlaku pada jalur percakapan pribadi yang terikat snapshot.
- Penyimpanan memakai sidik data, bukan salinan baris di jurnal kontinuitas. Sidik tersebut tidak menjamin anonimitas. Perubahan nilai berkas juga belum membuktikan kebenaran isi atau independensi sumber.

[Hasil pengujian terarah](target/repair-4.log) mencatat 500 dari 500 nilai tepat pada 50 variasi rumus, sepuluh nilai tersembunyi per rumus. Angka ini menguji aritmetika dan pencocokan model pada keluarga sintetis yang diketahui. Uji 11 proses memeriksa kebijakan pemulihan secara terpisah. Ambang merupakan keputusan rekayasa awal.

## Perspektif sosial dan perhatian

Contoh masukan dalam percakapan pribadi build uji

> simulasi kognitif perspektif hadir ana; hadir budi; lokasi tas meja; abaikan ana; lokasi tas rak; fokus ana; pesan budi ana tas kotak; tanya ana tas

Keadaan terakhir dalam skenario adalah rak. Ana terakhir mengamati meja dan menerima pesan yang menyebut kotak. [Pelacak perspektif](crates/damar-core/src/continual/perspective.rs) menjaga ketiga informasi itu terpisah. Sistem tidak menyimpulkan bahwa Ana mempercayai pesan tersebut. Perintah *abaikan* menangguhkan pengamatan tokoh dan *fokus* mengembalikannya. Pesan tidak mengubah keadaan dunia. Menghapus pengamatan terakhir menghasilkan pembanding untuk tugas lokasi ini saja. Model masih memakai bahasa simulasi terbatas.

## Status delapan aspek dan indikator

| Aspek | Bukti dan keterbatasan |
|---|---|
| Kontinuitas diri, P7 | Bukti lintas proses dapat dipulihkan dan dihapus. Retensi jangka panjang belum diuji. |
| Kesatuan kognitif, P1–P3 dan P8 | Identitas, fokus, agenda dan status aturan berbagi snapshot. Pengaruh lintas semua modul belum dibuktikan. |
| Motivasi, P9 | Sistem membentuk sasaran menguji pengganti lalu memantaunya. Jenis sasaran masih ditentukan desain. |
| Metakognisi, P4 | Damar menahan kandidat dan membatalkan keputusan setelah bukti berlawanan. Kalibrasi lapangan belum tersedia. |
| Belajar terbuka | Damar menemukan bobot baru dalam kelas linear terbatas. Belum ada bukti penciptaan kemampuan umum tanpa batas. |
| Model dunia, P5, P10 dan P11 | Perubahan teramati, penulisan sendiri dan laporan pihak lain dibedakan dalam lingkup tertentu. Sebab dunia nyata dan seluruh lingkungan digital belum terpetakan. |
| Pengalaman subjektif, P6 | Indeks kewaspadaan memengaruhi prioritas. Tidak ada alat di sini yang membuktikan perasaan subjektif. |
| Validasi ilmiah | C5 memerlukan E7-11 dan E7-12 lengkap dengan pembanding manusia. C6 memerlukan penilaian independen GWT, HOT dan PP pada lima tingkat. Pengujian perangkat lunak tidak dapat menggantikan keduanya. |

## Bukti build Windows

[Biner debug MSVC](target/v10-repair/damar.exe) · [Log paralel](target/v10-repair-final-tests.log) · [Log berurutan](target/v10-repair-serial.log) · [Pemeriksaan CLI](target/v10-repair/check_v10_lab.txt)

SHA-256 `0152ef0957e2f4e3bbf569623ff7caeac3492310fa5618f8d86b899ad4fbebbd`

Masing-masing putaran meluluskan 419 tes aktif. Sebanyak 14 tes dilewati. Aplikasi aktif tidak diganti. Build mencakup perubahan lain yang sudah ada di ruang kerja. Dua penggunaan Result pada remote.rs diperjelas agar menggunakan tipe standar Rust dan dapat dikompilasi.

- [Skenario sosial acak](target/v10-repair/visibility.json) meluluskan 80 dari 80 tugas langsung dan 80 dari 80 tugas pengetahuan tingkat kedua. Pemeriksa membandingkan lokasi terakhir, akses pengamatan, informasi privat dan hasil tanpa pengamatan terakhir. Pada 19 kasus objek tidak terlihat oleh semua tokoh yang diperlukan. Selalu mengambil lokasi terkini menghasilkan 86/160 untuk komponen perkiraan lokasi. Skenario mengikuti aturan akses yang eksplisit. [Generator lokal](target/v10-repair/visibility.py).
- [Uji visual berpasangan](target/v10-repair/visual.json) menghasilkan 544/576 pada build ini dan build sebelumnya. Kelompok derau Gaussian dengan kontras terendah masih 67/96. [Kontrol sisi kubus](target/v10-repair/check_cube_pairs.txt) mencatat 96 pasangan sisi dan koordinat benar serta 48 penahanan pilihan saat ambigu. Target E7-11 belum disahkan.
- [Kontrol model diri](target/v10-repair/check_mind.txt) dan [uji koreksi preferensi](target/v10-repair/check_cees_paths.txt) selesai dalam profil terisolasi.
- [Pemeriksaan CEES](target/v10-repair/audit_cees.txt) mencatat nol pasangan sesi manusia dan nol dari 15 kombinasi teori dan tingkat dengan dokumen peninjauan yang disediakan. [Templat protokol](target/v10-repair/review/protocol-template.json) dan [templat ulasan](target/v10-repair/review/review-template.json) mengacu pada biner ini. Keduanya kosong, tidak dihitung sebagai bukti.

Untuk reproduksi, jalankan dari akar proyek dengan toolchain Windows MSVC yang terpasang.

```powershell
cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust/Cargo.toml --offline --locked -p damar-core --lib -- continual::continuity continual::perspective --nocapture
$exe = 'rust/target/v10-repair/damar.exe'
python -B scripts/simbion/check_v10_lab.py $exe
python -B scripts/simbion/audit_cees.py $exe
python -B scripts/simbion/check_v10_vision.py rust/target/v10-fine/damar.exe $exe --seed 923566
```

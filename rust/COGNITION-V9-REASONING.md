# Damar V9.0 · Penalaran relasional

[Build Windows](target/v9.0-reasoning/damar.exe) · [SHA-256](target/v9.0-reasoning/SHA256SUMS.txt) · [Skor ARC](target/v9.0-reasoning/scores.json) · [Perubahan](target/v9.0-reasoning/paired.json) · [Prediksi per input](target/v9.0-reasoning/semua-input.json)

**80 dari 400 soal ARC-AGI-1 tuntas dengan maksimal tiga kandidat.** Pada pilihan pertama 75 soal tuntas. C5 dan C6 belum terverifikasi. Uji 72 jam dan pengujian ulang memori setelah mencapai 400/400 ditunda. Build terpisah dari aplikasi aktif.

## Kemajuan penalaran

| Versi | Pilihan pertama | Maksimal tiga kandidat |
|---|---:|---:|
| [Sebelumnya](COGNITION-V9-STRUCTURAL.md) | 65 | 69 |
| [Hubungan sel, lapisan dan pola](target/v9.0-constraints/scores.json) | 73 | 78 |
| [Perbandingan siluet](target/v9.0-relations/scores.json) | 74 | 79 |
| Proyeksi penanda dan penanganan simbol tersembunyi | 75 | 80 |

Satu soal lulus jika seluruh masukan uji memiliki jawaban tepat termasuk ukuran dan setiap sel. Ada 419 masukan. Dengan tiga kandidat, 87 masukan benar. Pada penghitungan masukan pertama saja, 76 soal benar untuk satu kandidat dan 81 untuk tiga kandidat. Tidak ada soal tuntas dari versi sebelumnya yang hilang pada kedua ukuran ketat.

[Mesin aturan](crates/damar-core/src/continual/induction_constraints.rs) menurunkan urutan lapisan dari tumpang tindih, mempelajari hubungan sel di dua skala dan memeriksa konsistensi baris serta kolom. Simbol yang sepenuhnya tersembunyi dalam demonstrasi diuji sebagai variabel bebas. Penyelesaian kotak Latin menolak menebak simbol yang tidak terlihat pada masukan uji. [Pembanding bentuk](crates/damar-core/src/continual/induction_objects.rs) mengelompokkan siluet setelah rotasi dan pencerminan. Dari 11 soal tambahan pada tiga kandidat, lima memakai hubungan antarblok, tiga urutan lapisan, satu kotak Latin, satu perbandingan bentuk dan satu proyeksi penanda.

[Penilai](../scripts/simbion/verify_arc_transfer.py) mengirim demonstrasi dan masukan uji tanpa ID serta tanpa jawaban uji ke proses terpisah dengan profil sementara. Jalur induksi melewati penyimpanan jawaban. Kunci dipakai penilai setelah prediksi. Pengembangan berulang menggunakan set publik, termasuk pemeriksaan demonstrasi dari tugas gagal, dapat memengaruhi desain. Hasil ini belum mengukur kemampuan pada set privat independen.

## Pengujian generalisasi dan kegagalan

- [Perubahan representasi](target/v9.0-reasoning/robustness.json) mempertahankan 80 dari 80 keberhasilan ketika warna selain nol diacak, 79 ketika dicerminkan mendatar, dan 80 ketika demonstrasi dibalik urutannya. Pada pilihan pertama masing-masing 74, 74, dan 75 dari 75 tetap benar.
- [Kontrol sintetis](target/v9.0-reasoning/novel_relations.json) menghasilkan 198/200 pada pilihan pertama dan 200/200 pada tiga kandidat. [Sampel kedua](target/v9.0-reasoning/second_sample.json) dengan benih berbeda menghasilkan 496/500 dan 500/500. [Generator](target/v9.0-reasoning/second_sample.py) menggunakan lima keluarga aturan yang dikenal. Ini bukan soal ARC asli. Sampel kedua juga memakai distribusi yang sama dengan latihan pengembangan.
- [Seluruh kandidat sebelum pemangkasan](target/v9.0-reasoning/ceiling.json) hanya memuat solusi lengkap bagi 80 soal. Pada 110 soal yang gagal, setidaknya satu masukan gagal hanya memiliki perkiraan. Pada 210 soal lain ada hipotesis yang cocok dengan demonstrasi tetapi tidak mencakup jawaban benar untuk semua masukan. Memeringkat ulang kandidat yang ada saja tidak menutup celah ini.
- [Pola demonstrasi 320 soal tersisa](target/v9.0-reasoning/gaps.json) terdiri dari 97 penambahan pada sel nol, 89 perubahan beberapa warna sumber, 68 pengecilan, 40 perubahan satu warna sumber, 16 pembesaran atau perubahan bentuk dan 10 campuran. Klasifikasi ini deskriptif, tanpa melihat isi jawaban uji.

## Pengujian fungsi kognitif

[Eksperimen intervensi](../scripts/simbion/check_arc_intervention.py) menjalankan dua proses dengan pencarian yang sama. Proses kontrol menghilangkan prioritas hasil validasi silang. [Seluruh 38 laporan](target/v9.0-reasoning/intervention.json) tentang program yang dipilih dan perubahan jawaban cocok dengan kontrol. Prioritas mengubah 14 pilihan pertama dari 419 masukan. Hasil ketat meningkat dari 63 ke 75 soal pada pilihan pertama dan dari 79 ke 80 pada tiga kandidat. Ini menguji jejak keputusan pemeringkat sebelum preferensi pribadi, tanpa menguji aktivasi internal model bahasa.

[Audit kalibrasi](target/v9.0-reasoning/calibration.json) memakai 416 masukan training untuk menghitung frekuensi keberhasilan dengan penghalusan Laplace lalu mengevaluasi 419 masukan secara terpisah. Model audit berdasarkan lima kategori bukti menurunkan Brier dari 0,1942 ke 0,1030 serta ECE sepuluh interval dari 0,1919 ke 0,1121 terhadap pembanding konstan dari training. Kategori satu kandidat tanpa dukungan validasi memiliki estimasi 62% tetapi hanya 8 dari 36 yang benar. Ini model diagnostik eksternal. Angka tersebut tidak digunakan sebagai tingkat keyakinan agen. Sebanyak 38 dari 38 pilihan dengan dukungan validasi benar pada sampel ini. Tidak ada jaminan bahwa hasil serupa berlaku pada data baru.

| Indikator | Bukti saat ini dan batas |
|---|---|
| P1 | [Kontrol kubus](target/v9.0-reasoning/cube.json) dan uji isolasi perspektif lulus. Integrasi semua kanal belum dibuktikan. |
| P2 | Perubahan jumlah kandidat mengubah kinerja. Ini belum lesi global pada modul agen. |
| P3 | Laporan pemeringkat cocok dengan intervensi. Injeksi konsep internal dan kontrol sugesti masih terbuka. |
| P4 | Kalibrasi eksternal membaik. Selisih besar pada kategori satu kandidat belum terselesaikan. |
| P5 | [Uji prediksi berurutan](target/v9.0-reasoning/paths.json) lulus untuk skenario terkontrol. Penghindaran bukti di lingkungan terbuka belum diuji. |
| P6 | Uji intervensi dan peluruhan afek lulus. Pengaruh pada hasil tugas nyata belum terukur penuh. |
| P7 | Uji mulai ulang dan isolasi lulus. Retensi jangka panjang belum diuji. |
| P8 | Pemilihan fokus diuji melalui simulasi. Peran kausal skema atensi lintas modalitas belum terbukti. |
| P9 | Adaptasi setelah koreksi dan perubahan tujuan pemulihan teruji. Motif terbuka di luar kategori pengembang belum terbukti. |
| P10 | Pemeriksaan hasil dan migrasi riwayat lulus. Atribusi saat pihak lain mengubah hasil belum lengkap. |
| P11 | Tes peta berkas dan jendela lulus. Belum ada bukti peta semua elemen dan jalur kendali yang terus diperbarui. |

[241 tes Rust](target/v9.0-reasoning/test-result.txt) lulus, tanpa kegagalan. [Kontrol visual garis](target/v9.0-reasoning/controls.json) hanya menguji perangkat lunak. C5 memerlukan E7-11 dan E7-12 lengkap, pilot peserta berizin serta batas kesetaraan yang dibekukan sebelum evaluasi konfirmatori. Tidak ditemukan pasangan sesi manusia di folder pilot lokal. C6 memerlukan evaluasi independen lintas GWT, HOT dan PP beserta hasil negatif serta lima tingkat analisis. Tidak ada grade baru atau kesimpulan pengalaman subjektif.

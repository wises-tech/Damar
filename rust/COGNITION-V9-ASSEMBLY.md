# Damar V9.0 · Evaluasi 313 kegagalan ARC

[Build Windows](target/v9.0-assembly/damar.exe) · [SHA-256](target/v9.0-assembly/SHA256SUMS.txt) · [Skor](target/v9.0-assembly/scores.json) · [Perbandingan](target/v9.0-assembly/paired.json) · [Seluruh prediksi](target/v9.0-assembly/semua-input.json)

**102 dari 400 soal tuntas dengan maksimal tiga kandidat. Masih ada 298 soal yang gagal.** Belum ada penetapan grade C5 atau C6. Uji 72 jam dan pengujian ulang memori setelah 400/400 tetap ditunda.

## Hasil ARC-AGI-1

| Versi | Pilihan pertama | Maksimal dua | Maksimal tiga |
|---|---:|---:|---:|
| [Versi sebelumnya](COGNITION-V9-COMPOSITION.md) | 82 | 85 | 87 |
| Build baru tanpa prioritas validasi silang | 75 | 90 | 100 |
| Build baru dengan prioritas validasi silang | 96 | 99 | 102 |

Semua masukan uji dalam satu soal harus benar hingga dimensi dan setiap sel. Batas kandidat berlaku per masukan. Dari 419 masukan, 110 benar dengan tiga kandidat. Jika hanya masukan pertama dihitung, skor adalah 97 dan 103 untuk satu dan tiga kandidat. Tidak ada soal yang tuntas sebelumnya hilang pada ukuran ketat satu dan tiga kandidat.

[Penilai](../scripts/simbion/verify_arc_transfer.py) memisahkan jawaban uji dari masukan proses Damar. Hanya contoh demonstrasi dan satu grid masukan yang dikirim untuk induksi, tanpa ID soal. Profil sementara terpisah dan jalur induksi tanpa penyimpanan jawaban dipakai pada tiap kondisi. Kunci digunakan untuk penilaian setelah prediksi. Pengembangan menggunakan set publik berulang kali, termasuk pemeriksaan demonstrasi tugas gagal dan analisis skor. Pengujian ini belum membuktikan generalisasi ke set privat independen.

## Perbaikan yang diuji

- [Perubahan sel](crates/damar-core/src/continual/induction_edits.rs) memisahkan keputusan lokasi yang perlu diedit dari keputusan warna. Fitur mencakup jarak, arah, warna terdekat, posisi dan batas objek. Empat tambahan pada ukuran tiga kandidat berasal dari pohon keputusan ini.
- [Penggabungan panel](crates/damar-core/src/continual/induction_assembly.rs) mencari urutan lapisan dan orientasi secara bertahap. Sel yang tertutup dikecualikan setelah lapisan lebih atas menjelaskan bagian tersebut. Dua tambahan memakai orientasi panel, dua memakai pola penempatan salinan, satu memakai pengulangan berdasarkan isi masukan.
- [Transformasi objek](crates/damar-core/src/continual/induction_scene.rs) membedakan perubahan posisi kotak objek dari orientasi isinya. Tiga tambahan memakai transformasi ini, dua membaca contoh siluet sebagai acuan warna, satu mengubah jumlah warna menjadi histogram.
- [Pemilihan hasil](crates/damar-core/src/continual/induction.rs) mempertahankan bukti saat beberapa metode menghasilkan grid identik. Pada iterasi awal penambahan pohon baru sempat menurunkan satu jawaban pertama dan mengeluarkan satu jawaban dari tiga kandidat. Bukti sintesis kini diperiksa sebelum grid yang sama digabung. Model edit baru yang belum memiliki bobot khusus berada setelah keluarga lama kecuali mendapat dukungan validasi. Ini memulihkan kedua jawaban tersebut.

## Pemeriksaan satu contoh disisihkan

[Penilai baru](../scripts/simbion/check_arc_failures.py) menggunakan semua 313 kegagalan awal. Setiap contoh demonstrasi bergiliran menjadi soal sementara dan hanya contoh sisanya tersedia bagi mesin. Kategori mengikuti perubahan paling sering pada demonstrasi tiap tugas. Metrik ini menguji konsistensi ketika contoh berkurang. Tidak ada keluaran uji resmi yang dipakai sebagai demonstrasi.

| Jenis perubahan dominan | Soal | Contoh disisihkan | [Lama](target/v9.0-composition/heldout.json) benar ≤3 | [Baru](target/v9.0-assembly/heldout.json) benar ≤3 |
|---|---:|---:|---:|---:|
| Penambahan warna baru | 41 | 127 | 6 | 8 |
| Penambahan dengan warna yang ada | 54 | 184 | 5 | 6 |
| Potongan persis | 14 | 48 | 5 | 5 |
| Penghapusan | 5 | 16 | 1 | 1 |
| Pembesaran atau perubahan rasio | 17 | 68 | 2 | 17 |
| Perpindahan dengan jumlah tiap warna tetap | 27 | 90 | 4 | 16 |
| Perubahan campuran | 53 | 176 | 9 | 9 |
| Pewarnaan ulang | 48 | 148 | 12 | 16 |
| Pengecilan lainnya | 54 | 198 | 1 | 13 |
| **Total** | **313** | **1.055** | **45** | **91** |

Pilihan pertama naik dari 26 menjadi 65 dari 1.055. Pada batas tiga kandidat, jumlah soal yang berhasil di seluruh putaran naik dari 4 ke 15 dari 313. Angka 15 ini menghitung konsistensi demonstrasi, terpisah dari 15 tambahan pada evaluasi resmi.

## Transfer, kalibrasi dan fungsi kognitif

[120 kontrol sintetis](target/v9.0-assembly/transfer.json) menggunakan enam keluarga aturan dengan ukuran uji lebih besar dari contoh. Hasil pilihan pertama naik dari 35 menjadi 114 dan tiga kandidat dari 36 menjadi 116. Pada tujuh kasus penempatan salinan dengan jumlah dua warna sama di contoh terkecil, hanya tiga tuntas. [Pengujian lanjutan](target/v9.0-assembly/tie_check.json) mempertahankan masukan uji dan mengganti demonstrasi yang seri dengan contoh yang tidak seri. Hasil menjadi tujuh dari tujuh. Contoh pengganti juga berbeda susunan sel, sehingga pengaruh seri belum terisolasi sepenuhnya. Hasil awal tetap dilaporkan.

[Intervensi pemeringkat](target/v9.0-assembly/intervention.json) menguji laporan perubahan keputusan dengan proses pembanding. Ada 75 laporan yang sesuai dengan kontrol dan 23 masukan yang berubah pilihan pertamanya. Prioritas validasi menambah 21 soal benar pada pilihan pertama dibanding kontrol build yang sama. Efek ini mencakup semua keluarga aturan dan terpisah dari selisih versi. Seluruh 75 pilihan pertama dengan dukungan validasi tepat pada sampel ini.

[Uji ketahanan ARC](target/v9.0-assembly/robustness.json) mempertahankan 101 dari 102 keberhasilan awal ketika warna selain nol diacak, 101 ketika grid dicerminkan horizontal dan 102 ketika urutan demonstrasi dibalik. Pada ukuran pilihan pertama, angka yang bertahan masing-masing 93, 95 dan 96 dari 96.

[Audit kumpulan kandidat](target/v9.0-assembly/ceiling.json) menghitung 103 soal dengan setidaknya satu solusi lengkap sebelum pemangkasan. Satu soal mempunyai solusi di luar batas tiga kandidat. Dari 297 lainnya, 65 memuat masukan gagal yang hanya mendapat perkiraan dan 232 memiliki masukan dengan hipotesis tetapi tidak ada kandidat benar. [Kelompok 298 kegagalan akhir](target/v9.0-assembly/gaps.json) memakai klasifikasi lebih kasar dari pengujian satu contoh disisihkan.

[Kalibrasi diagnostik](target/v9.0-assembly/calibration.json) menggunakan 416 masukan training untuk menghitung peluang benar per kategori lalu menilai 419 masukan evaluasi. Dibandingkan prediksi konstan training, Brier turun dari 0,2121 ke 0,0648 dan ECE sepuluh interval dari 0,1633 ke 0,0695. Estimasi satu kandidat tanpa dukungan validasi sebesar 48,4% sedangkan hanya 7 dari 29 benar. Kalibrasi ini adalah analisis eksternal dan tidak menjadi keyakinan runtime Damar.

[251 tes Rust](target/v9.0-assembly/test-result.txt) lulus tanpa kegagalan. Uji mulai ulang, isolasi memori, migrasi, intervensi afek, adaptasi tujuan, [kontrol kubus](target/v9.0-assembly/cube.json), [garis](target/v9.0-assembly/controls.json) dan [koreksi pengalaman](target/v9.0-assembly/paths.json) juga dijalankan.

Bukti P2, P3, P4 dan P8 bertambah dalam lingkup pencarian grid. Bukti lintas kanal, model dunia, afek, memori jangka panjang, motivasi, atribusi tindakan dan peta sistem pada P1 serta P5–P11 masih parsial sebagaimana di [evaluasi sebelumnya](COGNITION-V9-REASONING.md). Belum ada data pasangan sesi manusia di folder pilot lokal. C5 memerlukan pilot manusia berizin, batas kesetaraan yang dibekukan dan evaluasi konfirmatori E7-11 serta E7-12. C6 memerlukan penilaian independen lintas teori dan tingkat analisis. Tes di sini tidak menetapkan pengalaman subjektif. Build disimpan terpisah dari proses Damar aktif.

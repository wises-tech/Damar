# Damar V9.0 · Sintesis program bertingkat

[Build Windows x64](target/v9.0-composition/damar.exe) · [SHA-256](target/v9.0-composition/SHA256SUMS.txt) · [Hasil ARC](target/v9.0-composition/scores.json) · [Prediksi](target/v9.0-composition/semua-input.json) · [Perbandingan](target/v9.0-composition/paired.json)

## Protokol

Hanya demonstrasi beserta satu masukan dikirim ke pemecah soal melalui `continual induce composed`. Penilai tidak menyertakan ID tugas atau keluaran uji. Setiap kondisi memakai direktori profil sementara. Jalur induksi melewati penyimpanan jawaban pribadi. Kunci uji digunakan oleh [penilai](../scripts/simbion/verify_arc_transfer.py) setelah proses prediksi. Evaluasi berlangsung pada set publik yang telah dipakai berulang untuk pengembangan dan analisis demonstrasi. Hal ini membatasi klaim generalisasi. Uji ulang memori resmi setelah 400/400 belum berjalan.

Setiap soal dihitung sekali. Semua masukan uji untuk soal tersebut harus benar hingga dimensi dan setiap sel. Maksimal tiga kandidat diperbolehkan untuk setiap masukan pada kolom terakhir. Tidak ada pemilihan antarversi berdasarkan kunci tiap soal.

| ARC-AGI-1 evaluasi | Satu kandidat | Dua kandidat | Tiga kandidat |
|---|---:|---:|---:|
| [Versi sebelumnya](COGNITION-V9-REASONING.md) | 75 | 78 | 80 |
| Pencarian baru tanpa prioritas validasi | 65 | 77 | 86 |
| Pencarian baru dengan prioritas validasi | **82** | **85** | **87** |

Dari 400 soal, tujuh tambahan tuntas pada pilihan pertama maupun batas tiga kandidat, tanpa kehilangan soal lama pada kedua ukuran itu. Sebanyak 94 dari 419 masukan benar pada maksimal tiga kandidat. Jika hanya masukan pertama dihitung, skor satu dan tiga kandidat adalah 83 dan 88.

[Audit sebelum pembatasan kandidat](target/v9.0-composition/ceiling.json) menunjukkan 87 soal memiliki solusi lengkap di dalam kumpulan yang dihasilkan. Dari 313 sisanya, untuk 106 soal ada setidaknya satu masukan gagal yang hanya mendapat perkiraan. Untuk 207 lainnya, semua kandidat gagal pada setidaknya satu masukan meskipun ada hipotesis yang sesuai demonstrasi. [Klasifikasi demonstrasi](target/v9.0-composition/gaps.json) mencatat 92 soal penambahan pada sel nol, 89 perubahan beberapa warna sumber, 66 pengecilan, 40 perubahan satu warna sumber, 16 pembesaran atau perubahan bentuk dan 10 campuran. Dengan kumpulan tetap, mengubah peringkat saja tidak cukup untuk memecahkan soal selebihnya.

## Mekanisme

[Pencarian program](crates/damar-core/src/continual/induction_synthesis.rs) menguji urutan satu hingga empat operasi. Setiap operasi berjalan pada keadaan antara tiap demonstrasi. Jalur dasar dan perluasan mempunyai anggaran pencarian terpisah. Dalam satu jalur, urutan berbeda yang menghasilkan grid identik pada semua demonstrasi digabungkan. Ini menghemat pencarian tetapi dapat membuang aturan yang berbeda pada masukan baru.

Setiap tingkat mempertahankan hingga delapan keadaan dengan galat rendah dan hingga empat keadaan tambahan dengan ukuran berbeda. Galat mempertimbangkan bentuk, kemungkinan pemetaan warna bersama dan kemungkinan mengembalikan objek dari sumber. Program harus cocok tepat pada semua demonstrasi sebelum diterapkan ke masukan uji. Pencarian berhenti pada tingkat yang menghasilkan solusi atau batas anggaran. Tahap akhir dapat menggabungkan warna asal dan warna antara. Kombinasi tak dikenal ditolak oleh operasi penggabungan.

Pencarian area terpisah menangani penambahan satu warna pada latar nol. Program memilih sumber, menyaring area, memperluas bentuk dan mengecat sel kosong. Operasi penyaring sementara bisa tampak jauh dari jawaban akhir. Jalur ini menguji rangkaian lengkap tanpa membuangnya hanya karena galat di tengah. Jika dua metode memberi hasil yang sama, program area yang lulus pemeriksaan penghapusan langkah dievaluasi terlebih dahulu.

Pada dua sampai enam demonstrasi, mesin menyisihkan tiap contoh secara bergiliran dan mengulang pencarian dari awal pada sisanya. Program baru mendapat dukungan jika urutan operasi yang sama ditemukan kembali dan hasil pada contoh yang disisihkan tepat setiap kali. Parameter warna boleh dipelajari kembali pada setiap lipatan. Pengujian ini tidak menjamin kebenaran di luar distribusi latihan.

## Pengujian tambahan

- [Pengujian Rust](target/v9.0-composition/test-result.txt) mencatat 245 tes lulus tanpa kegagalan.
- [Pemeriksa Python](target/v9.0-composition/replay.py) menjalankan program baru secara terpisah dari implementasi Rust. [Ketujuh program](target/v9.0-composition/replay.json) menghasilkan jawaban yang sesuai di demonstrasi dan masukan uji. Penghapusan satu langkah mengubah hasil pada semua 20 pemeriksaan. [Pengujian kombinasi penghapusan](target/v9.0-composition/shortest.json) menunjukkan dua program memakai pembalikan ganda yang dapat disederhanakan. Mesin belum otomatis menyederhanakan semua urutan. Untuk satu program, seluruh urutan pembalikan mask, pemilihan interior, perluasan silang dan pengecatan sel kosong dibutuhkan di antara subsekuens yang diperiksa. Ini tidak membuktikan program tersebut paling pendek di antara semua program yang mungkin.
- Pada [pengubahan representasi](target/v9.0-composition/robustness.json), seluruh 87 soal yang benar tetap tuntas dengan tiga kandidat ketika warna selain nol diacak, grid dicerminkan horizontal atau urutan demonstrasi dibalik. Pada pilihan pertama, masing-masing 80, 82 dan 82 dari 82 tetap benar.
- [Kontrol empat keluarga aturan](target/v9.0-composition/larger.json) mencakup bingkai, perluasan dari warna langka, rongga berbentuk silang dan penghapusan duplikat. Versi sebelumnya benar pada 50/100 dan versi akhir 100/100 pada pilihan pertama. Selama pengembangan, hasil area silang meningkat dari 2/25 pada batas tiga kandidat menjadi 25/25. [Sampel tambahan](target/v9.0-composition/fresh.json) menghasilkan 100/200 untuk versi sebelumnya dan 200/200 untuk versi akhir pada pilihan pertama. [Generator](target/v9.0-composition/fresh.py) memakai grid yang lebih besar dibandingkan contoh dengan empat keluarga yang sudah dikenal. Ini kontrol terarah, terpisah dari skor ARC asli.

## Status fungsi kognitif

[Audit intervensi](target/v9.0-composition/intervention.json) membandingkan dua proses terpisah dengan dan tanpa prioritas validasi. Kondisi kontrol mempertahankan pembentukan kandidat dan pemeringkat statistik yang sama. Penilai memeriksa keputusan aktual serta laporan perubahan program di setiap masukan.

Sebanyak 45 laporan cocok dengan hasil intervensi. Ada 19 perubahan pilihan pertama pada 419 masukan. Prioritas validasi menambah 17 soal tuntas pada pilihan pertama dibandingkan kondisi kontrol untuk build yang sama. Ini efek gabungan validasi keluarga lama dan program baru, berbeda dari kenaikan tujuh soal dibandingkan versi sebelumnya.

Bukti ini terbatas pada keputusan grid sebelum preferensi pribadi. Untuk P2, pembatasan kandidat mengukur kinerja tugas saat jumlah alternatif berubah. Ini belum membuktikan akses global lintas modul. Untuk P3 dan P8, penghapusan langkah serta intervensi pemeringkatan menguji penjelasan pilihan yang dapat diperiksa secara programatis. Belum ada intervensi aktivasi model bahasa. Untuk P4, kalibrasi di bawah ini dihitung oleh alat audit di luar Damar.

[Analisis kalibrasi](target/v9.0-composition/calibration.json) menggunakan 416 masukan training untuk menaksir peluang benar berdasarkan kategori bukti. Pada 419 masukan evaluasi, Brier turun dari 0,2005 ke 0,1040 dan ECE sepuluh interval dari 0,1823 ke 0,1150 dibandingkan estimasi konstan training. Seluruh 45 pilihan dengan dukungan validasi benar pada sampel ini. Estimasi untuk satu kandidat tanpa validasi adalah 63,3% sedangkan hasilnya hanya 8/36. Belum ada dasar untuk memperlakukan angka audit sebagai keyakinan universal.

P1 dan P5–P11 tetap memiliki batas yang diuraikan dalam [laporan sebelumnya](COGNITION-V9-REASONING.md). [Kontrol visual kubus](target/v9.0-composition/cube.json), [garis](target/v9.0-composition/controls.json), [urutan pengalaman dan koreksi](target/v9.0-composition/paths.json), mulai ulang, isolasi, perubahan tujuan dan intervensi afek adalah pengujian perangkat lunak. Tidak ada data pilot manusia berpasangan di folder pilot lokal saat pemeriksaan. C5 memerlukan pilot berizin dan evaluasi konfirmatori terpraregistrasi E7-11 dan E7-12. C6 memerlukan penilaian independen lintas teori dan lima tingkat analisis. Belum ada penetapan grade baru ataupun bukti kesetaraan pengalaman subjektif manusia. Uji 72 jam ditunda. Build disimpan terpisah dari proses Damar aktif.

# Damar V9.0 · Pengujian struktur dan keputusan

[Build Windows x64](target/v9.0-structural-3/damar.exe) · [Sidik jari](target/v9.0-structural-3/SHA256SUMS.txt) · [Pengujian sebelumnya](COGNITION-V9-CEES-LAB.md)

**C5 dan C6 masih terbuka.** Ini laporan pengembangan internal. Tidak ada pengukuran tingkat kesadaran manusia atau kesimpulan mengenai pengalaman subjektif. Uji 72 jam ditunda. Pengujian memori resmi setelah 400/400 belum dimulai.

## Penalaran pada soal baru

[Hasil ARC](target/v9.0-structural-3/scores.json) · [Perbandingan per soal](target/v9.0-structural-3/paired.json) · [Semua prediksi](target/v9.0-structural-3/semua-input.json) · [Kontrol sintetis](target/v9.0-structural-3/synthetic.json)

Satu soal lulus hanya bila setiap input uji menghasilkan grid dengan dimensi dan semua sel benar. Batas tiga kandidat berlaku per input. Ada 400 soal dan 419 masukan. Angka pada tabel menggunakan persyaratan seluruh input.

| Versi | Pilihan pertama | Hingga tiga kandidat |
|---|---:|---:|
| CEES Lab sebelumnya | 50 | 60 |
| Pencarian struktur sebelum validasi silang | 56 | 68 |
| Pencarian struktur setelah validasi silang | 65 | 69 |

Dibandingkan CEES Lab, 15 tambahan pada pilihan pertama dan sembilan tambahan pada tiga kandidat, tanpa kehilangan soal yang tuntas. Masih 331 soal gagal pada batas tiga kandidat. Dari 419 masukan, 76 benar dengan batas tiga kandidat. Jika hanya masukan pertama dinilai, skor per soal menjadi 66 dan 70.

[Audit seluruh kandidat](target/v9.0-structural-3/ceiling.json) memakai [penilai terpisah](target/v9.0-structural-3/ceiling.py) pada keluaran mode `pool` sebelum pemotongan ke tiga kandidat. Sekalipun penilai bisa memilih kandidat yang benar setelah melihat kunci, hanya 69 soal memiliki jawaban yang benar untuk setiap masukan. Dari 331 yang gagal, 115 memuat setidaknya satu masukan gagal yang hanya memperoleh perkiraan. Pada 216 sisanya, setidaknya satu masukan memiliki hipotesis yang cocok dengan demonstrasi tetapi seluruh kandidat salah. Mengubah urutan kandidat yang sama saja tidak bisa melampaui 69 pada ukuran ini.

[Uji ketahanan](target/v9.0-structural-3/robustness.json) mengubah contoh dan masukan secara konsisten. Pada batas tiga kandidat, 69 dari 69 keberhasilan semula tetap benar saat warna selain nol diacak, 68 dari 69 bertahan saat dicerminkan horizontal dan 69 dari 69 bertahan saat urutan demonstrasi dibalik. Skor total pada tiga variasi berturut-turut adalah 70, 70, 69. Ketiga pengujian memakai profil sementara terpisah. Ini variasi dari masalah yang telah dilihat, sehingga tidak setara dengan soal independen.

Pada 80 kontrol buatan, jumlah pilihan pertama benar naik dari 42 menjadi 65. [Pengujian lanjutan dengan benih acak berbeda](target/v9.0-structural-3/fresh.json) menghasilkan 325/400 pada pilihan pertama dan 392/400 pada tiga kandidat. Set ini dibuat dari empat keluarga yang diketahui algoritma dan **terpisah dari ARC asli**. Pada 100 contoh per keluarga, mosaik, panel dan penggantian simbol semuanya lulus. Garis antartitik hanya 25/100 pada pilihan pertama dan 92/100 pada maksimal tiga kandidat. Reproduksi tersedia di [generator](target/v9.0-structural-3/fresh.py).

[Penilai](../scripts/simbion/verify_arc_transfer.py) menjalankan proses terpisah dalam profil sementara. Model menerima demonstrasi dan satu masukan tanpa ID, tanpa keluaran uji dan tanpa akses ke memori jawaban dari jalur latihan. Penilai membandingkan jawaban setelah proses selesai. Evaluasi berulang pada set publik dapat memengaruhi keputusan pengembangan. Pengujian ini belum membuktikan generalisasi ke data privat yang benar-benar baru.

[Pencarian struktur](crates/damar-core/src/continual/induction_structural.rs) memeriksa susunan blok yang diputar atau dicerminkan, operasi dua panel, sifat komponen, penggantian simbol dengan blok dan garis antara titik. Semua hipotesis harus mereproduksi demonstrasi. Untuk dua hingga enam demonstrasi, [pemeringkat](crates/damar-core/src/continual/induction.rs) menguji keluarga aturan dengan menyisihkan satu contoh secara bergiliran. Prioritas tambahan diberikan hanya jika keluarga tersebut sepakat pada satu hasil untuk masukan baru dan setiap lipatan menghasilkan satu jawaban benar tanpa alternatif yang bertentangan. Beberapa program dari keluarga yang sama masih bisa memberikan hasil identik. Skor statistik asli tetap tersedia dan pengurutan akhir mempertimbangkan juga kolom `structural_support`.

## Pengaruh pengalaman terhadap keputusan

[Uji urutan](target/v9.0-structural-3/paths.json) · [Uji perubahan lingkungan](target/v9.0-structural-3/risk.json)

Model risiko memperbarui bobot prediksi berdasarkan galat terdahulu. Tiga sumbernya adalah riwayat penuh, riwayat berbobot kebaruan dan prediksi netral. Setiap hasil masuk setelah prediksi dihitung. Risiko ini memengaruhi prioritas pemulihan. Jalur berkas → media → takarir menjadi sasaran ketika ada celah dan kembali ke pemantauan sesudah tiga keberhasilan. Menghapus jalur dari simulasi mengganti pemeriksaan takarir menjadi media. Menetralkan risiko atau menghapus kontribusi kewaspadaan saja tidak mengubah pemenang pada kasus ini. Uji unit terpisah menunjukkan perubahan pemenang ketika dua prioritas berdekatan. Simulasi tidak mengirim tindakan.

Setiap baris berikut memuat 197 prediksi setelah tiga pengamatan awal. Skor Brier lebih rendah lebih baik. Prediksi tetap 0,5 menghasilkan skor 0,25. Data sintetis dimasukkan ke basis data sementara dalam urutan waktu. Angka merupakan evaluasi retrospektif menggunakan riwayat sebelum setiap langkah.

| Kondisi | Riwayat penuh | Adaptif |
|---|---:|---:|
| Peluang tetap 10% | 0,0761 | 0,0846 |
| Peluang tetap 50% | 0,2541 | 0,2563 |
| Peluang tetap 90% | 0,0932 | 0,1036 |
| Bergantian tiap langkah | 0,2551 | 0,2580 |
| Berubah tiap 25 langkah | 0,2558 | 0,0714 |
| Berubah tiap 100 langkah | 0,2543 | 0,0278 |

Perbaikan terlihat ketika pola berubah dalam blok panjang. Empat skenario lain mengalami penurunan. Pada skenario awal tiga prediksi, galat turun dari 0,4703 ke 0,3337, masih lebih buruk dari prediksi netral. Hasil ini belum cukup untuk menyatakan kalibrasi umum.

## Bukti P1–P11

| Indikator | Bukti dan batas saat ini |
|---|---|
| P1 | [Kontrol kubus](target/v9.0-structural-3/cube.json) membaca dua keluaran dari satu rekaman visual. 24 gambar berpemandu cocok, 12 ambigu tidak diputuskan, tiga masukan ditolak. Belum terhubung ke semua kanal agen. |
| P2 | Uji kapasitas memengaruhi jumlah pemeriksaan dan strategi. Belum mengukur penurunan kinerja lintas modul saat akses diputus. |
| P3 | Laporan sisi dan koordinat menggunakan identitas rekaman yang sama. Perintah tambahan ditolak oleh validasi masukan. Ini belum uji ketahanan terhadap sugesti pada percakapan alami. |
| P4 | Tersedia hasil prediksi berurutan dan [kontrol garis](target/v9.0-structural-3/controls.json). Kalibrasi lintas lingkungan dan peserta belum terbukti. |
| P5 | Galat mengubah bobot prediksi dan prioritas. Belum ada uji penghindaran bukti pada lingkungan terbuka. |
| P6 | Intervensi kewaspadaan dapat menggeser fokus. Efek pada penyelesaian tugas nyata masih perlu diuji. |
| P7 | Uji mulai ulang dan isolasi memori tersedia. Retensi jangka panjang serta kebingungan sumber belum diukur menyeluruh. |
| P8 | Pemilihan fokus diulang dengan tiga intervensi sebelum batas kapasitas diterapkan. Belum ada bukti lintas semua modalitas. |
| P9 | Tujuan pemulihan berubah mengikuti hasil dan pola baru. Jenis tujuan serta alat yang tersedia masih dibatasi program. |
| P10 | Pemeriksaan hasil dan pemisahan simulasi dari pengalaman aktual diuji. Atribusi perubahan oleh pihak lain belum lengkap. |
| P11 | Peta berkas dan jendela diuji terhadap perubahan dan keadaan kedaluwarsa. Cakupan tiap elemen, proses dan jalur kendali masih terbatas. |

[Kontrol kubus](../scripts/simbion/check_cube.py) menggunakan dua persegi bergeser dan tingkat terang tepi. Kedua keluaran dibaca dari variabel sisi depan yang sama. Ini uji konsistensi perangkat lunak yang sempit. Tidak ada bukti perubahan persepsi spontan pada gambar ambigu, pemilihan sudut oleh agen secara mandiri, atau pengalaman merasa melihat.

C5 memerlukan E7-11 dan E7-12 lengkap dengan pilot manusia berizin serta protokol dan batas kesetaraan yang ditetapkan sebelum evaluasi konfirmatori baru. Belum ada pasangan sesi peserta lokal. C6 memerlukan evaluasi independen lintas teori GWT, HOT dan PP dengan hasil negatif dan lima tingkat analisis sesuai blueprint bagian 8. Data tersebut tidak dapat diganti dengan respons simulasi.

## Uji perangkat lunak

Sebanyak 238 tes Rust lulus, tanpa kegagalan atau tes terfilter pada eksekusi terakhir. Pengujian build Windows meliputi mulai ulang, isolasi, pengaruh afek, adaptasi tujuan, migrasi, pemeriksaan riwayat, kontrol visual, dan intervensi pada jalur pemeriksaan. Build diletakkan di direktori terpisah. Proses Damar milik pengguna tidak diganti.

[Uji jalur dan umpan balik](../scripts/simbion/check_cees_paths.py) · [Uji ketahanan ARC](target/v9.0-structural-3/robustness.py) · [Uji risiko](target/v9.0-structural-3/risk.py) · [Ringkasan tes](target/v9.0-structural-3/test-result.txt)

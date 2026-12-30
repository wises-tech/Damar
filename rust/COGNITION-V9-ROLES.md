# Damar V9.0 · Belajar dari 287 kegagalan ARC

[Build Windows](target/v9.0-roles/damar.exe) · [SHA-256](target/v9.0-roles/SHA256SUMS.txt) · [Skor](target/v9.0-roles/scores.json) · [Prediksi 419 masukan](target/v9.0-roles/semua-input.json) · [Perbandingan](target/v9.0-roles/paired.json)

**136/400 soal ARC-AGI-1 publik selesai dengan maksimal tiga kandidat, naik 23 soal dari 113.** Pilihan pertama naik 21 soal. Tidak ada soal lama yang hilang pada ketiga batas kandidat. Sebanyak 145 dari 419 masukan benar dalam tiga kandidat. Masih ada 264 soal yang belum tuntas.

| Build | Pilihan pertama | Maksimal dua | Maksimal tiga |
|---|---:|---:|---:|
| [Sebelumnya](COGNITION-V9-BORDER.md) | 105 | 110 | 113 |
| [Pengecilan dan penyusunan](target/v9.0-reduce/scores.json) | 119 | 125 | 129 |
| [Pengisian dan validasi per putaran](target/v9.0-fill/scores.json) | 123 | 130 | 133 |
| Build terakhir tanpa prioritas validasi | 97 | 123 | 132 |
| Build terakhir dengan prioritas validasi | **126** | **133** | **136** |

[Penilai](../scripts/simbion/verify_arc_transfer.py) memisahkan semua kunci uji dari proses induksi. Masukan Damar hanya berupa demonstrasi dan satu grid. Tidak ada ID soal, pemanggilan ulang jawaban memori, atau umpan balik dari kunci uji pada jalur ini. Seluruh masukan sebuah soal harus benar hingga setiap sel dan ukuran. Batas kandidat berlaku per masukan. Pengembang menggunakan demonstrasi kegagalan dan hasil evaluasi publik secara berulang. Perbaikan ini berupa kode induksi dan pemilihan aturan yang dipakai bersama. Skor tidak membuktikan pembelajaran mandiri tanpa pengembang maupun generalisasi ke set privat.

## Perubahan dan kegagalan yang dikoreksi

- [Pengecilan grid](crates/damar-core/src/continual/induction_reduction.rs) mencoba aturan yang sama pada seluruh pasangan contoh. Fitur mencakup frekuensi komponen, warna dominan per bagian, posisi relatif, pengecualian di antara pola berulang, bentuk yang disalin mengikuti urutan penanda dan kedalaman lapisan. Sebanyak 16 soal tambahan pada build pertama berasal dari kelompok ini.
- [Pengisian grid](crates/damar-core/src/continual/induction_completion.rs) mencari penjelasan yang mempertahankan sel di luar satu warna yang dapat berubah. Warna itu ditentukan dari perbedaan pada demonstrasi. Pemisahan ini penting saat dinding berwarna mendominasi tepi. Kandidat mencakup pengisian ruang terhubung, legenda bingkai, urutan dan celah internal.
- [Validasi](crates/damar-core/src/continual/induction.rs) dan [sintesis](crates/damar-core/src/continual/induction_synthesis.rs) sekarang menghitung ulang warna latar setelah menyisihkan contoh. Versi pertama yang menolak bukti ketika warna latar berubah menggagalkan satu tes Rust dan menurunkan satu soal lama ke pilihan ketiga. Versi berikutnya membalik normalisasi, menyisihkan contoh, lalu memasang ulang transformasi pada contoh tersisa. Tes asli dipertahankan.

## Konsistensi aturan dari lebih sedikit contoh

[Audit](../scripts/simbion/check_arc_failures.py) menjalankan 966 percobaan dari 287 kegagalan [build awal](target/v9.0-border/heldout287.json) pada [build terakhir](target/v9.0-roles/heldout287.json). Setiap demonstrasi bergantian menjadi soal sementara. Sidik kelompok tugas dicocokkan sebelum membandingkan hasil. Angka ini tidak ditambahkan ke skor ARC.

| Hasil | Awal | Terakhir |
|---|---:|---:|
| Pilihan pertama benar | 18/966 | 84/966 |
| Benar dalam tiga kandidat | 41/966 | 110/966 |
| Semua contoh satu soal benar di pilihan pertama | 0/287 | 21/287 |
| Semua contoh satu soal benar dalam tiga kandidat | 4/287 | 27/287 |

Perbaikan terbesar dalam tiga kandidat terjadi pada pengecilan (1 menjadi 40 dari 186), pemotongan (5 menjadi 15 dari 48), dan pengisian dengan warna yang sudah ada (5 menjadi 20 dari 184). Tidak ada kenaikan pada kategori penghapusan, perluasan, perpindahan, mutasi campuran atau penggantian warna.

[Audit kumpulan kandidat](target/v9.0-roles/ceiling.json) menemukan solusi lengkap untuk 137 soal sebelum pemangkasan akhir. Pada 50 soal tersisa setidaknya satu masukan gagal hanya memperoleh perkiraan cadangan, sementara 213 soal lain memiliki hipotesis tanpa solusi lengkap. Hanya satu soal yang dapat dipulihkan sepenuhnya dengan pengurutan ulang kumpulan ini.

[Klasifikasi seluruh demonstrasi 264 kegagalan](target/v9.0-roles/gaps.json) mencatat 82 soal penambahan, 78 perubahan dari banyak warna, 48 pengecilan, 34 perubahan dari satu warna, 13 perluasan atau perubahan bentuk dan 9 campuran. [Dari 48 pengecilan](target/v9.0-roles/reduction.json), 10 menunjukkan pemotongan persis, 16 lainnya berukuran keluaran tetap, satu memiliki rasio bilangan bulat tetap dan 21 bersifat variabel. Audit per kelompok di atas memakai kategori mayoritas pada 287 soal awal. Klasifikasi 264 memakai keseragaman semua demonstrasi.

[Pemeriksaan ulang 264 kegagalan](target/v9.0-roles/heldout264.json) menghasilkan 17 pilihan pertama dan 40 jawaban tiga kandidat benar dari 896 percobaan. Empat soal konsisten pada semua contoh dalam tiga kandidat. Kelompok lebih kecil ini menjadi pembanding untuk iterasi berikutnya.

[Uji ketahanan](target/v9.0-roles/robustness.json) mempertahankan 136 dari 136 keberhasilan ketika urutan demonstrasi dibalik. Saat warna selain nol diacak, 134 bertahan dan satu soal baru benar. Saat dicerminkan horizontal, 131 bertahan dan satu soal baru benar. Dengan satu kandidat, jumlah yang bertahan untuk ketiga kondisi adalah 126, 122 dan 121 dari 126.

## Kontrol pembelajaran dan sumber ingatan

[Generator pengecilan](../scripts/simbion/check_reduction_transfer.py) menguji lapisan, hitungan objek, penggabungan sel dan objek unik dengan warna acak dan ukuran baru. [Uji pengisian](target/v9.0-roles/stress.py) mengubah ukuran dari 8–12 menjadi 14–20 pada urutan, bingkai, celah dan pengisian terhalang. Generator menguji keluarga yang sengaja dikembangkan. Keberhasilan di sini belum menjawab persoalan domain terbuka.

- [Pengecilan](target/v9.0-roles/reduction-transfer.json) naik dari [27/120](target/v9.0-border/reduction-transfer.json) menjadi 120/120 di pilihan pertama. [Pengisian](target/v9.0-roles/stress.json) naik dari 48/96 menjadi 96/96. [Permutasi seluruh warna dalam generator](target/v9.0-roles/palette-stress.json) juga menghasilkan 96/96.
- [Kontrol ingatan](target/v9.0-roles/source-controls.json) pada 96 soal sintetis mengonfirmasi pilihan yang benar dan memanggilnya dari proses baru. Seluruh 96 jawaban tepat dan sumbernya tercatat sebagai ingatan terkonfirmasi. Tidak ada pemanggilan ulang keliru saat grid pertanyaan dipertahankan tetapi demonstrasi diganti.
- Di uji preferensi terpisah, setelah 12 koreksi, pilihan refleksi pada 40 soal ambigu baru naik dari 0 ke 40. Jalur ini mengubah urutan pilihan dan tidak dihitung dalam skor ARC.

## P1–P11 dan pembanding manusia

[266 tes Rust](target/v9.0-roles/test-result.txt) lulus, termasuk enam tes tambahan. Kontrol mulai ulang, isolasi, migrasi, intervensi afek dan adaptasi tujuan juga lulus.

| Indikator | Bukti dan batas |
|---|---|
| P1 | [Kontrol kubus](target/v9.0-roles/cube.json) dan [garis](target/v9.0-roles/controls.json) hanya menguji perangkat lunak. Integrasi semua jalur keluaran belum dibuktikan. |
| P2 | [Intervensi pemeringkat](target/v9.0-roles/intervention.json) menambah 29 soal benar di pilihan pertama. Belum ada pengukuran gangguan siaran lintas semua modul. |
| P3 | Seratus laporan cocok dengan intervensi dan 31 masukan berubah pilihan pertama. Pada 96 kontrol, kolom instruksi yang tidak dibaca API tidak mengubah prediksi maupun laporan. Ketahanan terhadap sugesti percakapan belum diukur. |
| P4 | Validasi mendukung 99 pilihan benar dari 100 masukan yang memperoleh dukungan. Kalibrasi eksternal diuraikan di bawah. |
| P5 | [Urutan risiko dan pemulihan](target/v9.0-roles/paths.json) memengaruhi fokus pada simulasi terbatas. Belum diuji di lingkungan terbuka. |
| P6 | Pengaruh dan peluruhan afek diuji secara lokal. Dampak pada tugas nyata belum terukur penuh. |
| P7 | Sumber ingatan lintas proses diuji. Retensi jangka panjang belum diukur. |
| P8 | Perubahan fokus teruji dalam simulasi. Peran kausal lintas modalitas belum terbukti. |
| P9 | Tujuan pemulihan dan preferensi berubah setelah bukti baru. Motivasi terbuka di luar kategori rancangan belum terbukti. |
| P10 | Pemeriksaan hasil dan migrasi diuji. Atribusi perubahan oleh pihak lain belum lengkap. |
| P11 | Peta berkas dan jendela diuji. Belum ada verifikasi cakupan seluruh elemen dan jalur kendali yang selalu diperbarui. |

[Kalibrasi ARC](target/v9.0-roles/calibration.json) dari 416 masukan training ke 419 masukan evaluasi menghasilkan Brier 0,0757 dan ECE sepuluh interval 0,0519 dibanding 0,2278 dan 0,1012 untuk prediksi konstan. Kategori satu kandidat tanpa dukungan masih terlalu optimistis dengan estimasi 46,9% dan 8 benar dari 30.

[Detektor visual](target/v9.0-roles/visual-detector.json) benar 779/864. Kontras terendah hanya 112/192 benar dan 5/288 bidang kosong menghasilkan respons palsu. [Kalibrasi terpisah](target/v9.0-roles/visual-calibration.json) memetakan empat tingkat keyakinan dari 864 pengamatan pertama, kemudian menguji 864 gambar baru dari generator yang sama. Brier turun dari 0,1219 ke 0,0745 dan ECE dari 0,1617 ke 0,0143. Keputusan tetap 777 benar dari 864. Kedua analisis kalibrasi berlangsung di luar runtime Damar.

[Catatan CEES](COGNITION-V9-CEES-LAB.md) dan blueprint V8.1 §8 memisahkan kemampuan fungsional dari perbandingan manusia. Tidak ditemukan pasangan sesi manusia di lokasi pilot lokal. C5 membutuhkan E7-11 dan E7-12 lengkap, peserta berizin, hipotesis dan batas kesetaraan yang dibekukan sebelum evaluasi konfirmatori. Pengukuran perangkat lunak ini bersifat eksplorasi. C6 membutuhkan penilaian independen GWT, HOT dan PP beserta hasil negatif dan pelaporan lima tingkat. Bukti saat ini mencakup perilaku dan sebagian komputasi fungsional. Struktur kausal intrinsik, pembanding tingkat organisme dan interaksi organisme–lingkungan belum lengkap. Tidak ada grade atau klaim kesadaran subjektif baru.

Build kandidat disimpan terpisah dari Damar aktif. Uji 72 jam dan uji retensi resmi 400 soal setelah target tercapai tetap ditunda.

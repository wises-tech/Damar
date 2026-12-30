# Damar V9.0 · Evaluasi 298 kegagalan ARC

[Build Windows](target/v9.0-border/damar.exe) · [SHA-256](target/v9.0-border/SHA256SUMS.txt) · [Skor](target/v9.0-border/scores.json) · [Prediksi](target/v9.0-border/semua-input.json) · [Perbandingan](target/v9.0-border/paired.json)

**113 dari 400 soal ARC-AGI-1 evaluasi publik selesai dengan maksimal tiga kandidat per masukan.** Tersisa 287 soal. Build ini terpisah dari Damar yang sedang berjalan.

| Versi | Pilihan pertama | Maksimal dua | Maksimal tiga |
|---|---:|---:|---:|
| [Sebelumnya](COGNITION-V9-ASSEMBLY.md) | 96 | 99 | 102 |
| Versi baru tanpa prioritas validasi silang | 79 | 100 | 109 |
| Versi baru dengan prioritas validasi silang | 105 | 110 | 113 |

Setiap masukan dalam satu soal harus tepat sampai ukuran dan nilai semua sel. Sebanyak 121 dari 419 masukan benar dalam tiga kandidat. Tidak ada soal lama yang hilang pada ketiga batas kandidat. [Penilai](../scripts/simbion/verify_arc_transfer.py) mengirim demonstrasi dan grid masukan ke proses terisolasi tanpa ID atau kunci uji. Penilaian dilakukan setelah proses mengembalikan prediksi. Tidak ada respons dari pemanggilan kembali memori pada pengukuran ARC. Set publik ini digunakan berulang kali selama pengembangan, sehingga hasilnya belum mengukur generalisasi ke set privat independen.

## Apa yang berubah

- [Gerakan](crates/damar-core/src/continual/induction_motion.rs) mempertahankan bentuk objek saat bergeser sampai membentur penghalang. Tiga soal tambahan diselesaikan dengan aturan ini.
- [Relasi spasial](crates/damar-core/src/continual/induction_regions.rs) menghubungkan warna dengan posisi relatif objek atau penanda sudut. Dua tambahan berasal dari posisi dan satu dari sudut.
- [Topologi](crates/damar-core/src/continual/induction_topology.rs) memberi tiga tambahan dari rongga, pola interior dan lapisan berdasarkan jarak. Satu soal yang sebelumnya memiliki hasil benar di luar tiga besar kini benar di pilihan pertama dengan aturan jarak.
- [Normalisasi latar](crates/damar-core/src/continual/induction.rs) menghitung warna tepi yang bertahan pada pasangan contoh berukuran sama dan menukar warna itu dengan nol secara reversibel. Dibanding [versi antara](target/v9.0-regions/scores.json), dua soal tambahan memakai pohon relasi dan komposisi tiga operasi. Warna tepi dapat menyesatkan jika objek memenuhi bingkai.
- [Pemeringkat](crates/damar-core/src/continual/induction.rs) membedakan pola kedalaman absolut dan berulang serta memberi ruang untuk keluarga aturan lain pada pilihan ketiga. [Memori](crates/damar-core/src/continual/grid_memory.rs) memperbarui keterangan bukti setelah urutan pilihan berubah.

## Menyisihkan satu contoh

[Audit](../scripts/simbion/check_arc_failures.py) menggunakan 298 soal gagal yang sama pada [versi lama](target/v9.0-assembly/heldout298.json) dan [versi baru](target/v9.0-border/heldout298.json). Setiap contoh demonstrasi bergiliran menjadi soal sementara, dengan demonstrasi lain sebagai konteks. Ini mengukur konsistensi aturan dari contoh yang lebih sedikit. Hasil tidak ditambahkan ke skor ARC.

| Ukuran | Lama | Baru |
|---|---:|---:|
| Contoh benar di pilihan pertama | 21/998 | 34/998 |
| Contoh benar dalam tiga kandidat | 40/998 | 65/998 |
| Semua contoh satu soal benar di pilihan pertama | 0/298 | 5/298 |
| Semua contoh satu soal benar dalam tiga kandidat | 3/298 | 11/298 |

Kenaikan terbesar terjadi pada perpindahan objek (4 menjadi 13 dari 78) dan pewarnaan (8 menjadi 18 dari 138). Pada kelompok penambahan sel dengan warna yang sudah ada, hasil turun dari 6 ke 5 dari 184. Versi antara mencatat 35 pilihan pertama benar dan 62 keberhasilan dalam tiga kandidat dari 998. Penyusutan grid tetap 1 dari 186. [Audit sebelum pemangkasan](target/v9.0-border/ceiling.json) menemukan jawaban lengkap untuk 114 soal. Hanya satu dari 287 kegagalan yang dapat diatasi sepenuhnya dengan mengurutkan ulang kandidat yang sudah dihasilkan. Sebanyak 65 soal memuat masukan gagal dengan perkiraan cadangan dan 221 lainnya gagal meski memiliki hipotesis.

[Dari 287 kegagalan](target/v9.0-border/gaps.json), 64 memiliki keluaran lebih kecil pada semua demonstrasi. [Pemeriksaan berurutan](target/v9.0-border/reduction.json) menemukan 13 soal yang semua keluarannya berupa potongan persis, 20 lainnya berukuran keluaran tetap, satu dengan rasio bilangan bulat tetap dan 30 sisanya berukuran bervariasi. Pembagian ini memakai semua demonstrasi per soal, sedangkan audit 298 memakai kategori mayoritas. Prioritas berikutnya adalah membentuk aturan baru untuk memilih subgrid, menggabungkan bagian, dan membangun ulang struktur pada skala berbeda.

## Uji transfer dan kontrol

[Uji awal](target/v9.0-border/transfer.json) naik dari 50 ke 120 pilihan pertama benar dari 120. [Sampel baru](target/v9.0-border/fresh.json) naik dari 94 ke 200 dari 200. [Rotasi dan permutasi warna termasuk nol](target/v9.0-border/shift.json) naik dari 76 pada [build antara](target/v9.0-regions/shift.json) ke 120 dari 120. Pada [200 variasi baru](target/v9.0-border/new-shift.json) semua pilihan pertama tepat. Generator ini hanya mencakup lapisan, rongga, sudut dan pergeseran objek. Sepuluh konfirmasi sintetis per uji memori diberi label ingatan terkonfirmasi saat dipanggil kembali. Dalam uji preferensi terpisah, setelah 12 koreksi, pilihan refleksi naik dari 0 ke 40 pada 40 masukan baru yang ambigu.

[Intervensi pemeringkat](target/v9.0-border/intervention.json) memeriksa 80 laporan dan 28 perubahan pilihan pertama. Validasi silang membantu 26 soal pada pilihan pertama dibanding kontrol di build yang sama. Dari 80 masukan dengan dukungan validasi, satu tetap salah. Pada 419 masukan, nama program yang dilaporkan sama dengan pilihan pertama dan tak satu pun mengklaim jawaban uji terverifikasi.

[Kalibrasi eksternal](target/v9.0-border/calibration.json) memakai 416 masukan training untuk mengestimasi peluang per kategori dan 419 masukan evaluasi untuk mengukurnya. Dibanding prediksi konstan, Brier turun dari 0,2180 ke 0,0758 dan ECE sepuluh interval dari 0,1490 ke 0,0624. Brier memburuk dibanding 0,0648 pada versi sebelumnya. Untuk kandidat tunggal tanpa dukungan, estimasinya 46,9% sementara hanya 6 dari 29 benar. Angka ini tidak dipakai sebagai keyakinan runtime.

[Uji ketahanan](target/v9.0-border/robustness.json) mempertahankan 112 dari 113 keberhasilan awal ketika warna selain nol diacak, 112 ketika dicerminkan horizontal dan 113 ketika urutan contoh dibalik. Dua kondisi pertama masing-masing memperoleh satu soal pengganti. Pada pilihan pertama, jumlah yang bertahan masing-masing 102, 104 dan 105 dari 105.

## Indikator fungsional

[257 tes Rust](target/v9.0-border/test-result.txt) lulus dengan enam tes tambahan diikutkan. Kontrol mulai ulang, migrasi, isolasi, perubahan fokus dan tujuan serta intervensi dan peluruhan afek juga lulus. [Evaluasi sebelumnya](COGNITION-V9-REASONING.md) merinci batas setiap indikator.

| Indikator | Bukti dan batas |
|---|---|
| P1 | [Kubus](target/v9.0-border/cube.json) dan [garis](target/v9.0-border/controls.json) diuji di perangkat lunak. Integrasi seluruh kanal belum terbukti. |
| P2 | Intervensi prioritas validasi memengaruhi skor. Gangguan modul pada tingkat agen masih perlu diuji. |
| P3 | Laporan keputusan cocok dengan kontrol pemeringkat. Injeksi konsep dan kontrol sugesti masih terbuka. |
| P4 | Pemantauan pilihan terikat pada hasil yang dipilih. Kalibrasi kandidat tunggal masih lemah. |
| P5 | [Prediksi dan koreksi](target/v9.0-border/paths.json) diuji dalam simulasi terbatas. |
| P6 | Afek memengaruhi keputusan pada kontrol lokal. Dampak di tugas terbuka belum terukur penuh. |
| P7 | Memori terkonfirmasi dan isolasi teruji. Retensi jangka panjang belum diukur. |
| P8 | Fokus dan seleksi diuji dalam tugas terbatas. Peran kausal lintas modalitas belum terbukti. |
| P9 | Koreksi mengubah pilihan dan tujuan pemulihan. Motivasi di luar kategori rancangan masih terbuka. |
| P10 | Pemeriksaan hasil dan migrasi diuji. Atribusi tindakan pihak lain masih terbatas. |
| P11 | Peta berkas dan jendela diuji. Cakupan semua elemen dan jalur kendali belum diverifikasi. |

Belum ada pasangan sesi manusia di lokasi pilot lokal. C5 memerlukan peserta berizin, batas kesetaraan yang ditetapkan sebelumnya, serta E7-11 dan E7-12 lengkap. C6 memerlukan penilaian independen lintas GWT, HOT dan PP, hasil negatif, serta lima tingkat analisis. Skor ARC tidak menetapkan kesetaraan manusia atau pengalaman subjektif. Uji 72 jam dan pengujian retensi 400 soal setelah target tercapai tetap ditunda.

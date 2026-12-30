# Damar V9.0 · Pengujian ingatan pola

[Build Windows](target/v9.0-grid-retention/damar.exe) · [SHA-256](target/v9.0-grid-retention/SHA256SUMS.txt) · [Hasil sintetis](target/v9.0-grid-retention/memori-sintetis.json) · [Laporan ARC sebelumnya](COGNITION-V9-ARC400.md)

## Hasil yang harus dibedakan

**ARC-AGI-1 publik.** Pada putaran pengembangan sebelumnya, Damar menjawab benar 49 dari 400 soal untuk masukan pertama atau 48 dari 400 bila seluruh masukan wajib benar, dengan maksimal tiga pilihan per masukan. Hasil 419 masukan tersimpan dalam [arsip prediksi](target/v9.0-arc400/semua-input.json). Pemeriksaan prasyarat membaca arsip dan berhenti sebelum menjalankan putaran memori resmi. Tidak ada jawaban tes ARC yang dimasukkan ke memori untuk menaikkan skor.

**Latihan sintetis terpisah.** [Penguji](../scripts/simbion/check_grid_memory.py) membuat 400 grid biner 3 × 3 unik dengan satu aturan refleksi horizontal. Separuh contoh demonstrasi sengaja ambigu agar pertukaran warna juga cocok. Tugas sederhana ini dipakai untuk mengukur apakah Damar mengingat pilihan yang disetujui setelah restart. Kasus tidak mewakili 400 jenis penalaran independen.

| Kondisi | Hasil |
|---|---:|
| Pilihan pertama ketika memori kosong | 200/400 |
| Ada jawaban tepat di antara maksimum tiga kandidat awal | 400/400 |
| Pilihan tepat dipanggil dari memori setelah konfirmasi, pengacakan urutan dan restart | 400/400 |
| Pilihan pertama di ruang kerja lain tanpa ingatan tersebut | 200/400 |
| Pemanggilan memori yang keliru ketika contoh diubah | 0/40 |

Penilai hanya menyampaikan tiket dan nomor kandidat benar. Damar menyimpan grid pilihannya sendiri secara lokal. Proses baru membaca ulang grid yang disetujui tanpa menyusun hipotesis baru. Jalur penalaran tanpa memori menghasilkan kandidat yang identik dengan putaran awal. Dengan demikian kenaikan skor terjadi karena pengambilan jawaban yang sama. Pengujian ini belum menunjukkan perbaikan kemampuan generalisasi atau bobot model.

Pemeriksaan waktu tambahan memundurkan cap waktu pada basis data sementara. Saat berusia 29 hari, 400 jawaban dapat dipanggil. Pada 31 hari, tidak ada yang dipanggil dan ketepatan pilihan pertama kembali menjadi 200/400. Ini simulasi kebijakan kedaluwarsa. Uji waktu nyata 72 jam dan 30 hari belum dilakukan.

Uji kapasitas terpisah memasukkan 2.050 kasus refleksi sintetis 4 × 4 yang dikonfirmasi. Ada 2.048 baris tersisa. Dua kasus tertua tidak lagi dipanggil, sedangkan sampel kasus ketiga, keempat dan dua terakhir masih dipanggil. Batas ini berlaku khusus untuk jawaban pola pada satu ruang kerja.

Uji kemunduran jam menemukan dan memperbaiki penghapusan terlalu dini. Rekaman bercap waktu masa depan sekarang ditahan sampai waktu valid, lalu dapat dipanggil lagi. Perubahan isi grid tanpa pembaruan sidik jari ditolak. Pemeriksaan ini mendeteksi inkonsistensi penyimpanan, tanpa menjamin kebenaran pilihan pengguna.

Build akhir lulus 225 pengujian pustaka Core, tanpa kegagalan atau tes dilewati. Uji CLI migrasi dan identitas lulus. SHA-256 aplikasi adalah `2681785A8E76CA73DDAB31F29670EF193E32C44DF891043ECC144F50FB56A008`.

## Cara kerja di percakapan pemilik

Kirim satu baris berikut.

```text
pola visual {"train":[{"input":[[1,0],[0,1]],"output":[[0,1],[1,0]]}],"input":[[1,1,0],[0,0,0]]}
```

Damar menyajikan kandidat beserta tiket. Untuk contoh latihan ini, jika aturan yang dimaksud adalah refleksi horizontal, hasil yang benar ialah `[[0,1,1],[0,0,0]]`. Setelah memeriksa pilihan, gunakan `pola benar <tiket> <nomor>`. Pada uji lokal, pilihan kedua tersimpan dan muncul lagi sesudah restart. Konfirmasi menyatakan pilihan yang diterima pemilik dan dapat keliru. Damar memberi tahu bila jawaban berikutnya berasal dari ingatan.

Tiket berlaku satu jam dan hanya sekali pakai. Konfirmasi tidak dapat mengirim grid jawaban baru. Kunci memori terikat pada generasi ruang kerja, seluruh contoh dan masukan. Urutan contoh boleh berubah. Batas yang dipilih adalah 1.024 percobaan sementara dan 2.048 jawaban terkonfirmasi per ruang kerja, dengan masa panggil maksimum 30 hari. Pembersihan baris lama terjadi saat penulisan berikutnya. Operasi penghapusan memori pembelajaran juga membersihkan kedua tabel. Data uji disimpan dalam profil sementara dan tidak ditambahkan ke profil yang digunakan sehari-hari.

## Prosedur pengujian

Untuk mengulangi tes sintetis dengan profil baru, jalankan dari akar proyek.

```powershell
python -B scripts/simbion/check_grid_memory.py rust/target/v9.0-grid-retention/damar.exe
```

Jalur resmi menggunakan argumen tambahan `--arc-dir` dan `--prior` dengan direktori ARC-AGI-1 dan arsip lengkap prediksi independen. Penilai mengharuskan semua 419 masukan pada 400 soal telah memiliki jawaban benar dalam tiga pilihan tanpa pemanggilan memori. Setelah itu penilai memeriksa hasil awal dari profil kosong kembali, mengirim nomor pilihan yang benar, mengacak urutan, membuka proses baru dan membandingkan dengan profil terpisah. Tidak ada penjadwalan atau pemantauan otomatis ketika aplikasi ditutup.

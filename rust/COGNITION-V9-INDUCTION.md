# Damar V9.0 — penalaran pola dan perbandingan dengan manusia

[Kandidat Windows](target/v9.0-induction/damar.exe) · [SHA-256](target/v9.0-induction/SHA256SUMS.txt) · [Evaluasi sebelumnya](COGNITION-V9-EVIDENCE.md)

## Contoh penggunaan lokal

Kirim satu baris berikut dalam percakapan pemilik.

```text
pola visual {"train":[{"input":[[0,0,0,0],[0,1,2,0],[0,3,4,0],[0,0,0,0]],"output":[[2,1],[4,3]]},{"input":[[1,3,4],[4,2,1]],"output":[[4,3,1],[1,2,4]]}],"input":[[0,3,1,0],[0,4,2,0]]}
```

Hasil pertama pada contoh ini adalah `[[1,3],[2,4]]`. Damar mencerminkan grid secara horizontal dan memangkas latar berwarna nol. Bentuk grid harus persegi panjang dengan 1–30 baris dan kolom, warna 0–9 dan 1–12 contoh. Hanya data lokal yang digunakan. `evidence.trace` memuat kandidat, jumlah hipotesis dan hasil simulasi penghapusan langkah pada komposisi. Aturan yang cocok dengan seluruh contoh masih bisa salah pada masukan baru. Percobaan ini tidak menjalankan kode dari pengguna atau mengubah izin alat.

Coba juga `peta tubuh`, `status diri` dan `simulasi kognitif file dan video`. Peta mengambil sampel jendela depan dan paling banyak 64 entri tingkat atas ruang kerja. Klasifikasi berkas berdasarkan ekstensi, tanpa membaca isinya. Peta melewati nama bertitik, direktori dan symlink. ID disamarkan per proses. Tanda perubahan dari ukuran dan waktu modifikasi dapat melewatkan perubahan yang mempertahankan keduanya.

## Perbandingan yang dapat diulang

Studi [H-ARC, bagian 2.1 dan Tabel 1](https://arxiv.org/pdf/2409.01374) menggunakan 1.729 peserta secara keseluruhan. Setiap peserta hanya mengerjakan sebagian soal. Rata-rata publik per soal menjadi acuan, bukan hasil pilot lokal. Data tugas berasal dari [ARC-AGI-1 pada revisi 3990304](https://github.com/fchollet/ARC-AGI/tree/399030444e0ab0cc8b4e199870fb20b863846f34/data).

Jalankan dari akar repositori. Ganti direktori terakhir dengan direktori data berisi training dan evaluation dari revisi tersebut.

```powershell
python -B scripts/simbion/compare_arc.py rust/target/v9.0-induction/damar.exe C:/Data/ARC-AGI/data --split training
python -B scripts/simbion/compare_arc.py rust/target/v9.0-induction/damar.exe C:/Data/ARC-AGI/data --split evaluation
```

[Penilai](../scripts/simbion/compare_arc.py) hanya menyerahkan contoh dan masukan tes pertama per soal kepada proses lokal dengan profil sementara. Nama soal dan jawaban tes tidak disertakan. Penilai membandingkan dimensi serta setiap sel dengan jawaban yang disimpan terpisah. Tidak menjawab dihitung salah. Urutan tiga prediksi sudah ditentukan sebelum penilaian. Manusia menggunakan antarmuka visual dengan kesempatan memperbaiki jawaban. Modul Damar menerima angka dan tidak melihat umpan balik di antara kandidat.

| Kondisi | Latihan, maksimal tiga | Evaluasi, satu | Evaluasi, maksimal tiga |
|---|---:|---:|---:|
| Dasar, satu operasi tanpa pemetaan warna | 20/400 | 4/400 | 4/400 |
| Komposisi dan aturan spasial awal | 76/400 | 16/400 | 16/400 |
| Setelah penambahan fitur wilayah dan pohon keputusan | 96/400 | 22/400 | 23/400 |
| Rata-rata manusia H-ARC | 76,2% | 47,8% | 64,2% |

Pada evaluasi akhir, selisih terhadap manusia sebesar 58,45 poin persentase untuk maksimal tiga jawaban. Sebanyak 206 soal tidak mendapat kandidat, 171 lainnya mendapat kandidat yang salah. Perbaikan dibandingkan versi awal juga meningkatkan jumlah tebakan salah. Fitur baru membantu menemukan aturan sekaligus meningkatkan risiko cocok hanya pada contoh latihan. Jangan memakai prediksi ini sebagai hasil yang telah dibuktikan.

Bootstrap 10.000 kali dengan pengambilan ulang per soal memberi interval deskriptif 95% sebesar 3,5–8,0% untuk hasil akhir dan 2,75–7,0 poin untuk kenaikan berpasangan terhadap dasar. Hasil evaluasi awal sudah diketahui sebelum perbaikan, sehingga angka akhir adalah hasil pengembangan. Belum ada uji tersembunyi independen, penyetaraan perangkat dan waktu, atau uji kesetaraan manusia yang dipraregistrasi. Hasil ini khusus untuk modul pola lokal. Tidak ada konversi skor menjadi persentase kesadaran.

## Lima arah pengembangan dan batas bukti

| Indikator | Perubahan | Kesenjangan |
|---|---|---|
| P1–P3 dan P8 | Identitas giliran mengikat jejak induksi. Simulasi menghilangkan fokus teratas untuk melihat strategi dan pemeriksaan pengganti. | Simulasi kebijakan pada snapshot tidak mengukur aktivasi internal model bahasa. Perlu intervensi representasi, pembanding bahasa dan lesi lintas modul. |
| P4–P6 | Riwayat pasangan pemeriksaan dalam satu giliran membentuk tiga cabang sesuai hasil pertama. Riwayat yang cukup berisiko menaikkan prioritas verifikasi kedua. | Risiko bersyarat tidak menunjukkan sebab. Masih perlu kalibrasi lapangan dan pengujian saat masukan berubah. |
| P7 dan P9 | Komposisi, pemetaan warna, aturan tetangga dan pohon keputusan dipelajari dari contoh. | Program grid dibuat per permintaan. Belum ada transfer otomatis permanen ke aplikasi baru atau pelatihan bobot model. |
| P10–P11 | Proses, biner aktif, jendela, metadata berkas dan riwayat efek masuk ke peta yang terikat pada siklus. | Peta tersampel sesuai permintaan. Belum mencakup seluruh elemen OS, proses eksternal atau perangkat non-Windows. |
| Perbandingan manusia | Perbandingan penalaran visual dengan hasil publik H-ARC dan perangkat pilot E7-12 yang terpisah. | Belum ada hasil pilot manusia lokal, pengukuran kejernihan yang sepadan atau peninjauan independen. |

Prediksi lintas bidang menggunakan maksimal 1.024 pasangan terakhir selama 30 hari dan minimal tiga pasangan untuk ditampilkan. Untuk masing-masing keadaan pertama, risiko dihitung sebagai jumlah kegagalan atau ketidakpastian berikutnya ditambah satu, dibagi jumlah pengamatan pada keadaan tersebut ditambah dua. Cabang tanpa data tetap kosong. Ketika kedua bidang relevan, tiga atau lebih keberhasilan awal dan risiko lanjutan minimal 0,5 memicu usulan pemeriksaan. Angka ini keputusan implementasi, belum dioptimalkan melalui data lapangan. Tidak ada aksi aplikasi otomatis dari simulasi.

Tidak ada klaim kelulusan P1–P11 secara penuh, C5, C6, atau kesadaran subjektif. Uji 72 jam tetap ditunda.

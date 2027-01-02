# DAMAR V14.1–V15.0 · mengukur perubahan strategi belajar

Kandidat lokal di atas `2b4770b1`. Jalur belajar aktif saat Damar menerima hasil pembacaan tabel terverifikasi yang memenuhi syarat. Program tidak memindai berkas baru atau mengubah isi tabel. Strategi dan operasi dasar masih dirancang pengembang. Yang dipelajari selama pemakaian meliputi susunan operasi, kapan mencoba kembali, dan kapan pengalaman memilih contoh di berkas lain dapat dipakai.

## Apa yang berubah

| Tahap | Perilaku yang diuji |
|---|---|
| V14.1 | Bandingkan dua profil pada 12 masukan masa depan yang identik. Label penilaian tidak disertakan dalam masukan pelajar. |
| V14.2 | Simpan jumlah contoh, riwayat kegagalan, pembatalan dan strategi terpilih sesuai ruang kerja dan susunan kolom. Pembacaan ulang dengan jumlah contoh tetap tidak memperluas pencarian. |
| V14.3 | Jika contoh awal tidak cukup bervariasi untuk memisahkan peran kolom, pilih baris masukan yang independen secara linear. Empat contoh akhir tetap di luar pemilihan. |
| V14.4 | Bila cara memilih contoh berhasil pada berkas lain, prioritaskan cara itu pada tabel bermasalah walaupun rumusnya berbeda. Sumber aktif yang diblokir dan keberhasilan hasil pinjaman dikecualikan. |
| V14.5 | Setelah pencarian biasa gagal dan ada bukti tambahan, coba susunan empat dan lima langkah tanpa mensyaratkan donor. Minimum 27 baris lengkap untuk jalur ini. Pencarian berjalan bertahap dan tidak menyimpan seluruh pohon kandidat. |
| V14.6 | Sebelum eliminasi penuh, gunakan kombinasi baris yang menghilangkan pengaruh konstanta dan suku linear. Kandidat yang tidak mungkin memiliki bobot bilangan bulat dibuang. Lolos penyaringan tetap membutuhkan pemeriksaan penuh. |
| V14.7 | Saat syarat jumlah dan keragaman contoh terpenuhi, cari juga penjelasan lain empat atau lima langkah. Bila ada perbedaan, tahan hanya baris yang diperselisihkan dan pertahankan nomor baris asli. |
| V14.8 | Saat pola lama gagal pada tambahan data berurutan, batalkan otoritasnya. Simpan sidik jari batas terakhir yang terkonfirmasi. Coba segmen pengganti jika bagian lama utuh, tersedia minimal sepuluh contoh baru dan seluruh contoh pelatihan baru bertentangan dengan prediksi lama. |
| V14.9 | Uji data yang masuk sekaligus dan satu per giliran. Aturan pengganti harus memperoleh tiga konfirmasi prediksi baru dari sedikitnya dua giliran. Selama menunggu, aturan lama tidak memberi saran atau menjadi donor. |
| V15.0 | Uji regresi, profil fungsional, pembanding dengan data sama, pergeseran aturan, operasi di luar kemampuan, dan pengulangan uji dua menit tanpa perintah. |

## Hasil

Satu kasus lengkap memerlukan seluruh 12 isian benar. Jika satu baris ditahan, kasus itu belum lengkap. Kesalahan dicatat jika ada prediksi salah, termasuk pada kasus dengan sebagian isian ditahan.

| Kelompok sintetis | Beku | Data tambahan tanpa pencarian ulang | Adaptif |
|---|---:|---:|---:|
| 1.000 pengulangan seed V14 | 658 | 688 | 901 |
| 1.000 pengembangan | 674 | 691 | 909 |
| 1.000 seed evaluasi tambahan | 668 | 694 | 905 |
| 1.000 dengan masukan dan koefisien bervariasi | 680 | 698 | 900 |
| Total kasus lengkap | 2.680 | 2.771 | 3.615 |
| Isian benar dari 48.000 | 35.367 | 35.513 | 45.827 |
| Isian ditahan | 12.633 | 12.487 | 2.173 |
| Isian salah yang teramati | 0 | 0 | 0 |

Pada 4.000 percobaan, strategi adaptif menyelesaikan 844 kasus lebih banyak daripada pembanding yang menerima data sama, selisih 21,1 poin persentase. Dibanding profil beku, 960 kasus menjadi lengkap dan 25 kasus yang semula lengkap menjadi tidak lengkap. Seluruh perbedaan terakhir berupa penahanan isian. Tidak ada jaminan bahwa kesalahan tidak akan terjadi di luar pengujian ini.

### Desain pembanding

Sumber menggunakan tiga langkah operasi. Target memakai lima langkah dengan perubahan peran kolom, masukan dan koefisien. Setiap kasus dimulai dengan memori terisolasi. Kedua profil utama menerima 27 label awal target. Profil beku dinilai langsung pada 12 masukan masa depan, tanpa 15 hasil di antaranya. Profil adaptif menerima 15 hasil itu dan harus menjawab 12 masukan yang sama. Setelah tiap pembaruan, keadaan uji adaptif diserialisasi dan dibaca kembali. Prediksi dinilai menurut indeks baris, sehingga penahanan isian tidak menggeser kunci jawaban.

Pembanding ketiga menerima semua hasil seperti profil adaptif. Pada salinan uji terisolasi, cabang pemanggilan `Strategy::retry` dikembalikan sebagai `None`. Verifikasi rumus pesaing, syarat konfirmasi, dan pemeriksaan masukan tetap berjalan. Setiap seed diperiksa agar metrik awal ketiga profil dan jumlah jawaban serta isian benar profil beku cocok dengan eksperimen utama. Tidak ada sakelar mode pembanding pada Damar.

Tiga kelompok pertama menghasilkan masukan target berdasarkan indeks kasus sehingga sebagian masukan berulang antarseed. Kelompok keempat mengubah pembangkitan masukan dan koefisien. Keluarga operasi tetap terbatas. Pengulangan struktur dimungkinkan. Total 4.000 memasukkan set pengembangan. Ini tidak dapat diperlakukan sebagai 4.000 masalah independen atau skor ARC tersembunyi.

### Perbaikan dan batas hasil

- Pada 2.000 kasus pengembangan sebelum pemeriksaan pesaing per baris, profil adaptif mengisi 58 sel secara keliru dan menyelesaikan 1.880 kasus. Versi akhir pada kelompok yang sama menyelesaikan 1.810 kasus tanpa isian salah teramati. Lebih banyak isian ditahan. Beberapa perubahan dilakukan selama pengembangan, sehingga perbandingan ini bersifat deskriptif.
- Dalam 100 simulasi perubahan konstanta mendadak dengan berbagai masukan, kedua profil gagal memprediksi perubahan sebelum melihat buktinya. Setelah 15 label tambahan, profil adaptif benar 1.200/1.200 pada baris berikutnya dan profil beku salah 1.200/1.200. Ini satu jenis perubahan yang tepat berimpit dengan batas tersimpan. Perubahan bertahap, kebisingan, pemisahan otomatis banyak segmen dan deteksi pergeseran sebelum ada bukti belum terbukti.
- Pada 100 kasus dengan pembagian bulat di luar operasi yang tersedia, kedua profil menahan seluruh 1.200 isian. Belum ada penemuan operasi dasar baru.
- Uji aliran satu baris per giliran, pembatalan saat riwayat lama berubah, pemindahan cara memilih contoh ke rumus berbeda, pengambilan kembali setelah serialisasi, dan penahanan hanya baris sengketa lulus. Bukti perpindahan cara memilih contoh masih terbatas pada tugas terarah. Tes pengukuran berkas juga lulus dengan 12/12 selisih panjang byte.
- Pencarian lebih dalam memerlukan komputasi tambahan. Pada kasus yang memiliki setidaknya 27 contoh, pemeriksaan kandidat pesaing bisa menambah waktu baca tabel. Belum ada pengukuran latensi aplikasi interaktif atau uji ketahanan 72 jam.
- Uji pustaka damar-core pada direktori kerja lokal menghasilkan 474 lulus, 0 gagal dan 19 dilewati. Uji strategi acak dan penjadwal dua interval satu menit dijalankan terpisah. Profil P1–P11 lulus 22/22 lokal serta 46/46 lanjutan. Belum ada tinjauan independen V5 atau pembanding manusia V4. Hasil ini tidak mengukur kesadaran atau menetapkan C5/C6.

### Verifikasi setelah perubahan lain

Pada direktori kerja di atas 7867ce22, 27 tes khusus lulus dan dua dilewati. [Regresi seluruh pustaka](functional-v15/recheck-core.txt) menghasilkan 479 lulus, 0 gagal dan 19 dilewati. SHA-256 biner uji pustaka pada pengulangan ini adalah `1ec26db7a3f92592318d3755a505845a11c0c9105e22c5cd61c35175be6a6a60`. Angka ini terpisah dari hasil build awal di summary.json.

### Bukti dan reproduksi

[Ringkasan dan hash](functional-v15/summary.json) · [Hasil per seed](functional-v15/experiments.json) · [Pembanding data sama](functional-v15/ablation.json) · [Uji sebelum perbaikan](functional-v15/development.json) · [Reproduksi](functional-v15/REPLAY.md)

Empat kelompok diuji dengan pelaksana Rust terisolasi memakai salinan identik tiga modul produksi. Dua seed diulang langsung dalam tes pustaka dan seluruh metriknya cocok. Profil CLI diukur terpisah. Hash CLI lokal adalah `293f9276a7090a6f63db34a462a3b3bc3430808c230d5c9e564916f08afadd59`. Pengujian dilakukan sebelum commit 068aeeb7 yang menyertakan modul V15 bersama perubahan lain. Hash lima berkas Rust V15 masih sama saat diperiksa kembali pada HEAD 7867ce22. Hasil CLI di atas berlaku untuk biner yang diukur saat pengujian. Biner yang diuji tidak dipasang menggantikan instalasi aktif.

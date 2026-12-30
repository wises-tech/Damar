# Damar V9.0 · Transfer pembelajaran ARC

[Build Windows](target/v9.0-transfer/damar.exe) · [Lihat prediksi 400 soal](target/v9.0-transfer/hasil.html) · [Perbandingan berpasangan](target/v9.0-transfer/scores.json) · [Seluruh masukan](target/v9.0-transfer/semua-input.json) · [SHA-256](target/v9.0-transfer/SHA256SUMS.txt)

## Pengukuran tanpa memori jawaban

| Metode | Masukan pertama, pilihan 1 | Masukan pertama, maksimal 3 | Semua masukan benar, pilihan 1 | Semua masukan benar, maksimal 3 |
|---|---:|---:|---:|---:|
| Algoritma sebelumnya | 43 | 49 | 42 | 48 |
| Pencarian baru tanpa bobot hasil latihan | 42 | 56 | 41 | 55 |
| Pencarian baru dengan bobot hasil latihan | 51 | 61 | 50 | 60 |

Setiap kolom menghitung soal dari 400. Terdapat 419 masukan uji, karena 19 soal memiliki dua masukan. Dari 419 masukan, 67 memiliki setidaknya satu kandidat yang tepat. Pada 400 masukan pertama, penambahan bobot memperbaiki pilihan pertama pada sembilan soal dan tiga pilihan teratas pada lima soal, tanpa kehilangan jawaban yang sebelumnya benar pada masing-masing ukuran. Hasil akhir tiga pilihan bertambah 12 soal dibandingkan versi lama. Sebagian keuntungan berasal dari perluasan pencarian. Bila aturan gagal ditemukan, perkiraan tetap ditandai.

Untuk menilai pilihan pertama per soal, penilai memakai masukan pertama seperti [studi H-ARC bagian 2.1](https://arxiv.org/pdf/2409.01374). Untuk syarat kelulusan ketat, setiap masukan harus benar dalam tiga pilihan. Damar menghasilkan pilihan sebelum memperoleh hasil penilaian. Data berasal dari [ARC-AGI-1](https://github.com/fchollet/ARC-AGI/tree/399030444e0ab0cc8b4e199870fb20b863846f34/data). Penilai mengirim contoh demonstrasi dan masukan uji saja. Setiap metode berjalan di profil sementara terpisah melalui `continual induce` yang melewati penyimpanan jawaban. Penilai membandingkan semua sel dan dimensi sesudah proses selesai. Tidak ada jawaban tes yang diberikan kepada pemilih aturan.

## Apa yang dipelajari

Pencarian menambahkan simulasi perpindahan objek, pemetaan peran warna, penggabungan panel, pola lingkungan sel, variasi geometri dan pembelajaran perubahan nilai sel. Mesin menampung lebih dari tiga hipotesis untuk diperingkat. Kandidat yang cocok pada contoh masih bisa salah pada masukan baru.

[Pelatih](../scripts/simbion/train_arc_ranker.py) memproses 400 soal **training**. Ia menghitung selisih ciri antara program benar dan alternatif yang salah, lalu memperbarui bobot dengan fungsi kerugian logistik berpasangan. Sebanyak 114 soal menghasilkan 341 pasangan informatif. Soal tanpa kandidat tepat atau tanpa pembanding tidak memberikan pembaruan langsung. Ciri meliputi bentuk keluaran, perubahan warna, struktur spasial, kesesuaian dengan demonstrasi, hasil validasi lokal dan keluarga aturan. [Model hasil latihan](crates/damar-core/src/continual/arc_prior.inc) berisi 71 angka tanpa ID tugas atau grid. Sidik jari pelatihan ulang dari build Windows identik dengan sumber yang dikompilasi.

Pada validasi silang lima bagian, model yang tidak melihat soal yang sedang diuji membaik dari 110 menjadi 131 benar di pilihan pertama dan dari 143 menjadi 151 dalam tiga pilihan pada set latihan. Pelatihan terakhir memakai semua data latihan. Bobot dibekukan sebelum masing-masing evaluasi. Skor agregat pada set evaluasi publik sudah pernah dilihat selama pengembangan, sehingga hasil ini belum menjadi bukti kinerja pada set rahasia baru.

## Pengalaman pengguna

Pada percakapan `pola visual`, penerimaan pilihan melalui `pola benar` juga menghasilkan perbandingan antaraturan. Maksimal 256 perbandingan terakhir dalam 30 hari di ruang kerja aktif ikut dipertimbangkan. Tiga contoh pendukung dan keunggulan suara yang unik diperlukan untuk mengubah urutan. Hanya aturan yang bersaing kembali yang dapat dipromosikan. Kandidat tersebut harus dihasilkan dari masukan baru. Damar memberi tahu ketika urutannya berubah karena pengalaman. Pengulangan masukan identik masih dapat ditangani [memori eksplisit](COGNITION-V9-GRID-MEMORY.md) dan diberi tanda tersendiri.

Pengujian terpisah memakai 12 koreksi refleksi pada grid 3 × 4 dan 40 grid baru berukuran 4 × 5. Semua contoh ambigu antara refleksi dan penukaran warna. Pilihan pertama berubah dari 0/40 menjadi 40/40 untuk refleksi, tanpa pengambilan jawaban lama. Bila aturan yang sebenarnya adalah penukaran warna, hasilnya turun dari 40/40 ke 0/40. Pengujian ini menunjukkan pengaruh umpan balik dan risiko bias pada contoh ambigu. Tidak ada klaim bahwa 40 soal itu setara dengan ARC.

## Reproduksi

Jalankan dari akar proyek dengan direktori data asli, NumPy dan nama keluaran baru. Perintah pertama menghasilkan file bobot untuk dibandingkan, tanpa menimpa bobot terpasang.

```powershell
python -B scripts/simbion/train_arc_ranker.py rust/target/v9.0-transfer/damar.exe C:/Data/ARC-AGI/data hasil-latih.inc
python -B scripts/simbion/verify_arc_transfer.py rust/target/v9.0-transfer/damar.exe C:/Data/ARC-AGI/data hasil-transfer
```

Tes standar Core lulus 221, delapan diabaikan sesuai konfigurasi. Saat seluruh tes opsional dijalankan, 227 lulus dan dua profil penyedia model gagal karena profil terisolasi tidak memiliki penyedia. Keduanya lulus pada pengulangan dengan penyedia simulasi lokal. Kinerja penyedia produksi belum diukur. Pengujian memori sintetis terpisah lulus. Uji ulang memori ARC resmi tetap tertahan sampai 400/400 tercapai. Uji 72 jam tidak dijalankan. Build disimpan terpisah tanpa mengganti proses aktif.

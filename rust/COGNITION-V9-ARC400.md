# Damar V9.0 · ARC-AGI-1

[Buka 400 jawaban](target/v9.0-arc400/hasil.html) · [Prediksi lengkap](target/v9.0-arc400/semua-input.json) · [Kandidat Windows](target/v9.0-arc400/damar.exe) · [SHA-256 aplikasi](target/v9.0-arc400/SHA256SUMS.txt)

## Hasil

| Ukuran | Percobaan pertama | Maksimal tiga pilihan |
|---|---:|---:|
| Damar pada masukan pertama per soal | 43/400 atau 10,75% | 49/400 atau 12,25% |
| Damar jika seluruh masukan setiap soal harus benar | 42/400 atau 10,5% | 48/400 atau 12% |
| Rata-rata manusia pada masukan pertama, H-ARC | 47,8% | 64,2% |

Perbandingan memakai [H-ARC, metode bagian 2.1 dan Tabel 1](https://arxiv.org/pdf/2409.01374) serta [400 tugas evaluasi publik ARC-AGI-1](https://github.com/fchollet/ARC-AGI/tree/399030444e0ab0cc8b4e199870fb20b863846f34/data/evaluation). Ada 19 soal dengan lebih dari satu masukan tes. Damar memberikan minimal satu kandidat untuk masing-masing dari 419 masukan, 53 masukan benar dalam maksimal tiga pilihan. Dalam penilaian ketat, satu soal dihitung benar hanya jika untuk setiap masukan ada setidaknya satu grid yang seluruh dimensi dan selnya cocok di antara tiga pilihan pertama.

Pada masukan pertama, 251 soal menghasilkan setidaknya satu aturan yang cocok dengan seluruh contoh latihan. Hanya 48 di antaranya benar pada tes. Untuk 149 soal lainnya, Damar memberi perkiraan dari distribusi warna dan pola ukuran. Hanya satu perkiraan yang benar. Aplikasi menandai hasil seperti ini sebagai perkiraan berkeyakinan rendah. Dalam file data, periksa `status` bernilai `estimate_only`. Nilai `rank` adalah posisi pilihan benar, atau `null` jika tidak ada yang tepat.

Perbandingan manusia berlaku untuk masukan pertama saja. Pada ukuran itu, jarak Damar ke rata-rata manusia masih 51,95 poin persentase untuk maksimal tiga pilihan. Manusia bisa memperbaiki jawaban setelah umpan balik. Damar mengeluarkan semua pilihan sebelum penilaian. Damar menerima grid bilangan dan manusia memakai antarmuka visual. Perbandingan terbatas pada penalaran pola dan tidak mengukur kesadaran.

## Perubahan setelah evaluasi awal

Versi sebelumnya menjawab benar 23 dari 400 masukan pertama dengan maksimal tiga pilihan. Lihat [laporan awal](COGNITION-V9-INDUCTION.md) untuk mekanisme introspeksi, simulasi, perhatian, peta tubuh dan celah P1–P11. Versi baru menambahkan hal berikut.

- Segmentasi panel, pemilihan berdasarkan warna dan kepadatan objek, simetri dan pemulihan pola periodik. Bila dua periode sama sederhana, sistem memilih hipotesis yang mengganti lebih sedikit sel.
- Pencocokan potongan grid lintas ukuran dan normalisasi warna berdasarkan frekuensi.
- Pemilihan komponen, pemotongan relatif terhadap warna acuan serta proyeksi ke ukuran keluaran sebelum mempelajari aturan per sel.
- Uji dengan satu demonstrasi disisihkan untuk beberapa keluarga aturan. Jika tersedia 2–6 demonstrasi, sistem menguji paling banyak tiga putaran. Jumlah yang berhasil terlihat di `validation` pada kandidat terkait. Nilai ini menilai konsistensi antarcontoh dan tidak memberikan jaminan generalisasi.
- Jika seluruh aturan gagal, Damar membedakan perkiraan dari aturan yang cocok dengan semua contoh.

Perubahan dibuat setelah melihat skor pada set publik yang sama. Ini hasil pengembangan berulang. Belum ada konfirmasi pada set tersembunyi independen. Bootstrap 10.000 kali per soal memberi interval deskriptif 95% sebesar 9,25–15,5% untuk 49/400. Interval itu tidak mengoreksi bias akibat pengujian berulang.

## Menjalankan ulang

Gunakan [penilai](../scripts/simbion/compare_arc.py) dari akar repositori dengan direktori data revisi yang ditautkan di atas. Gunakan nama keluaran baru setiap kali. Penilai ini mengikuti masukan pertama H-ARC.

```powershell
python -B scripts/simbion/compare_arc.py rust/target/v9.0-arc400/damar.exe C:/Data/ARC-AGI/data --split evaluation --output hasil-baru.json
```

Untuk seluruh masukan, antarmuka `damar.exe continual induce` menerima satu objek JSON per baris dengan bidang `train` dan `input`. Kirim tiap masukan secara terpisah. Jangan sertakan `test`, label tes atau ID tugas. Maksimal 1.000 permintaan per proses. [JSON masukan pertama](target/v9.0-arc400/prediksi.json) menyimpan prediksi Damar dan nomor pilihan yang tepat. [JSON seluruh masukan](target/v9.0-arc400/semua-input.json) menyimpan daftar hasil menurut urutan masukan untuk setiap soal. Penilai memegang kunci jawaban di luar proses Damar.

Dalam chat lokal gunakan `pola visual` lalu JSON pada satu baris seperti [contoh sebelumnya](COGNITION-V9-INDUCTION.md). Uji 72 jam tidak dijalankan. Proses Damar yang sedang aktif tidak diganti.

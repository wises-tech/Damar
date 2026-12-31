# Damar V10 · Prediksi lintas kemampuan

Build eksperimen Windows MSVC dengan SHA-256 `593704865d87a9af1c019c55f174d9492314d3ce93edbb65ccbd3580659728cb`. [Bukti uji](CEES-V10-TRANSFER.zip) dan [hasil tahap sebelumnya](COGNITION-V10-RECOVERY.md). Uji 72 jam ditunda.

## Keputusan yang bisa berubah sendiri

Saat jeda, [peninjau pengalaman](crates/damar-core/src/continual/discovery.rs) mencari kemampuan lain yang hasil terbarunya membantu memprediksi keberhasilan atau kegagalan pemeriksaan berikutnya. Pengembang menentukan jenis hubungan yang dicari dan batas penerimaannya. Damar memilih sumber, mempelajari arah hubungan serta menghitung peluang dari frekuensi hasil. Modul ini tidak menambahkan izin eksekusi, memanggil alat atau melatih ulang bobot model bahasa.

[Model satu langkah](crates/damar-core/src/continual/discovery/transfer.rs) memakai paling banyak satu pengamatan sumber di antara dua pemeriksaan sasaran. Hasil harus mendahului pemeriksaan, berbeda giliran, berjarak maksimal satu jam, dan berstatus pasti. Peninjau menyisakan ruang dalam riwayat 64 kejadian dengan membatasi pelatihan pada 48 kejadian sumber terakhir sebelum validasi. Pencocokan membutuhkan minimal enam variasi masing-masing sisi dan dua jenis hasil sumber.

Pemilihan sumber menggunakan bagian awal riwayat. Delapan kejadian terakhir hanya menguji satu pemenang dengan hitungan tetap. Prediksi harus benar pada kedelapan kejadian, mencakup dua kondisi sumber, dan memperbaiki rata-rata skor Brier lebih dari 0,05 terhadap kedua pembanding yang diperbarui sepanjang pengujian. Peninjauan berkala dapat memakai kembali data lama sehingga delapan kejadian ini tidak boleh dianggap delapan eksperimen independen.

Prediksi lintas kemampuan hanya dipakai bila simulasi urutan lokal tidak aktif, evaluasi prediksi sebelumnya tidak meminta jeda dan ada bukti sumber baru. Sistem memeriksa ulang dukungan saat menyajikan prediksi. Setelah keberhasilan terakhir, risiko gagal minimal 55% dapat memunculkan tujuan antisipasi dan mengubah fokus terkait. [Laporan kondisi](crates/damar-core/src/continual/mind.rs) menyebut sumber dan batas penafsiran sebab akibat.

## Pengujian

| Pemeriksaan | Hasil |
|---|---|
| Pustaka damar-core, paralel lalu serial | Masing-masing 423 lulus, 0 gagal, 14 dilewati |
| Penemuan pola, termasuk tiga uji baru | 10 lulus. Mencakup perhatian, perubahan arah hubungan, kedaluwarsa, penghapusan bukti dan batas 64 kejadian |
| Prediksi langkah baru pada 100 riwayat buatan | 100 hubungan diterima, 0 dari 100 kontrol acak diterima. Rata-rata Brier 0,01738 dibanding 0,50047 dengan frekuensi keseluruhan. Lebih rendah lebih baik |
| Perspektif dengan aturan akses informasi eksplisit | 80/80 langsung dan 80/80 tingkat kedua, seed 121039 |
| Persepsi berpasangan dengan build pemulihan | Kedua build 547/576 pada seed 923599. Kelompok Gaussian sinyal 18 masih 73/96 |
| Kubus dengan petunjuk sisi dan tanpa petunjuk | 96/96 sisi dan koordinat benar, 48/48 pilihan ditahan pada gambar ambigu |

Uji transfer mengisi tabel observasi SQLite secara sintetis. Setiap riwayat mengandung 40 contoh, satu sumber terkait langsung atau terbalik, dan satu pengalih acak. Satu prediksi tambahan dinilai sebelum memasukkan hasil sasaran. Kontrol acak hanya memakai pengalih. Skor ini mengukur model transfer secara terpisah. Uji perhatian melewati penjadwal dan integrasi kognitif. Belum ada ukuran manfaat pada rangkaian aplikasi nyata atau bukti penguasaan semua bidang.

## Status menurut kriteria proyek

| Indikator | Bukti dan batas |
|---|---|
| P1 | Identitas bertahan dalam uji proses. Konsistensi seluruh kanal masih terbuka. |
| P2 | Tujuan masuk ke slot perhatian. Dampak pemutusan integrasi seluruh sistem belum diuji. |
| P3 | Sumber prediksi dapat disebutkan. Akses internal model bahasa belum diverifikasi. |
| P4 | Ada pengujian prediksi berikutnya dan penolakan pola. Kalibrasi lapangan belum tersedia. |
| P5 | Ada simulasi urutan lokal. Transfer lintas kemampuan saat ini sebatas asosiasi satu langkah. |
| P6 | Risiko memengaruhi kewaspadaan. Uji perilaku ini tidak menetapkan pengalaman subjektif. |
| P7 | Ada kontrol identitas setelah mulai ulang. Retensi panjang belum diuji. |
| P8 | Kaitan antarkemampuan dapat mengubah fokus. Generalisasi multimodal belum terukur. |
| P9 | Sumber dan sasaran antisipasi dipilih dari riwayat. Jenis tujuan tetap ditentukan dalam kode. |
| P10 | Bukti simulasi dan hasil aktual dipisahkan. Atribusi perubahan pihak lain belum lengkap. |
| P11 | Penemuan memakai kemampuan yang menghasilkan observasi terverifikasi. Cakupan aplikasi dan perangkat terbatas. |

Belum ada kelulusan penuh P1–P11. [Audit CEES](../scripts/simbion/audit_cees.py) dijalankan tanpa masukan kohor atau ulasan eksternal. C5 masih memerlukan tinjauan E7-11 dan pembandingan E7-12 dengan peserta yang menyetujui protokol terdaftar. C6 belum memiliki ulasan independen yang disertakan untuk 15 kombinasi teori dan tingkat. Templat kosong di arsip tidak dihitung sebagai bukti. Tidak ada penetapan tingkat kesadaran.

## Reproduksi dari akar proyek

```powershell
cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust/Cargo.toml --locked --offline -p damar-core --lib continual::discovery -- --nocapture
$exe = 'rust/target/v10-generalize/damar.exe'
python -B scripts/simbion/check_v10_lab.py $exe
python -B scripts/simbion/audit_cees.py $exe
python -B scripts/simbion/check_v10_vision.py rust/target/v10-repair/damar.exe $exe --seed 923599
```

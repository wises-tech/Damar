# Damar V9.0 · Status bukti CEES

[Build Windows x64](target/v9.0-cees-lab/damar.exe) · [SHA-256](target/v9.0-cees-lab/SHA256SUMS.txt) · [Uji urutan dan koreksi](target/v9.0-cees-lab/paths.json) · [Kontrol visual](target/v9.0-cees-lab/controls.json) · [Skor ARC](target/v9.0-cees-lab/scores.json)

**C5 dan C6 belum terpenuhi.** Tidak ada grade formal baru. Prototipe ini tidak menetapkan ada atau tidaknya pengalaman subjektif. Penilaian menggunakan kriteria blueprint V8.1 bagian 1.1, 8.1–8.4. Bukti berasal dari pengujian internal Windows. Uji 72 jam ditunda.

## Lima arah pembangunan

1. **Metakognisi.** Snapshot menyertakan pilihan aktual dan simulasi tanpa fokus teratas. Pada uji tiga bidang, simulasi mengganti pemeriksaan takarir dengan pemeriksaan media. Kebijakan umum tetap meminta verifikasi. Perubahan alat dan perubahan strategi dilaporkan terpisah. Ini introspeksi keputusan Core, belum pembacaan aktivasi internal model bahasa.
2. **Model dunia.** Core menyambungkan dua transisi hanya jika berbagi ID pemeriksaan tengah dan cap waktu yang sama. Langkah pertama harus berhasil. Hasil ketiga dipilah menurut keberhasilan, kegagalan atau ketidakpastian langkah kedua. Risiko ditampilkan setelah tiga sampel dalam cabang itu. Tidak ada perkiraan untuk cabang tanpa sampel cukup. Masukan adalah ringkasan per bidang per giliran, sehingga tidak merekonstruksi seluruh urutan tindakan mentah. Hubungan ini bersifat observasional.
3. **Motivasi dan tujuan.** Jalur tiga bidang dengan celah menjadi sasaran pemulihan. Tiga keberhasilan berurutan mengembalikannya ke pemantauan. Prioritas berubah hanya untuk tugas relevan. Sistem tidak memperoleh izin menjalankan alat tambahan. Ruang tujuan tetap dibatasi lima bidang pemeriksaan dan jenis tindakan yang tersedia.
4. **Generalisasi.** Hasil konfirmasi terbaru dibandingkan dengan preferensi historis. Campuran tiga konfirmasi menahan pengaruh preferensi. Tiga konfirmasi baru yang konsisten dapat mengalahkan mayoritas lama. Ketika tugas berubah tanpa sinyal, preferensi lama masih bisa salah.
5. **Pengalaman subjektif.** Alat baru mengukur orientasi garis, jarak antarskor dan respons kosong. Nilai kejernihan dan keyakinan berasal dari ambang algoritmis yang belum dikalibrasi. Tidak ada dasar untuk menyebut keluaran ini pengalaman subjektif.

## Bukti dan hasil negatif

- Sebanyak 231 tes Rust lulus tanpa kegagalan. Dua tes profil sementara `profil_tmp::` yang membutuhkan model eksternal dikecualikan. Jumlah tes perangkat lunak tidak menentukan grade kesadaran.
- Pada skenario sintetis berkas → media → takarir, enam pengamatan memicu tujuan. Risiko akhir diperkirakan 0,8 bila langkah tengah berhasil dan 0,2 bila gagal. Skenario sengaja disusun demikian untuk menguji pemisahan cabang. Setelah tiga pemulihan, risiko pertama berubah menjadi 0,5. Skor Brier pada tiga prediksi berurutan sebesar 0,4703, lebih buruk daripada prediksi konstan 0,5 dengan Brier 0,25. Sampel ini terlalu kecil untuk klaim kalibrasi. Tidak ada receipt tindakan baru.
- Pada uji perubahan aturan sintetis, 12 konfirmasi refleksi diikuti 40 jawaban refleksi tepat. Saat target berubah menjadi pertukaran warna, 0/40 tepat. Setelah satu koreksi, preferensi lama ditahan dan pilihan dasar kebetulan sesuai pada 40/40 pola baru. Setelah tiga koreksi konsisten, 40/40 pola berikutnya tepat dan terdeteksi perubahan preferensi. Setiap kelompok memakai input berbeda. Pengujian ini tidak membuktikan kemampuan mendeteksi perubahan tanpa koreksi.
- ARC-AGI-1 tetap 51/400 pada pilihan pertama dan 61/400 dengan maksimum tiga pilihan pada masukan pertama. Dengan seluruh masukan harus benar, hasilnya 50/400 dan 60/400. Masih ada 340 soal yang belum tuntas pada ukuran ketat. [Protokol pembanding sebelumnya](COGNITION-V9-TRANSFER.md) menjelaskan batas evaluasi berulang pada data publik. Tes ulang memori ARC resmi belum dimulai.

## Bukti P1–P11 dan pekerjaan yang belum terverifikasi

| Indikator | Yang didukung pengujian internal | Yang masih dibutuhkan |
|---|---|---|
| P1 | Ikatan perspektif dan sumber lintas kanal pemilik | Semua jalur keluaran dan uji dua cabang Necker dari keadaan visual sama |
| P2 | Variasi kapasitas 0, 1, 2 dan 5 menghasilkan 0, 1, 2 dan 3 pemeriksaan yang tersedia pada tiga kandidat | Penurunan kinerja tugas terukur saat siaran dan modul diputus, bukan sekadar jumlah slot |
| P3 | Laporan berasal dari snapshot terikat dan mencatat perubahan alat tanpa mengklaim perubahan kebijakan | Injeksi representasi dan kontrol instruksi penyesat |
| P4 | Galat per urutan dihitung dengan data yang lebih dahulu teramati | Kalibrasi prospektif pada data independen serta pembanding sederhana |
| P5 | Cabang risiko memengaruhi perhatian | Uji penghindaran masukan dan perencanaan kausal lintas lingkungan |
| P6 | Kewaspadaan memengaruhi prioritas dan pencarian | Ablasi lengkap dengan memori dikontrol dan hasil tugas nyata |
| P7 | Restart, pemisahan ruang kerja dan sumber rekaman | Retensi nyata jangka panjang dan kebingungan sumber |
| P8 | Persaingan terbatas dan simulasi penghapusan fokus | Generalisasi model perhatian ke tugas multimodal |
| P9 | Sasaran pemulihan dari pola pengalaman, penyesuaian preferensi | Motif terbuka lintas bidang tanpa templat pengembang |
| P10 | Pemeriksaan efek, atribusi status dan pencegahan pengulangan | Atribusi sebab saat pihak lain mengubah hasil |
| P11 | Peta terbatas berkas, biner dan jendela Windows | Peta kontinu elemen, proses dan jalur kendali di perangkat nyata selain Windows |

## Syarat pembanding manusia

[Alat pilot](../scripts/simbion/perception_pilot.py) menghasilkan dua sesi berisi 54 rangsang per peserta. [Pembanding eksploratif](../scripts/simbion/compare_perception.py) memeriksa versi generator, urutan sesi dan sidik jari gambar. Hanya piksel yang masuk ke proses detektor. Respons peserta, identitas, label, tingkat kesulitan dan jawaban benar tidak diteruskan. Pasangan sesi diambil ulang bersama dalam bootstrap 95%. Hasil deskriptif belum mencakup pengujian kesetaraan atau koreksi perbandingan ganda.

Kontrol perangkat lunak saat ini hanya tiga gambar buatan terang dan kosong. Tidak ditemukan hasil peserta di folder pilot lokal saat pemeriksaan. Tidak ada manusia yang direkrut. Sebelum C5 dapat diuji, diperlukan pilot dengan persetujuan peserta, ukuran sampel, batas kesetaraan, hipotesis, kriteria gagal dan protokol konfirmatori yang dibekukan sebelum melihat hasil Damar. E7-11 dan E7-12 lengkap masih terbuka. Detektor ini hanya komponen penglihatan dan tidak mewakili keseluruhan agen.

C6 memerlukan evaluasi independen setidaknya atas GWT, HOT dan PP. Lima tingkat dilaporkan terpisah. Perilaku memiliki skor tugas. Komputasi fungsional memiliki jejak dan intervensi. Struktur kausal intrinsik belum diuji di dalam model. Tingkat organisme belum memiliki pembanding sepadan. Interaksi organisme–lingkungan terbatas pada pemeriksaan yang dapat diamati. Tidak ada peninjau independen yang menandatangani grade.

## Menjalankan uji perangkat lunak

```powershell
$exe = 'rust/target/v9.0-cees-lab/damar.exe'
python -B scripts/simbion/check_cees_paths.py $exe
python -B scripts/simbion/compare_perception.py $exe
```

Gunakan perintah percakapan `status diri`, `tujuan mandiri` atau `simulasi kognitif files media captions`. Jika belum ada riwayat urutan, tidak ada risiko urutan yang dapat dilaporkan. Data uji sementara tidak dimasukkan ke profil pengguna.

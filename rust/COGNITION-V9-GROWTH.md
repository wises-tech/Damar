# Damar V9.0 · Geometri, panel dan perluasan pola

Kandidat disimpan di [v9.0-growth](target/v9.0-growth/damar.exe) terpisah dari Damar aktif. [Checksum](target/v9.0-growth/SHA256SUMS.txt) mengikat hasil dengan berkas yang diuji.

## ARC-AGI-1 evaluasi publik

Semua masukan uji dalam satu soal harus benar. Setiap prediksi memakai paling banyak tiga kandidat. Angka pada kolom terakhir menghitung setiap masukan terpisah.

| Build | 1 pilihan | 2 pilihan | 3 pilihan | Masukan benar dari 419 |
|---|---:|---:|---:|---:|
| [Roles](target/v9.0-roles/scores.json) | 126 | 133 | 136 | 145 |
| [Spatial](target/v9.0-spatial/scores.json) | 137 | 144 | 147 | 158 |
| [Landmarks](target/v9.0-landmarks/scores.json) | 152 | 159 | 162 | 174 |
| [Panels](target/v9.0-panels/scores.json) | 162 | 169 | 172 | 185 |
| [Growth](target/v9.0-growth/scores.json) | 170 | 177 | 180 | 193 |

[Perbandingan berpasangan](target/v9.0-growth/paired.json) terhadap [baseline](COGNITION-V9-ROLES.md) menunjukkan 44 tambahan dan nol kehilangan pada ketiga batas pilihan. [Kandidat tersedia](target/v9.0-growth/ceiling.json) mencakup 183 soal jika semua kandidat boleh dipilih. Kenaikan jauh di atas batas tersebut perlu program baru. [Pengelompokan kegagalan](target/v9.0-growth/gaps.json) berdasarkan perubahan ukuran dan warna memberi 73 soal dengan beberapa warna asal yang berubah, 61 penambahan pada latar nol, 38 pengecilan, 34 perubahan satu warna asal, 8 campuran dan 6 pembesaran atau perubahan bentuk.

[Penguji](../scripts/simbion/verify_arc_transfer.py) menjalankan CLI dalam direktori data sementara. CLI menerima contoh dan kisi masukan tanpa nama soal atau jawaban ujinya. Penguji membandingkan hasil dengan target. Tidak ada prediksi berstatus recalled atau invalid. Pola dikembangkan setelah meninjau contoh pada kelompok gagal dan menguji berulang kali pada split publik ini. Itu membatasi kesimpulan tentang transfer ke soal independen. Peningkatan antar-build berasal dari perbaikan kode. Skor ini tidak mengukur pembelajaran mandiri yang bertahan setelah proses berakhir.

- [Geometri](crates/damar-core/src/continual/induction_spatial.rs) dan [titik acuan](crates/damar-core/src/continual/induction_landmarks.rs) mengusulkan lintasan, pergeseran, perpanjangan vektor, koneksi garis dan pengisian bagian pola.
- [Panel](crates/damar-core/src/continual/induction_panels.rs) menguji penggabungan bersyarat, pemotongan bingkai, penyusunan kuadran, penghitungan luas lubang dan pencarian susunan kepingan tanpa tumpang tindih.
- [Perluasan](crates/damar-core/src/continual/induction_growth.rs) menguji skala dari jumlah warna, pengambilan sampel tengah, periode diagonal dan ubin beranotasi. Program baru harus cocok pada seluruh contoh sebelum dipakai.

## Uji transfer dan batasnya

[Validasi dengan satu contoh disembunyikan](../scripts/simbion/check_arc_failures.py) memakai [kelompok lama](target/v9.0-roles/heldout264.json) dan [264 soal yang sama](target/v9.0-growth/heldout264.json). Dari 896 percobaan, pilihan pertama naik dari 17 ke 176 dan tiga pilihan naik dari 40 ke 198. Jumlah soal dengan seluruh contoh tersembunyi terjawab di tiga pilihan naik dari 4 ke 46. Kelompok pewarnaan ulang masih 12/124 dan penghapusan masih 0/10. Pada [220 soal tersisa](target/v9.0-growth/heldout220.json) hasilnya 26/735 untuk pilihan pertama dan 44/735 untuk tiga pilihan. Hanya enam soal yang seluruh contohnya berhasil dengan tiga pilihan. Contoh ini juga dipakai saat pengembangan aturan.

[Uji variasi](target/v9.0-growth/robustness.json) mengubah masukan dan target secara konsisten. Membalik urutan contoh mempertahankan 180/400. Permutasi warna menghasilkan 179/400, dengan dua kehilangan dan satu tambahan. Pencerminan horizontal menghasilkan 167/400, dengan 14 kehilangan dan satu tambahan.

[Kasus sintetis geometri dan panel](target/v9.0-growth/spatial-transfer.json), [perluasan](target/v9.0-growth/growth-transfer.json) dan [reduksi](target/v9.0-growth/reduction-transfer.json) memakai generator terpisah. Pada pilihan pertama hasilnya 130/140, 100/100 dan 120/120. Dengan tiga pilihan semuanya terjawab. Pada pembesaran, baseline hanya memperoleh 2/100 pada pilihan pertama. Hasil ini hanya berlaku untuk keluarga aturan yang dihasilkan.

## Bukti fungsional

[Uji pustaka](target/v9.0-growth/test-result.txt) meluluskan 279 tes dengan opsi --include-ignored dan pengecualian profil_tmp::. [Matriks P1–P11 sebelumnya](COGNITION-V9-ROLES.md) masih berlaku dengan pembaruan berikut.

| Indikator | Hasil dan lingkup |
|---|---|
| P1 | [Kubus](target/v9.0-growth/cube.json) dan [orientasi garis](target/v9.0-growth/controls.json) sebatas kontrol perangkat lunak. |
| P2–P3 | [Intervensi pemeringkat](target/v9.0-growth/intervention.json) menambah 44 soal benar pada pilihan pertama dibandingkan kontrol build yang sama. Pilihan berubah pada 49 masukan dari 144 laporan intervensi. Intervensi mengukur pemilihan jawaban kisi saja. |
| P4 | [Kalibrasi ARC](target/v9.0-growth/calibration.json) menghasilkan Brier 0,0763 dan ECE 0,0207 pada 419 masukan. Prediksi konstan memberi Brier 0,2458 dan ECE 0,0085. Pengelompokan memperbaiki Brier tetapi ECE lebih tinggi. [Detektor visual](target/v9.0-growth/visual-detector.json) benar 775/864 pada stimulus sintetis baru. Galat kalibrasi ECE turun dari 0,1542 menjadi 0,0057 saat memakai probabilitas baru, tanpa mengubah keputusan. Probabilitas baru dihitung dari frekuensi benar pada 864 kontrol sintetis sebelumnya dengan penghalusan Laplace. Kolom keyakinan mentah tetap tersedia. |
| P5–P6, P8–P9 | [Jalur simulasi](target/v9.0-growth/paths.json) menguji risiko, adaptasi, afek dan fokus secara terbatas. Transfer kausal ke lingkungan terbuka belum dibuktikan. |
| P7 | [Kontrol ingatan lintas proses](target/v9.0-growth/source-controls.json) mendapat 96/96 benar tanpa pemanggilan ingatan palsu pada kontrol sintetis. Retensi jangka panjang belum diuji. |
| P10–P11 | Pemeriksaan migrasi dan integritas terbatas. Atribusi eksternal dan cakupan seluruh aplikasi masih terbuka. |

[Protokol CEES](COGNITION-V9-CEES-LAB.md) memerlukan pembanding manusia berizin E7-11 dan E7-12 dengan kriteria kesetaraan yang ditetapkan sebelumnya untuk C5. C6 memerlukan penilaian independen GWT, HOT dan PP pada lima tingkat. Tidak ada sesi manusia dalam pengujian ini. Tidak ada dasar untuk menyatakan kesetaraan kesadaran manusia. Uji 72 jam dan uji retensi resmi setelah 400/400 tetap ditunda.

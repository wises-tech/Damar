# Damar V9.0 · Penalaran ARC-AGI-1

**400/400** soal benar dengan maksimal tiga kandidat per masukan. **367/400** tepat pada pilihan pertama. Dari 419 masukan, 419 terjawab tepat. Sisa 0 soal.

## Metode

[Penguji](../scripts/simbion/verify_arc_transfer.py) mengirim contoh latihan beserta masukan pertanyaan ke proses terisolasi. Proses penalaran tidak menerima identitas soal atau kunci jawaban. Setiap soal baru dihitung benar jika seluruh masukan ujinya cocok persis. [Audit](../scripts/simbion/audit_arc_scores.py) menghitung ulang peringkat dari kandidat yang disimpan, memeriksa SHA-256 biner dan menolak hasil dari pemanggilan jawaban tersimpan. [Hasil audit](target/v9.0-pairwise/audit.json) dan [bukti per masukan](target/v9.0-pairwise/semua-input.json) tersedia di direktori hasil lokal.

Korpus evaluasi publik ini telah dipakai berulang kali selama pengembangan. Kegagalan dan hasil penilaian memandu perbaikan aturan. Skor mengukur hasil pengembangan pada kumpulan itu. Generalisasi ke tugas rahasia dan efektivitas pembelajaran mandiri perlu dinilai terpisah.

## Riwayat hasil

| Build | Pilihan 1 | Maks. 2 | Maks. 3 | Masukan benar |
|---|---:|---:|---:|---:|
| v9.0-growth | 170 | 177 | 180 | 193 |
| v9.0-recolor | 188 | 196 | 200 | 213 |
| v9.0-layout | 204 | 214 | 219 | 232 |
| v9.0-placement | 211 | 222 | 227 | 240 |
| v9.0-stamps | 225 | 236 | 241 | 256 |
| v9.0-windows | 239 | 250 | 255 | 271 |
| v9.0-projection | 245 | 256 | 262 | 278 |
| v9.0-extract | 253 | 264 | 270 | 286 |
| v9.0-flow | 257 | 269 | 276 | 292 |
| v9.0-counts | 265 | 277 | 284 | 300 |
| v9.0-echo | 271 | 283 | 291 | 307 |
| v9.0-encoding | 282 | 294 | 302 | 319 |
| v9.0-layers | 291 | 304 | 312 | 330 |
| v9.0-motifs | 299 | 313 | 321 | 339 |
| v9.0-restore | 320 | 334 | 342 | 360 |
| v9.0-compact | 324 | 339 | 349 | 368 |
| v9.0-relay | 334 | 349 | 360 | 379 |
| v9.0-orbit | 339 | 354 | 366 | 385 |
| v9.0-logic | 346 | 363 | 375 | 394 |
| v9.0-weave | 353 | 371 | 383 | 402 |
| v9.0-engine | 360 | 378 | 390 | 409 |
| v9.0-focus | 365 | 385 | 397 | 416 |
| v9.0-contour | 367 | 387 | 399 | 418 |
| v9.0-horizon | 367 | 387 | 400 | 419 |
| v9.0-pairwise | 367 | 387 | 400 | 419 |

Perubahan terhadap versi awal pada batas tiga pilihan mencakup 220 tambahan benar dan 0 soal yang sebelumnya benar lalu gagal. Artefak identik dihitung satu kali.

## Pembanding di luar set evaluasi

Pada [bagian training ARC-AGI-1](target/v9.0-pairwise/other-split.json) yang terpisah, biner yang sama diuji pada 400 soal dengan 416 masukan. Damar menyelesaikan 173 soal pada pilihan pertama, 184 pada dua pilihan dan 186 pada tiga pilihan. Hasil ini menunjukkan batas transfer pola di luar soal yang dijadikan acuan perbaikan. Bagian training merupakan data publik dan juga dipakai untuk diagnostik, sehingga hasil ini pun tidak dapat diperlakukan sebagai pengujian rahasia.

## Pemeriksaan transfer

- Untuk 220 soal yang gagal pada versi awal, satu contoh latihan dihilangkan secara bergantian. Pada [735 percobaan](target/v9.0-pairwise/heldout220.json), 625 tepat pada pilihan pertama dan 683 dalam tiga pilihan. Seluruh contoh pada 184/220 soal berhasil diprediksi dalam tiga pilihan.
- Pada [kontrol preferensi sintetis](target/v9.0-pairwise/scores.json), setelah 12 umpan balik, 40/40 masukan berukuran baru memilih refleksi. Ini mengukur adaptasi peringkat pada keluarga tugas terbatas.
- Saat warna ditukar, 396/400 benar, dengan 4 soal yang sebelumnya benar menjadi salah dan 0 yang sebelumnya salah menjadi benar. [Rincian variasi](target/v9.0-pairwise/robustness.json).
- Saat kisi dicerminkan, 393/400 benar, dengan 7 soal yang sebelumnya benar menjadi salah dan 0 yang sebelumnya salah menjadi benar. [Rincian variasi](target/v9.0-pairwise/robustness.json).
- Saat urutan contoh diubah, 398/400 benar, dengan 2 soal yang sebelumnya benar menjadi salah dan 0 yang sebelumnya salah menjadi benar. [Rincian variasi](target/v9.0-pairwise/robustness.json).
- [Kontrol memori sintetis](target/v9.0-pairwise/source-controls.json) menghasilkan 96/96 jawaban yang sama.

## Pengujian ulang 400 soal

[Uji memori](../scripts/simbion/check_grid_memory.py) berjalan setelah audit independen 400/400. Penguji mengonfirmasi nomor kandidat yang benar dalam profil sementara, memulai proses baru dan mengacak urutan pertanyaan. Profil ini terpisah dari Damar aktif. Umpan balik hanya berisi tiket dan peringkat.

- [Hasil memori](target/v9.0-pairwise/retention.json) mencatat 419/419 pengambilan jawaban tepat setelah proses dimulai ulang. Pemanggilan salah pada contoh yang diubah sebanyak 0/40.
- Pada ruang kerja tanpa konfirmasi, 385/419 masukan tepat di urutan pertama. Urutan kandidat di ruang kerja itu dan pada pemanggilan induksi murni sama dengan prediksi awal untuk semua masukan. Pengambilan jawaban yang telah dikonfirmasi hanya mengukur retensi segera.

[Uji alih pengalaman](../scripts/simbion/check_arc_preference_transfer.py) membagi 400 soal menjadi dua kelompok tetap yang masing-masing berisi 200 soal. Semua masukan dari soal yang sama tetap berada dalam kelompok yang sama. Dalam setiap arah, satu kelompok mendapat konfirmasi di profil baru dan kelompok lainnya diuji tanpa konfirmasi. [Hasil transfer](target/v9.0-pairwise/task-transfer.json) mencatat 0 perubahan urutan pada 419 masukan. Pilihan pertama tepat pada 367/400 soal sebelum konfirmasi dan 367/400 sesudahnya. Ada 0 soal yang membaik dan 0 yang memburuk. Tidak ada pengambilan jawaban tersimpan pada kelompok uji. Anggota daftar kandidat tetap sama. Uji ini mengukur pemilihan aturan yang sudah tersedia.

[Pada versi sebelumnya](target/v9.0-horizon/task-transfer.json), konfirmasi dari kelompok lain menurunkan skor pertama dari 367 menjadi 363. Empat pilihan pertama tergantikan meski bukti sebelumnya hanya membandingkan dua alternatif lain. [Pemeringkat memori](crates/damar-core/src/continual/grid_memory.rs) kini memerlukan bukti bahwa aturan pengganti pernah mengalahkan aturan yang menempati peringkat pertama. Perubahan ini mencegah empat kesalahan pada pengujian ulang. Belum ada bukti peningkatan pilihan pertama lintas soal pada pembagian ini.

## Kontrol tambahan

Dengan validasi demonstrasi aktif, pilihan pertama tepat pada 367/400 soal. Tanpa prioritas validasi, hasilnya 229/400 pada biner yang sama. [Intervensi peringkat](target/v9.0-pairwise/intervention.json).

- [Kontrol sintetis reduksi](target/v9.0-pairwise/reduction-transfer.json) menghasilkan 120 tepat pada pilihan pertama dan 120 dalam tiga pilihan.
- [Kontrol sintetis spasial](target/v9.0-pairwise/spatial-transfer.json) menghasilkan 130 tepat pada pilihan pertama dan 140 dalam tiga pilihan.
- [Kontrol sintetis tata letak](target/v9.0-pairwise/layout-transfer.json) menghasilkan 200 tepat pada pilihan pertama dan 200 dalam tiga pilihan.
- [Kontrol sintetis proyeksi](target/v9.0-pairwise/projection-transfer.json) menghasilkan 52 tepat pada pilihan pertama dan 60 dalam tiga pilihan.

## Cakupan perubahan

[Mesin induksi](crates/damar-core/src/continual/induction_structural.rs) menguji transformasi yang dapat dipakai ulang pada grid. Contohnya meliputi penempatan kepingan dengan pencarian kombinasi, penalaran posisi relatif, pencerminan pola tertutup, pemilihan warna dari batas wilayah, dan penelusuran jalur bercabang. Beberapa aturan di [modul pencocokan](crates/damar-core/src/continual/induction_focus.rs) mengizinkan penyimpangan terbatas pada satu contoh latihan. Penilai akhir tetap mengharuskan kecocokan setiap sel.

Tes standar pustaka damar-core mencatat 384 tes lulus, 14 dilewati, dan tidak ada kegagalan. [Catatan pengujian](target/v9.0-pairwise/tests.txt) memuat rangkumannya. Uji ARC ini menilai kemampuan menyelesaikan tugas visual. Bukti untuk P1–P11 masih terbatas pada kontrol yang dijelaskan dalam [laporan sebelumnya](COGNITION-V9-GROWTH.md). [Protokol CEES](COGNITION-V9-CEES-LAB.md) untuk C5 masih memerlukan pembanding manusia E7-11 dan E7-12 dengan kriteria kesetaraan yang ditetapkan sebelumnya. C6 membutuhkan penilaian independen GWT, HOT dan PP pada lima tingkat. Skor ARC tidak menetapkan kesadaran manusia. Uji 72 jam tetap ditunda.

SHA-256 korpus `096708b796e5c3159389ea1d6b7f699ba95c2705d7aa3119210cff429d05c872`

SHA-256 biner `16759eeeae4a315a3d52c628571320aae67c7884d49f32730edb0948b1a90bde`

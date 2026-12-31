# Damar · Profil fungsi kognitif V2–V5

[Dashboard](index.html) · [Hasil lengkap](profile.json) · [V1](../functional-v1/README.md)

Instrumen eksperimen ini mengukur perilaku pada tugas tertentu. Angka 22/22 dan 45/46 adalah jumlah pemeriksaan yang lulus. Pengujian menggunakan jumlah kasus berbeda per properti dan sebagian memakai ulang keadaan yang sama. Jangan mengubahnya menjadi persentase kesadaran. Acuan konseptual untuk pemisahan indikator berbasis teori tersedia di [Butlin dkk., 2023](https://arxiv.org/abs/2308.08708). Ambang dan metode agregasi di sini merupakan keputusan rekayasa proyek.

## P4 · Kalibrasi

1. [Penyetelan](fit.json) memakai 1.152 gambar dari generator stimuli di check_v10_vision.py dengan seed 581221. Urutan kelompok adalah uniform lalu gaussian, kontras 18, 40, 72, masing-masing 64 triplet kiri, kanan, kosong. Penguji menghitung pasangan jumlah benar dan total per jalur deteksi. Untuk jalur biasa pengelompokan juga memakai jenis pilihan (garis atau kosong) dan keyakinan awal. Label uji tidak dikirim ke detektor.
2. [Detektor](../crates/damar-core/src/continual/visual_probe.rs) memakai (benar + 1)/(total + 2), dibulatkan ke tingkat terdekat 25, 50, 75 atau 100 sesuai pilihan peserta pilot. Untuk kelompok tanpa data dipakai tingkat awal. Keluaran raw_confidence mempertahankan nilai awal. confidence_calibrated tetap false karena validasi terbatas pada distribusi sintetis. Skor 100 adalah kategori tertinggi, tanpa jaminan pasti benar.
3. [Rancangan lokal](design.json) ditetapkan sebelum uji ini, tanpa praregistrasi eksternal. Tiga seed terpisah menghasilkan 864 gambar. Setiap triplet berbagi derau. Simpan [hasil per kelompok](vision.json) untuk memantau pergeseran distribusi. ECE menjumlahkan selisih absolut antara total keyakinan dalam skala 0–1 dan jumlah benar per bin, lalu membaginya dengan jumlah gambar. Skor Brier adalah rata-rata kuadrat selisih antara keyakinan dan indikator benar. Makin kecil makin baik.
4. ECE turun dari 0,2141 ke 0,0411 dan Brier dari 0,1318 ke 0,0509. Pilihan tidak berubah. Ada 813 jawaban benar dan 3 positif palsu dari 288 gambar kosong. Pada derau Gaussian kontras 18, ECE tiap putaran masih 0,1510, 0,1458 dan 0,1875. Dari 615 respons tingkat 100, sebanyak 9 keliru. Ambang gabungan tidak menjamin kalibrasi setiap kelompok. Pengujian ini tidak menilai kepastian jawaban percakapan.

### Pemeriksaan ulang

[Regresi lima seed lama](regression.json) menghasilkan 22/22 pada tiap putaran. Pada pengulangan menyeluruh, V2, V3, V4, V5 dan inventaris berkas sama dengan putaran awal. Uji paralel sempat gagal pada twin_snapshot_and_instinct_score_run dengan NO_SNAPSHOTS. Uji itu kini memakai profil proses privat agar pengujian lain tidak mengubah lokasi penyimpanannya. Pengulangan paralel dan serial masing-masing menghasilkan 425 lulus, 0 gagal, 14 dilewati. Sebelas uji Python untuk pemeriksa juga lulus.

[Kontrol orientasi tambahan](orientation-control.json) memakai fungsi trials dari perception_pilot.py pada kode khusus perangkat lunak software-control-0 sampai software-control-3, masing-masing dua sesi. Kode tersebut tidak valid sebagai kode peserta. Kedua biner benar 432/432. ECE turun dari 0,2477 ke 0,0619. Tidak ada satu pun data respons manusia dalam kontrol ini.

## V2 · Kedalaman per properti

[Pemeriksa utama](../../scripts/simbion/cognitive_profile.py) mengulang 22 pemeriksaan dasar pada seed lama 817041 sebagai regresi. Bukti untuk P4 yang baru berasal dari tiga seed terpisah di atas. Profil V2 menyimpan hasil dasar, jumlah uji lanjutan, dan pertanyaan terbuka untuk setiap P. Nilai both hanya benar ketika kedua tahap lokal lulus.

P1, P2, P3, P5, P6, P7 dan P8 diuji dalam konteks berkas, media, takarir, desktop dan peramban. P3 hanya memeriksa masukan laporan. P9 memakai kembali percobaan koreksi preferensi V1 untuk menilai kapan Damar menahan dan mengalihkan preferensi, bukan lima bidang baru. P10 menggabungkan pemeriksaan ketiadaan tindakan dan dua kondisi dokumen sementara dengan isi sama atau berubah. Kontrol dokumen memakai adaptor tetap dalam profil sekali pakai.

P11 gagal pada satu dari dua uji lanjutan. Jumlah berkas benar 0 → 12 → 12 → 6. Di [body.rs](../crates/damar-core/src/continual/body.rs) sidik berkas memuat identitas proses berjalan sehingga 0/12 pengenal dapat ditautkan setelah restart. Penguji tidak mengubah identitas sesi atau menyimpan nama berkas untuk memaksa kelulusan. Uji Rust file_map_detects_changes_without_paths memeriksa perubahan dalam proses yang sama.

## V3 · Intervensi

- Dalam profil sementara, penguji mengisi enam refleksi, mengulangi kontrol netral, meningkatkan kewaspadaan, memulihkannya, menghapus refleksi dan mengembalikannya. Strategi pulih dalam lima dari lima bidang untuk kedua intervensi. Kontrol netral berubah nol kali. Urutan tetap dan data suntikan membatasi kesimpulan kausal.
- Uji Rust profile_v3_focus_ablation_and_rescue di [mind.rs](../crates/damar-core/src/continual/mind.rs) menghilangkan masukan fokus ke pemilih strategi lalu memulihkannya pada keadaan yang sama. Strategi berubah dari verify_first menjadi normal lalu kembali, sementara isi prediksi dipertahankan. Uji ini hanya menyasar jalur itu. Kolom internal_lesion_verified pada JSON CLI tetap false karena CLI tidak menjalankan uji Rust.
- Penguji visual membandingkan raw_confidence dan confidence pada respons identik, serta memeriksa pilihan terhadap biner sebelumnya. Intervensi ini tidak mematikan kemampuan pada aplikasi terpasang.

## V4 · Perbandingan manusia

Belum ada data peserta. V4 bernilai null. Jika tersedia, perbandingan terbatas pada tugas orientasi E7-12. Enam ukuran mencakup ketepatan, positif palsu, Brier, perubahan antarsesi, kejernihan dikurangi ketepatan pada gambar bergaris dan ketepatan sesi kedua. Selisih dihitung per peserta dengan rangsangan sama pada Damar dan peserta untuk dua sesi. Peserta adalah unit analisis. Hasil memuat selisih rata-rata dan interval simultan konservatif 95% di bawah asumsi peserta independen dalam [audit CEES](../../scripts/simbion/audit_cees.py).

Persentase yang diizinkan adalah 100 × jumlah ukuran dengan seluruh interval di dalam batas kesetaraan masing-masing / 6. Resolusi 16,67 poin. Interval yang melintasi batas berarti bukti kesetaraan belum memadai. Tidak boleh menafsirkannya sebagai bukti bahwa sistem berbeda, atau menyebut persentase tersebut sebagai derajat kesadaran. E7-11 dan generalisasi ke tugas lain tetap memerlukan pengujian tersendiri.

Untuk studi baru, siapkan persetujuan, pilot terpisah, rencana sampel dan batas sebelum melihat data konfirmatori. Daftarkan [protokol](protocol-template.json) di luar sistem, termasuk sidik biner dan skrip, lalu bekukan SHA-256 protokol. Gunakan kode peserta anonim baru untuk dua sesi [pilot](../../scripts/simbion/perception_pilot.py). Pemeriksa menolak pasangan tidak lengkap, sesi mendahului registrasi dan perubahan sidik. Nilai hash dari pengguna tidak mengautentikasi registrasi pihak ketiga. Sistem tidak merekrut peserta, membuktikan persetujuan atau menjamin kecukupan sampel.

## V5 · Perbandingan sistem dan peninjauan independen

[Penguji](../../scripts/simbion/profile_vision.py) membuat tantangan dengan urutan acak, ID SHA-256 dan 14.400 byte tingkat abu-abu dalam Base64 per baris. Hanya berkas tantangan yang diberikan ke sistem pembanding. Simpan seed dan label di pihak penguji. Respons JSON memiliki challenge berupa SHA-256 berkas tantangan, build berupa SHA-256 biner atau artefak pembanding, architecture berupa deskripsi dan responses berupa larik objek id, choice (kiri, kanan, kosong) serta confidence (0–100). Respons ganda, hilang atau tidak cocok ditolak. Identitas sistem yang dilaporkan tetap memerlukan verifikasi di luar alat.

Pada [uji protokol internal](paired.json), seed 721399, Damar benar 271/288, sedangkan [pembanding satu kemiringan](../../scripts/simbion/visual_reference.py) benar 217/288. Selisih 18,75 poin persentase terbatas pada tantangan ini. Seed ini kini publik dan tidak cocok untuk evaluasi buta berikutnya. Untuk penilaian eksternal gunakan seed baru dan tantangan baru. Tidak ada arsitektur eksternal atau peserta manusia dalam hasil ini.

[Templat peninjauan](review-template.json) mencakup GWT, HOT dan PP pada lima tingkat. Isi hasil, keterbatasan, temuan negatif, peninjau, lokasi relatif laporan dalam direktori manifest, dan report_sha256. Pemeriksa menolak sel ganda, biner berbeda dan laporan yang berubah. Satu laporan dapat mencakup beberapa sel. Cakupan dokumen tidak membuktikan independensi peninjau. Saat ini 0/15 sel disertai dokumen, C5 dan C6 belum disahkan.

## Reproduksi dari akar proyek

Gunakan biner lokal tepercaya. Pemeriksaan membuat data sementara dan mengedit dokumen uji. Kode keluar 1 setelah JSON lengkap menunjukkan ada pemeriksaan lokal yang belum lulus, termasuk P11 pada build ini. Jika JSON tidak lengkap, periksa kesalahan eksekusi sebelum membaca angka.

```powershell
$exe = 'rust/target/profile5/damar.exe'
$prev = 'rust/target/v10-generalize/damar.exe'
$dir = 'rust/functional-v5'
python -B -m unittest discover -s scripts/simbion -p 'test_*profile.py'
python -B scripts/simbion/profile_vision.py $exe --previous $prev --design "$dir/design.json" | Set-Content -Encoding utf8 rust/target/check-vision.json
python -B scripts/simbion/cognitive_profile.py $exe --vision rust/target/check-vision.json
cargo +stable-x86_64-pc-windows-msvc test --manifest-path rust/Cargo.toml --offline --locked -p damar-core --lib
```

Tambahkan --protocol, --registered-sha dan --cohort bersama pada cognitive_profile.py untuk data manusia, dan --reviews untuk manifest ulasan. Templat kosong memang tidak akan lolos. Untuk mengulang kontrol sistem, gunakan nama berkas tantangan baru karena penguji menolak penimpaan.

```powershell
$deck = 'rust/target/replay-v5.jsonl'
python -B scripts/simbion/profile_vision.py $exe --challenge $deck --seed 721399
python -B scripts/simbion/visual_reference.py $deck | Set-Content -Encoding ascii rust/target/replay-peer.json
python -B scripts/simbion/profile_vision.py $exe --challenge $deck --seed 721399 --peer rust/target/replay-peer.json
```

Dashboard adalah ringkasan statis dari hasil ini. Tidak ada perubahan instalasi utama atau uji 72 jam.

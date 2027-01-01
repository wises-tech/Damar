# DAMAR V13.1–V14.0 · penemuan operasi komposit

Kandidat lokal untuk tabel numerik terverifikasi. Damar dapat membentuk operasi bertahap yang sebelumnya tidak tercantum sebagai rumus, memakai kembali strukturnya dan menguji perluasan operasi di tabel lain. Pengembang masih menentukan operasi dasar, jumlah langkah dan aturan penerimaan. Tidak ada pemutakhiran bobot, penulisan kode oleh model, atau bukti kemampuan lintas semua bidang.

## Jalur produksi

| Versi | Perubahan dan batas |
|---|---|
| V13.1 | Representasi berupa kolom awal dan rangkaian penjumlahan, perkalian, atau nilai mutlak selisih terhadap kolom masukan. Aritmetika diperiksa. Tidak ada eksekusi kode bebas. |
| V13.2 | Setelah pencarian sederhana V13 tidak menemukan hasil, susun program dua atau tiga langkah dari dua sampai tiga kolom bilangan bulat. Cari bobot dan konstanta lokal secara terpisah. |
| V13.3 | Gunakan kembali program terverifikasi melalui permutasi peran kolom. Perluas satu atau dua langkah sampai maksimal lima. Program pinjaman tidak menjadi donor berantai. |
| V13.4 | Batasi lebar pencarian berdasarkan jumlah observasi pelatihan. Empat contoh terakhir hanya boleh menolak hasil. Baris berlabel tidak pernah dihitung sebagai prediksi baru. |
| V13.5 | Samakan bentuk aljabar melalui pengurutan faktor, penggabungan koefisien dan normalisasi tanda dalam nilai mutlak. Identitas ini cukup untuk sebagian bentuk setara. Ketidakcocokan bentuk tidak membuktikan fungsi berbeda. |
| V13.6 | Bila dua program berbeda pada tingkat yang sama cocok dengan data tetapi memberikan prediksi berbeda, catat indeks baris pembeda pada agenda. Jangan mengisi sendiri label atau memanggil alat. Jika tidak ada pembeda, tetap tahan prediksi ambigu. |
| V13.7 | Aktifkan saran setelah tiga konfirmasi berbeda dari sedikitnya dua giliran baru. Evaluasi ulang saat membaca. Ketidaksesuaian membatalkan persetujuan lama. Aktivitas tulis sendiri tidak memberi kredit. |
| V13.8 | Simpan struktur dalam rekam kontinuitas dan pulihkan setelah proses dimulai ulang. Nama kolom, bobot dan nilai dihitung kembali dari berkas saat ini. |
| V13.9 | Bandingkan memori berpengalaman dan kosong pada target identik. Uji contoh pengukuran ukuran berkas, empat keluarga rumus terarah dan kombinasi acak. |
| V14.0 | Regresi pustaka dan CLI, profil fungsional serta evaluasi ulang dengan seed baru. Uji 72 jam ditunda. |

## Cara membaca hasil

Set terarah mencakup kasus pembatalan dan kedua tanda selisih karena pada contoh satu sisi, koreksi linear lebih pendek pernah cocok dengan data dari operasi empat langkah. Titik batas ditambahkan di pengujian. Damar tidak otomatis menciptakan data nyata tersebut. Uji agenda terpisah menunjukkan Damar menahan saran, menemukan baris pembeda, lalu menerbitkan saran setelah pengamatan berikutnya.

Uji ukuran menggunakan selisih waktu terhadap tenggat sebagai sumber dan selisih panjang gabungan dua berkas terhadap berkas ketiga sebagai target. Masukan ukuran berasal dari metadata berkas Rust. Pembanding menghitung panjang byte yang dibaca. Susunan tugas dibuat untuk eksperimen. Pelajar melihat angka dan nama kolom, tanpa isi berkas. Hasil ini menguji transfer bentuk hitungan, bukan pemahaman konsep waktu atau penyimpanan.

Pada uji acak, tiga langkah pertama merupakan tugas sumber. Target menggunakan lima langkah, koefisien dan nama baru, permutasi kolom serta data berbeda. Setiap profil mendapat 24 contoh target awal dan tiga hasil observasi lanjutan. Penguji menyimpan 12 jawaban berikutnya di luar masukan. Satu kesalahan menggagalkan seluruh kasus. Sebagian fungsi menyederhana sehingga profil kosong bisa berhasil. Perbandingan mengukur manfaat akses ke struktur donor dan ruang pencarian tambahan yang dibukanya. Hasil tidak memisahkan kedua efek itu. Pengulangan struktur antarpercobaan dimungkinkan.

Seed 73190462 dipakai selama pengembangan. Prototipe terisolasi dengan salinan modul sebelum normalisasi menyelesaikan 45/100 kasus transfer dan profil kosong 10/100. Setelah normalisasi, hasilnya 76/100 dan 17/100. Tes di dalam damar-core mengonfirmasi hasil setelah perbaikan. Angka dari seed ini dipisahkan dari evaluasi berikutnya. Keseluruhan pengujian dilakukan secara lokal tanpa penilai independen.

## Hasil pengujian

Build CLI lokal `7c41b19c2bb58e4f80e099e4b62f66fa4bce121afde1caaa61ad4959eab71c64` diuji di direktori kerja yang memiliki perubahan belum di-commit di atas d33457d6. Tidak ada penggantian instalasi aktif.

- Tes pustaka menghasilkan 468 lulus, 0 gagal dan 18 dilewati. Dua dari 18 dijalankan terpisah, yaitu penjadwal dua interval satu menit dan tolok ukur acak. Uji penjadwal mengukur latihan internal sintetis. Pengamatan berkas tetap membutuhkan pembacaan data yang sah.
- Uji terarah menghasilkan 12/12 operasi sumber dan 24/24 transfer ke operasi empat atau lima langkah. Profil kosong menahan 24/24 prediksi. Saat pola berubah, profil berpengalaman juga menahan 24/24. Uji durasi ke berkas berhasil pada 12/12 isian. Transfer CSV ke JSON bertahan dalam sembilan proses uji terisolasi.
- Profil P1–P11 lulus 22/22 pemeriksaan lokal dan 46/46 pemeriksaan lanjutan. Penilaian independen masih 0/15 dan tidak ada pembanding manusia. C5/C6 belum terbukti. Persentase kesadaran tidak dihitung.

### Sepuluh seed evaluasi baru

| Profil | Seluruh 12 isian benar | Menahan jawaban | Ada kesalahan | Isian benar dari 12.000 |
|---|---:|---:|---:|---:|
| Sumber tiga langkah | 945 | 39 | 16 | 11.511 |
| Target tanpa donor | 134 | 854 | 12 | 1.737 |
| Target dengan riwayat sumber | 724 | 257 | 19 | 8.892 |

Pada target, riwayat sumber meningkatkan keberhasilan penuh sebesar 59 poin persentase. Jumlah kasus dengan kesalahan juga meningkat dari 12 menjadi 19 ketika lebih banyak tugas dijawab. Dalam 743 kasus yang dijawab profil berpengalaman, 24 dari 8.916 isian yang diberikan keliru. Lihat [hasil per seed](functional-v14/paired.json). Data sintetis dibuat dari operasi yang tersedia. Sepuluh seed menghasilkan 1.000 percobaan dan tidak menjamin 1.000 fungsi unik.

### Apa yang terjadi setelah contoh baru tersedia

Uji tambahan menggunakan salinan identik modul sintesis dan perbaikan. Hasil agregat putaran pertama cocok untuk ketiga profil di setiap seed. Setelah 12 label yang semula disembunyikan dan tiga label tambahan tersedia, penguji memberi 12 baris baru per kasus. Matriks berikut mengikuti kasus yang sama dengan masukan berbeda.

| Sebelumnya | Kini semua benar | Kini ditahan | Kini ada kesalahan |
|---|---:|---:|---:|
| Semua benar | 706 | 2 | 16 |
| Ditahan | 12 | 245 | 0 |
| Ada kesalahan | 8 | 10 | 1 |
| Total | 726 | 257 | 17 |

Hasil ini mengukur generalisasi setelah menerima bukti tambahan. Perubahan tingkat kesulitan baris dan pengaruh tambahan data belum dipisahkan. Skor naik dua kasus. Masih ada 16 kegagalan baru pada kasus yang sebelumnya benar. Menyediakan lebih banyak contoh belum menjamin perbaikan. Pengujian berikutnya perlu membandingkan profil yang dibekukan dan profil yang belajar pada baris masa depan yang identik. Lihat [matriks per seed](functional-v14/relearn.json) dan [cara menjalankan pengujian tambahan](functional-v14/REPLAY.md).

## Reproduksi di PowerShell

Dari akar repositori, gunakan toolchain MSVC dan dependensi lokal. Biner uji harus sesuai dengan versi sumber yang diuji. Daftar hash ada di [ringkasan](functional-v14/summary.json). Untuk mengulang pengukuran byte dengan tepat dibutuhkan direktori sumber yang sama.

```powershell
$env:DAMAR_RUST_ROOT = (Get-Location).Path
$tc = '+stable-x86_64-pc-windows-msvc'
$test = @('test','--offline','--locked','--manifest-path','rust/Cargo.toml','-p','damar-core','--lib')
cargo $tc @test -- --test-threads=2
cargo $tc @test 'continuity::' -- --nocapture --test-threads=2
cargo $tc @test unattended_two_intervals -- --ignored --nocapture
foreach ($seed in 73190462,95210643,41893371,32701181,90534437,61105472,23189265,81494639,12098631,76921102,37115228) {
    $env:DAMAR_BENCH_SEED = "$seed"
    cargo $tc @test randomized_programs -- --ignored --nocapture
}
Remove-Item Env:DAMAR_BENCH_SEED
cargo $tc build --offline --locked --manifest-path rust/Cargo.toml -p damar --bin damar
$exe = 'rust/target/debug/damar.exe'
python -B scripts/simbion/profile_vision.py $exe --previous rust/target/v10-generalize/damar.exe --design rust/functional-v5/design.json > rust/target/v14-vision.json
python -B scripts/simbion/cognitive_profile.py $exe --vision rust/target/v14-vision.json
python -B scripts/simbion/check_v12.py $exe
```

Profil visual memerlukan biner pembanding V10 lokal. Jika CARGO_TARGET_DIR diatur, sesuaikan lokasi biner baru. Variabel seed hanya dibaca oleh tes. Uji acak memeriksa keuntungan transfer secara agregat. Status lulus tidak berarti semua prediksi benar.

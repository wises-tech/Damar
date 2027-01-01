# DAMAR V12.1–V13.0 · pembelajaran aturan dari pengamatan

Kandidat lokal. Perubahan masuk ke jalur pembacaan berkas terverifikasi dan penalaran grid. Pembelajaran berjalan saat data tersedia. Tidak ada pemindaian berkas pribadi tambahan, pengubahan berkas otomatis, pemasangan model, atau perubahan izin.

## Mekanisme dan batas

| Tahap | Implementasi | Batas bukti |
|---|---|---|
| V12.1 | Pisahkan contoh untuk mencari aturan, empat baris untuk menolak aturan, dan pengamatan berikutnya untuk menilai prediksi yang sudah dibuat. | Urutan baris menentukan pemisahan. |
| V12.2 | Bentuk kandidat dari suku linear, produk sampai derajat tiga, dan nilai mutlak selisih. Uji gabungan hingga dua suku tambahan. | Dua atau tiga kolom masukan bilangan bulat dan satu keluaran. |
| V12.3 | Hitung koefisien dengan eliminasi bilangan bulat terperiksa. Berhenti jika ada beberapa penjelasan minimal atau aritmetika tidak dapat diwakili. | Paling banyak 16 contoh awal dipakai untuk menyelesaikan sistem. Semua baris lengkap ikut memeriksa hasil. |
| V12.4 | Simpan struktur operasi dan sidik jari prediksi dalam riwayat ruang kerja. Format lama tetap terbaca. | Koefisien dan data mentah tidak diperlukan dalam catatan uji aturan. Riwayat terbatas dan dapat kedaluwarsa. |
| V12.5 | Coba kembali struktur yang telah teruji di berkas berbeda. Uji permutasi kolom, lalu hitung ulang koefisien dan konstanta dari data target. | Struktur yang dipinjam tidak dijadikan donor baru. Induksi terhadap target masih wajib. |
| V12.6 | Masukkan prediksi tertunda dalam agenda perhatian. Tahan keluaran sampai ada tiga konfirmasi berbeda dalam sedikitnya dua giliran sesudah prediksi. | Sumber perubahan berkas eksternal belum tentu diketahui. Agenda tidak memberi izin eksekusi. |
| V12.7 | Temukan potongan awal atau akhir teks, kapitalisasi, urutan, dan pemisah dari contoh pengenal JSON. | Tiga kolom, setidaknya 12 contoh donor dan empat contoh lokal. Saran hanya muncul jika kandidat sepakat. Mekanisme ini memiliki pengujian tersendiri. |
| V12.8 | Pelajari penempatan objek relatif terhadap ruang kosong dalam pola sel berulang. Uji skala, pembulatan, dan sumbu terpisah. | Membutuhkan kisi penanda teratur. Tidak memakai memori aturan tabel. |
| V12.9 | Bandingkan profil dengan dan tanpa donor, uji CSV ke JSON di sembilan proses, serta uji saat pola bergeser. | Data dibuat secara sintetis. |
| V13.0 | Evaluasi ulang CLI, profil fungsional, dan regresi. | Belum ada evaluasi independen setara manusia. |

## Cara membaca pengujian

Untuk setiap aturan numerik baru, jumlah contoh pelatihan minimum dihitung dari jumlah koefisien ditambah dua dan pembulatan ke atas logaritma basis dua dari banyaknya pilihan struktur. Ini heuristik untuk membatasi pencarian. Empat baris terakhir tidak dihitung. Pencarian yang dibatasi oleh bentuk yang sudah dipelajari memerlukan lebih sedikit contoh. Jalur lama untuk satu perkalian tetap tersedia.

Uji transfer menggunakan 100 pasangan tabel dengan empat keluarga rumus. Tabel sumber dan target memakai nama kolom, urutan, nilai, koefisien, dan konstanta berbeda. Kedua profil menerima urutan target yang sama. Hanya profil pertama yang sudah mengamati tabel sumber. Selisih hasil mengukur penghematan contoh dalam kebijakan ini. Nama bidang sintetis tidak membuktikan pemahaman semantik atas fisika atau perdagangan.

Untuk kasus 70, delapan contoh pelatihan pertama memiliki selisih masukan yang semuanya tidak positif. Pada rentang itu, nilai mutlak selisih tidak dapat dibedakan dari fungsi linear. Baris pemeriksaan menolak pendekatan linear. Pengamatan yang lebih beragam kemudian memungkinkan identifikasi, diikuti konfirmasi prediksi baru tanpa mengubah syarat penerimaan.

## Hasil kandidat lokal

Build CLI dari direktori kerja dengan perubahan lokal di atas d33457d6 memiliki SHA-256 `ac2794b46a3267b2e294ecb6622094fee0ad1e4f50efc1d6e73f7bc98d76c374`. Lihat [ringkasan](functional-v13/summary.json) dan berkas hasil di direktori yang sama.

- Tes pustaka damar-core menghasilkan 462 lulus, 0 gagal dan 17 diabaikan. Satu tes yang diabaikan dijalankan terpisah dan lulus selama dua interval satu menit tanpa perintah pengguna di profil terisolasi. Ini menguji penjadwal latihan sintetis. Uji 72 jam ditunda.
- Dari 100 pasangan numerik, dengan 15 contoh target, profil berpengalaman benar 99 kali, keliru 0 kali dan menahan satu jawaban. Profil kosong belum memberi jawaban. Dengan 19 contoh target, profil berpengalaman benar 100 kali. Ketika data melanggar aturan, seluruh 100 saran ditahan. Uji teks terpisah menyelesaikan 16 isian dan menahan saran setelah pola berubah.
- Pada pengujian visual dengan seed 120314, jawaban pertama naik dari 447/480 menjadi 467/480 dan tiga kandidat terbaik naik dari 459/480 menjadi 479/480. Seluruh kenaikan berasal dari penempatan tengah. Seed 381793 menghasilkan 464/480 dan 480/480. Penggabungan bersyarat masih keliru di pilihan pertama pada 9/20 dan 10/20 kasus.
- Pada [replikasi V11.8](functional-v13/transfer.json), sebelum umpan balik hanya 0/100 benar pada pilihan pertama dan 100/100 masuk tiga besar. Setelah konfirmasi peringkat, 100/100 diingat. Pada contoh transfer pilihan pertama naik dari 0/100 ke 100/100 tanpa pengambilan jawaban identik. Kedua set mencapai 100/100 saat diuji ulang segera, dengan 0/20 pemanggilan keliru pada kontrol. Ini tugas sintetis dengan keluarga operasi yang tersedia, bukan ARC tersembunyi.
- [Profil P1–P11](functional-v13/profile.json) lulus 22/22 pemeriksaan lokal dan 46/46 pemeriksaan lanjutan. V4 belum memiliki pembanding manusia dan V5 masih 0/15 penilaian independen. Persentase kesadaran tetap kosong. Hasil ini belum menetapkan C5/C6 atau kemampuan menemukan operasi baru di sembarang bidang.

## Reproduksi

Jalankan dari akar repositori dengan toolchain MSVC yang tersedia. Jika direktori target berada di luar repositori, tetapkan `DAMAR_RUST_ROOT` ke akar repositori agar proses pembaca dapat menemukan komponen lokal.

```powershell
$env:DAMAR_RUST_ROOT = (Get-Location).Path
cargo +stable-x86_64-pc-windows-msvc test --offline --locked --manifest-path rust/Cargo.toml -p damar-core --lib -- --test-threads=2
cargo +stable-x86_64-pc-windows-msvc test --offline --locked --manifest-path rust/Cargo.toml -p damar-core --lib cross_domain_discovery -- --nocapture
cargo +stable-x86_64-pc-windows-msvc test --offline --locked --manifest-path rust/Cargo.toml -p damar-core --lib unattended_two_intervals -- --ignored --nocapture
cargo +stable-x86_64-pc-windows-msvc build --offline --locked --manifest-path rust/Cargo.toml -p damar --bin damar
$exe = 'rust/target/debug/damar.exe'
foreach ($seed in 120314,381793) {
    foreach ($area in 'layout','spatial','reduction') {
        python -B "scripts/simbion/check_${area}_transfer.py" $exe --seed $seed
    }
}
python -B scripts/simbion/benchmark_v11_unseen.py $exe --seed 613573 --transfer-seed 911021 --out rust/target/v13-replay
```

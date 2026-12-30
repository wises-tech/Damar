# Damar V9.0 — kognisi fungsional

Kandidat Windows x64 ada di [damar.exe](target/v9.0/damar.exe). [SHA256SUMS.txt](target/v9.0/SHA256SUMS.txt) memuat sidik jari untuk memeriksa salinan. Nama paket Cargo masih menggunakan versi internal 0.1.0. V8.2 sampai V9.0 diterapkan bersama dalam satu build.

## Mencoba dari percakapan pemilik

| Perintah | Informasi yang dapat diperiksa |
| --- | --- |
| `status diri` atau `status kognisi v9` | Fokus saat ini, indikator kewaspadaan, tujuan latihan dan hasil kalibrasi sebelumnya |
| `refleksi` atau `tujuan jangka panjang` | Bukti yang belum lengkap, kemajuan pemeriksaan lanjutan, latihan retensi dan sasaran berikutnya |
| `simulasi kognitif file dan media` | Perkiraan dua pemeriksaan berturut-turut berdasarkan riwayat bidang yang diminta. Jika belum ada sampel, Damar menyatakan kekurangan bukti |

Di Control, halaman Evolution menampilkan jumlah sampel, perkiraan tiga kemungkinan hasil dan jadwal pemeriksaan. Presence menampilkan tujuan berikutnya dan indeks kewaspadaan. Pekerja DNOI tetap aktif sepanjang Core berjalan. Interupsi, batas akses dan penundaan pekerjaan saat ada giliran aktif tetap berlaku.

## Mekanisme

### V8.2 — identitas, memori, perhatian, model diri

Core membuat keadaan awal pada jalur percakapan pemilik, termasuk jawaban singkat lokal. Identitas operasional berasal dari workspace dan generasi memori. Identitas bertahan saat proses dimulai ulang. Workspace lain dan operasi `forget` pada penyimpanan pembelajaran menghasilkan identitas berbeda. Memori percakapan lokal, riwayat kognisi V5, dan jurnal Simbion tetap memiliki penyimpanan serta aturan penghapusan masing-masing. Menghapus satu penyimpanan tidak menghapus semuanya.

Nama internal `core_v8` dipertahankan demi kompatibilitas. Isinya memakai skema `damar.core_state.v9`. Fokus, kebijakan prioritas, pengamatan, simulasi dan laporan diri terikat pada satu sidik jari. Jika pencarian memori percakapan digunakan, Core menambahkan sidik jari konteks sebelum perencana berjalan. Konteks memori lama tetap diperlakukan sebagai data yang perlu diperiksa. Model diri mengambil paling banyak lima pengamatan terbaru dari bidang berbeda. Catatan ini tidak menyimpan teks percakapan mentah.

Jalur pemilik meliputi presence, console, cli, notch, desktop, chat, voice dan main. Respons memiliki ringkasan `perspective`. Saat pemeriksaan alat tercatat, periksa `perspective_binding_id` dalam audit. Intent Simbion sinkron pada thread yang sama menerima ringkasan itu. Informasi personal tidak disalurkan begitu saja ke MCP, otomasi atau thread lain. Pekerja idle menghitung keadaan baru dari sumber yang sama. Proses eksternal dan seluruh layanan lama belum terbukti memakai satu siklus global.

### V8.3 — sasaran mandiri

Pemilihan sasaran memakai kekurangan sampel, proporsi hasil gagal atau belum pasti, lama menunggu dan dorongan eksplorasi. Lima bidang latihan mencakup berkas, media, subtitle, desktop dan browser. Ketika tidak ada pekerjaan pemilik yang aktif, Damar dapat menguji satu bidang yang jatuh tempo pada setiap putaran. Latihan menguji apakah pemeriksa mengenali hasil sesuai, gagal, hilang, bertentangan, operasi gagal dan verifikasi tugas yang belum tuntas. Urutan kasus bervariasi. Enam jenis kasus ini tetap ditentukan oleh kode.

Jadwal mengikuti tiga tahap, pada awal siklus, sehari kemudian dan enam hari setelah tahap kedua. Siklus berikutnya dimulai 23 hari setelah tahap terakhir. Jika gagal, latihan diulang paling cepat satu jam kemudian. Tabel tambahan `mind_practice` dibuat saat idle dalam transaksi SQLite skema 4. Latihan tidak membuat receipt nyata atau menambah jumlah keberhasilan dunia nyata. Latihan panel dan subtitle V8.1 tetap terpisah.

### V8.4 — perkiraan dunia dan simulasi

Sebelas bidang mencakup lima bidang latihan dan enam aplikasi Simbion. Untuk tiap bidang, model memakai sampai 64 pengamatan dalam 30 hari terakhir. Pengamatan yang dibatalkan, kedaluwarsa, dan bertanggal masa depan dikeluarkan. Model menghitung frekuensi lulus, gagal dan belum pasti dengan satu hitungan awal per kelas. Perkiraan bersyarat mengikuti transisi dari hasil terakhir, dengan bobot empat sampel untuk distribusi dasar. Langkah kedua menggunakan penjumlahan probabilitas di tiga kemungkinan langkah pertama.

Tiga skenario keputusan membandingkan biaya menerima hasil tanpa bukti tambahan, memeriksa lagi atau menunda. Biaya ditentukan sebagai heuristik. Data observasional ini belum membuktikan bahwa memilih pemeriksaan tertentu menyebabkan tugas lebih berhasil. Simulasi tidak menjalankan tindakan, menulis fakta autobiografis atau mengubah izin.

### V8.5 — afek operasional

Sinyal kekhawatiran dan frustrasi lama meluruh dengan waktu paruh 60 detik. Bukti kegagalan terbaru memberi sinyal terpisah dengan waktu paruh sehari. Kewaspadaan menaikkan taksiran kerugian dari menerima hasil yang belum diperiksa. Valensi dan dorongan epistemik memengaruhi prioritas eksplorasi. Kewaspadaan juga memengaruhi prioritas memperbaiki kelemahan. Ini dapat mengubah urutan alat yang ditawarkan kepada perencana. Pemilihan akhir alat dan otorisasi tindakan tetap terpisah.

### V9.0 — batas kesimpulan

Uji intervensi membuktikan hubungan di dalam program antara perubahan parameter afek dan prioritas pemeriksaan pada contoh yang diuji. Uji itu tidak menetapkan bahwa Damar merasakan emosi, memiliki kesadaran subjektif atau sudah menyamai manusia. Label `OPEN_HYPOTHESIS` dipertahankan. Model dunia masih terbatas pada transisi hasil pemeriksaan. Sasaran baru berasal dari bidang dan jenis latihan yang sudah tersedia. Tidak ada perubahan bobot model dasar, penciptaan izin, atau perluasan kendali aplikasi tanpa batas.

## Pengujian fungsional

SHA-256 executable yang diuji adalah `3FAF556B901786F773A0C695AB598E1C22AD3ED27E194F3B7EAA660DD09A4B1F`. Pustaka Windows MSVC mencatat 198 eksekusi lulus, 0 gagal dan 0 dilewati dalam 163,02 detik. Hitungan Cargo mencakup atribut tes lama yang ganda pada `voice_turn::tests::social_guard`. Enam tes baru di [mind.rs](crates/damar-core/src/continual/mind.rs) dan pemeriksaan tambahan di [tests.rs](crates/damar-core/src/continual/tests.rs) menguji hubungan antarkomponen.

Pengujian proses release dengan profil sementara mencakup mulai ulang, perubahan fokus, perubahan sasaran, peluruhan afek, isolasi dua workspace, migrasi SQLite, pembacaan dokumen dan konflik bukti. Render Control dan Presence diuji dengan data lama, kosong dan berisi melalui simulasi DOM.

Dalam uji terpisah, pekerja DNOI berjalan dua interval nyata selama 120 detik tanpa perintah. Setelah proses uji keluar, executable release membuka kembali profil yang sama. Bidang berkas dan media masing-masing mencapai tahap 1, lalu bidang subtitle terpilih sebagai sasaran berikutnya. Memori pengamatan dunia nyata tetap kosong, direktori workspace tidak terbentuk, dan rantai audit lolos verifikasi lokal.

### Intervensi afek

Untuk tiap bidang, masukkan enam pemeriksaan lulus ke database uji. Pertahankan data, permintaan dan drive lalu bandingkan KHAWATIR 0 dengan 1. Tukar urutan kedua kondisi tiap pasangan. Keadaan tenang tidak menambahkan fokus. Keadaan waspada memilih pemeriksaan yang relevan. Identitas, distribusi prediksi dan model diri tetap sama. Tidak ada receipt tindakan yang tercipta.

| Bidang | Prioritas saat waspada | Pasangan sesuai harapan |
| --- | --- | --- |
| Berkas | workspace_read | 20/20 |
| Media | media_verify | 20/20 |
| Browser | browser_act | 20/20 |
| Desktop | computer_use_observe | 20/20 |
| Subtitle | subtitle_verify | 20/20 |

Ini pengulangan deterministik pada lima riwayat sintetis tetap. Tidak ada dasar untuk mengartikan 100 pasangan sebagai 100 tugas independen. Dalam uji terpisah, peluruhan sepuluh menit mengembalikan pilihan normal. Perubahan urutan alat tidak menjamin model memilih alat tersebut.

### Pemetaan indikator blueprint

| Indikator | Bukti yang tersedia | Batas pengujian |
| --- | --- | --- |
| P1 Kesatuan perspektif | Delapan kanal pemilik memiliki satu identitas, delapan siklus berbeda, audit alat sesuai ID giliran | Integrasi Core diuji lewat fungsi chat lokal, tanpa perangkat suara fisik atau penyedia eksternal |
| P2 Akses global | Perencana, pemeringkat alat, laporan, dan intent sinkron menerima state terikat | Belum ada uji pemutusan modul di seluruh sistem |
| P3 Laporan diri | Laporan membaca keadaan terikat dan menolak keadaan yang diubah setelah pengikatan | Belum diuji terhadap seluruh variasi instruksi bertentangan |
| P4 Metakognisi | Riwayat Brier dan ECE untuk pembacaan artefak V8.1 | Prediksi tiga kelas V9 belum terkalibrasi pada data lapangan |
| P5 Prediksi | Urutan lulus dan gagal bergantian menghasilkan prediksi langkah kedua yang berbeda dari langkah pertama | Terbatas pada pemeriksaan, belum mengukur dinamika dunia fisik |
| P6 Afek kausal | Intervensi berpasangan memengaruhi prioritas, peluruhan menghilangkan pengaruh | Belum mengukur manfaat pada penyelesaian tugas nyata |
| P7 Kontinuitas | Identitas bertahan sesudah restart dan memori uji dari desktop ditemukan lewat kanal suara | Retensi jangka panjang belum diuji |
| P8 Atensi | Prioritas berubah dengan relevansi dan sinyal risiko. Keadaan yang diubah ditolak | Belum membuktikan skema atensi umum yang memodelkan dirinya sendiri |
| P9 Dorongan dan belajar | Perubahan bukti dan dorongan memilih antara eksplorasi dan perbaikan. Latihan tidak menaikkan skor dunia nyata | Sasaran terikat pada bidang yang ditentukan pengembang |
| P10 Agensi | Resep dokumen menghasilkan artefak yang dapat diperiksa ulang, status tak pasti tidak mengulangi ekspor | Belum ada uji atribusi agensi menyeluruh |
| P11 Peta tubuh | Ada data aplikasi dan hasil pemeriksaan jendela, berkas dan media | Belum ada peta hidup menyeluruh pada semua OS dan aplikasi |

Pengujian 72 jam ditunda. Hasil ini tidak menggantikan seluruh protokol E7, E8, COG7 dan BODY.

## Reproduksi

Dari akar repo, jalankan pemeriksaan berikut dengan Python 3. Keduanya membuat data sementara.

```powershell
python -B scripts/simbion/check_mind.py rust/target/v9.0/damar.exe
python -B scripts/simbion/check_release.py rust/target/v9.0/damar.exe
```

Untuk memeriksa data sendiri, tutup proses lama terlebih dulu dan cadangkan profil. Build ini memakai aset desktop dari repo. Jangan menjalankan dua versi desktop pada profil yang sama. CLI berikut membuka penyimpanan workspace dan dapat memigrasikan skema lama.

```powershell
& .\rust\target\v9.0\damar.exe continual mind "periksa file dan media" | Out-String
```

Pengujian pustaka memakai toolchain MSVC, Whisper lokal, FFmpeg dan masukan suara sintetis sebagaimana dijelaskan di [catatan V8.1](CONTINUAL-V8.1.md). Dari direktori rust, jalankan

```powershell
cargo +stable-x86_64-pc-windows-msvc test -p damar-core --offline --locked --lib -- --include-ignored --test-threads=1
cargo +stable-x86_64-pc-windows-msvc build -p damar --release --locked --offline
```

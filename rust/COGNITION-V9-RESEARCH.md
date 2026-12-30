# Damar V9.0 dengan riset dan pengalaman lokal

Kandidat Windows x64 [damar.exe](target/v9.0-research/damar.exe) dan [SHA256SUMS.txt](target/v9.0-research/SHA256SUMS.txt) disimpan terpisah dari [kandidat sebelumnya](COGNITION-V9.md). Untuk memakai versi ini, keluar dari Damar melalui tray lalu buka kandidat baru. Jangan jalankan dua Core pada data yang sama.

## Cara memeriksa jawaban

| Coba di percakapan pemilik | Bukti yang bisa diperiksa |
| --- | --- |
| Berapa jumlah penduduk Indonesia tahun 2022? | Statistik langsung dengan tahun dan tautan World Bank jika tersedia |
| Apa itu fotosintesis? | Ringkasan bernomor jika pemeriksaan lolos, cuplikan jika ringkasan tidak lolos, atau pengakuan kekurangan sumber |
| Berdasarkan pengalamanmu apa yang perlu diperbaiki? | Pengamatan pada ruang kerja aktif. Ruang kerja baru dapat memiliki nol pengamatan |
| Tujuan mandiri | Sasaran dari pola pekerjaan yang teramati |
| Catatan internet | Bacaan eksplorasi yang masih perlu diverifikasi |

Core memeriksa maksud pertanyaan secara otomatis. Jalur riset menangani pertanyaan faktual publik yang dikenali pada percakapan pemilik tanpa lampiran atau rencana tindakan langsung. Sapaan, memori, tindakan aplikasi dan permintaan lokal memiliki jalur sendiri. Klasifikasi berbasis pola bisa keliru. Periksa objek `evidence` pada hasil Core. Nilai `no_external_verification` berarti belum ada verifikasi eksternal.

Untuk pencarian publik, Damar menyaring masukan menjadi maksimal sepuluh kata kunci dan menahan pola sensitif seperti token, jalur berkas dan alamat surel. Filter tidak menjamin semua data pribadi terdeteksi. Kata kunci dapat dikirim ke layanan pencarian. Jika model dikonfigurasi, pertanyaan asli yang lolos filter beserta kutipan sumber dapat dikirim ke penyedia model. Dua panggilan model dapat menambah waktu dan biaya.

Pencarian memakai data World Bank untuk pertanyaan populasi Indonesia tertentu, OpenAlex dan Europe PMC untuk literatur, serta Bing untuk menemukan halaman pada domain pilihan. Tautan bahasa Wikipedia membantu pencarian istilah. Cuplikan mesin pencari tidak digunakan sebagai bukti. Kecocokan topik dan domain belum menjamin mutu ilmiah. Pertanyaan terkini yang terdeteksi ditahan bila bukti yang memenuhi syarat tidak tersedia.

Ringkasan harus menyertakan teks pendukung yang ada di sumber. Core memeriksa indeks, kutipan dan angka. Penyedia yang sama menilai lagi setiap klaim tanpa akses alat. Pemeriksaan kedua ini bisa mengulangi kesalahan model pertama. Hasil `public_research` membedakan `direct_statistic`, `reviewed_by_same_provider`, `extracts_only` dan `insufficient` melalui `evidence.basis`.

## Belajar saat senggang

Selama Core aktif, pekerja DNOI memeriksa jadwal secara otomatis. Eksplorasi dimulai dari halaman publik Wikipedia Indonesia dan publikasi OpenAlex lalu mengikuti tautan atau rujukan. Ini berjalan terpisah dari pencarian sesuai pertanyaan. Tidak ada riwayat percakapan yang diperlukan untuk memilih bacaan. Interval normal 30 menit, dengan jeda hingga empat jam jika terjadi kegagalan. Penyimpanan dibatasi hingga 256 catatan selama 30 hari. Bacaan diperlakukan sebagai data tak tepercaya dan tidak mengubah bobot model.

`damar.exe continual explore` memeriksa jadwal dan `damar.exe continual readings` menampilkan bacaan. Penjelajahan tidak memberikan izin menjalankan instruksi situs atau menambah akses aplikasi.

## Perubahan indikator fungsional

| Indikator | Yang bisa diuji | Batas bukti |
| --- | --- | --- |
| P1–P3 | Identitas, konteks dan laporan diri terikat per giliran. Gangguan pada ikatan dapat menggagalkan pemeriksaan | Cakupan semua proses dan gangguan bertingkat belum terbukti |
| P4–P5 | Prediksi sebelum tindakan, tiga kemungkinan hasil, skor Brier dan galat kalibrasi, perbandingan riwayat pendek dan panjang | Kalibrasi lapangan dan simulasi dunia umum masih terbuka |
| P6–P8 | Risiko dan relevansi memengaruhi prioritas. Identitas dapat bertahan setelah restart | Manfaat di pekerjaan jangka panjang, retensi 30 hari dan model perhatian umum belum teruji penuh |
| P9 | Damar menemukan kelompok pekerjaan dari operasi, ekstensi baru dan pola struktur JSON. Bukti kegagalan, ketidakpastian dan variasi memengaruhi tujuan latihan | Jenis sasaran dan tindakan tetap dibatasi implementasi. Membaca artikel tidak otomatis memberi kemampuan menggunakan aplikasi baru |
| P10–P11 | Pemeriksaan asal efek tindakan, daftar alat dan validasi ulang jendela desktop saat sampel tersedia | Atribusi sebab dan peta seluruh OS serta layanan eksternal belum lengkap |

Riwayat penemuan menyimpan maksimal 48 bidang dengan 64 pengamatan per bidang dalam 30 hari. Simulasi dipisahkan dari pengalaman tindakan. Pengujian fungsional ini tidak membuktikan pengalaman subjektif atau kesadaran setara manusia. Uji 72 jam ditunda.

## Hasil verifikasi kandidat Windows

- SHA-256 `B510FB4B68FEAE4C2330A7C81DCD6BE735D19EEC499F79C024B37B03E3025B49` sama dengan hasil kompilasi release.
- Pustaka `damar-core` lulus 207 pengujian dengan `--include-ignored --test-threads=1`. Tidak ada yang gagal atau dilewati.
- `scripts/simbion/check_mind.py` dan `scripts/simbion/check_release.py` lulus pada kandidat. Pengujian CLI tambahan memeriksa pemisahan ruang kerja, tanda terima terlambat dan pencegahan ekspor ganda.
- Empat siklus CLI dengan internet nyata menyimpan tujuh bacaan Wikipedia dan sembilan bacaan OpenAlex. Sembilan dari total 16 bacaan berasal dari penelusuran lanjutan. Jadwal dimajukan di basis data sementara. Panggilan ulang sebelum waktunya tidak menambah bacaan. Hasil sampel dapat berubah.
- Uji percakapan Core terisolasi tanpa penyedia model memperoleh statistik langsung, cuplikan literatur, penahanan kueri sensitif, laporan pengalaman kosong dan jawaban kekurangan bukti. Penyedia simulasi menguji penerimaan dan penolakan ringkasan. Akurasi penyedia harian pengguna belum diukur.

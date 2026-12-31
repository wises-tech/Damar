# Damar V9.0 · Transfer aturan dari tabel

[Build debug Windows](target/v9-table-transfer/damar.exe) · [Tes transfer](target/relations4.log) · [Tes paralel](target/table-transfer-final-tests.log) · [Tes berurutan](target/table-serial.log)

**Kemampuan baru.** DNOI belajar hubungan bilangan bulat dan pola label dari tabel lengkap yang dibaca melalui workspace_read. Damar dapat menyarankan nilai kosong di berkas lain dengan nama kolom dan urutan berbeda. Pengembang masih menentukan jenis operasi, struktur tabel, dan cara memeriksa usulan. Uji ini belum menunjukkan pembelajaran terbuka di semua bidang.

## Perilaku otomatis

[Verifikasi berkas](crates/damar-core/src/dnoi/runtime.rs) memeriksa kembali isi dan hash. Pembelajaran berjalan saat pembacaan lengkap berhasil dan catatan DNOI tersimpan. Tidak ada pemindaian folder otomatis. Jika bukti bertentangan, pemeriksaan ini tidak menghasilkan pelajaran baru. Aturan yang sudah ada ditinjau ulang saat sumber kembali dibaca secara lengkap dan terverifikasi, atau dihapus dari katalog saat jalur DNOI menyelesaikan penulisan terverifikasi pada berkas itu.

- [Sintesis angka](crates/damar-core/src/dnoi/relations.rs) mencoba penjumlahan, pengurangan dua arah, perkalian, minimum dan maksimum dengan satu atau dua operasi. Kolom hanya dipakai sekali dalam satu rumus. Empat baris terakhir dari contoh unik memeriksa kecocokan aturan hasil pencarian pada baris awal. Semua contoh harus cocok. Nilai yang melampaui rentang bilangan bulat 64 bit tidak digunakan.
- [Sintesis label](crates/damar-core/src/dnoi/identifiers.rs) mencari urutan dua bagian, bentuk huruf dan pemisah. Semua contoh sumber harus cocok. Aturan tidak menyertakan teks contoh.
- [Katalog](crates/damar-core/src/dnoi/learning.rs) menyimpan jenis operasi, penanda ruang kerja dan sumber berbentuk hash serta waktu pembentukan aturan. Maksimal 64 sumber per profil, masa pakai 30 hari. Nama kolom dan isi baris tidak masuk ke pelajaran ini. Hasil pembacaan berkas tetap mengandung data yang dibaca.
- Tabel tujuan perlu empat baris lengkap yang berbeda dan sedikitnya tiga nilai berbeda tiap kolom. Usulan muncul hanya jika pola dari berkas lain di ruang kerja yang sama cocok dengan seluruh contoh tujuan dan sepakat atas nilainya. Hasil ada di result.relations.suggestions dengan indeks baris mulai nol. Kecocokan contoh tidak menjamin kebenaran semantik. Damar tidak menulis usulan ke berkas.

## Pengujian dan batas generalisasi

| Kontrol | Hasil |
|---|---|
| Lima rumus sintetis, masing-masing delapan tabel tujuan | 320/320 nilai tersembunyi benar. Angka ini menguji mesin aturan secara langsung. |
| Contoh hitungan upah ke jumlah stok | Tanpa sumber, 16 nilai ditahan. Sesudah belajar, 16/16 tepat. Satu perubahan yang membantah pola pada sumber menarik pelajaran saat dibaca ulang. |
| Label acara ke kode stok | 12/12 tepat setelah belajar. Sebelumnya tidak ada usulan. |
| Perbedaan dua besaran | JSON ke CSV dan CSV ke JSON lulus. Sumber yang sama tidak boleh menjadi satu-satunya bukti transfer. |
| Empat proses dengan alat pembaca asli | Tanpa pelajaran tidak ada usulan. Setelah membaca JSON di proses kedua, proses ketiga mengusulkan 58 untuk CSV dari 8 × 7 + 2. Ruang kerja lain tidak menerima usulan. CSV tetap utuh. |
| Dua aturan yang menghasilkan nilai berbeda | Sistem menahan jawaban. |

Sumber latihan memerlukan sedikitnya 12 baris lengkap unik. Batas pengujian mencakup 512 baris, berkas hingga 200.000 byte, maksimal 16 baris dengan satu nilai kosong per baris. Data numerik mendukung tiga atau empat kolom JSON atau CSV sederhana tanpa kutip. Label memakai tiga kolom string JSON. Data campuran, pecahan dan tugas yang memerlukan makna bisnis tidak tercakup. Semua contoh di atas dibuat untuk pengujian. Belum ada evaluasi independen atas pekerjaan pengguna sehari-hari.

## Bukti P1–P11 dan CEES

[Status indikator sebelumnya](COGNITION-V9-SEQUENCE.md) tetap parsial. Tambahan bukti menyangkut pemeriksaan kecocokan aturan dan penahanan jawaban (P4), keberlanjutan pengalaman antarproses (P7), dan perolehan keterampilan saat ada contoh (terkait P9). Tujuan belajar ini ditetapkan dalam desain. Belum ada bukti Damar menentukan sendiri tujuan lintas bidang tanpa batas. P1–P3, P5–P6, P8, P10 dan P11 masih memiliki batas cakupan yang sama.

- [Kontrol pikiran](target/v9-table-transfer/check_mind.txt) dan [lintasan serta koreksi](target/v9-table-transfer/check_cees_paths.txt) lulus di profil sementara.
- [Kontrol sisi dan koordinat](target/v9-table-transfer/check_cube_pairs.txt) memberikan 96/96 pasangan benar dan menahan pilihan pada 48 gambar ambigu.
- [Orientasi garis](target/v9-table-transfer/orientation.json) benar 782/864 dengan 286/288 gambar kosong dikenali. Respons benar pada garis dengan sinyal 18, 40 dan 72 masing-masing 112/192, 192/192 dan 192/192. Generator menggunakan kode sintetis table-transfer-control-0 hingga table-transfer-control-7, dua sesi per kode. Hanya piksel diteruskan ke detektor.
- [Kontrol visual](target/v9-table-transfer/compare_perception.txt) menggunakan nol pasangan peserta manusia. Menurut [protokol CEES](COGNITION-V9-CEES-LAB.md), C5 masih membutuhkan E7-11 dan E7-12 penuh, pilot manusia berizin dan pengujian kesetaraan dengan batas yang ditetapkan sebelumnya. C6 masih memerlukan evaluasi independen GWT, HOT dan PP pada lima tingkat. Tidak ada penetapan pengalaman subjektif.

Tes pustaka paralel dan berurutan masing-masing meluluskan 399 tes, tanpa kegagalan dan 14 dilewati. Uji 72 jam ditunda. Aplikasi aktif tidak diganti.

SHA-256 build F043A3176D3C3D34E350F6E47958FDBF3DC0B6AEF1B23B2E84625E35B898664E

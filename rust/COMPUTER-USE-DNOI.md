# Computer Use dan DNOI di Core Rust

## Menjalankan rangkaian lokal

Di kanal pribadi, coba perintah berikut tanpa memerlukan konfigurasi provider.

```text
simulasi desktop [{"kind":"observe"},{"kind":"wait_for","automationId":"saveButton","timeoutMs":1500}]
```

Perintah simulasi memeriksa format tanpa mengirim input atau mencari target. Untuk menjalankan rangkaian dengan persetujuan owner, ganti awalan dengan `jalankan desktop`. Jalur JSON ini melewati permintaan model untuk perencanaan dan pelaporan. Permintaan bahasa biasa tetap dapat memerlukan model. Laporan lokal hanya merangkum langkah dan kondisi. Gunakan tool langsung untuk melihat rincian hasil.

Gunakan satu array actions yang menyebut sasaran secara eksplisit. Contoh berikut hanya cocok bila ID tersebut benar di aplikasi yang sedang aktif.

```json
[
  {"kind":"wait_for","automationId":"saveButton","controlType":"Button","timeoutMs":1500},
  {"kind":"ground_click","automationId":"saveButton","controlType":"Button"},
  {"kind":"wait_for","name":"Saved","timeoutMs":3000}
]
```

- wait_for memeriksa satu elemen terlihat dengan nama atau ID persis dalam jendela aktif, atau judul jendela persis melalui window_title. Waktu per kondisi 100 sampai 8000 ms, baku 2000 ms. Batas gabungan wait dan wait_for 30 detik. Lease desktop tetap 30 detik termasuk biaya langkah lain.
- Elemen yang sudah ada saat pemeriksaan pertama memenuhi kondisi. Kecocokan tidak membuktikan perubahan disebabkan oleh tindakan atau data berhasil disimpan.
- ground_click mencari posisi dan memeriksa ulang hingga tiga putaran sebelum satu klik. Pergantian identitas target, fokus, posisi kursor oleh pengguna, atau target ambigu menghentikan proses. Identitas terdiri dari PID, nama, kelas, ID dan jenis kontrol. Aplikasi dapat menggunakan ulang atribut tersebut.
- Pengulangan urutan input yang identik pada pemanggilan tool berikutnya dalam giliran agen yang sama diblokir. Proteksi ini tidak mencakup permintaan baru, variasi argumen atau panggilan HTTP terpisah. Tidak ada rollback tindakan yang sudah terkirim.

## Cakupan evolusi

| Mekanisme | Bukti pada Computer Use |
| --- | --- |
| M1 | Catatan posisi kursor dan hasil kondisi foreground dengan cakupan spesifik. |
| M2 | Klasifikasi perubahan target, ambiguitas, izin dan batas waktu. Diagnosis kausal menyeluruh belum teruji. |
| M3 | Simulasi waktu otomatis saat idle, tanpa mengendalikan desktop. |
| M4 | Interval pemeriksaan ulang dipelajari dari riwayat lokal. |
| M5 | Riwayat tidak terikat model dan lapisan observasi agen mendeteksi pergantian model. Kelanjutan lintas model belum diuji di desktop. |
| M6 | UI Automation dan OCR tersedia. Penemuan sensor baru otomatis belum terbukti. |
| M7 | Penemuan jadwal pemeriksaan dan kompilasi skill terbatas pada interval. |
| M8 | Perbandingan jadwal alternatif dalam simulasi waktu. Rekonstruksi seluruh desktop belum tersedia. |

DNOI memakai hash kelas jendela dan selector. Kelas jendela yang sama dapat dipakai beberapa aplikasi. Tiga hasil cocok berturut-turut membuka adaptasi dari median hingga delapan sampel dalam 128 event terakhir. Interval dasar 25 ms berubah menjadi 12 sampai 100 ms. Pemeriksaan pertama tetap segera. Batas waktu yang terlewat memutus urutan sukses. Kesalahan sensor tidak dianggap bukti kegagalan tindakan. DNOI terus belajar dari pengamatan yang sah. Penghentian input tetap berlaku. Log Computer Use terpisah dapat berisi judul jendela dan label UI.

Jalankan rust/bench-computer-use.ps1 untuk mengukur pencarian elemen saja. Tes Rust cu_flow:: dan desktop_learning_is_scoped_persistent_and_revocable menguji perpindahan posisi, penolakan pengulangan, batas observasi dan pembelajaran.

## Lab desktop dan penalaran lokal

Core mengecek riwayat sekali per menit ketika tidak ada giliran aktif dalam registri. Pemeriksaan berhenti saat sesi dijeda atau DNOI dimatikan. Perintah `status lab desktop` juga mengevaluasi sampel baru. Simulator hanya menerima waktu, jumlah pemeriksaan dan sidik selector. Ia tidak mengeklik, mengetik, membuka jendela atau mengeksekusi kode hasil belajar.

- M3 menjalankan simulasi terisolasi atas paling banyak 16 selector dan 16 sampel sukses berurutan per selector. Waktu observasi adalah batas atas waktu kesiapan. Sampel lama tanpa jumlah pemeriksaan diperlakukan sebagai satu pemeriksaan.
- M7 membentuk kandidat interval dari sampel latih dan pilihan tetap. Sepertiga sampel terbaru dipisahkan untuk uji. Biaya simulasi menjumlahkan keterlambatan deteksi dalam ms dan penalti heuristik enam unit per pembacaan. Pemeriksaan yang langsung cocok tidak dipakai untuk mengklaim peningkatan.
- M8 menyimpan nomor sampel, biaya, jumlah pembacaan dan keterlambatan untuk kedua alternatif pada keputusan terakhir di evolution-live-v1.json. Ini bukan rekonstruksi isi layar.
- Kompilasi menjadi skill learned-desktop memerlukan minimal enam sampel, tiga sampel latih dan dua sampel uji yang butuh lebih dari satu pembacaan, perbaikan pada latihan, serta penghematan simulasi minimal 10 persen pada uji tanpa tambahan jeda lebih dari 10 ms per sampel uji yang dinilai. Skill hanya mengubah interval dan dapat dinonaktifkan. Timeout memutus bukti. Izin, tenggat dan aksi tetap mengikuti instruksi asli.

Penalaran lokal memilih alat sebelum memeriksa provider. Contoh yang dapat dipakai pada kanal pribadi:

- `diagnosis desktop dan suara dan dnoi` menggabungkan pemeriksaan beberapa modul dalam satu giliran.
- `lokal status desktop` meminta jalur lokal secara eksplisit. Permintaan yang tidak didukung dengan awalan ini tidak diteruskan ke LLM atau ditambahkan ke riwayat prompt. Alat data seperti Mata Dewa masih dapat mengakses feed eksternal.
- `nalar lokal hujan; jika hujan maka basah; jika basah maka licin; apakah licin?` memakai aturan dalam satu pesan. Pisahkan premis dengan titik koma. Gunakan `dan` untuk menggabungkan syarat dan `tidak` untuk negasi. Fakta bertentangan menghasilkan peringatan. Kesimpulan tidak memberi izin tindakan.
- `status reasoning` merangkum cakupan lokal. Tugas terbuka di luar cakupan masih menggunakan provider bila tersedia.

# Audit integrasi kognisi V5

Acuan lokal D:\Cognitif_Damar\Damar_Blueprint_Kesadaran_Ai_Native_V5.md, amendemen V5 bagian 1-9.
Paket damar-cognition di drive D masih memakai OFFLINE_MOCK. Pengujian paket itu terpisah dari bukti runtime.

| Bagian | Bukti yang tersedia | Batas |
| --- | --- | --- |
| 1-3 | Rust memasukkan snapshot sebelum giliran agen pribadi. Werkudara menerima hasil pemeriksaan alat setelah jawaban. | Sumber bukti masih satu proses. Belum ada daftar janji lengkap, saksi independen atau penilaian niat otomatis. |
| 4 | subtitle_verify memeriksa versi target dan selisih waktu SRT terhadap referensi, toleransi 100 ms. | Belum membuktikan pengaruh kausal afek lewat kontrol dan ablasi. |
| 5, 7 | timeline.cjs menguji perbedaan hasil dan laporan, jeda pengamatan dan pencabutan putusan dengan riwayat asli. | API review menerima bukti owner. Belum ada saksi eksternal untuk semua alat. |
| 6 | Berkas cognition-v5-paused di direktori data menghentikan pengamatan. | Jeda sesi agen terpisah dari sakelar pengamatan. Operasi eksternal yang terlanjur dikirim bisa tetap berjalan. |
| 8-9 | Pemeriksaan heuristik membandingkan klaim dengan keadaan sebelum jawaban. | Belum ada validasi audio, transfer risiko atau penelitian visual manusia. |

Gunakan status kognisi atau GET /api/cognition/v5 dengan kredensial pemilik.
Node menjalankan rust-observer.cjs dari root repo. Empat drive berubah berdasarkan hasil alat. Kebijakan mengurutkan alat pemeriksaan berdasarkan ambang drive dan kegagalan dari 24 giliran terakhir. Rute lokal eksplisit tetap didahulukan.
Data cognition-v5/runtime.json menyimpan 128 giliran terakhir dan penghitung kumulatif.
Pemeriksaan dibatasi 24.000 karakter dan 200 bagian teks. Riwayat menyimpan paling banyak 32 ringkasan alat per giliran.
Perintah lokal yang melewati agen tidak selalu dihitung.
Angka afek adalah indikator perangkat lunak. Keberhasilan pemeriksaan alat tidak menjamin tugas selesai.

Uji dari root dengan node --test apps/desktop/src/core-host/cognition-v5/timeline.test.cjs
dan dari rust dengan cargo test -p damar-core --lib cognition_v5::.

## Kontrol dan pengukuran

Kedua endpoint POST di bawah memerlukan Bearer owner. Kirim JSON dengan bidang op.

* /api/cognition/v5/session menerima status, pause, object (reason), review (epoch saat ini dan acknowledged bernilai true), resume (epoch sesudah review). Keberatan baru membatalkan review. Epoch lama tidak dapat melanjutkan giliran. Berlaku untuk chat agen, bukan layanan terjadwal, MCP terpisah atau proses OS. Hanya owner dapat melanjutkan. Daftar keberatan berlaku untuk satu siklus jeda.
* /api/cognition/v5/review menerima record dengan id unik, claim, truth, events dan gap eksplisit. Gunakan evidence dengan id dan klaim sama untuk uji ulang yang diterima sebelum klaim namun terlihat setelah putusan awal. Waktu berupa milidetik Unix. importedVerdict hanya untuk mengimpor penilaian lama yang dibuat di luar sistem. list mengembalikan ringkasan terbaru dan putusan yang digantikan. Batas 256 rekam. Bukti masukan berasal dari owner.
* Endpoint review juga menerima probe dengan id unik, kind dan rows seperti di timeline.test.cjs. attention membandingkan satu kesempatan putar ulang dengan strategi ambiguitas. source memisahkan rencana, simulasi dan tindakan. transfer memeriksa versi serta cakupan. visual menghitung kesesuaian laporan dan tindakan terhadap keadaan sebelumnya. Hanya pengukuran data terstruktur. Belum membaca aktivasi internal model, memutar audio atau menjalankan percobaan manusia.
* witness.cjs membaca dua SRT secara terpisah dari pemeriksa Rust. Keduanya harus sepakat pada hash, selisih maksimum dan hasil. Keduanya masih berada di mesin dan akun yang sama.

## Persepsi dan bukti panggilan

Gunakan jalur relatif workspace dengan perintah chat berikut.

- `baca gambar bukti.png` untuk OCR Windows pada PNG, JPEG atau BMP. Hasil dibatasi 480 karakter. Ketajaman semantik dan pemahaman adegan belum diukur.
- `transkrip audio rekaman.wav` untuk bahasa Indonesia dan `transkrip audio en rekaman.wav` untuk bahasa Inggris. Whisper lokal menerima WAV PCM16 mono 16 kHz hingga 60 detik. Tidak membuka kamera atau mikrofon.
- Agen dapat memilih `perceive_file` dengan expected_sha256. Semua masukan dibatasi 16 MB. Salinan sementara dihapus setelah pengukuran normal. Percakapan dapat menyimpan teks yang dihasilkan.
- Python 3.12, Pillow, paket winrt Windows.Media.Ocr, Graphics.Imaging, Storage, Storage.Streams, Globalization, Foundation dan Foundation.Collections versi 3.2.1, serta whisper.cpp dan model lokal diperlukan. Tes Python memakai DAMAR_TEST_SPEECH yang menunjuk sampel samples/jfk.wav dari ggml-org/whisper.cpp. Sampel tidak dibundel.

Selama V5 aktif, proses Node mencatat kejadian sebelum dan sesudah pemanggilan dispatcher alat agen serta alat khusus MCP dalam cognition-v5/dispatch/events.jsonl. Rotasi sekitar 2 MB dan satu arsip. Rekaman tidak memuat argumen, jalur, jawaban atau transkrip. Panggilan langsung di luar dispatcher dan penolakan sebelum dispatch tidak tercakup. Pencatat berbagi akun dan mesin dengan core. Bukti dispatch_only hanya menunjukkan sinyal dari core. Untuk berkas lokal yang didukung dengan digest, Node membaca ulang sampai 64 MB. Beda digest menggagalkan hasil. Kesesuaian byte tidak mengesahkan isi, pengiriman atau perubahan pada layanan eksternal.

Pada setiap giliran audio pribadi, kebijakan membandingkan keputusan dekode kedua dengan dan tanpa kontribusi FRUSTRASI dan KHAWATIR. Kegagalan alat sebelumnya, dorongan epistemik tinggi dan kualitas audio buruk tetap dapat memicu pemeriksaan tanpa afek. Pengujian paired_affect_ablation mengulangi tiga kondisi empat kali, mengukur aturan deterministik tanpa mengubah pengguna atau model. Pengujian terpisah menjalankan dua lebar pencarian Whisper pada ucapan sama. Kesesuaian dua transkrip dari model yang sama tidak membuktikan akurasi umum.

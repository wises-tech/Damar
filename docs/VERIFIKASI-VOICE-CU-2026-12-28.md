# Verifikasi suara dan Computer Use Damar

28 Desember 2026 · Windows · Session 1

## Apa yang berubah

Panggilan memeriksa apakah ucapan diarahkan ke Damar. Setelah wake, pembanding suara menyimpan acuan pemanggil di memori selama panggilan. Dua tepukan memakai ucapan pertama yang jelas sebagai acuan. Bila model tidak tersedia, pemanggil dapat menyebut nama lengkap Damar atau memakai tombol mikrofon. Filter ini membantu mengurangi salah dengar dan tidak membuktikan identitas pemilik.

Pemeriksaan menggunakan [segmentasi pyannote](https://huggingface.co/pyannote/segmentation-3.0) dan [pengenalan pembicara sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/speaker-identification/) di layanan suara lokal. Suara tumpang tindih yang terdeteksi ditolak. Damar belum bisa memisahkan semua ucapan yang bertumpuk.

Perintah suara memiliki ID dan masa berlaku delapan detik sejak rekaman selesai. Kandidat wake yang melewati lima detik dibuang. Pindah ruang, mematikan mikrofon, menutup panggilan atau perintah baru membatalkan pekerjaan suara yang masih menunggu. Damar memeriksa masa berlaku lagi sebelum tindakan dan pada tiap langkah input desktop. Pembatalan tidak mengembalikan efek yang sudah terjadi. Navigasi yang sudah dikirim bisa selesai dimuat setelah kedaluwarsa.

Kontrol browser memakai perintah langsung di WebView Damar. Contohnya “buka browser”, “scroll ke bawah”, “cari kucing di YouTube”, “putar video”, “putar lagu … di YouTube”, “skip iklan”, dan “batalkan perintah”. Skip hanya menekan tombol lewati yang tersedia saat iklan tampil. Damar memeriksa gerakan waktu media sebelum menyatakan pemutaran berhasil.

Ucapan singkat memakai ringkasan akhir. Isi lengkap tetap tersedia di Presence. Saat interupsi, rekaman membawa hingga 500 ms awal ucapan ke giliran berikutnya. Catatan rutin Werkudara tetap di pemeriksaan internal. Koreksi muncul untuk konflik yang terdeteksi. Pemeriksaan ini belum mencakup semua kemungkinan klaim salah.

## Bukti dan batas pengukuran

- 144 pengujian JavaScript lulus. Termasuk menjaga Mata Dewa ketika jawaban terlambat, membatalkan ID lama, menyela TTS dengan membawa awal ucapan, klik mikrofon tanpa suara, dan klik simulasi tombol skip.
- 18 pengujian Rust terarah lulus. Dua pengujian tambahan menjalankan Whisper lokal termasuk delapan ucapan sintetis dan satu WAV hening. Sampel hening mengembalikan teks kosong. Pada komputer yang sedang kompilasi, satu transkripsi memerlukan 8,52 detik. Dalam penggunaan langsung perintah selambat ini dapat ditolak.
- Dua pengujian Python lulus. Pada 38 campuran sintetis, 33 terdeteksi bertumpuk. Lima lolos. Pengujian dengan delapan suara sintetis dan derau menerima 19 dari 24 pasangan pemanggil yang sama dan menolak 164 dari 168 pasangan pembicara berbeda. Angka ini merupakan pengujian pengembangan pada sampel kecil.
- Kalimat “Tolong audit diri kamu sendiri” terbaca persis pada 3 dari 8 sampel berderau sebelum kosakata audit ditambahkan dan 6 dari 8 sesudahnya. Dua keluaran berulang ditolak oleh pemeriksa transkrip. Audit mandiri yang dikenali memeriksa layanan dan skenario lokal tanpa memerlukan giliran model. Penyebab kegagalan percakapan lama tidak dapat dipastikan dari catatan yang ada.
- Log lama tidak memiliki pasangan transkrip dan skor wake. Pada build ini, periksa entri `wake-candidate` di `%APPDATA%\Damar\presence-bridge.log`. Diagnostik lokal mencatat cuplikan sampai 90 karakter, skor, alasan, ruang, dan waktu pemrosesan. Entri `wake-slap` mencatat jeda dan puncak tepukan. Tidak ada rekaman mikrofon atau vektor pembicara dalam catatan ini. Cuplikan dapat mengandung percakapan pribadi.
- Uji fisik yang masih terbuka mencakup suara pemilik dan anggota keluarga di ruangan yang sebenarnya, akustik mikrofon saat TTS, dan tombol skip iklan nyata. Mikrofon dan jendela kerja pemilik tidak digunakan untuk pengujian.

## Mengulang pemeriksaan

Gunakan `scripts/setup-speaker.ps1` sesudah pemasangan mesin suara lokal. Model berada di `data/voice/models` dan diverifikasi dengan SHA-256. Jalankan dari akar repositori.

```powershell
node --test scripts/check-presence-voice.cjs tests/voice/presenceWake.test.cjs
data/voice/pyenv/Scripts/python.exe scripts/check-speaker.py
cargo +stable-x86_64-pc-windows-msvc test --locked --manifest-path rust/Cargo.toml -p damar-core --lib -- voice_turn:: local_reason:: wake_stt:: agent_reasoning:: --test-threads=1
```

Mode `damar.exe --check-voice-session <direktori-wav>` memakai jendela tersembunyi, direktori profil sementara, dan WAV mono 16 kHz bernama `wake0.wav` hingga `wake11.wav`. Tambahkan `--youtube` untuk memeriksa halaman hasil dan pemutaran video uji tanpa suara. Laporan tersimpan di `%TEMP%\Damar-check-<pid>-<waktu>\report.json`. Pemeriksaan ini tidak mengaktifkan mikrofon fisik.

## Pengujian rilis di Session 1

Proses uji 23284 menjalankan aplikasi Tauri tersembunyi dengan profil sementara. Layanan suara lokal uji menggunakan port 18158. Tidak ada rekaman mikrofon pengguna. Angka waktu browser dimulai setelah transkripsi. Waktu navigasi tidak mencakup pemuatan halaman.

| Pemeriksaan | Bukti |
| --- | --- |
| Panggilan sintetis | Dam −0,594 dan verifikasi Inggris “Dam”, Damar −0,283, Halo Damar −0,241, Mar −0,529, Halo Dam −0,666. Kelima panggilan diterima. Dua impuls dalam detektor tepuk juga diterima. |
| Penolakan | “Kamar” −0,085, “Damar tadi kesini” −0,094, “Kita makan apa malam ini” −0,061 dan transkrip “Mermakan dulu” −0,175 ditolak. Skor menunjukkan rata-rata log probabilitas Whisper. Skor tinggi saja tidak memastikan ucapan ditujukan ke Damar. |
| Perintah sambung | “Damar Buka Browser” dan “Damar tolong audit diri kamu sendiri” diterima. “Skip iklan” di luar panggilan tanpa kata panggil tidak membangunkan Damar. |
| Mata Dewa | Handler asli menerima keluaran scroll dari browser. Elemen iframe pengganti tetap sama dan ruang aktif tetap matadewa. Ini simulasi halaman, tanpa memindahkan peta yang sedang dipakai pemilik. |
| YouTube | Navigasi pencarian dimulai dalam 313 ms. Halaman termuat dengan empat hasil. Scroll bergerak dari 0 ke 552 dalam 73 ms. Perintah putar menggerakkan waktu video tanpa suara dalam 2.338 ms. |
| Skip iklan | Halaman nyata tidak menampilkan tombol skip. Pemeriksaan mengembalikan NO_SKIP_BUTTON dalam 38 ms. Tombol simulasi di WebView2 diklik satu kali dalam 6,9 ms. |
| Kedaluwarsa | Trigger berusia 30 detik menghasilkan VOICE_STALE tanpa membuka tab. Tes terpisah mencakup pembatalan sebelum dan sesudah penerimaan serta balasan lama yang tiba sesudah turn baru. |
| Sapaan, ucapan kosong, TTS | “Halo Dam” menghasilkan “Ya, saya dengar.” tanpa riwayat atau catatan. Transkrip kosong ditolak. Teks berisi 60 judul menjadi “Ada tiga hasil di YouTube.” Sintesis lokal menghasilkan WAV. |
| Barge-in | Detektor menolak lonjakan 30 ms, aktif setelah tambahan 130 ms. Uji handler memastikan TTS dihentikan dan bingkai awal ucapan diteruskan tanpa wake ulang. |
| Audit dan Werkudara | Tes lokal mencakup audit tanpa penyedia, penolakan instruksi negatif, klaim berhasil yang tidak didukung, dan ketidaksesuaian organ. Sapaan biasa pada proses uji tidak mengandung catatan. |

Build berada di `D:\CargoTarget\damar\release\damar.exe` dengan SHA-256 `51FA336E8733F764BAD7F4ABADDB4EC402B103824CDF56A05AB1A8833109C629`. Salinan sebelumnya ada di `D:\CargoTarget\damar\release\damar.exe.before-voice-cu-20261228-012900.bak`. Proses utama 66744 dibiarkan berjalan agar GUI pemilik tidak terputus. Perubahan biner dan layanan baru berlaku untuk penggunaan biasa setelah proses utama beserta layanan suara dimulai ulang.

Pemeriksaan ulang langsung dari lokasi instalasi memakai proses 10360 di Session 1. Hasil pengenalan 12 WAV sama dengan proses uji rilis. Browser daring diuji pada proses 23284 saja. [Bukti dari kedua proses](./voice-cu-session1-2026-12-28.json).

## Koreksi setelah uji mikrofon pemilik

GUI utama dimulai ulang pukul 01.33 dan kembali dimuat pukul 01.37 waktu komputer untuk menerapkan perubahan pada skrip Presence. Proses 70580 berjalan di Session 1 tanpa hak administrator. Proses utama menghidangkan skrip yang sudah diperbarui. Layanan suara menolak WAV hening dan sesi input mikrofon terhubung ke WebView2 milik Damar.

Log awal merekam satu panggilan “Damar” yang diterima dengan skor transkripsi −0,143. Saat itu skor kesamaan suara per giliran belum dicatat. Angka ini tidak menunjukkan seberapa mirip suara pengguna dengan suara pada rekaman awal.

Versi sebelumnya mempertahankan satu kata sebagai acuan selama seluruh panggilan. Sesudah koreksi, acuan tersebut bersifat sementara. Selama 15 detik pertama, Damar memberi kelonggaran untuk perintah jelas yang memenuhi syarat. Kalimat perintah pertama yang lolos dan cukup panjang menjadi acuan berikutnya. Pengguna bisa memulai ulang pengenalan suara dengan mengucapkan “Damar” diikuti perintah dalam satu kalimat. Perintah yang ditolak tidak diputar ulang. Entri `speaker-check` mencatat skor kesamaan, ambang dan keputusan. Entri ini tidak menyimpan cuplikan audio atau vektor pembicara.

Pengujian ulang menggunakan skrip yang disajikan oleh GUI utama, layanan pembicara lokal, delapan suara sintetis dan skor transkripsi simulasi −0,25. Pengujian ini mengukur penyaringan pembicara secara terpisah dari kemampuan transkripsi.

| Kondisi | Hasil |
| --- | --- |
| Ucapan pertama dari pembicara sama yang diterima | Naik dari 19/24 menjadi 22/24 |
| Ucapan pertama pembicara lain yang keliru diterima | Naik dari 4/168 menjadi 9/168 |
| Giliran lanjutan setelah kalimat pertama | 15/16 dari suara sama diterima, 110/112 dari suara berbeda ditolak |
| Pemulihan dari acuan salah menggunakan “Damar” dan perintah jelas | 56/56 pasangan uji berhasil melanjutkan percakapan |

Suara keluarga di ruangan pengguna belum terukur. Perintah dengan penyebutan nama lengkap bisa memulai acuan baru untuk pembicara mana pun. Fitur ini bukan autentikasi pemilik. Sebanyak 146 uji JavaScript lulus setelah koreksi.

## Pemeriksaan per giliran pukul 01.46 WIB

Pencatat GUI sebelumnya menggabungkan kejadian dengan aksi dan tujuan yang sama selama 60 detik. Akibatnya sebagian pemeriksaan yang berhasil tidak bisa direkonstruksi dari log lama. Kegagalan yang mencapai pencatat juga dikirim ke `logs/core.log`. Penyaringan awal seperti ucapan bertumpuk atau transkrip kosong sebelumnya bisa berhenti sebelum pencatatan.

Build pukul 01.46 memisahkan setiap `wake-candidate`, `wake-slap` dan `speaker-check` di `presence-bridge.log`. Untuk menafsirkan satu giliran dalam panggilan, periksa `reason` bersama isi `detail`.

| Keputusan | Cara membaca |
| --- | --- |
| `accepted` atau `OTHER_SPEAKER` dengan ambang | Bandingkan kemiripan dengan ambang giliran itu. Log membulatkan skor ke tiga desimal setelah pengambilan keputusan. |
| `new-wake` | Pengguna memanggil ulang. Skor terhadap acuan sebelumnya hanya informasi, ambang kosong. |
| `reference: not-compared` | Giliran berhenti sebelum perbandingan. Lihat alasan, misalnya `MIXED_SPEAKERS` atau `EMPTY_TRANSCRIPT`. |
| `similarity: null` | Tidak ada skor yang bisa dihitung. Skor 0 berarti perbandingan benar-benar dilakukan. |

Uji terisolasi memakai skrip dari GUI aktif dan fungsi pencatatan Rust dengan direktori sementara. Empat giliran simulasi dalam satu detik menghasilkan empat baris, dua di antaranya juga masuk ke log kegagalan. Seluruh 147 uji JavaScript dan 20 uji Rust untuk aplikasi desktop lulus. Hasil delapan suara sintetis sama sebelum dan sesudah pembaruan pencatat. Ambang dan aturan pengenalan suara tetap.


# Audit Damar dan pengenalan suara

27 Desember 2026 · Windows · Tauri · Rust · Whisper lokal multilingual small

## Kesimpulan

Pada delapan kalimat uji yang volumenya turun di tengah ucapan, Damar sebelumnya hanya menyimpan 560–780 milidetik audio. Tidak satu pun kalimat terbaca lengkap. Sesudah perbaikan, kedelapan kalimat terbaca lengkap. Perubahan terbesar terjadi sebelum audio masuk ke Whisper. Model tetap sama.

Pengujian menggunakan ucapan sintetis Supertonic bahasa Indonesia. Hasil ini belum mengukur akurasi suara pemilik, jarak mikrofon fisik, aksen, percakapan campuran bahasa, atau kebisingan ruangan yang sesungguhnya.

## Temuan dan tindakan

| Prioritas | Bukti | Perbaikan |
| --- | --- | --- |
| Tinggi | Satu puncak suara keras menyebabkan pemotong hening menyisakan 400 ms dari 3 detik ucapan pada uji sinyal. | Ambang akhir ucapan mengikuti derau ruangan. Pemotongan awal dan akhir mempertahankan kata pelan. Penguatan dibatasi hingga 12 kali setelah deteksi ucapan. |
| Tinggi | Pemanggilan beserta perintah bisa terbelah pada jeda 460 ms atau batas 4,2 detik. | Pemanggilan dan perintah sekarang memakai batas 22 detik dan jeda awal 1,18 detik. Konsekuensinya, respons terhadap panggilan singkat bisa lebih lambat sekitar 720 ms. |
| Tinggi | Derau acak menghasilkan kalimat. Rekaman pendek juga pernah menghasilkan salinan daftar kosakata dengan tingkat keyakinan tinggi. | Rust menyaring keheningan dan derau stabil. Antarmuka menolak skor rendah, tiruan petunjuk kosakata, anotasi tanpa ucapan dan pengulangan sebelum mengirim perintah. |
| Tinggi | Kalimat yang selesai ditranskripsi sesudah pengguna membatalkan sesi masih bisa dikirim. | Hasil dan percobaan ulang diperiksa terhadap sesi yang masih aktif. |
| Sedang | Jembatan Tauri menghilangkan petunjuk kosakata, sedangkan jembatan web meneruskannya. | Kedua jalur meneruskan petunjuk yang dipilih. Klip pemanggilan mulai 2 detik memakai kosakata percakapan. |
| Sedang | Setelah dengung, skor tanpa ucapan pada server mencapai 0,896 untuk “Halo Damar”, lalu 0,114 saat rekaman identik diulang. Urutan kedua dengan kalimat berbeda mengulangi pola ini. | Jalur server lokal mengembalikan nilai kosong untuk skor yang tidak dapat diandalkan. Skor token tetap dipakai. Jalur CLI tetap mempertahankan skor tanpa ucapan jika tersedia. |
| Sedang | Dengung konstan saat mikrofon dibuka bisa dianggap satu kalimat selama 22 detik. | Detektor mempelajari derau rendah yang stabil selama 600 ms. Tes mencakup ucapan sesudah dengung dan kembalinya dengung sesudah ucapan. |

## Uji audio

Delapan kalimat yang sama diputar lewat simulasi masukan Web Audio mono 48 kHz dengan blok 2.048 sampel. Kode produksi mengubahnya menjadi WAV PCM16 mono 16 kHz. Pengujian Rust menjalankan Whisper lokal pada WAV tersebut. Pencocokan mengabaikan kapitalisasi, tanda baca dan penulisan angka 8 sebagai “delapan”.

| Kondisi | Sebelum | Sesudah |
| --- | --- | --- |
| Volume normal | Tidak dihitung untuk perbandingan | 8 dari 8 cocok |
| Amplitudo 6,5% dari awal | 0 dari 8 terdeteksi | 8 dari 8 cocok |
| Amplitudo turun menjadi 6,5% setelah 750 ms | 0 dari 8 cocok | 8 dari 8 cocok |
| Hening, dengung 50 Hz, derau acak | Uji mentah Whisper menghasilkan teks untuk derau | 3 dari 3 menghasilkan teks kosong |

Contoh perubahan pada penurunan volume

| Target | Sebelum | Sesudah |
| --- | --- | --- |
| Jangan hapus file itu | Jangan hapus. | Jangan hapus file itu. |
| Apa yang sedang kamu kerjakan | Apa yang sedap? | Apa yang sedang kamu kerjakan? |
| Tolong cek jadwal rapat saya besok pagi | Dalang jadinya, | Tolong cek jadwal rapat saya besok pagi. |

Lima kalimat lain menguji pengaturan suara, suhu Semarang, pencarian laporan keuangan, pengingat pukul delapan dan peta Jakarta. Sampel uji tidak dikirim ke penyedia eksternal. Ketepatan pada 24 variasi dari delapan kalimat ini tidak dapat digeneralisasikan menjadi tingkat akurasi pengguna.

## Pemeriksaan proyek

- `npm test` lulus dengan 10 tes baru untuk suara dan 180 tes Rust. Keempat tes Rust yang biasanya dilewati juga lulus saat dijalankan terpisah, mencakup pengukuran audit, media, transkripsi Indonesia, dan metadata Whisper.
- 136 tes Node lulus dalam pemeriksaan tambahan, termasuk 10 tes di atas. Cakupan mencakup voice, Presence, kognisi dan kueri Mata Dewa. Tes CLI yang dapat membuka mikrofon fisik dikecualikan. Dependensi Node untuk tes lama dipasang di direktori sementara. Ekspektasi lama pada `voiceMaleTts.test.js` diselaraskan dengan preset M2 yang digunakan produk. Preset pengguna tetap sama.
- Pemeriksaan sintaks terpisah berhasil untuk 1.454 berkas JavaScript dan 29 Python di `src`, `scripts`, `apps/desktop/src`, `apps/desktop/scripts` dan `rust`, di luar direktori vendor, dist dan node_modules. Pemeriksaan standar berbasis Git hanya melihat 15 berkas JavaScript dan empat Python. Banyak berkas proyek belum dilacak Git, termasuk jembatan Tauri. Pastikan berkas sumber terkait ikut saat memindahkan build ke mesin lain.
- Registri audit internal mencatat 157 skenario. Sebanyak 119 dijalankan dan lulus, enam membawa bukti pengujian terdahulu, 20 berstatus BELUM dan 12 UNSUPPORTED. Kesenjangan meliputi pengujian manusia, pemasangan pada profil bersih, perpindahan sesi dan perangkat, platform lain, editor media serta beban perangkat keras. Hasil ini tidak membuktikan seluruh fitur sudah berfungsi pada semua sistem.
- Build Windows MSVC berhasil dengan 11 peringatan pada core dan 15 pada shell, terutama kode yang belum digunakan. Graphify melaporkan 34 berkas tanpa simpul, 12 berkas SQL tanpa parser, dan ekstraksi parsial `proof.js`. Berkas tersebut lolos pemeriksaan sintaks Node.

## Verifikasi pemasangan

Setelah mulai ulang, layanan lokal pada port 29623 melaporkan READY. Mikrofon terdaftar, STT dan TTS siap. Uji langsung `/api/voice/stt` menghasilkan tiga kalimat yang sesuai dan satu teks kosong untuk dengung. Waktu transkripsi tiga kalimat berkisar 1.455–1.750 ms, di luar waktu menunggu akhir ucapan. Uji ini hanya memanggil transkripsi dan tidak menjalankan isi perintah.

Windows Core Audio menunjukkan satu perangkat masukan, level 52,9%, mikrofon tidak dibisukan, dan sesi masukan aktif milik proses WebView2 Damar. Pemeriksaan hanya membaca status perangkat dan proses. Saya tidak merekam suara dari mikrofon atau mengubah level Windows. Salinan aplikasi sebelumnya tersimpan di `D:\CargoTarget\damar\release\damar.exe.before-voice-20261227-202913.bak`. Salinan itu hanya mencakup berkas executable. Antarmuka dibaca langsung dari direktori proyek.

Nilai `micSessionCaptureProven` dan `wake.captureProven` pada API Rust masih selalu `false` di kode. Status API ini belum membuktikan apakah mikrofon benar-benar mengirim audio. Pemeriksaan pada antarmuka memakai status tersendiri. Pengujian lanjutan yang paling bernilai adalah membandingkan ucapan pemilik dengan hasil dikte pada jarak dan volume normal, termasuk kata negasi dan jeda di tengah kalimat.

## Pemeriksaan regresi tanpa mikrofon

Jalankan dari direktori proyek dengan Node dan toolchain Rust MSVC.

```powershell
node --test scripts/check-presence-voice.cjs tests/voice/presenceWake.test.cjs
$env:DAMAR_CARGO_TOOLCHAIN = 'stable-x86_64-pc-windows-msvc'
npm test
```

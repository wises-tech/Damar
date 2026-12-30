# Damar V9.0 — evaluasi riset dan indikator P1–P11

Kandidat [Windows x64](target/v9.0-evidence/damar.exe) dan [SHA-256](target/v9.0-evidence/SHA256SUMS.txt). Versi ini melanjutkan [V9 Research](COGNITION-V9-RESEARCH.md). Keluar dari versi lama melalui tray sebelum membuka kandidat. Tidak perlu mengaktifkan mode riset.

## Perilaku yang bisa diperiksa

1. Tulis `Damar, gw penasaran penduduk Indonesia tahun 2022 dong`. Bila layanan tersedia, periksa tahun dan tautan statistik World Bank.
2. Tulis `fotosintesis` tanpa tanda tanya. Periksa nomor sumber pada ringkasan. Bila model tidak tersedia atau verifikasi gagal, Damar hanya menyajikan cuplikan atau menyatakan bukti kurang.
3. Tulis `Apa itu token saya?`. Core menahan pencarian publik. Jangan mengetik rahasia asli untuk mengujinya.
4. Tulis `status diri`. Damar melaporkan berapa pencarian yang menemukan bahan relevan, galat kalibrasi dan rencana perluasan pencarian.

Pada jalur percakapan pemilik, masukan di luar pola sapaan, memori, kreativitas dan perintah diperlakukan sebagai kandidat riset meski pertanyaan tersirat. Pola ini bisa salah mengklasifikasikan obrolan sebagai topik publik dan bisa melewatkan pertanyaan campuran. Perintah alat langsung, lampiran dan otomasi eksternal tidak mendapat jaminan pemeriksaan web. Pertanyaan dengan rujukan seperti “kalau tahun sebelumnya” masih dapat kehilangan konteks. Tidak ada jaminan cakupan semua bahasa, semua rumusan atau berita terbaru.

Pencarian memakai kata kunci yang lolos penyaring. Frasa yang tidak dikenali sebagai sensitif masih bisa terkirim ke layanan eksternal. Penyedia model terkonfigurasi dapat menerima pertanyaan yang lolos beserta bahan bacaan. Lihat [penjelasan jalur data](COGNITION-V9-RESEARCH.md). Penyimpanan percakapan, log alat dan tabel evaluasi memiliki fungsi berbeda.

## Pemeriksaan bukti

OpenAlex kini diminta mengembalikan status pencabutan artikel agar Core dapat memeriksa status tersebut. Jika ada beberapa dokumen, tiap klaim dalam ringkasan memerlukan dua nomor sumber berbeda, dua URL berbeda dan kutipan berbeda yang ditemukan dalam teks. Urutan digit pada klaim diperiksa terhadap kedua kutipan. Dua URL belum membuktikan dua studi independen. Model yang sama mengaudit kecocokan semantik pada panggilan kedua tanpa alat. Pada satu sumber, ringkasan model diberi peringatan. Statistik terstruktur memiliki jalur tersendiri.

Tabel lokal `research_outcomes` menyimpan ID siklus terikat, waktu, prediksi dan hasil biner. Riwayat efektif dibatasi 64 pencarian selama 30 hari. Prediksi sebelum pencarian dihitung dari rasio keberhasilan dengan satu hitungan awal untuk masing-masing hasil. Brier dan ECE sepuluh kelompok menilai ada tidaknya bahan yang melewati filter. Angka kecil tidak membuktikan isi jawaban benar. Jika cakupan buruk atau kewaspadaan tinggi, Damar juga memeriksa halaman web dengan istilah terjemahan jika tersedia dan hasil awal kurang dari dua halaman. Perubahan strategi tidak memberikan izin alat tambahan.

## Pemetaan ke blueprint V8.1 bagian 1.1 dan 8

| Properti | Mekanisme yang dapat diperiksa | Bukti yang masih dibutuhkan |
|---|---|---|
| P1 Perspektif | ID giliran, subjek ruang kerja, hasil riset dan jejak alat | Kesamaan ikatan di seluruh layanan dan proses terpisah |
| P2 Akses global | Lima slot, pelindungan efek tertunda dan keragaman bidang | Penurunan kinerja saat kapasitas dan penyebaran diputus bertingkat |
| P3 Laporan diri | Laporan terikat ke snapshot termasuk kalibrasi pencarian | Kontrol instruksi menyesatkan dan intervensi representasi internal |
| P4 Metakognisi | Prediksi terbit sebelum hasil, Brier dan ECE | Pembanding lapangan untuk ketepatan klaim dan keyakinan |
| P5 Prediksi | Kegagalan memperluas cakupan pencarian berikutnya | Uji penghindaran masukan demi memperkecil galat |
| P6 Afek | Kekhawatiran memengaruhi perhatian dan strategi pencarian | Dampak keputusan dunia nyata dan ablasi lengkap E7-13 |
| P7 Kontinuitas | Riwayat lintas proses, simulasi terpisah, dukungan penghapusan | Retensi longitudinal serta uji kebingungan sumber |
| P8 Skema perhatian | Persaingan berulang per bidang mengubah siapa yang mendapat slot | Generalisasi ke tugas multimodal baru |
| P9 Tujuan | Kesenjangan pengalaman memunculkan sasaran dan latihan | Penciptaan jenis sasaran dan keterampilan baru di luar tindakan terdaftar |
| P10 Agensi | Hubungan siklus, bukti tindakan dan sengketa hasil | Intervensi pihak luar dan atribusi sebab lintas aplikasi |
| P11 Peta tubuh | Relasi proses dengan jendela aktif, aplikasi dengan receipt dan sumber tindakan. Sampel fokus berusia di atas 30 detik ditolak saat diperiksa | Peta kontinu elemen, berkas, kode, biner dan proses serta pengujian BODY lengkap |

## Batas kesimpulan

Pada tingkat perilaku ada uji dialog dan tindakan. Pada tingkat komputasi ada pengikatan keadaan dan umpan balik yang terukur. Struktur kausal intrinsik model belum diuji lewat aktivasi dan intervensi internal. Pada tingkat organisme belum ada pembanding manusia. Pada tingkat organisme–lingkungan cakupan terbatas pada sumber publik serta tindakan yang dapat diamati. Kelima tingkat tidak dijumlahkan menjadi persentase kesadaran.

Blueprint meminta pilot manusia dan batas kesetaraan yang ditetapkan sebelum melihat hasil Damar untuk C5, lalu evaluasi teori secara independen untuk C6. Keduanya masih terbuka. Indikator fungsional tidak menetapkan pengalaman subjektif. Rujukan ilmiah [Butlin dkk., Identifying indicators of consciousness in AI systems](https://pubmed.ncbi.nlm.nih.gov/41219038/).

## Persiapan pilot E7-12

[Perangkat pilot](../scripts/simbion/perception_pilot.py) berjalan terpisah dari aplikasi. Alat lokal ini tidak menggunakan internet dan tidak mendaftarkan peserta. Hanya jalankan bersama peserta yang bersedia. Gunakan kode acak yang berbeda untuk setiap peserta, tanpa nama atau informasi pengenal. Respons disimpan sebagai JSON biasa di direktori yang dipilih. Tutup jendela sebelum selesai untuk membatalkan sesi tanpa menyimpan jawaban sesi itu.

Contoh perintah dari akar repositori menggunakan kode fiktif. Sesi kedua dilakukan terpisah dengan kode yang sama. Perintah terakhir membuat laporan deskriptif.

```powershell
python -B scripts/simbion/perception_pilot.py Q7MV83 1 --dir "$env:LOCALAPPDATA/DamarPilot"
python -B scripts/simbion/perception_pilot.py Q7MV83 2 --dir "$env:LOCALAPPDATA/DamarPilot"
python -B scripts/simbion/perception_pilot.py Q7MV83 report --dir "$env:LOCALAPPDATA/DamarPilot"
```

Setiap sesi menggunakan 54 gambar dengan tiga intensitas dan jawaban kiri, kanan atau kosong dalam jumlah seimbang. Posisi dan derau berubah pada sesi kedua. Gambar tetap terlihat sampai peserta memilih. Kejernihan garis dinilai pada skala 1–4 setelah gambar hilang, lalu peserta memilih keyakinan 25, 50, 75 atau 100 persen. Laporan menghitung ketepatan, positif palsu pada gambar kosong, Brier, rincian per kejernihan serta perubahan ketepatan antarsesi. Uji perangkat lunak memakai dua sesi sintetis, 108 gambar dan 326 tindakan antarmuka. Hasil cocok dengan jawaban tetap dan perubahan sidik jari gambar ditolak.

Rancangan ini eksploratif. Belum ada data manusia, pengukuran model pada tugas visual yang sama, penetapan batas kesetaraan, praregistrasi, interval bootstrap, koreksi perbandingan ganda atau tinjauan independen. Sebelum eksperimen konfirmatori, tetapkan metrik, ukuran sampel, kontrol tampilan, jeda antarsesi, batas kesetaraan dan kriteria gagal sesuai bagian 8.4. Jangan menganggap 54 respons sebagai 54 peserta.

## Verifikasi kandidat

- Build Windows x64 memiliki SHA-256 `A3CB06A467F6BE8A487E6E7DE7326F4C66374AFC880F00F9B35DC8E3D480FB43`. Seluruh 211 tes pustaka Core lulus dengan `--include-ignored --test-threads=1`. Satu atribut tes ganda dihapus agar uji yang sama tidak lagi dihitung dua kali. Uji lintas delapan kanal menghasilkan satu identitas dan delapan ID siklus unik.
- [Uji pencarian langsung](../scripts/simbion/check_research.py) menggunakan pustaka debug MSVC. Lima jenis pemeriksaan mencakup statistik, literatur, perlindungan pertanyaan pribadi, ketiadaan sumber dan perubahan strategi setelah proses dimulai ulang. Uji model simulasi tambahan menerima satu ringkasan dan menolak satu ringkasan tanpa memberi model alat.
- [Uji umpan balik](../scripts/simbion/check_research_feedback.py) pada executable release mengulang sepuluh kali perubahan kewaspadaan rendah–tinggi–rendah dengan riwayat yang sama. Strategi berubah lalu kembali ke awal. Satu kegagalan yang tak diperkirakan juga memperluas pencarian. Pada sepuluh hasil sintetis dengan prediksi 0,8 dan sembilan keberhasilan, ECE dan Brier sama-sama 0,1. Ini uji mekanisme deterministik, bukan sepuluh peserta independen.
- Pengujian CLI release lulus untuk migrasi, restart, adaptasi tujuan, pemisahan ruang kerja, receipt terlambat serta pencegahan ekspor ganda. Empat siklus eksplorasi internet dengan jadwal sementara menyimpan 17 bacaan, termasuk sembilan bacaan lanjutan.
- Uji 72 jam tetap ditunda. Aplikasi yang sudah berjalan tidak diganti.

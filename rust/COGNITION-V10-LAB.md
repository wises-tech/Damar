# Damar V9.1 sampai V10.0 · Laporan pengembangan eksperimental

**Status** — Perubahan ini menghubungkan hasil tindakan, memori, fokus, dan pemeriksaan ulang di jalur agen pribadi. Cakupan masih terbatas. Belum ada grade C5 atau C6. Versi skema kognisi tetap v9 agar konsumen lama dapat membaca snapshot. Nomor tahap di bawah mengikuti rencana pengembangan dan tidak menyatakan rilis atau sertifikasi.

## Bukti per tahap

| Tahap | Yang dapat diuji | Yang masih terbuka |
|---|---|---|
| V9.1 Integrasi | Riwayat artefak dan tujuan pemeriksaan terikat ke snapshot yang juga dipakai fokus dan laporan. | Cakupan semua kanal dan akses keadaan internal model bahasa. |
| V9.2 Memori | Kecocokan prediksi bertahan saat proses berganti. Sumber, waktu dan ikatan siklus tersimpan. | Retensi jangka panjang, rekonstruksi pengalaman lintas aplikasi dan sumber eksternal. |
| V9.3 Tujuan | Ketidakcocokan menghasilkan sasaran pemeriksaan pada artefak terkait. Agenda memuat hingga lima prioritas. | Jenis sasaran masih ditentukan desain. Tidak ada bukti motivasi intrinsik terbuka. |
| V9.4 Model dunia | Ada proyeksi tingkat ketidakcocokan apabila bukti berikutnya cocok, berbeda, atau belum tersedia. | Cabang ini memperbarui estimasi statistik. Belum mengidentifikasi sebab di dunia nyata. |
| V9.5 Pembelajaran | Saran yang dibentuk dari [transfer tabel](COGNITION-V9-TABLE-TRANSFER.md) diperiksa ketika data lengkap tersedia kemudian. Selisih menghentikan saran untuk jalur yang sama. | Pembentukan bahasa operasi baru dan transfer mandiri tanpa batas belum terbukti. |
| V9.6 Metakognisi dan afek | Galat yang teramati memengaruhi indeks kewaspadaan, dorongan mencari bukti, dan prioritas untuk tugas terkait. | Indeks numerik tidak menetapkan pengalaman perasaan. |
| V9.7 Perspektif sosial | Damar melacak lokasi benda, informasi yang dilihat satu tokoh dan apa yang diketahui tokoh itu tentang pengamatan tokoh lain. | Skenario terstruktur, tanpa inferensi sosial dalam percakapan bebas. |
| V9.8 Tubuh digital dan persepsi | Riwayat versi masuk ke model lingkungan. Dua pemeriksaan tambahan mendeteksi garis samar. | Detektor diuji terpisah dari penggunaan desktop. Integrasi semua alat dan modalitas belum terbukti. |
| V9.9 Intervensi | Pemilihan fokus diputar ulang dengan slot pemeriksaan memori dihapus. Uji memisahkan risiko tinggi, rendah dan konteks tak terkait. | Penghapusan slot tidak menghilangkan semua pengaruh memori atau afek. |
| V10.0 Evaluasi | Alat audit menguji konsistensi protokol dan memetakan bukti independen yang belum tersedia. | Pembanding manusia dan penilaian independen belum tersedia. |

## Uji pengalaman

[Mesin kontinuitas](crates/damar-core/src/continual/continuity.rs) menerima tindakan ruang kerja terverifikasi pada akhir giliran pribadi. Jurnal menyimpan maksimal 512 peristiwa dengan jendela baca 30 hari. Identitas artefak dan pasangan nilai memakai sidik data. Ini tidak memberikan anonimitas kriptografis. Baris dicocokkan dengan kolom lain yang tetap sama. Duplikat dan masukan yang berubah tidak diberi nilai. Penulisan oleh Damar yang tercatat membatalkan prediksi tertunda pada artefak itu. Perubahan tanpa bukti pelaku diberi status change_unattributed.

Dalam lima proses terisolasi Damar membaca tabel contoh JSON, mengusulkan 58 pada CSV, lalu mengamati 59. Saat data kembali kosong, penguji memastikan mesin aturan masih mengusulkan 58 dan lapisan kebijakan menahannya. Penghapusan jurnal mengubah identitas siklus dan menghapus riwayat ini. Uji tersebut tidak menyatakan semua penyimpanan terpisah DNOI ikut terhapus. Berkas tujuan tidak ditulis oleh agen. Saran dibatasi di jalur percakapan pribadi selama tujuh hari sejak selisih, bergantung pada jurnal dan snapshot yang tersedia. Jalur pemanggilan alat langsung di luar alur tersebut tidak memiliki jaminan yang sama.

Dalam [model perhatian](crates/damar-core/src/continual/mind.rs), estimasi memakai prior Beta(1,1). Setelah minimal empat perbandingan, estimasi sama dengan jumlah ketidakcocokan ditambah satu dibagi jumlah pengamatan ditambah dua. Pengamatan saling berkaitan dan tidak otomatis independen. Cocok dengan berkas tidak menjamin kebenaran faktual. Angka dan durasi ini pilihan rekayasa, bukan hasil penelitian manusia.

## Cara mencoba perspektif

Gunakan perintah berikut pada percakapan pribadi build uji.

> simulasi kognitif perspektif hadir ani; hadir budi; lokasi buku meja; pergi ani; lokasi buku rak; hadir ani; tanya ani buku

Dalam aturan simulasi, Ani terakhir melihat buku di meja. Posisi terakhir adalah rak. Ganti pertanyaan dengan *tanya ani budi buku* untuk meminta perkiraan Ani tentang apa yang diketahui Budi. [Modul perspektif](crates/damar-core/src/continual/perspective.rs) menganggap hanya tokoh yang hadir saat pernyataan lokasi yang menerima informasi itu. Masuk kembali tidak otomatis memberikan pengamatan baru. Peristiwa hanya untuk simulasi.

## P1–P11 dan CEES

P1–P3 dan P8 memiliki bukti terbatas melalui pengikatan keadaan, pelaporan, dan intervensi perhatian. P4–P7 mendapat tambahan pengujian prediksi, cabang konsekuensi, kewaspadaan, serta retensi lintas proses. P9 masih terbatas pada jenis tujuan yang disediakan. P10–P11 membedakan perubahan tercatat dan tak teratribusi dalam lingkungan terbatas. Belum ada verifikasi penuh untuk salah satu indikator. [Batas pengujian sebelumnya](COGNITION-V9-SEQUENCE.md) masih berlaku.

[Audit CEES](../scripts/simbion/audit_cees.py) tidak mengeluarkan grade. E7-11 masih memerlukan tinjauan terpisah. Bagian E7-12 hanya membandingkan orientasi garis pada dua sesi per orang. Protokol harus memuat referensi persetujuan, pilot, rencana sampling, waktu registrasi, kode peserta, hash build dan tiga skrip, serta batas enam ukuran. Hash protokol perlu datang dari registrasi independen. Pemeriksaan lokal tidak membuktikan waktu registrasi atau keaslian persetujuan. Interval Hoeffding simultan 95% untuk enam selisih rerata berpasangan menggunakan koreksi Bonferroni, dengan asumsi peserta independen. Interval ini konservatif dan dapat menghasilkan kesimpulan belum pasti meski selisih kecil. Pengujian angka sintetis tidak menggantikan peserta.

C6 memerlukan peninjau independen untuk GWT, HOT dan PP. Pada tingkat perilaku dan komputasi ada hasil tugas serta intervensi. Struktur kausal intrinsik belum diuji memadai. Tingkat organisme belum memiliki pembanding setara. Interaksi dengan lingkungan hanya teruji dalam batas di atas. Pemeriksa mencatat cakupan 15 kombinasi teori dan tingkat, termasuk kolom hasil negatif. Kelengkapan dokumen tidak menetapkan validitas ilmiah. Lihat [protokol sebelumnya](COGNITION-V9-CEES-LAB.md).

Uji 72 jam ditunda. Build aktif pengguna tidak diganti.

## Build yang diuji

[Windows x64, profil debug](target/v10-fine/damar.exe) · [Log build](target/v10-fine-final-build.log) · [Paralel](target/v10-fine-final-tests.log) · [Berurutan](target/v10-fine-serial.log)

SHA-256 `a5a1c2919c141ee398e4f6eece63595bc46d3480f88c0bceb8af4db7d25f7f78`

Kedua putaran masing-masing meluluskan 413 tes aktif, dengan 14 tes dilewati. Perubahan lain di ruang kerja di antara build termasuk perubahan komponen suara. Jumlah tes antarbuild dapat berbeda. Perbandingan visual mengukur keluaran biner pada masukan identik.

- [Pemeriksaan CLI](target/v10-fine/check_v10_lab.txt) meliputi 16 kasus perspektif, satu kasus tanpa informasi dan satu masukan tak valid. [Pengujian acak](target/v10-fine/random-perspective.json) menghasilkan 80/80 kasus sudut pandang pertama dan 80/80 kasus tingkat kedua sesuai aturan. Memilih posisi terkini sebagai jawaban memberi 44/80 dan 18/80. Penguji memakai kejadian bersama terakhir sebagai acuan. Ada 67 kasus dengan jawaban tidak diketahui. Hasil ini hanya menguji pelacakan informasi pada bahasa skenario. [Generator](target/v10-fine/random-perspective.py).
- [Kontrol model diri](target/v10-fine/check_mind.txt), [perubahan pola umpan balik](target/v10-fine/check_cees_paths.txt), dan [kontrol visual dua keluaran](target/v10-fine/check_cube_pairs.txt) lulus pada profil sementara.
- [Audit bukti](target/v10-fine/audit_cees.txt) mencatat nol pasangan peserta dan nol dari 15 kombinasi teori dan tingkat yang dilengkapi peninjau. Dua templat kosong untuk [protokol](target/v10-fine/review/protocol-template.json) serta [laporan peninjauan](target/v10-fine/review/review-template.json) terikat pada hash build. Templat kosong tidak sah sebagai bukti. Tanpa dokumen eksternal, tidak ada grade yang diberikan.

### Persepsi visual

[Detektor](crates/damar-core/src/continual/visual_probe.rs) memeriksa sebaran piksel terang pada jalur yang sama ketika detektor kontras rata-rata menganggap gambar kosong. Jika hasil masih kosong, pemeriksaan berikutnya menjumlahkan intensitas sepanjang garis dengan pembobotan tepi pecahan piksel. Koreksi tidak menerima nilai kalibrasi dari detektor lama. Batas deteksi merupakan heuristik untuk gambar uji.

| Set gambar | Acuan | Piksel terang | Tambahan pemeriksaan pecahan piksel |
|---|---:|---:|---:|
| [Set pertama](target/v10-fine/fine-2027101.json) · [perbandingan langsung](target/v10-fine/paired-2027101.json) | 503/576 | 532/576 | 535/576 |
| [Set baru](target/v10-fine/fine-20271183.json) · [perbandingan langsung](target/v10-fine/paired-20271183.json) | 512/576 | 549/576 | 552/576 |
| Total | 1.015/1.152 | 1.081/1.152 | 1.087/1.152 |

[Penguji](../scripts/simbion/check_v10_vision.py) memakai dua jenis derau, tiga kekuatan garis dan tiga pilihan jawaban. Gambar kosong termasuk dalam hitungan. Pada 384 gambar kosong ada delapan kesalahan, tanpa tambahan kesalahan dibanding acuan. Pada dua kelompok Gaussian dengan sinyal terendah, skor naik dari 127/192 ke 133/192 termasuk 64 gambar kosong. Dari 65 kesalahan akhir, 59 berada di kedua kelompok itu. Set pertama dipakai selama pengembangan. Set baru dibuat setelah perubahan. Kedua set merupakan data sintetis dari keluarga generator yang sama. Pengujian ini tidak mengukur kesetaraan dengan manusia.

## Menjalankan ulang kontrol perangkat lunak

Dari direktori proyek, gunakan PowerShell dengan build lokal yang sama.

```powershell
$exe = 'rust/target/v10-fine/damar.exe'
python -B scripts/simbion/check_v10_lab.py $exe
python -B scripts/simbion/check_v10_vision.py rust/target/v10-lab/damar.exe $exe --seed 20271183
python -B scripts/simbion/audit_cees.py $exe
```

Untuk penilaian eksternal, opsi audit adalah --protocol, --registered-sha dan --cohort untuk protokol serta data berizin, dan --reviews untuk laporan teori. Jangan memakai ulang rangsang pengembangan sebagai data konfirmatori. Semua hasil di target adalah artefak build lokal yang dapat hilang jika target dibersihkan.

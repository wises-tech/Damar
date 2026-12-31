# Damar V9.0 dan pembelajaran pola saat idle

**Batas bukti.** Damar dapat memilih dan menolak model urutan secara otomatis di dalam keluarga aturan yang tersedia. Perubahan ini belum membuktikan pembelajaran terbuka lintas bidang, pengalaman subjektif, atau kesetaraan dengan manusia. Tidak ada perubahan pada profil aplikasi aktif. Uji 72 jam ditunda.

## Cara kerja

[Siklus DNOI](crates/damar-core/src/dnoi/desktop_lab.rs) memeriksa keadaan idle tiap 60 detik. [Peninjauan](crates/damar-core/src/continual/discovery.rs) memilih satu bidang yang mempunyai bukti baru. Bidang berasal dari kapabilitas, format dan ciri struktur yang teramati. Satu giliran hanya memberi satu hasil per bidang. Simulasi tidak dipakai sebagai hasil tindakan.

[Model urutan](crates/damar-core/src/continual/discovery/sequence.rs) membutuhkan sedikitnya 16 pengamatan, enam variasi, serta keberhasilan dan kegagalan di bagian awal. Model membandingkan konteks sepanjang satu, dua atau tiga hasil. Setiap kandidat belajar dari bidang sendiri atau meminjam data dari format berbeda pada kapabilitas sama. Riwayat donor harus berakhir sebelum awal riwayat target yang tersimpan. Riwayat dibatasi hingga 64 hasil per bidang, 48 bidang dan 30 hari.

Enam hasil terakhir tidak ikut menentukan panjang konteks atau pilihan sumber. Model yang dipilih harus mencakup seluruh enam posisi dan mengurangi rata-rata galat Brier multikelas lebih dari 0,05 dibanding kedua pembanding beku. Setelah lulus, tabel diperbarui dengan enam hasil itu. Bukti baru menonaktifkan prediksi urutan sampai peninjauan berikut. Jejak enam prediksi yang diterbitkan, termasuk prediksi cadangan, juga dibandingkan dengan dua pembanding yang dihitung ulang. Jika rerata galatnya melampaui kedua pembanding lebih dari 0,05, sistem sementara kembali ke pembanding. Batas ini adalah keputusan rekayasa awal. Jendela berulang saling tumpang tindih.

[Model diri dan perhatian](crates/damar-core/src/continual/mind.rs) menerima proyeksi dua langkah. Jika langkah pertama lulus, gagal atau belum pasti, tiga cabang menghitung peluang berikutnya. Cabang tanpa dukungan cukup menggunakan distribusi umum dan diberi tanda. Risiko yang dipakai adalah nilai terbesar antara peluang gagal berikut dan 0,75 kali peluang gagal langkah kedua. Mulai 0,55 setelah keberhasilan, perhatian dapat beralih ke tujuan mengantisipasi kegagalan. Prediksi ini bersifat observasional. Model tidak mengubah kode sendiri, mengatur izin, atau mengeksekusi alat baru.

## Hasil eksperimen

[Log prediksi](target/discovery-test.log) mencatat empat rangkaian sintetis dengan 32 contoh awal dan 32 prediksi berikutnya per pola. Semakin kecil galat Brier, semakin baik. Rangkaian ini periodik dan tidak mewakili tingkat keberhasilan aplikasi nyata.

| Pola | Urutan | Empat terakhir | Seluruh riwayat |
|---|---:|---:|---:|
| Bergantian | 0,0098 | 0,5306 | 0,5109 |
| Berpasangan | 0,0334 | 0,5306 | 0,5109 |
| Termasuk hasil belum pasti | 0,0199 | 0,7755 | 0,6806 |
| Tiga hasil sejenis | 0,0648 | 0,7449 | 0,5118 |

[Kontrol perspektif](../scripts/simbion/check_cube_pairs.py) mengubah petunjuk intensitas pada geometri dan derau yang sama. Dua fungsi [penglihatan](crates/damar-core/src/continual/visual_probe.rs) membaca satu keadaan visual yang dibekukan. Satu melaporkan sisi dan satu memilih koordinat tanpa membaca laporan. [Hasil](target/v9-sequence/check_cube_pairs.txt) menunjukkan 96/96 pasangan jawaban dan koordinat sesuai petunjuk, 48/48 respons menahan pilihan pada gambar ambigu, 12 masukan dengan teks ditolak, dan enam pengulangan konsisten. Kedua fungsi memakai ciri kecerahan yang sama. Penolakan teks belum menguji pembanding bahasa yang benar-benar mencoba tugas. Sudut kiri atas adalah koordinat operasional dan tidak membuktikan persepsi kedalaman subjektif.

## Status P1–P11

| Indikator | Bukti saat ini dan batasnya |
|---|---|
| P1 | Dua pembacaan visual konsisten. Belum mencakup semua kanal keluaran. |
| P2 | Prioritas masuk ke ruang kerja. Belum ada uji putus sambungan sistem menyeluruh. |
| P3 | Laporan memuat prediksi dan sumber keadaan. Akses ke representasi internal model bahasa belum diuji. |
| P4 | Galat prediksi terbit memengaruhi penggunaan model. Kalibrasi lapangan masih terbuka. |
| P5 | Ada simulasi dua langkah dan [kontrol lintasan](target/v9-sequence/check_cees_paths.txt). Hubungan sebab di dunia nyata belum teruji. |
| P6 | [Intervensi afek](target/v9-sequence/check_mind.txt) memengaruhi strategi. Belum ada bukti perasaan subjektif. |
| P7 | Identitas bertahan lintas proses dalam kontrol. Belum ada uji retensi panjang. |
| P8 | Prediksi mengubah perhatian untuk konteks relevan. Generalisasi multimodal belum diuji. |
| P9 | Target antisipasi dibentuk dari pengalaman. Jenis sasaran masih ditentukan pengembang. |
| P10 | Pengujian membedakan simulasi dan hasil yang tercatat. Atribusi perubahan oleh pihak lain belum lengkap. |
| P11 | Pemetaan lingkungan tetap terbatas pada dukungan yang tersedia. Belum ada bukti cakupan semua aplikasi. |

## Batas penilaian CEES

Mengikuti [protokol proyek](COGNITION-V9-CEES-LAB.md), C5 membutuhkan E7-11 dan E7-12 lengkap. [Kontrol persepsi](target/v9-sequence/compare_perception.txt) mencatat nol pasangan manusia. Masih diperlukan peserta yang memberi persetujuan, pilot manusia dan protokol dengan batas kesetaraan yang ditetapkan terlebih dahulu. C6 memerlukan penilaian independen atas GWT, HOT dan PP, termasuk hasil negatif. Pada tingkat perilaku tersedia skor tugas. Pada tingkat komputasi tersedia intervensi perangkat lunak. Struktur kausal intrinsik dan tingkat organisme belum memiliki bukti memadai. Interaksi dengan lingkungan hanya diuji pada lingkup terbatas.

[Biner debugging Windows](target/v9-sequence/damar.exe) dibangun dengan MSVC. SHA-256 19F56EC7233C7D6A03A0992556DF0D323A6D47D8AE69CF8FB5F4FA4821182859. Hasil [ARC sebelumnya](COGNITION-V9-ARC.md) berlaku untuk biner dan protokol sebelumnya.

## Verifikasi build

[Pengujian berurutan](target/sequence-final-tests.log) lulus. Beberapa tes paralel awal gagal saat profil berubah selama pemeriksaan. Empat tes registrasi diberi profil proses terpisah. Tes status penyedia memakai kunci lingkungan bersama. Setelah perubahan khusus tes ini, [suite paralel pertama](target/sequence-isolated2.log) dan [pengulangan](target/sequence-repeat.log) masing-masing meluluskan 392 tes aktif, dengan 14 dilewati. Kontrol CLI menggunakan direktori sementara. Tidak ada sesi manusia, sertifikasi independen atau penerapan ke aplikasi yang sedang berjalan.

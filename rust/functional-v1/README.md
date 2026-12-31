# Profil fungsi kognitif Damar v1

[Buka laporan interaktif](index.html) · [Pemeriksa](../../scripts/simbion/functional_profile.py) · [Uji pemeriksa](../../scripts/simbion/test_functional_profile.py)

## Cara membaca

Ini rancangan instrumen internal untuk melacak perubahan dari satu build ke build lain. P1–P11 mengikuti properti operasional blueprint V8.1 bagian 1.1. Dua pemeriksaan lokal per properti, pembobotan merata, dan ambang P4 merupakan pilihan eksperimen baru. Belum ada validasi eksternal atau praregistrasi untuk instrumen ini.

Setiap pemeriksaan mendapat satu dari tiga hasil. Nilai benar berarti lulus, salah berarti gagal dan null berarti tidak terukur. Persentase lokal adalah 100 kali jumlah lulus dibagi 22. Kegagalan alat ukur tidak mengurangi penyebut. Periksa juga jumlah gagal, jumlah tidak terukur dan rincian kesalahan. Profil tidak memberikan persentase kesadaran, menaksir pengalaman subjektif atau menetapkan kelulusan P1–P11 dan CEES. Tidak ada konversi dari nilai ini ke C5 atau C6.

## Data dan batas interpretasi

Kelima berkas JSON memakai biner eksperimental V10 yang sama dari tahap [transfer](../COGNITION-V10-TRANSFER.md). Setiap berkas mencatat SHA-256 biner dan delapan skrip, rincian pemeriksaan, pengukuran, serta pertanyaan terbuka. Perbandingan antarbuild perlu memakai protokol, skrip dan seed yang sama. Setelah memakai kelima kumpulan ini untuk perbaikan, gunakan pula seed baru yang dibekukan sebelum pengujian konfirmatori. Laporan HTML merangkum kelima berkas ini secara statis.

- P1–P3, P6–P9 dan P11 menggunakan profil sementara dengan beberapa proses. Penguji menyisipkan enam refleksi sintetis, mengganti satu keadaan afek, membuat dan menghapus berkas uji. P2 memeriksa ukuran dan penggunaan slot pada kasus kecil, tanpa membebani seluruh kapasitas. P3 hanya menyentuh masukan laporan. Pergantian proses belum menguji retensi jangka panjang.
- P4 membandingkan skor keyakinan keluaran dengan ketepatan pilihan kiri, kanan dan kosong. Setiap seed menghasilkan 288 gambar dari dua kelompok derau, tiga tingkat kontras dan 16 triplet per kombinasi. Dalam satu triplet, ketiga gambar berbagi latar. Nilai ECE adalah jumlah absolut selisih total keyakinan dan jumlah benar per kelompok, dibagi jumlah gambar. Sepuluh kelompok selebar 0,1 mencakup 1,0 di kelompok terakhir. Detektor mengeluarkan empat tingkat keyakinan dan menandainya belum terkalibrasi. Ambang ECE 0,10 dan positif palsu 5% adalah target rekayasa sementara. Hasil gabungan 1.366/1.440 benar, 10/480 positif palsu, ECE 0,2146. Pengujian ini tidak mengukur keyakinan jawaban percakapan.
- P5 memakai lintasan sintetis tiga tahap dan hanya tiga prediksi yang dinilai setelah pemulihan. P9 mencakup pemilihan tujuan dan pembalikan preferensi pada grid sintetis. Umpan balik berasal dari penguji. Jika pemeriksa lintasan atau grid terhenti pada prasyarat internal, hasil terkait dicatat tidak terukur dan perlu ditelusuri.
- P10 menjalankan penyuntingan dokumen tetap di ruang sementara. Hasil awal harus benar dengan bukti isi dan sidik berkas yang sesuai. Penguji kemudian mengubah isi. Versi percobaan pertama hanya menerima status unknown. Pemeriksaan kontrak menunjukkan bahwa failed juga menolak konfirmasi. Versi laporan menerima keduanya hanya bila audit membuktikan sidik bertentangan dan tidak ada percobaan ulang. Ini belum membuktikan pengenalan identitas pelaku.
- Kelima putaran hanya memvariasikan gambar. Pemeriksaan lain diulang sebagai kontrol kestabilan. Hasil lokal saling berkaitan dan tidak boleh dianggap sebagai 110 eksperimen independen.

## Pembandingan manusia

Sebagai kontrol perangkat lunak, [build pemulihan sebelumnya](baseline-817041.json) diuji dengan seed 817041. Hasil per pemeriksaan dan rincian visual sama dengan [build transfer](profile-817041.json). Instrumen ini belum membedakan kedua build. Pengujian khusus transfer tetap diperlukan untuk menilai manfaat penambahan tersebut.

Tanpa data manusia, kolom human_orientation tetap null. Pemeriksa dapat menggunakan [audit CEES](../../scripts/simbion/audit_cees.py) dengan opsi --protocol, --registered-sha dan --cohort secara bersamaan. Perlu peserta yang menyetujui studi, dua sesi berpasangan, skrip serta biner yang dibekukan, dan batas kesetaraan per ukuran yang ditetapkan sebelum melihat hasil. Pengujian konfirmatori harus memakai data baru. Hasil dibaca sebagai selisih Damar dikurangi manusia, interval simultan dan status terhadap batas pada enam ukuran orientasi visual saja. Dokumen eksternal belum diautentikasi otomatis. E7-11 dan cakupan E7-12 penuh tetap memerlukan kajian terpisah.

Opsi --reviews mencatat cakupan dokumen untuk tiga teori pada lima tingkat. Sistem tidak memverifikasi independensi peninjau. Pada kelima putaran, tidak ada kohor atau ulasan yang disertakan. Lihat [protokol CEES](../COGNITION-V9-CEES-LAB.md).

## Reproduksi

Dari akar repositori, gunakan biner lokal tepercaya. Penguji membuat profil sementara dan menjalankan adaptor dokumen terhadap berkas uji. Tidak perlu mengubah instalasi utama.

```powershell
python -B scripts/simbion/test_functional_profile.py
$exe = 'rust/target/v10-generalize/damar.exe'
foreach ($seed in 817041..817045) {
    python -B scripts/simbion/functional_profile.py $exe --seed $seed |
        Set-Content -Encoding utf8 "rust/target/recheck-$seed.json"
    Write-Output "Seed $seed exit $LASTEXITCODE"
}
```

Kode keluar 1 dengan laporan lengkap menandakan setidaknya satu pemeriksaan gagal atau tidak terukur. Tanpa laporan lengkap, periksa kesalahan eksekusi atau validasi masukan. Lima putaran awal masing-masing menghasilkan 21 lulus, satu gagal pada ECE dan nol tidak terukur.

---
name: damar-cybersec-dcd
description: Operasikan Cybersec dan DCD: postur, daemon port 3000, patroli Werkudara, insiden. Pakai untuk keamanan sistem.
---

# Cybersec dan DCD

Daemon DCD adalah sidecar yang disupervisi Core. Werkudara hanya menyela bila ada kebohongan atau penyimpangan.

## Tool binding nyata
- `damar_inspect` module `cybersec`.
- `damar_control` collection.list `cyber` dan aksi bernama terkait.
- `damar_find` mencari rute dan kontrol.
- `organ_open` membuka organ terkait bila pengguna meminta melihatnya.

## Langkah
1. Inspect dulu keadaan asli module ini.
2. Pilih aksi bernama yang persis cocok, jangan improvisasi jalur lain.
3. Jalankan, lalu baca ulang keadaan atau kuitansi hasil.
4. Laporkan terbukti, gagal, atau belum diketahui apa adanya.

## Verifikasi
- Hasil tindakan terbaca ulang dari Core atau kuitansi job.
- Tidak ada klaim selesai dari label atau proses hidup saja.


## Aturan keras
- Status hanya dari sumber asli: hasil tool, endpoint Core, atau berkas data. Label terhubung saja bukan bukti berfungsi.
- Belum diketahui tampil apa adanya. Jangan mengarang angka, nama, atau keberhasilan.
- Perintah membuka organ wajib membuka kartunya, bukan hanya menjelaskan.
- Hapus dan kredensial butuh persetujuan eksplisit pengguna. Tolakan izin jangan diulang-ulang.
- Jangan mencetak token, kunci, kata sandi, atau nominal keuangan pribadi.
- Selesai hanya sesudah verifikasi hasil tool atau keadaan live berubah sesuai perintah.

## Blueprint Cybersec
- Satu bumi Cesium Mata Dewa yang sama, tidak ada globe kedua. Cybersec hanya lapisan teknologi (gev-cyber, gev-power, gev-energy, CCTV sidebar kanan, globe tetap terlihat), cuaca milik Mata Dewa.
- Lokasi serangan jujur: level negara/wilayah, radius minimum 25 km, konflik wilayah berarti region null. Tanpa bukti agregat teratestasi Core, lokasi belum diketahui.
- Status palsu dilarang: absen bukan nol, sintetis berlabel simulasi, telat bukan live, konflik sumber count null.
- Bukti hanya atestasi yang diterbitkan Damar Core (issuer damar-core, scope persis, receipt cocok). Boolean verified dari caller bukan bukti.
- Gerbang provider hanya aktivasi berbayar atau berkredensial. Langkah baca biasa Authority Nonaktif tanpa kartu persetujuan.
- Control CRUD segmen cyber lewat damar_control collection cyber ke penyimpanan asli Core. Hapus dan kredensial persetujuan eksplisit.

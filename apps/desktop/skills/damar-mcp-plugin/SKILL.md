---
name: damar-mcp-plugin
description: Operasikan MCP dan plugin Damar: server di dalam Core, daftar tool, dispatch, plugin bawaan dan pengguna. Pakai untuk MCP dan plugin.
---

# MCP dan Plugin

MCP hidup di Core, bukan daemon terpisah. Plugin pribadi pengguna tidak masuk repo publik.

## Tool binding nyata
- `damar_inspect` module `mcp`.
- `damar_control` collection.list `mcp` dan aksi bernama terkait.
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

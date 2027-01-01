---
name: damar-notch
description: Operasikan Notch Damar: pill, sesi, hover, klik pill membuka Presence penuh, daftar sesi +N. Pakai untuk perintah soal Notch.
---

# Notch

Notch adalah pill ringkas di tepi layar. Klik pill membuka Presence penuh, +N membuka semua sesi, hover memperluas kartu sesi.

## Tool binding nyata
- `damar_inspect` module `presence`.
- `damar_control` collection.list `damar-notch`.
- `organ_open` dan `organ_status` untuk permukaan.
- `workspace_shell` hanya untuk subperintah CLI resmi `damar ...`, bukan skrip improvisasi.

## Langkah
1. Periksa keadaan asli dengan inspect atau collection.
2. Lakukan tindakan lewat tool permukaan atau subperintah CLI resmi.
3. Baca ulang keadaan dan laporkan hasil terbukti.
4. Bila permukaan tidak merespons, laporkan apa adanya dan periksa Core, jangan mengarang.

## Verifikasi
- Keadaan sesudah tindakan terbaca ulang dari Core.
- Sesi yang disebut cocok dengan ledger, bukan tebakan.


## Aturan keras
- Status hanya dari sumber asli: hasil tool, endpoint Core, atau berkas data. Label terhubung saja bukan bukti berfungsi.
- Belum diketahui tampil apa adanya. Jangan mengarang angka, nama, atau keberhasilan.
- Perintah membuka organ wajib membuka kartunya, bukan hanya menjelaskan.
- Hapus dan kredensial butuh persetujuan eksplisit pengguna. Tolakan izin jangan diulang-ulang.
- Jangan mencetak token, kunci, kata sandi, atau nominal keuangan pribadi.
- Selesai hanya sesudah verifikasi hasil tool atau keadaan live berubah sesuai perintah.

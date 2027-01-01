---
name: damar-kartu-money
description: Operasikan Kartu Uang di Presence Damar: ringkasan keuangan pribadi dari data asli, tanpa menampilkan nominal ke pihak lain. Pakai ketika pengguna menyebut kartu ini, meminta membukanya, membaca isinya, atau bertindak dari isinya.
---

# Kartu Uang

Kartu ini menampilkan ringkasan keuangan pribadi dari data asli, tanpa menampilkan nominal ke pihak lain. Tugasmu membuka kartu yang benar, membaca data aslinya lewat Core, lalu bertindak lewat tool, bukan menebak dari label kartu.

## Tool binding nyata
- `organ_open` membuka kartu atau organ ini di Presence.
- `organ_status` memeriksa keadaan organ.
- `damar_inspect` module `finance` membaca keadaan runtime asli.
- `damar_control` collection.list collection `finance` membaca data segmen terkait.
- `damar_find` mencari rute, panel, dan kontrol bila nama elemen belum pasti.

## Langkah
1. Panggil `organ_open` untuk kartu `money` bila pengguna meminta membuka atau melihatnya.
2. Panggil `damar_inspect` module `finance` untuk data asli terbaru.
3. Bila perlu rincian baris, baca `damar_control` collection.list `finance` dengan limit kecil dulu.
4. Bertindak hanya lewat tool yang sesuai isi kartu, lalu baca ulang keadaan sesudah tindakan.
5. Laporkan isi yang terbukti, sebutkan bagian yang kosong atau belum diketahui apa adanya.

## Verifikasi
- Kartu terbuka di Presence dan data yang dilaporkan cocok dengan hasil inspect atau collection.
- Angka dan status berasal dari panggilan tool pada giliran ini, bukan ingatan lama.


## Aturan keras
- Status hanya dari sumber asli: hasil tool, endpoint Core, atau berkas data. Label terhubung saja bukan bukti berfungsi.
- Belum diketahui tampil apa adanya. Jangan mengarang angka, nama, atau keberhasilan.
- Perintah membuka organ wajib membuka kartunya, bukan hanya menjelaskan.
- Hapus dan kredensial butuh persetujuan eksplisit pengguna. Tolakan izin jangan diulang-ulang.
- Jangan mencetak token, kunci, kata sandi, atau nominal keuangan pribadi.
- Selesai hanya sesudah verifikasi hasil tool atau keadaan live berubah sesuai perintah.

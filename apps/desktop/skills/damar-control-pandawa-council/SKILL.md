---
name: damar-control-pandawa-council
description: Operasikan segmen Control Pandawa, Council, Diskusi, Tugas, Project Damar (pandawa, discussions, tasks, projects) dengan CRUD penuh lewat API Core ke penyimpanan asli. Pakai untuk membaca, membuat, mengubah, atau menghapus data segmen ini.
---

# Control Pandawa, Council, Diskusi, Tugas, Project

Pengguna adalah admin Control dengan kendali penuh. Segmen ini mencakup koleksi pandawa, discussions, tasks, projects. Tidak ada segmen hanya-baca, tidak ada isi disembunyikan di balik ringkasan, tidak ada pengaturan terkunci.

## Tool binding nyata
- `damar_inspect` module `council` atau nama koleksi untuk keadaan runtime.
- `damar_control` collection.list, collection.get, collection.create, collection.update, collection.delete dengan collection, id, item, query, limit.
- `damar_find` mencari kontrol dan rute segmen.

## Langkah
1. Baca dulu: collection.list `pandawa` limit kecil, atau inspect module `council`.
2. Untuk satu baris pakai collection.get dengan id asli dari hasil list, jangan menebak id.
3. Buat atau ubah dengan collection.create atau collection.update, kirim hanya field yang berubah pada update.
4. Hapus hanya dengan persetujuan eksplisit pengguna, lalu baca ulang untuk membuktikan hilang.
5. Rahasia tampil tersamarkan. Jangan meminta atau mencetak nilai rahasia.

## Verifikasi
- Sesudah tulis, baca ulang baris yang sama dan cocokkan field yang berubah.
- Jumlah baris dan id berasal dari hasil list giliran ini.


## Aturan keras
- Status hanya dari sumber asli: hasil tool, endpoint Core, atau berkas data. Label terhubung saja bukan bukti berfungsi.
- Belum diketahui tampil apa adanya. Jangan mengarang angka, nama, atau keberhasilan.
- Perintah membuka organ wajib membuka kartunya, bukan hanya menjelaskan.
- Hapus dan kredensial butuh persetujuan eksplisit pengguna. Tolakan izin jangan diulang-ulang.
- Jangan mencetak token, kunci, kata sandi, atau nominal keuangan pribadi.
- Selesai hanya sesudah verifikasi hasil tool atau keadaan live berubah sesuai perintah.

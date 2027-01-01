---
name: damar-control-skill-plugin-mcp
description: Operasikan segmen Control Skill, Plugin, MCP Damar (skills, plugins, mcp, mcp-harnesses, mcp-productivity) dengan CRUD penuh lewat API Core ke penyimpanan asli. Pakai untuk membaca, membuat, mengubah, atau menghapus data segmen ini.
---

# Control Skill, Plugin, MCP

Pengguna adalah admin Control dengan kendali penuh. Segmen ini mencakup koleksi skills, plugins, mcp, mcp-harnesses, mcp-productivity. Tidak ada segmen hanya-baca, tidak ada isi disembunyikan di balik ringkasan, tidak ada pengaturan terkunci.

## Tool binding nyata
- `damar_inspect` module `skills` atau nama koleksi untuk keadaan runtime.
- `damar_control` collection.list, collection.get, collection.create, collection.update, collection.delete dengan collection, id, item, query, limit.
- `damar_find` mencari kontrol dan rute segmen.

## Langkah
1. Baca dulu: collection.list `skills` limit kecil, atau inspect module `skills`.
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

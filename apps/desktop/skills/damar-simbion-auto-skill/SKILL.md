---
name: damar-simbion-auto-skill
description: Jadikan apa pun yang sudah dijangkau dan termapping Simbion otomatis jadi skill Damar: baca HostGraph, prosedur, dan organ, lalu hasilkan skill per jenis node dan per prosedur. Pakai sesudah Simbion memetakan kemampuan baru atau pengguna meminta sinkron skill Simbion.
---

# Simbion Auto Skill

Setiap kemampuan yang sudah dijangkau dan termapping Simbion harus punya skill sendiri supaya kamu bisa memakainya lewat tool tanpa dijelaskan manual. Generator membaca host.db mode read-only, membersihkan jalur pribadi menjadi nama berkas saja, dan menulis skill damar-simbion-auto ke folder skill.

## Tool binding nyata
- `damar_inspect` module `simbion` untuk keadaan peta.
- `damar_control` simbion.cap, simbion.graph, simbion.proc, simbion.skill untuk kemampuan dan prosedur.
- `workspace_shell` menjalankan generator bawaan skill ini.

## Langkah
1. Inspect simbion, catat jumlah node, prosedur, dan organ.
2. Jalankan generator: py C:\Workspace\Damar\apps\desktop\skills\damar-simbion-auto-skill\scripts\sync_simbion_skills.py
3. Generator menulis skill per jenis node termapping dan per prosedur terbukti, plus indeks.
4. Verifikasi dengan damar skills simbion auto dan baca satu skill hasil.
5. Laporkan jumlah skill dibuat atau diperbarui dari keluaran generator.

## Verifikasi
- Keluaran generator menunjukkan jumlah node dibaca dan skill ditulis.
- Pencarian skill menemukan skill auto hasil sinkron.


## Aturan keras
- Status hanya dari sumber asli: hasil tool, endpoint Core, atau berkas data. Label terhubung saja bukan bukti berfungsi.
- Belum diketahui tampil apa adanya. Jangan mengarang angka, nama, atau keberhasilan.
- Perintah membuka organ wajib membuka kartunya, bukan hanya menjelaskan.
- Hapus dan kredensial butuh persetujuan eksplisit pengguna. Tolakan izin jangan diulang-ulang.
- Jangan mencetak token, kunci, kata sandi, atau nominal keuangan pribadi.
- Selesai hanya sesudah verifikasi hasil tool atau keadaan live berubah sesuai perintah.

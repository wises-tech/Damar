---
name: damar-simbion-auto-ui
description: Kemampuan host jenis ui yang sudah dijangkau dan termapping Simbion (25 node). Pakai untuk mencari dan bertindak pada node ui lewat Simbion.
---

# Simbion Auto ui

Jenis node ini termapping di HostGraph sebanyak 25 node.

## Tool binding nyata
- `damar_control` simbion.graph op find untuk mencari node.
- `damar_control` simbion.cap untuk kemampuan ter-grounding.
- `damar_control` simbion.act dengan dry_run dulu sebelum aksi nyata.
- `damar_inspect` module `simbion` untuk keadaan peta.

## Langkah
1. Cari node persis dengan simbion.graph find, jangan menebak jalur atau nama.
2. Periksa grant target dan verb.
3. Dry-run dulu, lalu aksi nyata bila hasil dry-run benar.
4. Verifikasi keadaan sesudah aksi dan laporkan apa adanya.

## Aturan keras
- Jalur pribadi tidak dicetak utuh ke pihak lain.
- Hapus dan kredensial butuh persetujuan eksplisit pengguna.
- Node belum termapping berarti belum dijangkau, jangan dikarang.

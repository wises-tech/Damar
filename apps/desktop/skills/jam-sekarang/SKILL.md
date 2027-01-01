---
name: jam-sekarang
description: Jawab pertanyaan jam, tanggal, dan hari sekarang dengan cepat dan akurat. Pakai ketika pengguna bertanya "jam berapa", "sekarang jam berapa", "hari apa ini", "tanggal berapa", atau minta waktu saat ini di zona waktu tertentu. Bukan untuk mengukur durasi, menjadwalkan tugas, atau menghitung selisih waktu.
---

# Jam Sekarang

Tujuan: menjawab waktu saat ini dengan satu panggilan shell singkat, tanpa panggilan tool lain yang tidak perlu.

## Kapan dipakai
- Pengguna bertanya jam, tanggal, atau hari sekarang.
- Pengguna minta waktu di zona waktu lain (misalnya UTC, WIB, WITA, WIT, atau nama zona IANA).

Jangan dipakai untuk: menghitung selisih durasi, timer, cron, atau menjadwalkan tugas.

## Langkah
1. Ambil waktu langsung dari mesin dengan SATU panggilan `workspace_shell`:
   `Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'`
2. Untuk zona waktu lain, tambahkan konversi di perintah yang sama, misalnya:
   `[System.TimeZoneInfo]::ConvertTimeBySystemZoneInfo((Get-Date), [TimeZoneInfo]::FindSystemTimeZoneById('Asia/Makassar'))`
   atau konversi dengan `[TimeZoneInfo]::ConvertTime((Get-Date), [TimeZoneInfo]::FindSystemTimeZoneById('UTC'))`.
3. Baca keluaran dan jawab seperlunya: jam, tanggal, hari, zona waktu (WIB = UTC+7, WITA = UTC+8, WIT = UTC+9).
4. Selesaikan dalam satu ronde. Tidak perlu `damar_inspect`, `plan_update`, `workspace_read`, atau pencarian web.

Di PowerShell, hindari alias `date` (itu Get-Date, bukan perintah Unix) dan hindari perintah yang butuh bash seperti `date +%H`.

## Aturan aman
- Jangan mengarang jam. Selalu ambil dari mesin pada ronde yang sama dengan jawaban.
- Jangan menjawab "saya tidak tahu jam berapa" tanpa mencoba shell.
- Jangan menambah panggilan tool lain bila satu panggilan sudah memberi jawaban.
- Zona waktu default adalah zona waktu mesin (saat ini Asia/Jakarta, UTC+7). Sebut zonanya bila pengguna tidak menyebut.

## Contoh
Pengguna: "jam berapa sekarang"
Aksi: `workspace_shell` -> `Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'`
Jawaban: "Sekarang 1 Januari 2027, 11.42 WIB."

Pengguna: "jam berapa di UTC?"
Aksi: `workspace_shell` -> konversi ke 'UTC'
Jawaban: "11.42 WIB sama dengan 04.42 UTC."

## Verifikasi
Hasil dianggap benar hanya jika angka yang disebut dalam jawaban persis sama dengan keluaran shell pada ronde tersebut.

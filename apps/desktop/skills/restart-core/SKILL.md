---
name: restart-core
description: Mulai ulang Core Damar secara graceful lewat endpoint lifecycle bawaan. Pakai ketika pengguna menyuruh "restart core", "mulai ulang core", "restart Damar", atau ketika perubahan skill, konfigurasi, dan katalog baru terbaca sesudah Core mulai ulang. Bukan untuk menutup Presence, mematikan Damar permanen, atau menghentikan proses lain.
---

# Restart Core

Tujuan: Core mulai ulang bersih tanpa membunuh proses sendiri secara kasar, tanpa skrip kill improvisasi, dan tanpa kehilangan giliran yang sedang berjalan.

## Cara kerja

Core hidup di proses GUI yang sama denganmu, jadi kamu tidak bisa menunggu restart selesai dari dalam giliranmu sendiri. Polanya:

1. Jalankan helper bawaan skill ini sebagai proses lepas (detached) dengan SATU panggilan `workspace_shell`.
2. Helper menunggu sampai tidak ada giliran aktif, run Pandawa, dan izin tertunda, lalu memanggil endpoint bawaan `POST /api/r9/lifecycle/restart`.
3. Endpoint menolak restart selama masih ada pekerjaan berjalan, lalu Core keluar sendiri dan helper menyalakan lagi lewat task `DamarAutoStart` (Session 1, Limited).
4. Helper memverifikasi PID baru dan status READY, lalu menulis hasil ke `%APPDATA%\Damar\restart-core-result.json`.
5. Kamu menjawab pengguna bahwa restart dijadwalkan, lalu SELESAIKAN giliranmu. Giliran yang masih aktif menahan restart, jadi jangan menunggu, jangan polling, jangan membuka giliran baru untuk mengecek.

## Langkah

Jalankan persis satu perintah ini lewat `workspace_shell` (sesuaikan akar repo bila workspace bukan repo Damar):

```powershell
Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','C:\Workspace\Damar\apps\desktop\skills\restart-core\scripts\restart-core.ps1'
```

Lalu jawab singkat, misalnya: "Restart Core dijadwalkan. Core mulai ulang begitu giliran ini selesai, Presence kembali sendiri."

## Aturan keras

- JANGAN pernah `Stop-Process`, `taskkill`, atau membuat skrip kill sendiri untuk restart. Itu cara lama yang membunuh giliranmu di tengah dan tidak terverifikasi.
- JANGAN memanggil endpoint restart langsung dari giliranmu. Selama giliranmu aktif endpoint menjawab 409 `CORE_RESTART_BLOCKED_OUTSTANDING_WORK`, dan itu benar.
- JANGAN menjalankan `schtasks /run /tn DamarAutoStart` sendiri. Helper dan endpoint yang mengurus relaunch.
- JANGAN membaca atau mencetak token Core. Helper membaca token dari berkasnya sendiri dan tidak menampilkannya.
- Bila pengguna bertanya hasil restart pada giliran berikutnya, baca `%APPDATA%\Damar\restart-core-result.json` dan laporkan apa adanya: PID lama, PID baru, status READY, atau alasan gagal. Jangan mengarang keberhasilan.

## Verifikasi

Restart dianggap berhasil hanya bila berkas hasil menunjukkan `ok: true`, PID baru berbeda dari PID lama, dan lifecycle READY. Bila helper timeout menunggu idle, hasil menunjukkan pekerjaan apa yang menahan, dan restart tidak dipaksa.

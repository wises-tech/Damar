# Cybersec: handoff lab terisolasi

Modul hasil kerja Cybersec yang dipisah dari lab hologram untuk DAMAR. Scope: analisis defensif offline dan bahan UI, bukan implementasi globe, kota 3D, Cesium, panorama, navigasi, orbit atau Mata Dewa. Tidak ada aset Night City, aset pihak ketiga, kredensial, data privat, feed aktif, scanning, honeypot aktif, atau port baru.

- `advanced.mjs`: baseline estimasi hitungan agregat dengan error historis, perubahan BGP agregat, metadata pemberitahuan publik, replay decoy sintetis.
- `evidence.mjs`: kesehatan data Radar/RIS, de-duplikasi/conflict, ketidakpastian wilayah agregat, rantai fixture yang dilabeli, aturan anomali.
- `source-fallback.mjs`: resolver sumber agregat sebanding, izin/provenance/waktu/konflik, tidak menganggap data absen sebagai nol.
- `provider-gate.mjs`: gerbang adapter Radar/RIS khusus aktivasi berbayar/berkredensial, atestasi Core dan batas invocation; bukan jaminan biaya vendor.
- `core-attestation.mjs`: kontrak atestasi Core dan format delta bertanda.
- `analysis-panel.mjs`: UI DOM analisis fixture offline dengan `buildLabAnalysis()` dan `renderLabAnalysis(container)`; disposer menghapus elemen yang dibuat. Simulasi ditandai eksplisit. Host dapat menghubungkan fungsi ini setelah menetapkan UI sendiri.

## Uji mandiri

Dari direktori ini: `node --test *.test.mjs` atau jalankan lima file tes eksplisit. Tidak membutuhkan globe, network, D: atau dependency pihak ketiga.

## Status

Terintegrasi ke Cybersec blueprint: satu bumi Cesium Mata Dewa, lapisan teknologi saja, cuaca milik Mata Dewa, sidebar CCTV dengan globe tetap terlihat. Boolean caller (`verified`, `officialAccessVerified`, `accessVerified`, receipt lepas) bukan bukti; hanya atestasi yang diterbitkan Damar Core (`core-attestation.mjs`, issuer damar-core, scope persis, receipt cocok, belum kedaluwarsa) yang dihitung. Gerbang provider hanya untuk aktivasi berbayar atau berkredensial, bukan langkah baca biasa Authority Nonaktif. Tidak ada klaim AAA atau kejadian dunia nyata.
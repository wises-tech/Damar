# Damar Hidup — Avatar & Suara

Layar **Damar** di Console adalah wajah entitasnya: minibot yang
bereaksi terhadap percakapan, ngobrol dengan suara masuk & keluar.

## Avatar minibot

Karakter SVG dengan mesin-status yang berganti ekspresi:

| State | Tampilan |
|---|---|
| `idle` | Mengambang pelan, berkedip berkala |
| `listening` | Aura menyala, mata membesar, antena berdenyut |
| `thinking` | Mata melirik ke atas, titik-titik berkedip |
| `speaking` | Mulut bergerak mengikuti ucapan |
| `happy` | Mata `^^`, senyum |
| `error` | Mata `><` |
| `offline` | Redup keabu-abuan |

Alur otomatis mengikuti percakapan:
`menyimak → berpikir → berbicara → siap`.

Ini murni antarmuka — keputusan tetap dari sistem AI di belakangnya —
tapi kehadirannya membuat Damar terasa hadir, bukan sekadar kotak teks.

## Suara keluar (TTS)

Damar berbicara hanya lewat Supertonic di Rust Core (preset `supertonic-M1`..`M5`,
preset owner aktif `supertonic-M5`). Suara OS / Web Speech API
(`speechSynthesis`, SAPI) **dilarang dan tidak pernah dipakai sebagai fallback**:
jika Rust Core atau Supertonic tidak tersedia, ucapan ditahan secara jujur dan
penyebabnya dilaporkan di status, bukan diganti suara OS.

Toggle **Suara** mengaktif/menonaktifkan output. Saat aktif, mulut
avatar bergerak mengikuti kata.

## Suara masuk (STT)

Tekan mikrofon untuk bicara. Renderer merekam audio, mengirimnya ke
daemon, lalu daemon meneruskan ke backend transcribe.

STT **konfigurabel & opsional**. Tanpa `DAMAR_STT_URL`, tombol mic
dinonaktifkan dengan penjelasan — mengetik tetap bisa dan Damar tetap
menjawab dengan suara.

### Menyiapkan STT lokal

Jalankan backend transcribe kompatibel-OpenAI, contoh
[faster-whisper-server](https://github.com/fedirz/faster-whisper-server):

```bash
docker run -p 8000:8000 fedirz/faster-whisper-server:latest-cpu
```

Lalu di `.env` daemon:

```
DAMAR_STT_URL=http://localhost:8000/v1/audio/transcriptions
DAMAR_STT_MODEL=Systran/faster-whisper-base
```

Untuk hasil lebih cepat/akurat di PC rumah ber-GPU, pakai image GPU
dan model yang lebih besar (`faster-whisper-medium`).

## Mode panggilan & perintah cepat ("satset")

Di Rust Core, perintah desktop yang jelas (`buka notepad lalu ketik ... lalu tekan enter`,
`klik ...`, `klik kanan ...`, `tekan ctrl s`, `tutup jendela`) dijalankan langsung
sebagai rencana terstruktur tanpa memanggil model bahasa: buka aplikasi dari allowlist,
lalu semua aksi computer-use dalam satu batch `computer_use_act` lewat Authority Gate.
Perintah yang ambigu atau berisiko tetap jatuh ke agen biasa dengan kartu izin.

- UIA (computer-use dan Simbion) memakai satu worker PowerShell persisten; elemen
  offscreen dibuang berdasarkan batas layar virtual.
- OCR screenshot memakai worker Python/WinRT persisten saat Core hidup; screenshot
  region memakai koordinat ternormalisasi `x,y,x2,y2`.
- Hasil tool computer-use yang masuk ke konteks model tidak membawa `imageBase64`
  (hanya metadata + OCR), sehingga bukti teks tidak terpotong.
- Deteksi loop membandingkan panggilan + hasil tools tanpa kolom waktu yang berubah,
  termasuk pola bergantian (A, B, A, B, …), dan rencana yang terbengkalai kedaluwarsa
  setelah 30 menit (default; `DAMAR_PLAN_TTL_MS` 60 detik..tanpa batas atas).

## Catatan

- Percakapan di layar Damar berbagi runtime yang sama dengan Chat/CLI,
  termasuk injeksi memori otomatis — jawaban suaranya pun sudah
  mempertimbangkan apa yang Damar ingat.
- TTS satu jalur: Rust Core Supertonic. **Keluaran audio sesungguhnya
  dikonfirmasi dari perangkatmu** (headless test tidak berbunyi).
- STT diverifikasi sampai lapisan endpoint; transkripsi nyata perlu
  whisper.cpp di Rust Core atau `DAMAR_STT_URL` aktif dan mic asli.

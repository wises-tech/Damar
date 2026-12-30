# Desain Login OAuth Provider (Control Dashboard)

Pertanyaan: "kalau mau pakai model OpenAI atau Claude tinggal login saja."
Dokumen ini mencatat riset syarat resmi tiap provider (November 2026),
keputusan yang diambil, dan yang diimplementasikan. Prinsip yang tidak
dilanggar: jangan membangun aliran yang melanggar ketentuan provider,
jangan meniru client_id aplikasi resmi, jangan mengakali token.

## Hasil riset syarat

### OpenRouter — RESMI untuk pihak ketiga ✅ (diimplementasikan)

OpenRouter mendokumentasikan OAuth PKCE untuk aplikasi pihak ketiga
(openrouter.ai/docs/guides/overview/auth/oauth): tanpa registrasi klien
atau secret; user mengotorisasi di situs OpenRouter; aplikasi menerima
**API key milik akun user itu sendiri** (dikenakan ke kredit user) lewat
`POST /api/v1/auth/keys` dengan `code` + `code_verifier`. Callback
localhost didukung di port berapa pun. Petunjuk penyimpanan resmi mereka:
terenkripsi di server / OS keychain di desktop — di DAMAR: vault DPAPI
Core. Kunci tidak kedaluwarsa secara bawaan (user bisa mengatur expiry
saat otorisasi dan bisa mencabut kapan pun); "refresh" pada jalur ini
berarti validasi berkala (`GET /api/v1/key`) — kunci yang dicabut user
terdeteksi sebagai status `invalid` dan remedy-nya adalah login ulang.

### Anthropic — DILARANG untuk pihak ketiga ❌ (tidak dibangun)

Halaman legal Claude Code Anthropic menyatakan eksplisit: OAuth
(subscription Free/Pro/Max) hanya untuk Claude Code dan aplikasi native
Anthropic; pengembang pihak ketiga **tidak diizinkan** menawarkan login
Claude.ai di aplikasinya atau merutekan permintaan lewat kredensial
langganan atas nama user; pengembang juga tidak boleh mengumpulkan /
menyimpan / mengantarai kredensial atau token sesi Claude.ai. Penegakan
aktif sejak Februari–April 2026 (token pihak ketiga berhenti menarik
langganan; lihat laporan The Register 2026-02-20 dan halaman legal
Claude Code). Kesimpulan: DAMAR tidak membangun login Claude. Jalur resmi
untuk produk di atas Claude adalah **API key** (Claude Console / cloud) —
tetap didukung penuh lewat Add provider. (Pola terpisah yang diizinkan
ketentuan: menjalankan binary `claude` resmi tanpa modifikasi dengan
login user sendiri — itu jalur eksekutor eksternal DAMAR yang sudah ada,
bukan login OAuth di dalam DAMAR.)

### OpenAI — program partner/OSS, bukan aliran bebas ⚠️ (desain, belum dibangun)

"Sign in with ChatGPT" untuk pemakaian plan di aplikasi lain dibuka
OpenAI pada DevDay 29 September 2026 untuk **partner bernama dan
integrasi open-source terdaftar** lewat alur resmi mereka; aplikasi
berbayar/hosted masuk lewat formulir ketertarikan, dan app-server auth
"dinyatakan tidak pernah diizinkan untuk layanan komersial atau hosted".
Jadi jalurnya sah **di dalam programnya**, bukan aliran publik yang bisa
langsung dipakai aplikasi mana pun. DAMAR (open source, berjalan lokal)
adalah kandidat program open-source itu, tetapi pendaftarannya adalah
langkah manusia/owner dan parameter resminya harus diikuti persis dari
dokumentasi pengembang OpenAI saat pendaftaran dilakukan. Status: desain
siap (kerangka OAuth yang sama seperti OpenRouter: start → callback
localhost tervalidasi state → token di vault → identitas di Dashboard →
putuskan), implementasi menunggu keputusan owner untuk mendaftar ke
program OpenAI. Jalur resmi sementara: **API key** OpenAI lewat
Add provider.

## Yang diimplementasikan (paket ini)

- `apps/desktop/src/core-host/oauth-login.cjs` — service OAuth generik
  dengan definisi provider OpenRouter: start (PKCE S256 + state, verifier
  tidak pernah keluar modul), callback (validasi state, single-use,
  ≤10 menit; penolakan user → `OAUTH_DENIED` tanpa menyimpan apa pun),
  exchange, identitas (`GET /api/v1/key`), validasi kunci, disconnect.
- Penyimpanan: kunci hanya di vault Core (key-store DPAPI,
  id `oauth-openrouter`). Tidak di file settings, tidak di log, tidak di
  respons API mana pun (status hanya membawa metadata identitas).
- Sinkronisasi provider: saat terhubung, kunci ditambahkan ke pool kunci
  koneksi `openrouter` di provider registry (bila koneksi itu ada —
  dibuat lewat Add provider preset OpenRouter) sehingga koneksi hasil
  login menjadi provider yang bisa dipilih dengan katalog model
  OpenRouter (termasuk model OpenAI/Claude yang tersedia lewat
  OpenRouter). Kid hasil sinkronisasi disimpan di vault untuk dicabut
  bersih saat disconnect.
- Rute: `GET /api/r9/oauth` (status), `POST /api/r9/oauth/openrouter/
  start|check|disconnect` — Owner-only; callback
  `GET /oauth/openrouter/callback` di server Core (tanpa kredensial DAMAR
  secara desain — `state` sekali-pakai adalah bukti CSRF-nya, pola
  standar OAuth localhost).
- Control Dashboard (view Providers): kartu "Login dengan akun (OAuth)"
  — status koneksi + identitas akun, tombol Login / Putuskan koneksi.
- Uji: endpoint OAuth tiruan (mock) — alur sukses, penolakan user, kode
  kedaluwarsa, state palsu, kunci dicabut → status invalid, disconnect,
  dan invarian tidak ada rahasia di log/output.

Sumber riset: dokumentasi resmi OpenRouter (OAuth PKCE, diperbarui
2026-11-19); halaman legal & kepatuhan Claude Code (Anthropic);
liputan DevDay 2026 tentang Sign in with ChatGPT plan usage (program
partner + open-source terdaftar) dan klarifikasi kebijakan OpenAI untuk
klien pihak ketiga.

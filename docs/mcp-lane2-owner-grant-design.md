# Desain: Jalur Legal Principal MCP ke Sesi Manager Lane 2 via Owner Grant

Status: RANCANGAN + PROTOTIPE TERISOLASI (menunggu ratifikasi owner sebagai
keputusan arsitektur). Ditulis 2026-11-23 malam, sesi keputusan owner
(22:08 WIB: jalur auth MCP Lane 2 "gas" untuk dilanjutkan).
Kode prototipe: `src/mcp/ownerGrant.js` + `tests/safety/mcpOwnerGrant.test.js`
— SENGAJA belum diimpor komposisi produksi mana pun.

## 1. Fakta yang terbukti dari kode (bukan asumsi)

1. `Manager.handle()` memanggil `capturedLane2.authenticate(evidence)`.
   Former Manager hanya menerima `authProof.kind` = `owner-proof` /
   `admin-proof` (`src/manager/internal/managerBootstrap.js`); verifier
   produksi `makeAuthVerifier` di `src/authority/ownerTrustComposition.js`
   memverifikasi tanda tangan Ed25519 satu kali pakai atas challenge.
   Tanpa bukti itu: `AUTHENTICATION_REQUIRED`, fail-closed. (Temuan A2,
   terverifikasi ulang sesi ini.)
2. `selfSignOwnerProof()` memang ada, tetapi cakupannya tertulis eksplisit:
   "canonical HTTP surface only … ONLY where the caller is already
   token-authenticated on the console surface", dan ia meng-mint principal
   OWNER. Memakainya untuk MCP berarti (a) meluaskan cakupan tersertifikasi
   fungsi itu, dan (b) memberi principal owner penuh kepada pemegang token
   pekerja — melanggar hak minimum. BUKAN jalur yang dipilih.
3. Sistem grant ACC (`src/authority/evaluate.js`, `delegation.js`) adalah
   lapisan OTORISASI atas identitas yang SUDAH terautentikasi
   (`identity.principal` harus sama dengan `grant.subject`); ia tidak
   mengautentikasi siapa pun. Jadi "sudah ada grant" tidak dengan sendiri
   membuka sesi Manager.
4. Ceremony binding kanal (`ownerTrust/binders.js`) mengikat identitas
   kanal ke principal memakai owner proof pada saat binding, tetapi
   binding itu tidak menjadi bukti yang diterima `authenticate` Lane 2
   Manager. Tidak ada jalur legal yang sudah jadi.

Kesimpulan: yang hilang tepat satu hal — satu KIND BUKTI BARU di verifier
autentikasi kanonik. Semua komponen lain (grant, allowlist, gate,
binding agent) sudah ada atau dibangun di lapisan adapter.

## 2. Rancangan (perubahan produksi minimum, untuk diratifikasi)

### 2.1 Bukti baru: `grant-proof`
ManagerRequest boleh membawa `authProof` kind ketiga, `grant-proof`,
berisi: `{ grantId }` + bukti kepemilikan (proof of possession) atas kunci
worker yang terikat di grant. Grant sendiri TIDAK dikirim klien sebagai
sumber kebenaran — ia di-rehydrate dari store oleh verifier (keputusan
mencerminkan state grant TERKINI: revokasi/expired langsung berlaku,
mengikuti doktrin `canonicalComposition.js`).

### 2.2 Grant (disimpan di store ACC sebagai capability grant)
- `subject` = principal MCP, terikat identitas token (`mcp:<tokenId>`)
  dan opsional `agentId` agentfed (identityBinding).
- `actions` = subset dari allowlist keras permukaan intent:
  `damar.submit_intent`, `damar.get_task_status`, `damar.cancel_task`,
  `damar.list_capabilities` (+ discovery read-only). Tidak bisa lebih.
- `restrictions`: `expiresAtMs` (TTL ≤ 90 hari, selaras
  `AGENT_SCOPE_TTL_MS`), `maxExecutions` opsional, kunci publik worker
  (Ed25519) untuk PoP.
- Penerbitan = tindakan owner: endpoint Console (pola route owner yang
  ada, di belakang proof ceremony owner yang sudah ada) atau CLI owner
  offline. Tanda tangan owner atas payload grant persis
  (format prototipe: `mcp-owner-grant.v1`, kanonikalisasi JSON deterministik).

### 2.3 Perubahan kode produksi yang dibutuhkan (daftar lengkap)
1. `src/manager/internal/managerBootstrap.js` — whitelist kind former:
   tambah `grant-proof` + validasi bentuknya (grantId + PoP).
2. `src/authority/ownerTrustComposition.js` — cabang verifier baru di
   `makeAuthVerifier`: rehydrate grant dari store, verifikasi tanda
   tangan owner + masa berlaku + PoP nonce satu kali pakai, lalu mint
   principal = `grant.subject` dengan hak sesi DIBATASI scope grant
   (bukan owner, bukan admin).
3. Adapter MCP (`src/mcp/index.js`) — meneruskan bukti grant dari sesi
   MCP ke ManagerRequest; tanpa grant yang sah, `tools/call` tetap
   `LEGACY_ACTION_ROUTE_DISABLED` (fail-closed, perilaku hari ini).
4. Surface penerbitan/revokasi grant untuk owner (Console) + audit
   Lane 4 mencatat principal `mcp` + grantId + sessionId.

### 2.4 Yang TIDAK berubah
- Verifikasi owner/admin proof: byte-identik, tidak dilemahkan.
- Hukum konstitusi: `MANAGER != AUTHORITY`, output eksternal bukan
  authority; principal grant tetap melewati Lane 2 evaluate per aksi
  dengan grant ACC-nya (defense in depth: autentikasi grant + otorisasi
  grant).
- Fail-closed di semua cabang baru.

## 3. Mengapa ini tetap keputusan arsitektur owner (bukan sekadar fitur)

Menambah kind bukti ke verifier autentikasi kanonik = menambah hukum
autentikasi di dalam cakupan sertifikasi R12C, walau aditif dan
fail-closed. STOP condition brief pekerja memang menunjuk persis ini.
Karena itu sesi ini berhenti di: rancangan tertulis (dokumen ini) +
prototipe terisolasi yang membuktikan mekanik grant-nya, dan TIDAK
menyentuh `src/authority/` atau former Manager.

## 4. Yang dibuktikan prototipe (`src/mcp/ownerGrant.js`)

- Penerbitan grant bertanda tangan owner (Ed25519 atas JSON kanonik),
  scope dipaksa subset allowlist keras, TTL dipaksa ≤ 90 hari.
- Verifikasi fail-closed: tanda tangan palsu, payload diubah, expired,
  belum berlaku, TTL invalid — semua deny berkode alasan.
- Gate batas-permintaan (inti policy A3): tool di luar allowlist keras
  ditolak; tool di luar scope grant ditolak; PoP kunci worker dengan
  nonce server satu kali pakai — replay ditolak.
- Tes: `tests/safety/mcpOwnerGrant.test.js` (13 tes, termasuk negatif:
  tanpa grant, palsu, tamper, expired, replay, eskalasi scope).

Yang TIDAK dibuktikan prototipe (memang di luar kuasanya): sesi Manager
sungguhan — itu hanya lahir setelah perubahan 2.3 diratifikasi dan
diimplementasikan, disusul A3–A5 dan wiring agentfed B1–B6 sesuai brief.

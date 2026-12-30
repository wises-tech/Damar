# Damar Finance Apps Script

Jembatan Google Sheets FinancialFlow ke Damar Core. Core tetap berjalan lokal
di PC owner, jadi arah sinkron utama adalah pull: Core menarik data dari web
app Apps Script milik owner. Push tersedia hanya bila owner membuka Core lewat
tunnel pribadinya sendiri.

## Pemasangan

1. Buka spreadsheet FinancialFlow, menu Extensions, Apps Script.
2. Tempel isi `Code.gs` dari folder ini, atau unduh dari Control Damar,
   Finance, panel Apps Script.
3. Di Control Damar buka Finance, panel Apps Script, tekan Buat token baru.
   Token tampil sekali. Salin saat itu juga.
4. Di Apps Script buka Project Settings, Script Properties, tambah
   `DAMAR_FINANCE_TOKEN` dengan token tadi. Jangan tulis token di kode.
5. Deploy, New deployment, Web app. Execute as: Me. Who has access: Anyone.
   Akses Anyone aman di sini karena endpoint menolak semua permintaan tanpa
   token yang cocok.
6. Salin URL `/exec`, tempel di Control Finance, tekan Simpan URL script.
7. Tempel token yang sama di kolom Token sinkron, tekan Sinkron sekarang.

Sinkron bersifat idempoten. Baris yang sama diperbarui di tempat, tidak
diduplikat. Setiap impor membuat backup store Finance di folder data Damar,
subfolder `backups`.

## Nama sheet yang dibaca

Transactions, Accounts, Categories, Budgets, Assets, Goals, Bills, Settings.
Baris pertama adalah header. Header FinancialFlow yang dikenal: ID, Date,
Type, Amount, Category, Account, Notes, Account Name, Balance, Currency,
Category Name, Budget, Budget Amount, Asset, Quantity, Buy Price, Current
Price, Current Value, Goal Name, Target Amount, Current Amount, Deadline,
Bill Name, Due Date, Status, Frequency, Key, Value.

## Push opsional

Bila Core dibuka lewat tunnel pribadi owner, isi Script Property
`DAMAR_CORE_PUSH_URL` dengan URL endpoint `/api/finance/sync/push`, lalu
jalankan `installPushTrigger()` sekali di editor Apps Script. Push memakai
header `X-Damar-Token`. Tanpa tunnel, abaikan bagian ini dan pakai pull.

## Keamanan

Token tidak pernah disimpan di Core, hanya hash SHA-256-nya. Token tidak ada
di kode Apps Script, hanya di Script Properties. Ganti token kapan pun dari
Control, token lama langsung tidak berlaku.

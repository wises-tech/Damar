# Demo automasi webhook: Make

Contoh skenario yang bisa dibangun di Make:

1. Trigger: Webhooks > Custom webhook menerima JSON.
2. Filter: lanjut hanya jika `status` sama dengan `paid`.
3. Aksi: kirim pesan konfirmasi melalui aplikasi pilihan.

Payload contoh:
```json
{"order_id":"ORD-1042","status":"paid","email":"demo@example.com"}
```

Catatan: ini rancangan demo, bukan skenario yang sudah dibuat atau dijalankan di akun Make. Untuk mengaktifkannya, buat custom webhook di Make, salin URL webhook, lalu kirim payload uji dari aplikasi sumber.

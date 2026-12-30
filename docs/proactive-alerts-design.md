# Desain Alert Proaktif Mata Dewa (Fase 6)

Dokumen desain mesin alert proaktif DAMAR: kerangka umum, sumber lokasi,
keluarga aturan bencana, saluran, dan disiplin minim-noise. Implementasi:
`apps/desktop/src/mata-dewa/proactive/` (engine, rules, composer, location
source, maps-link) + skema `alerts`/`watchPoints` di `feeds.cjs`.

Kendala desain yang mengikat:

- **Otonom.** Mesin berjalan sebagai bagian operasi kontinu Core, digerakkan
  detak internalnya sendiri. Alert terbit dari penilaian DAMAR, bukan dari
  permintaan user. Keterlibatan user hanya konfigurasi awal + persetujuan
  bila kebijakan saluran menuntutnya.
- **Open-source-general.** Tidak ada konteks personal siapa pun di kode,
  default, contoh, atau dokumen: nama, lokasi, tempat kerja, tautan peta
  privat, kredensial — semua hanya hidup sebagai konfigurasi privat user.
  Default bawaan netral; contoh memakai data fiktif.
- **Atribusi wajib.** Setiap alert menyebut sumber datanya. Peringatan resmi
  diteruskan apa adanya dengan atribusi (lihat aturan tsunami di bawah).
- **Batas data.** Hanya data publik/terbuka + aset user sendiri. Sistem
  internal pihak ketiga (mis. SCADA perusahaan user) di luar cakupan.

## 1. Nilai: peringatan dini last-mile personal

Peringatan dini bencana resmi umumnya berhenti di tingkat wilayah; yang
sampai ke orang per orang — dihitung terhadap posisi dan titik pantau orang
itu, dalam bahasa natural, dengan lead time dan saran tindakan singkat —
masih jadi celah, termasuk di Indonesia. DAMAR (dan DAMAR Mobile sebagai
ujung penerimanya) diposisikan mengisi celah last-mile itu: meneruskan +
melokalisasi peringatan resmi dan sinyal publik terhadap lokasi user.

## 2. Sumber lokasi (location-source.cjs)

Dua sumber, keduanya dikendalikan penuh dari konfigurasi terpusat Core:

- **GPS node mobile** — posisi aktual user dari node DAMAR Mobile yang
  terdaftar (bila terpasang + izin aktif). Freshness eksplisit: posisi lebih
  tua dari ambang berlabel *stale* dan penilaian + pesan alert mengakuinya.
  GPS per node bisa dimatikan dari konfigurasi.
- **Titik pantau (watch points)** — lokasi bernama di konfigurasi terpusat:
  `areas` feed Mata Dewa + daftar `watchPoints` khusus. Tiap titik punya
  profil:
  - `personal` — lokasi personal (rumah, kantor, keluarga).
  - `asset` — aset infrastruktur milik user sendiri (tower, gudang, kebun,
    situs — fitur umum untuk siapa pun). Aturan pantau mengikuti profil.

Tanpa lokasi terkonfigurasi, alert berbasis lokasi TIDAK terbit dan status
`NO_LOCATION` tercatat — lokasi tidak pernah dikarang.

Pembuatan titik pantau: manual (nama + koordinat) atau **impor tautan
Google Maps** (maps-link.cjs, resolusi di Core): tautan pin/koordinat →
satu titik; tautan My Maps → ekspor KML publiknya diurai, tiap placemark
jadi titik pantau (nama dari peta; area → centroid berlabel `area`). Ini
jalur utama pembuatan titik aset massal (puluhan titik sekaligus). URL asal
tersimpan sebagai provenance (`sourceUrl`). Tautan yang tidak bisa diurai
gagal dengan kode jelas; koordinat tidak pernah ditebak.

## 3. Keluarga aturan bencana

Sumber resmi kelas satu dalam desain: **BMKG** (gempa + cuaca ekstrem,
termasuk flag berpotensi tsunami sebagaimana diterbitkan BMKG), **PVMBG**
(status gunung api), di samping USGS, MET Norway/Open-Meteo, NASA FIRMS,
dan Sentinel-2 (Copernicus/ESA). Semua sumber publik resmi.

| Aturan | Profil | Sinyal | Status |
|---|---|---|---|
| `quake-near` | personal + asset | Gempa ≥ ambang magnitudo dalam radius titik/GPS, jendela umur terbatas (USGS; sumber BMKG menyusul sebagai input setara) | TERIMPLEMENTASI (bukti) |
| `weather-storm` | personal + asset | Prediksi hujan lebat/badai petir/angin kencang dalam jendela N jam ke depan di titik (MET Norway) | TERIMPLEMENTASI (bukti) |
| `bmkg-extreme-weather` | personal + asset | Peringatan cuaca ekstrem resmi BMKG yang wilayahnya memuat titik/GPS | Desain — antrean (verifikasi endpoint publik BMKG + pemetaan wilayah peringatan ke titik) |
| `volcano-status` | personal + asset | Kenaikan status aktivitas gunung api PVMBG dalam radius titik | Desain — antrean (feed status PVMBG + katalog koordinat gunung) |
| `tsunami-relay` | personal + asset | Flag berpotensi tsunami dari sumber resmi (BMKG) untuk gempa yang relevan dengan titik | Desain — antrean. PRINSIP: DAMAR meneruskan + melokalisasi peringatan resmi apa adanya dengan atribusi; DAMAR TIDAK menerbitkan penilaian tsunami sendiri |
| `fire-near` | asset | Hotspot NASA FIRMS dalam radius titik aset | TERIMPLEMENTASI (aturan; live bergantung kunci FIRMS user) |
| `imagery-observation` | asset | Citra Sentinel-2 baru per titik aset dicatat sebagai OBSERVASI berkala | TERIMPLEMENTASI sebagian (aturan + pencatatan; penarikan live antre — host STAC publik perlu keputusan allowlist egress). Observasi bukan klaim perubahan/kerusakan; eskalasi tetap penilaian berantai bukti |

Aturan baru ditambahkan tanpa mengubah mesin: daftarkan fungsi evaluasi
murni + provider inputnya.

## 4. Tempat tinggal mesin: PC atau HP (topologi)

Logika penilaian mesin ini **residence-agnostic**: fungsi evaluasi yang sama
berjalan di Core PC maupun di Core ringan di HP pada mode standalone DAMAR
Mobile — yang berbeda hanya tempat tinggalnya (provider input dan saluran
menyesuaikan perangkat). Karena itu engine dibangun murni di atas injeksi
`getSettings / getProfile / getGps / providers / channels`, tanpa
ketergantungan khusus PC. Topologi lengkap (standalone / berpasangan-PC /
berpasangan-multi dengan satu otoritas logis) dirumuskan di dokumen konsep
mobile.

## 5. Mesin (proactive-alerts.cjs)

Siklus per detak: resolusi lokasi → ambil input per aturan (provider) →
evaluasi aturan per lokasi → dedupe (satu peristiwa = satu alert; terbit
ulang hanya bila berubah material, mis. severity naik) → gerbang jam tenang
(severity `critical` tetap lewat; selain itu ditunda, bukan dibuang) →
komposisi pesan dari data peristiwa (alert-composer.cjs: fakta + lead time
+ sumber + saran tindakan; sapaan dari field sapaan konfigurasi profil —
tidak ada kata sapaan tertanam di kode) → kirim ke saluran terkonfigurasi →
catat di log pengiriman internal.

Saluran:

- **Notch** — saluran internal pertama (hook pengiriman + log internal).
- **Telegram / WhatsApp** — abstraksi saluran eksternal; kredensial + tujuan
  adalah konfigurasi DAMAR sendiri (bukan milik sistem lain). Belum
  terkonfigurasi → status `ready` (siap diaktifkan), pengiriman dicatat
  sebagai ready, tidak dikirim ke mana pun.
- **DAMAR Mobile** — ujung penerima last-mile (lihat dokumen konsep mobile):
  alert Fase 6 adalah muatan utama node mobile.

Kriteria lulus per aturan (antrean terukur): fixture memicu pada skenario
di atas ambang dan diam di bawah ambang; satu uji live per sumber resmi
setelah endpoint terverifikasi; atribusi tampil di pesan; dedupe + jam
tenang teruji seperti aturan bukti.

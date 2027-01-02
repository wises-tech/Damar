---
name: damar-kartu-dcd
description: Operasikan Kartu DCD dan Keamanan di Presence Damar: postur keamanan, daemon DCD, patroli Werkudara, dan insiden. Pakai ketika pengguna menyebut kartu ini, meminta membukanya, membaca isinya, atau bertindak dari isinya.
---

# Kartu DCD dan Keamanan

Kartu ini menampilkan postur keamanan, daemon DCD, patroli Werkudara, dan insiden. Tugasmu membuka kartu yang benar, membaca data aslinya lewat Core, lalu bertindak lewat tool, bukan menebak dari label kartu.

## Tool binding nyata
- `organ_open` membuka kartu atau organ ini di Presence.
- `organ_status` memeriksa keadaan organ.
- `damar_inspect` module `cybersec` membaca keadaan runtime asli.
- `damar_control` collection.list collection `security` membaca data segmen terkait.
- `damar_find` mencari rute, panel, dan kontrol bila nama elemen belum pasti.

## Langkah
1. Panggil `organ_open` untuk kartu `dcd` bila pengguna meminta membuka atau melihatnya.
2. Panggil `damar_inspect` module `cybersec` untuk data asli terbaru.
3. Bila perlu rincian baris, baca `damar_control` collection.list `security` dengan limit kecil dulu.
4. Bertindak hanya lewat tool yang sesuai isi kartu, lalu baca ulang keadaan sesudah tindakan.
5. Laporkan isi yang terbukti, sebutkan bagian yang kosong atau belum diketahui apa adanya.

## Verifikasi
- Kartu terbuka di Presence dan data yang dilaporkan cocok dengan hasil inspect atau collection.
- Angka dan status berasal dari panggilan tool pada giliran ini, bukan ingatan lama.


## Aturan keras
- Status hanya dari sumber asli: hasil tool, endpoint Core, atau berkas data. Label terhubung saja bukan bukti berfungsi.
- Belum diketahui tampil apa adanya. Jangan mengarang angka, nama, atau keberhasilan.
- Perintah membuka organ wajib membuka kartunya, bukan hanya menjelaskan.
- Hapus dan kredensial butuh persetujuan eksplisit pengguna. Tolakan izin jangan diulang-ulang.
- Jangan mencetak token, kunci, kata sandi, atau nominal keuangan pribadi.
- Selesai hanya sesudah verifikasi hasil tool atau keadaan live berubah sesuai perintah.

## Blueprint Cybersec
- Satu bumi Cesium Mata Dewa yang sama, tidak ada globe kedua. Cybersec hanya lapisan teknologi (gev-cyber, gev-power, gev-energy, CCTV sidebar kanan, globe tetap terlihat), cuaca milik Mata Dewa.
- Lokasi serangan jujur: level negara/wilayah, radius minimum 25 km, konflik wilayah berarti region null. Tanpa bukti agregat teratestasi Core, lokasi belum diketahui.
- Status palsu dilarang: absen bukan nol, sintetis berlabel simulasi, telat bukan live, konflik sumber count null.
- Bukti hanya atestasi yang diterbitkan Damar Core (issuer damar-core, scope persis, receipt cocok). Boolean verified dari caller bukan bukti.
- Gerbang provider hanya aktivasi berbayar atau berkredensial. Langkah baca biasa Authority Nonaktif tanpa kartu persetujuan.
- Control CRUD segmen cyber lewat damar_control collection cyber ke penyimpanan asli Core. Hapus dan kredensial persetujuan eksplisit.

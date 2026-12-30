# Audit prioritas Damar, 2026-12-31

## Source of truth
Root `src/` adalah source of truth. `apps/desktop/core-snapshot/` adalah artefak lama yang di-ignore git dan sudah menyimpang: root 1.244 JS, snapshot 1.211 JS, 39 hanya root, 6 hanya snapshot. Jangan edit snapshot sebagai source. Keputusan owner tersisa: hapus snapshot, resync sebagai artefak build, atau arsipkan di luar tree.

## Perlindungan codebase
Backup lokal terverifikasi di `D:\Damar\codebase-protection-20261231-0103`: 27.067 file, 3.388.693.778 byte, manifest SHA-256 27.067 baris. `.env` asli, data, logs, node_modules, target, snapshot duplikat, dan finance owner tidak ikut. Ini perlindungan kehilangan lokal, bukan pengganti keputusan commit/push owner. Repo publik tetap runtime-only; full source belum ter-track di branch main (38 tracked).

## Gerbang nyata
- `npm run check`: filesystem nyata src/apps/scripts/tests/rust, snapshot dikecualikan. Hasil 2026-12-31: 2.108 JS dan 1.591 Python OK.
- `npm run test:safety`: 66 file safety, 573 lulus, 0 gagal, 4 skip.
- `npm run test:full`: seluruh `tests/**/*.test.js`, tersedia eksplisit dan belum diklaim hijau pada audit ini.
- `npm test` dan `npm run test:runtime`: gerbang runtime publik, kini sintaksnya memeriksa pohon lokal nyata bila dijalankan lokal.
- `npm run audit`: laporan source of truth, tracked/untracked, divergensi snapshot, jumlah tes, dependensi, file terbesar.

## Authority
Keputusan owner: mode Nonaktif untuk langkah biasa, kredensial dan penghapusan tetap persetujuan eksplisit. README dan status dikoreksi ke aturan itu. `workspace_shell` tetap tidak sandboxed dan dinyatakan apa adanya.

## Rencana refactor file raksasa, terukur
Jangan bongkar sekaligus. Urutan aman per file: karakterisasi tes modul, ekstrak fungsi murni/konstanta/skema dulu, satu irisan per perubahan, `npm run check` dan `npm run test:safety` sesudah tiap irisan, target awal turun 20 sampai 30 persen tanpa mengubah API publik.
1. `src/cyber/contracts.js` 142.554 byte: pisah skema, konstanta, validator.
2. `src/integration/canonicalRuntimeComposition.js` 131.733 byte: pisah registrasi organ, provider, route.
3. `src/action/bootstrap.js` 123.273 byte: pisah registrasi tool per keluarga.
4. `src/action/internal/verificationBootstrap.js` 84.214 byte: pisah verifier per domain.
5. `src/services/aiRuntimeService.js` 76.285 byte: pisah katalog tool, seleksi, eksekusi.
6. Berikutnya BodySchema, managerBootstrap, RuntimeExecutor, presenceRuntime dengan pola sama.

## Keputusan owner tersisa
1. Full source commit ke repo ini, atau publikasi runtime-only dipindah remote/branch terpisah dan full source repo privat.
2. Snapshot dihapus, di-resync, atau diarsipkan.
3. `npm run test:full` dijadikan gerbang wajib berkala atau hanya safety plus runtime.

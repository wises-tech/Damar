"use strict";

/**
 * Helper eksekusi proses OS untuk komposisi di luar `src/integration`.
 *
 * `src/integration/*` adalah lapisan perekat yang tidak boleh mengimpor
 * jalur eksekusi (child_process) secara langsung. Helper ini menjaga
 * satu-satunya pemanggil `execFile` untuk kebutuhan pembacaan bukti
 * host (mis. netstat/tasklist) tetap terisolasi dan dibatasi timeout.
 */

const { execFile } = require("node:child_process");

/**
 * Jalankan proses dan kembalikan stdout sebagai teks.
 *
 * @param {string} file      executable (tanpa shell)
 * @param {string[]} args   argumen
 * @param {number} [timeoutMs=12000]
 * @returns {Promise<string>}
 */
function execText(file, args, timeoutMs = 12_000) {
    return new Promise((resolve, reject) => {
        execFile(
            file,
            args,
            {
                windowsHide: true,
                timeout: timeoutMs,
                maxBuffer: 8 * 1024 * 1024
            },
            (err, stdout) => {
                if (err) reject(err);
                else resolve(String(stdout || ""));
            }
        );
    });
}

module.exports = { execText };

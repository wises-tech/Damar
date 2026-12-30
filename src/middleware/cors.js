/**
 * CORS untuk Damar Console.
 *
 * Renderer Electron memuat berkas lewat file://, sehingga
 * Origin-nya "null" — tidak bisa dicocokkan dengan allowlist
 * berbasis host. Dulu origin apa pun dipantulkan apa adanya
 * (`origin ?? "*"`), sehingga halaman web mana saja dapat membaca
 * balasan API. Sekarang hanya origin lokal yang dikenal dan origin
 * tambahan dari env yang diberi header CORS; pengamanan sesungguhnya
 * tetap di token (lihat core/auth/tokenCompare.js).
 *
 * Origin yang diizinkan:
 *   - "null" (Electron file:// / opaque origin);
 *   - http(s)://localhost|127.0.0.1|[::1] pada port apa pun;
 *   - daftar tambahan dari DAMAR_CORS_ORIGINS (pisahkan koma).
 *
 * Tanpa header Origin (klien non-browser / same-origin) tidak diberi
 * header CORS dan permintaan tetap dilayani seperti biasa.
 */

const EXTRA_ALLOWED = Object.freeze(
    String(process.env.DAMAR_CORS_ORIGINS ?? "")
        .split(",")
        .map((item) => item.trim().replace(/\/+$/, ""))
        .filter(Boolean)
);

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isAllowedOrigin(origin) {

    if (typeof origin !== "string" || origin === "") return false;

    if (origin === "null") return true;

    if (EXTRA_ALLOWED.includes(origin)) return true;

    try {
        const url = new URL(origin);
        if (url.protocol !== "http:" && url.protocol !== "https:") return false;
        return LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
    } catch {
        return false;
    }

}

module.exports = (req, res, next) => {

    const origin = req.headers.origin;

    res.setHeader("Vary", "Origin");

    if (isAllowedOrigin(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
    }

    res.setHeader(
        "Access-Control-Allow-Methods",
        "GET,POST,PUT,PATCH,DELETE,OPTIONS"
    );

    // X-Damar-Channel WAJIB terdaftar di sini.
    //
    // Header kustom apa pun memicu preflight, dan preflight yang tidak
    // mendaftarkannya membuat browser MEMBATALKAN permintaannya — bukan
    // sekadar membuang headernya. Karena Console menyertakan header ini
    // di SETIAP panggilan (supaya Damar tahu percakapan berlangsung di
    // kanal mana), melewatkannya di sini akan mematikan seluruh Console
    // sekaligus, bukan satu fitur saja.
    // X-Aether-Channel = ejaan LAMA, DEPRECATED; tetap didaftarkan
    // supaya klien pra-rename tidak dibatalkan oleh preflight.
    res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type,Authorization,X-Damar-Channel,X-Aether-Channel"
    );

    res.setHeader("Access-Control-Max-Age", "86400");

    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }

    next();

};

module.exports.isAllowedOrigin = isAllowedOrigin;

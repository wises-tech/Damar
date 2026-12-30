// Kontrak perintah global `damar` + bootstrapper install dari sumber.
// Tujuan: siapa pun yang clone repo lalu menjalankan alur install
// terdokumentasi (scripts/setup.ps1 -> scripts/setup-cli.js) mendapat
// perintah `damar` yang jalan dari folder mana pun, shortcut desktop,
// dan model voice lokal — tanpa langkah khusus mesin siapa pun.
// Tes ini hermetik: hanya memeriksa wiring repo (bin, skrip setup,
// manifest hash, konfigurasi installer produk) dan perilaku CLI dari
// CWD asing; pendaftaran PATH/model sesungguhnya dibuktikan oleh
// simulasi clean-clone di CLI-GLOBAL.md, bukan oleh unit test.

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("bin package.json memetakan `damar` ke entry CLI kanonis", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.bin?.damar, "src/cli/index.js");
    assert.ok(fs.existsSync(path.join(ROOT, "src", "cli", "index.js")), "entry CLI harus ada");
});

test("entry CLI punya shebang node (prasyarat shim npm link)", () => {
    const first = read("src/cli/index.js").split(/\r?\n/)[0];
    assert.equal(first.trim(), "#!/usr/bin/env node");
});

test("skrip setup terdaftar: setup:cli + setup:voice + bootstrapper setup.ps1", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.scripts?.["setup:cli"], "node scripts/setup-cli.js");
    assert.equal(pkg.scripts?.["setup:voice"], "node scripts/setup-voice.js");
    for (const f of ["scripts/setup.ps1", "scripts/setup-cli.js", "scripts/setup-voice.js"]) {
        assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} harus ada`);
    }
    // Bootstrapper pra-Node: mengunduh Node portable dari sumber resmi
    // dengan hash yang dipin, lalu menyerahkan ke setup-cli.js.
    const ps = read("scripts/setup.ps1");
    assert.match(ps, /nodejs\.org/);
    assert.match(ps, /57f71ab3652e797d84acddc79c81cc9ff1c6ddb2a1974cdb83f00fee9bff4c73/);
    assert.match(ps, /setup-cli\.js/);
});

test("setup-cli.js adalah bootstrapper audit->provision->laporan", () => {
    const src = read("scripts/setup-cli.js");
    assert.match(src, /vcruntime140/i);            // audit runtime VC++
    assert.match(src, /setup-report\.json/);      // laporan preflight tertulis
    assert.match(src, /"link"/);                   // pendaftaran perintah global
    assert.match(src, /Damar\.lnk/);               // shortcut desktop + Start Menu
    assert.match(src, /setup-voice\.js/);          // langkah model voice
    for (const f of ["scripts/setup-cli.js", "scripts/setup-voice.js"]) {
        const r = spawnSync(process.execPath, ["--check", path.join(ROOT, f)], { encoding: "utf8" });
        assert.equal(r.status, 0, `${f} harus lolos node --check: ${r.stderr}`);
    }
});

test("setup mengisolasi npm dari ~/.npmrc pengguna + laporan tertulis walau abort", () => {
    const src = read("scripts/setup-cli.js");
    // npm >= 12: allow-scripts dari ~/.npmrc bocor lewat env ke npm
    // nested dependensi (EALLOWSCRIPTS) — setup mengisolasi userconfig.
    assert.match(src, /NPM_CONFIG_USERCONFIG/);
    // Abort fatal (mis. npm install gagal) tetap menulis laporan
    // preflight, bukan keluar tanpa jejak.
    assert.match(src, /report\.error/);
    assert.match(src, /writeReport\(\)/);
});

test("package.json mengizinkan skrip rantai `node` (preinstall node-bin-setup)", () => {
    // Tanpa pin ini preinstall `node` dilewati diam-diam (unreviewed)
    // dan node-win-x64 tidak pernah terpasang: install tampak sukses
    // tapi dependensi `node` rusak.
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.allowScripts?.["node@26.5.1"], true);
    const snap = JSON.parse(read("apps/desktop/core-snapshot/package.json"));
    assert.equal(snap.allowScripts?.["node@26.5.1"], true);
});

test("setup-voice.js membawa manifest model terpin hash resmi", () => {
    const src = read("scripts/setup-voice.js");
    assert.match(src, /ggml-base\.bin/);
    assert.match(src, /ggml-small\.bin/);
    assert.match(src, /1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b/); // ggml-small vs etag HF
    assert.match(src, /Supertone\/supertonic-3/);
    assert.match(src, /id_ID-news_tts-medium\.onnx/);
    assert.match(src, /--check/);                  // mode verifikasi tanpa unduh
});

test("alur clone memasang ikon brand repo yang sudah ada", () => {
    assert.ok(fs.existsSync(path.join(ROOT, "apps", "desktop", "src", "control", "damaricon-clean.png")),
        "PNG brand untuk ikon shortcut harus ada");
});

test("installer produk membuat shortcut desktop Presence + Start Menu", () => {
    const iss = read("apps/desktop/release/installer/damar.iss");
    const desktopLine = iss.split(/\r?\n/).find(l => l.includes("{autodesktop}"));
    assert.ok(desktopLine, ".iss harus membuat shortcut desktop");
    assert.match(desktopLine, /\\Damar"/, "shortcut desktop harus bernama Damar");
    assert.match(desktopLine, /presence/, "shortcut desktop harus membuka Presence");
    assert.match(iss, /\{userprograms\}\\DAMAR\\DAMAR Presence"/, "entri Start Menu Presence dipertahankan");
});

test("CLI menjawab --help dari CWD asing tanpa menulis berkas liar", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "damar-cli-cwd-"));
    try {
        const r = spawnSync(process.execPath,
            [path.join(ROOT, "src", "cli", "index.js"), "--help"],
            { cwd: tmp, encoding: "utf8", timeout: 30000 });
        assert.equal(r.status, 0, `--help harus exit 0: ${r.stderr}`);
        assert.match(r.stdout, /Damar CLI/);
        assert.deepEqual(fs.readdirSync(tmp), [], "tidak boleh ada berkas baru di CWD asing");
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

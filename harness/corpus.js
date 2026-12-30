"use strict";
/* Generator korpus uji voice: sintesis Piper -> WAV 16 kHz (jalur produksi). */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const engines = require("../src/voice/local/engines");

const OUT = path.join(__dirname, "corpus");
fs.mkdirSync(OUT, { recursive: true });

const COMMANDS = [
    ["cmd01", "Damar, tolong nyalakan lampu di ruang tamu."],
    ["cmd02", "Jam berapa sekarang?"],
    ["cmd03", "Putar musik yang tenang di Spotify."],
    ["cmd04", "Ingatkan aku rapat besok pukul sembilan pagi."],
    ["cmd05", "Bagaimana cuaca di Bogor hari ini?"],
    ["cmd06", "Matikan komputer setelah unduhan selesai."],
    ["cmd07", "Buka aplikasi catatan dan tulis daftar belanja."],
    ["cmd08", "Kirim pesan ke ibu bahwa aku pulang terlambat."],
    ["cmd09", "Jadwalkan pertemuan dengan tim pada hari Jumat."],
    ["cmd10", "Tolong kecilkan volume suara menjadi dua puluh persen."],
    ["cmd11", "Carikan berita teknologi terbaru pagi ini."],
    ["cmd12", "Hitung berapa tiga ratus lima puluh ribu dikali dua belas."],
    ["cmd13", "Terjemahkan kalimat ini ke bahasa Inggris."],
    ["cmd14", "Simpan catatan ini dengan judul rencana liburan keluarga."]
];

const WAKE_POS = [
    ["wake01", "Damar", {}],
    ["wake02", "Hei Damar", {}],
    ["wake03", "Hai Damar", {}],
    ["wake04", "Damar, dengarkan aku", {}],
    ["wake05", "Hei Damar, bangun", {}],
    ["wake06", "Damar", { lengthScale: 0.85 }],
    ["wake07", "Hei Damar", { lengthScale: 1.2 }],
    ["wake08", "Damar", { lengthScale: 1.0, gain: 0.45 }],
    ["wake09", "Hei Damar", { lengthScale: 1.0, gain: 0.6 }],
    ["wake10", "Damar, tolong sebentar", {}]
];

const WAKE_NEG = [
    ["neg01", "Damai itu indah dan menenangkan hati."],
    ["neg02", "Kamaruddin sedang pergi ke pasar pagi ini."],
    ["neg03", "Kamar itu bersih sekali setelah dibersihkan."],
    ["neg04", "Aku gemar membaca buku di sore hari."],
    ["neg05", "Dasar anak nakal, jangan berisik."],
    ["neg06", "Besok kita berangkat ke kantor lebih pagi."],
    ["neg07", "Tolong ambilkan air minum di dapur."],
    ["neg08", "Musik ini terlalu keras, kecilkan sedikit."],
    ["neg09", "Pertemuan dipindah ke hari Senin depan."],
    ["neg10", "Sudah makan siang atau belum?"]
];

function to16k(srcBuffer, { gain = 1 } = {}) {
    const tmpIn = path.join(OUT, "_tmp_in.wav");
    const tmpOut = path.join(OUT, "_tmp_out.wav");
    fs.writeFileSync(tmpIn, srcBuffer);
    const args = ["-y", "-i", tmpIn, "-ar", "16000", "-ac", "1"];
    if (gain !== 1) args.push("-af", `volume=${gain}`);
    args.push(tmpOut);
    execFileSync("ffmpeg", args, { stdio: "ignore" });
    const out = fs.readFileSync(tmpOut);
    fs.rmSync(tmpIn, { force: true }); fs.rmSync(tmpOut, { force: true });
    return out;
}

(async () => {
    const manifest = [];
    for (const [id, text] of COMMANDS) {
        const { audio } = await engines.synthesize(text);
        fs.writeFileSync(path.join(OUT, `${id}.wav`), to16k(audio));
        manifest.push({ id, kind: "command", text, file: `${id}.wav` });
        console.log("gen", id);
    }
    for (const [id, text, opts] of WAKE_POS) {
        const { audio } = await engines.synthesize(text, { lengthScale: opts.lengthScale ?? 1 });
        fs.writeFileSync(path.join(OUT, `${id}.wav`), to16k(audio, { gain: opts.gain ?? 1 }));
        manifest.push({ id, kind: "wake-pos", text, file: `${id}.wav` });
        console.log("gen", id);
    }
    for (const [id, text] of WAKE_NEG) {
        const { audio } = await engines.synthesize(text);
        fs.writeFileSync(path.join(OUT, `${id}.wav`), to16k(audio));
        manifest.push({ id, kind: "wake-neg", text, file: `${id}.wav` });
        console.log("gen", id);
    }
    // hening 2 dtk + noise 3 dtk (negatif non-ucapan)
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "2", path.join(OUT, "neg-silence.wav")], { stdio: "ignore" });
    manifest.push({ id: "neg-silence", kind: "wake-neg", text: "", file: "neg-silence.wav" });
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anoisesrc=d=3:c=pink:r=16000:a=0.4", "-ac", "1", path.join(OUT, "neg-noise.wav")], { stdio: "ignore" });
    manifest.push({ id: "neg-noise", kind: "wake-neg", text: "", file: "neg-noise.wav" });
    fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1));
    console.log(`korpus selesai: ${manifest.length} berkas`);
})().catch(e => { console.error("CORPUS FAIL:", e.message); process.exit(1); });

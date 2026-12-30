"use strict";
/* Matriks pengenalan pembicara: enroll 3 "pembicara" (Piper + varian pitch
 * via ffmpeg, diberi label jujur) -> identifikasi ucapan segar + unknown. */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const engines = require("../src/voice/local/engines");
const { SpeakerProfiles } = require("../src/voice/speaker/speakerProfiles");
const { extractEmbedding, cosineSim } = require("../src/voice/speaker/speakerEmbed");

const OUT = path.join(__dirname, "out", "speakers");
fs.mkdirSync(OUT, { recursive: true });

const ENROLL_TEXTS = [
    "Selamat pagi, saya mau memeriksa jadwal hari ini.",
    "Tolong nyalakan lampu dan putar musik yang tenang.",
    "Cuaca di luar sedang cerah dan angin bertiup sepoi-sepoi."
];
const TEST_TEXTS = [
    "Apakah ada pesan baru untuk saya pagi ini?",
    "Tolong matikan semua lampu sebelum kita pergi."
];

function variant(wavBuf, factor) {
    const fi = path.join(OUT, "_v_in.wav"), fo = path.join(OUT, "_v_out.wav");
    fs.writeFileSync(fi, wavBuf);
    // asetrate menggeser pitch+formant (identitas vokal berubah), atempo memulihkan durasi
    const af = factor === 1 ? "aresample=16000" : `asetrate=22050*${factor},aresample=22050,atempo=${(1 / factor).toFixed(3)}`;
    execFileSync("ffmpeg", ["-y", "-i", fi, "-af", af, "-ar", "16000", "-ac", "1", fo], { stdio: "ignore" });
    const out = fs.readFileSync(fo);
    fs.rmSync(fi, { force: true }); fs.rmSync(fo, { force: true });
    return out;
}
async function speak(text, factor) {
    const { audio } = await engines.synthesize(text);
    return variant(audio, factor);
}

(async () => {
    const dir = path.join(OUT, "vault");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const profiles = new SpeakerProfiles({ file: path.join(dir, "speakers.enc"), keyFile: path.join(dir, "speakers.key") });

    const speakers = [
        { id: "pemilik-uji", role: "owner", factor: 1.0, label: "Piper id_ID asli" },
        { id: "tamu-naik", role: "registered", factor: 1.18, label: "Piper pitch +18%" },
        { id: "tamu-turun", role: "registered", factor: 0.84, label: "Piper pitch -16%" }
    ];
    for (const sp of speakers) {
        const wavs = [];
        for (const t of ENROLL_TEXTS) wavs.push(await speak(t, sp.factor));
        profiles.enroll(sp.id, wavs, { role: sp.role });
        console.log("enroll", sp.id, sp.label);
    }

    const rows = [];
    const testCases = [
        ...speakers.map(sp => ({ expect: sp.id, factor: sp.factor, label: sp.label })),
        { expect: null, factor: 1.35, label: "Piper pitch +35% (tak terdaftar)" }
    ];
    // Sumbu suara yang BENAR-BENAR berbeda: sintesis formant (f0/formant lain
    // sama sekali) — analog orang lain, bukan varian pitch suara yang sama.
    const { encodeWavPcm16 } = require("../src/voice/providers/speechEnvelope");
    function synthVoiceWav(f0, formants, seed) {
        let s = seed >>> 0;
        const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
        const n = 2 * 16000;
        const out = new Float32Array(n);
        const jit = Array.from({ length: 8 }, () => rnd() * Math.PI * 2);
        for (let i = 0; i < n; i++) {
            const t = i / 16000;
            const gate = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t + jit[0]);
            let v = 0;
            for (let k = 1; k <= 24; k++) {
                const f = k * f0 * (1 + 0.003 * Math.sin(2 * Math.PI * 5 * t));
                let amp = 0.08;
                for (const F of formants) amp += Math.exp(-((f - F) ** 2) / (2 * 220 ** 2));
                v += (amp / k) * Math.sin(2 * Math.PI * f * t + jit[k % 8]);
            }
            out[i] = 0.5 * gate * v;
        }
        return encodeWavPcm16(out, 16000);
    }
    const synthD = [synthVoiceWav(150, [480, 1750], 11), synthVoiceWav(150, [480, 1750], 12), synthVoiceWav(150, [480, 1750], 13)];
    profiles.enroll("sintetis-d", synthD, { role: "registered" });
    speakers.push({ id: "sintetis-d" });
    console.log("enroll sintetis-d (formant f0=150)");
    for (const [label, wav, expect] of [
        ["sintetis-d segar", synthVoiceWav(150, [480, 1750], 19), "sintetis-d"],
        ["sintetis-e unknown", synthVoiceWav(210, [950, 2400], 21), null]
    ]) {
        const emb = extractEmbedding(wav);
        const scores = {};
        for (const sp of speakers) scores[sp.id] = +cosineSim(emb, profiles._profiles.get(sp.id).embedding).toFixed(3);
        const id = profiles.identify(wav);
        const correct = expect === null ? !id.known : id.speakerId === expect;
        rows.push({ expect: expect ?? "unknown", label, textIdx: -1, identified: id.speakerId, known: id.known, score: +id.score.toFixed(3), correct, scores });
        console.log(`${label}: -> ${id.speakerId ?? "unknown"} (${id.score.toFixed(3)}) known=${id.known} benar=${correct}`);
    }
    for (const tc of testCases) {
        for (let i = 0; i < TEST_TEXTS.length; i++) {
            const wav = await speak(TEST_TEXTS[i], tc.factor);
            const emb = extractEmbedding(wav);
            const scores = {};
            for (const sp of speakers) {
                const prof = profiles._profiles.get(sp.id);
                scores[sp.id] = +cosineSim(emb, prof.embedding).toFixed(3);
            }
            const id = profiles.identify(wav);
            const correct = tc.expect === null ? !id.known : id.speakerId === tc.expect;
            rows.push({ expect: tc.expect ?? "unknown", label: tc.label, textIdx: i, identified: id.speakerId, known: id.known, score: +id.score.toFixed(3), correct, scores });
            console.log(`${tc.label} teks${i}: -> ${id.speakerId ?? "unknown"} (${id.score.toFixed(3)}) benar=${correct}`);
        }
    }
    const acc = rows.filter(r => r.correct).length / rows.length;
    const result = { accuracy: acc, rows, profiles: profiles.list() };
    fs.writeFileSync(path.join(__dirname, "out", "speaker-matrix.json"), JSON.stringify(result, null, 1));
    console.log(`AKURASI MATRIKS: ${rows.filter(r => r.correct).length}/${rows.length} = ${acc}`);
})().catch(e => { console.error("SPEAKER FAIL:", e.message); process.exit(1); });

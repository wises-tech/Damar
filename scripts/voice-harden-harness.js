"use strict";

/**
 * voice-harden-harness — bukti hidup pengerasan pipeline percakapan
 * (VOICE-ID.md §13). Menjalankan skenario NYATA di mesin ini:
 *
 *   node scripts/voice-harden-harness.js firstaudio
 *   node scripts/voice-harden-harness.js stress --engine supertonic|piper --words 500|1500 --pace realistic|burst --rate 1|2
 *   node scripts/voice-harden-harness.js failure-kill
 *   node scripts/voice-harden-harness.js pathological
 *   node scripts/voice-harden-harness.js bargein --frame-ms 100|50
 *
 * Playback disimulasikan jujur: play() menunggu durasi envelope asli
 * WAV dibagi --rate (rate 1 = waktu nyata). Hasil JSON ditulis ke
 * stdout dan ke C:\Temp\voice-harden\ (atau $DAMAR_HARDEN_OUT).
 * Service Supertonic memakai port khusus harness (8131) dan selalu
 * dimatikan di akhir skenario.
 */

const fs = require("node:fs");
const path = require("node:path");

const engines = require("../src/voice/local/engines");
const { StreamingSpeaker, BargeInMonitor } = require("../src/voice/local/streaming");
const { computeEnvelope } = require("../src/voice/providers/speechEnvelope");

const OUT_DIR = process.env.DAMAR_HARDEN_OUT || "C:\\Temp\\voice-harden";
const SUPER_PORT = 8131;

function arg(name, fallback = null) {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function emit(name, data) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const file = path.join(OUT_DIR, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    console.log(JSON.stringify(data, null, 2));
    console.log(`[harness] hasil -> ${file}`);
}

// ---------------------------------------------------------- teks uji

// LCG deterministik agar teks identik di setiap run.
function lcg(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const SENTENCES = [
    "Tim lapangan melaporkan kondisi menara transmisi nomor {n} dalam keadaan stabil sejak pagi tadi",
    "Menurut data cuaca terbaru, peluang hujan di wilayah Bogor mencapai {n} persen pada sore hari",
    "Damar kemudian merangkum seluruh temuan itu menjadi satu laporan singkat yang mudah dibaca",
    "Harga kebutuhan pokok naik sekitar {d} persen dibandingkan bulan lalu, kata pedagang di pasar",
    "Setiap titik pantau diperiksa satu per satu, mulai dari fondasi, isolator, sampai kawat penghantar paling atas",
    "Kalau ada perubahan mencurigakan pada citra terbaru, sistem akan menandainya untuk diverifikasi lebih dulu",
    "Rapat koordinasi berikutnya dijadwalkan pukul {n} lewat seperempat, dan semua anggota diminta hadir tepat waktu",
    "Pengguna bisa meminta ringkasan kapan saja, dan Damar akan menjawab dengan bahasa yang natural",
    "Cadangan daya baterai tersisa {n} persen, cukup untuk operasi normal sampai malam hari",
    "Catatan penting: jangan pernah membagikan kode verifikasi kepada siapa pun, termasuk yang mengaku petugas"
];

function makeText(wordTarget, seed = 42) {
    const rnd = lcg(seed);
    const parts = ["Baik, lampu ruang tamu sudah saya nyalakan dan semua perangkat di lantai satu kini berada dalam keadaan aman terkendali."];
    let count = parts[0].split(/\s+/).length;
    while (count < wordTarget) {
        let s = SENTENCES[Math.floor(rnd() * SENTENCES.length)];
        s = s.replace("{n}", String(3 + Math.floor(rnd() * 90))).replace("{d}", (rnd() * 9 + 1).toFixed(2).replace(".", ","));
        parts.push(s + ".");
        count += s.split(/\s+/).length + 1;
    }
    const words = parts.join(" ").split(/\s+/).slice(0, wordTarget);
    if (!/[.!?]$/.test(words[words.length - 1])) words[words.length - 1] += ".";
    return words.join(" ");
}

async function* tokenStream(text, paceMs) {
    for (const tok of text.split(/(?<= )/)) {
        if (paceMs > 0) await new Promise(r => setTimeout(r, paceMs));
        yield tok;
    }
}

// ---------------------------------------------------------- playback

function makePlayer(rate) {
    let cut = null;
    const state = { stoppedAt: null, abortedAt: null };
    const play = async audio => {
        let dur = 0;
        try { dur = computeEnvelope(audio, { frameMs: 50 }).durationMs; } catch { dur = 0; }
        const waitMs = dur / rate;
        const t0 = Date.now();
        await new Promise(resolve => {
            const iv = setInterval(() => {
                if (state.stoppedAt !== null) {
                    clearInterval(iv);
                    state.abortedAt = Date.now();
                    resolve();
                } else if (Date.now() - t0 >= waitMs) {
                    clearInterval(iv);
                    resolve();
                }
            }, 10);
        });
        return dur;
    };
    const stop = () => { if (state.stoppedAt === null) state.stoppedAt = Date.now(); };
    return { play, stop, state };
}

// ---------------------------------------------------------- mesin

async function startSupertonic() {
    const server = new engines.WarmSupertonicServer({ port: SUPER_PORT });
    await server.start();
    return server;
}

function synthFor(engine, server) {
    if (engine === "supertonic") return async text => server.synthesize(text, { voice: "M1" });
    return async text => engines.synthesize(text, { voice: "id_ID-news_tts-medium" });
}

// ---------------------------------------------------------- skenario

async function scenarioFirstAudio() {
    const server = await startSupertonic();
    try {
        const results = {};
        for (const engine of ["supertonic", "piper"]) {
            const player = makePlayer(1);
            const sp = new StreamingSpeaker({
                synthesize: synthFor(engine, server), play: player.play, stop: player.stop,
                synthTimeoutMs: 90000
            });
            const text = makeText(120, 7);
            const r = await sp.speak(tokenStream(text, 30));
            results[engine] = {
                firstAudioMs: r.firstAudioMs, textCompleteMs: r.textCompleteMs,
                firstChunkText: r.chunks[0]?.text ?? null,
                firstChunkChars: r.chunks[0]?.text?.length ?? null,
                chunks: r.chunks.length, synthErrors: r.stats.synthErrors
            };
        }
        emit("firstaudio", { scenario: "firstaudio", at: new Date().toISOString(), results });
    } finally { server.stop(); }
}

async function scenarioStress() {
    const engine = arg("engine", "supertonic");
    const words = Number(arg("words", "500"));
    const pace = arg("pace", "realistic");
    const rate = Number(arg("rate", "1"));
    const server = engine === "supertonic" ? await startSupertonic() : null;
    try {
        const player = makePlayer(rate);
        const sp = new StreamingSpeaker({
            synthesize: synthFor(engine, server), play: player.play, stop: player.stop,
            synthTimeoutMs: 90000
        });
        const text = makeText(words, 42);
        const t0 = Date.now();
        const r = await sp.speak(tokenStream(text, pace === "burst" ? 0 : 30));
        const lastPlayEndMs = r.chunks.length
            ? Math.max(...r.chunks.filter(c => !c.error).map(c => (c.playStartMs ?? 0) + (c.durationMs ?? 0)))
            : null;
        emit(`stress-${engine}-${words}-${pace}-r${rate}`, {
            scenario: "stress", engine, words, pace, playbackRate: rate,
            at: new Date().toISOString(), wallMs: Date.now() - t0,
            firstAudioMs: r.firstAudioMs, textCompleteMs: r.textCompleteMs,
            lastAudioEndMs: lastPlayEndMs,
            audioLagAfterTextMs: lastPlayEndMs !== null && r.textCompleteMs !== null
                ? lastPlayEndMs - r.textCompleteMs : null,
            maxGapMs: r.stats.maxGapMs, chunks: r.chunks.length,
            playedChunks: r.stats.playedChunks, synthErrors: r.stats.synthErrors,
            retries: r.stats.retries, coalescedChunks: r.stats.coalescedChunks,
            splitItems: r.stats.splitItems, maxPendingDepth: r.stats.maxPendingDepth,
            maxReadyDepth: r.stats.maxReadyDepth, maxBufferedAudioMs: r.stats.maxBufferedAudioMs,
            queueSamples: r.stats.queueSamples.filter((_, i) => i % 10 === 0),
            interrupted: r.interrupted,
            supertonicPid: server && server.proc ? server.proc.pid : null
        });
    } finally { if (server) server.stop(); }
}

async function scenarioFailureKill() {
    const server = await startSupertonic();
    const pidBefore = server.proc ? server.proc.pid : null;
    try {
        const player = makePlayer(1);
        let killAt = null;
        let played = 0;
        const sp = new StreamingSpeaker({
            synthesize: synthFor("supertonic", server), play: player.play, stop: player.stop,
            synthTimeoutMs: 90000,
            onChunk: () => {
                played++;
                if (played === 6 && killAt === null) {
                    killAt = Date.now();
                    try { server.proc.kill(); } catch { /* abaikan */ }
                    console.log(`[harness] service Supertonic DIBUNUH pada ${new Date().toISOString()} (pid ${pidBefore})`);
                }
            }
        });
        const text = makeText(200, 99);
        const r = await sp.speak(tokenStream(text, 30));
        // readyMs relatif terhadap awal speak(); killAt absolut -> konversi:
        const speakStartAbs = Date.now() - r.totalMs;
        const firstOkAfterKill = r.chunks.find(c => !c.error && (speakStartAbs + (c.readyMs ?? Infinity)) >= (killAt ?? Infinity));
        const healthAfter = await server.health().catch(() => false);
        // Giliran berikutnya harus normal.
        const player2 = makePlayer(1);
        const sp2 = new StreamingSpeaker({
            synthesize: synthFor("supertonic", server), play: player2.play, stop: player2.stop,
            synthTimeoutMs: 90000
        });
        const r2 = await sp2.speak(tokenStream("Baik, saya sudah kembali normal dan siap membantu lagi.", 30));
        emit("failure-kill", {
            scenario: "failure-kill", at: new Date().toISOString(),
            pidBefore, pidAfter: server.proc ? server.proc.pid : null,
            restarts: server.status().restarts,
            killedAtPlayedChunk: 6,
            turn: {
                interrupted: r.interrupted, chunks: r.chunks.length,
                playedChunks: r.stats.playedChunks, synthErrors: r.stats.synthErrors,
                retries: r.stats.retries,
                errorChunks: r.chunks.filter(c => c.error).map(c => ({ text: c.text.slice(0, 60), error: c.error })),
                recoveryMs: firstOkAfterKill ? Math.round((speakStartAbs + firstOkAfterKill.readyMs) - killAt) : null
            },
            healthAfter, recoveredChunkFound: Boolean(firstOkAfterKill),
            nextTurn: {
                firstAudioMs: r2.firstAudioMs, synthErrors: r2.stats.synthErrors,
                playedChunks: r2.stats.playedChunks, interrupted: r2.interrupted
            }
        });
    } finally { server.stop(); }
}

async function scenarioPathological() {
    const server = await startSupertonic();
    try {
        const player = makePlayer(4);
        const sp = new StreamingSpeaker({
            synthesize: synthFor("supertonic", server), play: player.play, stop: player.stop,
            synthTimeoutMs: 90000
        });
        const text = "Kode verifikasi " + "x".repeat(90) + " selesai dicatat. " +
            "Total 1.234.567,89 rupiah untuk 3,5 kilogram, 12,75 persen, dan 99,99 lainnya!!! " +
            "Benar?? Ya... lanjut ke agenda berikutnya; jangan lupa: cek, cek, dan cek lagi.";
        const r = await sp.speak(tokenStream(text, 30));
        emit("pathological", {
            scenario: "pathological", at: new Date().toISOString(),
            firstAudioMs: r.firstAudioMs, chunks: r.chunks.length,
            playedChunks: r.stats.playedChunks, synthErrors: r.stats.synthErrors,
            errors: r.chunks.filter(c => c.error).map(c => c.error),
            interrupted: r.interrupted
        });
    } finally { server.stop(); }
}

async function scenarioBargeIn() {
    const frameMs = Number(arg("frame-ms", "100"));
    const server = await startSupertonic();
    try {
        const player = makePlayer(1);
        const t0 = Date.now();
        let feedStartAbs = null;
        let triggerAbs = null;
        let played = 0;
        const monitor = new BargeInMonitor({
            rmsThreshold: 0.05, frameMs,
            onSpeechStart: () => {
                triggerAbs = Date.now();
                sp.interrupt();
            }
        });
        const sp = new StreamingSpeaker({
            synthesize: synthFor("supertonic", server), play: player.play, stop: player.stop,
            synthTimeoutMs: 90000,
            onChunk: () => {
                played++;
                if (played === 8 && feedStartAbs === null) {
                    feedStartAbs = Date.now();
                    monitor.arm();
                    const pcm = Buffer.alloc(160 * 2); // tepat 10 ms @16kHz
                    for (let i = 0; i < 160; i++) pcm.writeInt16LE(Math.round(0.5 * 32767 * Math.sin(2 * Math.PI * 200 * (i / 16000))), i * 2);
                    const iv = setInterval(() => {
                        monitor.feedPcm(pcm); // 10 ms per panggilan
                        if (triggerAbs !== null) clearInterval(iv);
                    }, 10);
                }
            }
        });
        const text = makeText(300, 123);
        const r = await sp.speak(tokenStream(text, 30));
        emit(`bargein-f${frameMs}`, {
            scenario: "bargein", frameMs, at: new Date().toISOString(),
            playedBeforeInterrupt: played,
            detectMs: feedStartAbs !== null && triggerAbs !== null ? triggerAbs - feedStartAbs : null,
            stopLatencyMs: triggerAbs !== null && player.state.stoppedAt !== null
                ? player.state.stoppedAt - triggerAbs : null,
            playAbortMs: triggerAbs !== null && player.state.abortedAt !== null
                ? player.state.abortedAt - triggerAbs : null,
            speakResolvedAfterTriggerMs: triggerAbs !== null ? (t0 + r.totalMs) - triggerAbs : null,
            interrupted: r.interrupted
        });
    } finally { server.stop(); }
}

// ---------------------------------------------------------- main

(async () => {
    const scenario = process.argv[2];
    try {
        if (scenario === "firstaudio") await scenarioFirstAudio();
        else if (scenario === "stress") await scenarioStress();
        else if (scenario === "failure-kill") await scenarioFailureKill();
        else if (scenario === "pathological") await scenarioPathological();
        else if (scenario === "bargein") await scenarioBargeIn();
        else { console.error("skenario tidak dikenal:", scenario); process.exitCode = 2; }
    } catch (error) {
        console.error("[harness] GAGAL:", error);
        process.exitCode = 1;
    }
    // Timer supervisi service di-unref; paksa keluar agar harness tidak menggantung.
    setTimeout(() => process.exit(process.exitCode ?? 0), 250);
})();

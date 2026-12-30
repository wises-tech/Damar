"use strict";
/* Cek integrasi level layanan: server lokal nyata (port 8127) +
 * voiceService repo (transcribe/speak) memakai configs/voice.json worktree. */
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    const server = spawn(process.execPath, [path.join(__dirname, "..", "src", "voice", "local", "server.js")],
        { cwd: path.join(__dirname, ".."), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let serverLog = "";
    server.stdout.on("data", d => { serverLog += d; });
    server.stderr.on("data", d => { serverLog += d; });
    const out = {};
    try {
        let health = null;
        for (let i = 0; i < 40; i++) {
            try { health = await (await fetch("http://127.0.0.1:8127/health")).json(); if (health.ok) break; } catch { }
            await sleep(500);
        }
        out.health = health;
        const voiceService = require("../src/services/voiceService");
        const wav = fs.readFileSync(path.join(__dirname, "corpus", "cmd05.wav"));
        const t0 = Date.now();
        const stt = await voiceService.transcribe(wav, { mimeType: "audio/wav", language: "id", localOnly: true });
        out.transcribe = { ms: Date.now() - t0, result: stt };
        const t1 = Date.now();
        const tts = await voiceService.speak("Baik, cuaca di Bogor hari ini cerah.", { localOnly: true });
        out.speak = { ms: Date.now() - t1, ok: !!tts, bytes: tts?.audio?.length ?? tts?.length ?? null, keys: tts ? Object.keys(tts) : null };
        const voices = await voiceService.voices().catch(e => ({ error: e.message }));
        out.voices = voices;
    } finally {
        server.kill();
    }
    out.serverLogTail = serverLog.trim().split("\n").slice(-4);
    fs.writeFileSync(path.join(__dirname, "out", "service-check.json"), JSON.stringify(out, null, 1));
    console.log(JSON.stringify(out, null, 1));
})().catch(e => { console.error("SERVICE CHECK FAIL:", e.message); process.exit(1); });

"use strict";
/* Smoke: Piper TTS -> whisper-cli STT round-trip pertama di Aether. */
const fs = require("node:fs");
const path = require("node:path");
const engines = require("../src/voice/local/engines");

(async () => {
    const outDir = path.join(__dirname, "out");
    fs.mkdirSync(outDir, { recursive: true });
    console.log("probe:", JSON.stringify(engines.probe(), null, 1));

    const text = "Halo, saya Damar. Selamat pagi, semoga harimu menyenangkan.";
    const t0 = Date.now();
    const synth = await engines.synthesize(text);
    const wavPath = path.join(outDir, "smoke-tts.wav");
    fs.writeFileSync(wavPath, synth.audio);
    console.log(`TTS: ${Date.now() - t0} ms wall, synth ms=${synth.ms}, bytes=${synth.audio.length}, voice=${synth.voice}`);

    for (const model of ["ggml-tiny"]) {
        const t1 = Date.now();
        const stt = await engines.transcribeWav(synth.audio, { model });
        console.log(`STT[${model}]: ${Date.now() - t1} ms wall, engine ms=${stt.ms} -> "${stt.text}"`);
    }
})().catch(e => { console.error("SMOKE FAIL:", e.message); process.exit(1); });

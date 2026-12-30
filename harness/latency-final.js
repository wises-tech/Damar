"use strict";
/* (a) final dengan routing PRODUKSI: parsial = whisper-server tiny residen,
 * final = whisper-cli ggml-small (lihat server.js: catatan warmSpecs). */
const fs = require("node:fs");
const path = require("node:path");
const engines = require("../src/voice/local/engines");
const { parseWav } = require("../src/voice/providers/speechEnvelope");
const { StreamingTranscriber } = require("../src/voice/local/streaming");
const sleep = ms => new Promise(r => setTimeout(r, ms));

function wavToPcm(file) {
    const { samples } = parseWav(fs.readFileSync(file));
    const pcm = Buffer.alloc(samples.length * 2);
    samples.forEach((s, i) => pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2));
    return pcm;
}

(async () => {
    const warmTiny = new engines.WarmWhisperServer({ model: "ggml-tiny", port: 8199 });
    await warmTiny.start();
    const transcriber = async (wav, { final }) => final
        ? engines.transcribeWav(wav, { model: "ggml-small" })
        : warmTiny.transcribe(wav);
    const fastTranscriber = async wav => engines.transcribeWav(wav, { model: "ggml-base" });
    const stt = new StreamingTranscriber({ transcriber, fastTranscriber, endpointMs: 400, partialIntervalMs: 700 });
    const rows = [];
    for (const id of ["cmd02", "cmd05", "cmd09"]) {
        const pcm = wavToPcm(path.join(__dirname, "corpus", `${id}.wav`));
        const silence = Buffer.alloc(3200 * 8);
        const before = stt.finals.length;
        const partialsBefore = stt.partials.length;
        for (let off = 0; off < pcm.length; off += 3200) stt.feedPcm(pcm.subarray(off, off + 3200));
        for (let off = 0; off < silence.length; off += 3200) stt.feedPcm(silence.subarray(off, off + 3200));
        const deadline = Date.now() + 30000;
        while (stt.finals.length < before + 2 && Date.now() < deadline) await sleep(100);
        const fast = stt.finals[before];
        const fin = stt.finals[before + 1];
        rows.push({ id, speechMs: fin.speechMs, endpointMs: fin.endpointMs,
            fastFinalizeMs: fast.finalizeMs, fastEndOfSpeechToFinalMs: fast.endpointMs + fast.finalizeMs, fastText: fast.text.trim(),
            finalizeMs: fin.finalizeMs, endOfSpeechToFinalMs: fin.endpointMs + fin.finalizeMs,
            partialsSeen: stt.partials.length - partialsBefore, text: fin.text.trim() });
        console.log(JSON.stringify(rows[rows.length - 1]));
    }
    await warmTiny.stop();
    fs.writeFileSync(path.join(__dirname, "out", "latency-a-final.json"), JSON.stringify({ routing: "parsial=warm tiny, final cepat=CLI ggml-base, final otoritatif=CLI ggml-small", rows }, null, 1));
})().catch(e => { console.error("FAIL:", e.message); process.exit(1); });

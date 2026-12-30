"use strict";
/* Round-trip STT: transkrip korpus per model -> exact match + WER + RTF. */
const fs = require("node:fs");
const path = require("node:path");
const engines = require("../src/voice/local/engines");
const { parseWav } = require("../src/voice/providers/speechEnvelope");

function normalize(s) {
    return s.toLowerCase().replace(/[.,!?;:"'“”‘’()\-]/g, " ").replace(/\s+/g, " ").trim();
}
function wer(ref, hyp) {
    const r = normalize(ref).split(" ").filter(Boolean);
    const h = normalize(hyp).split(" ").filter(Boolean);
    const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
    for (let j = 1; j <= h.length; j++) d[0][j] = j;
    for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
    return { wer: r.length ? d[r.length][h.length] / r.length : (h.length ? 1 : 0), exact: normalize(ref) === normalize(hyp) };
}

(async () => {
    const models = process.argv[2] ? process.argv[2].split(",") : ["ggml-tiny"];
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "corpus", "manifest.json"), "utf8"));
    const commands = manifest.filter(m => m.kind === "command");
    const report = {};
    for (const model of models) {
        const rows = [];
        let totWer = 0, exact = 0, totRtf = 0;
        for (const item of commands) {
            const wav = fs.readFileSync(path.join(__dirname, "corpus", item.file));
            const durMs = parseWav(wav).durationMs;
            const t0 = Date.now();
            const { text, ms } = await engines.transcribeWav(wav, { model });
            const wall = Date.now() - t0;
            const { wer: w, exact: ex } = wer(item.text, text);
            totWer += w; exact += ex ? 1 : 0; totRtf += ms / durMs;
            rows.push({ id: item.id, ref: item.text, hyp: text.trim(), wer: +w.toFixed(3), exact: ex, ms, wallMs: wall, durMs: Math.round(durMs), rtf: +(ms / durMs).toFixed(3) });
            console.log(`${model} ${item.id} wer=${w.toFixed(2)} ms=${ms} "${text.trim().slice(0, 60)}"`);
        }
        report[model] = {
            sentences: rows.length, exactMatch: exact,
            meanWer: +(totWer / rows.length).toFixed(3),
            meanRtf: +(totRtf / rows.length).toFixed(3),
            rows
        };
        console.log(`== ${model}: exact ${exact}/${rows.length}, meanWER=${report[model].meanWer}, meanRTF=${report[model].meanRtf}`);
    }
    fs.writeFileSync(path.join(__dirname, "out", "roundtrip.json"), JSON.stringify(report, null, 1));
})().catch(e => { console.error("ROUNDTRIP FAIL:", e.message); process.exit(1); });

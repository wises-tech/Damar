"use strict";
/* Uji wake word: positif harus memicu, negatif tidak. Tanpa cherry-pick. */
const fs = require("node:fs");
const path = require("node:path");
const { WhisperWakeWordProvider } = require("../src/voice/providers/wakeWordWhisper");

(async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "corpus", "manifest.json"), "utf8"));
    const pos = manifest.filter(m => m.kind === "wake-pos");
    const neg = manifest.filter(m => m.kind === "wake-neg");
    const configs = [
        { model: process.argv[2] || "ggml-tiny", prompt: null },
        { model: process.argv[2] || "ggml-tiny", prompt: "Damar" }
    ];
    const out = {};
    for (const cfg of configs) {
        const key = `${cfg.model}|prompt=${cfg.prompt ? "ya" : "tidak"}`;
        const spotter = new WhisperWakeWordProvider({ model: cfg.model, prompt: cfg.prompt, cooldownMs: 0, silenceMs: 400 });
        let tp = 0, fp = 0;
        const detail = [];
        for (const item of pos) {
            const wav = fs.readFileSync(path.join(__dirname, "corpus", item.file));
            const before = spotter.segmentsChecked;
            const evs = await spotter.processWav(wav);
            const hit = evs.length > 0;
            if (hit) tp++;
            detail.push({ id: item.id, kind: "pos", triggered: hit, heard: spotter.lastText, segments: spotter.segmentsChecked - before });
        }
        for (const item of neg) {
            const wav = fs.readFileSync(path.join(__dirname, "corpus", item.file));
            const evs = await spotter.processWav(wav);
            const hit = evs.length > 0;
            if (hit) fp++;
            detail.push({ id: item.id, kind: "neg", triggered: hit, heard: spotter.lastText });
        }
        out[key] = { truePositives: tp, posTotal: pos.length, falsePositives: fp, negTotal: neg.length, detail };
        console.log(`== ${key}: TP ${tp}/${pos.length}, FP ${fp}/${neg.length}`);
        for (const d of detail) console.log(`   ${d.kind} ${d.id} triggered=${d.triggered} heard="${(d.heard || "").slice(0, 50)}"`);
    }
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", `wake-${(process.argv[2] || "ggml-tiny").replace(/[^a-z0-9]/gi, "_")}.json`), JSON.stringify(out, null, 1));
})().catch(e => { console.error("WAKE FAIL:", e.message); process.exit(1); });

"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { extractEmbedding } = require("../src/voice/speaker/speakerEmbed");
const { parseWav } = require("../src/voice/providers/speechEnvelope");
const wav = fs.readFileSync(path.join(__dirname, "corpus", "cmd01.wav"));
const durMs = parseWav(wav).durationMs;
extractEmbedding(wav); // warmup
const runs = [];
for (let i = 0; i < 5; i++) {
    const t = Date.now();
    extractEmbedding(wav);
    runs.push(Date.now() - t);
}
console.log(JSON.stringify({ audioMs: Math.round(durMs), embedMsRuns: runs, meanMs: Math.round(runs.reduce((a, b) => a + b, 0) / runs.length) }));

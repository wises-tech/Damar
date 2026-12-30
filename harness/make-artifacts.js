"use strict";
/* Bangun artefak previews-voice dari hasil harness (roundtrip + wake JSON). */
const fs = require("node:fs");
const path = require("node:path");

const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const rt = JSON.parse(fs.readFileSync(path.join(__dirname, "out", "roundtrip.json"), "utf8"));

let md = "# STT Round-Trip — transkrip per kalimat per model\n\n";
md += "Korpus: 14 kalimat perintah Indonesia disintesis Piper id_ID-news_tts-medium (16 kHz). WER ternormalisasi (lowercase, tanpa tanda baca). Ucapan sintetis = kondisi bersih; WER mic nyata akan lebih tinggi.\n\n";
for (const [model, r] of Object.entries(rt)) {
    md += `## ${model} — exact ${r.exactMatch}/${r.sentences}, mean WER ${r.meanWer}, mean RTF ${r.meanRtf}\n\n`;
    md += "| ID | Referensi | Hasil STT | WER | RTF |\n|---|---|---|---|---|\n";
    for (const row of r.rows) md += `| ${row.id} | ${row.ref} | ${row.hyp} | ${row.wer} | ${row.rtf} |\n`;
    md += "\n";
}
fs.writeFileSync(path.join(OUT, "stt-roundtrip-table.md"), md);

let wk = "# Uji Wake Word \"Damar\" — ringkasan\n\n";
wk += "10 sampel positif (variasi frasa/kecepatan/volume) + 12 negatif (kalimat Indonesia lain termasuk jebakan \"damai/kamar/Kamaruddin/dasar/gemar\", hening 2 dtk, noise pink 3 dtk). Semua sampel dihitung; tidak ada cherry-picking.\n\n";
wk += "| Konfigurasi | True Positive | False Positive |\n|---|---|---|\n";
for (const f of fs.readdirSync(path.join(__dirname, "out")).filter(x => x.startsWith("wake-") && x.endsWith(".json"))) {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, "out", f), "utf8"));
    for (const [key, v] of Object.entries(data)) {
        wk += `| ${key} | ${v.truePositives}/${v.posTotal} | ${v.falsePositives}/${v.negTotal} |\n`;
    }
}
wk += "\nKonfigurasi terpilih (produksi): **ggml-base + prompt \"Damar\"** — diatur di konfigurasi terpusat (`wakeModel`, `wakePrompt`).\n";
fs.writeFileSync(path.join(OUT, "wake-test-summary.md"), wk);
console.log("artefak tertulis ke", OUT);

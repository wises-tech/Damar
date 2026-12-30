"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { SentenceChunker, StreamingTranscriber, StreamingSpeaker, BargeInMonitor } = require("../../src/voice/local/streaming");
const { encodeWavPcm16 } = require("../../src/voice/providers/speechEnvelope");

function speechPcm(seconds, amp = 0.5) {
    const n = Math.floor(seconds * 16000);
    const buf = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(amp * 32767 * Math.sin(2 * Math.PI * 200 * (i / 16000))), i * 2);
    return buf;
}
const silencePcm = seconds => Buffer.alloc(Math.floor(seconds * 16000) * 2);
const tinyWav = () => encodeWavPcm16(new Float32Array(1600).fill(0.1), 16000);

// ---- SentenceChunker ----

test("chunker: kalimat selesai segera keluar, sisanya menyusul", () => {
    const c = new SentenceChunker();
    assert.deepEqual(c.push("Halo, apa kabar"), []);
    assert.deepEqual(c.push(" hari ini? Semoga"), ["Halo, apa kabar hari ini?"]);
    assert.deepEqual(c.push(" baik selalu. Dan"), ["Semoga baik selalu."]);
    assert.equal(c.flush(), "Dan");
});

test("chunker: angka desimal tidak dipotong", () => {
    const c = new SentenceChunker();
    assert.deepEqual(c.push("Harganya 3.5 juta rupiah. "), []);
    const out = c.push("Mahal sekali");
    assert.deepEqual(out, ["Harganya 3.5 juta rupiah."]);
});

test("chunker: potongan sangat panjang dipotong paksa demi latensi", () => {
    const c = new SentenceChunker({ maxChars: 60 });
    const long = "kata ".repeat(30).trim();
    const out = c.push(long);
    assert.ok(out.length >= 1 && out[0].length <= 65);
});

// ---- StreamingTranscriber ----

test("streaming STT: parsial keluar saat bicara, final rapat setelah endpoint", async () => {
    const partials = [], finals = [];
    const st = new StreamingTranscriber({
        transcriber: async (wav, { final }) => ({ text: final ? "perintah final" : "perintah parsial" }),
        endpointMs: 400, partialIntervalMs: 700,
        onPartial: r => partials.push(r), onFinal: r => finals.push(r)
    });
    // 2 detik bicara dalam potongan 100 ms, lalu hening 600 ms.
    for (let i = 0; i < 20; i++) st.feedPcm(speechPcm(0.1));
    await new Promise(r => setTimeout(r, 30));
    assert.ok(partials.length >= 1, "parsial harus muncul sebelum ucapan selesai");
    st.feedPcm(silencePcm(0.6));
    await st.flush();
    assert.equal(finals.length, 1);
    assert.equal(finals[0].text, "perintah final");
    assert.equal(finals[0].endpointMs, 400);
});

test("streaming STT dua tahap: final cepat (model kecil) mendahului final otoritatif", async () => {
    const order = [];
    const st = new StreamingTranscriber({
        transcriber: async (wav, { final }) => { if (final) order.push("otoritatif"); return { text: final ? "teks otoritatif" : "parsial" }; },
        fastTranscriber: async () => { order.push("cepat"); return { text: "teks cepat" }; },
        endpointMs: 400
    });
    for (let i = 0; i < 10; i++) st.feedPcm(speechPcm(0.1));
    st.feedPcm(silencePcm(0.6));
    const finals = await st.flush();
    assert.deepEqual(order, ["cepat", "otoritatif"]);
    assert.equal(finals.length, 2);
    assert.equal(finals[0].stage, "fast");
    assert.equal(finals[0].text, "teks cepat");
    assert.equal(finals[1].stage, "final");
    assert.equal(finals[1].text, "teks otoritatif");
    assert.ok(finals[0].finalizeMs <= finals[1].finalizeMs);
});

// ---- StreamingSpeaker ----

async function* tokenStream(text, delayMs = 25) {
    for (const tok of text.split(/(?<= )/)) {
        await new Promise(r => setTimeout(r, delayMs));
        yield tok;
    }
}

test("streaming TTS: audio pertama keluar SEBELUM teks lengkap selesai", async () => {
    const played = [];
    const sp = new StreamingSpeaker({
        synthesize: async text => ({ audio: tinyWav(), ms: 5 }),
        play: async audio => { played.push(audio); }
    });
    const text = "Kalimat pertama cukup panjang untuk diucapkan. Kalimat kedua juga lumayan panjang isinya. Kalimat ketiga menutup jawaban ini.";
    const r = await sp.speak(tokenStream(text, 30));
    assert.equal(r.interrupted, false);
    assert.ok(r.firstAudioMs !== null, "ada audio pertama");
    assert.ok(r.textCompleteMs !== null);
    assert.ok(r.firstAudioMs < r.textCompleteMs,
        `audio pertama (${r.firstAudioMs} ms) harus mendahului teks lengkap (${r.textCompleteMs} ms)`);
    assert.equal(r.chunks.length, 3);
    assert.match(r.chunks[0].text, /Kalimat pertama/);
    assert.equal(played.length, 3);
    assert.ok(r.chunks[0].envelope && r.chunks[0].envelope.frames.length > 0, "envelope lip-sync ikut per chunk");
});

test("streaming TTS: barge-in menghentikan playback & membuang antrean", async () => {
    let playCalls = 0;
    const sp = new StreamingSpeaker({
        synthesize: async () => ({ audio: tinyWav(), ms: 1 }),
        play: async () => { playCalls++; await new Promise(r => setTimeout(r, 5000)); },
        stop: () => {}
    });
    const text = "Satu kalimat pembuka yang panjang. Dua kalimat berikutnya. Tiga kalimat penutup.";
    const speaking = sp.speak(tokenStream(text, 5));
    await new Promise(r => setTimeout(r, 120));
    sp.interrupt();
    const r = await speaking;
    assert.equal(r.interrupted, true);
    assert.ok(playCalls <= 1, "hanya chunk yang sedang diputar yang sempat mulai");
});

// ---- BargeInMonitor ----

test("barge-in monitor: ucapan stabil memicu, bunyi sesaat tidak", () => {
    let hits = 0;
    const m = new BargeInMonitor({ rmsThreshold: 0.05, onSpeechStart: () => hits++ });
    m.arm();
    m.feedPcm(speechPcm(0.1));            // 1 frame keras: belum cukup
    assert.equal(hits, 0);
    m.feedPcm(speechPcm(0.1));            // frame keras kedua: picu
    assert.equal(hits, 1);
    m.feedPcm(speechPcm(0.5));            // tidak memicu ulang
    assert.equal(hits, 1);
});

test("barge-in monitor: tidak bersenjata = diam", () => {
    let hits = 0;
    const m = new BargeInMonitor({ onSpeechStart: () => hits++ });
    m.feedPcm(speechPcm(1));
    assert.equal(hits, 0);
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createVoiceLocalServer } = require("../../src/voice/local/server");
const { encodeWavPcm16 } = require("../../src/voice/providers/speechEnvelope");

function fakeEngines() {
    const wav = encodeWavPcm16(new Float32Array(16000).map((_, i) => 0.4 * Math.sin(2 * Math.PI * 200 * (i / 16000))), 16000);
    return {
        probe: () => ({ whisper: { ok: true, bin: "fake", models: [{ id: "ggml-tiny" }] }, piper: { ok: true, bin: "fake", voices: [{ id: "id_ID-news_tts-medium" }] } }),
        listWhisperModels: () => [{ id: "ggml-tiny", file: "ggml-tiny.bin", bytes: 1 }],
        listPiperVoices: () => [{ id: "id_ID-news_tts-medium", file: "x.onnx", bytes: 1 }],
        transcribeWav: async () => ({ text: "halo damar", ms: 3 }),
        synthesize: async text => ({ audio: wav, ms: 2, voice: "id_ID-news_tts-medium" })
    };
}

async function withServer(fn) {
    const app = createVoiceLocalServer({ engineImpl: fakeEngines(), warm: false });
    const addr = await app.listen(0);
    const base = `http://127.0.0.1:${addr.port}`;
    try { await fn(base); } finally { await app.close(); }
}

test("server lokal: /v1/models + /health menjawab (probe voiceService)", async () => {
    await withServer(async base => {
        const models = await (await fetch(`${base}/v1/models`)).json();
        assert.equal(models.object, "list");
        assert.ok(models.data.some(m => m.id === "ggml-tiny"));
        const health = await (await fetch(`${base}/health`)).json();
        assert.equal(health.ok, true);
    });
});

test("server lokal: transcriptions multipart -> {text}", async () => {
    await withServer(async base => {
        const form = new FormData();
        form.append("file", new Blob([Buffer.alloc(100)], { type: "audio/wav" }), "speech.wav");
        form.append("model", "ggml-tiny");
        form.append("language", "id");
        const res = await fetch(`${base}/v1/audio/transcriptions`, { method: "POST", body: form });
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { text: "halo damar" });
    });
});

test("server lokal: speech -> WAV + header envelope lip-sync", async () => {
    await withServer(async base => {
        const res = await fetch(`${base}/v1/audio/speech`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: "piper-id", input: "Halo, saya Damar.", voice: "id_ID-news_tts-medium", response_format: "wav" })
        });
        assert.equal(res.status, 200);
        assert.match(res.headers.get("content-type"), /audio\/wav/);
        const env = JSON.parse(Buffer.from(res.headers.get("x-damar-envelope"), "base64").toString("utf8"));
        assert.equal(env.frameMs, 50);
        assert.ok(env.frames.length >= 10 && env.frames.some(v => v > 0.3));
        const audio = Buffer.from(await res.arrayBuffer());
        assert.equal(audio.toString("latin1", 0, 4), "RIFF");
    });
});

test("server lokal: speech/stream -> NDJSON per kalimat", async () => {
    await withServer(async base => {
        const res = await fetch(`${base}/v1/audio/speech/stream`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ input: "Kalimat satu di sini. Kalimat dua menyusul sekarang." })
        });
        assert.equal(res.status, 200);
        const lines = (await res.text()).trim().split("\n").map(l => JSON.parse(l));
        assert.equal(lines.length, 2);
        assert.match(lines[0].text, /Kalimat satu/);
        assert.ok(lines[0].audio.length > 100);
        assert.ok(lines[0].envelope.frames.length > 0);
    });
});

test("server lokal: envelope endpoint menghitung dari audio kiriman", async () => {
    await withServer(async base => {
        const wav = encodeWavPcm16(new Float32Array(16000).map((_, i) => 0.4 * Math.sin(2 * Math.PI * 200 * (i / 16000))), 16000);
        const res = await fetch(`${base}/v1/audio/envelope`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audio: wav.toString("base64") })
        });
        const env = await res.json();
        assert.equal(env.frames.length, 20);
        assert.ok(env.frames.every(v => v >= 0 && v <= 1));
    });
});

"use strict";

/* Suara pria Damar (Supertonic 3): dispatch suara, daftar suara, default
 * server, dan guard fake engineImpl lama. Semua hermetik (tanpa model asli,
 * tanpa Python, tanpa jaringan). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const engines = require("../../src/voice/local/engines");
const { createVoiceLocalServer } = require("../../src/voice/local/server");
const { encodeWavPcm16 } = require("../../src/voice/providers/speechEnvelope");

function tempRoot(withModel) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-st3-test-"));
    if (withModel) {
        const onnx = path.join(dir, "supertonic3", "onnx");
        fs.mkdirSync(onnx, { recursive: true });
        fs.writeFileSync(path.join(onnx, "vector_estimator.onnx"), Buffer.alloc(0));
    }
    return dir;
}

test("supertonic: pengenal suara + preset (murni)", () => {
    assert.equal(engines.isSupertonicVoice("supertonic-M1"), true);
    assert.equal(engines.isSupertonicVoice("supertonic-F5"), true);
    assert.equal(engines.isSupertonicVoice("SUPERTONIC-m2"), true);
    assert.equal(engines.isSupertonicVoice("M1"), false); // preset telanjang bukan id suara
    assert.equal(engines.isSupertonicVoice("supertonic-M6"), false);
    assert.equal(engines.isSupertonicVoice("supertonic-X1"), false);
    assert.equal(engines.isSupertonicVoice("id_ID-news_tts-medium"), false);
    assert.equal(engines.isSupertonicVoice(null), false);
    assert.equal(engines.supertonicPreset("supertonic-M1"), "M1");
    assert.equal(engines.supertonicPreset("supertonic-f3"), "F3");
    assert.equal(engines.supertonicPreset("id_ID-news_tts-medium"), null);
    assert.deepEqual(engines.SUPERTONIC_VOICES, ["M1", "M2", "M3", "M4", "M5", "F1", "F2", "F3", "F4", "F5"]);
});

test("supertonic: daftar suara kosong bila model tidak terpasang, 10 bila ada", () => {
    const empty = tempRoot(false);
    const full = tempRoot(true);
    try {
        assert.deepEqual(engines.listSupertonicVoices(empty), []);
        const voices = engines.listSupertonicVoices(full);
        assert.equal(voices.length, 10);
        assert.deepEqual(voices.map(v => v.id), engines.SUPERTONIC_VOICES.map(p => `supertonic-${p}`));
        assert.equal(voices.find(v => v.id === "supertonic-M1").gender, "male");
        assert.equal(voices.find(v => v.id === "supertonic-F1").gender, "female");
        assert.ok(voices.every(v => v.engine === "supertonic-3"));
    } finally {
        fs.rmSync(empty, { recursive: true, force: true });
        fs.rmSync(full, { recursive: true, force: true });
    }
});

test("supertonic: probe melaporkan kesiapan model", () => {
    const empty = tempRoot(false);
    const full = tempRoot(true);
    try {
        const p0 = engines.probe(empty);
        assert.equal(p0.supertonic.ok, false);
        assert.deepEqual(p0.supertonic.voices, []);
        const p1 = engines.probe(full);
        assert.equal(p1.supertonic.ok, true);
        assert.equal(p1.supertonic.voices.length, 10);
    } finally {
        fs.rmSync(empty, { recursive: true, force: true });
        fs.rmSync(full, { recursive: true, force: true });
    }
});

test("supertonic: synthesize tanpa service terpasang gagal dgn pesan setup", async () => {
    const root = tempRoot(true); // model ada, tapi tanpa pyenv -> python tak ketemu
    try {
        await assert.rejects(
            engines.synthesize("Halo, saya Damar.", { voice: "supertonic-M1", root }),
            /voice-setup\.ps1/
        );
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("supertonic: WarmSupertonicServer status awal mati + stop aman", () => {
    const s = new engines.WarmSupertonicServer({ port: 0, root: tempRoot(false) });
    assert.equal(s.status().ok, false);
    assert.equal(s.status().model, "supertonic-3");
    assert.doesNotThrow(() => s.stop());
});

function fakeEngines({ withSupertonic }) {
    const wav16 = encodeWavPcm16(new Float32Array(16000).map((_, i) => 0.4 * Math.sin(2 * Math.PI * 200 * (i / 16000))), 16000);
    // WAV 44,1 kHz seperti keluaran asli Supertonic (untuk jalur envelope).
    const wav44 = encodeWavPcm16(new Float32Array(44100).map((_, i) => 0.4 * Math.sin(2 * Math.PI * 200 * (i / 44100))), 44100);
    const eng = {
        probe: () => ({
            whisper: { ok: true, bin: "fake", models: [{ id: "ggml-tiny" }] },
            piper: { ok: true, bin: "fake", voices: [{ id: "id_ID-news_tts-medium" }] },
            supertonic: { ok: withSupertonic, modelDir: "fake", voices: [] }
        }),
        listWhisperModels: () => [{ id: "ggml-tiny", file: "ggml-tiny.bin", bytes: 1 }],
        listPiperVoices: () => [{ id: "id_ID-news_tts-medium", file: "x.onnx", bytes: 1 }],
        transcribeWav: async () => ({ text: "halo damar", ms: 3 }),
        synthesize: async () => ({ audio: wav44, ms: 2, voice: "supertonic-M1" })
    };
    if (withSupertonic) {
        eng.listSupertonicVoices = () => engines.SUPERTONIC_VOICES.map(p => ({
            id: `supertonic-${p}`, preset: p, gender: p.startsWith("M") ? "male" : "female",
            engine: "supertonic-3", name: `${p} (Supertonic 3, lokal, ${p.startsWith("M") ? "pria" : "wanita"})`
        }));
    }
    return eng;
}

async function withServer(eng, fn) {
    const app = createVoiceLocalServer({ engineImpl: eng, warm: false });
    const addr = await app.listen(0);
    const base = `http://127.0.0.1:${addr.port}`;
    try { await fn(base); } finally { await app.close(); }
}

test("server: default TTS Supertonic M2 tersedia dalam daftar suara dan model", async () => {
    await withServer(fakeEngines({ withSupertonic: true }), async base => {
        const health = await (await fetch(`${base}/health`)).json();
        assert.equal(health.defaults.ttsVoice, "supertonic-M2");
        const voices = await (await fetch(`${base}/v1/audio/voices`)).json();
        assert.equal(voices.voices[0].id, "supertonic-M1");
        assert.ok(voices.voices.some(v => v.id === health.defaults.ttsVoice));
        assert.ok(voices.voices.some(v => v.id === "id_ID-news_tts-medium"));
        const models = await (await fetch(`${base}/v1/models`)).json();
        assert.ok(models.data.some(m => m.id === "supertonic-3"));
        assert.ok(models.data.some(m => m.id === "piper-id"));
    });
});

test("server: fake engineImpl lama (tanpa listSupertonicVoices) tetap jalan", async () => {
    await withServer(fakeEngines({ withSupertonic: false }), async base => {
        const voices = await (await fetch(`${base}/v1/audio/voices`)).json();
        assert.deepEqual(voices.voices.map(v => v.id), ["id_ID-news_tts-medium"]);
        const models = await (await fetch(`${base}/v1/models`)).json();
        assert.ok(!models.data.some(m => m.id === "supertonic-3"));
        const res = await fetch(`${base}/v1/audio/speech`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ input: "Halo, saya Damar.", voice: "supertonic-M1", response_format: "wav" })
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("x-damar-voice"), "supertonic-M1");
        const env = JSON.parse(Buffer.from(res.headers.get("x-damar-envelope"), "base64").toString("utf8"));
        assert.equal(env.frameMs, 50);
        assert.ok(env.frames.length > 0 && env.frames.some(v => v > 0.3));
        const audio = Buffer.from(await res.arrayBuffer());
        assert.equal(audio.toString("latin1", 0, 4), "RIFF");
    });
});

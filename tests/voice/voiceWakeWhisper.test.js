"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { WhisperWakeWordProvider } = require("../../src/voice/providers/wakeWordWhisper");
const { createWakeWordProvider } = require("../../src/voice/providers/wakeWord");
const { encodeWavPcm16 } = require("../../src/voice/providers/speechEnvelope");

function speechPcm(seconds = 1, amp = 0.5) {
    const n = Math.floor(seconds * 16000);
    const buf = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
        buf.writeInt16LE(Math.round(amp * 32767 * Math.sin(2 * Math.PI * 200 * (i / 16000))), i * 2);
    }
    return buf;
}
const silencePcm = seconds => Buffer.alloc(Math.floor(seconds * 16000) * 2);

function speechWav(seconds = 1) {
    const n = Math.floor(seconds * 16000);
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) s[i] = 0.5 * Math.sin(2 * Math.PI * 200 * (i / 16000));
    return encodeWavPcm16(s, 16000);
}

test("spotter: segmen berisi wake word memicu event + callback", async () => {
    const seen = [];
    const w = new WhisperWakeWordProvider({
        transcriber: async () => ({ text: "hei damar tolong" }),
        onWake: ev => seen.push(ev)
    });
    w.feedPcm(speechPcm(1));
    w.feedPcm(silencePcm(1));
    await w.flush();
    assert.equal(w.events.length, 1);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].text, "hei damar tolong");
    assert.equal(w.status().provider, "whisper");
    assert.equal(w.status().wakesDetected, 1);
});

test("spotter: ucapan tanpa wake word TIDAK memicu", async () => {
    const w = new WhisperWakeWordProvider({ transcriber: async () => ({ text: "kamar itu sudah dicat kemarin" }) });
    w.feedPcm(speechPcm(1));
    w.feedPcm(silencePcm(1));
    await w.flush();
    assert.equal(w.events.length, 0);
    assert.equal(w.segmentsChecked, 1, "segmen tetap ditranskripsi & dicek");
});

test("spotter: hening tidak pernah memanggil transcriber", async () => {
    let calls = 0;
    const w = new WhisperWakeWordProvider({ transcriber: async () => { calls++; return { text: "damar" }; } });
    w.feedPcm(silencePcm(3));
    await w.flush();
    assert.equal(calls, 0);
    assert.equal(w.segmentsHeard, 0);
});

test("spotter: processWav memproses berkas WAV utuh", async () => {
    const w = new WhisperWakeWordProvider({ transcriber: async () => "damar" });
    const evs = await w.processWav(speechWav(1));
    assert.equal(evs.length, 1);
});

test("spotter: cooldown menahan picu ganda dari ucapan yang sama", async () => {
    const w = new WhisperWakeWordProvider({ transcriber: async () => "damar", cooldownMs: 60000 });
    w.feedPcm(speechPcm(0.8)); w.feedPcm(silencePcm(1));
    w.feedPcm(speechPcm(0.8)); w.feedPcm(silencePcm(1));
    await w.flush();
    assert.equal(w.segmentsChecked, 2);
    assert.equal(w.events.length, 1, "picu kedua dalam cooldown ditekan");
});

test("factory: provider 'whisper' dipilih; tak dikenal jatuh ke local", () => {
    const w = createWakeWordProvider({ provider: "whisper", wakeWord: "damar" });
    assert.ok(w instanceof WhisperWakeWordProvider);
    assert.equal(w.name, "whisper");
    assert.match(w.status().model, /^ggml-/); // model datang dari konfigurasi terpusat, bukan hardcode
    const local = createWakeWordProvider({ provider: "local", wakeWord: "damar" });
    assert.equal(local.name, "local");
    const unknown = createWakeWordProvider({ provider: "porcupine", wakeWord: "damar" });
    assert.equal(unknown.fallback, true);
});

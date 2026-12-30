"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parseWav, computeEnvelope, encodeWavPcm16, wavToPcm16, rmsSamples } = require("../../src/voice/providers/speechEnvelope");

function sineBurst({ seconds = 1, freq = 220, amp = 0.6, sr = 16000, gapEvery = 0 }) {
    const n = Math.floor(seconds * sr);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const t = i / sr;
        let a = amp;
        if (gapEvery > 0) a = (Math.floor(t / gapEvery) % 2 === 0) ? amp : 0;
        out[i] = a * Math.sin(2 * Math.PI * freq * t);
    }
    return out;
}

test("envelope: WAV sine terbaca, durasi & laju sampel benar", () => {
    const wav = encodeWavPcm16(sineBurst({ seconds: 1 }), 16000);
    const { samples, sampleRate, durationMs } = parseWav(wav);
    assert.equal(sampleRate, 16000);
    assert.ok(Math.abs(durationMs - 1000) < 5);
    assert.ok(rmsSamples(samples) > 0.3);
});

test("envelope: hening = 0, bicara > 0, bentuk mengikuti jeda", () => {
    // 2 detik: pola bunyi/jeda per 0,5 dtk.
    const wav = encodeWavPcm16(sineBurst({ seconds: 2, gapEvery: 0.5 }), 16000);
    const env = computeEnvelope(wav, { frameMs: 50 });
    assert.equal(env.frames.length, 40);
    assert.ok(env.frames[2] > 0.5, "frame bicara harus tinggi");
    assert.equal(env.frames[12], 0, "frame jeda harus 0 (mulut menutup)");
    assert.ok(env.frames[22] > 0.5);
    for (const v of env.frames) assert.ok(v >= 0 && v <= 1, "envelope selalu 0..1 (kontrak voiceAmp)");
});

test("envelope: WAV rusak ditolak dengan error jelas", () => {
    assert.throws(() => parseWav(Buffer.from("bukan wav sama sekali")), /RIFF|terlalu pendek/);
});

test("envelope: wavToPcm16 mempertahankan energi", () => {
    const wav = encodeWavPcm16(sineBurst({ seconds: 0.5 }), 16000);
    const { pcm, sampleRate } = wavToPcm16(wav);
    assert.equal(sampleRate, 16000);
    assert.equal(pcm.length, 8000 * 2);
    let sum = 0;
    for (let i = 0; i < pcm.length; i += 2) { const v = pcm.readInt16LE(i) / 32768; sum += v * v; }
    assert.ok(Math.sqrt(sum / (pcm.length / 2)) > 0.3);
});

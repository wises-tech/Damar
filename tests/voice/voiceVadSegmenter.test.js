"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { VadSegmenter, FRAME_BYTES } = require("../../src/voice/providers/vadSegmenter");

function pcmSeconds(seconds, amp = 0.5, freq = 200) {
    const n = Math.floor(seconds * 16000);
    const buf = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
        buf.writeInt16LE(Math.round(amp * 32767 * Math.sin(2 * Math.PI * freq * (i / 16000))), i * 2);
    }
    return buf;
}
const silence = seconds => Buffer.alloc(Math.floor(seconds * 16000) * 2);

test("segmenter: hening total tidak menghasilkan segmen", () => {
    const s = new VadSegmenter();
    assert.deepEqual(s.feedPcm(silence(2)), []);
    assert.deepEqual(s.flush(), []);
});

test("segmenter: satu ucapan ditutup oleh endpointing 400 ms", () => {
    const s = new VadSegmenter({ silenceMs: 400 });
    let segs = s.feedPcm(pcmSeconds(1));
    assert.equal(segs.length, 0, "belum ada jeda -> belum tertutup");
    segs = s.feedPcm(silence(0.5));
    assert.equal(segs.length, 1);
    assert.ok(segs[0].speechMs >= 900 && segs[0].speechMs <= 1100, `speechMs=${segs[0].speechMs}`);
    assert.ok(segs[0].durationMs >= 1200, "durasi menyertakan pre-roll + ekor hening");
});

test("segmenter: dua ucapan terpisah menjadi dua segmen", () => {
    const s = new VadSegmenter({ silenceMs: 400 });
    const all = [
        ...s.feedPcm(pcmSeconds(0.6)), ...s.feedPcm(silence(0.6)),
        ...s.feedPcm(pcmSeconds(0.6)), ...s.feedPcm(silence(0.6))
    ];
    assert.equal(all.length, 2);
});

test("segmenter: bunyi sangat pendek (< minSpeech) dibuang", () => {
    const s = new VadSegmenter({ silenceMs: 400, minSpeechMs: 300 });
    const segs = [...s.feedPcm(pcmSeconds(0.15)), ...s.feedPcm(silence(0.6)), ...s.flush()];
    assert.equal(segs.length, 0);
});

test("segmenter: potongan byte acak tetap utuh (frame dijaga)", () => {
    const s = new VadSegmenter({ silenceMs: 400 });
    const all = Buffer.concat([pcmSeconds(0.8), silence(0.6)]);
    let segs = [];
    for (let i = 0; i < all.length; i += 1000) segs = segs.concat(s.feedPcm(all.subarray(i, i + 1000)));
    assert.equal(segs.length, 1);
    assert.ok(FRAME_BYTES === 3200);
});

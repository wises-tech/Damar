"use strict";

/**
 * Tes pengerasan pipeline percakapan (VOICE-ID.md §13):
 * MicroChunker 1:1, StreamingSpeaker v2 (backpressure + coalesce,
 * jendela jitter buffer, isolasi kegagalan chunk, timeout, retry,
 * barge-in flush + pakai ulang), BargeInMonitor frame 50 ms, dan
 * supervisi service resident (restart otomatis vs stop sengaja).
 * Semua hermetik: synthesize/play palsu, tanpa mesin asli.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const { MicroChunker, StreamingSpeaker, BargeInMonitor } = require("../../src/voice/local/streaming");
const { WarmSupertonicServer } = require("../../src/voice/local/engines");
const { encodeWavPcm16 } = require("../../src/voice/providers/speechEnvelope");

const tinyWav = () => encodeWavPcm16(new Float32Array(1600).fill(0.1), 16000); // 100 ms @16k
const norm = s => s.replace(/\s+/g, " ").trim();

function speechPcm(seconds, amp = 0.5) {
    const n = Math.floor(seconds * 16000);
    const buf = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(amp * 32767 * Math.sin(2 * Math.PI * 200 * (i / 16000))), i * 2);
    return buf;
}

async function* wordTokens(text, delayMs = 0) {
    for (const tok of text.split(/(?<= )/)) {
        if (delayMs) await new Promise(r => setTimeout(r, delayMs));
        yield tok;
    }
}

// ---------------------------------------------------------- MicroChunker

test("microchunker: chunk pertama keluar SEBELUM kalimat pertama selesai", () => {
    const c = new MicroChunker();
    const sentence = "Baik, lampu ruang tamu sudah saya nyalakan.";
    let first = null;
    for (const tok of sentence.split(/(?<= )/)) {
        const out = c.push(tok);
        if (out.length && first === null) first = out[0];
    }
    assert.ok(first, "ada chunk sebelum flush");
    assert.ok(!first.includes("nyalakan"), `chunk pertama tidak menunggu akhir kalimat: "${first}"`);
    assert.ok(first.split(/\s+/).length <= 4, "chunk pertama <= firstMaxWords kata");
});

test("microchunker: sifat 1:1 — gabungan chunk == teks asal, tanpa kata hilang", () => {
    const text = "Damar menjelaskan bahwa sistem pemantauan menara bekerja dengan baik, " +
        "lalu ia menambahkan catatan penting tentang cuaca besok pagi. " +
        "Setelah itu ia bertanya apakah ada hal lain yang perlu disiapkan sebelum tim berangkat ke lokasi kedua.";
    const c = new MicroChunker();
    const chunks = [];
    for (const tok of text.split(/(?<= )/)) chunks.push(...c.push(tok));
    chunks.push(...c.flush());
    assert.ok(chunks.length >= 5, `jawaban panjang terpecah jadi banyak chunk (${chunks.length})`);
    assert.equal(norm(chunks.join(" ")), norm(text));
    for (const ch of chunks) assert.ok(ch.split(/\s+/).length <= 14, `chunk <= maxWords: "${ch}"`);
});

test("microchunker: angka desimal & ribuan tidak terpotong di tengah", () => {
    const text = "Harganya 3,5 juta rupiah dan totalnya 350.000 rupiah untuk 12,75 kilogram barang itu.";
    const c = new MicroChunker();
    const chunks = [];
    for (const tok of text.split(/(?<= )/)) chunks.push(...c.push(tok));
    chunks.push(...c.flush());
    assert.equal(norm(chunks.join(" ")), norm(text));
    for (const ch of chunks) {
        assert.ok(!/[\d][.,]$/.test(ch.trim()), `chunk tidak berakhir di tengah angka: "${ch}"`);
    }
    assert.ok(chunks.some(ch => ch.includes("3,5 juta")), "angka desimal utuh dalam satu chunk");
    assert.ok(chunks.some(ch => ch.includes("350.000")), "angka ribuan utuh dalam satu chunk");
});

test("microchunker: kata monster tanpa spasi dipotong keras per maxChars", () => {
    const monster = "x".repeat(300);
    const c = new MicroChunker();
    const chunks = [...c.push(monster + " "), ...c.flush()];
    assert.ok(chunks.length >= 3);
    for (const ch of chunks) assert.ok(ch.length <= 120, `chunk <= maxChars (${ch.length})`);
    assert.equal(chunks.join(""), monster);
});

test("microchunker: batas klausa dipakai untuk chunk lanjutan", () => {
    const c = new MicroChunker();
    // Habiskan chunk pertama dulu.
    c.push("Pembuka singkat dulu ya. ");
    const out = c.push("Bagian berikutnya cukup panjang isinya, dengan koma di tengahnya, lalu berlanjut terus sampai selesai nanti. ");
    assert.ok(out.length >= 1);
    assert.ok(out[0].endsWith(","), `chunk lanjutan berhenti di koma: "${out[0]}"`);
});

// ---------------------------------------------------------- StreamingSpeaker

test("speaker: kalimat pertama panjang — audio pertama dari micro-chunk, bukan kalimat utuh", async () => {
    const sp = new StreamingSpeaker({
        synthesize: async text => {
            await new Promise(r => setTimeout(r, 40 + text.length * 4));
            return { audio: tinyWav(), ms: 1 };
        },
        play: async () => {}
    });
    const text = "Baik, lampu ruang tamu sudah saya nyalakan. Sekarang saya periksa jadwal besok pagi.";
    const r = await sp.speak(wordTokens(text, 25));
    assert.equal(r.interrupted, false);
    assert.ok(r.firstAudioMs < r.textCompleteMs, "audio pertama mendahului teks lengkap");
    assert.ok(!r.chunks[0].text.includes("nyalakan"), "chunk pertama adalah potongan mikro");
    assert.equal(norm(r.chunks.map(c => c.text).join(" ")), norm(text), "semua teks terucap");
});

test("speaker: burst — backpressure membatasi pending, coalesce tanpa kehilangan teks", async () => {
    const words = [];
    for (let i = 0; i < 600; i++) words.push(`kata${i}`);
    const text = words.join(" ") + ".";
    const played = [];
    const sp = new StreamingSpeaker({
        synthesize: async t => { await new Promise(r => setTimeout(r, 25)); return { audio: tinyWav(), ms: 1 }; },
        play: async (audio, ) => { played.push(audio); },
        maxPendingChunks: 8
    });
    // Burst: seluruh teks datang dalam SATU token raksasa.
    async function* burst() { yield text; }
    const r = await sp.speak(burst());
    assert.equal(r.interrupted, false);
    assert.ok(r.stats.maxPendingDepth <= 8, `pending tidak melewati batas (${r.stats.maxPendingDepth})`);
    assert.ok(r.stats.coalescedChunks > 0, "coalesce benar-benar terjadi saat burst");
    assert.equal(norm(r.chunks.map(c => c.text).join(" ")), norm(text), "tidak ada teks yang hilang oleh coalesce");
    assert.equal(played.length, r.chunks.length);
    for (const c of r.chunks) assert.ok(c.text.length <= 130, "wadah coalesce dipecah lagi jadi micro-chunk saat sintesis (<= maxChars MicroChunker)");
});

test("speaker: jendela jitter buffer menahan sintesis mendahului", async () => {
    const sp = new StreamingSpeaker({
        synthesize: async () => ({ audio: tinyWav(), ms: 1 }), // envelope 100 ms per chunk
        play: async () => { await new Promise(r => setTimeout(r, 120)); },
        maxBufferedAudioMs: 250
    });
    const text = Array.from({ length: 10 }, (_, i) => `Kalimat nomor ${i + 1} untuk uji jendela buffer audio.`).join(" ");
    const r = await sp.speak(wordTokens(text));
    assert.equal(r.interrupted, false);
    assert.equal(r.stats.playedChunks, r.chunks.length);
    assert.ok(r.stats.maxBufferedAudioMs <= 350,
        `buffer tidak melewati jendela + satu chunk (${r.stats.maxBufferedAudioMs} ms)`);
});

test("speaker: satu chunk gagal — giliran tetap selesai, chunk lain terputar", async () => {
    const playedTexts = [];
    const sp = new StreamingSpeaker({
        synthesize: async t => {
            if (t.includes("gagal")) throw new Error("mesin menolak chunk ini");
            return { audio: tinyWav(), ms: 1 };
        },
        play: async () => {},
        onChunk: info => playedTexts.push(info.text)
    });
    const text = "Kalimat pembuka yang aman. Kalimat gagal di tengah jalan. Kalimat penutup yang aman lagi.";
    const r = await sp.speak(wordTokens(text));
    assert.equal(r.interrupted, false);
    assert.ok(r.chunks.some(c => c.error), "chunk gagal tercatat sebagai error");
    assert.ok(r.stats.synthErrors >= 1);
    assert.ok(playedTexts.some(t => t.includes("pembuka")), "chunk sebelum gagal tetap terputar");
    assert.ok(playedTexts.some(t => t.includes("penutup")), "chunk sesudah gagal tetap terputar");
});

test("speaker: sintesis menggantung pada satu chunk — timeout mengisolasi, giliran selesai", async () => {
    const sp = new StreamingSpeaker({
        synthesize: async t => {
            if (t.includes("menggantung")) return new Promise(() => {}); // tidak pernah selesai
            return { audio: tinyWav(), ms: 1 };
        },
        play: async () => {},
        synthTimeoutMs: 150,
        synthRetries: 1
    });
    const text = "Awal yang normal saja. Bagian menggantung tanpa ujung. Akhir yang normal lagi.";
    const t0 = Date.now();
    const r = await sp.speak(wordTokens(text));
    const elapsed = Date.now() - t0;
    assert.equal(r.interrupted, false);
    assert.ok(elapsed < 5000, `giliran selesai terbatas (${elapsed} ms)`);
    assert.ok(r.chunks.some(c => c.error && /timeout/i.test(c.error)), "chunk menggantung gugur oleh timeout");
    assert.ok(r.chunks.some(c => !c.error), "chunk sehat tetap terputar");
});

test("speaker: error koneksi sesaat di-retry sekali lalu berhasil", async () => {
    let calls = 0;
    const sp = new StreamingSpeaker({
        synthesize: async () => {
            calls++;
            if (calls === 1) throw new TypeError("fetch failed");
            return { audio: tinyWav(), ms: 1 };
        },
        play: async () => {}
    });
    const r = await sp.speak(wordTokens("Satu kalimat pendek untuk dicoba."));
    assert.equal(r.interrupted, false);
    assert.ok(r.stats.retries >= 1, "retry tercatat");
    assert.ok(r.chunks.some(c => !c.error), "chunk akhirnya terputar");
});

test("speaker: barge-in membuang antrean, speaker bisa dipakai lagi sesudahnya", async () => {
    let playCalls = 0;
    const sp = new StreamingSpeaker({
        synthesize: async () => ({ audio: tinyWav(), ms: 1 }),
        play: async () => { playCalls++; await new Promise(r => setTimeout(r, 3000)); },
        stop: () => {}
    });
    const longText = Array.from({ length: 8 }, (_, i) => `Kalimat panjang nomor ${i + 1} yang terus mengalir tanpa henti.`).join(" ");
    const speaking = sp.speak(wordTokens(longText, 5));
    await new Promise(r => setTimeout(r, 150));
    const tInt = Date.now();
    sp.interrupt();
    const r = await speaking;
    assert.equal(r.interrupted, true);
    assert.ok(Date.now() - tInt < 1500, "speak() kembali cepat setelah interrupt");
    assert.ok(playCalls <= 1, "hanya chunk yang sedang diputar yang sempat mulai");

    // Giliran berikutnya pada speaker yang sama bekerja normal.
    const sp2play = [];
    const spFresh = sp; // speaker sama dipakai ulang
    spFresh._play = async () => { sp2play.push(1); };
    const r2 = await spFresh.speak(wordTokens("Kalimat pendek penutup."));
    assert.equal(r2.interrupted, false);
    assert.ok(sp2play.length >= 1, "giliran berikutnya terputar");
});

// ---------------------------------------------------------- BargeInMonitor 50 ms

test("barge-in monitor frame 50 ms: picu setelah ~100 ms energi stabil", () => {
    let hits = 0;
    const m = new BargeInMonitor({ rmsThreshold: 0.05, frameMs: 50, onSpeechStart: () => hits++ });
    m.arm();
    m.feedPcm(speechPcm(0.05));   // 1 frame: belum
    assert.equal(hits, 0);
    m.feedPcm(speechPcm(0.05));   // frame kedua: picu
    assert.equal(hits, 1);
});

test("barge-in monitor: sisa byte antar-panggilan dibawa (jahitan tidak bocor)", () => {
    let hits = 0;
    const m = new BargeInMonitor({ rmsThreshold: 0.05, frameMs: 50, onSpeechStart: () => hits++ });
    m.arm();
    const pcm = speechPcm(0.12);
    for (let off = 0; off < pcm.length; off += 777 * 2) m.feedPcm(pcm.subarray(off, off + 777 * 2));
    assert.equal(hits, 1, "energi 120 ms yang terpotong-potong tetap memicu");
});

// ---------------------------------------------------------- supervisi service

test("supervisi: proses mati tak terduga -> restart otomatis terjadwal", async () => {
    const srv = new WarmSupertonicServer({ port: 18999, restartBaseMs: 20, autoRestart: true });
    let starts = 0;
    srv.start = async () => { starts++; srv.ok = true; return srv; };
    srv._stopped = false;
    srv._everReady = true;
    const fake = new EventEmitter();
    fake.kill = () => {};
    srv.proc = fake;
    srv._watchProc(fake);
    fake.emit("exit");
    await new Promise(r => setTimeout(r, 150));
    assert.equal(starts, 1, "restart dicoba sekali");
    assert.equal(srv._restarts, 1);
    srv.stop();
});

test("supervisi: stop() sengaja -> TIDAK ada restart", async () => {
    const srv = new WarmSupertonicServer({ port: 18998, restartBaseMs: 20, autoRestart: true });
    let starts = 0;
    srv.start = async () => { starts++; return srv; };
    srv._everReady = true;
    const fake = new EventEmitter();
    fake.kill = () => {};
    srv.proc = fake;
    srv._watchProc(fake);
    srv.stop();
    fake.emit("exit");
    await new Promise(r => setTimeout(r, 120));
    assert.equal(starts, 0, "tidak ada restart setelah stop sengaja");
    assert.equal(srv.status().stopped, true);
    assert.equal(srv.status().restarts, 0);
});

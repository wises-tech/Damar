"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { extractEmbedding, cosineSim } = require("../../src/voice/speaker/speakerEmbed");
const { SpeakerProfiles } = require("../../src/voice/speaker/speakerProfiles");
const { VoiceApprovalGate, parseApprovalUtterance } = require("../../src/voice/voiceApproval");
const { encodeWavPcm16 } = require("../../src/voice/providers/speechEnvelope");

/**
 * Suara sintesis deterministik bergaya formant: tumpukan harmonik dengan
 * selubung spektral di sekitar frekuensi formant + gerbang suku kata 4 Hz.
 * Dua "pembicara" dibedakan oleh f0 & formant — cukup jauh untuk MFCC.
 */
function synthVoice({ f0 = 110, formants = [700, 1100], seconds = 2, seed = 7 }) {
    let s = seed >>> 0;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const n = Math.floor(seconds * 16000);
    const out = new Float32Array(n);
    const phaseJitter = Array.from({ length: 8 }, () => rnd() * Math.PI * 2);
    for (let i = 0; i < n; i++) {
        const t = i / 16000;
        const gate = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t + phaseJitter[0]);
        let v = 0;
        for (let k = 1; k <= 24; k++) {
            const f = k * f0 * (1 + 0.003 * Math.sin(2 * Math.PI * 5 * t));
            let amp = 0;
            for (const F of formants) amp += Math.exp(-((f - F) ** 2) / (2 * 220 ** 2));
            amp += 0.08;
            v += (amp / k) * Math.sin(2 * Math.PI * f * t + phaseJitter[k % 8]);
        }
        out[i] = 0.5 * gate * v;
    }
    return encodeWavPcm16(out, 16000);
}

const voiceA = (seed) => synthVoice({ f0: 105, formants: [650, 1050], seed });
const voiceB = (seed) => synthVoice({ f0: 235, formants: [900, 1500], seed });
const voiceC = (seed) => synthVoice({ f0: 160, formants: [500, 1900], seed });

test("embedding: suara sama mirip, suara beda menjauh", () => {
    const a1 = extractEmbedding(voiceA(1));
    const a2 = extractEmbedding(voiceA(2));
    const b1 = extractEmbedding(voiceB(3));
    const simAA = cosineSim(a1, a2);
    const simAB = cosineSim(a1, b1);
    assert.ok(simAA > 0.9, `sama-sama A harus sangat mirip (${simAA})`);
    assert.ok(simAB < simAA - 0.1, `A vs B harus jelas lebih jauh (${simAB} vs ${simAA})`);
});

test("profiles: enroll -> identify benar, tak terdaftar = unknown, berkas terenkripsi", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-spk-"));
    const profiles = new SpeakerProfiles({ file: path.join(dir, "speakers.enc"), keyFile: path.join(dir, "speakers.key") });
    profiles.enroll("owner", [voiceA(1), voiceA(2), voiceA(3)], { role: "owner" });
    profiles.enroll("tamu-terdaftar", [voiceB(1), voiceB(2), voiceB(3)], { role: "registered" });

    const idA = profiles.identify(voiceA(9));
    assert.equal(idA.speakerId, "owner");
    assert.equal(idA.role, "owner");
    const idB = profiles.identify(voiceB(9));
    assert.equal(idB.speakerId, "tamu-terdaftar");
    const idC = profiles.identify(voiceC(9), { threshold: 0.999 });
    assert.equal(idC.known, false, "di atas ambang ketat, C harus unknown");
    assert.equal(idC.role, "guest");

    const ver = profiles.verify("owner", voiceA(10));
    assert.equal(ver.match, true);
    const verWrong = profiles.verify("owner", voiceB(10), { threshold: 0.999 });
    assert.equal(verWrong.match, false);

    const raw = fs.readFileSync(path.join(dir, "speakers.enc"), "utf8");
    assert.ok(!raw.includes("owner"), "berkas profil tidak boleh memuat data polos");
    assert.ok(fs.existsSync(path.join(dir, "speakers.key")), "kunci lokal dibuat");
    assert.deepEqual(profiles.list().map(p => p.id).sort(), ["owner", "tamu-terdaftar"]);
    fs.rmSync(dir, { recursive: true, force: true });
});

test("approval: parse frasa keputusan", () => {
    assert.equal(parseApprovalUtterance("Setuju"), "approve");
    assert.equal(parseApprovalUtterance("ya, jalankan"), "approve");
    assert.equal(parseApprovalUtterance("Tolak"), "deny");
    assert.equal(parseApprovalUtterance("jangan jalankan"), "deny");
    assert.equal(parseApprovalUtterance("cuaca hari ini cerah sekali di bogor"), null);
    assert.equal(parseApprovalUtterance("ya kemarin aku pergi ke pasar dan membeli banyak sekali barang"), null);
});

test("approval gate: hanya owner terverifikasi yang diterima; semua tercatat", async () => {
    const audit = [];
    const profiles = {
        identify: (wav, { threshold }) => wav === "A"
            ? { known: true, speakerId: "owner", role: "owner", score: 0.93 }
            : { known: true, speakerId: "orang", role: "registered", score: 0.9 },
        verify: (id, wav, { threshold }) => ({ match: wav === "A", score: wav === "A" ? 0.93 : 0.4, threshold })
    };
    const gate = new VoiceApprovalGate({ profiles, audit: e => audit.push(e) });

    const ok = await gate.decide({ pendingId: "p1", wavBuffer: "A", text: "setuju", riskTier: "low" });
    assert.equal(ok.accepted, true);
    assert.equal(ok.decision, "approve");

    const notOwner = await gate.decide({ pendingId: "p2", wavBuffer: "B", text: "setuju", riskTier: "low" });
    assert.equal(notOwner.accepted, false);
    assert.equal(notOwner.reason, "SPEAKER_NOT_OWNER");

    const high = await gate.decide({ pendingId: "p3", wavBuffer: "A", text: "jalankan", riskTier: "high" });
    assert.equal(high.accepted, false);
    assert.equal(high.reason, "HIGH_TIER_REQUIRES_CLICK");

    const notPhrase = await gate.decide({ pendingId: "p4", wavBuffer: "A", text: "halo apa kabar", riskTier: "low" });
    assert.equal(notPhrase.accepted, false);
    assert.equal(notPhrase.reason, "NOT_AN_APPROVAL_UTTERANCE");

    assert.equal(audit.length, 4, "setiap percobaan tercatat di audit");
    assert.equal(audit[0].speakerScore, 0.93);
    assert.equal(audit[0].pendingId, "p1");
});

"use strict";
/* E2E approval suara: profil ASLI (Piper) + VoiceApprovalGate + audit JSONL. */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const engines = require("../src/voice/local/engines");
const { SpeakerProfiles } = require("../src/voice/speaker/speakerProfiles");
const { VoiceApprovalGate } = require("../src/voice/voiceApproval");

const OUT = path.join(__dirname, "out");
function to16k(buf, factor = 1) {
    const fi = path.join(OUT, "_a_in.wav"), fo = path.join(OUT, "_a_out.wav");
    fs.writeFileSync(fi, buf);
    const af = factor === 1 ? "aresample=16000" : `asetrate=22050*${factor},aresample=22050,atempo=${(1 / factor).toFixed(3)}`;
    execFileSync("ffmpeg", ["-y", "-i", fi, "-af", af, "-ar", "16000", "-ac", "1", fo], { stdio: "ignore" });
    const out = fs.readFileSync(fo);
    fs.rmSync(fi, { force: true }); fs.rmSync(fo, { force: true });
    return out;
}
async function speak(text, factor = 1) {
    const { audio } = await engines.synthesize(text);
    return to16k(audio, factor);
}

(async () => {
    const dir = path.join(OUT, "approval-vault");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const auditFile = path.join(dir, "voice-approvals.jsonl");
    const profiles = new SpeakerProfiles({ file: path.join(dir, "speakers.enc"), keyFile: path.join(dir, "speakers.key") });
    const enrollTexts = [
        "Selamat pagi, saya mau memeriksa jadwal hari ini.",
        "Tolong nyalakan lampu dan putar musik yang tenang.",
        "Cuaca di luar sedang cerah dan angin bertiup sepoi-sepoi."
    ];
    const ownerWavs = [], guestWavs = [];
    for (const t of enrollTexts) { ownerWavs.push(await speak(t, 1)); guestWavs.push(await speak(t, 1.18)); }
    profiles.enroll("pemilik-uji", ownerWavs, { role: "owner" });
    profiles.enroll("tamu-uji", guestWavs, { role: "registered" });

    const gate = new VoiceApprovalGate({ profiles, audit: entry => fs.appendFileSync(auditFile, JSON.stringify(entry) + "\n") });
    const cases = [];
    const run = async (name, wav, text, riskTier) => {
        const r = await gate.decide({ pendingId: `pend-${name}`, wavBuffer: wav, text, riskTier });
        cases.push({ name, text, riskTier, accepted: r.accepted, decision: r.decision ?? null, reason: r.reason ?? null, speakerId: r.audit?.speakerId ?? null, speakerScore: r.audit?.speakerScore ?? null });
        console.log(name, JSON.stringify(cases[cases.length - 1]));
    };

    await run("owner-setuju-pendek", await speak("Setuju."), "setuju", "low");
    await run("owner-setuju-panjang", await speak("Ya, saya setuju. Jalankan sekarang."), "ya, saya setuju. jalankan sekarang", "low");
    await run("owner-tier-tinggi", await speak("Ya, saya setuju. Jalankan sekarang."), "ya, saya setuju. jalankan sekarang", "high");
    await run("tamu-setuju", await speak("Ya, saya setuju. Jalankan sekarang.", 1.18), "ya, saya setuju. jalankan sekarang", "low");
    await run("owner-bukan-approval", await speak("Cuaca hari ini cerah sekali."), "cuaca hari ini cerah sekali", "low");
    await run("owner-tolak", await speak("Tidak, tolak saja."), "tidak, tolak saja", "medium");

    const auditLines = fs.readFileSync(auditFile, "utf8").trim().split("\n").map(l => JSON.parse(l));
    const result = { cases, auditEntries: auditLines.length, auditSample: auditLines[0] };
    fs.writeFileSync(path.join(OUT, "approval-e2e.json"), JSON.stringify(result, null, 1));
    console.log("audit entries:", auditLines.length);
})().catch(e => { console.error("APPROVAL FAIL:", e.message); process.exit(1); });

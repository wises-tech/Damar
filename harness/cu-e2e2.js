"use strict";
/* E2E suara -> computer-use v2 (substrat Fase 5, broker computer-use.cjs):
 * perintah suara tersintesis -> STT ggml-base -> intent (stand-in
 * ToolSelector) -> broker CU dengan konteks izin repo (requestPermission
 * perekam) -> aksi nyata pada aplikasi FIXTURE terisolasi milik repo
 * (bukan aplikasi owner) -> verifikasi lewat berkas ground-truth fixture.
 * Governance dibuktikan dua arah: izin 'never' -> broker menolak & fixture
 * tak berubah; izin 'once' -> aksi jalan & terverifikasi.
 * WAJIB jalan di sesi interaktif (schtasks /IT). */
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execSync } = require("node:child_process");
const engines = require("../src/voice/local/engines");
const cu = require("../apps/desktop/src/core-host/computer-use.cjs");

const OUT = path.join(__dirname, "out", "cu-e2e.json");
const TITLE = "DAMAR-CU-FIXTURE-VOICE";
const PAYLOAD = "halo suara damar";
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    const chain = { at: new Date().toISOString(), version: 2, steps: [] };
    const step = (name, data) => { chain.steps.push({ name, ...data }); console.log(name, JSON.stringify(data).slice(0, 220)); };

    // 1) Suara -> STT
    const spoken = "Damar, tekan tombolnya lalu tulis halo suara di kotak teks.";
    const { audio } = await engines.synthesize(spoken);
    const stt = await engines.transcribeWav(audio, { model: "ggml-base" });
    const text = stt.text.toLowerCase();
    step("stt", { spoken, transcript: stt.text.trim(), sttMs: stt.ms });

    // 2) Intent dari transkrip asli
    const wantClick = text.includes("tombol") || text.includes("tekan");
    const wantType = text.includes("tulis");
    step("intent", { clickButton: wantClick, typeText: wantType, payload: PAYLOAD });
    if (!wantClick || !wantType) throw new Error("intent tidak lengkap dari transkrip");

    // 3) Fixture terisolasi (pola tes repo)
    const base = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "damar-cu-voice-"));
    const scratch = path.join(base, "cu"); fs.mkdirSync(scratch, { recursive: true });
    const stateFile = path.join(base, "state.json");
    fs.writeFileSync(stateFile, JSON.stringify({}));
    const fixture = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
        path.join(__dirname, "..", "apps", "desktop", "tests", "fixtures", "cu-app.ps1"),
        "-StateFile", stateFile, "-Title", TITLE], { stdio: "ignore" });
    const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { return {}; } };
    let st = {};
    for (let i = 0; i < 60; i++) { st = readState(); if (st.controls?.bPress) break; await sleep(250); }
    if (!st.controls?.bPress) throw new Error("fixture tidak siap");
    step("fixture", { title: TITLE, controls: Object.keys(st.controls) });

    // 4) Broker CU (persis pola tests/computer-use.test.cjs)
    let PY = null;
    try { PY = execSync('python -c "import sys;print(sys.executable)"', { encoding: "utf8" }).trim(); } catch { }
    const events = { permissions: [], answer: "never" };
    const ctx = { root: base, cliSession: "cu-voice", sessionEndsAt: Date.now() + 600000, signal: new AbortController().signal,
        requestPermission: async card => { events.permissions.push(card?.title ?? "card"); return events.answer; }, emit() { } };
    const authority = {
        evaluate: async () => ({ allowed: false }), grant: async () => { }, consume: async () => { },
        execute: async ({ driver, verify }) => { const result = await driver({}); const checked = await verify(result);
            return checked.checks.every(c => c.passed) ? { outcome: "EXECUTED_VERIFIED", checks: checked.checks }
                : { outcome: "VERIFICATION_FAILED", checks: checked.checks }; }
    };
    const AITool = class { constructor(spec) { Object.assign(this, spec); } };
    cu.configureComputerUse({ python: PY, scratch });
    const tools = cu.createComputerUseTools({ AITool, authority, broker: { context: id => id === "cu-voice" ? ctx : null }, visionCapable: () => false });
    const actTool = tools.find(t => t.name === "computer_use_act");
    const observeTool = tools.find(t => t.name === "computer_use_observe");
    const run = (tool, args) => tool.execute(args, { ingress: { sessionId: "cu-voice" } });

    const b = st.controls.bPress, t = st.controls.tText;
    const bx = Math.round(b.x + b.w / 2), by = Math.round(b.y + b.h / 2);
    const tx = Math.round(t.x + t.w / 2), ty = Math.round(t.y + t.h / 2);

    // 5) Governance: izin DITOLAK -> tidak ada aksi yang mendarat
    const deniedClick = JSON.parse(await run(actTool, { title: TITLE, action: "click", x: bx, y: by }));
    await sleep(600);
    const afterDeny = readState();
    step("gate_izin_ditolak", { result: deniedClick, pressedAfterDeny: afterDeny.pressed ?? 0, permissionCards: events.permissions.length });

    // 6) Izin DIBERIKAN sekali -> rantai aksi dari perintah suara
    events.answer = "once";
    const observed = JSON.parse(await run(observeTool, { title: TITLE }));
    step("observe", { ok: observed.ok ?? observed.success ?? null, keys: Object.keys(observed).slice(0, 8) });
    const clicked = JSON.parse(await run(actTool, { title: TITLE, action: "click", x: bx, y: by }));
    await sleep(500);
    const focusClick = JSON.parse(await run(actTool, { title: TITLE, action: "click", x: tx, y: ty }));
    const typed = JSON.parse(await run(actTool, { title: TITLE, action: "type", text: PAYLOAD }));
    await sleep(700);
    const finalState = readState();
    step("aksi", { clicked, focusClick, typed });
    step("verifikasi", { pressed: finalState.pressed ?? 0, typed: finalState.typed ?? "" });

    chain.verified = (finalState.pressed === 1) && (finalState.typed === PAYLOAD) && ((afterDeny.pressed ?? 0) === 0);
    fixture.kill();
    fs.writeFileSync(OUT, JSON.stringify(chain, null, 1));
    console.log("CU-E2E v2 verified =", chain.verified);
})().catch(e => {
    try { fs.writeFileSync(OUT, JSON.stringify({ error: e.message }, null, 1)); } catch { }
    console.error("CU-E2E v2 FAIL:", e.message);
    process.exit(1);
});

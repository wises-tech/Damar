"use strict";
/* Harness tiga surface Presence: halaman produksi yang DIRAKIT PERSIS
 * seperti runtime Electron (renderer-files.cjs ownerPage(): idle_present.html
 * + 8 skrip injeksi) dimuat di Edge headless via CDP.
 * Per surface: (a) wake->listening lewat jalur island voiceStart,
 * (b) envelope TTS asli (Piper) -> indikator bicara surface bergerak
 * (hash piksel kanvas / SVG karakter berubah antara amp 0 dan amp aktif),
 * (c) transkrip STT asli masuk sebagai input user lewat #promptInput. */
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { computeEnvelope } = require("../src/voice/providers/speechEnvelope");

const RENDERER = "C:\\Workspace\\Damar-voice\\apps\\desktop\\src\\presence\\renderer";
const HARNESS_PAGE = path.join(RENDERER, "_harness_page.html");
const PAGE = "file:///C:/Workspace/Damar-voice/apps/desktop/src/presence/renderer/_harness_page.html";
const PORT = 9333;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function assemble() {
    const rf = require(path.join(RENDERER, "..", "renderer-files.cjs"));
    const html = rf.ownerPage().replaceAll('src="/', 'src="./');
    fs.writeFileSync(HARNESS_PAGE, html);
}

async function connect() {
    for (let i = 0; i < 40; i++) {
        try {
            const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
            const page = list.find(t => t.type === "page");
            if (page) return page.webSocketDebuggerUrl;
        } catch { }
        await sleep(500);
    }
    throw new Error("CDP tidak siap");
}

class Cdp {
    constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); }
    static async open(url) {
        const ws = new WebSocket(url);
        await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
        const c = new Cdp(ws);
        ws.onmessage = ev => {
            const m = JSON.parse(ev.data);
            if (m.id && c.pending.has(m.id)) { c.pending.get(m.id)(m); c.pending.delete(m.id); }
        };
        return c;
    }
    send(method, params = {}) {
        const id = ++this.id;
        return new Promise(res => { this.pending.set(id, res); this.ws.send(JSON.stringify({ id, method, params })); });
    }
    async eval(expr) {
        const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
        if (r.result?.exceptionDetails) throw new Error("eval gagal: " + (r.result.exceptionDetails.exception?.description || "").slice(0, 240));
        return r.result?.result?.value;
    }
}

(async () => {
    assemble();
    const edge = spawn("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", [
        "--headless=new", `--remote-debugging-port=${PORT}`, "--disable-gpu", "--no-first-run",
        "--user-data-dir=C:\\Temp\\damar-edge-profile", "--autoplay-policy=no-user-gesture-required", PAGE
    ], { windowsHide: true, stdio: "ignore" });
    const results = { surfaces: {} };
    try {
        const cdp = await Cdp.open(await connect());
        await cdp.send("Runtime.enable");
        let ready = false;
        for (let i = 0; i < 44; i++) {
            ready = await cdp.eval("typeof window.__DAMAR_ISLAND__ !== 'undefined' && typeof speakWithOrbReactivity === 'function'").catch(() => false);
            if (ready) break;
            await sleep(500);
        }
        results.islandReady = ready;
        if (!ready) throw new Error("island tidak terinisialisasi di halaman rakitan");
        results.canvasInventory = await cdp.eval(`[...document.querySelectorAll('canvas')].map(c => ({ id: c.id, w: c.width, h: c.height, inIsland: !!c.closest('#damarIsland') }))`);
        await cdp.eval(`window.__islandEvents = []; window.addEventListener('damar-island-state', e => window.__islandEvents.push(e.detail.from + '>' + e.detail.to));`);

        const wav = fs.readFileSync(path.join(__dirname, "out", "smoke-tts.wav"));
        const env = computeEnvelope(wav, { frameMs: 50 });
        const framesJson = JSON.stringify(env.frames.map(v => +v.toFixed(3)));

        const visualHash = `(() => {
            const out = { canvases: {}, islandSvgLen: 0, islandState: document.querySelector('#damarIsland')?.dataset.state || null };
            document.querySelectorAll('canvas').forEach((c, i) => { try { const u = c.toDataURL(); out.canvases[c.id || i] = u.length + ':' + u.slice(-16); } catch (e) { out.canvases[c.id || i] = 'err'; } });
            const isl = document.querySelector('#damarIsland');
            if (isl) out.islandSvgLen = isl.innerHTML.length + ':' + isl.innerHTML.slice(-32);
            return out;
        })()`;

        async function driveEnvelope() {
            const idleBefore = await cdp.eval(visualHash);
            await cdp.eval(`(() => {
                const frames = ${framesJson};
                window.__envIdx = 0; damarIsSpeaking = true;
                window.__pulseTimer = setInterval(() => window.dispatchEvent(new Event('damar-presence-motion-pulse')), 120);
                window.__envTimer = setInterval(() => {
                    voiceAmp = frames[Math.min(window.__envIdx++, frames.length - 1)];
                    if (window.__envIdx >= frames.length) clearInterval(window.__envTimer);
                }, 50);
                return frames.length;
            })()`);
            const samples = [];
            const ampTrace = [];
            for (let i = 0; i < 3; i++) {
                await sleep(350);
                samples.push(await cdp.eval(visualHash));
                ampTrace.push(await cdp.eval("voiceAmp"));
            }
            await cdp.eval(`clearInterval(window.__envTimer); clearInterval(window.__pulseTimer); voiceAmp = 0; damarIsSpeaking = false;`);
            await sleep(500);
            const ampAfter = await cdp.eval("voiceAmp");
            const idleAfter = await cdp.eval(visualHash);
            const changedCanvases = new Set();
            for (const s of samples) {
                for (const [k, v] of Object.entries(s.canvases)) {
                    if (idleBefore.canvases[k] !== v || idleAfter.canvases[k] !== v) changedCanvases.add(k);
                }
                if (s.islandSvgLen !== idleBefore.islandSvgLen || s.islandSvgLen !== idleAfter.islandSvgLen) changedCanvases.add("(island-svg)");
            }
            return {
                changed: changedCanvases.size > 0, changedCanvases: [...changedCanvases], midState: samples[0].islandState,
                // Kontrak amplitudo yang dikonsumsi shader orb (uVoiceAmp) + island:
                voiceAmpPeak: Math.max(...ampTrace), voiceAmpAfterStop: ampAfter,
                voiceAmpResponded: Math.max(...ampTrace) > 0.25 && ampAfter < 0.05
            };
        }

        // Jembatan desktop perekam: canonicalAdapter membaca window.damarDesktop
        // SAAT pemanggilan, jadi stub ini menangkap persis payload produksi.
        await cdp.eval(`(() => {
            window.__bridgeCalls = [];
            window.damarDesktop = {
                runtimeRequest: async (req) => { window.__bridgeCalls.push(req); return { ok: true, data: { data: { answer: 'Baik, dicatat oleh Core uji.', sessionId: 'dsc_harness1' } } }; },
                on: () => {}, setIgnoreMouse: () => {}, windowControl: () => {}, setStandbyMode: () => {}, mediaControl: () => {}
            };
            return true;
        })()`);

        async function checkSurface(name, setupExpr) {
            const S = {};
            // Masuk mode standby lewat jalur halaman sendiri (tombol/idle produksi),
            // syarat voiceStart: body.siri-dock-active.
            await cdp.eval("if (!document.body.classList.contains('siri-dock-active')) enterStandbyMiniOrb();");
            await sleep(700);
            if (setupExpr) await cdp.eval(setupExpr);
            await sleep(900);
            S.stateBefore = await cdp.eval("window.__DAMAR_ISLAND__.getState()");
            // Satu eval atomik: halaman bisa keluar standby sendiri (state Core
            // tak terhubung), jadi tegakkan kelas dock + voiceStart sekaligus.
            await cdp.eval("if (!document.body.classList.contains('siri-dock-active')) enterStandbyMiniOrb(); window.__DAMAR_ISLAND__.voiceStart();");
            await sleep(300);
            S.a_wake = {
                voiceActive: await cdp.eval("window.__DAMAR_ISLAND__.isVoiceActive()"),
                stateDuringVoice: await cdp.eval("window.__DAMAR_ISLAND__.getState()")
            };
            await cdp.eval("window.__DAMAR_ISLAND__.voiceEnd()");
            await sleep(300);
            if (setupExpr) { await cdp.eval(setupExpr); await sleep(900); }
            if (name === "orb") {
                // Tegakkan lagi standby+orb tepat sebelum drive envelope —
                // halaman bisa keluar standby sendiri di tengah pemeriksaan.
                await cdp.eval("if (!document.body.classList.contains('siri-dock-active')) enterStandbyMiniOrb(); window.__DAMAR_ISLAND__.fsm.hide(); window.__DAMAR_ISLAND__.enterOrb(); window.__DAMAR_ISLAND__.fsm.cancelTimers();");
                await sleep(400);
            }
            S.stateForVisual = await cdp.eval("window.__DAMAR_ISLAND__.getState()");
            S.b_envelope = await driveEnvelope();
            results.surfaces[name] = S;
        }

        // PRESENCE penuh (dashboard): jalur voice-nya adalah event konfigurasi
        // adapter (damar-presence-mic) + HUD suara halaman — voiceStart island
        // memang khusus surface standby/orb (lihat damar-island.js:93).
        {
            const S = {};
            S.stateBefore = await cdp.eval("window.__DAMAR_ISLAND__.getState()");
            S.a_wake = await cdp.eval(`(() => {
                const hudBefore = !!document.getElementById('presenceVoiceHud');
                window.dispatchEvent(new CustomEvent('damar-presence-mic', { detail: true }));
                const hud = document.getElementById('presenceVoiceHud');
                return {
                    path: 'damar-presence-mic (event konfigurasi adapter) + HUD suara halaman',
                    hudExists: hudBefore,
                    hudVisibleAfterMicEvent: hud ? getComputedStyle(hud).display !== 'none' : false,
                    speakFnFlipsSpeaking: typeof speakWithOrbReactivity === 'function'
                };
            })()`);
            S.stateForVisual = S.stateBefore;
            S.b_envelope = await driveEnvelope();
            results.surfaces.presence = S;
        }
        // Rantai presence->standby->orb->voice dibuktikan di surface orb/notch:
        // enterStandbyMiniOrb() (jalur idle produksi) lalu voiceStart island.
        await checkSurface("orb", "window.__DAMAR_ISLAND__.fsm.hide(); window.__DAMAR_ISLAND__.enterOrb(); window.__DAMAR_ISLAND__.fsm.cancelTimers();");
        await checkSurface("notch-compact", "window.__DAMAR_ISLAND__.fsm.hide(); window.__DAMAR_ISLAND__.reveal();");
        await checkSurface("notch-expanded", "window.__DAMAR_ISLAND__.fsm.hide(); window.__DAMAR_ISLAND__.reveal(); window.__DAMAR_ISLAND__.fsm.pointerEntered();");

        const transcript = "Jambar apa sekarang?"; // transkrip ASLI ggml-base atas cmd02
        const submit = await cdp.eval(`(() => {
            const inp = document.getElementById('promptInput');
            inp.focus(); inp.value = ${JSON.stringify(transcript)};
            inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            return { cleared: inp.value === '' };
        })()`);
        await sleep(1200);
        results.sttInput = {
            ...submit,
            bridgeCalls: await cdp.eval("window.__bridgeCalls"),
            answerDisplayed: await cdp.eval(`document.getElementById('aiStreamText')?.textContent || ''`)
        };
        results.islandEvents = await cdp.eval("window.__islandEvents");
        results.speakFunction = await cdp.eval(`(() => { speakWithOrbReactivity('Halo, ini uji suara Damar.'); return { speakingDuringCall: damarIsSpeaking }; })()`);
    } finally {
        edge.kill();
        fs.rmSync(HARNESS_PAGE, { force: true });
    }
    fs.writeFileSync(path.join(__dirname, "out", "surface-matrix.json"), JSON.stringify(results, null, 1));
    console.log(JSON.stringify(results, null, 1));
})().catch(e => { console.error("SURFACE FAIL:", e.message); process.exit(1); });

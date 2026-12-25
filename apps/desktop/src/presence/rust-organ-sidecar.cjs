"use strict";
/*
 * Rust organ sidecar.
 *
 * Damar Rust Core owns the process lifecycle. This launcher only starts the
 * original Electron-era organ services that are already in this repository:
 * the God's Eye bridge (Cesium globe proxy on 5199, original Cybersec page,
 * Indonesian data layers, chat dock) and the Supertonic TTS service on 8128.
 * No replacement UI is served from here.
 */
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..", "..", "..", "..");
process.chdir(repoRoot);

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

async function main() {
  const { createGodsEyeBridge } = require(path.join(__dirname, "gods-eye-bridge.cjs"));
  const bridge = createGodsEyeBridge();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Globe and TTS start in parallel: Supertonic must never hold the
  // globe retry hostage. The old shape installed a fixed 10 second
  // retry interval only after TTS finished, which quantized globe
  // readiness to 10 second ticks and read as a 30 second globe.
  // Fast backoff first (250 ms doubling to 5 s), watchdog forever so
  // a Vite that dies later is restarted without a Core restart.
  const globeLoop = async () => {
    let attempt = 0;
    let lastRunning = null;
    for (;;) {
      attempt += 1;
      try {
        const st = await bridge.start();
        const runningNow = Boolean(st && st.running);
        if (runningNow === lastRunning && runningNow) {
          attempt = 0;
          await sleep(5_000);
          continue;
        }
        lastRunning = runningNow;
        log("gods-eye", JSON.stringify({
          attempt,
          running: Boolean(st && st.running),
          reason: st && st.reason ? String(st.reason) : null,
          childAlive: Boolean(st && st.childAlive),
          lastChildExit: st && st.lastChildExit ? st.lastChildExit : null,
        }));
        if (st && st.running) {
          attempt = 0;
          await sleep(5_000);
          continue;
        }
      } catch (err) {
        log("gods-eye start failed", String(err && err.message ? err.message : err));
      }
      const backoff = Math.min(5_000, 250 * 2 ** Math.min(attempt, 5));
      await sleep(backoff);
    }
  };

  const ttsLoop = async () => {
    let attempt = 0;
    for (;;) {
      attempt += 1;
      try {
        const engines = require(path.join(repoRoot, "src", "voice", "local", "engines.js"));
        if (typeof engines.ensureSupertonicServer !== "function") return;
        const svc = await engines.ensureSupertonicServer();
        const ready = Boolean(svc && (svc.ok || svc.ready || svc.port));
        log("supertonic", JSON.stringify({
          attempt, ready, port: svc && svc.port ? svc.port : 8128,
        }));
        if (ready) return;
      } catch (err) {
        log("supertonic start failed", String(err && err.message ? err.message : err));
      }
      await sleep(Math.min(10_000, 500 * 2 ** Math.min(attempt, 5)));
    }
  };

  globeLoop();
  ttsLoop();

  const stop = () => {
    try { if (bridge && typeof bridge.stop === "function") bridge.stop(); } catch {}
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  setInterval(() => {}, 60_000);
}

main().catch((err) => {
  log("sidecar fatal", String(err && err.stack ? err.stack : err));
  process.exit(1);
});

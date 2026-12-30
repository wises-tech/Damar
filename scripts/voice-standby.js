"use strict";

/**
 * voice-standby — jalur standby wake-word Damar (alat/demo, bukan daemon).
 *
 * Menghubungkan WhisperWakeWordProvider ke VoiceRuntime lewat titik masuk
 * yang memang disediakan runtime: wakeDetect(text). Dua sumber audio:
 *
 *   node scripts/voice-standby.js --file rekaman.wav
 *       Proses satu berkas WAV 16 kHz; setiap wake yang terdeteksi
 *       diteruskan ke VoiceRuntime dan transisinya dicetak.
 *
 *   node scripts/voice-standby.js --mic
 *       Alirkan mikrofon default (ffmpeg dshow) ke spotter secara
 *       real-time. Butuh ffmpeg di PATH. Berhenti dengan Ctrl+C.
 *
 * Catatan arsitektur: di daemon produksi, kepemilikan proses audio tetap
 * di Manager capability (voice.audio, deny-until-ratified). Skrip ini
 * adalah perkakas operator untuk membuktikan rantai spotter -> runtime
 * tanpa mengubah pagar itu.
 */

const fs = require("node:fs");
const { spawn } = require("node:child_process");

const { WhisperWakeWordProvider } = require("../src/voice/providers/wakeWordWhisper");
const { VoiceRuntime } = require("../src/voice/voiceRuntime");
const { voiceConfig } = require("../src/voice/config");

async function main() {
    const args = process.argv.slice(2);
    const cfg = voiceConfig();

    const runtime = new VoiceRuntime();
    runtime.on("wake", ev => console.log(`[runtime] WAKE (${ev.source}) ${ev.text ?? ""}`));
    runtime.on("ack", ack => console.log(`[runtime] ACK "${ack}"`));
    runtime.on("state", ({ from, to }) => console.log(`[runtime] ${from} -> ${to}`));

    const spotter = new WhisperWakeWordProvider({
        wakeWord: cfg.wakeWord,
        model: cfg.wakeModel || "ggml-tiny",
        prompt: cfg.wakePrompt ? cfg.wakePrompt : null,
        onWake: ev => {
            console.log(`[spotter] wake terdeteksi: "${ev.text}" (segmen ${ev.segmentMs} ms)`);
            runtime.wakeDetect(ev.text);
        }
    });
    spotter.start();

    if (args[0] === "--file" && args[1]) {
        const wav = fs.readFileSync(args[1]);
        const evs = await spotter.processWav(wav);
        console.log(`[spotter] selesai: ${evs.length} wake dari ${spotter.segmentsChecked} segmen tercek`);
        console.log("[spotter] status:", JSON.stringify(spotter.status()));
        return;
    }

    if (args[0] === "--mic") {
        console.log("[spotter] mendengarkan mikrofon (ffmpeg dshow) — Ctrl+C untuk berhenti");
        const ff = spawn("ffmpeg", ["-f", "dshow", "-i", "audio=default", "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1"],
            { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
        ff.stdout.on("data", chunk => spotter.feedPcm(chunk));
        process.on("SIGINT", async () => {
            ff.kill();
            await spotter.flush();
            console.log("\n[spotter] status:", JSON.stringify(spotter.status()));
            process.exit(0);
        });
        return;
    }

    console.log("Pakai: node scripts/voice-standby.js --file <wav-16k> | --mic");
}

main().catch(error => {
    console.error("[voice-standby] gagal:", error.message);
    process.exit(1);
});

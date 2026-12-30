"use strict";
/* Suite latensi percakapan: (a) akhir ucapan->final, (b) transkrip->audio
 * pertama, (c) respons panjang: audio pertama vs teks lengkap, (d) rincian
 * per tahap, + barge-in wall-clock, + CPU always-on. Semua di Aether. */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const engines = require("../src/voice/local/engines");
const { parseWav } = require("../src/voice/providers/speechEnvelope");
const { StreamingTranscriber, StreamingSpeaker, BargeInMonitor } = require("../src/voice/local/streaming");
const { WhisperWakeWordProvider } = require("../src/voice/providers/wakeWordWhisper");

const MODEL = process.argv[2] || "ggml-tiny";
const CORPUS = path.join(__dirname, "corpus");
const sleep = ms => new Promise(r => setTimeout(r, ms));

function wavToPcm(file) {
    const { samples, sampleRate } = parseWav(fs.readFileSync(file));
    if (sampleRate !== 16000) throw new Error("korpus harus 16k");
    const pcm = Buffer.alloc(samples.length * 2);
    samples.forEach((s, i) => pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2));
    return pcm;
}

async function main() {
    const out = { model: MODEL, at: new Date().toISOString() };

    // ---- cold start (diukur terpisah, BUKAN latensi percakapan)
    const warm = new engines.WarmWhisperServer({ model: MODEL, port: 8191 });
    const cs = Date.now();
    await warm.start();
    out.coldStart = { warmServerLoadMs: warm.loadMs ?? (Date.now() - cs), note: "muat model whisper-server + warmup" };

    // ---- (a) akhir ucapan -> transkrip final (streaming, endpoint 400 ms)
    const stt = new StreamingTranscriber({
        transcriber: async (wav, { final }) => warm.transcribe(wav),
        endpointMs: 400, partialIntervalMs: 700
    });
    const aRows = [];
    for (const id of ["cmd02", "cmd05", "cmd09"]) {
        const pcm = wavToPcm(path.join(CORPUS, `${id}.wav`));
        const silence = Buffer.alloc(3200 * 8); // 800 ms hening penutup
        const before = stt.finals.length;
        for (let off = 0; off < pcm.length; off += 3200) stt.feedPcm(pcm.subarray(off, off + 3200));
        for (let off = 0; off < silence.length; off += 3200) stt.feedPcm(silence.subarray(off, off + 3200));
        const deadline = Date.now() + 15000;
        while (stt.finals.length <= before && Date.now() < deadline) await sleep(100);
        const fin = stt.finals[stt.finals.length - 1];
        if (stt.finals.length > before && fin) {
            aRows.push({
                id, speechMs: fin.speechMs, endpointMs: fin.endpointMs,
                finalizeMs: fin.finalizeMs,
                endOfSpeechToFinalMs: fin.endpointMs + fin.finalizeMs,
                partialsSeen: stt.partials.length, text: fin.text.trim()
            });
        }
    }
    out.a_endOfSpeechToFinal = aRows;

    // ---- pemutar stub: "memutar" = menunggu durasi audio (menghormati stop)
    function makePlayer() {
        const state = { playing: false, stoppedAt: null, playedChunks: 0 };
        return {
            state,
            play: async (audio) => {
                state.playing = true; state.playedChunks++;
                const durMs = parseWav(audio).durationMs;
                const t0 = Date.now();
                while (Date.now() - t0 < durMs) {
                    if (!state.playing) break;
                    await sleep(20);
                }
                state.playing = false;
            },
            stop: () => { if (state.playing) { state.playing = false; state.stoppedAt = Date.now(); } }
        };
    }

    // ---- (b) transkrip -> audio TTS pertama (respons 1 kalimat)
    {
        const player = makePlayer();
        const speaker = new StreamingSpeaker({ synthesize: t => engines.synthesize(t), play: player.play, stop: player.stop });
        async function* tokens() {
            await sleep(120); // model mulai mengeluarkan token pertama
            yield "Baik, ";
            await sleep(60);
            yield "lampu ruang tamu ";
            await sleep(60);
            yield "sudah saya nyalakan.";
        }
        const r = await speaker.speak(tokens());
        out.b_transcriptToFirstAudio = {
            firstAudioMs: r.firstAudioMs, textCompleteMs: r.textCompleteMs,
            chunks: r.chunks.map(c => ({ text: c.text, synthMs: c.synthMs, audioMs: Math.round(c.audioMs ?? 0) }))
        };
    }

    // ---- (c) respons panjang: audio pertama HARUS sebelum teks lengkap
    {
        const player = makePlayer();
        const speaker = new StreamingSpeaker({ synthesize: t => engines.synthesize(t), play: player.play, stop: player.stop });
        const sentences = [
            "Selamat pagi, berikut ringkasan jadwalmu hari ini.",
            "Pukul sembilan ada rapat tim di ruang utama.",
            "Setelah itu, pukul sebelas, ada panggilan dengan klien dari Jakarta.",
            "Siang hari relatif kosong, cocok untuk fokus bekerja.",
            "Sore nanti pukul empat ada tenggat laporan mingguan.",
            "Terakhir, jangan lupa membeli susu dan roti untuk besok pagi."
        ];
        async function* tokens() {
            for (const s of sentences) {
                const words = s.split(" ");
                for (const w of words) { yield w + " "; await sleep(30); } // ±30 ms/token
            }
        }
        const r = await speaker.speak(tokens());
        out.c_longResponse = {
            firstAudioMs: r.firstAudioMs, textCompleteMs: r.textCompleteMs,
            audioBeforeTextComplete: r.firstAudioMs !== null && r.textCompleteMs !== null && r.firstAudioMs < r.textCompleteMs,
            leadMs: (r.textCompleteMs ?? 0) - (r.firstAudioMs ?? 0),
            chunkCount: r.chunks.length
        };
    }

    // ---- barge-in wall-clock: playback berjalan, user menyela
    {
        const longText = "Baik, saya bacakan laporan lengkapnya sekarang. " +
            "Pertama, penjualan minggu ini naik dua belas persen dibanding minggu lalu. " +
            "Kedua, ada tiga pesanan besar yang menunggu konfirmasi pembayaran dari pelanggan.";
        const { audio } = await engines.synthesize(longText);
        const player = makePlayer();
        const speaker = new StreamingSpeaker({ synthesize: t => engines.synthesize(t), play: player.play, stop: player.stop });
        async function* oneShot() { yield longText; }
        const speakPromise = speaker.speak(oneShot());
        await sleep(900); // playback sedang berjalan
        const speechPcm = wavToPcm(path.join(CORPUS, "cmd02.wav"));
        let speechStartAt = null, stopLatencyMs = null;
        const monitor = new BargeInMonitor({
            rmsThreshold: 0.05,
            onSpeechStart: () => { speaker.interrupt(); }
        }).arm();
        const feedStart = Date.now();
        for (let off = 0; off < speechPcm.length; off += 3200) {
            if (speechStartAt === null) speechStartAt = Date.now();
            monitor.feedPcm(speechPcm.subarray(off, off + 3200));
            if (player.state.stoppedAt) { stopLatencyMs = player.state.stoppedAt - speechStartAt; break; }
            await sleep(100); // umpan real-time: 100 ms audio per 100 ms dinding
        }
        if (stopLatencyMs === null && player.state.stoppedAt) stopLatencyMs = player.state.stoppedAt - speechStartAt;
        const r = await speakPromise;
        out.bargeIn = {
            speechStartToPlaybackStoppedMs: stopLatencyMs,
            interrupted: r.interrupted,
            playbackWasRunning: true,
            note: "pemutar stub setia-durasi; jalur deteksi+interrupt asli (BargeInMonitor->StreamingSpeaker.interrupt->stop)"
        };
    }

    // ---- CPU always-on: spotter di atas campuran ucapan+hening 60 dtk
    {
        const mix = path.join(__dirname, "out", "mix60.wav");
        fs.mkdirSync(path.dirname(mix), { recursive: true });
        if (!fs.existsSync(mix)) {
            const list = ["cmd01", "cmd02", "cmd03", "cmd04", "cmd05", "cmd06", "cmd07", "cmd08"]
                .map(id => `file '${path.join(CORPUS, id + ".wav").replace(/\\/g, "/")}'`).join("\n");
            const listFile = path.join(__dirname, "out", "concat.txt");
            fs.writeFileSync(listFile, list);
            execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", listFile,
                "-af", "apad=whole_dur=60", "-t", "60", "-ar", "16000", "-ac", "1", mix], { stdio: "ignore" });
        }
        const pcm = wavToPcm(mix);
        const spotter = new WhisperWakeWordProvider({ model: "ggml-tiny", prompt: "Damar", cooldownMs: 0, silenceMs: 400 });
        const cpu0 = process.cpuUsage();
        const w0 = Date.now();
        for (let off = 0; off < pcm.length; off += 3200) spotter.feedPcm(pcm.subarray(off, off + 3200));
        await spotter.flush();
        const cpu = process.cpuUsage(cpu0);
        const wallMs = Date.now() - w0;
        const cpuMs = (cpu.user + cpu.system) / 1000;
        out.alwaysOnCpu = {
            fileSeconds: 60, wallMs, cpuMs: Math.round(cpuMs),
            pctOfOneCore: +(cpuMs / 600).toFixed(2), // % terhadap 60 dtk audio pada 1 core
            segmentsChecked: spotter.segmentsChecked, segmentsHeard: spotter.segmentsHeard,
            note: "proses node induk saja; whisper-cli anak diukur terpisah lewat total CPU sistem tidak tersedia di harness ini — angka ini = biaya segmenter+orkestrasi; biaya inferensi tiny per segmen ada di roundtrip (RTF)"
        };
    }

    await warm.stop();
    fs.writeFileSync(path.join(__dirname, "out", `latency-${MODEL.replace(/[^a-z0-9]/gi, "_")}.json`), JSON.stringify(out, null, 1));
    console.log(JSON.stringify(out, null, 1));
}

main().catch(e => { console.error("LATENCY FAIL:", e.message); process.exit(1); });

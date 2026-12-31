const path = require("node:path");
const fs = require("node:fs");

const telemetry = require("./telemetryService");
const JsonStore = require("../core/config/JsonStore");

/**
 * Suara ARDI (buatan Damar) memakai edge-tts (Microsoft Neural,
 * id-ID-ArdiNeural — pria Indonesia). Berbeda dari Kokoro: disintesis
 * lokal lewat CLI edge-tts, dikembalikan sebagai mp3 dan diputar di
 * Console seperti suara neural lain. resolveEdge menerjemahkan alias.
 */
function resolveEdge(want) {
    const v = String(want ?? "").trim();
    if (!v) return null;
    if (/^[a-z]{2}-[A-Z]{2}-\w+/i.test(v)) return v;   // mis. id-ID-ArdiNeural
    if (/^ardi$/i.test(v)) return "id-ID-ArdiNeural";  // alias ramah
    return null;
}

function isLocalEndpoint(value) {
    try {
        const url = new URL(value);
        return (url.protocol === "http:" || url.protocol === "https:") &&
            (url.hostname === "localhost" || url.hostname === "127.0.0.1" ||
                url.hostname === "::1" || url.hostname === "[::1]");
    }
    catch {
        return false;
    }
}

async function edgeSpeak(text, voice) {
    // INGRESS, NEVER AUTHORITY. The edge-tts process runs only inside the
    // Manager-owned voice capability, and only with an owner grant.
    const result = await require("../manager/bootstrap").getVoiceCapabilityRuntime()
        .execute({ operation: "synthesize", parameters: { text: String(text), voice: String(voice) } });
    if (result.outcome !== "EXECUTED_VERIFIED") {
        throw new Error(result.reason || "voice synthesis not authorized");
    }
    return { audio: Buffer.from(result.result.audioBytes, "base64"), contentType: result.result.contentType };
}

/**
 * Layanan suara sisi-daemon: STT (suara masuk) dan TTS neural
 * (suara keluar berkualitas).
 *
 * Keduanya memakai backend kompatibel-OpenAI yang bisa diatur dari
 * Settings (seperti skema API key):
 *   - STT  : /v1/audio/transcriptions (faster-whisper-server, dll)
 *   - TTS  : /v1/audio/speech (Kokoro-FastAPI, OpenAI, dll) —
 *            memberi banyak suara & dukungan bahasa Indonesia.
 *
 * Semua opsional & degradasinya anggun: tanpa STT, mic melapor
 * belum siap; tanpa Rust Core, ucapan ditahan jujur.
 * Suara OS (speechSynthesis) dilarang di semua surface Damar. Rahasia disimpan di configs/voice.json
 * (gitignored) dan dimasking saat ditampilkan.
 */
const store = new JsonStore(
    path.join(__dirname, "..", "..", "configs", "voice.json"),
    { stt: {}, tts: {} }
);

/**
 * Normalisasi nama voice dari renderer.
 * - null / kosong → if_sara
 * - pola Kokoro (^[a-z]{2}_[a-z0-9]+$) → pakai adanya
 * - pola edge-tts (^[a-z]{2}-[A-Z]{2}-.+$) atau mengandung
 *   ardi/gadis/microsoft/online/natural (case-insensitive) → if_sara
 */
function normalizeVoice(voice) {
    const v = (voice ?? "").trim();
    if (!v) return "if_sara";
    if (/^[a-z]{2}_[a-z0-9]+$/.test(v)) return v;
    if (/^[a-z]{2}-[A-Z]{2}-.+$/i.test(v)) return "if_sara";
    if (/ardi|gadis|microsoft|online|natural/i.test(v)) return "if_sara";
    return "if_sara";
}

class VoiceService {

    constructor() {

        this.lastError = null;
        this.lastEngine = null;
        this.lastTtsError = null;

    }

    // Setelan tersimpan menang atas .env.
    cfg() {
        return store.read();
    }

    get sttUrl() {
        return this.cfg().stt?.url || process.env.DAMAR_STT_URL || null;
    }
    get sttModel() {
        return this.cfg().stt?.model || process.env.DAMAR_STT_MODEL || "Systran/faster-whisper-base";
    }
    get sttKey() {
        // Rujukan rahasia: keyEnv menamai env var pemegang kunci —
        // nilai kunci tidak pernah wajib tertulis di config.
        const keyEnv = this.cfg().stt?.keyEnv;
        return this.cfg().stt?.key || (keyEnv && process.env[keyEnv]) || process.env.DAMAR_STT_KEY || null;
    }
    get sttConfigured() {
        return Boolean(this.sttUrl);
    }

    get ttsUrl() {
        return this.cfg().tts?.url || process.env.DAMAR_TTS_URL || null;
    }
    get ttsModel() {
        return this.cfg().tts?.model || process.env.DAMAR_TTS_MODEL || "kokoro";
    }
    get ttsVoice() {
        return this.cfg().tts?.voice || process.env.DAMAR_TTS_VOICE || "af_heart";
    }
    get ttsKey() {
        const keyEnv = this.cfg().tts?.keyEnv;
        return this.cfg().tts?.key || (keyEnv && process.env[keyEnv]) || process.env.DAMAR_TTS_KEY || null;
    }
    get ttsConfigured() {
        return Boolean(this.ttsUrl);
    }

    /** Simpan setelan dari Settings (key dibiarkan bila tak dikirim). */
    setConfig({ stt, tts } = {}) {

        const current = this.cfg();

        const merge = (base, patch) => {
            if (!patch) return base;
            return {
                url: patch.url !== undefined ? (patch.url || null) : base.url ?? null,
                model: patch.model !== undefined ? (patch.model || null) : base.model ?? null,
                voice: patch.voice !== undefined ? (patch.voice || null) : base.voice ?? null,
                // key undefined = jangan ubah; "" = hapus.
                key: patch.key === undefined ? (base.key ?? null) : (patch.key || null),
                // Pemilihan provider per tahap (apiProvider.js):
                // provider "local"|"remote"; keyEnv = nama env var
                // pemegang kunci (rujukan, bukan nilai); fallback =
                // remote gagal -> lokal otomatis; timeoutMs per tahap.
                provider: patch.provider !== undefined ? (patch.provider || null) : base.provider ?? null,
                keyEnv: patch.keyEnv !== undefined ? (patch.keyEnv || null) : base.keyEnv ?? null,
                fallback: patch.fallback !== undefined ? patch.fallback : base.fallback ?? null,
                timeoutMs: patch.timeoutMs !== undefined ? (patch.timeoutMs || null) : base.timeoutMs ?? null
            };
        };

        store.write({
            stt: merge(current.stt ?? {}, stt),
            tts: merge(current.tts ?? {}, tts)
        });

        return this.configView();

    }

    mask(key) {
        if (!key) return null;
        const s = String(key);
        return s.length <= 8 ? "••••" : `${s.slice(0, 4)}…${s.slice(-4)}`;
    }

    /** Untuk Settings: key dimasking. */
    configView() {

        const c = this.cfg();

        return {
            stt: {
                url: c.stt?.url ?? "",
                model: c.stt?.model ?? "",
                hasKey: Boolean(this.sttKey),
                keyHint: this.mask(this.sttKey),
                provider: c.stt?.provider ?? "",
                keyEnv: c.stt?.keyEnv ?? "",
                fallback: c.stt?.fallback !== false,
                configured: this.sttConfigured
            },
            tts: {
                url: c.tts?.url ?? "",
                model: c.tts?.model ?? "",
                voice: c.tts?.voice ?? "",
                hasKey: Boolean(this.ttsKey),
                keyHint: this.mask(this.ttsKey),
                provider: c.tts?.provider ?? "",
                keyEnv: c.tts?.keyEnv ?? "",
                fallback: c.tts?.fallback !== false,
                configured: this.ttsConfigured
            }
        };

    }

    /**
     * Apakah sebuah backend suara benar-benar menjawab.
     *
     * "Terkonfigurasi" hanya berarti URL-nya tertulis di berkas; ia
     * tidak mengatakan apa pun soal apakah servisnya hidup. Selama ini
     * status hanya melaporkan yang pertama, jadi Console menampilkan
     * suara sebagai siap sementara setiap panggilan gagal — pemilik
     * lalu mengira konfigurasinya yang salah dan menyetelnya
     * berulang-ulang. Hasil probe di-cache singkat supaya polling
     * Console tidak membebani.
     */
    async reachable(url) {

        if (!url) return false;

        const now = Date.now();
        this._probe ??= new Map();

        const cached = this._probe.get(url);
        if (cached && now - cached.at < 15000) return cached.ok;

        let ok = false;

        try {
            const base = new URL(url);
            const res = await fetch(`${base.origin}/v1/models`, {
                signal: AbortSignal.timeout(2500)
            });
            // Servis yang hidup boleh menolak (401/404); yang penting
            // ada yang menjawab di ujung sana.
            ok = res.status > 0;
        }
        catch {
            ok = false;
        }

        this._probe.set(url, { at: now, ok });
        return ok;

    }

    /**
     * Daftar suara dari container TTS neural.
     *
     * Console sebelumnya hanya menampilkan suara OS (speechSynthesis),
     * jadi container neural yang sudah dipasang tak pernah muncul.
     * Endpoint OpenAI-compatible menyajikannya di /v1/audio/voices —
     * Kokoro punya, sebagian (Piper/openedai-speech) tidak. Bila tak
     * ada, suara yang sedang dikonfigurasi tetap dikembalikan supaya
     * daftar tak pernah benar-benar kosong.
     */
    async voices() {

        if (!this.ttsConfigured) {
            const core = await this.coreVoice();
            if (core?.ttsReady) {
                return {
                    source: "rust-core",
                    current: "supertonic-M5",
                    voices: ["F1","F2","F3","F4","F5","M1","M2","M3","M4","M5"]
                        .map(id => ({ id: `supertonic-${id}`, name: `Supertonic ${id}` }))
                };
            }
            return { source: "none", voices: [] };
        }

        // /v1/audio/speech → origin + /v1/audio/voices.
        let base;
        try { base = new URL(this.ttsUrl).origin; }
        catch { return { source: "invalid-url", voices: [] }; }

        const headers = {};
        if (this.ttsKey) headers.Authorization = `Bearer ${this.ttsKey}`;

        try {
            const res = await fetch(`${base}/v1/audio/voices`, {
                headers, signal: AbortSignal.timeout(5000)
            });

            if (res.ok) {
                const data = await res.json().catch(() => null);
                const list = Array.isArray(data?.voices) ? data.voices
                    : Array.isArray(data) ? data : [];
                const voices = list
                    .map(v => (typeof v === "string" ? { id: v, name: v } : { id: v.id ?? v.name, name: v.name ?? v.id }))
                    .filter(v => v.id);
                // Suara Ardi (edge-tts, buatan Damar) selalu ikut di paling
                // atas — disintesis di daemon, bukan dari container Kokoro.
                voices.unshift({ id: "id-ID-ArdiNeural", name: "Ardi (edge-tts, ID pria)" });
                if (voices.length) {
                    return { source: "neural", url: base, current: this.ttsVoice, voices };
                }
            }
        }
        catch { /* endpoint tak ada / mati → fallback di bawah */ }

        // Container tanpa daftar (Piper): setidaknya tampilkan yang aktif.
        return {
            source: "configured",
            url: base,
            current: this.ttsVoice,
            voices: this.ttsVoice ? [{ id: this.ttsVoice, name: this.ttsVoice }] : []
        };

    }

    /**
     * Suara hidup Damar ada di Rust Core (whisper.cpp + Supertonic),
     * bukan backend Node lama. Status Node wajib mencerminkan Core
     * supaya Console tidak menampilkan voice mati padahal Core siap.
     */
    async coreVoice() {

        const now = Date.now();
        if (this._coreVoice && now - this._coreVoice.at < 5000) return this._coreVoice.value;

        let value = null;
        try {
            const base = process.env.DAMAR_CORE_URL || "http://127.0.0.1:29623";
            // Core voice status is token-guarded; read the live local
            // console token in place (never logged or returned).
            let token = process.env.DAMAR_CORE_TOKEN || "";
            if (!token) {
                try {
                    const dir = process.env.DAMAR_RUST_DATA_DIR ||
                        path.join(process.env.APPDATA || "", "Damar");
                    const tokens = JSON.parse(fs.readFileSync(path.join(dir, "core-tokens.json"), "utf8"));
                    token = tokens.console || tokens.owner || "";
                }
                catch { token = ""; }
            }
            const res = await fetch(`${base}/api/r9/voice/status`, {
                headers: token ? { Authorization: `Bearer ${token}` } : {},
                signal: AbortSignal.timeout(1500)
            });
            if (res.ok) {
                const data = await res.json().catch(() => null);
                const v = data?.data ?? data;
                if (v && typeof v === "object") {
                    value = {
                        sttReady: Boolean(v.stt_ready ?? v.sttReady ?? v.stt?.ready),
                        ttsReady: Boolean(v.tts_ready ?? v.ttsReady ?? v.tts?.ready),
                        micPresent: v.micPresent ?? null,
                        preset: v.preset ?? null,
                        mode: v.mode ?? null,
                        wake: v.wake ?? null,
                        raw: v
                    };
                }
            }
        }
        catch { value = null; }

        this._coreVoice = { at: now, value };
        return value;

    }

    async status() {

        const [sttOnline, ttsOnline, core] = await Promise.all([
            this.sttConfigured ? this.reachable(this.sttUrl) : Promise.resolve(false),
            this.ttsConfigured ? this.reachable(this.ttsUrl) : Promise.resolve(false),
            this.coreVoice()
        ]);

        const mati = [];
        if (this.sttConfigured && !sttOnline) mati.push("STT");
        if (this.ttsConfigured && !ttsOnline) mati.push("TTS");

        const coreStt = Boolean(core?.sttReady);
        const coreTts = Boolean(core?.ttsReady);

        return {
            source: (coreStt || coreTts) ? "rust-core" : "unavailable",
            core: core ? { sttReady: coreStt, ttsReady: coreTts, micPresent: core.micPresent, wake: core.wake, preset: core.preset, mode: core.mode } : null,
            stt: {
                configured: this.sttConfigured || coreStt,
                online: sttOnline || coreStt,
                url: this.sttUrl,
                model: coreStt ? "whisper.cpp small-id-q8_0 (Rust Core)" : this.sttModel,
                engine: coreStt ? "whisper.cpp (Rust Core)" : null,
                lastError: this.lastError
            },
            tts: {
                // Satu sumber kebenaran: Rust Core Supertonic.
                // Core mati berarti ucapan ditahan, bukan suara OS.
                neural: (this.ttsConfigured && ttsOnline) || coreTts,
                configured: this.ttsConfigured || coreTts,
                online: ttsOnline || coreTts,
                url: this.ttsUrl,
                model: coreTts ? "supertonic-3 (Rust Core)" : this.ttsModel,
                voice: coreTts ? (core.preset || "supertonic-M5") : null,
                engine: coreTts
                    ? "supertonic-3 (Rust Core)"
                    : (this.ttsConfigured && ttsOnline)
                        ? "neural (OpenAI-compatible)"
                        : "tidak tersedia (Rust Core mati, ucapan ditahan)"
            },
            lastEngine: this.lastEngine,
            lastTtsError: this.lastTtsError,
            hint: (!coreStt && !coreTts)
                ? "Rust Core voice tidak menjawab di 127.0.0.1:29623; ucapan ditahan, tidak ada fallback suara OS."
                : null
        };

    }

    /**
     * Hasilkan audio ucapan dari teks lewat backend TTS neural.
     * @returns {Promise<{ audio: Buffer, contentType: string }>}
     */
    /**
     * Hasilkan audio ucapan dengan RANTAI MESIN (jujur soal yang dipakai):
     *   1. edge-tts (suara diminta/konfigurasi)
     *   2. TTS neural kompatibel-OpenAI (Kokoro dll)
     *   3. edge-tts fallback id-ID-ArdiNeural
     * Semua gagal → error gabungan penyebab tiap mesin. TIDAK ada fallback
     * diam-diam ke suara OS di sisi daemon.
     */
    async speak(text, { voice = null, format = "mp3", localOnly = false, signal = null } = {}) {

        const attempts = [];

        // Jalur utama dan satu-satunya suara Damar: Rust Core Supertonic
        // dengan preset tersimpan owner (M5 Auto). Jalur Node lama hanya
        // cadangan neural eksplisit, tidak pernah suara OS.
        try {
            const core = await this.coreSpeak(text, { voice, signal });
            if (core) return core;
        } catch (error) {
            attempts.push(`rust-core: ${error.message}`);
        }


        if (this.ttsConfigured && (!localOnly || isLocalEndpoint(this.ttsUrl))) {

            let timer = null;
            let onAbort = null;
            try {

                const headers = { "Content-Type": "application/json" };
                if (this.ttsKey) headers.Authorization = `Bearer ${this.ttsKey}`;

                const controller = new AbortController();
                timer = setTimeout(() => controller.abort(), 60000);
                onAbort = signal ? () => controller.abort() : null;
                if (onAbort) signal.addEventListener("abort", onAbort, { once: true });

                const raw = voice || this.ttsVoice;
                let resolvedVoice = this.ttsVoice;

                if (raw && /^[a-z]{2}_[a-z0-9]+$/i.test(raw)) {
                    resolvedVoice = raw;
                } else {
                    try {
                        const base = new URL(this.ttsUrl).origin;
                        const h = {};
                        if (this.ttsKey) h.Authorization = `Bearer ${this.ttsKey}`;
                        const r = await fetch(`${base}/v1/audio/voices`, {
                            headers: h, signal: AbortSignal.timeout(3000)
                        });
                        if (r.ok) {
                            const d = await r.json().catch(() => null);
                            const list = Array.isArray(d?.voices) ? d.voices
                                : Array.isArray(d) ? d : [];
                            const ids = list.map(v =>
                                typeof v === "string" ? v : (v.id ?? v.name));
                            if (ids.includes(raw)) resolvedVoice = raw;
                        }
                    } catch { /* pakai config */ }
                }

                const response = await fetch(this.ttsUrl, {
                    method: "POST",
                    headers,
                    body: JSON.stringify({
                        model: this.ttsModel,
                        input: text,
                        voice: resolvedVoice,
                        response_format: format
                    }),
                    signal: controller.signal
                });

                if (!response.ok) {
                    const detail = await response.text().catch(() => "");
                    throw new Error(`menolak (${response.status}): ${detail.slice(0, 120)}`);
                }

                const audio = Buffer.from(await response.arrayBuffer());
                this.lastEngine = "neural";

                telemetry.publish("voice:spoken", {
                    chars: text.length, voice: resolvedVoice, engine: "neural"
                });

                return {
                    audio,
                    contentType: response.headers.get("content-type") || `audio/${format}`,
                    engine: "neural"
                };

            }
            catch (error) {
                const msg = error.name === "AbortError" ? "timeout" : error.message;
                attempts.push(`neural(${this.ttsUrl}): ${msg}`);
                telemetry.warn(`[voice] neural TTS gagal: ${msg}`);
            }
            finally {
                clearTimeout(timer);
                if (onAbort) signal.removeEventListener("abort", onAbort);
            }

        }


        this.lastEngine = null;
        this.lastTtsError = attempts.join(" | ");

        const err = new Error(
            "Semua mesin TTS gagal → " +
            (attempts.join(" | ") || "tidak ada yang dikonfigurasi") +
            ". Ucapan ditahan, tidak ada fallback suara OS."
        );
        err.code = "TTS_ALL_FAILED";
        throw err;

    }


    coreBase() { return process.env.DAMAR_CORE_URL || "http://127.0.0.1:29623"; }

    coreToken() {
        let token = process.env.DAMAR_CORE_TOKEN || "";
        if (!token) {
            try {
                const dir = process.env.DAMAR_RUST_DATA_DIR ||
                    path.join(process.env.APPDATA || "", "Damar");
                const tokens = JSON.parse(fs.readFileSync(path.join(dir, "core-tokens.json"), "utf8"));
                token = tokens.owner || tokens.console || "";
            } catch { token = ""; }
        }
        return token;
    }

    async coreSpeak(text, { voice = null, signal = null } = {}) {
        const token = this.coreToken();
        const res = await fetch(`${this.coreBase()}/api/voice/tts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ text: String(text ?? ""), voice: voice || "" }),
            signal: signal || AbortSignal.timeout(30000)
        });
        const data = await res.json().catch(() => null);
        const d = data?.data ?? data;
        const b64 = d?.wavBase64 || d?.audioBase64;
        if (!res.ok || !b64) throw new Error(d?.error || data?.error || `HTTP ${res.status}`);
        this.lastEngine = "supertonic-3 (Rust Core)";
        telemetry.publish("voice:spoken", { chars: String(text ?? "").length, voice: d.voice || null, engine: "supertonic-3" });
        return { audio: Buffer.from(b64, "base64"), contentType: "audio/wav", engine: "supertonic-3", voice: d.voice || null };
    }

    async coreTranscribe(audio, { language = "id", signal = null } = {}) {
        const token = this.coreToken();
        const res = await fetch(`${this.coreBase()}/api/voice/stt`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ audioBase64: Buffer.from(audio).toString("base64"), language }),
            signal: signal || AbortSignal.timeout(60000)
        });
        const data = await res.json().catch(() => null);
        const d = data?.data ?? data;
        if (!res.ok || typeof d?.text !== "string") throw new Error(d?.error || data?.error || `HTTP ${res.status}`);
        return { text: d.text, engine: d.engine || "whisper.cpp", model: d.model || null };
    }

    /**
     * Ucapkan teks secara PIPELINE (chunked): MicroChunker memecah teks
     * menjadi potongan kata/klausa, tiap potongan disintesis lewat rantai
     * mesin yang sama dengan speak() (format WAV agar envelope lip-sync
     * dihitung dari audio asli), dan playback tiap potongan dimulai begitu
     * potongannya siap — sintesis potongan berikut berjalan sambil potongan
     * berjalan diputar. Audio PERTAMA tidak lagi menunggu sintesis seluruh
     * jawaban, dan audio tidak lagi menumpuk di akhir: celah teks-selesai
     * ke audio-selesai tinggal ekor potongan terakhir.
     *
     * @param {string} text jawaban (hari ini think() mengembalikannya
     *   sekaligus; pipeline tetap memotongnya secara progresif)
     * @param {object} opts
     * @param {string} [opts.voice]
     * @param {boolean} [opts.localOnly]
     * @param {AbortSignal} [opts.signal]
     * @param {Function} opts.play async (audio, { durationMs }) => void —
     *   dipanggil per potongan, berurutan; durationMs dari envelope WAV
     *   (null bila audio bukan WAV)
     * @param {Function} [opts.onChunk] (info) => void — per potongan yang
     *   diputar: { text, synthMs, durationMs, playStartMs, envelope }
     * @param {Function} [opts.onEvent] (ev) => void — coalesce/retry/error
     * @param {object} [opts.speakerRef] { current } — diisi speaker aktif
     *   agar pemanggil bisa interrupt() dari luar
     * @returns {Promise<{ interrupted, firstAudioMs, textCompleteMs,
     *   totalMs, chunks, stats, playError? }>} hasil StreamingSpeaker;
     *   playError terisi bila playback sempat gagal (speak() tidak pernah
     *   melempar atas kegagalan play — pemanggil yang memutuskan)
     */
    async speakPipelined(text, { voice = null, localOnly = false, signal = null, play, onChunk = null, onEvent = null, speakerRef = null } = {}) {
        if (typeof play !== "function") throw new Error("speakPipelined butuh play(audio, info)");
        const { StreamingSpeaker } = require("../voice/local/streaming");
        const { computeEnvelope } = require("../voice/providers/speechEnvelope");
        let playError = null;
        const speaker = new StreamingSpeaker({
            synthesize: async chunkText => {
                const out = await this.speak(chunkText, { voice, format: "wav", localOnly, signal });
                return { audio: out.audio };
            },
            play: async audio => {
                let durationMs = null;
                try { durationMs = computeEnvelope(audio, { frameMs: 50 }).durationMs; } catch { /* bukan WAV: pemanggil tetap memutar */ }
                try {
                    await play(audio, { durationMs });
                } catch (error) {
                    if (!playError) playError = error;
                    throw error; // StreamingSpeaker menelan error play; dicatat di sini
                }
            },
            onChunk, onEvent
        });
        if (speakerRef && typeof speakerRef === "object") speakerRef.current = speaker;
        try {
            const result = await speaker.speak([String(text ?? "")], { signal });
            if (playError) result.playError = playError.message;
            return result;
        } finally {
            if (speakerRef && typeof speakerRef === "object" && speakerRef.current === speaker) speakerRef.current = null;
        }
    }


    /**
     * Transkripsi audio menjadi teks.
     *
     * @param {Buffer} audio  data audio mentah (webm/ogg/wav)
     * @param {object} opts
     * @param {string} opts.mimeType
     * @param {string} [opts.language]  kode ISO, mis. "id"
     * @returns {Promise<{ text: string }>}
     */
    async transcribe(audio, { mimeType = "audio/webm", language = "id", localOnly = false, signal = null } = {}) {

        // Rust Core whisper.cpp adalah jalur utama; Node lama cadangan.
        if (audio && audio.length) {
            try { return await this.coreTranscribe(audio, { language, signal }); }
            catch (error) { this.lastError = `rust-core: ${error.message}`; }
        }

        if (!this.sttConfigured) {

            const error = new Error(
                "STT Rust Core tidak menjawab dan jalur Node lama belum dikonfigurasi."
            );

            error.code = "STT_NOT_CONFIGURED";

            throw error;

        }

        if (localOnly && !isLocalEndpoint(this.sttUrl)) {
            const error = new Error("Canonical voice STT requires a local endpoint.");
            error.code = "STT_LOCAL_REQUIRED";
            throw error;
        }

        if (!audio || audio.length === 0) {
            throw new Error("Audio kosong.");
        }

        const extension = extensionFor(mimeType);

        const form = new FormData();

        form.append(
            "file",
            new Blob([audio], { type: mimeType }),
            `speech.${extension}`
        );

        form.append("model", this.sttModel);

        if (language) {
            form.append("language", language);
        }

        // Format teks polos paling sederhana untuk diparse.
        form.append("response_format", "json");

        const headers = {};

        if (this.sttKey) {
            headers.Authorization = `Bearer ${this.sttKey}`;
        }

        const controller = new AbortController();

        const timer = setTimeout(() => controller.abort(), 60000);
        const onAbort = signal ? () => controller.abort() : null;
        if (onAbort) signal.addEventListener("abort", onAbort, { once: true });

        try {

            const response = await fetch(this.sttUrl, {
                method: "POST",
                headers,
                body: form,
                signal: controller.signal
            });

            if (!response.ok) {

                const detail = await response.text().catch(() => "");

                throw new Error(
                    `Backend STT menolak (${response.status}): ${detail.slice(0, 200)}`
                );

            }

            const data = await response.json().catch(() => null);

            const text = (data?.text ?? "").trim();

            this.lastError = null;

            telemetry.publish("voice:transcribed", {
                chars: text.length,
                language
            });

            return { text };

        }

        catch (error) {

            this.lastError =
                error.name === "AbortError"
                    ? "transcribe melebihi batas waktu"
                    : error.message;

            if (error.name === "AbortError") {
                throw new Error("Transkripsi melebihi batas waktu.");
            }

            if (error instanceof TypeError) {
                throw new Error(`Tidak bisa menghubungi backend STT di ${this.sttUrl}`);
            }

            throw error;

        }

        finally {
            clearTimeout(timer);
            if (onAbort) signal.removeEventListener("abort", onAbort);
        }

    }

}

function extensionFor(mimeType) {

    if (mimeType.includes("webm")) return "webm";
    if (mimeType.includes("ogg")) return "ogg";
    if (mimeType.includes("wav")) return "wav";
    if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "m4a";
    if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "mp3";

    return "webm";

}

module.exports = new VoiceService();
module.exports.normalizeVoice = normalizeVoice;

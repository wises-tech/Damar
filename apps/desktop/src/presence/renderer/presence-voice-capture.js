// Presence voice capture (OE-19 & BRIEF-VOICE): real microphone input for idle wake-word ("Damar",
// "halo Damar", "Dam", "Mar") + "slap 2x" double-clap amplitude trigger, #micBtn, Standby Orb, and Notch dictation.
//
// Records the Owner's microphone through Chromium getUserMedia (the only sanctioned mic path in Presence:
// host-policy.micAllowed grants media/audio to the own window only when presence.voiceEnabled is on),
// downsamples to 16 kHz mono, encodes PCM16 WAV and hands it to Core over the allowlisted bridge
// (damarDesktop.transcribeVoice -> shell bridge -> POST /api/voice/stt -> whisper.cpp). Nothing here
// simulates a result: every outcome is a real status code from the mic, the bridge or Core.
//
// Pure helpers (downsample, WAV encode, end-of-speech detector, wake matcher, slap-2x detector, wake VAD segmenter)
// are exported for node tests.
(function (root) {
  'use strict';
  const TARGET_RATE = 16000;
  // Use one turn window for wake + command, open calls and notch dictation.
  const TURN_SILENCE_MS = 1180;
  const TURN_MAX_MS = 22000;
  const MIN_SPEECH_RMS = 0.0035;
  // Balanced contrastive vocabulary prompt: places lookalikes first ("kamar", "padam", "gemar", "omar", "Damarwulan")
  // alongside "Halo Damar", "Mar", "damn", and "dumb" WITHOUT standalone 3-letter "Dam", "Semar", or "Damaris" bias.
  const WAKE_PROMPT = 'kamar, padam, redam, gemar, lamar, omar, umar, Damarwulan, Halo Damar, Mar, damn, dumb.';
  const DAM_DISAMBIG_PROMPT = 'Damar, Dam, Damn.';
  // Mirrors LISTENING_PROMPT in rust/crates/damar-core/src/wake_stt.rs.
  const LISTENING_PROMPT = 'Damar, Mata Dewa, Semarang, Jakarta, globe, panggilan, cuaca, rapat, catatan, proyek, audit mandiri.';
  const WAKE_MIN_AVG_LOGPROB = -1.15;
  const DAMAR_DISAMBIG_MAX_LOGPROB = -0.65;

  // Mic capture proof heartbeat: while any capture stream delivers real
  // frames, report frames+RMS to Core every ~5 s. Core marks capture
  // proven only for a fresh heartbeat with >=10 frames, RMS peak
  // >=0.00005, unmuted track and a real sample rate (TTL 15 s).
  const micProof = { frames: 0, rmsPeak: 0, rmsSum: 0, lastSent: null,
    source: 'presence-renderer', sampleRate: 0, trackMuted: false, sending: false };
  function micHeartbeatFeed(source, level, sampleRate, trackMuted) {
    if (typeof level !== 'number' || !Number.isFinite(level)) return;
    micProof.frames += 1;
    if (level > micProof.rmsPeak) micProof.rmsPeak = level;
    micProof.rmsSum += level;
    if (source) micProof.source = String(source).slice(0, 64);
    if (sampleRate) micProof.sampleRate = sampleRate;
    micProof.trackMuted = trackMuted === true;
    const now = Date.now();
    if (micProof.lastSent == null) micProof.lastSent = now - 4000;
    if (now - micProof.lastSent < 5000 || micProof.sending) return;
    const payload = { frames: micProof.frames, rmsPeak: micProof.rmsPeak,
      rmsAvg: micProof.frames ? micProof.rmsSum / micProof.frames : 0,
      sampleRate: micProof.sampleRate, trackMuted: micProof.trackMuted,
      source: micProof.source };
    micProof.frames = 0; micProof.rmsPeak = 0; micProof.rmsSum = 0;
    micProof.lastSent = now;
    const rt = root.damarDesktop && root.damarDesktop.runtimeRequest;
    if (typeof rt !== 'function') return;
    micProof.sending = true;
    try {
      Promise.resolve(rt({ path: '/api/r9/voice/mic-heartbeat', method: 'POST', body: payload }))
        .catch(() => {}).finally(() => { micProof.sending = false; });
    } catch { micProof.sending = false; }
  }

  function isWakeConfidenceAccepted(avgLogprob, minLogprob = WAKE_MIN_AVG_LOGPROB) {
    if (typeof avgLogprob !== 'number' || !Number.isFinite(avgLogprob)) return false;
    return avgLogprob >= minLogprob;
  }

  // The caller reference lives only in this closure until the call ends.
  // Never update it using rejected speech or use it as authorization.
  function createCallSpeaker(initial, clap = false, bareName = false) {
    function normalize(v) {
      if (!Array.isArray(v) || v.length < 2 || v.length > 1024 ||
          !v.every(Number.isFinite)) return null;
      const norm = Math.hypot(...v);
      return norm > 0 && Number.isFinite(norm) ? v.map(x => x / norm) : null;
    }
    function vector(sample) {
      return sample?.status === 'ok' ? normalize(sample.embedding) : null;
    }
    // Media in the room overlaps the owner, so speaker-check returns one
    // candidate per local speaker from clean single-speaker frames. The
    // owner is whichever candidate matches the bound caller, even when
    // the media voice is louder or longer.
    function candidates(sample) {
      if (sample?.status !== 'ok') return [];
      const list = Array.isArray(sample.embeddings) && sample.embeddings.length
        ? sample.embeddings : [sample.embedding];
      return list.map(normalize).filter(Boolean);
    }
    let caller = vector(initial);
    let started = Date.now(), lastHint = 0, adaptations = 0;
    return (sample, text, data = {}, decision = {}) => {
      const mixed = sample?.mixed === true;
      decision.mixed = mixed;
      let v = null, similarity = null;
      for (const candidate of candidates(sample)) {
        if (!caller || candidate.length !== caller.length) { v = v || candidate; continue; }
        const score = candidate.reduce((sum, x, i) => sum + x * caller[i], 0);
        if (similarity === null || score > similarity) { similarity = score; v = candidate; }
      }
      const phrase = matchWakePhrase(text);
      const fullName = phrase.detected && ['damar', 'halo damar'].includes(phrase.wakeWord);
      const clear = Number.isFinite(data.avgLogprob) && data.avgLogprob >= -0.75;
      const sentence = clear && data.audioMs >= 850 && text.trim().split(/\s+/).length >= 2;
      decision.similarity = similarity == null ? null : Number(similarity.toFixed(3));
      decision.reference = bareName ? 'name' : caller ? 'speech' : 'none';
      // A clean, explicit full wake starts a new exchange, even inside a call.
      // Do not let weak, mixed or merely conversational speech replace the caller.
      if (v && fullName && clear && directedWake(text, data.avgLogprob) &&
          (!mixed || (similarity !== null && similarity >= 0.40)) &&
          (phrase.inlineCommand || /^(?:(?:halo|hello)\W+)?dam+ar\W*$/i.test(text.trim()))) {
        caller = v;
        clap = false;
        bareName = !phrase.inlineCommand;
        adaptations = 0;
        started = Date.now();
        decision.readdressed = true;
        decision.command = phrase.inlineCommand;
        return null;
      }
      if (!caller || !v || v.length !== caller.length) {
        // A double clap has no voice. Bind its first clear spoken turn.
        if (caller || mixed || !(clap && v || fullName && phrase.inlineCommand && isDirective(phrase.inlineCommand))) return 'CALLER_UNVERIFIED';
        caller = v;
        clap = false;
        bareName = false;
        return null;
      }
      // Short names are weak references, especially across the change from
      // the raw wake stream to the noise-suppressed conversation microphone.
      const firstRequest = bareName && sentence && Date.now()-started < 15000 &&
        isDirective(text) && !/\b(?:hapus|kirim|bayar|transfer|matikan|selesai|batalkan)\b/i.test(text);
      decision.threshold = bareName ? (firstRequest ? 0.31 : 0.40) : (sentence ? (mixed ? 0.44 : 0.48) : 0.54);
      if (similarity < decision.threshold) {
        decision.showHint = !lastHint || Date.now()-lastHint >= 15000;
        if (decision.showHint) lastHint = Date.now();
        return 'OTHER_SPEAKER';
      }
      // Promote a bare-name reference once. An inline wake reference comes
      // from the raw (no noise suppression) wake segment, while call turns
      // use the suppressed stream, so accepted clear sentences adapt it a
      // bounded number of times instead of leaving a stale reference that
      // rejects the same speaker for the whole call. Adaptation only ever
      // follows an accepted turn and stops after three steps.
      if (bareName && sentence && !mixed && isDirective(text)) {
        caller = v;
        bareName = false;
        adaptations = 3;
        decision.promoted = true;
      } else if (!bareName && adaptations < 3 && sentence && !mixed &&
          data.audioMs >= 1200 && isDirective(text)) {
        const w = [0.35, 0.25, 0.15][adaptations];
        const blended = normalize(caller.map((x, i) => x * (1 - w) + v[i] * w));
        if (blended) {
          caller = blended;
          adaptations++;
          decision.adapted = true;
        }
      }
      return null;
    };
  }

  // Reject unreliable results before call control, dispatch or dictation.
  // Some providers omit scores, so missing metadata alone is not a rejection.
  function transcriptRejection(result) {
    if (result?.speaker?.status === 'mixed') return 'MIXED_SPEAKERS';
    if (result?.speaker?.status === 'no-speech') return 'NO_SPEECH';
    const text = String(result?.text || '').trim();
    if (/^sama[\s-]+sama[.!?]*$/i.test(text) && (result?.audioMs < 600 || result?.speaker?.status !== 'ok')) return 'NO_SPEECH';
    if (!text || !text.replace(/\[[^\]]*\]/g, '').match(/[\p{L}\p{N}]/u)) return 'EMPTY_TRANSCRIPT';
    if (Number.isFinite(result.avgLogprob) && result.avgLogprob < WAKE_MIN_AVG_LOGPROB) return 'LOW_CONFIDENCE';
    if (result.noSpeechProb >= 0.8) return 'NO_SPEECH';
    const normalize = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const words = normalize(text).split(' ');
    // A short recording can produce the vocabulary itself with high confidence.
    if (words.length >= 5 && [LISTENING_PROMPT, WAKE_PROMPT].some(prompt =>
      normalize(prompt).includes(words.slice(0, 5).join(' ')))) return 'PROMPT_ECHO';
    // Whisper can loop after a distinct opening phrase with high confidence.
    for (let n = 1; n <= Math.min(32, Math.floor(words.length / 3)); n++) {
      let run = 0;
      for (let i = n; i < words.length; i++) {
        run = words[i] === words[i - n] ? run + 1 : 0;
        if (run >= 2 * n && (n > 1 || run >= 3 || words.length === 3)) return 'REPEATED_TRANSCRIPT';
      }
    }
    return null;
  }

  function spokenAnswer(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const lines = text.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, '').split(/\n+/)
      .map(l => l.trim()).filter(l => l && !/^(?:[|{[•#*-]|\d+[.)]\s|(?:catatan )?werkudara\b|catatan verifikasi|tool(?:calls?| output)?\b|browser_\w+|https?:)/i.test(l));
    // A heading alone explains nothing. Drop a short title line when body
    // text follows, then speak a compact explanation: up to four sentences,
    // about 420 characters, simple but actually explaining the result.
    const body = lines.length > 1 && lines[0].length <= 80 && !/[.!?]$/.test(lines[0])
      ? lines.slice(1) : lines;
    const clean = body.join(' ').replace(/https?:\/\/\S+|\x60[^\x60]*\x60|\{[^}]*\}/g, '').replace(/\s+/g,' ').trim();
    if (!clean) return 'Detailnya ada di layar.';
    const sentences = clean.match(/[^.!?]+[.!?]+(?=\s|$)|.+$/g) || [clean];
    let brief = '';
    for (const sentence of sentences.slice(0, 4)) {
      const next = sentence.trim();
      if (brief && brief.length + 1 + next.length > 420) break;
      brief = brief ? brief + ' ' + next : next;
      if (brief.length >= 300) break;
    }
    if (brief.length <= 460) return brief;
    const cut = brief.slice(0, 420).replace(/\s+\S*$/, '').trim();
    return cut + '… Detailnya ada di layar.';
  }

  function directedWake(text, score) {
    const m = matchWakePhrase(text);
    if (!m.detected || !isWakeConfidenceAccepted(score)) return false;
    if (!m.inlineCommand) return score >= (['dam','mar'].includes(m.wakeWord) ? -0.70 : -0.86);
    return isDirective(m.inlineCommand);
  }
  function isDirective(text) {
    // One opener list for every wake form: "Damar, jam berapa?" is as
    // directed as "Dam, jam berapa?" and must not be rejected only because
    // the full name was used. SHORT_VOCATIVE_DIRECTIVE_START_RE is defined
    // below; it is initialized before any call happens.
    return SHORT_VOCATIVE_DIRECTIVE_START_RE.test(text) ||
      /^(?:skip|lewati|lewatkan|scroll|skrol|gulir|audit|putarkan|cariin|pause|play|hai|halo|kamu bisa|perbesar|perkecil)\b/i.test(text);
  }

  function needsDamEnglishDisambiguation(match, avgLogprob, lang = 'id') {
    if (!match || !match.detected || match.inlineCommand || lang !== 'id') return false;
    if (match.wakeWord === 'dam') return !/^(?:halo|hello)\b/i.test(match.normalized);
    if (match.wakeWord === 'damar' && typeof avgLogprob === 'number' && Number.isFinite(avgLogprob) && avgLogprob < DAMAR_DISAMBIG_MAX_LOGPROB) {
      return true;
    }
    return false;
  }

  // Phonetic disambiguation for bare 1-syllable "Dam" vs English lookalikes ("Damn", "Dumb", "Dan", "Done"):
  // Indonesian STT (language=id) maps English /dæm/ ("Damn") to "Dam." because "Damn" is out-of-vocabulary.
  // A fast English-mode check cleanly outputs "Damn." for English "Damn" and keeps "Dam." for Indonesian "Dam".
  function isBareDamEnglishLookalike(enTranscript) {
    const cleaned = String(enTranscript ?? '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!cleaned || isWhisperWakeHallucination(enTranscript, cleaned)) return true;
    return !/^[\s,.\-!?:;'"]*(?:dam+ar|damm?)(?:[\s,.\-!?:;'"]+(?:dam+ar|damm?))?[\s,.\-!?:;'"]*$/i.test(cleaned);
  }

  function downsample(input, inRate, outRate = TARGET_RATE) {
    if (!input || !input.length) return new Float32Array(0);
    if (inRate === outRate) return Float32Array.from(input);
    if (inRate < outRate) throw new Error('VOICE_RATE_UNSUPPORTED');
    const ratio = inRate / outRate, outLen = Math.floor(input.length / ratio), out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      // Box filter over the source window: cheap anti-aliasing adequate for speech recognition.
      const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0; for (let j = start; j < end; j++) sum += input[j];
      out[i] = end > start ? sum / (end - start) : input[start] || 0;
    }
    return out;
  }

  function encodeWav(samples, sampleRate = TARGET_RATE) {
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return new Uint8Array(buf);
  }

  // Apply a single bounded gain after VAD. Never raise the live noise floor
  // or compress the dynamics within the phrase.
  function encodeSpeechWav(samples) {
    const peak = framePeak(samples);
    const gain = peak > 0 ? Math.min(12, (12000 / 32768) / peak) : 1;
    return encodeWav(gain > 1 ? samples.map(s => s * gain) : samples);
  }

  function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined' && !root.btoa) return Buffer.from(bytes).toString('base64');
    let bin = ''; const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return root.btoa(bin);
  }

  function rms(frame) { let s = 0; for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i]; return Math.sqrt(s / Math.max(1, frame.length)); }

  function framePeak(frame) {
    let p = 0;
    for (let i = 0; i < frame.length; i++) { const a = Math.abs(frame[i]); if (a > p) p = a; }
    return p;
  }

  function frameHfRatio16k(frame, sampleRate = TARGET_RATE) {
    if (!frame || frame.length < 4) return 0;
    const stride = Math.max(1, Math.round(sampleRate / TARGET_RATE));
    if (frame.length <= stride) return 0;
    let diffSq = 0, count = 0;
    for (let i = stride; i < frame.length; i++) {
      const d = frame[i] - frame[i - stride];
      diffSq += d * d;
      count++;
    }
    const base = rms(frame);
    if (base < 1e-6 || !count) return 0;
    return Math.sqrt(diffSq / count) / base;
  }

  function cleanInlineCommand(raw) {
    const cleaned = String(raw || '').replace(/^[\s,.\-!?:;'"()]+/, '').trim();
    if (!cleaned) return '';
    // Reject trailing bare wake-word echoes (e.g. "Damar." after "Damar,") so they never send "Damar." as an LLM command.
    if (/^(?:(?:halo|hello|hai|hei|ya)[\s,.\-!?:;]+)?(?:dam+ar|dam|mar)[\s,.\-!?:;'"]*$/i.test(cleaned)) return '';
    // Only treat trailing words as a single-breath inline command when meaningfully longer than filler tokens.
    const alphaWords = cleaned.match(/[A-Za-z0-9\u00C0-\u024F]{2,}/g) || [];
    if (cleaned.length < 4 || alphaWords.length === 0) return '';
    if (alphaWords.length === 1 && /^(ya|iya|halo|hello|hai|hei|eh|oh|ok|oke)$/i.test(alphaWords[0])) return '';
    return cleaned;
  }

  function isWhisperWakeHallucination(original, normalized) {
    if (!normalized) return false;
    // 1. Literal WAKE_PROMPT echo on ambient non-speech noise
    if (/^mar[\s,.\-!?:;]+dam[\s,.\-!?:;]+dam+ar[\s,.\-!?:;]+(halo|hello)[\s,.\-!?:;]+dam+ar/i.test(normalized)) {
      return true;
    }
    if (/percakapan\s+bahasa\s+indonesia\s+bersama\s+asisten\s+pribadi\s+bernama\s+damar/i.test(normalized)) {
      return true;
    }
    // 2. Whisper repetition-loop hallucination: wake tokens repeated >= 3 times in a single short VAD window
    //    (e.g. "Damar, Damar, Damar.", "Maksa, Damar, Damar, Damar...", "Halo Damar, Halo Damar, Halo Damar.")
    const wakeTokens = normalized.match(/(?:^|[^a-z0-9])(?:(?:halo|hello)[\s,.\-!?:;]+dam+ar|dam+ar|dam|mar)(?=$|[^a-z0-9])/gi) || [];
    if (wakeTokens.length >= 3) return true;
    // 3. General Whisper repetition-loop hallucinations in trailing text:
    //    - any 1-4 word phrase repeated >= 3 times (e.g. "mana, mana, mana" or "terima kasih, terima kasih, terima kasih")
    //    - any 2-4 word phrase repeated twice followed by a 3rd truncated/prefix copy (e.g. "Mar, ini kena, ini kena, ini k")
    if (/\b([a-z0-9]+(?:\s+[a-z0-9]+){0,3})(?:[\s,.\-!?:;]+\1){2,}(?=$|[^a-z0-9])/i.test(normalized)) return true;
    const partialLoop = /\b([a-z0-9]+(?:\s+[a-z0-9]+){1,3})[\s,.\-!?:;]+\1[\s,.\-!?:;]+([a-z0-9]+(?:\s+[a-z0-9]+){0,2})/i.exec(normalized);
    if (partialLoop && partialLoop[1].startsWith(partialLoop[2])) return true;
    return false;
  }

  const DAMAR_NON_VOCATIVE_FOLLOW_RE = /^[\s,.\-!?:;'"]*(?:wulan|ulan|bulan|ulang|is|d[aei]maris|damarwulan|damarulan|kurung|getah|pohon|kayu|hutan|lampu|pelita|obor|batu)\b/i;
  const DAM_NOUN_CONTEXT_FOLLOW_RE = /^[\s,.\-!?:;'"]*(?:bendungan|mendungan|pendungan|tanggul|sungai|air|irigasi|waduk|desa|tua|baru|besar|kecil|itu|ini|yang|tersebut|di(?!\s+mana\b)|rusak|jebol|bocor|pembangkit|raksasa|utama|lama)\b/i;
  const SHORT_VOCATIVE_DIRECTIVE_START_RE = /^(?:tolong|coba|bisa|minta|bantu|buka|bukakan|tutup|cek|cekkan|periksa|cari|carikan|putar|mainkan|hentikan|stop|berhenti|tunggu|lanjut|lanjutkan|diam|mulai|ulang|ulangi|ingat|ingatkan|catat|simpan|hapus|ubah|ganti|tambah|tambahkan|lihat|tampilkan|tunjukkan|jawab|kasih|beri|berikan|matikan|nyalakan|jalankan|sebutkan|jelaskan|ceritakan|hitung|buatkan|tulis|kirim|kirimkan|baca|bacakan|ringkas|rangkum|tes|test|apa|apakah|siapa|kapan|berapa|gimana|bagaimana|kenapa|mengapa|dimana|di\s+mana|jam|hari|tanggal|cuaca|status)\b/i;

  // Wake phrase matcher strictly restricted to Owner-approved wake words at the start of an utterance:
  //   - "Halo Damar" (including Whisper phonetic spellings of "Halo Damar")
  //   - "Damar"
  //   - "Dam"
  //   - "Mar"
  // Rejects mid-sentence mentions ("Getah pohon damar...", "...serta Damar bulan"), compound names ("Damarwulan", "Damaris"),
  // noun phrases ("Dam bendungan..."), unapproved greetings ("Hai/Hei/Oi/Ya Damar"), lookalikes, hallucinations, and ordinary speech.
  function matchWakePhrase(rawText) {
    const original = String(rawText ?? '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    const normalized = original.toLowerCase();
    if (!normalized || isWhisperWakeHallucination(original, normalized)) {
      return { detected: false, wakeWord: null, inlineCommand: '', normalized: '' };
    }

    // 1. "Halo Damar" at leading vocative position (including Whisper's acoustic spellings of "Halo Damar")
    const haloDamarRe = /^[\s,.\-!?:;'"]*(?:(?:halo|hello|halu|hao|hau|alo|alu|al)[\s,.\-!?:;]+d[ae]m+ar|(?:haod[ae]m+ar|haud[ae]m+ar|aud[ae]m+ar))(?=$|[^a-z0-9])(.*)$/i;
    const mHalo = haloDamarRe.exec(original);
    if (mHalo) {
      const tailRaw = mHalo[1] || '';
      if (DAMAR_NON_VOCATIVE_FOLLOW_RE.test(tailRaw)) {
        return { detected: false, wakeWord: null, inlineCommand: '', normalized };
      }
      return {
        detected: true,
        wakeWord: 'halo damar',
        inlineCommand: cleanInlineCommand(tailRaw),
        normalized,
      };
    }

    // 2. "Damar" at leading vocative position (whole word, never mid-sentence or compound name/noun)
    const damarRe = /^[\s,.\-!?:;'"]*(dam+ar)(?=$|[^a-z0-9])(.*)$/i;
    const mDamar = damarRe.exec(original);
    if (mDamar) {
      const tailRaw = mDamar[2] || '';
      if (DAMAR_NON_VOCATIVE_FOLLOW_RE.test(tailRaw)) {
        return { detected: false, wakeWord: null, inlineCommand: '', normalized };
      }
      return {
        detected: true,
        wakeWord: 'damar',
        inlineCommand: cleanInlineCommand(tailRaw),
        normalized,
      };
    }

    // 3. "Dam" or "Mar" (including elongated "Damm"/"Maar") at leading vocative position (only bare or preceded by "halo"/"hello")
    const shortVocativeRe = /^[\s,.\-!?:;'"]*(?:(?:halo|hello)[\s,.\-!?:;]+)?(dam+|ma+r)(?=$|[^a-z0-9])(.*)$/i;
    const mShort = shortVocativeRe.exec(original);
    if (mShort) {
      const rawToken = mShort[1].toLowerCase();
      const wakeToken = rawToken.startsWith('m') ? 'mar' : 'dam';
      const tailRaw = mShort[2] || '';
      if (wakeToken === 'dam' && DAM_NOUN_CONTEXT_FOLLOW_RE.test(tailRaw)) {
        return { detected: false, wakeWord: null, inlineCommand: '', normalized };
      }
      const inlineCommand = cleanInlineCommand(tailRaw);
      const rawTailTrimmed = tailRaw.trim();
      const sameWakeSingleEchoRe = wakeToken === 'mar'
        ? /^[\s,.\-!?:;'"]*ma+r[\s,.\-!?:;'"]*$/i
        : /^[\s,.\-!?:;'"]*dam+[\s,.\-!?:;'"]*$/i;
      // If there are trailing words after 1-syllable "Dam"/"Mar", allow a single bare echo of the same wake word
      // ("Mar, Mar,", "Dam, Dam.") — 3x+ loops are already rejected above — otherwise require a clear assistant
      // directive/question opener ("Dam, jam berapa...", "Mar, cek status...", "Dam tolong ...").
      if (rawTailTrimmed && /[a-z0-9]/i.test(rawTailTrimmed) && !sameWakeSingleEchoRe.test(rawTailTrimmed)) {
        if (!inlineCommand || !(SHORT_VOCATIVE_DIRECTIVE_START_RE.test(inlineCommand) ||
            /^(?:skip|lewati|lewatkan|scroll|skrol|gulir|audit|putarkan|cariin|pause|play)\b/i.test(inlineCommand))) {
          return { detected: false, wakeWord: null, inlineCommand: '', normalized };
        }
      }
      return {
        detected: true,
        wakeWord: wakeToken,
        inlineCommand,
        normalized,
      };
    }

    return { detected: false, wakeWord: null, inlineCommand: '', normalized };
  }

  // "Slap 2x" (double hand clap / slap) detector over 10 ms sub-frame amplitude patterns:
  //   - Sharp transient impulse (10..175 ms burst duration) clearly above adaptive noise floor.
  //   - Sustained bursts > 175 ms are classified as voiced speech (clearing pending claps and applying a brief hold)
  //     so normal conversation syllables never false-trigger slap-2x.
  //   - Two short impulses separated by a quiet valley (onset gap 100..850 ms, valley >= 45 ms) followed by
  //     a brief post-clap quiet settlement (~80 ms) trigger { detected: true, trigger: 'slap-2x', gapMs }.
  function createSlap2xDetector({
    minPeak = 0.016,
    minRms = 0.005,
    crestFactor = 4.5,
    minHfRatio = 0.52,
    minClapMs = 10,
    maxClapMs = 135,
    minValleyMs = 55,
    minGapMs = 110,
    maxGapMs = 850,
    settleMs = 140,
    speechHoldMs = 320,
    multiImpulseHoldMs = 750,
    cooldownMs = 1200,
  } = {}) {
    let floor = null;
    let burst = null; // { onsetMs, ms, maxPeak, maxRms, maxHfRatio, quietTailMs, disqualified }
    let claps = [];   // [{ onsetMs, endMs, maxPeak, maxRms }]
    let quietSinceLastBurstMs = 9999;
    let speechHoldRemainingMs = 0;
    let multiImpulseHoldRemainingMs = 0;
    let pendingWin = null; // { gapMs, clap1Peak, clap2Peak, waitedMs }
    let cooldownRemainingMs = 0;
    let simClock = 0;
    let carrySamples = null;
    let carryRate = 0;

    function reset() {
      burst = null;
      claps = [];
      pendingWin = null;
      quietSinceLastBurstMs = 9999;
      speechHoldRemainingMs = 0;
      multiImpulseHoldRemainingMs = 0;
      carrySamples = null;
      floor = null;
      cooldownRemainingMs = 0;
    }

    function pushSubframe({ rms: lvl, peak, hfRatio = 1.0 }, frameMs = 10, nowMs) {
      const tNow = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : (simClock += frameMs);
      if (cooldownRemainingMs > 0) cooldownRemainingMs = Math.max(0, cooldownRemainingMs - frameMs);
      if (speechHoldRemainingMs > 0 && !(burst && burst.ms > maxClapMs)) {
        speechHoldRemainingMs = Math.max(0, speechHoldRemainingMs - frameMs);
      }
      if (multiImpulseHoldRemainingMs > 0) multiImpulseHoldRemainingMs = Math.max(0, multiImpulseHoldRemainingMs - frameMs);

      const effFloor = floor == null ? Math.min(0.01, lvl) : floor;
      const onsetRms = Math.max(minRms, effFloor * crestFactor);
      const onsetLoud = peak >= minPeak && lvl >= onsetRms;

      if (!burst) {
        if (!onsetLoud) {
          floor = floor == null ? lvl : (lvl < floor ? floor * 0.8 + lvl * 0.2 : floor * 0.992 + lvl * 0.008);
          floor = Math.max(0.00035, Math.min(0.014, floor));
          quietSinceLastBurstMs += frameMs;
          // Expire stale single clap
          if (claps.length && (tNow - claps[claps.length - 1].onsetMs) > maxGapMs + maxClapMs) claps = [];
          if (pendingWin) {
            pendingWin.waitedMs += frameMs;
            if (pendingWin.waitedMs >= settleMs) {
              const win = pendingWin;
              reset();
              cooldownRemainingMs = cooldownMs;
              return { detected: true, trigger: 'slap-2x', gapMs: Math.round(win.gapMs), clap1Peak: win.clap1Peak, clap2Peak: win.clap2Peak };
            }
          }
          return null;
        }
        // Third impulse arriving while waiting for post-clap-2 settlement (3x clap, keyboard typing train, speech):
        // ignore tiny ambient micro-bumps (<24% of clap peak), otherwise cancel pending 2x win AND apply multi-impulse hold.
        if (pendingWin) {
          const minRefPeak = Math.min(pendingWin.clap1Peak, pendingWin.clap2Peak);
          if (peak < Math.max(minPeak, minRefPeak * 0.24) && hfRatio < minHfRatio) {
            pendingWin.waitedMs += frameMs;
            if (pendingWin.waitedMs >= settleMs) {
              const win = pendingWin;
              reset();
              cooldownRemainingMs = cooldownMs;
              return { detected: true, trigger: 'slap-2x', gapMs: Math.round(win.gapMs), clap1Peak: win.clap1Peak, clap2Peak: win.clap2Peak };
            }
            return null;
          }
          pendingWin = null;
          claps = [];
          multiImpulseHoldRemainingMs = multiImpulseHoldMs;
        }
        // Extend active multi-impulse hold on every subsequent impulse in a train (e.g. 10-20 keystroke typing burst)
        // so the final two keystrokes of a long typing burst never trigger slap-2x after the initial hold would have expired.
        const wasInMultiHold = multiImpulseHoldRemainingMs > 0;
        if (wasInMultiHold) {
          multiImpulseHoldRemainingMs = multiImpulseHoldMs;
        }
        burst = {
          onsetMs: tNow,
          ms: frameMs,
          maxPeak: peak,
          maxRms: lvl,
          maxHfRatio: hfRatio,
          peakRmsHfRatio: hfRatio,
          hfWeightedSum: hfRatio * lvl,
          rmsSum: lvl,
          quietTailMs: 0,
          valleyBeforeMs: quietSinceLastBurstMs,
          disqualified: speechHoldRemainingMs > 0 || wasInMultiHold || cooldownRemainingMs > 0,
        };
        quietSinceLastBurstMs = 0;
        return null;
      }

      // Inside active burst: keep burst alive while energy remains meaningfully above room floor (e.g. vowel body after a sharp plosive)
      const stayLoudRms = Math.max(minRms * 0.65, burst.maxRms * 0.10, effFloor * 2.7);
      const stillLoud = lvl >= stayLoudRms || peak >= Math.max(minPeak * 0.55, burst.maxPeak * 0.12);
      if (stillLoud) {
        burst.ms += burst.quietTailMs + frameMs;
        burst.quietTailMs = 0;
        if (peak > burst.maxPeak) burst.maxPeak = peak;
        if (lvl > burst.maxRms) {
          burst.maxRms = lvl;
          burst.peakRmsHfRatio = hfRatio;
        }
        if (hfRatio > burst.maxHfRatio) burst.maxHfRatio = hfRatio;
        burst.hfWeightedSum += hfRatio * lvl;
        burst.rmsSum += lvl;
        if (burst.ms > maxClapMs) {
          // Sustained voiced sound (speech!), NOT a transient hand clap
          burst.disqualified = true;
          claps = [];
          pendingWin = null;
          speechHoldRemainingMs = speechHoldMs;
        }
        return null;
      }

      burst.quietTailMs += frameMs;
      if (burst.quietTailMs >= 20) {
        const finished = burst;
        burst = null;
        quietSinceLastBurstMs = finished.quietTailMs;
        const weightedHf = finished.rmsSum > 1e-6 ? (finished.hfWeightedSum / finished.rmsSum) : finished.maxHfRatio;
        const isBroadbandImpulse = weightedHf >= minHfRatio && finished.peakRmsHfRatio >= minHfRatio * 0.85;
        if (!finished.disqualified && finished.ms >= minClapMs && finished.ms <= maxClapMs && isBroadbandImpulse) {
          const prev = claps.length ? claps[claps.length - 1] : null;
          const cur = {
            onsetMs: finished.onsetMs,
            endMs: tNow - finished.quietTailMs,
            maxPeak: finished.maxPeak,
            maxRms: finished.maxRms,
            valleyBeforeMs: finished.valleyBeforeMs,
          };
          if (prev) {
            const gapMs = cur.onsetMs - prev.onsetMs;
            const ratio = cur.maxPeak / Math.max(0.001, prev.maxPeak);
            if (gapMs < minGapMs) {
              // Sub-minGap rapid double tap / typing cadence: lock into multi-impulse hold so trailing strokes cannot pair
              claps = [];
              pendingWin = null;
              multiImpulseHoldRemainingMs = multiImpulseHoldMs;
              return null;
            }
            if (gapMs >= minGapMs && gapMs <= maxGapMs && cur.valleyBeforeMs >= minValleyMs && ratio >= 0.20 && ratio <= 4.8) {
              claps = [];
              pendingWin = { gapMs, clap1Peak: prev.maxPeak, clap2Peak: cur.maxPeak, waitedMs: finished.quietTailMs };
              if (pendingWin.waitedMs >= settleMs) {
                const win = pendingWin;
                reset();
                cooldownRemainingMs = cooldownMs;
                return { detected: true, trigger: 'slap-2x', gapMs: Math.round(win.gapMs), clap1Peak: win.clap1Peak, clap2Peak: win.clap2Peak };
              }
              return null;
            }
          }
          claps = [cur];
        } else if (!isBroadbandImpulse && finished.ms >= 50 && finished.maxRms >= Math.max(minRms * 1.4, effFloor * 4.2)) {
          // Sustained low-frequency voiced syllable ("ka", "pu", "di", "ma") invalidates preceding plosives; tiny room ripples do not wipe claps.
          claps = [];
          pendingWin = null;
          speechHoldRemainingMs = Math.max(speechHoldRemainingMs, Math.round(speechHoldMs * 0.65));
        }
      }
      return null;
    }

    function feedSamples(samples, sampleRate = TARGET_RATE, startNowMs) {
      if (!samples || !samples.length) return null;
      const subLen = Math.max(32, Math.round((sampleRate * 10) / 1000));
      let work = samples;
      // Accumulate across continuous streaming chunks (when startNowMs is omitted) so 2048-sample buffers never emit 2.67ms remainder slices
      if (startNowMs == null) {
        if (carrySamples && carrySamples.length && carryRate === sampleRate) {
          const merged = new Float32Array(carrySamples.length + samples.length);
          merged.set(carrySamples, 0);
          merged.set(samples, carrySamples.length);
          work = merged;
        }
        carrySamples = null;
        carryRate = sampleRate;
      }
      let baseTime = typeof startNowMs === 'number' && Number.isFinite(startNowMs) ? startNowMs : null;
      let off = 0;
      for (; off < work.length; off += subLen) {
        const rem = work.length - off;
        if (startNowMs == null && rem < subLen) {
          carrySamples = work.slice(off);
          break;
        }
        const slice = work.subarray(off, Math.min(work.length, off + subLen));
        const frameMs = (slice.length / sampleRate) * 1000;
        const hit = pushSubframe({
          rms: rms(slice),
          peak: framePeak(slice),
          hfRatio: frameHfRatio16k(slice, sampleRate),
        }, frameMs, baseTime != null ? baseTime : undefined);
        if (baseTime != null) baseTime += frameMs;
        if (hit) return hit;
      }
      return null;
    }

    return { pushSubframe, feedSamples, reset };
  }

  // Live USB-microphone calibrated Slap 2x detector:
  //   - minPeak=0.048 & minRms=0.014 sit cleanly above ~0.006 room noise floor & ~0.024 low-freq ambient ripples
  //   - minHfRatio=0.72 separates broadband hand-claps (hfRatio ~0.95..1.18) from voiced syllables & wooden thuds
  //   - settleMs=430 & minGapMs=145 reject 3x claps (gaps <=400ms) and rapid keyboard typing trains (gaps 85..190ms)
  function createLiveSlap2xDetector(overrides = {}) {
    return createSlap2xDetector({
      minPeak: 0.048,
      minRms: 0.014,
      crestFactor: 4.0,
      minHfRatio: 0.72,
      minClapMs: 10,
      maxClapMs: 135,
      minValleyMs: 55,
      minGapMs: 145,
      maxGapMs: 620,
      settleMs: 395,
      speechHoldMs: 550,
      multiImpulseHoldMs: 780,
      cooldownMs: 1200,
      ...overrides,
    });
  }

  function createRoomNoiseTracker() {
    // A USB stream may open with zeros before the ambient level arrives.
    // Only learn a low, sustained, nearly constant signal as background.
    let low = 0, high = 0, stableMs = 0;
    return (level, frameMs) => {
      if (level < MIN_SPEECH_RMS || level > 0.015) {
        stableMs = 0;
        return 0;
      }
      if (!stableMs || level > low * 1.3 || high > level * 1.3) {
        low = high = level;
        stableMs = 0;
      }
      low = Math.min(low, level);
      high = Math.max(high, level);
      stableMs += frameMs;
      return stableMs >= 600 && stableMs - frameMs < 600 ? stableMs : 0;
    };
  }

  // Preserve the onset of short wake words and discard the current
  // segment when a double clap takes over.
  function createWakeSegmenter({
    sampleRate = TARGET_RATE,
    preRollMs = 280,
    silenceMs = TURN_SILENCE_MS,
    minSpeechMs = 38,
    maxMs = TURN_MAX_MS,
    threshold = MIN_SPEECH_RMS,
  } = {}) {
    let floor = null;
    let preRoll = [];
    let preRollDurationMs = 0;
    let activeChunks = null;
    let speechMs = 0;
    let quietMs = 0;
    let totalMs = 0;
    let peakRms = 0;
    const roomNoise = createRoomNoiseTracker();

    function discardCurrent() {
      activeChunks = null;
      speechMs = 0;
      quietMs = 0;
      totalMs = 0;
      peakRms = 0;
      preRoll = [];
      preRollDurationMs = 0;
    }

    function hasSpeechDynamicContrast(pcm16k) {
      const winLen = Math.max(64, Math.round(TARGET_RATE * 0.025));
      const numWins = Math.floor(pcm16k.length / winLen);
      if (numWins < 4) return true;
      const winRms = new Float32Array(numWins);
      let maxWin = 0;
      for (let w = 0; w < numWins; w++) {
        const off = w * winLen;
        let sq = 0;
        for (let i = 0; i < winLen; i++) { const v = pcm16k[off + i]; sq += v * v; }
        const r = Math.sqrt(sq / winLen);
        winRms[w] = r;
        if (r > maxWin) maxWin = r;
      }
      const minPeakRequired = Math.max(threshold * 1.35, (floor || 0) * 2.6);
      if (maxWin < minPeakRequired) return false;
      // Reject pure low-frequency thuds (<180 Hz wooden desk knocks, door thumps, stand bumps: hfRatio ~0.04..0.085)
      // that contain zero speech formant harmonics (real speech >= 0.21, 320 Hz synthetic voice fixture = 0.1256).
      let maxHfOnLoud = 0;
      for (let w = 0; w < numWins; w++) {
        const r = winRms[w];
        if (r >= maxWin * 0.35 && r > 1e-5) {
          const off = w * winLen;
          let diffSq = 0;
          for (let i = 1; i < winLen; i++) {
            const d = pcm16k[off + i] - pcm16k[off + i - 1];
            diffSq += d * d;
          }
          const hf = Math.sqrt(diffSq / Math.max(1, winLen - 1)) / r;
          if (hf > maxHfOnLoud) maxHfOnLoud = hf;
        }
      }
      if (maxHfOnLoud < 0.11) return false;
      const sorted = Array.from(winRms).sort((a, b) => a - b);
      const p10 = Math.max(1e-5, sorted[Math.floor(sorted.length * 0.10)] || 1e-5);
      // Use p10 (anchored in pre-roll / post-silence even when continuous voiced phrases like "Halo Damar" fill >70% of the clip):
      // real speech has >= 2.2x vowel-vs-floor contrast, whereas flat room/fan hum swells stay below 2.2x.
      const hasContrast = (maxWin / p10) >= 2.2;
      if (!hasContrast && maxWin < 0.025) {
        floor = floor == null ? Math.max(0.0004, p10) : Math.min(0.02, Math.max(0.0004, floor * 0.50 + p10 * 0.50));
      }
      return hasContrast;
    }

    function finalizeSegment(chunks) {
      let totalSamples = 0;
      for (const c of chunks) totalSamples += c.length;
      if (!totalSamples) return null;
      const merged = new Float32Array(totalSamples);
      let o = 0;
      for (const c of chunks) { merged.set(c, o); o += c.length; }
      const rawPcm16k = downsample(merged, sampleRate, TARGET_RATE);
      const rawDurationMs = Math.round((rawPcm16k.length / TARGET_RATE) * 1000);
      if (rawDurationMs < 260) return null;
      if (!hasSpeechDynamicContrast(rawPcm16k)) return null;
      // Trim excess leading/trailing room hum on all wake segments while keeping natural pre/post margins so 1-syllable calls stay crisp for STT.
      const pcm16k = rawDurationMs > 420
        ? trimSpeechPcm(rawPcm16k, TARGET_RATE, { prePadMs: 240, postPadMs: 260, minClipMs: 420 })
        : rawPcm16k;
      const durationMs = Math.round((pcm16k.length / TARGET_RATE) * 1000);
      const wav = encodeSpeechWav(pcm16k);
      return { wav, wavBase64: bytesToBase64(wav), durationMs };
    }

    function push(inputSamples) {
      if (!inputSamples || !inputSamples.length) return null;
      const copy = new Float32Array(inputSamples);
      const frameMs = (copy.length / sampleRate) * 1000;
      const level = rms(copy);
      const steadyMs = roomNoise(level, frameMs);
      if (steadyMs) {
        floor = level;
        if (activeChunks && speechMs <= steadyMs && peakRms <= level * 1.3) discardCurrent();
      }
      const effFloor = floor == null ? Math.min(threshold * 0.75, level) : floor;
      const onsetThreshold = Math.max(threshold, effFloor * 2.8);

      if (!activeChunks) {
        if (level <= onsetThreshold) {
          if (floor == null) {
            floor = Math.max(0.0004, level);
          } else if (level <= effFloor * 1.85) {
            floor = Math.max(0.0004, level < floor ? floor * 0.90 + level * 0.10 : floor * 0.97 + level * 0.03);
          } else {
            // Still below onsetThreshold (ambient noise, not speech), yet well above a stale mic-warmup floor:
            // recover upward briskly so real room hum never triggers runaway 4224 ms segments after mic reopen.
            floor = Math.max(0.0004, floor * 0.80 + level * 0.20);
          }
          preRoll.push({ samples: copy, ms: frameMs });
          preRollDurationMs += frameMs;
          while (preRoll.length > 1 && preRollDurationMs - preRoll[0].ms >= preRollMs) {
            preRollDurationMs -= preRoll[0].ms;
            preRoll.shift();
          }
          return null;
        }
        activeChunks = preRoll.map(p => p.samples);
        totalMs = preRollDurationMs + frameMs;
        preRoll = [];
        preRollDurationMs = 0;
        activeChunks.push(copy);
        speechMs = frameMs;
        quietMs = 0;
        peakRms = level;
        return null;
      }

      if (level > peakRms) peakRms = level;
      // A single loud syllable must not mask the rest of a quiet sentence.
      const stayThreshold = Math.max(threshold * 0.8, effFloor * 2.1,
        Math.min(peakRms * 0.16, effFloor * 4));
      const loud = level > stayThreshold;
      activeChunks.push(copy);
      totalMs += frameMs;
      if (loud) {
        speechMs += frameMs;
        quietMs = 0;
      } else {
        quietMs += frameMs;
      }

      // Very short vocatives finish early. Longer commands retain thinking pauses.
      if (quietMs >= (speechMs <= 500 ? Math.min(silenceMs, 550) : silenceMs) || totalMs >= maxMs) {
        const chunks = activeChunks;
        const hadEnoughSpeech = speechMs >= minSpeechMs;
        const segPeak = peakRms;
        activeChunks = null;
        speechMs = 0;
        quietMs = 0;
        totalMs = 0;
        peakRms = 0;
        if (segPeak < threshold * 1.25) {
          floor = floor == null ? Math.max(0.0004, segPeak) : Math.max(0.0004, floor * 0.50 + segPeak * 0.50);
          return null;
        }
        if (!hadEnoughSpeech) return null;
        return finalizeSegment(chunks);
      }
      return null;
    }

    return {
      push,
      discardCurrent,
      get speaking() { return Boolean(activeChunks); },
      get levelFloor() { return floor || 0; },
    };
  }

  // Trim excessive leading/trailing silence from 16 kHz mono PCM before STT while keeping natural pre/post speech margins.
  function trimSpeechPcm(pcm, sampleRate = TARGET_RATE, { prePadMs = 200, postPadMs = 180, minClipMs = 280 } = {}) {
    if (!pcm || !pcm.length) return new Float32Array(0);
    const minSamples = Math.round((sampleRate * minClipMs) / 1000);
    if (pcm.length <= minSamples) return pcm;
    const winLen = Math.max(64, Math.round(sampleRate * 0.02));
    const numWins = Math.floor(pcm.length / winLen);
    if (numWins < 4) return pcm;
    const winRms = new Float32Array(numWins);
    for (let w = 0; w < numWins; w++) {
      const off = w * winLen;
      let sq = 0;
      for (let i = 0; i < winLen; i++) { const v = pcm[off + i]; sq += v * v; }
      winRms[w] = Math.sqrt(sq / winLen);
    }
    const sorted = Array.from(winRms).sort((a, b) => a - b);
    // Only trim likely silence. Do not use the loudest sample as a reference
    // for a quiet first word (especially a negation such as "jangan").
    const quietFloor = sorted[Math.floor(sorted.length * 0.05)];
    const speechThr = Math.max(0.002, Math.min(quietFloor * 2.8, MIN_SPEECH_RMS));
    let firstWin = -1, lastWin = -1;
    for (let w = 0; w < numWins; w++) {
      if (winRms[w] >= speechThr) {
        if (firstWin < 0) firstWin = w;
        lastWin = w;
      }
    }
    if (firstWin < 0 || lastWin < 0) return pcm;
    const preSamples = Math.round((sampleRate * prePadMs) / 1000);
    const postSamples = Math.round((sampleRate * postPadMs) / 1000);
    const startSample = Math.max(0, firstWin * winLen - preSamples);
    let endSample = Math.min(pcm.length, (lastWin + 1) * winLen + postSamples);
    if (endSample - startSample < minSamples) {
      endSample = Math.min(pcm.length, startSample + minSamples);
    }
    if (startSample === 0 && endSample === pcm.length) return pcm;
    return pcm.slice(startSample, endSample);
  }

  // Keep peak hysteresis relative to room noise so a loud onset cannot
  // permanently raise the threshold above quieter words in the same turn.
  function createEndpointer({
    silenceMs = 540,
    afterPauseSilenceMs = null,
    midPauseTriggerMs = 620,
    maxStayAnchor = 0.028,
    noSpeechMs = 7000,
    maxMs = 15000,
    minSpeechMs = 180,
    threshold = 0.0075,
  } = {}) {
    let elapsed = 0, speechMs = 0, quietMs = 0, floor = null, peakLevel = 0, maxSpeechPeak = 0, heard = false, resumedAfterMidPause = false, speechActive = false;
    const roomNoise = createRoomNoiseTracker();
    return {
      push(level, frameMs) {
        elapsed += frameMs;
        const steadyMs = roomNoise(level, frameMs);
        if (steadyMs) {
          floor = level;
          if (speechMs <= steadyMs && maxSpeechPeak <= level * 1.3) {
            heard = false;
            speechMs = peakLevel = maxSpeechPeak = 0;
          }
        }
        const baseFloor = floor == null ? Math.max(0.0004, Math.min(threshold * 0.5, level)) : floor;
        const onsetThreshold = Math.max(threshold, baseFloor * 3.0);
        const peakAnchor = Math.min(maxStayAnchor, baseFloor * 4, Math.max(peakLevel * 0.18, maxSpeechPeak * 0.165));
        const stayThreshold = heard
          ? Math.max(threshold * 0.8, baseFloor * 2.8, peakAnchor)
          : onsetThreshold;
        const loud = level > stayThreshold;
        speechActive = loud;
        if (!loud) {
          floor = floor == null
            ? Math.max(0.0004, level)
            : Math.max(0.0004, level < floor ? floor * 0.8 + level * 0.2 : floor * 0.996 + level * 0.004);
        }
        if (loud) {
          if (heard && quietMs >= midPauseTriggerMs) {
            resumedAfterMidPause = true;
          }
          speechMs += frameMs;
          quietMs = 0;
          if (level > peakLevel) peakLevel = level;
          if (level > maxSpeechPeak) maxSpeechPeak = level;
          if (speechMs >= minSpeechMs) heard = true;
        } else {
          quietMs += frameMs;
          peakLevel = Math.max(onsetThreshold, maxSpeechPeak * 0.78, peakLevel * 0.9985);
        }
        const effSilenceMs = (resumedAfterMidPause && typeof afterPauseSilenceMs === 'number' && afterPauseSilenceMs > 0)
          ? afterPauseSilenceMs
          : silenceMs;
        if (heard && quietMs >= effSilenceMs) return 'end';
        // Speech that starts right at the no-speech deadline gets its
        // chance to register instead of being cut mid-word.
        if (!heard && elapsed >= noSpeechMs && !loud) return 'no-speech';
        if (elapsed >= maxMs) return heard ? 'end' : 'no-speech';
        return null;
      },
      get heard() { return heard; },
      get speechActive() { return speechActive; },
      get speechMs() { return speechMs; },
      get quietMs() { return quietMs; },
      get elapsed() { return elapsed; },
      get floor() { return floor || 0; },
    };
  }

  // Live command turn endpointer: tolerates ~1 s mid-sentence thinking pauses & multi-sentence boundaries (silenceMs=1180),
  // finishes briskly (~920 ms) once the user completes a post-thinking-pause (>=880 ms) clause, and resists post-speech room noise without hanging.
  function createTurnEndpointer(overrides = {}) {
    return createEndpointer({
      silenceMs: TURN_SILENCE_MS,
      afterPauseSilenceMs: 920,
      midPauseTriggerMs: 880,
      noSpeechMs: 7000,
      maxMs: TURN_MAX_MS,
      minSpeechMs: 180,
      threshold: MIN_SPEECH_RMS,
      ...overrides,
    });
  }

  // Barge-in detector (owner 2026-12-25): sustained loudness above a high threshold while Damar is
  // speaking. It only observes RMS - it never records or transcribes - so Damar's own TTS can never
  // become a user command. The mic used while Damar speaks has echoCancellation on.
  function createBargeInDetector({
    threshold = 0.035,
    sustainMs = 220,
    releaseMs = 180,
    warmupMs = 350,
    minThreshold = 0.0135,
  } = {}) {
    // `threshold` is the ceiling. A fixed ceiling alone misses a quiet or
    // distant owner (wake speech registers near 0.0035 RMS), so the
    // effective threshold follows the room/echo baseline observed while
    // Damar speaks: quiet baseline lowers it toward minThreshold, a loud
    // echo baseline keeps it at the ceiling so Damar cannot interrupt
    // itself. The warmup only learns the baseline; it never triggers.
    let sustainedMs = 0, quietMs = 0, triggered = false, peakLevel = 0, lastLevel = 0;
    let elapsedMs = 0, baseline = null;
    const effectiveThreshold = () => baseline == null
      ? threshold
      : Math.min(threshold, Math.max(Math.min(minThreshold, threshold), baseline * 3.0));
    return {
      feed(level, frameMs) {
        const lv = Number.isFinite(level) ? Math.max(0, level) : 0;
        const dt = Number.isFinite(frameMs) && frameMs > 0 ? frameMs : 0;
        lastLevel = lv;
        elapsedMs += dt;
        if (lv < threshold) {
          const alpha = elapsedMs <= warmupMs ? 0.18 : 0.03;
          baseline = baseline == null ? lv : baseline + (lv - baseline) * alpha;
        }
        if (elapsedMs <= warmupMs) return triggered;
        if (lv > effectiveThreshold()) {
          sustainedMs += dt;
          quietMs = 0;
          if (lv > peakLevel) peakLevel = lv;
          if (!triggered && sustainedMs >= sustainMs) triggered = true;
        } else {
          quietMs += dt;
          if (quietMs >= releaseMs) sustainedMs = 0;
        }
        return triggered;
      },
      setThreshold(next) { if (Number.isFinite(next) && next > 0) threshold = next; },
      reset() {
        sustainedMs = 0; quietMs = 0; triggered = false; peakLevel = 0;
        lastLevel = 0; elapsedMs = 0; baseline = null;
      },
      get triggered() { return triggered; },
      get sustainedMs() { return sustainedMs; },
      get peakLevel() { return peakLevel; },
      get lastLevel() { return lastLevel; },
      get threshold() { return threshold; },
      get effectiveThreshold() { return effectiveThreshold(); },
      get baseline() { return baseline; },
      get sustainMs() { return sustainMs; },
    };
  }

  // Browser-only barge-in monitor: a separate echo-cancelled mic stream used ONLY while TTS is
  // playing. Pass recent PCM to the next capture so "skip" is not lost.
  async function startBargeMonitor({
    onBargeIn,
    threshold = 0.035,
    sustainMs = 220,
    releaseMs = 180,
    echoCancellation = true,
    noiseSuppression = true,
    autoGainControl = false,
    frameSize = 2048,
  } = {}) {
    const md = root.navigator && root.navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') throw Object.assign(new Error('MIC_API_MISSING'), { code: 'MIC_API_MISSING' });
    let stream;
    try {
      stream = await md.getUserMedia({ audio: { channelCount: 1, echoCancellation, noiseSuppression, autoGainControl } });
    } catch (e1) {
      if (e1 && (e1.name === 'OverconstrainedError' || e1.name === 'TypeError')) {
        try { stream = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } }); } catch (e2) { e1 = e2; }
      }
      if (!stream) {
        const code = e1 && (e1.name === 'NotAllowedError' || e1.name === 'SecurityError') ? 'MIC_PERMISSION_DENIED' : e1 && e1.name === 'NotFoundError' ? 'MIC_NOT_FOUND' : 'MIC_OPEN_FAILED';
        throw Object.assign(new Error(code), { code, detail: e1 && e1.name });
      }
    }
    const AC = root.AudioContext || root.webkitAudioContext;
    const ctx = new AC();
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch {} }
    if (ctx.state && ctx.state !== 'running') {
      try { stream.getTracks().forEach(t => t.stop()); } catch {}
      try { ctx.close(); } catch {}
      throw Object.assign(new Error('MIC_OPEN_FAILED'),
        { code: 'MIC_OPEN_FAILED', detail: 'AUDIO_CONTEXT_SUSPENDED' });
    }
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(frameSize, 1, 1);
    const sink = ctx.createGain(); sink.gain.value = 0;
    const detector = createBargeInDetector({ threshold, sustainMs, releaseMs });
    const frames = [];
    let stopped = false;
    const release = () => {
      if (stopped) return;
      stopped = true;
      try { proc.disconnect(); } catch {}
      try { src.disconnect(); } catch {}
      try { sink.disconnect(); } catch {}
      try { stream.getTracks().forEach(t => t.stop()); } catch {}
      try { ctx.close(); } catch {}
    };
    proc.onaudioprocess = ev => {
      if (stopped) return;
      const data = ev.inputBuffer.getChannelData(0);
      const level = rms(data);
      micHeartbeatFeed('barge-monitor', level, ctx.sampleRate,
        stream.getAudioTracks?.()[0]?.muted === true);
      const frameMs = (data.length / ctx.sampleRate) * 1000;
      frames.push(new Float32Array(data));
      if (frames.length > Math.ceil(500 / frameMs)) frames.shift();
      if (detector.feed(level, frameMs)) {
        const transfer = { stream, rate: ctx.sampleRate, frames };
        let taken = false;
        try { taken = onBargeIn?.({ level, threshold: detector.threshold, sustainMs: detector.sustainMs, transfer }) === true; } catch {}
        if (!taken) release();
        else {
          stopped = true;
          proc.disconnect(); src.disconnect(); sink.disconnect();
          void ctx.close();
        }
      }
    };
    src.connect(proc); proc.connect(sink); sink.connect(ctx.destination);
    return {
      stop: release,
      detector,
      get level() { return detector.lastLevel; },
      get triggered() { return detector.triggered; },
      setThreshold: next => detector.setThreshold(next),
    };
  }

  // Browser-only: open the mic and record until stop()/endpointer. Resolves the stream errors as real codes.
  async function startCapture({ onLevel, onAuto, onSpeech, endpointer, transfer } = {}) {
    const md = root.navigator && root.navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') throw Object.assign(new Error('MIC_API_MISSING'), { code: 'MIC_API_MISSING' });
    let stream = transfer?.stream;
    // Retain clap transients in standby, then suppress room noise during the call.
    if (stream) {
      try {
        stream.getAudioTracks?.()[0]?.applyConstraints?.({
          echoCancellation: true, noiseSuppression: true, autoGainControl: false,
        })?.catch(() => {});
      } catch {}
    }
    if (!stream) try {
      // Disable WebRTC autoGainControl so post-speech silence is never amplified above the endpointer threshold.
      stream = await md.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
    } catch (e1) {
      if (e1 && (e1.name === 'OverconstrainedError' || e1.name === 'TypeError')) {
        try { stream = await md.getUserMedia({ audio: true }); }
        catch (e2) { e1 = e2; }
      }
      if (!stream) {
        const code = e1 && (e1.name === 'NotAllowedError' || e1.name === 'SecurityError') ? 'MIC_PERMISSION_DENIED' : e1 && e1.name === 'NotFoundError' ? 'MIC_NOT_FOUND' : 'MIC_OPEN_FAILED';
        throw Object.assign(new Error(code), { code, detail: e1 && e1.name });
      }
    }
    const AC = root.AudioContext || root.webkitAudioContext;
    const ctx = new AC();
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch {} }
    if (ctx.state && ctx.state !== 'running') {
      // A suspended context delivers no frames: capture would hang deaf
      // while the UI claims to listen. Fail with a real code instead.
      if (!transfer?.stream) { try { stream.getTracks().forEach(t => t.stop()); } catch {} }
      try { ctx.close(); } catch {}
      throw Object.assign(new Error('MIC_OPEN_FAILED'),
        { code: 'MIC_OPEN_FAILED', detail: 'AUDIO_CONTEXT_SUSPENDED' });
    }
    const src = ctx.createMediaStreamSource(stream);
    const analyser = typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null;
    let freqBuf = null;
    if (analyser) {
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.52;
      src.connect(analyser);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
    }
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    const sink = ctx.createGain(); sink.gain.value = 0;
    const chunks = []; let stopped = false, autoFired = false;
    const ep = endpointer || createTurnEndpointer();
    // Only carry post-wake frames. Feed them to the same endpoint detector as live speech.
    let bufferedEnd = false;
    if (transfer?.rate === ctx.sampleRate) {
      for (const frame of transfer.frames) {
        chunks.push(frame);
        const level = rms(frame);
        const frameMs = frame.length * 1000 / ctx.sampleRate;
        const verdict = ep.push(level, frameMs);
        if (ep.speechActive) {
          try { onSpeech && onSpeech({ level, speechMs: ep.speechMs, quietMs: ep.quietMs, frameMs, at: root.performance?.now?.() ?? Date.now() }); } catch {}
        }
        if (verdict === 'end') {
          bufferedEnd = true;
          break;
        }
      }
    }
    proc.onaudioprocess = ev => {
      if (stopped) return;
      const data = ev.inputBuffer.getChannelData(0), copy = new Float32Array(data);
      chunks.push(copy);
      const level = rms(copy);
      micHeartbeatFeed('live-capture', level, ctx.sampleRate,
        stream.getAudioTracks?.()[0]?.muted === true);
      const noiseFloor = typeof ep.floor === 'number' ? ep.floor : 0.0012;
      const cleanAmp = Math.min(1, Math.max(0, (level - Math.max(0.0022, noiseFloor * 1.75)) * 8.5));
      let bands = [0, 0, 0, 0];
      if (analyser && freqBuf && cleanAmp > 0.004) {
        try {
          analyser.getByteFrequencyData(freqBuf);
          bands = [(freqBuf[2] || 0) / 255, (freqBuf[6] || 0) / 255, (freqBuf[12] || 0) / 255, (freqBuf[20] || 0) / 255];
        } catch {}
      } else if (cleanAmp > 0.004) {
        bands = [cleanAmp * 0.92, cleanAmp * 0.76, cleanAmp * 0.56, cleanAmp * 0.36];
      }
      try { onLevel && onLevel(cleanAmp, bands); } catch {}
      const frameMs = (copy.length / ctx.sampleRate) * 1000;
      const verdict = bufferedEnd ? 'end' : ep.push(level, frameMs);
      if (!bufferedEnd && ep.speechActive) {
        try { onSpeech && onSpeech({ level, speechMs: ep.speechMs, quietMs: ep.quietMs, frameMs, at: root.performance?.now?.() ?? Date.now() }); } catch {}
      }
      if (verdict && !autoFired) { autoFired = true; try { onAuto && onAuto(verdict); } catch {} }
    };
    src.connect(proc); proc.connect(sink); sink.connect(ctx.destination);
    const release = () => {
      stopped = true;
      try { onLevel && onLevel(0, [0, 0, 0, 0]); } catch {}
      try { analyser && analyser.disconnect(); } catch {}
      try { proc.disconnect(); src.disconnect(); sink.disconnect(); } catch {}
      try { stream.getTracks().forEach(t => t.stop()); } catch {}
      try { ctx.close(); } catch {}
    };
    return {
      stream, context: ctx,
      get heard() { return ep.heard; },
      get speechActive() { return ep.speechActive; },
      get speechMs() { return ep.speechMs; },
      get quietMs() { return ep.quietMs; },
      cancel: release,
      stop() {
        const rate = ctx.sampleRate;
        release();
        let total = 0; for (const c of chunks) total += c.length;
        const all = new Float32Array(total); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
        const rawPcm = downsample(all, rate, TARGET_RATE);
        const pcm = ep.heard ? trimSpeechPcm(rawPcm, TARGET_RATE) : rawPcm;
        const wav = ep.heard ? encodeSpeechWav(pcm) : encodeWav(pcm);
        return { wav, wavBase64: bytesToBase64(wav), durationMs: Math.round(pcm.length / TARGET_RATE * 1000), rawDurationMs: Math.round(rawPcm.length / TARGET_RATE * 1000), inputRate: rate, heard: ep.heard, endpointMs: Math.round(ep.quietMs || 0), speechMs: Math.round(ep.speechMs || 0) };
      },
    };
  }

  const api = {
    TARGET_RATE,
    WAKE_PROMPT,
    DAM_DISAMBIG_PROMPT,
    LISTENING_PROMPT,
    WAKE_MIN_AVG_LOGPROB,
    DAMAR_DISAMBIG_MAX_LOGPROB,
    isWakeConfidenceAccepted,
    transcriptRejection,
    createCallSpeaker,
    directedWake,
    spokenAnswer,
    needsDamEnglishDisambiguation,
    isBareDamEnglishLookalike,
    downsample,
    encodeWav,
    bytesToBase64,
    rms,
    framePeak,
    trimSpeechPcm,
    matchWakePhrase,
    createSlap2xDetector,
    createLiveSlap2xDetector,
    createWakeSegmenter,
    createEndpointer,
    createTurnEndpointer,
    createBargeInDetector,
    startBargeMonitor,
    startCapture,
    micHeartbeatFeed,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DamarVoiceCapture = api;
})(typeof window !== 'undefined' ? window : globalThis);

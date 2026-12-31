'use strict';
(() => {
  const TOKEN_KEY = 'damar.companion.token';
  const $ = (id) => document.getElementById(id);
  let token = '';
  let pollTimer = null;
  let recording = null;

  try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch {}

  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function log(text, kind) {
    const el = document.createElement('div');
    el.className = 'item' + (kind ? ' ' + kind : '');
    el.textContent = text;
    $('log').appendChild(el);
    $('log').scrollTop = $('log').scrollHeight;
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({ 'X-Companion-Token': token }, opts.headers || {});
    if (opts.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store',
    });
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.status === 401) throw new Error('UNAUTHORIZED');
    if (!res.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || ('HTTP ' + res.status));
    }
    return data;
  }

  function showGate(msg) {
    $('gate').classList.remove('hidden');
    $('app').classList.add('hidden');
    $('dot').className = 'dot off';
    $('gateMsg').textContent = msg || '';
  }

  function showApp() {
    $('gate').classList.add('hidden');
    $('app').classList.remove('hidden');
  }

  function setBadge(el, text, cls) {
    el.textContent = text;
    el.className = 'badge ' + (cls || 'ok');
  }

  function fmtTime(ms) {
    if (!ms) return '-';
    try { return new Date(ms).toLocaleString('id-ID'); } catch { return String(ms); }
  }

  function driftBadge(level) {
    const l = String(level || 'calm');
    const cls = l === 'calm' ? 'ok' : l === 'notice' ? 'warn' : 'bad';
    return { cls, text: l };
  }

  function render(state) {
    if (!state || !state.presence) return;
    const p = state.presence;
    showApp();
    $('dot').className = 'dot on';
    $('presenceStatus').textContent = p.status || '-';
    $('activeTurns').textContent = String(p.active_turns ?? 0);
    const prov = p.provider || {};
    $('provider').textContent = prov.connected ? (prov.label || 'connected') + (prov.model ? ' · ' + prov.model : '') : 'belum terhubung';
    $('lifecycle').textContent = state.lifecycle || '-';
    setBadge($('lifecycle'), state.lifecycle || '-', state.lifecycle === 'READY' ? 'ok' : 'warn');
    $('meta').textContent = 'Core port ' + (state.core_port || '-') + ' · update ' + fmtTime(state.at_ms);

    const v = p.voice || {};
    $('voiceStat').textContent = v.enabled ? 'aktif' : 'nonaktif';
    $('ttsStat').textContent = v.tts_ready ? 'siap' : (v.tts || 'tidak siap');
    $('sttStat').textContent = v.stt_ready ? 'siap' : (v.stt || 'tidak siap');
    $('presetStat').textContent = (v.preset || '-') + (v.style ? ' / ' + v.style : '');
    const vt = $('voiceToggle');
    vt.textContent = v.enabled ? 'Matikan suara' : 'Aktifkan suara';
    vt.className = v.enabled ? 'danger' : '';

    const d = p.drift;
    if (d) {
      const b = driftBadge(d.level);
      setBadge($('driftLevel'), b.text, b.cls);
      $('driftApps').textContent = String((d.summary && d.summary.apps && d.summary.apps.changed) ?? 0) + ' berubah';
      $('driftStartup').textContent = String((d.summary && d.summary.startup && d.summary.startup.changed) ?? 0) + ' berubah';
      $('driftNetwork').textContent = String((d.summary && d.summary.network && d.summary.network.changed) ?? 0) + ' berubah';
      const procChanged = ((d.summary && d.summary.processes && d.summary.processes.changed) ?? 0) + ((d.summary && d.summary.windows && d.summary.windows.changed) ?? 0);
      $('driftProc').textContent = String(procChanged) + ' berubah';
      $('driftMeta').textContent = 'Total ' + (d.changed ?? 0) + ' perubahan · ' + (d.snapshots ?? 0) + ' snapshot · laporan ' + fmtTime(d.at_ms);
    } else {
      setBadge($('driftLevel'), 'belum ada', 'warn');
      $('driftMeta').textContent = 'Belum ada laporan drift. Jalankan simbion.twin op=drift atau tunggu host loop.';
    }
  }

  async function refresh() {
    if (!token) { showGate('Token belum diisi.'); return; }
    try {
      const state = await api('/api/companion/state');
      render(state);
    } catch (e) {
      if (String(e.message) === 'UNAUTHORIZED') {
        showGate('Token ditolak (401). Periksa isi companion.json.');
      } else {
        $('dot').className = 'dot wait';
        $('gateMsg').textContent = 'Core belum bisa dihubungi: ' + e.message;
        $('app').classList.remove('hidden');
      }
    }
  }

  function schedule() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 2500);
  }

  async function connect() {
    const input = $('token').value.trim();
    if (input.length < 16) { toast('Token minimal 16 karakter'); return; }
    token = input;
    try { localStorage.setItem(TOKEN_KEY, token); } catch {}
    await refresh();
    schedule();
  }

  function forget() {
    token = '';
    try { localStorage.removeItem(TOKEN_KEY); } catch {}
    $('token').value = '';
    showGate('Token dihapus dari browser ini.');
  }

  async function toggleVoice() {
    const current = $('voiceStat').textContent === 'aktif';
    try {
      const res = await api('/api/companion/voice', { method: 'POST', body: { enabled: !current } });
      toast('Suara ' + (res.enabled ? 'diaktifkan' : 'dimatikan'));
      await refresh();
    } catch (e) { toast('Gagal: ' + e.message); log('Gagal ubah suara: ' + e.message, 'err'); }
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  async function playAudioBase64(b64) {
    const bytes = base64ToBytes(b64);
    const isWav = bytes.length > 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
    const blob = new Blob([bytes], { type: isWav ? 'audio/wav' : 'audio/mpeg' });
    const url = URL.createObjectURL(blob);
    try {
      const audio = new Audio(url);
      await audio.play();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }

  async function sayText(text) {
    const res = await api('/api/companion/say', { method: 'POST', body: { text } });
    return res;
  }

  async function onSay() {
    const text = $('sayText').value.trim();
    if (!text) { toast('Tulis pesan dulu'); return; }
    log('Kamu: ' + text, 'me');
    $('sayBtn').disabled = true;
    try {
      const res = await sayText(text);
      log('Damar: ' + (res.answer || '(tanpa jawaban)'));
      if (res.state) toast('State: ' + res.state);
    } catch (e) {
      log('Gagal kirim: ' + e.message, 'err');
    } finally {
      $('sayBtn').disabled = false;
      refresh();
    }
  }

  async function onSpeak() {
    const text = $('sayText').value.trim();
    if (!text) { toast('Tulis teks yang mau diucapkan'); return; }
    $('speakBtn').disabled = true;
    try {
      const res = await api('/api/companion/speak', { method: 'POST', body: { text } });
      log('TTS: ' + text + ' → ' + res.bytes + ' byte, ' + res.synth_ms + ' ms');
      await playAudioBase64(res.audioBase64);
    } catch (e) {
      toast('TTS gagal: ' + e.message);
      log('TTS gagal: ' + e.message, 'err');
    } finally {
      $('speakBtn').disabled = false;
    }
  }

  function downsample(float32, inRate, outRate) {
    if (inRate === outRate) return float32;
    const ratio = inRate / outRate;
    const outLen = Math.max(1, Math.floor(float32.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = i * ratio;
      const i0 = Math.floor(idx);
      const i1 = Math.min(float32.length - 1, i0 + 1);
      const frac = idx - i0;
      out[i] = float32[i0] * (1 - frac) + float32[i1] * frac;
    }
    return out;
  }

  function encodeWavPcm16(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Uint8Array(buffer);
  }

  function mergeChunks(chunks, total) {
    const out = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  async function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('listenMsg').textContent = 'Browser tidak mengizinkan mikrofon di halaman HTTP non-localhost. Buka lewat localhost atau HTTPS.';
      return;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    await ctx.resume();
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    let total = 0;
    proc.onaudioprocess = (ev) => {
      const data = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(data.length);
      copy.set(data);
      chunks.push(copy);
      total += copy.length;
    };
    source.connect(proc);
    proc.connect(ctx.destination);
    const rec = { stream, ctx, source, proc, chunks, total, startedAt: Date.now() };
    recording = rec;
    const autoStop = setTimeout(() => { if (recording === rec) stopRecording(true); }, 20000);
    rec.autoStop = autoStop;
    $('listenBtn').textContent = 'Stop';
    $('listenBtn').className = 'danger';
    $('listenMsg').textContent = 'Merekam… tekan Stop untuk mengirim.';
  }

  async function stopRecording(auto) {
    const rec = recording;
    if (!rec) return;
    recording = null;
    clearTimeout(rec.autoStop);
    try { rec.proc.disconnect(); } catch {}
    try { rec.source.disconnect(); } catch {}
    try { rec.stream.getTracks().forEach((t) => t.stop()); } catch {}
    const rate = rec.ctx.sampleRate;
    try { await rec.ctx.close(); } catch {}
    $('listenBtn').textContent = 'Rekam';
    $('listenBtn').className = 'ghost';
    if (rec.total < rate * 0.25) {
      $('listenMsg').textContent = 'Rekaman terlalu pendek.';
      return;
    }
    const merged = mergeChunks(rec.chunks, rec.total);
    const pcm16k = downsample(merged, rate, 16000);
    const wav = encodeWavPcm16(pcm16k, 16000);
    $('listenMsg').textContent = 'Mengirim ' + wav.length + ' byte audio…';
    log('Mic: ' + (rec.total / rate).toFixed(1) + ' dtk → 16k WAV ' + wav.length + ' byte' + (auto ? ' (auto-stop)' : ''));
    try {
      const res = await api('/api/companion/listen', {
        method: 'POST',
        body: { audioBase64: bytesToBase64(wav), language: 'id', say: true },
      });
      log('STT: ' + (res.text || '(kosong)'));
      if (res.answer) log('Damar: ' + res.answer);
      $('listenMsg').textContent = res.text ? 'Terkirim.' : 'Tidak ada suara terdeteksi.';
      refresh();
    } catch (e) {
      $('listenMsg').textContent = 'Gagal kirim audio: ' + e.message;
      log('Listen gagal: ' + e.message, 'err');
    }
  }

  async function onListen() {
    if (recording) { await stopRecording(false); return; }
    try { await startRecording(); }
    catch (e) {
      $('listenMsg').textContent = 'Mic gagal: ' + (e.message || e.name);
      log('Mic gagal: ' + (e.message || e.name), 'err');
    }
  }

  $('connect').addEventListener('click', connect);
  $('token').addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
  $('forget').addEventListener('click', forget);
  $('refresh').addEventListener('click', refresh);
  $('voiceToggle').addEventListener('click', toggleVoice);
  $('sayBtn').addEventListener('click', onSay);
  $('speakBtn').addEventListener('click', onSpeak);
  $('listenBtn').addEventListener('click', onListen);
  $('clearLog').addEventListener('click', () => { $('log').innerHTML = ''; });

  if (token) {
    $('token').value = token;
    refresh().then(schedule);
  } else {
    showGate('Isi token untuk mulai.');
  }
})();

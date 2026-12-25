'use strict';
// Provider-agnostic voice TTS & STT (owner 2026-12-25):
// STT and TTS are configured separately and can each use a different provider,
// including local engines. Adapters translate the vendor protocol; adding a
// provider never requires locking voice to one vendor.
//   - 'local'    : local Supertonic TTS + local whisper.cpp STT (neutral default)
//   - 'provider' : selected provider/adapters only; failure is an honest error
//   - 'auto'     : provider first, automatic fallback to local with an explicit reason
//
// Adapters:
//   - openai-compatible : POST {base}/audio/speech and /audio/transcriptions (Bearer key)
//   - elevenlabs         : POST {base}/v1/text-to-speech/{voice}?output_format=pcm_16000
//                            (PCM16 16 kHz wrapped to WAV) and /v1/speech-to-text (xi-api-key)
// ElevenLabs is the first non-OpenAI adapter shipped as an example, not a required vendor.
// API keys only live in Core's memory / the existing DPAPI key store (or env for tests);
// no function here returns, logs or embeds a key in an error message.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VOICE_MODES = Object.freeze(['local', 'provider', 'auto']);

const ADAPTERS = Object.freeze({
  'openai-compatible': Object.freeze({
    id: 'openai-compatible',
    label: 'OpenAI-compatible',
    defaultBaseUrl: null,
    ttsPath: '/audio/speech',
    sttPath: '/audio/transcriptions',
    authHeader: 'authorization',
    authScheme: 'Bearer',
    defaultTtsModel: 'tts-1',
    defaultSttModel: 'whisper-1',
    defaultVoice: 'alloy',
  }),
  'elevenlabs': Object.freeze({
    id: 'elevenlabs',
    label: 'ElevenLabs',
    defaultBaseUrl: 'https://api.elevenlabs.io',
    ttsPath: '/v1/text-to-speech/{voice}',
    sttPath: '/v1/speech-to-text',
    authHeader: 'xi-api-key',
    authScheme: '',
    defaultTtsModel: 'eleven_multilingual_v2',
    defaultSttModel: 'scribe_v1',
    defaultVoice: '21m00Tcm4TlvDq8ikWAM',
  }),
});
const ADAPTER_IDS = Object.freeze(Object.keys(ADAPTERS));
const PRICING_UNITS = Object.freeze(['per_1k_chars', 'per_1m_chars', 'per_char', 'per_minute', 'per_hour', 'per_request']);
const PROVIDER_KEY_ID = /^[a-z0-9-]{1,40}$/;

function voiceProviderError(code, status = 502, detail = null) {
  const e = new Error(detail ? `${code}: ${detail}` : code);
  e.code = code;
  e.status = status;
  if (detail) e.detail = String(detail);
  return e;
}

function redactSecret(text, secret) {
  let out = String(text ?? '');
  if (secret) out = out.split(String(secret)).join('[redacted]');
  return out.replace(/\b(sk|xi)[-_][A-Za-z0-9_-]{8,}\b/g, '[redacted]').slice(0, 300);
}

function isLoopbackUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (!['http:', 'https:'].includes(u.protocol)) return false;
    return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname);
  } catch { return false; }
}

function inferAdapter({ adapter, id, baseUrl } = {}) {
  const hint = typeof adapter === 'string' ? adapter.trim().toLowerCase() : '';
  if (hint) return hint;
  const pid = String(id || '').toLowerCase();
  if (pid.includes('elevenlabs')) return 'elevenlabs';
  try {
    const host = new URL(String(baseUrl || '')).hostname.toLowerCase();
    if (host === 'elevenlabs.io' || host.endsWith('.elevenlabs.io')) return 'elevenlabs';
  } catch {}
  return 'openai-compatible';
}

function adapterDefaultBase(adapterId, env = process.env, adapterBaseUrls = null) {
  const fromInjected = adapterBaseUrls && typeof adapterBaseUrls === 'object' ? adapterBaseUrls[adapterId] : null;
  if (typeof fromInjected === 'string' && /^https?:\/\//i.test(fromInjected)) return fromInjected.trim();
  if (adapterId === 'elevenlabs') {
    const raw = env?.DAMAR_ELEVENLABS_BASE_URL || env?.DAMAR_VOICE_ELEVENLABS_BASE_URL || '';
    if (typeof raw === 'string' && /^https?:\/\//i.test(raw)) return raw.trim();
  }
  return ADAPTERS[adapterId]?.defaultBaseUrl || '';
}

function normalizeBaseUrl(adapterId, baseUrl) {
  let base = String(baseUrl || '').trim().replace(/\/+$/, '');
  // ElevenLabs users often paste the API root ending in /v1; the adapter adds /v1 itself.
  if (adapterId === 'elevenlabs') base = base.replace(/\/v1$/i, '');
  return base;
}

function envKeyFor(providerId, env = process.env) {
  const id = String(providerId || '').trim().toLowerCase();
  if (!id) return null;
  const name = 'DAMAR_PROVIDER_' + id.toUpperCase().replace(/[^A-Z0-9]+/g, '_') + '_API_KEY';
  const v = env?.[name];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function providerModelFor(adapterId, service, model) {
  const adapter = ADAPTERS[adapterId] || ADAPTERS['openai-compatible'];
  const fallback = service === 'stt' ? adapter.defaultSttModel : adapter.defaultTtsModel;
  const m = typeof model === 'string' ? model.trim() : '';
  if (!m) return fallback;
  // Neutral/legacy defaults belong to OpenAI-compatible; translate them when another adapter is selected.
  if (adapterId !== 'openai-compatible' && (m === 'tts-1' || m === 'whisper-1')) return fallback;
  return m;
}

function providerVoiceFor(adapterId, voice) {
  const adapter = ADAPTERS[adapterId] || ADAPTERS['openai-compatible'];
  const v = typeof voice === 'string' ? voice.trim() : '';
  if (!v) return adapter.defaultVoice;
  // Neutral placeholder inherited from the OpenAI-compatible defaults must
  // not be sent to another provider (e.g. ElevenLabs voice IDs).
  if (adapterId !== 'openai-compatible' && v === 'alloy') return adapter.defaultVoice;
  return v;
}

function wavFromPcm16(pcm, sampleRate = 16000, channels = 1, bitsPerSample = 16) {
  const data = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm || []);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
  header.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function findRegistryProvider(registry, providerId) {
  if (!registry || typeof registry.list !== 'function') return null;
  let list;
  try { list = registry.list(); } catch { return null; }
  const live = (list?.providers || []).filter(p => p && p.kind === 'live' && !p.virtual && p.configured !== false && p.baseUrl);
  if (!live.length) return null;
  if (providerId) {
    const hit = live.find(p => p.id === providerId);
    return hit ? { chosen: hit, active: list.active, list } : null;
  }
  const active = list.active ? live.find(p => p.id === list.active) : null;
  return { chosen: active || live[0], active: list.active, list };
}

function registryTarget(registry, id, model) {
  if (!registry || typeof registry.target !== 'function') return null;
  try { return registry.target(id, model); } catch { return null; }
}

function keyFromSources({ registry, id, model, keyStore, env }) {
  const t = registryTarget(registry, id, model);
  if (typeof t?.apiKey === 'string' && t.apiKey) return { apiKey: t.apiKey, source: 'registry' };
  try {
    if (typeof registry?.keySecret === 'function') {
      const k = registry.keySecret(id, 'primary');
      if (typeof k === 'string' && k) return { apiKey: k, source: 'registry' };
    }
  } catch {}
  if (keyStore && typeof keyStore.load === 'function') {
    try { const k = keyStore.load(id); if (typeof k === 'string' && k.trim()) return { apiKey: k, source: 'key-store' }; } catch {}
  }
  const e = envKeyFor(id, env);
  if (e) return { apiKey: e, source: 'env' };
  return { apiKey: null, source: null };
}

function finishTarget({ id, adapter, baseUrl, apiKey, keySource, label = null, source = 'registry' }) {
  const adapterId = inferAdapter({ adapter, id, baseUrl });
  const normalizedBase = normalizeBaseUrl(adapterId, baseUrl);
  let configured = true, reason = null;
  if (!normalizedBase) { configured = false; reason = 'VOICE_PROVIDER_UNAVAILABLE'; }
  else if (!apiKey && !isLoopbackUrl(normalizedBase)) { configured = false; reason = 'VOICE_PROVIDER_NOT_CONFIGURED'; }
  return {
    id,
    label: label || id,
    adapter: adapterId,
    baseUrl: normalizedBase,
    apiKey: apiKey || null,
    keySource: apiKey ? keySource : (isLoopbackUrl(normalizedBase) ? 'loopback' : null),
    configured,
    reason,
    source,
  };
}

// Resolves the target for a service. Backward compatible with the original
// (registry, cfg) signature: flat legacy fields still work, and cfg.tts/cfg.stt
// (or options.service) select per-service overrides.
function resolveVoiceProviderTarget(registry, cfg = {}, options = {}) {
  const service = options.service === 'stt' ? 'stt' : 'tts';
  const keyStore = options.keyStore || null;
  const env = options.env || process.env;
  const adapterBaseUrls = options.adapterBaseUrls || null;
  const serviceCfg = cfg && typeof cfg[service] === 'object' && !Array.isArray(cfg[service]) ? cfg[service] : {};
  const pickString = (...vals) => vals.find(v => typeof v === 'string' && v.trim()) || '';
  const providerId = pickString(serviceCfg.providerId, cfg.providerId);
  const adapterHint = pickString(serviceCfg.adapter, cfg.adapter).toLowerCase();
  const modelDefault = service === 'stt' ? 'whisper-1' : 'tts-1';

  const found = findRegistryProvider(registry, providerId);
  if (found) {
    const chosen = found.chosen;
    const t = registryTarget(registry, chosen.id, chosen.model || modelDefault);
    const baseUrl = (t && t.baseUrl) || chosen.baseUrl;
    const adapter = inferAdapter({ adapter: adapterHint || chosen.adapter, id: chosen.id, baseUrl });
    if (!ADAPTERS[adapter]) return finishTarget({ id: chosen.id, adapter, baseUrl, apiKey: null, keySource: null, label: chosen.label, source: 'registry' });
    const { apiKey, source: keySource } = keyFromSources({ registry, id: chosen.id, model: chosen.model || modelDefault, keyStore, env });
    return finishTarget({ id: chosen.id, adapter, baseUrl, apiKey, keySource, label: chosen.label, source: 'registry' });
  }

  // Adapter-registry target (e.g. ElevenLabs default base). Works without a chat
  // connection entry; the key still comes only from the DPAPI key store or env.
  if (!providerId) {
    if (adapterHint && ADAPTERS[adapterHint]?.defaultBaseUrl) {
      const base = adapterDefaultBase(adapterHint, env, adapterBaseUrls);
      const keyId = adapterHint;
      let stored = null;
      try { stored = keyStore?.load ? keyStore.load(keyId) : null; } catch {}
      const apiKey = stored || envKeyFor(keyId, env);
      const source = stored ? 'key-store' : (apiKey ? 'env' : null);
      return finishTarget({ id: keyId, adapter: adapterHint, baseUrl: base, apiKey, keySource: source, label: ADAPTERS[adapterHint].label, source: 'adapter' });
    }
    return null;
  }

  const syntheticAdapter = ADAPTERS[providerId] ? providerId
    : (adapterHint && ADAPTERS[adapterHint]?.defaultBaseUrl ? adapterHint : null);
  if (syntheticAdapter) {
    const base = adapterDefaultBase(syntheticAdapter, env, adapterBaseUrls);
    let stored = null;
    try { stored = keyStore?.load ? keyStore.load(providerId) : null; } catch {}
    const apiKey = stored || envKeyFor(providerId, env);
    const source = stored ? 'key-store' : (apiKey ? 'env' : null);
    return finishTarget({ id: providerId, adapter: syntheticAdapter, baseUrl: base, apiKey, keySource: source, label: ADAPTERS[syntheticAdapter].label, source: 'adapter' });
  }
  return null;
}

function effectiveServiceConfig(cfg = {}, service = 'tts', overrides = {}) {
  const kind = service === 'stt' ? 'stt' : 'tts';
  const nested = cfg && typeof cfg[kind] === 'object' && !Array.isArray(cfg[kind]) ? cfg[kind] : {};
  const ov = overrides && typeof overrides === 'object' ? overrides : {};
  const pick = (...vals) => vals.find(v => typeof v === 'string' && v.length > 0) || '';
  const rawMode = pick(ov.mode, nested.mode, cfg.mode) || 'local';
  const mode = VOICE_MODES.includes(rawMode) ? rawMode : 'local';
  const explicitFallback = ov.fallback !== undefined ? ov.fallback : nested.fallback;
  const fallback = mode === 'auto' ? explicitFallback !== false : explicitFallback === true;
  return {
    service: kind,
    mode,
    providerId: pick(ov.providerId, nested.providerId, cfg.providerId),
    adapter: pick(ov.adapter, nested.adapter, cfg.adapter).toLowerCase(),
    model: pick(ov.model, nested.model, kind === 'tts' ? cfg.providerTtsModel : cfg.providerSttModel, kind === 'stt' ? 'whisper-1' : 'tts-1'),
    voice: pick(ov.voice, nested.voice, kind === 'tts' ? cfg.providerTtsVoice : '', kind === 'tts' ? 'alloy' : ''),
    language: pick(ov.language, nested.language, kind === 'stt' ? 'id' : ''),
    fallback,
  };
}

function canonicalOverrides(service, opts = {}) {
  const kind = service === 'stt' ? 'stt' : 'tts';
  const o = {};
  for (const k of ['mode', 'providerId', 'adapter', 'language', 'fallback']) if (opts?.[k] !== undefined) o[k] = opts[k];
  const nested = opts?.[kind] && typeof opts[kind] === 'object' ? opts[kind] : {};
  for (const k of ['mode', 'providerId', 'adapter', 'language', 'fallback']) if (o[k] === undefined && nested[k] !== undefined) o[k] = nested[k];
  const model = opts.providerTtsModel !== undefined && kind === 'tts' ? opts.providerTtsModel
    : opts.providerSttModel !== undefined && kind === 'stt' ? opts.providerSttModel
    : opts.model !== undefined ? opts.model : nested.model;
  if (model !== undefined) o.model = model;
  // `opts.voice` is the local Supertonic preset on synthesis calls; provider voice is explicit.
  const voice = kind === 'tts' ? (opts.providerTtsVoice !== undefined ? opts.providerTtsVoice : (opts.ttsVoice !== undefined ? opts.ttsVoice : nested.voice)) : nested.voice;
  if (voice !== undefined) o.voice = voice;
  return o;
}

function requestSignal(signal, timeoutMs) {
  const timeout = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
    ? AbortSignal.timeout(timeoutMs) : null;
  if (signal && timeout && typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([signal, timeout]), external: signal, timeout };
  }
  if (signal) return { signal, external: signal, timeout: null };
  return { signal: timeout || undefined, external: null, timeout };
}

function fetchError(err, ext, secret) {
  if (ext.external?.aborted) return voiceProviderError('VOICE_PROVIDER_ABORTED', 499);
  if (err?.name === 'TimeoutError' || ext.timeout?.aborted) return voiceProviderError('VOICE_PROVIDER_TIMEOUT', 504);
  return voiceProviderError('VOICE_PROVIDER_UNREACHABLE', 502, redactSecret(err?.message || '', secret));
}

async function readResponseAudio(res) {
  if (typeof res.arrayBuffer === 'function') return Buffer.from(await res.arrayBuffer());
  if (typeof res.buffer === 'function') return Buffer.from(await res.buffer());
  if (typeof res.text === 'function') return Buffer.from(await res.text(), 'binary');
  return Buffer.alloc(0);
}

async function readResponseJson(res) {
  try {
    if (typeof res.json === 'function') return await res.json();
    if (typeof res.text === 'function') return JSON.parse(await res.text());
  } catch {}
  return null;
}

async function synthesizeViaProvider({ target, text, model = 'tts-1', voice = 'alloy', language = '', fetchImpl = globalThis.fetch, timeoutMs = 20000, signal = null } = {}) {
  if (!target || !target.baseUrl) throw voiceProviderError('VOICE_PROVIDER_UNAVAILABLE', 503);
  if (target.configured === false) throw voiceProviderError(target.reason || 'VOICE_PROVIDER_NOT_CONFIGURED', 503);
  const adapterId = inferAdapter(target);
  if (!ADAPTERS[adapterId]) throw voiceProviderError('VOICE_PROVIDER_ADAPTER_UNKNOWN', 400, adapterId);
  const t0 = Date.now();
  const ext = requestSignal(signal, timeoutMs);
  const effModel = providerModelFor(adapterId, 'tts', model);
  const effVoice = providerVoiceFor(adapterId, voice);
  let res;
  if (adapterId === 'elevenlabs') {
    const base = normalizeBaseUrl(adapterId, target.baseUrl);
    const url = `${base}/v1/text-to-speech/${encodeURIComponent(effVoice)}?output_format=pcm_16000`;
    const headers = {
      'content-type': 'application/json',
      accept: 'audio/pcm, audio/wav, application/octet-stream',
      ...(target.apiKey ? { 'xi-api-key': target.apiKey } : {}),
    };
    const payload = { text: String(text || ''), model_id: effModel };
    if (language && language !== 'auto') payload.language_code = language;
    try {
      res = await fetchImpl(url, { method: 'POST', headers, signal: ext.signal, body: JSON.stringify(payload) });
    } catch (err) {
      throw fetchError(err, ext, target.apiKey);
    }
    if (!res.ok) {
      const detail = redactSecret(await res.text?.().catch(() => ''), target.apiKey);
      throw voiceProviderError('VOICE_PROVIDER_TTS_HTTP_' + res.status, 502, detail.slice(0, 140));
    }
    const raw = await readResponseAudio(res);
    if (!raw.length) throw voiceProviderError('VOICE_PROVIDER_EMPTY_AUDIO', 502);
    const audio = raw.length >= 4 && raw.slice(0, 4).toString('ascii') === 'RIFF' ? raw : wavFromPcm16(raw, 16000);
    return {
      audio, engine: 'provider:' + target.id, providerId: target.id, adapter: adapterId,
      model: effModel, voice: effVoice, language: language || null, ms: Date.now() - t0, fxMs: 0,
    };
  }
  const base = normalizeBaseUrl(adapterId, target.baseUrl);
  const url = base + '/audio/speech';
  const headers = {
    'content-type': 'application/json',
    accept: 'audio/wav, audio/mpeg, application/octet-stream',
    ...(target.apiKey ? { authorization: 'Bearer ' + target.apiKey } : {}),
  };
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      signal: ext.signal,
      body: JSON.stringify({ model: effModel, input: String(text || ''), voice: effVoice, response_format: 'wav' }),
    });
  } catch (err) {
    throw fetchError(err, ext, target.apiKey);
  }
  if (!res.ok) {
    const detail = redactSecret(await res.text?.().catch(() => ''), target.apiKey);
    throw voiceProviderError('VOICE_PROVIDER_TTS_HTTP_' + res.status, 502, detail.slice(0, 140));
  }
  const audio = await readResponseAudio(res);
  if (!audio.length) throw voiceProviderError('VOICE_PROVIDER_EMPTY_AUDIO', 502);
  return {
    audio, engine: 'provider:' + target.id, providerId: target.id, adapter: adapterId,
    model: effModel, voice: effVoice, language: language || null, ms: Date.now() - t0, fxMs: 0,
  };
}

// Kept for callers/tests of the original helper: builds a multipart WAV body.
function buildMultipartWav({ wavBuffer, model, language, fields = null }) {
  const boundary = '----DamarVoiceBoundary' + crypto.randomBytes(8).toString('hex');
  const parts = [];
  const pushField = (name, value) => {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'));
  };
  if (Array.isArray(fields)) {
    for (const [name, value] of fields) if (value !== undefined && value !== null && value !== '') pushField(name, value);
  } else {
    pushField('model', model || 'whisper-1');
    if (language && language !== 'auto') pushField('language', language);
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`, 'utf8'));
  parts.push(wavBuffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return { boundary, body: Buffer.concat(parts) };
}

async function transcribeViaProvider({ target, wavBuffer, model = 'whisper-1', language = 'id', fetchImpl = globalThis.fetch, timeoutMs = 30000, signal = null } = {}) {
  if (!target || !target.baseUrl) throw voiceProviderError('VOICE_PROVIDER_UNAVAILABLE', 503);
  if (target.configured === false) throw voiceProviderError(target.reason || 'VOICE_PROVIDER_NOT_CONFIGURED', 503);
  const adapterId = inferAdapter(target);
  if (!ADAPTERS[adapterId]) throw voiceProviderError('VOICE_PROVIDER_ADAPTER_UNKNOWN', 400, adapterId);
  const t0 = Date.now();
  const ext = requestSignal(signal, timeoutMs);
  const effModel = providerModelFor(adapterId, 'stt', model);
  const base = normalizeBaseUrl(adapterId, target.baseUrl);
  let res, url;
  if (adapterId === 'elevenlabs') {
    url = base + '/v1/speech-to-text';
    const fields = [['model_id', effModel]];
    if (language && language !== 'auto') fields.push(['language_code', language]);
    const { boundary, body } = buildMultipartWav({ wavBuffer, fields });
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'multipart/form-data; boundary=' + boundary,
          accept: 'application/json',
          ...(target.apiKey ? { 'xi-api-key': target.apiKey } : {}),
        },
        signal: ext.signal,
        body,
      });
    } catch (err) {
      throw fetchError(err, ext, target.apiKey);
    }
  } else {
    url = base + '/audio/transcriptions';
    const { boundary, body } = buildMultipartWav({ wavBuffer, model: effModel, language });
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'multipart/form-data; boundary=' + boundary,
          accept: 'application/json',
          ...(target.apiKey ? { authorization: 'Bearer ' + target.apiKey } : {}),
        },
        signal: ext.signal,
        body,
      });
    } catch (err) {
      throw fetchError(err, ext, target.apiKey);
    }
  }
  if (!res.ok) {
    const detail = redactSecret(await res.text?.().catch(() => ''), target.apiKey);
    throw voiceProviderError('VOICE_PROVIDER_STT_HTTP_' + res.status, 502, detail.slice(0, 140));
  }
  const data = await readResponseJson(res);
  const text = String(data?.text ?? data?.transcript ?? '').trim();
  return {
    text, engine: 'provider:' + target.id, providerId: target.id, adapter: adapterId,
    model: effModel, language: language || 'auto', sttMs: Date.now() - t0, totalMs: Date.now() - t0,
  };
}

// ---------- Pricing (never invented) ----------

function defaultPricing() {
  return { known: false, amount: null, currency: null, unit: null, rate: null, label: 'Tidak diketahui', reason: 'VOICE_PRICING_UNKNOWN' };
}

function findPricingEntry(pricing, { providerId, adapter, service }) {
  if (!pricing || typeof pricing !== 'object') return null;
  const valid = c => !!c && typeof c === 'object' && PRICING_UNITS.includes(c.unit)
    && Number.isFinite(Number(c.amount)) && Number(c.amount) >= 0;
  const candidates = [];
  if (pricing.providers && providerId) candidates.push(pricing.providers[providerId]?.[service]);
  if (pricing.adapters && adapter) candidates.push(pricing.adapters[adapter]?.[service]);
  if (pricing[service] && providerId) candidates.push(pricing[service][providerId]);
  if (providerId && pricing[providerId] && typeof pricing[providerId] === 'object') candidates.push(pricing[providerId][service]);
  for (const c of candidates) if (valid(c)) return c;
  if (valid(pricing[service])) return pricing[service];
  return null;
}

function estimateVoiceCost({ pricing, providerId, adapter, service = 'tts', chars = 0, audioMs = 0, requests = 1 } = {}) {
  const entry = findPricingEntry(pricing, { providerId, adapter, service });
  if (!entry) return defaultPricing();
  const nChars = Math.max(0, Number(chars) || 0);
  const ms = Math.max(0, Number(audioMs) || 0);
  const reqs = Math.max(1, Number(requests) || 1);
  let units = 0;
  switch (entry.unit) {
    case 'per_1k_chars': units = nChars / 1000; break;
    case 'per_1m_chars': units = nChars / 1000000; break;
    case 'per_char': units = nChars; break;
    case 'per_minute': units = ms / 60000; break;
    case 'per_hour': units = ms / 3600000; break;
    case 'per_request': units = reqs; break;
    default: return defaultPricing();
  }
  const rate = Number(entry.amount);
  const amount = Math.round(rate * units * 1e6) / 1e6;
  const currency = typeof entry.currency === 'string' && entry.currency ? entry.currency : 'USD';
  return { known: true, amount, currency, unit: entry.unit, rate, label: `${currency} ${amount}`, reason: null };
}

function loadVoicePricing(env = process.env) {
  const file = env?.DAMAR_VOICE_PRICING_FILE
    || path.join(__dirname, '..', '..', '..', '..', 'configs', 'voice-pricing.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch { return null; }
}

// ---------- Registry / key status (never returns plaintext keys) ----------

function validVoiceProviderId(id) { return typeof id === 'string' && PROVIDER_KEY_ID.test(id); }

function voiceKeyStatus({ keyStore = null, env = process.env, providerId } = {}) {
  if (!validVoiceProviderId(providerId)) throw voiceProviderError('VOICE_PROVIDER_ID_INVALID', 400);
  if (keyStore?.has?.(providerId)) return { providerId, configured: true, source: 'key-store' };
  if (envKeyFor(providerId, env)) return { providerId, configured: true, source: 'env' };
  return { providerId, configured: false, source: null };
}

function saveVoiceKey({ keyStore, providerId, apiKey } = {}) {
  if (!validVoiceProviderId(providerId)) throw voiceProviderError('VOICE_PROVIDER_ID_INVALID', 400);
  if (!keyStore || typeof keyStore.save !== 'function') throw voiceProviderError('KEY_STORE_UNAVAILABLE', 503);
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key || key.length > 512 || /[\s\x00-\x1f\x7f]/.test(key)) throw voiceProviderError('INVALID_API_KEY_FORMAT', 400);
  keyStore.save(providerId, key);
  return { providerId, configured: true, source: 'key-store' };
}

function deleteVoiceKey({ keyStore, providerId } = {}) {
  if (!validVoiceProviderId(providerId)) throw voiceProviderError('VOICE_PROVIDER_ID_INVALID', 400);
  if (!keyStore || typeof keyStore.forget !== 'function') throw voiceProviderError('KEY_STORE_UNAVAILABLE', 503);
  keyStore.forget(providerId);
  return { providerId, configured: false, source: null };
}

function listVoiceProviders({ registry = null, keyStore = null, env = process.env, adapterBaseUrls = null, pricing = null, settings = null } = {}) {
  const adapters = ADAPTER_IDS.map(id => {
    const a = ADAPTERS[id];
    return {
      id, label: a.label,
      defaultBaseUrl: adapterDefaultBase(id, env, adapterBaseUrls) || null,
      defaultTtsModel: a.defaultTtsModel,
      defaultSttModel: a.defaultSttModel,
      defaultVoice: a.defaultVoice,
      endpoints: { tts: a.ttsPath, stt: a.sttPath },
      auth: { header: a.authHeader, scheme: a.authScheme },
      capabilities: { tts: true, stt: true },
      supportsStt: true, supportsTts: true,
    };
  });
  const providers = [];
  const seen = new Set();
  let registryList = null;
  try { registryList = registry?.list?.() || null; } catch {}
  for (const p of (registryList?.providers || [])) {
    if (!p || p.kind !== 'live' || p.virtual) continue;
    const id = String(p.id || '');
    if (!id) continue;
    seen.add(id);
    const adapter = inferAdapter({ adapter: p.adapter, id, baseUrl: p.baseUrl });
    const keyStored = !!keyStore?.has?.(id);
    const hasKey = keyStored || !!envKeyFor(id, env) || !!p.hasKey;
    const configured = !!p.baseUrl && (hasKey || isLoopbackUrl(p.baseUrl));
    providers.push({
      id, label: p.label || id, source: 'registry', kind: p.kind, adapter,
      baseUrl: p.baseUrl || null, hasKey, keyStored, configured,
      reason: configured ? null : (!p.baseUrl ? 'VOICE_PROVIDER_UNAVAILABLE' : 'VOICE_PROVIDER_NOT_CONFIGURED'),
      capabilities: { tts: true, stt: true }, supportsStt: true, supportsTts: true,
    });
  }
  for (const id of ADAPTER_IDS) {
    const a = ADAPTERS[id];
    if (!a.defaultBaseUrl || seen.has(id)) continue;
    const baseUrl = adapterDefaultBase(id, env, adapterBaseUrls);
    const keyStored = !!keyStore?.has?.(id);
    const hasKey = keyStored || !!envKeyFor(id, env);
    const configured = !!baseUrl && (hasKey || isLoopbackUrl(baseUrl));
    seen.add(id);
    providers.push({
      id, label: a.label, source: 'adapter', kind: 'adapter', adapter: id,
      baseUrl, hasKey, keyStored, configured,
      reason: configured ? null : 'VOICE_PROVIDER_NOT_CONFIGURED',
      capabilities: { tts: true, stt: true }, supportsStt: true, supportsTts: true,
    });
  }
  return {
    adapters,
    providers,
    defaults: {
      mode: 'local',
      tts: { mode: '', providerId: '', adapter: '', model: 'tts-1', voice: 'alloy', language: '', fallback: false },
      stt: { mode: '', providerId: '', adapter: '', model: 'whisper-1', voice: '', language: 'id', fallback: false },
    },
    current: settings ? {
      mode: settings.mode || 'local',
      tts: settings.tts || null,
      stt: settings.stt || null,
    } : null,
    pricing: { configured: !!pricing, units: PRICING_UNITS.slice() },
  };
}

// ---------- Router ----------

const TEST_TTS_TEXT = 'Tes koneksi suara Damar.';
const TEST_STT_AUDIO_MS = 100;

function tinyTestWav() {
  return wavFromPcm16(Buffer.alloc(16000 * 2 * (TEST_STT_AUDIO_MS / 1000)), 16000);
}

function createVoiceRouter({
  localTts, localStt, registry, getSettings,
  fetchImpl = globalThis.fetch, computeEnvelope = null,
  keyStore = null, env = process.env, adapterBaseUrls = null,
  pricing = undefined, pricingFile = null,
} = {}) {
  const readCfg = () => (typeof getSettings === 'function' ? (getSettings() || {}) : {});
  const readPricing = () => {
    if (typeof pricing === 'function') { try { return pricing(); } catch { return null; } }
    if (pricing !== undefined) return pricing;
    if (pricingFile) {
      try { return JSON.parse(fs.readFileSync(pricingFile, 'utf8')); } catch {}
    }
    return loadVoicePricing(env);
  };
  const resolveTargetFor = (cfg, service, effective) => {
    const svcCfg = cfg && typeof cfg[service] === 'object' && !Array.isArray(cfg[service]) ? cfg[service] : {};
    return resolveVoiceProviderTarget(registry, {
      ...cfg,
      providerId: effective.providerId || cfg.providerId || '',
      adapter: effective.adapter || cfg.adapter || '',
      [service]: { ...svcCfg, providerId: effective.providerId, adapter: effective.adapter },
    }, { service, keyStore, env, adapterBaseUrls });
  };
  const targetReason = target => (!target ? 'VOICE_PROVIDER_UNAVAILABLE' : (target.configured === false ? (target.reason || 'VOICE_PROVIDER_NOT_CONFIGURED') : null));

  const tts = {
    status() {
      const cfg = readCfg();
      const eff = effectiveServiceConfig(cfg, 'tts');
      const target = resolveTargetFor(cfg, 'tts', eff);
      const local = localTts?.status ? localTts.status() : { engine: 'supertonic-3' };
      const providerReady = !!target && target.configured !== false;
      return {
        ...local,
        mode: eff.mode,
        adapter: target?.adapter || eff.adapter || null,
        providerId: target?.id || null,
        providerReady,
        model: providerModelFor(target?.adapter || eff.adapter || 'openai-compatible', 'tts', eff.model),
        voice: providerVoiceFor(target?.adapter || eff.adapter || 'openai-compatible', eff.voice),
        language: eff.language || null,
        fallback: eff.fallback,
        ready: eff.mode === 'provider' ? providerReady : eff.mode === 'auto' ? (providerReady || local.ready !== false) : local.ready !== false,
      };
    },
    async synthesize(text, opts = {}) {
      const cfg = readCfg();
      const eff = effectiveServiceConfig(cfg, 'tts', canonicalOverrides('tts', opts));
      if (eff.mode === 'local') {
        const r = await localTts.synthesize(text, opts);
        return { ...r, mode: 'local', source: 'local' };
      }
      const target = resolveTargetFor(cfg, 'tts', eff);
      const reason = targetReason(target);
      if (reason) {
        if (eff.fallback) {
          const r = await localTts.synthesize(text, opts);
          return { ...r, mode: eff.mode, source: 'local', fallbackFrom: 'provider', fallbackReason: reason };
        }
        throw voiceProviderError(reason, 503);
      }
      try {
        const out = await synthesizeViaProvider({
          target, text,
          model: eff.model,
          voice: eff.voice,
          language: eff.language,
          fetchImpl,
          signal: opts.signal || null,
        });
        let envVal = null;
        if (typeof computeEnvelope === 'function') { try { envVal = computeEnvelope(out.audio, { frameMs: 40 }); } catch {} }
        return {
          wavBase64: out.audio.toString('base64'),
          voice: out.voice,
          model: out.model,
          engine: out.engine,
          adapter: out.adapter,
          providerId: out.providerId,
          language: out.language || eff.language || null,
          mode: eff.mode,
          source: 'provider',
          synthMs: out.ms,
          fxMs: 0,
          durationMs: envVal ? Math.round(envVal.durationMs) : null,
          envelope: envVal ? { frameMs: envVal.frameMs, frames: envVal.frames } : null,
        };
      } catch (err) {
        if (err?.code === 'VOICE_PROVIDER_ABORTED') throw err;
        if (eff.fallback) {
          const r = await localTts.synthesize(text, opts);
          return { ...r, mode: eff.mode, source: 'local', fallbackFrom: 'provider', fallbackReason: err.code || err.message };
        }
        throw err;
      }
    },
  };

  const stt = {
    status() {
      const cfg = readCfg();
      const eff = effectiveServiceConfig(cfg, 'stt');
      const local = localStt?.status ? localStt.status() : { engine: 'whisper.cpp', ready: false };
      const target = resolveTargetFor(cfg, 'stt', eff);
      const providerReady = !!target && target.configured !== false;
      return {
        ...local,
        mode: eff.mode,
        adapter: target?.adapter || eff.adapter || null,
        providerReady,
        providerId: target?.id || null,
        model: providerModelFor(target?.adapter || eff.adapter || 'openai-compatible', 'stt', eff.model),
        language: eff.language || null,
        fallback: eff.fallback,
        ready: eff.mode === 'provider' ? providerReady : eff.mode === 'auto' ? (providerReady || local.ready) : local.ready,
      };
    },
    async transcribe(input = {}) {
      const cfg = readCfg();
      const eff = effectiveServiceConfig(cfg, 'stt', canonicalOverrides('stt', input));
      if (eff.mode === 'local') {
        const r = await localStt.transcribe(input);
        return { ...r, mode: 'local', source: 'local' };
      }
      const target = resolveTargetFor(cfg, 'stt', eff);
      const reason = targetReason(target);
      if (reason) {
        if (eff.fallback) {
          const r = await localStt.transcribe(input);
          return { ...r, mode: eff.mode, source: 'local', fallbackFrom: 'provider', fallbackReason: reason };
        }
        throw voiceProviderError(reason, 503);
      }
      const b64 = typeof input.wavBase64 === 'string' ? input.wavBase64 : '';
      if (!b64) throw voiceProviderError('VOICE_AUDIO_INVALID', 400);
      const wavBuffer = Buffer.from(b64, 'base64');
      try {
        const out = await transcribeViaProvider({
          target,
          wavBuffer,
          model: eff.model,
          language: eff.language || 'id',
          fetchImpl,
          signal: input.signal || null,
        });
        return { ...out, mode: eff.mode, source: 'provider' };
      } catch (err) {
        if (err?.code === 'VOICE_PROVIDER_ABORTED') throw err;
        if (eff.fallback) {
          const r = await localStt.transcribe(input);
          return { ...r, mode: eff.mode, source: 'local', fallbackFrom: 'provider', fallbackReason: err.code || err.message };
        }
        throw err;
      }
    },
  };

  async function testConnection(service = 'tts', overrides = {}) {
    if (!['tts', 'stt'].includes(service)) throw voiceProviderError('VOICE_SERVICE_INVALID', 400);
    const cfg = readCfg();
    const eff = effectiveServiceConfig(cfg, service, canonicalOverrides(service, overrides));
    const target = resolveTargetFor(cfg, service, eff);
    const adapterId = target?.adapter || eff.adapter || 'openai-compatible';
    const model = providerModelFor(adapterId, service, eff.model);
    const voice = service === 'tts' ? providerVoiceFor(adapterId, eff.voice) : null;
    const language = service === 'stt' ? (eff.language || 'id') : (eff.language || null);
    const baseResult = {
      service,
      providerId: target?.id || eff.providerId || null,
      adapter: ADAPTERS[adapterId] ? adapterId : adapterId || null,
      model,
      voice,
      language,
      mode: eff.mode,
    };
    const reason = targetReason(target);
    if (reason) {
      return {
        ...baseResult,
        ok: false,
        status: 'not_configured',
        error: reason,
        detail: null,
        latencyMs: null,
        networkCalled: false,
        cost: defaultPricing(),
        at: new Date().toISOString(),
      };
    }
    const t0 = Date.now();
    try {
      if (service === 'tts') {
        const out = await synthesizeViaProvider({
          target, text: TEST_TTS_TEXT, model, voice, language: language || '', fetchImpl,
        });
        const latencyMs = Date.now() - t0;
        return {
          ...baseResult, model: out.model, voice: out.voice, language: out.language || language,
          ok: true, status: 'ok', error: null, detail: null,
          latencyMs, networkCalled: true, audioBytes: out.audio.length,
          cost: estimateVoiceCost({ pricing: readPricing(), providerId: out.providerId, adapter: out.adapter, service: 'tts', chars: TEST_TTS_TEXT.length }),
          at: new Date().toISOString(),
        };
      }
      const wav = tinyTestWav();
      const out = await transcribeViaProvider({
        target, wavBuffer: wav, model, language, fetchImpl,
      });
      const latencyMs = Date.now() - t0;
      return {
        ...baseResult, model: out.model, language: out.language,
        ok: true, status: 'ok', error: null, detail: null,
        latencyMs, networkCalled: true, audioMs: TEST_STT_AUDIO_MS,
        cost: estimateVoiceCost({ pricing: readPricing(), providerId: out.providerId, adapter: out.adapter, service: 'stt', audioMs: TEST_STT_AUDIO_MS }),
        at: new Date().toISOString(),
      };
    } catch (err) {
      return {
        ...baseResult,
        ok: false,
        status: 'error',
        error: err?.code || 'VOICE_PROVIDER_TEST_FAILED',
        detail: redactSecret(err?.detail || '', target?.apiKey),
        latencyMs: Date.now() - t0,
        networkCalled: true,
        cost: defaultPricing(),
        at: new Date().toISOString(),
      };
    }
  }

  function providers() {
    return listVoiceProviders({
      registry, keyStore, env, adapterBaseUrls, pricing: readPricing(), settings: readCfg(),
    });
  }

  return { tts, stt, testConnection, providers, pricing: readPricing };
}

module.exports = {
  VOICE_MODES,
  ADAPTERS,
  ADAPTER_IDS,
  PRICING_UNITS,
  voiceProviderError,
  inferAdapter,
  adapterDefaultBase,
  normalizeBaseUrl,
  providerModelFor,
  providerVoiceFor,
  wavFromPcm16,
  resolveVoiceProviderTarget,
  effectiveServiceConfig,
  synthesizeViaProvider,
  transcribeViaProvider,
  buildMultipartWav,
  defaultPricing,
  estimateVoiceCost,
  loadVoicePricing,
  validVoiceProviderId,
  voiceKeyStatus,
  saveVoiceKey,
  deleteVoiceKey,
  listVoiceProviders,
  createVoiceRouter,
};

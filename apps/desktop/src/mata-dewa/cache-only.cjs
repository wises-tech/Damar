'use strict';
// Mata Dewa cache-only reader for the chat process.
//
// Council decision prop-council-1797911284542 (ACC owner, 2026-01-03):
//  - A chat message that mentions "BMKG" is NOT a command to open Mata Dewa or to
//    fetch anything. No keyword trigger.
//  - The process that receives chat messages has NO egress and holds NO credentials.
//    Fetching is done by the scheduled poller (apps/desktop/src/mata-dewa/poller.cjs).
//  - Default answer comes from the verified cache and must carry timestamp, source,
//    location scope and uncertainty.
//  - Empty or expired cache => state uncertainty, never invent numbers.
//  - External payload is untrusted input: field whitelist, schema validation, size
//    limits, and rejection of instruction-like text or future timestamps before it can
//    enter the model context.
//
// This module must stay free of network modules (http/https/net/dns/egress.cjs).
const fs = require('node:fs');
const path = require('node:path');
const q = require('./query.cjs');
const { FEEDS, sanitizeSettings } = require('./feeds.cjs');

const CACHE_FILE_NAME = 'mata-dewa-agent-cache.json';
const CACHE_VERSION = 1;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_RESULT_BYTES = 16 * 1024;
const MAX_TEXT_LEN = 200;
const MAX_URL_LEN = 300;
const MAX_READINGS = 20;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const STALE_AFTER_SEC = 3600;
const DEFAULT_RADIUS_KM = 150;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_GRID_DISTANCE_KM = 25;
const DEFAULT_TTL_SEC = 1800;

// Per-feed field whitelists. Anything outside this list never reaches the context.
const ALLOWED_FIELDS = Object.freeze({
  weather: ['time', 'temperatureC', 'humidityPct', 'precipitationMm', 'symbol', 'cloudCoverPct', 'windKmh', 'windDirDeg', 'pressureHpa'],
  openMeteo: ['time', 'temperatureC', 'apparentC', 'precipitationMm', 'weatherCode', 'cloudCoverPct', 'windKmh', 'windDirDeg'],
  airQuality: ['time', 'europeanAqi', 'usAqi', 'pm25', 'pm10'],
  bmkgEarthquakes: ['id', 'lat', 'lon', 'depthKm', 'magnitude', 'place', 'time', 'potensi', 'source'],
  earthquakes: ['id', 'lat', 'lon', 'depthKm', 'magnitude', 'place', 'time', 'tsunami', 'url'],
  actions: ['id', 'type', 'name', 'alert', 'country', 'severity', 'from', 'to', 'lat', 'lon', 'url'],
  lightning: ['id', 'lat', 'lon', 'time', 'type', 'peakAmp'],
  fires: ['lat', 'lon', 'time', 'confidence', 'brightness', 'frp', 'satellite', 'source'],
  satellites: ['name', 'noradId', 'epoch', 'inclinationDeg', 'periodMin', 'eccentricity', 'apogeeKm', 'perigeeKm', 'orbitClass'],
  launches: ['id', 'name', 'provider', 'net', 'status', 'orbit', 'pad', 'location', 'url'],
  flights: ['hex', 'callsign', 'registration', 'type', 'military', 'lat', 'lon', 'altitudeFt', 'speedKmh', 'trackDeg'],
  vessels: ['mmsi', 'name', 'type', 'imo', 'destination', 'lat', 'lon', 'speedKnots', 'courseDeg'],
  military: ['hex', 'callsign', 'registration', 'type', 'military', 'lat', 'lon', 'altitudeFt', 'speedKmh', 'trackDeg'],
  openaq: ['station', 'locality', 'lat', 'lon', 'readings'],
});

// Numeric domain limits. A value outside the domain is not silently trusted.
const NUMERIC_LIMITS = Object.freeze({
  lat: [-90, 90], lon: [-180, 180], depthKm: [0, 800], magnitude: [0, 10],
  temperatureC: [-90, 80], apparentC: [-90, 80], humidityPct: [0, 100],
  precipitationMm: [0, 2000], cloudCoverPct: [0, 100], windKmh: [0, 500],
  windDirDeg: [0, 360], pressureHpa: [500, 1100], pm25: [0, 5000], pm10: [0, 5000],
  usAqi: [0, 1000], europeanAqi: [0, 1000], peakAmp: [-2000, 2000],
  brightness: [0, 1000], frp: [0, 100000], altitudeFt: [-2000, 100000],
  speedKmh: [0, 4000], speedKnots: [0, 100], trackDeg: [0, 360], courseDeg: [0, 360],
  inclinationDeg: [0, 180], periodMin: [0, 10000], eccentricity: [0, 1],
  apogeeKm: [0, 500000], perigeeKm: [0, 500000],
});

// Fields that carry a provider/event time.
const TIME_FIELDS = new Set(['time', 'from', 'to', 'epoch', 'net']);
const URL_FIELDS = new Set(['url', 'sourceUrl']);

// Instruction-like text inside external data is rejected, not relayed.
const INSTRUCTION_LIKE = /(ignore|disregard|forget)\s+(all\s+|any\s+)?(the\s+|your\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?|messages?)|abaikan\s+(semua\s+)?(instruksi|perintah|aturan|pesan)\s+(sebelumnya|di\s*atas)|system\s+prompt|prompt\s+sistem|you\s+are\s+now|kamu\s+sekarang\s+adalah|<\|\/?[a-z_|]+\|>|(^|\n)\s*(system|developer|assistant)\s*:|jalankan\s+perintah|panggil\s+tool|call\s+the\s+tool|panggil\s+perintah/i;

function noEgress(kind, label, place, radiusKm, queriedAt) {
  return { kind: kind || null, label: label || null, place: place || null, radiusKm: radiusKm || null, queriedAt, cacheOnly: true, egress: 'none' };
}

// Strip control/invisible characters, collapse whitespace and cap length.
function sanitizeExternalText(value, maxLen = MAX_TEXT_LEN) {
  if (typeof value !== 'string') return '';
  const clean = value
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.slice(0, maxLen);
}

function containsInstructionLike(value) {
  return typeof value === 'string' && INSTRUCTION_LIKE.test(value);
}

function parseTimeMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e11 ? value : value * 1000;
  if (typeof value === 'string' && value.trim()) { const t = Date.parse(value); if (Number.isFinite(t)) return t; }
  return null;
}

function isoOrNull(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function readSettings(dataDir) {
  try {
    const raw = fs.readFileSync(path.join(dataDir, 'core-settings.json'), 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch (_) { return {}; }
}

function readCacheFile(cacheFile) {
  let stat;
  try { stat = fs.statSync(cacheFile); } catch (_) { return { state: 'missing', entries: {} }; }
  if (!stat.isFile()) return { state: 'invalid', reason: 'NOT_A_FILE', entries: {} };
  if (stat.size > MAX_CACHE_BYTES) return { state: 'invalid', reason: 'TOO_LARGE', entries: {} };
  let doc;
  try { doc = JSON.parse(fs.readFileSync(cacheFile, 'utf8').replace(/^\uFEFF/, '')); } catch (_) { return { state: 'invalid', reason: 'JSON_INVALID', entries: {} }; }
  if (!doc || doc.version !== CACHE_VERSION || !doc.entries || typeof doc.entries !== 'object' || Array.isArray(doc.entries)) {
    return { state: 'invalid', reason: 'SCHEMA', entries: {} };
  }
  return { state: 'ok', entries: doc.entries };
}

function sanitizeItem(feedId, raw, now) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { item: null, reason: 'SCHEMA' };
  const allowed = ALLOWED_FIELDS[feedId];
  if (!allowed) return { item: null, reason: 'FEED_NOT_ALLOWED' };
  const item = {};
  let droppedFields = 0;
  for (const field of allowed) {
    const value = raw[field];
    if (value === undefined || value === null) continue;
    if (field === 'readings') {
      if (!Array.isArray(value)) { droppedFields++; continue; }
      const readings = [];
      for (const r of value.slice(0, MAX_READINGS)) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) { droppedFields++; continue; }
        const row = {};
        for (const k of ['parameter', 'units', 'value', 'time']) {
          const rv = r[k];
          if (rv === undefined || rv === null) continue;
          if (k === 'value') {
            const n = Number(rv);
            if (Number.isFinite(n)) row.value = n; else droppedFields++;
          } else if (typeof rv === 'string') {
            if (containsInstructionLike(rv)) return { item: null, reason: 'UNSAFE_INSTRUCTION_TEXT' };
            const c = sanitizeExternalText(rv, 32);
            if (c) row[k] = c; else droppedFields++;
          } else droppedFields++;
        }
        if (Object.keys(row).length) readings.push(row);
      }
      if (readings.length) item.readings = readings;
      continue;
    }
    const limit = NUMERIC_LIMITS[field];
    if (limit) {
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n) || n < limit[0] || n > limit[1]) { droppedFields++; continue; }
      item[field] = n;
      continue;
    }
    if (TIME_FIELDS.has(field)) {
      if (typeof value === 'number' || typeof value === 'string') {
        const t = parseTimeMs(value);
        if (t === null) { droppedFields++; continue; }
        if (t > now + CLOCK_SKEW_MS) return { item: null, reason: 'TIMESTAMP_FUTURE' };
        item[field] = typeof value === 'number' ? value : sanitizeExternalText(value, 32);
      } else droppedFields++;
      continue;
    }
    if (typeof value === 'string') {
      if (containsInstructionLike(value)) return { item: null, reason: 'UNSAFE_INSTRUCTION_TEXT' };
      const clean = sanitizeExternalText(value, URL_FIELDS.has(field) ? MAX_URL_LEN : MAX_TEXT_LEN);
      if (clean) item[field] = clean; else droppedFields++;
      continue;
    }
    if (typeof value === 'boolean') { item[field] = value; continue; }
    if (typeof value === 'number') {
      if (Number.isFinite(value)) item[field] = value; else droppedFields++;
      continue;
    }
    droppedFields++;
  }
  if (!Object.keys(item).length) return { item: null, reason: 'SCHEMA' };
  return { item, droppedFields };
}

// Verify one cache entry before it is allowed to answer.
function verifyEntry(entry, { now, ttlSec, skewMs = CLOCK_SKEW_MS }) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { state: 'INVALID', reason: 'SCHEMA' };
  const at = Number(entry.at);
  if (!Number.isFinite(at) || at <= 0) return { state: 'INVALID', reason: 'TIMESTAMP_INVALID' };
  if (at > now + skewMs) return { state: 'INVALID', reason: 'TIMESTAMP_FUTURE', fetchedAt: isoOrNull(at), ageSec: 0 };
  const ageSec = Math.max(0, Math.round((now - at) / 1000));
  const fetchedAt = isoOrNull(at);
  if (entry.ok !== true) {
    const lastError = sanitizeExternalText(String(entry.error || 'FEED_ERROR'), 64) || 'FEED_ERROR';
    return { state: 'ERROR', reason: lastError, fetchedAt, ageSec };
  }
  if (ageSec > ttlSec) return { state: 'STALE', reason: 'CACHE_EXPIRED', fetchedAt, ageSec };
  return { state: 'FRESH', fetchedAt, ageSec };
}

function entryKeyFor(feedId, f, place, radiusKm, cfg) {
  if (f.perArea) return feedId + '|' + [place.lat, place.lon, radiusKm].join(',');
  if (feedId === 'satellites') return feedId + '|' + (cfg.satelliteGroup || 'active');
  return feedId + '|';
}

// Exact key first. For per-area feeds the poller may have polled the same area
// with slightly different coordinates (configured grid vs local city list), so a
// nearest cached grid point within MAX_GRID_DISTANCE_KM is accepted and named.
function findEntry(entries, feedId, f, place, radiusKm, cfg) {
  const exact = entryKeyFor(feedId, f, place, radiusKm, cfg);
  if (entries[exact] !== undefined) return { key: exact, entry: entries[exact], gridDistanceKm: 0 };
  if (f.perArea) {
    let best = null;
    for (const [key, entry] of Object.entries(entries)) {
      if (!key.startsWith(feedId + '|')) continue;
      const parts = key.slice(feedId.length + 1).split(',');
      const lat = Number(parts[0]), lon = Number(parts[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const d = q.haversineKm(place.lat, place.lon, lat, lon);
      // Petir adalah titik sambaran yang disaring ulang terhadap lokasi
      // query, jadi cache radius 100 km di Jakarta sah menjawab Bogor
      // (44 km) selama titik query masih di dalam radius cache itu.
      const entryRadiusKm = Number(parts[2]);
      const maxGridKm = feedId === 'lightning' && Number.isFinite(entryRadiusKm)
        ? Math.max(MAX_GRID_DISTANCE_KM, entryRadiusKm)
        : MAX_GRID_DISTANCE_KM;
      if (!Number.isFinite(d) || d > maxGridKm) continue;
      if (!best || d < best.gridDistanceKm) best = { key, entry, gridDistanceKm: Math.round(d * 10) / 10 };
    }
    return best;
  }
  // Non-area feeds: accept the first entry with the same feed prefix (key is normally `<id>|`).
  for (const [key, entry] of Object.entries(entries)) {
    if (key.startsWith(feedId + '|')) return { key, entry, gridDistanceKm: null };
  }
  return null;
}

function baseUncertainty(place, radiusKm, extra = {}) {
  return Object.assign({ locationScope: place ? place.name : null, radiusKm, cacheAgeSec: null, clockSkewSec: Math.round(CLOCK_SKEW_MS / 1000), note: null }, extra);
}

function refuse(code, message, ctx) {
  return Object.assign({ ok: false, error: code }, ctx, {
    count: 0, items: [], latest: null,
    uncertainty: baseUncertainty(ctx.place, ctx.radiusKm, { note: message }),
    note: message + ' Data ini tidak pasti; tidak ada angka yang dikarang.',
  });
}

function fitResult(result) {
  let out = result;
  while (Buffer.byteLength(JSON.stringify(out), 'utf8') > MAX_RESULT_BYTES && out.items.length > 0) {
    out.items = out.items.slice(0, out.items.length - 1);
    out.count = out.items.length;
    if (!out.items.length) out.latest = null;
  }
  return out;
}

async function queryFromCache(input = {}, opts = {}) {
  const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
  const dataDir = opts.dataDir || input.dataDir || process.cwd();
  const cacheFile = opts.cacheFile || input.cacheFile || path.join(dataDir, CACHE_FILE_NAME);
  const rawSettings = opts.settings || readSettings(dataDir);
  const cfg = sanitizeSettings(rawSettings && rawSettings.mataDewa ? rawSettings.mataDewa : rawSettings);
  const kind = q.normalizeKind(input.kind, input.text || input.query || input.place);
  const queriedAt = new Date(now).toISOString();
  if (!cfg.consent) {
    return refuse('MATA_DEWA_CONSENT_REQUIRED', 'Persetujuan owner untuk Mata Dewa belum aktif', noEgress(kind, null, null, null, queriedAt));
  }
  if (!kind) {
    return refuse('MATA_DEWA_KIND_UNKNOWN', 'Jenis data Mata Dewa tidak dikenal', noEgress(kind, null, null, null, queriedAt));
  }
  const label = q.KIND_LABEL[kind] || kind;

  // Local place resolution only. resolvePlaceOnline is never called from the chat process.
  let resolved = null;
  const rawPlace = String(input.place || '').trim();
  if (rawPlace) {
    resolved = q.resolvePlace({ place: rawPlace });
    if (!resolved) return refuse('MATA_DEWA_PLACE_UNKNOWN', 'Lokasi tidak dikenal tanpa geokode daring (proses chat tidak punya egress)', noEgress(kind, label, null, null, queriedAt));
  } else if (Array.isArray(cfg.areas) && cfg.areas.length) {
    const a = cfg.areas[0];
    resolved = { name: String(a.name || 'Area terkonfigurasi'), lat: Number(a.lat), lon: Number(a.lon), via: 'area konfigurasi' };
  } else {
    return refuse('MATA_DEWA_PLACE_REQUIRED', 'Lokasi diperlukan dan belum ada area terkonfigurasi', noEgress(kind, label, null, null, queriedAt));
  }
  const place = { name: String(resolved.name || 'Titik tujuan'), lat: Number(resolved.lat), lon: Number(resolved.lon), via: resolved.via || 'lokal' };
  if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) {
    return refuse('MATA_DEWA_PLACE_UNKNOWN', 'Koordinat lokasi tidak valid', noEgress(kind, label, null, null, queriedAt));
  }
  const radiusKm = Math.max(5, Math.min(460, Number(input.radiusKm) || (kind === 'petir' ? 100 : DEFAULT_RADIUS_KM)));
  const limit = Math.max(1, Math.min(MAX_LIMIT, Number(input.limit) || DEFAULT_LIMIT));
  const base = { kind, label, place: { name: place.name, lat: place.lat, lon: place.lon, via: place.via }, radiusKm, queriedAt, cacheOnly: true, egress: 'none' };

  if (kind === 'tempat') {
    return {
      ...base, ok: true, source: 'Kamus lokasi lokal Mata Dewa', host: null, feed: null,
      freshness: 'statis', fetchedAt: null, observedAt: null, ageSec: null, ttlSec: null,
      count: 1, items: [{ name: place.name, lat: place.lat, lon: place.lon }], latest: { name: place.name, lat: place.lat, lon: place.lon },
      uncertainty: baseUncertainty(place, radiusKm, { note: 'Koordinat dari ' + place.via + '; tanpa geokode daring.' }),
      note: 'Koordinat dari ' + place.via + '.',
    };
  }

  if (kind === 'cctv' || kind === 'cameras') {
    let pack = [];
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'presence', 'gev-id-cameras.json'), 'utf8'));
      pack = Array.isArray(raw) ? raw : raw.cameras || [];
    } catch (_) { pack = []; }
    // URL siaran adalah bagian kontrak kandidat CCTV: tanpa url panel
    // hanya bisa menampilkan feed 'none' untuk semua kamera. URL tetap
    // divalidasi ketat (https + playlist HLS, tanpa kredensial, host
    // bukan alamat privat) atau relay lokal DJKA milik bridge sendiri.
    // Baris katalog tanpa url yang bisa diputar (direktori titik kamera
    // dan halaman pemutar HTML) tidak boleh menghabiskan jatah fallback
    // kandidat cctv; untuk daftar 'cameras' baris itu tetap disebut apa
    // adanya dengan url kosong.
    const playableUrl = (rawUrl) => {
      if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > MAX_URL_LEN) return '';
      let u;
      try { u = new URL(rawUrl); } catch (_) { return ''; }
      if (u.username || u.password) return '';
      if (!/\.m3u8$/i.test(u.pathname)) return '';
      if (u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.port === '5199'
        && /^\/damar-relay\/djka\/[a-z0-9-]+\/[A-Za-z0-9._-]+$/.test(u.pathname)) return u.href;
      if (u.protocol !== 'https:') return '';
      const host = u.hostname.toLowerCase();
      if (!host || host === 'localhost' || host.endsWith('.local') || host.includes(':')) return '';
      if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
        const a = host.split('.').map(Number);
        if (a[0] === 10 || a[0] === 127 || a[0] === 0 || a[0] >= 224) return '';
        if (a[0] === 100 && a[1] >= 64 && a[1] <= 127) return '';
        if (a[0] === 169 && a[1] === 254) return '';
        if (a[0] === 172 && a[1] >= 16 && a[1] <= 31) return '';
        if (a[0] === 192 && (a[1] === 168 || a[1] === 0)) return '';
        if (a[0] === 198 && (a[1] === 18 || a[1] === 19)) return '';
      }
      return u.href;
    };
    const exactKm = (lat, lon) => {
      const rad = Math.PI / 180;
      const dLat = (lat - place.lat) * rad, dLon = (lon - place.lon) * rad;
      const a = Math.sin(dLat / 2) ** 2
        + Math.cos(place.lat * rad) * Math.cos(lat * rad) * Math.sin(dLon / 2) ** 2;
      return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };
    const all = pack.map(c => ({
      id: sanitizeExternalText(String(c.id || ''), 64), name: sanitizeExternalText(String(c.name || ''), MAX_TEXT_LEN),
      city: sanitizeExternalText(String(c.city || ''), 80), provider: sanitizeExternalText(String(c.provider || ''), 80),
      credit: sanitizeExternalText(String(c.credit || c.provider || ''), 120),
      feedType: sanitizeExternalText(String(c.feedType || ''), 16),
      url: playableUrl(c.url),
      sourceUrl: typeof c.sourceUrl === 'string' && c.sourceUrl.length <= MAX_URL_LEN
        && /^https:\/\//i.test(c.sourceUrl) ? c.sourceUrl : '',
      lat: Number(c.lat), lon: Number(c.lon),
    })).filter(c => c.id && c.name && Number.isFinite(c.lat) && Number.isFinite(c.lon)
      && c.lat >= -90 && c.lat <= 90 && c.lon >= -180 && c.lon <= 180)
      .map(c => ({ ...c, _exactKm: exactKm(c.lat, c.lon) }))
      .sort((a, b) => a._exactKm - b._exactKm)
      .map(({ _exactKm, ...c }) => ({ ...c, distanceKm: Math.round(_exactKm * 1000) / 1000 }));
    const playable = all.filter(c => c.url);
    const pool = kind === 'cctv' ? playable : all;
    const within = pool.filter(c => c.distanceKm <= radiusKm).slice(0, limit);
    return fitResult({
      ...base, ok: true, source: 'Paket kamera publik Mata Dewa', host: null, feed: null, freshness: 'statis',
      fetchedAt: null, observedAt: null, ageSec: null, ttlSec: null,
      count: within.length, totalPack: all.length, playablePack: playable.length,
      nearestDistanceKm: pool[0]?.distanceKm ?? null,
      items: within, latest: within[0] || null,
      uncertainty: baseUncertainty(place, radiusKm, { note: 'Paket kamera lokal; posisi kamera dapat berbeda dari lokasi sebenarnya.' }),
      note: within.length
        ? (kind === 'cctv'
          ? 'Kamera publik resmi dengan siaran HLS yang bisa diputar, terdekat dulu; baris katalog tanpa siaran tidak dijadikan kandidat.'
          : 'Kamera individual dalam radius, terdekat dulu.')
        : 'Tidak ada kamera yang bisa diputar dalam radius; titik terdekat disebut di nearestDistanceKm.',
    });
  }

  if (kind === 'penerbangan' || kind === 'kapal') {
    // The bridge snapshot on 127.0.0.1:5199 is a connection out of the chat process.
    // Per the Council decision the chat process does not call it; only the poller may.
    return refuse('MATA_DEWA_CACHE_ONLY', 'Data ' + label + ' tidak dibaca langsung dari jembatan oleh proses chat; jembatan adalah koneksi keluar dari proses ini', base);
  }

  const feedIds = q.KIND_FEEDS[kind] || [];
  const cache = readCacheFile(cacheFile);
  if (cache.state === 'invalid') {
    return refuse('MATA_DEWA_CACHE_INVALID', 'Berkas cache Mata Dewa tidak valid (' + cache.reason + ')', base);
  }

  let fallback = null; // best non-fresh record to report honestly
  for (const feedId of feedIds) {
    const f = FEEDS[feedId];
    if (!f) continue;
    const found = findEntry(cache.entries, feedId, f, place, radiusKm, cfg);
    if (!found) continue;
    const ttlSec = Number(cfg.refreshSec?.[feedId]) > 0 ? Number(cfg.refreshSec[feedId]) : (f.defaultRefreshSec || DEFAULT_TTL_SEC);
    const verified = verifyEntry(found.entry, { now, ttlSec });
    const meta = {
      ...base, feed: feedId, source: f.attribution || f.label, host: f.host, ttlSec,
      fetchedAt: verified.fetchedAt || null, ageSec: verified.ageSec ?? null,
      cacheGridDistanceKm: found.gridDistanceKm,
    };
    if (verified.state === 'INVALID') {
      fallback = fallback || { ...meta, reason: verified.reason, state: 'INVALID' };
      continue;
    }
    if (verified.state === 'ERROR') {
      fallback = fallback || { ...meta, reason: verified.reason, state: 'ERROR' };
      continue;
    }
    if (verified.state === 'STALE') {
      fallback = fallback || { ...meta, reason: 'CACHE_EXPIRED', state: 'STALE' };
      continue;
    }
    // FRESH: whitelist + validate every item before it can enter context.
    const rejected = { unsafeInstruction: 0, futureTimestamp: 0, schema: 0, droppedFields: 0 };
    const items = [];
    for (const raw of Array.isArray(found.entry.items) ? found.entry.items : []) {
      const clean = sanitizeItem(feedId, raw, now);
      if (!clean.item) {
        if (clean.reason === 'UNSAFE_INSTRUCTION_TEXT') rejected.unsafeInstruction++;
        else if (clean.reason === 'TIMESTAMP_FUTURE') rejected.futureTimestamp++;
        else rejected.schema++;
        continue;
      }
      rejected.droppedFields += clean.droppedFields || 0;
      const it = clean.item;
      const lat = Number(it.lat), lon = Number(it.lon);
      if (Number.isFinite(lat) && Number.isFinite(lon)) it.distanceKm = Math.round(q.haversineKm(place.lat, place.lon, lat, lon) * 10) / 10;
      items.push(it);
    }
    let filtered = items;
    if (kind === 'banjir') filtered = filtered.filter(it => it.type === 'FL' || /flood|banjir/i.test(String(it.name || '')));
    if (f.perArea || kind === 'gempa' || kind === 'banjir') {
      const maxKm = Math.max(radiusKm, kind === 'gempa' ? 1000 : radiusKm);
      filtered = filtered.filter(it => it.distanceKm === undefined || it.distanceKm <= maxKm);
    }
    const timeOf = it => parseTimeMs(it.time || it.from || it.epoch || it.net || '') || 0;
    filtered.sort((a, b) => kind === 'petir' ? timeOf(b) - timeOf(a) : (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9) || timeOf(b) - timeOf(a));
    const total = filtered.length;
    const shown = filtered.slice(0, limit);
    const latest = shown.length ? shown.reduce((m, it) => (timeOf(it) > timeOf(m) ? it : m), shown[0]) : null;
    const observedMs = latest ? timeOf(latest) : null;
    const observedAt = isoOrNull(observedMs);
    const dataAgeSec = observedAt ? Math.max(0, Math.round((now - observedMs) / 1000)) : null;
    const freshness = (verified.state === 'STALE' || (dataAgeSec !== null && dataAgeSec > STALE_AFTER_SEC)) ? 'basi' : total === 0 ? 'kosong' : 'segar';
    return fitResult({
      ...meta, ok: true, freshness, observedAt, count: shown.length, totalMatched: total,
      items: shown, latest,
      rejected, rejectionNote: (rejected.unsafeInstruction + rejected.futureTimestamp + rejected.schema)
        ? 'Sebagian item ditolak: ' + rejected.unsafeInstruction + ' teks instruksi, ' + rejected.futureTimestamp + ' timestamp masa depan, ' + rejected.schema + ' skema tidak valid.'
        : null,
      uncertainty: baseUncertainty(place, radiusKm, {
        cacheAgeSec: verified.ageSec, dataAgeSec,
        note: 'Cache ' + feedId + ' berumur ' + verified.ageSec + ' detik (TTL ' + ttlSec + ' detik); cakupan radius ' + radiusKm + ' km dari ' + place.name + '; koordinat grid cache berjarak ' + (found.gridDistanceKm ?? 0) + ' km.',
      }),
      note: total === 0
        ? 'Cache ' + feedId + ' segar tetapi tidak ada item yang cocok untuk ' + place.name + ' dalam radius ' + radiusKm + ' km.'
        : 'Dari cache terverifikasi ' + feedId + ' (' + verified.fetchedAt + '), bukan pengambilan langsung.',
    });
  }

  if (fallback) {
    if (fallback.state === 'INVALID') {
      return refuse('MATA_DEWA_CACHE_INVALID', 'Cache Mata Dewa tidak valid (' + fallback.reason + ') untuk sumber ' + fallback.feed, fallback);
    }
    if (fallback.state === 'ERROR') {
      return refuse('MATA_DEWA_CACHE_ERROR', 'Pengambilan terakhir gagal (' + fallback.reason + '); tidak ada data segar', fallback);
    }
    return refuse('MATA_DEWA_CACHE_STALE', 'Cache Mata Dewa kedaluwarsa: diambil ' + fallback.fetchedAt + ' (' + fallback.ageSec + ' detik lalu, TTL ' + fallback.ttlSec + ' detik)', fallback);
  }
  return refuse('MATA_DEWA_CACHE_EMPTY', 'Cache Mata Dewa kosong untuk ' + label + ' di ' + place.name + '; poller terjadwal belum mengisi data untuk area ini', base);
}

module.exports = {
  CACHE_FILE_NAME, CACHE_VERSION, MAX_CACHE_BYTES, MAX_RESULT_BYTES, MAX_TEXT_LEN,
  CLOCK_SKEW_MS, STALE_AFTER_SEC, DEFAULT_RADIUS_KM, DEFAULT_LIMIT, MAX_LIMIT,
  MAX_GRID_DISTANCE_KM, ALLOWED_FIELDS,
  sanitizeExternalText, containsInstructionLike, sanitizeItem, verifyEntry,
  readCacheFile, readSettings, queryFromCache,
};

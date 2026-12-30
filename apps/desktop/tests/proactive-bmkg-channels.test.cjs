'use strict';
// Fase 6 (lanjutan): BMKG rule family (quake equivalent input, extreme
// weather, tsunami relay of BMKG's own wording), PVMBG volcano status,
// and DAMAR's own external channels. Fixtures mirror the real official
// payload shapes (field names captured from data.bmkg.go.id /
// api.bmkg.go.id); all locations are generic samples.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeBmkgQuakes, normalizeBmkgForecast, normalizeVolcanoStatus } = require('../src/mata-dewa/proactive/bmkg-providers.cjs');
const { RULES } = require('../src/mata-dewa/proactive/alert-rules.cjs');
const { composeMessage } = require('../src/mata-dewa/proactive/alert-composer.cjs');
const { createExternalChannels } = require('../src/mata-dewa/proactive/alert-channels.cjs');
const { createProactiveAlerts } = require('../src/mata-dewa/proactive/proactive-alerts.cjs');

const rule = id => RULES.find(r => r.id === id);
const NOW = Date.parse('2026-11-24T00:00:00Z');
const LOC = { id: 'wp:home', label: 'Rumah Contoh', profile: 'personal', lat: -6.9, lon: 107.6, radiusKm: 150 };
const CFG = { quakeMinMagnitude: 5, quakeMaxAgeHours: 6, weatherWindowHours: 6, tsunamiMinMagnitude: 7, volcanoMinLevel: 3, volcanoRadiusKm: 150 };

const BMKG_QUAKES = { Infogempa: { gempa: [
  { Tanggal: '24 Nov 2026', Jam: '06:30:00 WIB', DateTime: '2026-11-23T23:30:00+00:00', Coordinates: '-7.20,107.90', Magnitude: '5.6', Kedalaman: '18 km', Wilayah: 'Contoh Barat TESTLAND', Potensi: 'Tidak berpotensi tsunami' },
  { Tanggal: '24 Nov 2026', Jam: '05:00:00 WIB', DateTime: '2026-11-23T22:00:00+00:00', Coordinates: '-7.05,107.75', Magnitude: '4.2', Kedalaman: '10 km', Wilayah: 'Contoh Timur TESTLAND', Potensi: 'Tidak berpotensi tsunami' },
] } };

test('normalizeBmkgQuakes maps the official shape incl. verbatim Potensi', () => {
  const items = normalizeBmkgQuakes(BMKG_QUAKES);
  assert.equal(items.length, 2);
  assert.equal(items[0].magnitude, 5.6);
  assert.equal(items[0].lat, -7.2);
  assert.equal(items[0].potensi, 'Tidak berpotensi tsunami');
  assert.equal(items[0].source, 'BMKG');
});

test('bmkg-quake-near fires at/above threshold in radius, silent below', () => {
  const items = normalizeBmkgQuakes(BMKG_QUAKES);
  const fired = rule('bmkg-quake-near').evaluate({ items, location: LOC, cfg: CFG, nowMs: NOW });
  assert.equal(fired.length, 1); // only the M5.6; M4.2 is below threshold
  assert.equal(fired[0].data.source, 'BMKG');
  const far = rule('bmkg-quake-near').evaluate({ items, location: { ...LOC, lat: 3.5, lon: 98.7 }, cfg: CFG, nowMs: NOW });
  assert.equal(far.length, 0);
});

test('tsunami-relay relays only a positive BMKG flag, verbatim + attributed', () => {
  const negative = normalizeBmkgQuakes(BMKG_QUAKES);
  assert.equal(rule('tsunami-relay').evaluate({ items: negative, location: LOC, cfg: CFG, nowMs: NOW }).length, 0);
  const positiveJson = { Infogempa: { gempa: [{ ...BMKG_QUAKES.Infogempa.gempa[0], Magnitude: '7.4', Potensi: 'Berpotensi tsunami untuk wilayah pesisir contoh' }] } };
  const fired = rule('tsunami-relay').evaluate({ items: normalizeBmkgQuakes(positiveJson), location: LOC, cfg: CFG, nowMs: NOW });
  assert.equal(fired.length, 1);
  assert.equal(fired[0].severity, 'critical');
  const msg = composeMessage(fired[0], LOC, { salutation: 'Halo' });
  assert.match(msg, /Berpotensi tsunami untuk wilayah pesisir contoh/); // BMKG wording verbatim
  assert.match(msg, /Sumber: BMKG/);
  // Below the magnitude gate the relay stays silent even with a positive flag.
  const small = { Infogempa: { gempa: [{ ...BMKG_QUAKES.Infogempa.gempa[0], Magnitude: '6.1', Potensi: 'Berpotensi tsunami' }] } };
  assert.equal(rule('tsunami-relay').evaluate({ items: normalizeBmkgQuakes(small), location: LOC, cfg: CFG, nowMs: NOW }).length, 0);
});

const BMKG_FORECAST = { data: [{ lokasi: { adm4: '32.73.01.1001' }, cuaca: [[
  { datetime: '2026-11-24T01:00:00Z', weather: 3, weather_desc: 'Berawan', tp: 0, ws: 4 },
  { datetime: '2026-11-24T03:00:00Z', weather: 95, weather_desc: 'Hujan Petir', tp: 8, ws: 22 },
]] }] };

test('bmkg-extreme-weather fires on thunderstorm code in window, silent otherwise', () => {
  const items = normalizeBmkgForecast(BMKG_FORECAST);
  assert.equal(items.length, 2);
  const fired = rule('bmkg-extreme-weather').evaluate({ items, location: LOC, cfg: CFG, nowMs: NOW });
  assert.equal(fired.length, 1);
  assert.equal(fired[0].severity, 'warning');
  assert.equal(fired[0].data.source, 'BMKG');
  const calm = normalizeBmkgForecast({ data: [{ cuaca: [[{ datetime: '2026-11-24T03:00:00Z', weather: 3, weather_desc: 'Berawan', tp: 0, ws: 4 }]] }] });
  assert.equal(rule('bmkg-extreme-weather').evaluate({ items: calm, location: LOC, cfg: CFG, nowMs: NOW }).length, 0);
});

test('volcano-status fires at/above Siaga in radius, silent below/far/unknown', () => {
  const items = normalizeVolcanoStatus([{ name: 'Merapi', level: 3 }, { name: 'Semeru', level: 2 }, { name: 'Fiktif', level: 4 }]);
  assert.equal(items.length, 2); // unknown volcano dropped, never geocoded
  const near = { ...LOC, lat: -7.6, lon: 110.3 };
  const fired = rule('volcano-status').evaluate({ items, location: near, cfg: CFG, nowMs: NOW });
  assert.equal(fired.length, 1);
  assert.equal(fired[0].data.volcano, 'Merapi');
  const msg = composeMessage(fired[0], near, {});
  assert.match(msg, /Level 3 \(Siaga\)/);
  assert.match(msg, /PVMBG/);
});

test('channels: unconfigured stays ready and never transmits', async () => {
  let calls = 0;
  const ch = createExternalChannels({ getChannelsConfig: () => ({}), resolveSecret: () => null, http: async () => { calls++; return { ok: true, status: 200 }; } });
  assert.equal(ch.telegram.configured, false);
  assert.equal(ch.whatsapp.configured, false);
  assert.deepEqual(await ch.telegram.send('halo'), { delivered: false, status: 'ready' });
  assert.deepEqual(await ch.whatsapp.send('halo'), { delivered: false, status: 'ready' });
  assert.equal(calls, 0);
});

test('channels: DAMAR-configured telegram sends via the official bot API shape', async () => {
  const seen = [];
  const ch = createExternalChannels({
    getChannelsConfig: () => ({ channelTargets: { telegram: { chatId: '12345' }, whatsapp: { phoneNumberId: '999', to: '6281200000000' } } }),
    resolveSecret: name => name === 'damar-telegram-bot-token' ? 'TOKEN_A' : name === 'damar-whatsapp-token' ? 'TOKEN_B' : null,
    http: async (url, opts) => { seen.push([url, opts]); return { ok: true, status: 200 }; },
  });
  assert.equal(ch.telegram.configured, true);
  assert.equal(ch.whatsapp.configured, true);
  assert.deepEqual(await ch.telegram.send('pesan uji'), { delivered: true, status: 'sent' });
  assert.match(seen[0][0], /^https:\/\/api\.telegram\.org\/botTOKEN_A\/sendMessage$/);
  assert.deepEqual(JSON.parse(seen[0][1].body), { chat_id: '12345', text: 'pesan uji' });
  assert.deepEqual(await ch.whatsapp.send('pesan uji'), { delivered: true, status: 'sent' });
  assert.match(seen[1][0], /^https:\/\/graph\.facebook\.com\/v21\.0\/999\/messages$/);
  assert.equal(JSON.parse(seen[1][1].body).to, '6281200000000');
});

test('engine: enabled-but-unconfigured external channels record ready, notch log only', async () => {
  const channels = createExternalChannels({ getChannelsConfig: () => ({}), resolveSecret: () => null, http: async () => { throw Error('must not be called'); } });
  const engine = createProactiveAlerts({
    getSettings: () => ({ alerts: { enabled: true, channels: { notch: true, telegram: true, whatsapp: true }, quietHours: null, ...CFG }, watchPoints: [{ id: 'home', name: 'Rumah Contoh', lat: -6.9, lon: 107.6, radiusKm: 150, profile: 'personal' }] }),
    getProfile: () => ({}), getGps: () => null,
    providers: { bmkgQuakes: async () => normalizeBmkgQuakes(BMKG_QUAKES) },
    channels, now: () => NOW,
  });
  const summary = await engine.tick('test');
  assert.ok(summary.fired >= 1);
  const delivery = engine.recentDeliveries(5).find(d => d.ruleId === 'bmkg-quake-near');
  assert.ok(delivery, 'bmkg alert delivered to the internal log');
  assert.equal(delivery.channels.telegram, 'ready');
  assert.equal(delivery.channels.whatsapp, 'ready');
});

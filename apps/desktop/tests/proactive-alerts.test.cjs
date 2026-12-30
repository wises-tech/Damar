'use strict';
// Proactive alert engine (Fase 6): rules fire from scheduled evaluation over
// fixture feeds - no user request anywhere in these tests. Locations,
// thresholds, quiet hours and salutation all come from config fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createProactiveAlerts, inQuietHours } = require('../src/mata-dewa/proactive/proactive-alerts.cjs');
const { resolveLocations } = require('../src/mata-dewa/proactive/location-source.cjs');
const { sanitizeSettings, mergeSettings } = require('../src/mata-dewa/feeds.cjs');

const T0 = new Date(2026, 10, 24, 10, 0, 0).getTime(); // local 10:00, outside quiet hours
const iso = (ms) => new Date(ms).toISOString();
const ASSET = { id: 'menara-uji', name: 'Menara Uji', lat: -6.3, lon: 106.9, radiusKm: 30, profile: 'asset' };
const HOME = { id: 'rumah-uji', name: 'Rumah Uji', lat: -6.2, lon: 106.8, radiusKm: 50, profile: 'personal' };

function makeEngine({ settings = {}, profile = { displayName: 'Pengguna', salutation: 'kak' }, gps = null, providers = {}, nowMs = T0 } = {}) {
  const full = {
    areas: [], watchPoints: [ASSET, HOME],
    alerts: { enabled: true, quakeMinMagnitude: 5, quakeMaxAgeHours: 6, quakeRadiusKm: 150, weatherWindowHours: 6, stormPrecipMm: 4, stormWindKmh: 60, gpsEnabled: true, imageryAlerts: false, quietHours: { start: '22:00', end: '06:00' }, channels: { notch: true, telegram: true, whatsapp: false } },
    ...settings,
  };
  return createProactiveAlerts({ getSettings: () => full, getProfile: () => profile, getGps: () => gps, providers, now: () => nowMs });
}
const stormSeries = (over = {}) => [{ time: iso(T0 + 3 * 3600e3), precipitationMm: 6, symbol: 'heavyrainandthunder', windKmh: 30, ...over }];
const quakeNear = (over = {}) => [{ id: 'q1', lat: -6.25, lon: 106.85, depthKm: 10, magnitude: 5.6, place: 'Uji Region', time: iso(T0 - 3600e3), tsunami: false, url: null, ...over }];

test('storm in 3h fires for watch points, composed from data with configured salutation', async () => {
  const e = makeEngine({ providers: { forecast: async () => stormSeries(), quakes: async () => [] } });
  const s = await e.tick('test');
  assert.ok(s.fired >= 2, 'fires for asset + personal points: ' + JSON.stringify(s));
  const d = e.recentDeliveries(10).find(x => x.location === 'Menara Uji');
  assert.ok(d.message.startsWith('kak, '), 'salutation from config: ' + d.message);
  assert.match(d.message, /badai petir/);
  assert.match(d.message, /aset Menara Uji/);
  assert.match(d.message, /MET Norway/);
  assert.match(d.message, /3 jam lagi/);
  assert.equal(d.channels.telegram, 'ready', 'enabled but unconfigured channel reports ready, sends nothing');
});

test('below-threshold weather stays silent', async () => {
  const e = makeEngine({ providers: { forecast: async () => [{ time: iso(T0 + 2 * 3600e3), precipitationMm: 0.5, symbol: 'lightrain', windKmh: 10 }], quakes: async () => [] } });
  const s = await e.tick('test');
  assert.equal(s.fired, 0);
});

test('quake near a fresh GPS position fires; stale GPS is acknowledged in the message', async () => {
  const fresh = makeEngine({ settings: { watchPoints: [] }, gps: { lat: -6.22, lon: 106.82, at: T0 - 60000 }, providers: { quakes: async () => quakeNear(), forecast: async () => [] } });
  let s = await fresh.tick('test');
  assert.equal(s.fired, 1);
  assert.match(fresh.recentDeliveries(1)[0].message, /posisi Anda/);
  assert.doesNotMatch(fresh.recentDeliveries(1)[0].message, /agak lama/);
  const stale = makeEngine({ settings: { watchPoints: [] }, gps: { lat: -6.22, lon: 106.82, at: T0 - 2 * 3600e3 }, providers: { quakes: async () => quakeNear(), forecast: async () => [] } });
  s = await stale.tick('test');
  assert.equal(s.fired, 1);
  assert.match(stale.recentDeliveries(1)[0].message, /agak lama/, 'stale position is labeled, evaluation acknowledges it');
});

test('far or weak quakes stay silent', async () => {
  const e = makeEngine({ settings: { watchPoints: [HOME] }, providers: { quakes: async () => [...quakeNear({ id: 'far', lat: -1, lon: 100 }), ...quakeNear({ id: 'weak', magnitude: 4.5 })], forecast: async () => [] } });
  const s = await e.tick('test');
  assert.equal(s.fired, 0);
});

test('no configured location: no location alert, state recorded (never invented)', async () => {
  const e = makeEngine({ settings: { watchPoints: [], areas: [] }, gps: null, providers: { quakes: async () => quakeNear(), forecast: async () => stormSeries() } });
  const s = await e.tick('test');
  assert.equal(s.fired, 0);
  assert.equal(s.outcome, 'NO_LOCATION');
  assert.ok(e.status().lastNoLocationAt, 'no-location state is visible in status');
});

test('dedupe: same event fires once; a material severity upgrade fires again', async () => {
  let mag = 5.6;
  const e = makeEngine({ settings: { watchPoints: [HOME] }, providers: { quakes: async () => quakeNear({ magnitude: mag }), forecast: async () => [] } });
  assert.equal((await e.tick('test')).fired, 1);
  const s2 = await e.tick('test');
  assert.equal(s2.fired, 0); assert.ok(s2.deduped >= 1);
  mag = 6.2;
  assert.equal((await e.tick('test')).fired, 1, 'severity upgrade is a material change');
});

test('quiet hours defer non-critical alerts but never critical ones', async () => {
  const night = new Date(2026, 10, 24, 23, 30).getTime();
  assert.equal(inQuietHours(night, { start: '22:00', end: '06:00' }), true);
  const e = makeEngine({ nowMs: night, settings: { watchPoints: [HOME] }, providers: { forecast: async () => [{ time: iso(night + 3600e3), precipitationMm: 8, symbol: 'heavyrain', windKmh: 20 }], quakes: async () => [] } });
  const s = await e.tick('test');
  assert.equal(s.fired, 0); assert.ok(s.deferred >= 1, 'watch-severity storm deferred by quiet hours');
  const e2 = makeEngine({ nowMs: night, settings: { watchPoints: [HOME] }, providers: { quakes: async () => quakeNear({ magnitude: 6.4, time: iso(night - 600e3) }), forecast: async () => [] } });
  assert.equal((await e2.tick('test')).fired, 1, 'critical quake passes quiet hours');
});

test('autonomy: alerts arise from the internal scheduler with no user request', async () => {
  const e = makeEngine({ settings: { watchPoints: [HOME] }, providers: { quakes: async () => quakeNear(), forecast: async () => [] } });
  e.start(25);
  await new Promise(r => setTimeout(r, 160));
  e.stop();
  assert.ok(e.recentDeliveries(5).length >= 1, 'scheduler tick fired the alert on its own');
  assert.ok(e.status().lastSummary, 'ticks recorded');
});

test('fire rule applies to asset profile only', async () => {
  const e = makeEngine({ providers: { hotspots: async () => [{ lat: -6.29, lon: 106.91, frp: 12, time: iso(T0) }], quakes: async () => [], forecast: async () => [] } });
  const s = await e.tick('test');
  const fires = e.recentDeliveries(10).filter(d => d.ruleId === 'fire-near');
  assert.equal(fires.length, 1);
  assert.equal(fires[0].location, 'Menara Uji');
  assert.match(fires[0].message, /NASA FIRMS/);
  assert.ok(s.fired >= 1);
});

test('imagery: a new satellite scene is recorded as an observation, not an owner alert', async () => {
  const e = makeEngine({ providers: { scenes: async () => [{ id: 'S2-2026-11-20', datetime: iso(T0 - 86400e3), cloudCoverPct: 12 }], quakes: async () => [], forecast: async () => [] } });
  await e.tick('test');
  const obs = e.recentDeliveries(10).filter(d => d.type === 'observation');
  assert.equal(obs.length, 1);
  assert.equal(obs[0].channels.log, 'recorded');
  assert.match(obs[0].message, /bukan klaim/);
  await e.tick('test');
  assert.equal(e.recentDeliveries(10).filter(d => d.type === 'observation').length, 1, 'same scene is not re-recorded');
});

test('changing the salutation in config changes the alert text with no code change', async () => {
  const mk = (sal) => makeEngine({ profile: { displayName: 'Pengguna', salutation: sal }, settings: { watchPoints: [HOME] }, providers: { quakes: async () => quakeNear(), forecast: async () => [] } });
  const a = mk('kak'); await a.tick('test');
  const b = mk('bang'); await b.tick('test');
  assert.ok(a.recentDeliveries(1)[0].message.startsWith('kak, '));
  assert.ok(b.recentDeliveries(1)[0].message.startsWith('bang, '));
});

test('location source: GPS can be disabled from config; notes are explicit', () => {
  const r = resolveLocations({ watchPoints: [], gps: { lat: 0, lon: 0, at: T0 }, gpsEnabled: false, nowMs: T0 });
  assert.equal(r.hasLocation, false);
  assert.deepEqual(r.notes, ['GPS_DISABLED']);
});

test('settings schema: watch points + alerts validate and default-fill', () => {
  const s = sanitizeSettings({ watchPoints: [ASSET], alerts: { quakeMinMagnitude: 5.5 } });
  assert.equal(s.watchPoints.length, 1);
  assert.equal(s.alerts.quakeMinMagnitude, 5.5);
  assert.equal(s.alerts.quietHours.start, '22:00', 'partial alerts config is default-filled');
  const bad = sanitizeSettings({ watchPoints: [{ ...ASSET, profile: 'satellite' }] });
  assert.equal(bad.watchPoints.length, 0, 'invalid profile dropped');
  assert.throws(() => mergeSettings(sanitizeSettings({}), { watchPoints: [{ ...ASSET, lat: 999 }] }), /MATA_DEWA_SETTINGS_INVALID/);
});

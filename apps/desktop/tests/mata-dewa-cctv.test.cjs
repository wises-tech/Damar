'use strict';
// CCTV Mata Dewa: kontrak kandidat, katalog, dan penjaga proxy HLS.
// Regresi yang dijaga: kandidat cctv pernah kehilangan url sehingga
// panel selalu feed 'none', dan baris direktori tanpa siaran pernah
// menghabiskan jatah fallback kamera resmi yang benar bisa diputar.
const test = require('node:test');
const assert = require('node:assert/strict');
const cacheOnly = require('../src/mata-dewa/cache-only.cjs');
const bridge = require('../src/presence/gods-eye-bridge.cjs');

const opts = { settings: { mataDewa: { consent: true } }, dataDir: process.cwd() };

test('cctv Tugu Kujang: kandidat terdekat membawa url HLS resmi yang bisa diputar', async () => {
  const out = await cacheOnly.queryFromCache({ kind: 'cctv', place: 'Tugu Kujang Bogor' }, opts);
  assert.equal(out.ok, true);
  assert.ok(out.items.length >= 4);
  assert.equal(out.items[0].id, 'id-tol-0073');
  assert.equal(out.items[0].distanceKm, 0);
  for (const cam of out.items) {
    assert.match(cam.url, /^https:\/\/[^/]+\.kotabogor\.go\.id\/.*\.m3u8$/, cam.name);
    assert.ok(cam.credit.includes('Pemkot Bogor'), cam.name);
  }
  const distances = out.items.map(c => c.distanceKm);
  assert.deepEqual(distances, [...distances].sort((a, b) => a - b));
  assert.ok(out.playablePack > 0 && out.playablePack < out.totalPack);
});

test('cctv Jakarta: baris direktori tanpa siaran tidak jadi kandidat', async () => {
  const out = await cacheOnly.queryFromCache({ kind: 'cctv', place: 'Jakarta' }, opts);
  assert.equal(out.ok, true);
  assert.ok(out.items.length > 0);
  for (const cam of out.items) {
    assert.ok(cam.url && cam.url.includes('.m3u8'), cam.name);
    assert.notEqual(cam.provider, 'Direktori Kamera Publik', cam.name);
  }
});

test('cctv Bandung Pasar Kosambi: feed Diskominfo Bandung terdekat', async () => {
  const out = await cacheOnly.queryFromCache(
    { kind: 'cctv', place: '-6.91972,107.622499' }, opts);
  assert.equal(out.ok, true);
  assert.match(out.items[0].name, /PASAR KOSAMBI 01/);
  assert.match(out.items[0].url, /^https:\/\/pelindung\.bandung\.go\.id:3443\/.*\.m3u8$/);
});

test('katalog bridge: url dan browserMediaUrl proxy diteruskan, koordinat hilang ditolak', () => {
  const enriched = bridge.enrichCctvSourcesPayload({ sources: [] }, [
    { id: 'x1', name: 'Kamera Uji', city: 'Bogor', provider: 'Pemkot Bogor',
      lat: -6.6, lon: 106.8, feedType: 'hls',
      url: 'https://restreamer6.kotabogor.go.id/memfs/uji.m3u8', credit: 'Pemkot Bogor' },
    { id: 'x2', name: 'Tanpa Koordinat', lat: null, lon: null, url: 'https://example.go.id/a.m3u8' },
    { id: 'x3', name: 'Halaman Pemutar', lat: -8.5, lon: 115.1,
      url: 'https://transcode.baliprov.go.id/cctv-player.html?id=uji' },
  ]);
  const byId = Object.fromEntries(enriched.sources.map(s => [s.id, s]));
  assert.equal(byId.x1.url, 'https://restreamer6.kotabogor.go.id/memfs/uji.m3u8');
  assert.equal(byId.x1.browserMediaUrl,
    '/api/cctv/hls?u=' + encodeURIComponent('https://restreamer6.kotabogor.go.id/memfs/uji.m3u8'));
  assert.equal(byId.x2, undefined);
  assert.equal(byId.x3.url, '');
  assert.equal(byId.x3.browserMediaUrl, '');
});

test('penjaga host proxy: privat/CGNAT ditolak, restreamer resmi diterima', () => {
  for (const host of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1',
    '169.254.1.1', '100.64.1.1', 'localhost', 'kamera.local', '224.0.0.1']) {
    assert.equal(bridge.cctvHlsHostAllowed(host), false, host);
  }
  assert.equal(bridge.cctvHlsHostAllowed('restreamer6.kotabogor.go.id'), true);
  assert.equal(bridge.cctvHlsHostAllowed('pelindung.bandung.go.id'), true);
  assert.equal(bridge.playableCctvUrl('https:/pelindung.bandung.go.id:3443/video/uji.m3u8'),
    'https://pelindung.bandung.go.id:3443/video/uji.m3u8');
  assert.equal(bridge.playableCctvUrl('https://user:pass@restreamer6.kotabogor.go.id/a.m3u8'), '');
  assert.equal(bridge.playableCctvUrl('http://127.0.0.1:5199/damar-relay/djka/manggarai-602/stream.m3u8'),
    'http://127.0.0.1:5199/damar-relay/djka/manggarai-602/stream.m3u8');
});

test('baris Bandung: hanya host resmi Bandung yang masuk katalog', () => {
  const base = { id: 'uji-1', cctv_name: 'CCTV UJI', lat: '-6.91', lng: '107.62' };
  const ok = bridge.mapBandungRow({ ...base, stream_cctv: 'https:/pelindung.bandung.go.id:3443/video/uji.m3u8' });
  assert.equal(ok.url, 'https://pelindung.bandung.go.id:3443/video/uji.m3u8');
  assert.equal(bridge.mapBandungRow({ ...base, stream_cctv: 'https://evil.example/uji.m3u8' }), null);
  assert.equal(bridge.mapBandungRow({ ...base, lat: '0', lng: '0', stream_cctv: 'https://pelindung.bandung.go.id/uji.m3u8' }), null);
});

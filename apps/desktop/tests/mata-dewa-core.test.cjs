'use strict';
// Mata Dewa: egress boundary, fixture parsing (recorded 2026-11-21; Owner-key feeds and NHC-with-storm are
// schema-derived and labelled `_fixture`), aircraft/vessel rules, routes, keys, persisted cache, settings.
// No network: every upstream body comes from tests/fixtures/mata-dewa.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib'), { EventEmitter } = require('node:events'), { Readable } = require('node:stream');
const egress = require('../src/mata-dewa/egress.cjs');
const { FEEDS, redactAircraft, vesselsFrom, parseFirmsCsv, sanitizeSettings, mergeSettings } = require('../src/mata-dewa/feeds.cjs');
const { createMataDewa, wsWindow } = require('../src/mata-dewa/index.cjs');
const { createCoreSettings } = require('../src/core-host/core-settings.cjs');

const FX = path.join(__dirname, 'fixtures', 'mata-dewa');
const fixture = name => fs.readFileSync(path.join(FX, name), 'utf8');
const FIXTURE_FOR = { earthquakes: 'usgs-all-day.json', weather: 'metno.json', openMeteo: 'open-meteo.json', disasters: 'gdacs.json', airQuality: 'air-quality.json', flights: 'adsb.json', military: 'adsb-mil.json', satellites: 'celestrak-stations.tle', launches: 'll2.json', cyclones: 'nhc-sample.json' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'md-test-'));

function fakeRequest(script, seen = []) {
  return (opts, onResponse) => {
    seen.push(opts);
    const req = new EventEmitter(); req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    req.end = body => { opts.sentBody = body; setImmediate(() => script({ onResponse, req, opts })); };
    return req;
  };
}
const respond = (status, chunks, headers = {}) => ({ onResponse }) => { const res = Readable.from(chunks.map(c => Buffer.isBuffer(c) ? c : Buffer.from(c))); res.statusCode = status; res.headers = headers; onResponse(res); };

test('egress refuses anything but https to an exact allowlisted host on 443 (and allowlisted path on shared hosts)', async () => {
  const seen = [], request = fakeRequest(respond(200, ['{}']), seen);
  for (const [url, code] of [['https://example.com/x', 'EGRESS_HOST_NOT_ALLOWED'], ['https://evil.earthquake.usgs.gov/x', 'EGRESS_HOST_NOT_ALLOWED'], ['https://earthquake.usgs.gov.evil.com/', 'EGRESS_HOST_NOT_ALLOWED'],
    ['http://earthquake.usgs.gov/x', 'EGRESS_URL_REFUSED'], ['https://earthquake.usgs.gov:8443/x', 'EGRESS_URL_REFUSED'], ['https://u:p@earthquake.usgs.gov/x', 'EGRESS_URL_REFUSED'],
    ['https://127.0.0.1/x', 'EGRESS_HOST_NOT_ALLOWED'], ['not a url', 'EGRESS_URL_INVALID'], ['https://s3-eu-west-1.amazonaws.com/other-bucket/x.jpg', 'EGRESS_PATH_NOT_ALLOWED']])
    await assert.rejects(egress.fetchPublic(url, { request }), { code });
  assert.equal(seen.length, 0, 'refused URLs never reach the transport');
  assert.equal(await egress.fetchPublic('https://earthquake.usgs.gov/ok', { request }), '{}');
  assert.equal(seen[0].host, 'earthquake.usgs.gov'); assert.equal(seen[0].port, 443); assert.equal(seen[0].method, 'GET');
  assert.ok(!('authorization' in seen[0].headers) && !('cookie' in seen[0].headers), 'no credentials sent by default');
  assert.ok(Buffer.isBuffer(await egress.fetchPublic('https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/a.jpg', { request, binary: true })));
});

test('egress caps: streamed size, content-length, gzip bomb, timeout, no redirects, code-only errors', async () => {
  const big = Array.from({ length: 20 }, () => 'x'.repeat(100));
  await assert.rejects(egress.fetchPublic('https://api.adsb.lol/a', { maxBytes: 1000, request: fakeRequest(respond(200, big)) }), { code: 'EGRESS_RESPONSE_TOO_LARGE' });
  await assert.rejects(egress.fetchPublic('https://api.adsb.lol/a', { maxBytes: 1000, request: fakeRequest(respond(200, ['x'], { 'content-length': '5000' })) }), { code: 'EGRESS_RESPONSE_TOO_LARGE' });
  const bomb = zlib.gzipSync(Buffer.alloc(200000, 0x41));
  await assert.rejects(egress.fetchPublic('https://tie.digitraffic.fi/a', { maxBytes: 10000, request: fakeRequest(respond(200, [bomb], { 'content-encoding': 'gzip' })) }), { code: 'EGRESS_RESPONSE_TOO_LARGE' });
  assert.equal(await egress.fetchPublic('https://tie.digitraffic.fi/a', { request: fakeRequest(respond(200, [zlib.gzipSync('{"ok":1}')], { 'content-encoding': 'gzip' })) }), '{"ok":1}');
  let hung = null; const t0 = Date.now();
  await assert.rejects(egress.fetchPublic('https://api.adsb.lol/a', { timeoutMs: 60, request: fakeRequest(({ req }) => { hung = req; }) }), { code: 'EGRESS_TIMEOUT' });
  assert.ok(Date.now() - t0 < 2000); assert.equal(hung.destroyed, true);
  await assert.rejects(egress.fetchPublic('https://api.adsb.lol/a', { request: fakeRequest(respond(302, [], { location: 'https://10.0.0.1/' })) }), { code: 'UPSTREAM_REDIRECT_REFUSED' });
  await assert.rejects(egress.fetchPublic('https://api.adsb.lol/a', { request: fakeRequest(respond(401, [])) }), { code: 'UPSTREAM_AUTH_REJECTED' });
  await assert.rejects(egress.fetchPublic('https://api.adsb.lol/a', { request: fakeRequest(respond(503, ['down'])) }), { code: 'UPSTREAM_HTTP_503' });
  await assert.rejects(egress.fetchPublic('https://api.tomtom.com/a?key=s3cret', { request: fakeRequest(({ req }) => req.emit('error', Object.assign(Error('connect ECONNREFUSED https://api.tomtom.com/a?key=s3cret'), { code: 'ECONNREFUSED' }))) }),
    e => e.code === 'EGRESS_NETWORK_ERROR' && !/s3cret/.test(e.message));
});

test('egress address policy: public feeds public-only; Owner cameras LAN ok, loopback/link-local refused', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) assert.equal(egress.isPublicAddress(ip), false, ip);
  for (const ip of ['8.8.8.8', '2606:4700::1111']) assert.equal(egress.isPublicAddress(ip), true, ip);
  for (const ip of ['192.168.1.20', '10.0.0.5', '172.20.1.1', 'fd00::5', '8.8.8.8']) assert.equal(egress.isCameraAddress(ip), true, ip);
  for (const ip of ['127.0.0.1', '169.254.169.254', '::1', 'fe80::1', '0.0.0.0', '224.0.0.1']) assert.equal(egress.isCameraAddress(ip), false, ip);
  await assert.rejects(new Promise((res, rej) => egress.guardedLookup('localhost', { all: true }, (e, a) => (e ? rej(e) : res(a)))), { code: 'EGRESS_PRIVATE_ADDRESS' });
  for (const u of ['http://127.0.0.1/snap.jpg', 'http://localhost/x', 'http://169.254.169.254/latest', 'http://user:pw@192.168.1.2/x', 'ftp://192.168.1.2/x'])
    await assert.rejects(egress.fetchCamera(u, { request: () => { throw Error('must not connect'); } }), e => /EGRESS_PRIVATE_ADDRESS|CAMERA_URL_REFUSED/.test(e.code), u);
  const seen = [], jpeg = fs.readFileSync(path.join(FX, 'tfl-sample.jpg'));
  let n401 = 0;
  const basicCam = fakeRequest(x => (n401++ === 0 ? respond(401, [], { 'www-authenticate': 'Basic realm="cam"' }) : respond(200, [jpeg]))(x), seen);
  assert.ok((await egress.fetchCamera('http://192.168.1.20/snap.jpg', { username: 'admin', password: 'pw', request: basicCam })).equals(jpeg));
  assert.equal(seen[0].headers.authorization, undefined, 'no credentials before the camera challenges');
  assert.equal(seen[1].headers.authorization, 'Basic ' + Buffer.from('admin:pw').toString('base64'));
  const mj = Buffer.concat([Buffer.from('--frame\r\nContent-Type: image/jpeg\r\n\r\n'), jpeg, Buffer.from('\r\n--frame\r\n'), jpeg]);
  assert.ok((await egress.fetchCamera('http://192.168.1.20/mjpeg', { mjpeg: true, request: fakeRequest(respond(200, [mj])) })).equals(jpeg), 'first MJPEG frame');
  for (const id of Object.keys(FEEDS)) if (FEEDS[id].url) assert.ok(egress.HOSTS.includes(new URL(FEEDS[id].url({ lat: 1, lon: 2, radiusKm: 100 }, sanitizeSettings())).hostname), id);
  assert.ok(egress.HOSTS.every(h => /^[a-z0-9.-]+$/.test(h)), 'exact hostnames only');
});

test('core-host loopback guard (DAMAR_EGRESS=loopback) admits only allowlisted hosts on 443', () => {
  const net = require('node:net'), original = net.Socket.prototype.connect, passed = [];
  net.Socket.prototype.connect = function (o) { passed.push(o.host + ':' + o.port); return this; };
  try {
    const denied = require('../src/core-host/core-host.cjs').installEgressGuard(egress.HOSTS);
    const sock = { destroy() {} }, connect = net.Socket.prototype.connect;
    for (const [host, port] of [['earthquake.usgs.gov', 443], ['earthquake.usgs.gov', 80], ['evil.example', 443], ['127.0.0.1', 29643], ['192.168.1.5', 443]]) connect.call(sock, { host, port });
    assert.deepEqual(passed, ['earthquake.usgs.gov:443', '127.0.0.1:29643']);
    assert.deepEqual(denied.map(d => d.host + ':' + d.port), ['earthquake.usgs.gov:80', 'evil.example:443', '192.168.1.5:443']);
  } finally { net.Socket.prototype.connect = original; }
});

test('recorded fixtures parse into bounded records', () => {
  const q = FEEDS.earthquakes.parse(fixture(FIXTURE_FOR.earthquakes));
  assert.equal(q.length, 25); assert.ok(q[0].magnitude >= q[q.length - 1].magnitude);
  const w = FEEDS.weather.parse(fixture('metno.json'))[0]; assert.deepEqual([w.temperatureC, w.windKmh, w.humidityPct, w.precipitationMm, w.symbol], [25.7, 6.1, 94.6, 0.4, 'lightrainshowers_night']);
  const om = FEEDS.openMeteo.parse(fixture('open-meteo.json'))[0]; assert.deepEqual([om.temperatureC, om.windKmh], [28, 2.7]);
  const g = FEEDS.disasters.parse(fixture('gdacs.json'));
  assert.ok(g.length >= 6 && g.every(e => e.type && Number.isFinite(e.lat))); assert.ok(g.some(e => e.type === 'TC'), 'GDACS carries tropical cyclones (all basins)');
  assert.equal(FEEDS.airQuality.parse(fixture(FIXTURE_FOR.airQuality))[0].usAqi, 175);
  const iss = FEEDS.satellites.parse(fixture(FIXTURE_FOR.satellites)).find(x => x.noradId === '25544');
  assert.ok(iss.inclinationDeg === 51.63 && iss.perigeeKm > 350 && iss.apogeeKm < 450);
  assert.equal(FEEDS.launches.parse(fixture(FIXTURE_FOR.launches)).length, 5);
  assert.deepEqual(FEEDS.cyclones.parse(fixture('nhc.json')), [], 'recorded NHC feed (no active storms)');
  const c = FEEDS.cyclones.parse(fixture('nhc-sample.json'))[0];
  assert.deepEqual([c.name, c.classification, c.intensityKt, c.lat, c.lon], ['Fixture', 'HU', 110, 28.6, -71.3]);
  const fires = parseFirmsCsv(fixture('firms-area.csv'));
  assert.equal(fires.length, 2); assert.equal(fires[1].frpMw, 12.8); assert.equal(fires[0].acquired, '2026-11-21T06:12Z');
  assert.throws(() => parseFirmsCsv('Invalid MAP_KEY.'), { code: 'UPSTREAM_KEY_REJECTED' });
  assert.throws(() => FEEDS.weather.parse('<html>'), SyntaxError);
});

test('aircraft: full public identifiers incl. military; LADD/PIA withheld', () => {
  const raw = JSON.parse(fixture(FIXTURE_FOR.flights)), out = FEEDS.flights.parse(JSON.stringify(raw));
  const sjv = out.find(x => x.callsign === 'SJV914');
  assert.deepEqual([sjv.hex, sjv.registration, sjv.type, sjv.military], ['8a08c0', 'PK-SJS', 'A320', false]);
  const mil = FEEDS.military.parse(fixture(FIXTURE_FOR.military));
  assert.ok(mil.length > 0 && mil.some(a => a.military && a.hex && a.callsign), 'military aircraft shown with identifiers');
  assert.equal(redactAircraft({ hex: 'a1b2c3', flight: 'N123AB', lat: 1, lon: 2, dbFlags: 8 }), null, 'LADD withheld');
  assert.equal(redactAircraft({ hex: 'a1b2c3', flight: 'X', lat: 1, lon: 2, dbFlags: 4 }), null, 'PIA withheld');
  assert.equal(redactAircraft({ hex: 'ae1234', flight: 'RCH123', lat: 1, lon: 2, dbFlags: 1 }).military, true);
  const mixed = FEEDS.flights.parse(JSON.stringify({ ac: [...raw.ac, { hex: 'abcdef', lat: 1, lon: 1, dbFlags: 8 }, { hex: 'abcde0', lat: 1, lon: 1, dbFlags: 4 }] }));
  assert.equal(mixed.withheld, 2); assert.ok(!JSON.stringify(mixed).includes('abcdef'));
  assert.ok(!/squawk|ownOp/.test(JSON.stringify(out)));
});

test('vessels: identifiers only for commercial ship types; pleasure/unknown anonymous', () => {
  const v = vesselsFrom(fixture('aisstream-messages.jsonl').trim().split('\n').map(l => JSON.parse(l)));
  const cargo = v.find(x => x.mmsi === '525005123');
  assert.deepEqual([cargo.name, cargo.imo, cargo.callSign, cargo.shipType], ['KM SINAR BINTAN', '9123456', 'PKAB', 70]);
  const text = JSON.stringify(v);
  for (const s of ['525999888', 'MY LITTLE BOAT', 'YB1XX', '525111222', 'UNKNOWN TYPE']) assert.ok(!text.includes(s), s + ' anonymised');
  assert.equal(v.anonymous, 2); assert.equal(v.length, 3);
  assert.ok(v.filter(x => !x.mmsi).every(x => Math.abs(x.lat * 100 - Math.round(x.lat * 100)) < 1e-9), 'anonymous positions rounded');
});

function settingsStore(initial) { let s = sanitizeSettings(initial); return { mataDewa: () => ({ mataDewa: s }), set: v => { s = mergeSettings(s, v); } }; }
function memKeyStore() { const m = new Map(); return { m, has: id => m.has(id), load: id => m.get(id) ?? null, save: (id, k) => { if (!/^[a-z0-9-]{1,40}$/.test(id)) throw Error('bad id'); m.set(id, k); }, forget: id => m.delete(id) }; }
function routes(store, deps) {
  const mataDewa = createMataDewa({ settings: store, ...deps });
  return { mataDewa, handler: require('../src/core-host/r9-routes.cjs').createR9Routes({ directory: tmp(), credentials: { owner: 'owner-token', requester: 'requester-token' }, hub: {},
    registry: { active: () => ({ id: 'x', executable: false }), list: () => ({ providers: [] }) }, mataDewa }) };
}
async function call(handler, method, p, { token = 'owner-token', body } = {}) {
  const raw = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
  const req = Readable.from(raw ? [Buffer.from(raw)] : []);
  Object.assign(req, { method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(raw ? { 'content-type': 'application/json', 'content-length': String(raw.length) } : {}) } });
  let status, text, headers;
  await handler(req, { writeHead(s, h) { status = s; headers = h; }, end(t) { text = t; }, headersSent: false }, new URL('http://127.0.0.1' + p));
  return { status, headers, body: /json/.test(headers?.['content-type'] || '') ? JSON.parse(text) : text };
}
const fixtureFetch = calls => async (url, o = {}) => {
  calls.push(url); const h = new URL(url).hostname;
  if (h === 'auth.opensky-network.org') { assert.match(o.body, /grant_type=client_credentials/); return fixture('opensky-token.json'); }
  if (h === 'opensky-network.org') { assert.equal(o.headers.authorization, 'Bearer fixture-access-token-not-a-secret'); return fixture('opensky-states.json'); }
  if (h === 'firms.modaps.eosdis.nasa.gov') return fixture('firms-area.csv');
  if (h === 'api.tomtom.com') return fixture('tomtom-flow.json');
  if (h === 'api.openaq.org') { assert.equal(o.headers['x-api-key'], 'OPENAQKEY0123456'); return fixture(url.includes('/latest') ? 'openaq-latest.json' : 'openaq-locations.json'); }
  calls.ua = o.headers?.['user-agent'];
  if (url.endsWith('/v2/mil')) return fixture(FIXTURE_FOR.military);
  const id = Object.keys(FIXTURE_FOR).find(k => FEEDS[k].host === h); return fixture(FIXTURE_FOR[id]);
};
const fakeWs = urls => async (url, sub) => { urls.push([url, sub]); return fixture('aisstream-messages.jsonl').trim().split('\n').map(l => JSON.parse(l)); };

test('routes: auth, read-only public feeds, envelope, consent gate, 405/413/404', async () => {
  const calls = [], store = settingsStore(), { handler: r } = routes(store, { fetch: fixtureFetch(calls) });
  assert.deepEqual((await call(r, 'GET', '/api/r9/mata-dewa/status', { token: null })).body, { success: false, error: 'AUTHENTICATION_REQUIRED' });
  const st = await call(r, 'GET', '/api/r9/mata-dewa/status', { token: 'requester-token' });
  assert.equal(st.status, 200); assert.equal(st.body.data.consent, false); assert.equal(st.body.data.alpr.engine, undefined, 'requester sees no ALPR detail');
  for (const m of ['POST', 'PUT', 'DELETE']) assert.equal((await call(r, m, '/api/r9/mata-dewa/status')).status, 405);
  assert.equal((await call(r, 'GET', '/api/r9/mata-dewa/status?x=1')).status, 405);
  assert.equal((await call(r, 'GET', '/api/r9/mata-dewa/status', { body: '{"a":1}' })).status, 413);
  assert.equal((await call(r, 'GET', '/api/r9/mata-dewa/feeds/nope')).status, 404);
  assert.equal((await call(r, 'GET', '/api/r9/mata-dewa/feeds/__proto__')).status, 404);
  assert.equal((await call(r, 'GET', '/api/r9/mata-dewa/feeds/earthquakes')).body.error, 'MATA_DEWA_CONSENT_REQUIRED');
  assert.equal(calls.length, 0, 'nothing fetched without consent');
  store.set({ consent: true });
  assert.equal((await call(r, 'GET', '/api/r9/mata-dewa/feeds/flights')).body.error, 'FEED_DISABLED');
  for (const id of ['earthquakes', 'weather', 'disasters', 'satellites', 'launches']) {
    const res = await call(r, 'GET', '/api/r9/mata-dewa/feeds/' + id, { token: 'requester-token' });
    assert.equal(res.status, 200, id); assert.equal(res.body.data.results[0].state, 'OK', id);
  }
  const n = calls.length; await call(r, 'GET', '/api/r9/mata-dewa/feeds/earthquakes'); assert.equal(calls.length, n, 'cached');
});

test('Owner-key feeds: Owner-only write, never read back, used only toward their own host', async () => {
  const calls = [], wsCalls = [], keyStore = memKeyStore(), store = settingsStore({ consent: true, feeds: ['opensky', 'vessels', 'fires', 'traffic'] });
  const { handler: r } = routes(store, { fetch: fixtureFetch(calls), ws: fakeWs(wsCalls), keyStore });
  const st = (await call(r, 'GET', '/api/r9/mata-dewa/status')).body.data.feeds.find(f => f.id === 'fires');
  assert.deepEqual(st.credential, { fields: ['apiKey'], signupUrl: 'https://firms.modaps.eosdis.nasa.gov/api/map_key/', hasKey: false });
  const need = await call(r, 'GET', '/api/r9/mata-dewa/feeds/fires');
  assert.deepEqual([need.status, need.body.error, need.body.data.signupUrl], [409, 'FEED_KEY_REQUIRED', 'https://firms.modaps.eosdis.nasa.gov/api/map_key/']);
  assert.equal((await call(r, 'POST', '/api/r9/mata-dewa/keys/fires', { token: 'requester-token', body: { apiKey: 'abcd1234efgh' } })).status, 403);
  assert.equal((await call(r, 'GET', '/api/r9/mata-dewa/keys/fires')).status, 405);
  for (const bad of [{ apiKey: 'x' }, { apiKey: 'has space key' }, { apiKey: 'abcd1234', extra: 1 }, { clientId: 'a' }])
    assert.equal((await call(r, 'POST', '/api/r9/mata-dewa/keys/fires', { body: bad })).body.error, 'FEED_KEY_INVALID');
  const secrets = { fires: 'FIRMSKEY0123456789', traffic: 'TOMTOMKEY0123456789', vessels: 'AISKEY0123456789' };
  for (const [f, k] of Object.entries(secrets)) assert.deepEqual((await call(r, 'POST', '/api/r9/mata-dewa/keys/' + f, { body: { apiKey: k } })).body.data, { feed: f, hasKey: true });
  await call(r, 'POST', '/api/r9/mata-dewa/keys/opensky', { body: { clientId: 'client-id-1', clientSecret: 'CLIENTSECRET0123' } });
  assert.equal(keyStore.m.get('matadewa-opensky'), 'client-id-1\nCLIENTSECRET0123');
  let all = '';
  for (const f of ['opensky', 'vessels', 'fires', 'traffic']) { const res = await call(r, 'GET', '/api/r9/mata-dewa/feeds/' + f); assert.equal(res.body.data.results[0].state, 'OK', f); all += JSON.stringify(res.body); }
  all += JSON.stringify((await call(r, 'GET', '/api/r9/mata-dewa/status')).body);
  for (const k of [...Object.values(secrets), 'CLIENTSECRET0123']) assert.ok(!all.includes(k), 'key never returned');
  assert.ok(calls.some(u => u.includes('/FIRMSKEY0123456789/')) && calls.some(u => u.includes('key=TOMTOMKEY0123456789')));
  assert.ok(calls.filter(u => u.includes('FIRMSKEY')).every(u => new URL(u).hostname === 'firms.modaps.eosdis.nasa.gov'), 'key goes only to its own host');
  assert.equal(wsCalls[0][0], 'wss://stream.aisstream.io/v0/stream'); assert.equal(wsCalls[0][1].APIKey, 'AISKEY0123456789');
  const sky = await call(r, 'GET', '/api/r9/mata-dewa/feeds/opensky');
  assert.equal(sky.body.data.results[0].items.find(a => a.hex === 'ae1234').altitudeFt, 29528);
  assert.deepEqual((await call(r, 'POST', '/api/r9/mata-dewa/keys/fires', { body: { forget: true } })).body.data, { feed: 'fires', hasKey: false });
  assert.equal(keyStore.has('matadewa-fires'), false);
});

test('AIS WebSocket window: allowlisted wss only, auth error surfaced, bounded', async () => {
  await assert.rejects(wsWindow('wss://evil.example/x', {}), { code: 'EGRESS_HOST_NOT_ALLOWED' });
  await assert.rejects(wsWindow('ws://stream.aisstream.io/v0/stream', {}), { code: 'EGRESS_HOST_NOT_ALLOWED' });
  class FakeWS { constructor(url) { this.url = url; setImmediate(() => this.onopen()); } send(s) { this.sent = JSON.parse(s); const lines = fixture('aisstream-messages.jsonl').trim().split('\n'); setImmediate(() => lines.forEach(l => this.onmessage({ data: Buffer.from(l) }))); } close() {} }
  assert.equal((await wsWindow('wss://stream.aisstream.io/v0/stream', { APIKey: 'k' }, { windowMs: 50, WebSocketImpl: FakeWS })).length, 5);
  assert.equal((await wsWindow('wss://stream.aisstream.io/v0/stream', {}, { windowMs: 50, maxMessages: 2, WebSocketImpl: FakeWS })).length, 2);
  class AuthFail extends FakeWS { send() { setImmediate(() => this.onmessage({ data: '{"error":"Api Key Is Not Valid"}' })); } }
  await assert.rejects(wsWindow('wss://stream.aisstream.io/v0/stream', {}, { windowMs: 200, WebSocketImpl: AuthFail }), { code: 'UPSTREAM_AUTH_REJECTED' });
});

test('feed cache persists across restart, bounded, respects interval; stale-with-last-good on failure', async () => {
  const dir = tmp(), cacheFile = path.join(dir, 'mata-dewa-cache.json'); let t = 1e12, calls = 0, fail = false;
  const store = settingsStore({ consent: true, feeds: ['earthquakes'] });
  const fetch = async () => { calls++; if (fail) throw Error('getaddrinfo https://x/?token=s3cret'); return fixture(FIXTURE_FOR.earthquakes); };
  const a = createMataDewa({ settings: store, now: () => t, fetch, cacheFile });
  assert.equal((await a.feed('earthquakes')).results[0].state, 'OK');
  await new Promise(r => setTimeout(r, 700));
  assert.ok(fs.statSync(cacheFile).size < 8 * 1024 * 1024);
  const b = createMataDewa({ settings: store, now: () => t + 1000, fetch, cacheFile });
  assert.equal((await b.feed('earthquakes')).results[0].count, 25); assert.equal(calls, 1, 'restart served from persisted cache');
  fail = true; t += 301000;
  const stale = (await b.feed('earthquakes')).results[0];
  assert.deepEqual([stale.state, stale.error, stale.count], ['STALE', 'FEED_FAILED', 25]); assert.ok(!JSON.stringify(stale).includes('s3cret'));
  fs.writeFileSync(cacheFile, '{not json'); assert.doesNotThrow(() => createMataDewa({ settings: store, cacheFile }));
});

test('settings: mataDewa.* allowlist + validation in Core settings', () => {
  const file = path.join(tmp(), 'core-settings.json'), s = createCoreSettings({ file, isProtected: () => false });
  assert.equal(s.view().mataDewa.consent, false); assert.deepEqual(s.view().mataDewa.cctvSources, []); assert.equal(s.view().mataDewa.alprRetentionDays, 30);
  const bad = [{ consent: 'yes' }, { feeds: ['earthquakes', 'cctv'] }, { feeds: ['weather', 'weather'] }, { unknown: 1 }, { refreshSec: { launches: 60 } }, { refreshSec: { flights: 10 } },
    { areas: [{ id: 'a', name: 'A', lat: 91, lon: 0, radiusKm: 10 }] }, { areas: [{ id: 'a', name: '<script>', lat: 0, lon: 0, radiusKm: 10 }] },
    { areas: Array.from({ length: 5 }, (_, i) => ({ id: 'a' + i, name: 'A', lat: 0, lon: 0, radiusKm: 10 })) }, { satelliteGroup: 'starlink' },
    { cctvSources: ['random-cams'] }, { cctvNoticeAt: 'yesterday' }, { alprRetentionDays: 0 }, { alprRetentionDays: 400 }, { alprIntervalSec: 1 }, { cameras: [] }, { contactUrl: 'http://x.example' }, { contactUrl: 'https://x.example/ a' }, { contactUrl: 'javascript:alert(1)' }, null, []];
  for (const v of bad) assert.throws(() => s.update({ mataDewa: v }), e => e.status === 400 && e.message === 'MATA_DEWA_SETTINGS_INVALID', JSON.stringify(v));
  assert.equal(s.view().revision, 0);
  s.update({ mataDewa: { consent: true, refreshSec: { flights: 45 }, cctvSources: ['tfl-london'], cctvNoticeAt: '2026-11-21T12:00:00.000Z', alprRetentionDays: 14 } });
  const v = createCoreSettings({ file, isProtected: () => false }).mataDewa().mataDewa;
  assert.deepEqual([v.consent, v.refreshSec.flights, v.cctvSources[0], v.cctvNoticeAt, v.alprRetentionDays, v.alprNoticeAt], [true, 45, 'tfl-london', '2026-11-21T12:00:00.000Z', 14, null]);
});

test('product User-Agent: neutral by default, Owner contact appended only when set; no personal identifiers', async () => {
  assert.equal(egress.userAgent(''), 'DAMAR/1.0');
  assert.equal(egress.userAgent('https://example.org/contact'), 'DAMAR/1.0 (+https://example.org/contact)');
  const calls = [], store = settingsStore({ consent: true, feeds: ['weather'] });
  const md = createMataDewa({ settings: store, fetch: fixtureFetch(calls) });
  await md.feed('weather'); assert.equal(calls.ua, 'DAMAR/1.0');
  store.set({ contactUrl: 'mailto:ops@example.org', refreshSec: { weather: 600 } });
  const md2 = createMataDewa({ settings: store, fetch: fixtureFetch(calls) }); await md2.feed('weather'); assert.equal(calls.ua, 'DAMAR/1.0 (+mailto:ops@example.org)');
  for (const f of ['egress.cjs', 'feeds.cjs', 'index.cjs', 'cameras.cjs', 'alpr.cjs', 'alpr-engine.cjs', 'THIRD_PARTY_NOTICES.md', 'FEATURE_MATRIX.md'])
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'src', 'mata-dewa', f), 'utf8'), /jrxid|Aether|C:[\\/]Workspace/i, f + ' has no personal or local-path references');
});

test('OpenAQ (Owner key): nearest station readings, key only in its own header', async () => {
  const calls = [], keyStore = memKeyStore(); keyStore.save('matadewa-openaq', 'OPENAQKEY0123456');
  const md = createMataDewa({ settings: settingsStore({ consent: true, feeds: ['openaq'] }), fetch: fixtureFetch(calls), keyStore });
  const r = (await md.feed('openaq')).results[0];
  assert.equal(r.state, 'OK'); assert.equal(r.items[0].station, 'Jakarta Central');
  assert.deepEqual(r.items[0].readings.map(x => [x.parameter, x.value]), [['pm25', 41.5], ['o3', 0.021]]);
  assert.ok(calls.every(u => !u.includes('OPENAQKEY')), 'key never in a URL');
});

test('HTTP Digest: RFC 2617 vector, SHA-256 variant, and a real loopback Digest camera', async () => {
  const h = egress.digestHeader('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"',
    { username: 'Mufasa', password: 'Circle Of Life', uri: '/dir/index.html', cnonce: '0a4f113b' });
  assert.match(h, /response="6629fae49393a05397450978507c4ef1"/); assert.match(h, /opaque="5ccc069c403ebaf9f0171e9517f40e41"/);
  assert.match(egress.digestHeader('Digest realm="r", nonce="n", algorithm=SHA-256, qop="auth", Basic realm="x"', { username: 'u', password: 'p', uri: '/' }), /algorithm=SHA-256, response="[0-9a-f]{64}"/);
  assert.equal(egress.digestHeader('Digest realm="r"', { username: 'u', uri: '/' }), null, 'no nonce -> no header');
  // Real HTTP server implementing Digest (MD5, qop=auth) on loopback; the camera lookup is overridden only in this test.
  const crypto = require('node:crypto'), http = require('node:http'), jpeg = fs.readFileSync(path.join(FX, 'alpr-sample.jpg'));
  const md5 = x => crypto.createHash('md5').update(x).digest('hex'), nonce = crypto.randomBytes(8).toString('hex'); let unauthorized = 0;
  const server = http.createServer((req, res) => {
    const a = req.headers.authorization || '', p = {}; for (const m of a.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) p[m[1]] = m[2] ?? m[3];
    const ok = a.startsWith('Digest ') && p.response === md5(`${md5('admin:cam:S3cret!')}:${nonce}:${p.nc}:${p.cnonce}:auth:${md5('GET:' + req.url)}`);
    if (!ok) { unauthorized++; res.writeHead(401, { 'www-authenticate': `Digest realm="cam", qop="auth", nonce="${nonce}", algorithm=MD5` }); return res.end(); }
    res.writeHead(200, { 'content-type': 'image/jpeg' }); res.end(jpeg);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, lookup = (h, o, cb) => (typeof o === 'function' ? o : cb)(null, o?.all ? [{ address: '127.0.0.1', family: 4 }] : '127.0.0.1', 4);
  try {
    const got = await egress.fetchCamera(`http://cam.test:${port}/snap.jpg?ch=1`, { username: 'admin', password: 'S3cret!', lookup });
    assert.ok(got.equals(jpeg)); assert.equal(unauthorized, 1, 'one challenge, then authenticated');
    await assert.rejects(egress.fetchCamera(`http://cam.test:${port}/snap.jpg`, { username: 'admin', password: 'wrong', lookup }), { code: 'UPSTREAM_AUTH_REJECTED' });
  } finally { server.close(); }
});

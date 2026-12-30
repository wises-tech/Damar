'use strict';
// Mata Dewa cameras + ALPR + legal notices + Control view. No network: public camera lists/images are recorded
// fixtures (TfL, Fintraffic, 2026-11-21); Owner cameras are fake transports; ALPR uses an injected fake engine over
// a synthetic sample image (tests/fixtures/mata-dewa/alpr-sample.jpg); the real-engine test runs when the Owner-installed
// engine exists (plate-NNN203-cc0.jpg is CC0, plate-1510891-pd.jpg is public domain, both from Wikimedia Commons).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { Readable } = require('node:stream'), { EventEmitter } = require('node:events');
const { createMataDewa } = require('../src/mata-dewa/index.cjs');
const { createCameras, PUBLIC_SOURCES, findFfmpeg } = require('../src/mata-dewa/cameras.cjs');
const { sanitizeSettings, mergeSettings } = require('../src/mata-dewa/feeds.cjs');

const FX = path.join(__dirname, 'fixtures', 'mata-dewa');
const fx = n => fs.readFileSync(path.join(FX, n));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'md-cam-'));
const JPEG = fx('alpr-sample.jpg');
function settingsStore(initial) { let s = sanitizeSettings(initial); return { mataDewa: () => ({ mataDewa: s }), set: v => { s = mergeSettings(s, v); } }; }
function memKeyStore() { const m = new Map(); return { m, has: id => m.has(id), load: id => m.get(id) ?? null, save: (id, k) => { if (!/^[a-z0-9-]{1,40}$/.test(id)) throw Error('bad id'); m.set(id, k); }, forget: id => m.delete(id) }; }
const publicFetch = calls => async (url, o = {}) => {
  calls.push(url); const h = new URL(url).hostname;
  if (h === 'api.tfl.gov.uk') return fx('tfl-jamcams.json').toString();
  if (h === 'tie.digitraffic.fi') { assert.equal(o.headers['digitraffic-user'], 'DAMAR-MataDewa'); return fx('fintraffic-stations.json').toString(); }
  if (h === 's3-eu-west-1.amazonaws.com') return fx('tfl-sample.jpg');
  if (h === 'weathercam.digitraffic.fi') return fx('ft-sample.jpg');
  throw Object.assign(Error('EGRESS_HOST_NOT_ALLOWED'), { code: 'EGRESS_HOST_NOT_ALLOWED' });
};
function setup({ settings = {}, engine, fetchCamera, ffmpeg = null, spawnFn } = {}) {
  const profileDir = tmp(), keyStore = memKeyStore(), calls = [], camCalls = [];
  const store = settingsStore({ consent: true, ...settings });
  const cameras = createCameras({ profileDir, keyStore, fetchPublic: publicFetch(calls), ffmpeg, spawnFn,
    fetchCamera: fetchCamera || (async (url, o) => { camCalls.push([url, o]); return JPEG; }) });
  const md = createMataDewa({ settings: store, keyStore, profileDir, cameras, alprEngine: engine || { name: 'fake', available: async () => true, recognize: async () => [] } });
  const r9 = require('../src/core-host/r9-routes.cjs').createR9Routes({ directory: tmp(), credentials: { owner: 'owner-token', requester: 'requester-token' }, hub: {},
    registry: { active: () => ({ id: 'x', executable: false }), list: () => ({ providers: [] }) }, mataDewa: md });
  return { md, r9, store, keyStore, calls, camCalls, profileDir, cameras };
}
async function call(handler, method, p, { token = 'owner-token', body } = {}) {
  const raw = body === undefined ? null : JSON.stringify(body);
  const req = Readable.from(raw ? [Buffer.from(raw)] : []);
  Object.assign(req, { method, headers: { authorization: 'Bearer ' + token, ...(raw ? { 'content-type': 'application/json', 'content-length': String(raw.length) } : {}) } });
  let status, out, headers;
  await handler(req, { writeHead(s, h) { status = s; headers = h; }, end(t) { out = t; }, headersSent: false }, new URL('http://127.0.0.1' + p));
  return { status, headers, body: /json/.test(headers?.['content-type'] || '') ? JSON.parse(out) : out };
}

test('public cameras: documented sources only, region-enabled, consent-gated, latest still only', async () => {
  const { r9, store, calls } = setup({ settings: { consent: false } });
  assert.equal((await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/tfl-london', { token: 'requester-token' })).body.error, 'MATA_DEWA_CONSENT_REQUIRED');
  store.set({ consent: true });
  assert.equal((await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/tfl-london')).body.error, 'CAMERA_SOURCE_DISABLED');
  assert.equal((await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/someones-cams')).status, 404);
  store.set({ cctvSources: ['tfl-london', 'fintraffic'] });
  const tfl = await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/tfl-london', { token: 'requester-token' });
  assert.equal(tfl.status, 200); assert.equal(tfl.body.data.attribution, 'Powered by TfL Open Data');
  assert.ok(tfl.body.data.total > 5 && tfl.body.data.cameras.every(c => c.id && c.name && !('imageUrl' in c)));
  const ft = await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/fintraffic');
  assert.equal(ft.body.data.license, 'CC BY 4.0'); assert.match(ft.body.data.cameras[0].id, /^C\d+/);
  const id = tfl.body.data.cameras[0].id;
  const snap = await call(r9, 'GET', `/api/r9/mata-dewa/cameras/public/tfl-london/${id}/snapshot`, { token: 'requester-token' });
  assert.equal(snap.headers['content-type'], 'image/jpeg'); assert.ok(Buffer.from(snap.body).length > 1000 || snap.body.length > 1000);
  const frame = await call(r9, 'GET', `/api/r9/mata-dewa/cameras/public/tfl-london/${id}/frame`);
  assert.ok(Buffer.from(frame.body.data.jpeg, 'base64').equals(fx('tfl-sample.jpg')));
  const n = calls.length; await call(r9, 'GET', `/api/r9/mata-dewa/cameras/public/tfl-london/${id}/frame`); assert.equal(calls.length, n, 'still cached for 60 s');
  assert.ok(calls.every(u => require('../src/mata-dewa/egress.cjs').checkUrl(u)), 'every public camera URL passes the allowlist');
  assert.equal(PUBLIC_SOURCES['tfl-london'].parse(JSON.stringify([{ id: 'X1', commonName: 'evil', additionalProperties: [{ key: 'imageUrl', value: 'https://evil.example/x.jpg' }] }])).length, 0, 'image URLs off the allowlist are dropped');
});

test('own cameras: Owner-only, notice-gated, credentials DPAPI store never read back, LAN only for registered URLs', async () => {
  const { r9, store, keyStore, camCalls, profileDir } = setup();
  assert.equal((await call(r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'add', name: 'Gate', kind: 'snapshot', url: 'http://192.168.1.20/snap.jpg' } })).body.error, 'CCTV_NOTICE_REQUIRED');
  store.set({ cctvNoticeAt: new Date().toISOString() });
  assert.equal((await call(r9, 'POST', '/api/r9/mata-dewa/cameras', { token: 'requester-token', body: { action: 'add', name: 'Gate', kind: 'snapshot', url: 'http://192.168.1.20/snap.jpg' } })).status, 403);
  for (const [body, err] of [[{ action: 'add', name: 'Bad', kind: 'snapshot', url: 'http://admin:pw@192.168.1.20/s.jpg' }, 'CAMERA_URL_REFUSED'], [{ action: 'add', name: 'Bad', kind: 'snapshot', url: 'http://127.0.0.1:29643/api/r9/settings' }, 'EGRESS_PRIVATE_ADDRESS'],
    [{ action: 'add', name: 'Bad', kind: 'rtsp', url: 'http://192.168.1.20/' }, 'CAMERA_URL_REFUSED'], [{ action: 'add', name: '<b>', kind: 'snapshot', url: 'http://192.168.1.20/' }, 'CAMERA_NAME_INVALID'],
    [{ action: 'add', name: 'Gate', kind: 'snapshot', url: 'http://192.168.1.20/s.jpg', alpr: true }, 'ALPR_NOTICE_REQUIRED'], [{ action: 'scan', range: '192.168.1.0/24' }, 'ACTION_INVALID']])
    assert.equal((await call(r9, 'POST', '/api/r9/mata-dewa/cameras', { body })).body.error, err, JSON.stringify(body));
  const add = await call(r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'add', name: 'Gate', kind: 'snapshot', url: 'http://192.168.1.20/snap.jpg', username: 'admin', password: 'S3cretPw!' } });
  assert.equal(add.status, 200); const cam = add.body.data;
  assert.deepEqual([cam.hasCredential, 'password' in cam, 'username' in cam], [true, false, false]);
  assert.equal(JSON.parse(keyStore.m.get('matadewa-cam-' + cam.id.slice(4))).password, 'S3cretPw!');
  const disk = fs.readFileSync(path.join(profileDir, 'cameras.json'), 'utf8'); assert.ok(!disk.includes('S3cretPw!') && !disk.includes('admin'));
  const list = await call(r9, 'GET', '/api/r9/mata-dewa/cameras'); assert.equal(list.body.data.own.length, 1); assert.ok(!JSON.stringify(list.body).includes('S3cretPw!'));
  assert.deepEqual((await call(r9, 'GET', '/api/r9/mata-dewa/cameras', { token: 'requester-token' })).body.data.own, [], 'requester never sees own cameras');
  assert.equal((await call(r9, 'GET', `/api/r9/mata-dewa/cameras/own/${cam.id}/frame`, { token: 'requester-token' })).status, 403);
  const fr = await call(r9, 'GET', `/api/r9/mata-dewa/cameras/own/${cam.id}/frame`);
  assert.ok(Buffer.from(fr.body.data.jpeg, 'base64').equals(JPEG));
  assert.deepEqual([camCalls[0][0], camCalls[0][1].username, camCalls[0][1].password], ['http://192.168.1.20/snap.jpg', 'admin', 'S3cretPw!']);
  assert.ok(!JSON.stringify(fr.body).includes('S3cretPw!'));
  await call(r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'remove', id: cam.id } });
  assert.equal(keyStore.m.size, 0, 'credential forgotten with the camera');
});

test('RTSP via optional ffmpeg: refused without ffmpeg; loopback refused; argv built without shell', async () => {
  const none = setup({ settings: { cctvNoticeAt: new Date().toISOString() } });
  const a = await call(none.r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'add', name: 'Drive', kind: 'rtsp', url: 'rtsp://192.168.1.30:554/stream1' } });
  assert.equal((await call(none.r9, 'GET', `/api/r9/mata-dewa/cameras/own/${a.body.data.id}/frame`)).body.error, 'FFMPEG_NOT_FOUND');
  const spawned = [];
  const spawnFn = (exe, args, opts) => { const i = args.indexOf('-i'); spawned.push({ exe, args, opts, secret: args.includes('concat') ? fs.readFileSync(args[i + 1], 'utf8') : null }); const p = new EventEmitter(); p.stdout = new EventEmitter(); p.kill = () => {}; setImmediate(() => { p.stdout.emit('data', JPEG); p.emit('close', 0); }); return p; };
  const ff = setup({ settings: { cctvNoticeAt: new Date().toISOString() }, ffmpeg: 'C:\\tools\\ffmpeg.exe', spawnFn });
  const b = await call(ff.r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'add', name: 'Drive', kind: 'rtsp', url: 'rtsp://192.168.1.30:554/stream1', username: 'u', password: 'p@ss' } });
  const fr = await call(ff.r9, 'GET', `/api/r9/mata-dewa/cameras/own/${b.body.data.id}/frame`);
  assert.equal(fr.status, 200); assert.equal(spawned[0].exe, 'C:\\tools\\ffmpeg.exe'); assert.equal(spawned[0].opts.shell, undefined);
  assert.ok(!spawned[0].args.join(' ').includes('p%40ss') && !spawned[0].args.join(' ').includes('p@ss'), 'credentials never on the command line');
  const cf = spawned[0].args[spawned[0].args.indexOf('-i') + 1];
  assert.deepEqual(spawned[0].args.slice(spawned[0].args.indexOf('-f'), spawned[0].args.indexOf('-f') + 2), ['-f', 'concat']);
  assert.equal(spawned[0].secret, "ffconcat version 1.0\nfile 'rtsp://u:p%40ss@192.168.1.30:554/stream1'\noption rtsp_transport tcp\noption timeout 8000000\n"); assert.ok(!fs.existsSync(cf), 'one-shot credential file removed after ffmpeg exits');
  const c = await call(ff.r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'add', name: 'Loop', kind: 'rtsp', url: 'rtsp://127.0.0.1:8554/x' } });
  assert.equal((await call(ff.r9, 'GET', `/api/r9/mata-dewa/cameras/own/${c.body.data.id}/frame`)).body.error, 'EGRESS_PRIVATE_ADDRESS');
  assert.equal(findFfmpeg({ DAMAR_USER_PATH: tmp() }), null);
});

test('ALPR: own cameras only, notice-gated, log + crops + watchlist alerts, dedupe, retention purge, export/delete', async () => {
  let t = Date.parse('2026-11-21T12:00:00Z'); const seen = [];
  const engine = { name: 'fake', available: async () => true, recognize: async jpeg => { seen.push(jpeg); return [{ plate: 'b 1234-xyz', confidence: 0.91, crop: JPEG.toString('base64') }, { plate: '??', confidence: 0.99 }, { plate: 'D5678AB', confidence: 0.2 }]; } };
  const s = setup({ engine, settings: { cctvNoticeAt: new Date(t).toISOString() } });
  s.md.alpr.stop();
  const cam = (await call(s.r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'add', name: 'Gate', kind: 'snapshot', url: 'http://192.168.1.20/snap.jpg' } })).body.data;
  assert.equal((await call(s.r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'update', id: cam.id, alpr: true } })).body.error, 'ALPR_NOTICE_REQUIRED');
  await s.md.alpr.tick(); assert.equal(seen.length, 0, 'no ALPR without notice and toggle');
  s.store.set({ alprNoticeAt: new Date(t).toISOString() });
  assert.equal((await call(s.r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'update', id: cam.id, alpr: true } })).body.data.alpr, true);
  assert.equal((await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { token: 'requester-token', body: { action: 'watchlist-add', plate: 'B1234XYZ' } })).status, 403);
  assert.equal((await call(s.r9, 'GET', '/api/r9/mata-dewa/alpr', { token: 'requester-token' })).status, 403);
  assert.equal((await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { body: { action: 'watchlist-add', plate: '!', note: 'x' } })).body.error, 'PLATE_INVALID');
  await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { body: { action: 'watchlist-add', plate: 'B 1234 XYZ', note: 'delivery van <script>' } });
  await s.md.alpr.tick(); await s.md.alpr.tick();
  assert.ok(seen[0].equals(JPEG));
  let a = (await call(s.r9, 'GET', '/api/r9/mata-dewa/alpr')).body.data;
  assert.equal(a.entries.length, 1, 'low-confidence/invalid reads dropped, same plate deduped');
  assert.deepEqual([a.entries[0].plate, a.entries[0].cameraName, a.entries[0].crop], ['B1234XYZ', 'Gate', true]);
  assert.equal(a.alerts.length, 1); assert.equal(a.alerts[0].note, 'delivery van script');
  assert.equal((await call(s.r9, 'GET', '/api/r9/mata-dewa/status', { token: 'requester-token' })).body.data.alpr.unacknowledgedAlerts, 1, 'alert count for Control/notch');
  const crop = await call(s.r9, 'GET', `/api/r9/mata-dewa/alpr/crops/${a.entries[0].id}/frame`); assert.ok(Buffer.from(crop.body.data.jpeg, 'base64').equals(JPEG));
  const ex = (await call(s.r9, 'GET', '/api/r9/mata-dewa/alpr/export')).body.data; assert.equal(ex.entries.length, 1); assert.equal(ex.retentionDays, 30);
  await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { body: { action: 'ack-alerts' } });
  assert.equal((await call(s.r9, 'GET', '/api/r9/mata-dewa/alpr/alerts')).body.data.unacknowledged, 0);
  // Retention: an entry older than the retention period is purged with its crop.
  const logFile = path.join(s.profileDir, 'alpr', 'log.jsonl');
  const old = { id: 'alpr_00000000000000aa', t: '2026-09-01T00:00:00.000Z', plate: 'OLD1', confidence: 0.9, camera: cam.id, cameraName: 'Gate', crop: true };
  fs.appendFileSync(logFile, JSON.stringify(old) + '\n'); fs.writeFileSync(path.join(s.profileDir, 'alpr', 'crops', old.id + '.jpg'), JPEG);
  const reloaded = createMataDewa({ settings: s.store, profileDir: s.profileDir, cameras: s.cameras, alprEngine: engine, now: () => t });
  assert.equal(reloaded.alpr.entries().length, 2); reloaded.alpr.purge();
  assert.deepEqual(reloaded.alpr.entries().map(e => e.plate), ['B1234XYZ']); assert.ok(!fs.existsSync(path.join(s.profileDir, 'alpr', 'crops', old.id + '.jpg')));
  reloaded.alpr.stop();
  assert.deepEqual((await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { body: { action: 'delete-all' } })).body.data, { deleted: 1 });
  assert.equal(fs.readdirSync(path.join(s.profileDir, 'alpr', 'crops')).length, 0);
  s.md.alpr.stop();
});

test('ALPR never touches public cameras and reports a missing engine honestly', async () => {
  const engine = { name: 'fast-alpr (MIT)', available: async () => false, recognize: async () => { throw Error('must not run'); } };
  const s = setup({ engine, settings: { cctvSources: ['tfl-london'], cctvNoticeAt: new Date().toISOString(), alprNoticeAt: new Date().toISOString() } });
  s.md.alpr.stop();
  const cam = (await call(s.r9, 'POST', '/api/r9/mata-dewa/cameras', { body: { action: 'add', name: 'Gate', kind: 'snapshot', url: 'http://192.168.1.20/snap.jpg', alpr: true } })).body.data;
  await s.md.alpr.tick();
  const st = (await call(s.r9, 'GET', '/api/r9/mata-dewa/alpr')).body.data.status;
  assert.deepEqual([st.available, st.enabledCameras, st.entries], [false, 1, 0]);
  assert.ok(!require('node:fs').readFileSync(require.resolve('../src/mata-dewa/alpr.cjs'), 'utf8').includes('publicSnapshot'), 'ALPR module has no path to public cameras');
  void cam;
});

test('Control view: registers, uses helpers.controlSession, English default, Indonesian strings, notices and key form', () => {
  const registered = {};
  global.DamarControl = { registerView: (id, def) => { registered[id] = def; } };
  delete require.cache[require.resolve('../src/control/views/mata-dewa.js')];
  const view = require('../src/control/views/mata-dewa.js');
  delete global.DamarControl;
  assert.equal(registered.matadewa, view.def);
  assert.deepEqual(Object.keys(view.STR.en).sort(), Object.keys(view.STR.id).sort(), 'every English string has an Indonesian translation');
  const control = require('../src/control/control.js');
  const md = createMataDewa({ settings: settingsStore({ consent: true, feeds: ['earthquakes', 'fires'], cctvSources: ['tfl-london'] }), keyStore: memKeyStore() });
  md.alpr.stop();
  const helpers = { escapeHtml: control.escapeHtml, statusBadgeHtml: (s, l) => '<span class="badge">' + control.escapeHtml(l || s) + '</span>', pageHeader: (k, t, s) => '<h1>' + t + '</h1>' + (s || ''),
    panel: (t, b) => '<section class="panel"><h2>' + control.escapeHtml(t) + '</h2>' + b + '</section>', table: (h, rows, e) => rows.length ? '<table class="data-table">' + rows.map(r => '<tr>' + r.join('') + '</tr>').join('') + '</table>' : e,
    kv: (l, v) => l + v, kvList: r => r.join(''), mono: v => control.escapeHtml(v), btn: (l, a) => '<button ' + a + '>' + l + '</button>', get: () => new Promise(() => {}), post: () => new Promise(() => {}), refresh: () => {}, state: () => ({ control: { held: {} } }), controlSession: () => Promise.resolve('x') };
  Object.assign(view.state, { status: md.status('owner'), lastLoad: Date.now(), lang: 'en' });
  let html = view.def.render(helpers);
  assert.doesNotMatch(html, /Not available in this release/);
  assert.match(html, /Add your key/); assert.match(html, /firms\.modaps\.eosdis\.nasa\.gov\/api\/map_key/); assert.match(html, /type="password"/);
  assert.match(html, /Camera privacy &amp; legal notice/); assert.match(html, /Powered by TfL Open Data/); assert.match(html, /ODbL/); assert.match(html, /non-commercial/);
  assert.match(html, /God's Eye View by Bilawal Sidhu \(MIT\)/);
  view.state.lang = 'id'; html = view.def.render(helpers);
  assert.match(html, /Tambahkan kunci Anda/); assert.match(html, /Pemberitahuan privasi/);
  const src = fs.readFileSync(require.resolve('../src/control/views/mata-dewa.js'), 'utf8');
  assert.match(src, /H\.controlSession\(\)/); assert.doesNotMatch(src, /\/api\/r9\/sessions'/, 'no duplicated session code');
});

test('public camera list: server-side search and pagination across the whole list; query validated', async () => {
  const { r9 } = setup({ settings: { cctvSources: ['tfl-london', 'fintraffic'] } });
  const all = (await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/fintraffic')).body.data;
  assert.equal(all.page, 1); assert.ok(all.total >= 30 && all.cameras.length === 24 && all.pages >= 2, JSON.stringify([all.total, all.pages]));
  const p2 = (await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/fintraffic?page=2')).body.data;
  assert.equal(p2.page, 2); assert.notDeepEqual(p2.cameras[0], all.cameras[0]);
  const name = all.cameras[3].name.split(' ')[0];
  const hit = (await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/fintraffic?q=' + encodeURIComponent(name.toUpperCase()))).body.data;
  assert.ok(hit.total >= 1 && hit.cameras.every(c => c.name.toLowerCase().includes(name.toLowerCase())));
  for (const bad of ['?page=0', '?page=x', '?q=' + 'a'.repeat(61), '?other=1', '?q=%07'])
    assert.equal((await call(r9, 'GET', '/api/r9/mata-dewa/cameras/public/fintraffic' + bad)).body.error, 'CAMERA_QUERY_INVALID', bad);
  assert.equal((await call(r9, 'GET', '/api/r9/mata-dewa/status?q=1')).status, 405, 'queries only on the list route');
});

test('ALPR alerts reach the activity feed via onAlert (requester: label only; owner: plate)', async () => {
  const relayed = [];
  const engine = { name: 'fake', available: async () => true, recognize: async () => [{ plate: 'B1234XYZ', confidence: 0.95 }] };
  const profileDir = tmp(), store = settingsStore({ consent: true, cctvNoticeAt: new Date().toISOString(), alprNoticeAt: new Date().toISOString() });
  const cameras = createCameras({ profileDir, keyStore: memKeyStore(), fetchCamera: async () => JPEG });
  const md = createMataDewa({ settings: store, profileDir, cameras, alprEngine: engine,
    onAlert: a => relayed.push({ kind: 'alert', source: 'mata-dewa', label: a.cameraName + ' · watchlist match', detail: a.plate }) });
  md.alpr.stop();
  const cam = cameras.register({ action: 'add', name: 'Gate', kind: 'snapshot', url: 'http://192.168.1.20/s.jpg', alpr: true });
  md.alpr.action({ action: 'watchlist-add', plate: 'B1234XYZ' });
  await md.alpr.tick();
  assert.deepEqual(relayed, [{ kind: 'alert', source: 'mata-dewa', label: 'Gate · watchlist match', detail: 'B1234XYZ' }]);
  // Same redaction the activity route applies for a requester (agent-turns.activity drops \`detail\`).
  const requesterView = relayed.map(({ detail, ...a }) => a);
  assert.ok(!JSON.stringify(requesterView).includes('B1234XYZ'));
  void cam;
});

test('ALPR engine adapter: worker protocol, no silent model download, Owner-consented install route', async () => {
  const { pythonEngine, PINS, WORKER_PY } = require('../src/mata-dewa/alpr-engine.cjs');
  assert.ok(PINS.every(p => /==\d/.test(p)), 'every package pinned'); assert.ok(PINS.includes('fast-alpr[onnx]==0.4.0'));
  assert.match(WORKER_PY, /MODELS_NOT_INSTALLED/); assert.doesNotMatch(WORKER_PY, /download_model/, 'the worker never downloads');
  const dir = tmp(); fs.mkdirSync(path.join(dir, 'venv', 'Scripts'), { recursive: true }); fs.writeFileSync(path.join(dir, 'venv', 'Scripts', 'python.exe'), '');
  const spawned = [];
  const spawnFn = (exe, args, opts) => {
    spawned.push({ exe, args, env: opts.env });
    const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter(); p.kill = () => p.emit('close', 1);
    p.stdin = { write: line => setImmediate(() => p.stdout.emit('data', JSON.stringify([{ plate: 'B1234XYZ', confidence: 0.93, detConfidence: 0.8, crop: '' }]) + '\n')), end: () => setImmediate(() => { p.stdout.emit('data', '{"fastAlpr":"0.4.0","detector":true,"ocr":true}\n'); p.emit('close', 0); }) };
    if (args.includes('-c') && args[args.indexOf('-c') + 1] === WORKER_PY) { p.stdin.end = () => {}; setImmediate(() => p.stdout.emit('data', '{"ready": true}\n')); }
    return p;
  };
  const eng = pythonEngine({ dir, spawnFn });
  assert.equal(await eng.available(), true); assert.equal(eng.status().versions.fastAlpr, '0.4.0');
  const reads = await eng.recognize(JPEG); assert.equal(reads[0].plate, 'B1234XYZ');
  const w = spawned.find(x => x.args.includes(WORKER_PY));
  assert.equal(w.env.USERPROFILE, path.join(dir, 'home'), 'models cached under the ALPR folder'); assert.equal(w.env.PATH, path.join(dir, 'venv', 'Scripts'));
  await eng.recognize(JPEG); assert.equal(spawned.filter(x => x.args.includes(WORKER_PY)).length, 1, 'one long-lived worker');
  eng.stop();
  // Route: install only by the Owner and only after the ALPR notice.
  let installs = 0;
  const fake = { name: 'fake', available: async () => false, recognize: async () => [], status: () => ({ installed: false }), install: async () => { installs++; return { installing: true }; }, INSTALL_HOSTS: ['pypi.org'] };
  const s = setup({ engine: fake, settings: { cctvNoticeAt: new Date().toISOString() } }); s.md.alpr.stop();
  assert.equal((await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { body: { action: 'install-engine' } })).body.error, 'ALPR_NOTICE_REQUIRED');
  s.store.set({ alprNoticeAt: new Date().toISOString() });
  assert.equal((await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { token: 'requester-token', body: { action: 'install-engine' } })).status, 403);
  const ok = await call(s.r9, 'POST', '/api/r9/mata-dewa/alpr', { body: { action: 'install-engine' } });
  assert.deepEqual([ok.status, ok.body.data.installing, installs], [202, true, 1]);
  assert.deepEqual((await call(s.r9, 'GET', '/api/r9/mata-dewa/status')).body.data.alpr.installHosts, ['pypi.org']);
});

test('real fast-alpr engine (runs only when the Owner-installed engine and models exist on this PC)', async t => {
  const { pythonEngine } = require('../src/mata-dewa/alpr-engine.cjs');
  const eng = pythonEngine({});
  if (!eng.dir || !(await eng.available())) return t.skip('ALPR engine/models not installed (Control: Install ALPR engine)');
  try {
    // Synthetic plate + a CC0 (Wikimedia, "German licence plate N-NN203") and a public-domain plate photo
    // ("1927 California license plate 1-510-891"); all three were read exactly in the 2026-11-22 evaluation.
    for (const [file, truth] of [['alpr-sample.jpg', 'B1234XYZ'], ['plate-NNN203-cc0.jpg', 'NNN203'], ['plate-1510891-pd.jpg', '1510891']]) {
      const reads = await eng.recognize(fx(file));
      const best = reads.map(r => ({ plate: require('../src/mata-dewa/alpr.cjs').normPlate(r.plate), c: r.confidence })).sort((a, b) => b.c - a.c)[0];
      assert.equal(best && best.plate, truth, file); assert.ok(best.c >= 0.5 && typeof reads[0].crop === 'string' && reads[0].crop.length > 100, file + ' confidence + crop');
    }
    assert.deepEqual(await eng.recognize(fx('ft-sample.jpg')).then(r => Array.isArray(r)), true, 'a frame without a readable plate is handled');
  } finally { eng.stop(); }
});

test('ALPR engine tolerates null options and a missing folder or venv (resolved lazily, no writes)', async () => {
  const { pythonEngine } = require('../src/mata-dewa/alpr-engine.cjs');
  assert.doesNotThrow(() => pythonEngine(null)); assert.doesNotThrow(() => pythonEngine());
  const dir = path.join(tmp(), 'does-not-exist');
  const eng = pythonEngine({ dir, spawnFn: () => { throw Error('must not spawn without a venv'); } });
  assert.equal(await eng.available(), false); assert.equal(eng.status().dir, dir); assert.equal(fs.existsSync(dir), false, 'checking never creates folders');
  await assert.rejects(eng.install(), { code: 'PYTHON_NOT_FOUND' });
  const md = createMataDewa({ settings: settingsStore({ consent: true }), python: null }); md.alpr.stop();
  assert.equal(md.status('owner').alpr.engine, 'fast-alpr 0.4.0 (MIT)');
});

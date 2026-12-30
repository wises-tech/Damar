'use strict';
// End-to-end RTSP: real ffmpeg (optional dependency; skipped when absent) against a loopback RTSP test camera
// (tests/mata-dewa-rtsp-server.cjs: Digest auth, TCP-interleaved only, RTP/JPEG). Loopback is allowed ONLY through the
// test-only `addressCheck` override; the product default still refuses it. No network beyond 127.0.0.1.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createCameras, findFfmpeg } = require('../src/mata-dewa/cameras.cjs');
const { startRtspServer } = require('./mata-dewa-rtsp-server.cjs');
const JPEG = fs.readFileSync(path.join(__dirname, 'fixtures', 'mata-dewa', 'alpr-sample.jpg'));
const ffmpeg = findFfmpeg();
function memKeyStore() { const m = new Map(); return { has: id => m.has(id), load: id => m.get(id) ?? null, save: (id, k) => m.set(id, k), forget: id => m.delete(id) }; }

test('RTSP camera with Digest credentials: one frame via ffmpeg, TCP only, credentials never on the command line', { skip: !ffmpeg && 'ffmpeg not found' }, async () => {
  const srv = await startRtspServer({ jpeg: JPEG, username: 'admin', password: "p@ss w'rd" });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-rtsp-')), argv = [];
  const spawnFn = (exe, args, opts) => { argv.push(args.join(' ')); return require('node:child_process').spawn(exe, args, opts); };
  try {
    const cams = createCameras({ profileDir, keyStore: memKeyStore(), ffmpeg, spawnFn, addressCheck: () => true });
    const cam = cams.register({ action: 'add', name: 'Drive', kind: 'rtsp', url: `rtsp://127.0.0.1:${srv.port}/stream`, username: 'admin', password: "p@ss w'rd" });
    const jpeg = await cams.ownSnapshot(cam.id, { maxAgeMs: 0 });
    assert.ok(jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg.length > 1000, 'a JPEG frame came back');
    assert.equal(srv.log.authorized, true, 'Digest credentials reached the camera');
    assert.ok(srv.log.transports.length && srv.log.transports.every(t => /RTP\/AVP\/TCP/.test(t)), 'only TCP-interleaved SETUP requests: ' + JSON.stringify(srv.log.transports));
    assert.ok(!argv[0].includes('admin') && !argv[0].includes('p%40ss') && !argv[0].includes('p@ss'), 'no credentials in ffmpeg argv');
    assert.equal(fs.readdirSync(path.join(profileDir, 'tmp')).length, 0, 'one-shot ffconcat file removed');
    // Product default (no override) still refuses loopback before ffmpeg is started.
    const prod = createCameras({ profileDir, keyStore: memKeyStore(), ffmpeg, spawnFn: () => { throw Error('must not spawn'); } });
    const pc = prod.register({ action: 'add', name: 'Loop', kind: 'rtsp', url: `rtsp://127.0.0.1:${srv.port}/stream` });
    await assert.rejects(prod.ownSnapshot(pc.id, { maxAgeMs: 0 }), { code: 'EGRESS_PRIVATE_ADDRESS' });
    // Wrong password: the camera keeps refusing and no frame is returned.
    const bad = cams.register({ action: 'add', name: 'Bad', kind: 'rtsp', url: `rtsp://127.0.0.1:${srv.port}/stream`, username: 'admin', password: 'nope' });
    await assert.rejects(cams.ownSnapshot(bad.id, { maxAgeMs: 0 }), { code: 'CAMERA_NO_FRAME' });
  } finally { await srv.close(); }
});

test('RTSP → real ALPR end to end (runs when ffmpeg and the Owner-installed ALPR engine exist)', { skip: !ffmpeg && 'ffmpeg not found' }, async t => {
  const { pythonEngine } = require('../src/mata-dewa/alpr-engine.cjs');
  const { createAlpr } = require('../src/mata-dewa/alpr.cjs');
  const engine = pythonEngine({});
  if (!(await engine.available())) return t.skip('ALPR engine not installed');
  const srv = await startRtspServer({ jpeg: JPEG });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-rtsp-alpr-')), alerts = [];
  try {
    const cams = createCameras({ profileDir, keyStore: memKeyStore(), ffmpeg, addressCheck: () => true });
    cams.register({ action: 'add', name: 'Gate', kind: 'rtsp', url: `rtsp://127.0.0.1:${srv.port}/stream`, alpr: true });
    const alpr = createAlpr({ profileDir, cameras: cams, engine, settings: () => ({ cctvNoticeAt: 'x', alprNoticeAt: 'x', alprRetentionDays: 30, alprIntervalSec: 15 }), onAlert: a => alerts.push(a), setTimer: () => ({}) });
    alpr.action({ action: 'watchlist-add', plate: 'B1234XYZ', note: 'test' });
    await alpr.tick();
    const e = alpr.entries()[0];
    assert.deepEqual([e && e.plate, e && e.cameraName, e && e.crop], ['B1234XYZ', 'Gate', true]);
    assert.equal(alerts.length, 1); assert.equal(alerts[0].plate, 'B1234XYZ');
  } finally { engine.stop(); await srv.close(); }
});

'use strict';
// Release launcher (release/damar.cjs): signed update-manifest verification and Core session retention.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');

const data = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'damar-release-launcher-')));
process.env.DAMAR_DATA_ROOT = data;
process.env.DAMAR_KEEP_SESSIONS = '3';
const { verifyUpdate, newer, pruneSessions } = require('../release/damar.cjs');
test.after(() => fs.rmSync(data, { recursive: true, force: true }));

test('update manifest: valid signature accepted, tampering and wrong key refused', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const bytes = Buffer.from(JSON.stringify({ product: 'DAMAR', version: '1.2.0', installer: { url: 'https://example.invalid/DAMAR-Setup-1.2.0.exe', sha256: 'a'.repeat(64) } }));
  const sig = crypto.sign(null, bytes, privateKey).toString('base64');
  const r = verifyUpdate(bytes, sig, pem, '1.0.0');
  assert.equal(r.updateAvailable, true); assert.equal(r.latest, '1.2.0');
  assert.equal(verifyUpdate(bytes, sig, pem, '1.2.0').updateAvailable, false);
  const tampered = Buffer.from(bytes.toString().replace('1.2.0', '9.9.9'));
  assert.throws(() => verifyUpdate(tampered, sig, pem, '1.0.0'), /UPDATE_SIGNATURE_INVALID/);
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => verifyUpdate(bytes, sig, other, '1.0.0'), /UPDATE_SIGNATURE_INVALID/);
  const http = Buffer.from(JSON.stringify({ product: 'DAMAR', version: '1.2.0', installer: { url: 'http://example.invalid/x.exe', sha256: 'a'.repeat(64) } }));
  assert.throws(() => verifyUpdate(http, crypto.sign(null, http, privateKey).toString('base64'), pem, '1.0.0'), /UPDATE_MANIFEST_INVALID/);
  assert.equal(newer('1.10.0', '1.9.9'), true); assert.equal(newer('1.0.0', '1.0.0'), false);
});

test('session retention keeps the newest N, never the active or an unrecovered crash', () => {
  const sessions = path.join(data, 'sessions');
  const mk = (name, files) => { const d = path.join(sessions, name); fs.mkdirSync(d, { recursive: true }); for (const f of files) fs.writeFileSync(path.join(d, f), '{}'); return d; };
  const finishedOld = mk('core-20260101-000001', ['STARTED.json', 'FINISHED.json']);
  const crashed = mk('core-20260101-000002', ['STARTED.json']);             // crashed, never recovered: keep
  const recovered = mk('core-20260101-000003', ['STARTED.json']);           // crashed, recovered from now: removable
  const neverStarted = mk('core-20260101-000004', []);
  const finishedNew = mk('core-20260101-000005', ['STARTED.json', 'FINISHED.json']);
  const newest = mk('core-20260101-000006', ['STARTED.json', 'FINISHED.json']);
  const active = mk('core-20260101-000007', ['STARTED.json']);
  const other = mk('not-a-core-dir', []);
  pruneSessions(active, recovered);
  for (const d of [finishedOld, recovered, neverStarted]) assert.equal(fs.existsSync(d), false, d);
  for (const d of [crashed, finishedNew, newest, active, other]) assert.equal(fs.existsSync(d), true, d);
});

test('Core child environment: production by default, test only with the offline fixtures', () => {
  const host = require('../src/core-host/core-host.cjs');
  const saved = process.env.DAMAR_CORE_TEST_FIXTURES;
  try {
    delete process.env.DAMAR_CORE_TEST_FIXTURES;
    assert.equal(host.cleanEnvironment(path.join(data, 'probe')).NODE_ENV, 'production');
    process.env.DAMAR_CORE_TEST_FIXTURES = '1';
    assert.equal(host.cleanEnvironment(path.join(data, 'probe')).NODE_ENV, 'test');
  } finally { if (saved === undefined) delete process.env.DAMAR_CORE_TEST_FIXTURES; else process.env.DAMAR_CORE_TEST_FIXTURES = saved; }
});
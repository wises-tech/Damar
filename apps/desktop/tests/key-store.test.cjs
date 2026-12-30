'use strict';
// DPAPI key store: a remembered key round-trips for this user, only ciphertext is on disk, a blob moved to another
// connection or tampered with does not decrypt (no key), forgetting deletes it. Synthetic keys only.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { createKeyStore } = require('../src/core-host/key-store.cjs');
const python = String(process.env.PATH || '').split(path.delimiter).filter(d => d && !/WindowsApps/i.test(d)).map(d => path.join(d, 'python.exe')).find(f => fs.existsSync(f));

test('remembered keys are DPAPI ciphertext on disk and fail closed when moved or tampered', { skip: !python && 'python not found' }, () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'damar-keys-')), 'keys');
  const store = createKeyStore({ dir, python }), key = 'sk-synthetic-' + crypto.randomBytes(12).toString('hex');
  assert.equal(store.has('my-router'), false); assert.equal(store.load('my-router'), null);
  store.save('my-router', key);
  const blob = fs.readFileSync(path.join(dir, 'my-router.dpapi'));
  assert.ok(!blob.includes(Buffer.from(key)) && !blob.toString('utf8').includes(key) && !Buffer.from(blob.toString(), 'base64').includes(Buffer.from(key)), 'no plaintext on disk');
  assert.deepEqual(fs.readdirSync(dir), ['my-router.dpapi'], 'no temp or plaintext files left');
  assert.equal(store.load('my-router'), key);
  fs.copyFileSync(path.join(dir, 'my-router.dpapi'), path.join(dir, 'cloud-openai.dpapi'));
  assert.equal(store.load('cloud-openai'), null, 'per-provider entropy: a moved blob does not decrypt');
  const b = Buffer.from(blob.toString(), 'base64'); b[b.length - 5] ^= 0xff; fs.writeFileSync(path.join(dir, 'cloud-openai.dpapi'), b.toString('base64'));
  assert.equal(store.load('cloud-openai'), null, 'tampered blob is no key');
  store.forget('my-router'); assert.equal(store.has('my-router'), false); assert.equal(store.load('my-router'), null);
  assert.throws(() => store.save('../evil', key), /UNKNOWN_PROVIDER/);
  assert.throws(() => createKeyStore({ dir, python: null }).save('my-router', key), /KEY_STORE_UNAVAILABLE/);
});

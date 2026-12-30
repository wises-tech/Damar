'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createUserWitness } = require('../src/core-host/user-witness.cjs');
const { createModelGrants } = require('../src/core-host/model-grants.cjs');
function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-witness-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const directory = path.join(base, 'session'), root = path.join(base, 'authority'); fs.mkdirSync(directory);
  let time = 1000;
  const options = { directory, candidate: __dirname, port: 29992, ownerAuthority: 'offline-owner-authority-'.repeat(3), now: () => time };
  const make = () => createModelGrants({ ...options, witness: createUserWitness({ root, now: () => time }) });
  const input = { approval: 'owner-test', provider: 'my-router', baseUrl: 'http://localhost:8080/v1', model: 'vendor/model-a', expiresAt: 5000, limits: { completions: 2, maxTokens: 16, totalTokens: 1000 } };
  return { directory, root, make, input, journal: path.join(directory, 'model-grants.jsonl'), tick: () => { time += 10; } };
}
test('user witness anchors grants outside the session and survives restart', t => {
  const { root, make, input, tick } = setup(t);
  assert.equal(make().view().revision, 0);
  assert.equal(fs.existsSync(root), false, 'empty journal needs no anchor');
  tick(); assert.equal(make().grant(input).effective, true);
  tick(); assert.equal(make().view().revision, 1);
  tick(); assert.equal(make().revoke('owner-revoke').grant, null);
  tick(); assert.equal(make().view().revision, 2);
});
test('restored older journal is detected as rollback', t => {
  const { make, input, journal, tick } = setup(t);
  tick(); make().grant(input);
  const old = fs.readFileSync(journal);
  tick(); make().revoke('owner-revoke');
  fs.writeFileSync(journal, old);
  tick(); assert.throws(() => make().view(), /ROLLBACK_AUTHORITY/);
});
test('deleted anchor with a non-empty journal fails closed', t => {
  const { root, make, input, tick } = setup(t);
  tick(); make().grant(input);
  fs.rmSync(root, { recursive: true, force: true });
  tick(); assert.throws(() => make().view(), /ROLLBACK_AUTHORITY/);
});
test('witness refuses non-sequential or mismatched advances', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-witness-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const w = createUserWitness({ root, now: () => 1000 }), scope = 'a'.repeat(64), d1 = 'b'.repeat(64), d2 = 'c'.repeat(64);
  assert.equal(w.advance(scope, { revision: 0, digest: null }, { revision: 2, digest: d1 }), false);
  assert.equal(w.advance(scope, { revision: 1, digest: d1 }, { revision: 2, digest: d2 }), false);
  assert.equal(w.advance(scope, { revision: 0, digest: null }, { revision: 1, digest: d1 }), true);
  assert.equal(w.advance(scope, { revision: 0, digest: null }, { revision: 1, digest: d2 }), false);
  assert.equal(w.verify(scope, { revision: 1, digest: d1 }), true);
  assert.equal(w.verify('../x', { revision: 0, digest: null }), false);
});

'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { openAdmission, provisionAdmission } = require('../src/core-host/protected-admission.cjs');
function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-admission-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const options = { directory, scopeId: 'a'.repeat(64), now: () => 1000 };
  provisionAdmission({ ...options, limits: { attempts: 2, tokens: 100, costMicros: 10 } });
  const engine = openAdmission(options); engine.advance(0, 'b'.repeat(64), 2000);
  return { options, engine, reservation: { revision: 1, requestId: 'req1', requestDigest: 'c'.repeat(64), tokens: 50, costMicros: 5 } };
}
test('separate authority retains revocation despite restoring Core journal and fails stale scope', t => {
  const { options, engine } = setup(t);
  const coreFile = path.join(options.directory, 'untrusted-core-journal'); fs.writeFileSync(coreFile, 'old-valid-grant');
  engine.revoke(1); fs.writeFileSync(coreFile, 'old-valid-grant');
  const restored = openAdmission(options);
  assert.equal(restored.status().revoked, true);
  assert.throws(() => restored.advance(1, 'd'.repeat(64), 2000), /STALE/);
  assert.throws(() => openAdmission({ ...options, scopeId: 'e'.repeat(64) }).status(), /UNCERTAIN/);
});
test('reservation before dispatch survives reopen, no replay/refund and conservative exhaustion', t => {
  const { options, engine, reservation } = setup(t);
  engine.reserve(reservation);
  const restarted = openAdmission(options);
  assert.throws(() => restarted.reserve({ ...reservation, requestId: 'req2' }), /UNCERTAIN/);
  assert.throws(() => restarted.settle({ requestId: 'req1', tokens: null, costMicros: null }), /UNCERTAIN/);
  restarted.settle({ requestId: 'req1', tokens: 1, costMicros: 1 });
  assert.equal(restarted.status().tokens, 50);
  assert.throws(() => restarted.reserve(reservation), /INVALID/);
  restarted.reserve({ ...reservation, requestId: 'req2' });
  restarted.settle({ requestId: 'req2', tokens: 2, costMicros: 2 });
  assert.throws(() => restarted.reserve({ ...reservation, requestId: 'req3' }), /EXHAUSTED/);
});
test('missing, torn, corrupt, locked and reversed-clock state never auto-recovers', t => {
  const { options, engine, reservation } = setup(t);
  fs.writeFileSync(path.join(options.directory, 'admission.lock'), '');
  assert.throws(() => engine.reserve(reservation), /LOCKED/);
  fs.unlinkSync(path.join(options.directory, 'admission.lock'));
  assert.throws(() => openAdmission({ ...options, now: () => 999 }).status(), /CLOCK/);
  const file = path.join(options.directory, 'admission.jsonl');
  fs.appendFileSync(file, '{'); assert.throws(() => engine.status(), /UNCERTAIN/);
  fs.unlinkSync(file); assert.throws(() => openAdmission(options), /NOT_PROVISIONED/);
});
test('competing authority process cannot bypass exclusive lock', t => {
  const { options, engine } = setup(t);
  fs.writeFileSync(path.join(options.directory, 'admission.lock'), 'held');
  const script = `const {openAdmission}=require(${JSON.stringify(require.resolve('../src/core-host/protected-admission.cjs'))});try{openAdmission(${JSON.stringify({ directory: options.directory, scopeId: options.scopeId })}).revoke(1);process.exit(2)}catch(e){process.exit(e.message==='ADMISSION_LOCKED_OR_UNCERTAIN'?0:3)}`;
  assert.equal(require('node:child_process').spawnSync(process.execPath, ['-e', script], { timeout: 10000 }).status, 0);
  fs.unlinkSync(path.join(options.directory, 'admission.lock')); assert.equal(engine.status().revision, 1);
});

test('authority process exit after fsync leaves durable reservation and locked recovery', t => {
  const { options, reservation } = setup(t);
  const script = `const fs=require('node:fs');const original=fs.fsyncSync;let n=0;fs.fsyncSync=function(fd){original(fd);if(++n===2)process.exit(73)};const {openAdmission}=require(${JSON.stringify(require.resolve('../src/core-host/protected-admission.cjs'))});openAdmission({...${JSON.stringify({ directory: options.directory, scopeId: options.scopeId })},now:()=>1000}).reserve(${JSON.stringify(reservation)});`;
  assert.equal(require('node:child_process').spawnSync(process.execPath, ['-e', script], { timeout: 10000 }).status, 73);
  assert.throws(() => openAdmission(options).status(), /LOCKED/);
  assert.equal(fs.existsSync(path.join(options.directory, 'admission.lock')), false, 'OS deleted the held lock object on crash');
  assert.equal(fs.existsSync(path.join(options.directory, 'admission.uncertain')), true, 'durable marker survives crash');
  const rows = fs.readFileSync(path.join(options.directory, 'admission.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.at(-1).pending.requestId, reservation.requestId);
  assert.equal(rows.at(-1).attempts, 1);
});
test('journal identity replacement and hard links are rejected by the actual admission engine', t => {
  const { options, engine } = setup(t);
  const file = path.join(options.directory, 'admission.jsonl');
  fs.linkSync(file, file + '.link');
  assert.throws(() => engine.status(), /OBJECT_CHANGED/);
  assert.throws(() => openAdmission(options), /OBJECT_UNSAFE/);
  fs.unlinkSync(file + '.link');
  fs.renameSync(file, file + '.old');
  fs.copyFileSync(file + '.old', file);
  assert.throws(() => engine.status(), /OBJECT_CHANGED/);
});
test('journal replacement between open and validation fails closed', t => {
  const { options, engine } = setup(t);
  const file = path.join(options.directory, 'admission.jsonl'), original = fs.openSync;
  fs.openSync = function (target, flags, ...rest) {
    if (target === file && flags === 'r') {
      fs.renameSync(file, file + '.old'); fs.copyFileSync(file + '.old', file);
    }
    return original(target, flags, ...rest);
  };
  try { assert.throws(() => engine.status(), /OBJECT_CHANGED/); }
  finally { fs.openSync = original; }
});
test('uncertain journal write retains reconciliation lock rather than accepting a replay', t => {
  const { options, engine } = setup(t), original = fs.writeSync;
  fs.writeSync = () => { throw Error('INJECTED_IO_FAILURE'); };
  try { assert.throws(() => engine.revoke(1), /INJECTED_IO_FAILURE/); }
  finally { fs.writeSync = original; }
  assert.equal(fs.existsSync(path.join(options.directory, 'admission.uncertain')), true);
  assert.equal(fs.existsSync(path.join(options.directory, 'admission.lock')), false);
  assert.throws(() => engine.status(), /LOCKED_OR_UNCERTAIN/);
  assert.throws(() => engine.revoke(1), /LOCKED_OR_UNCERTAIN/);
});
test('held lock and marker cannot be renamed, replaced or unlinked; release deletes only the held objects', t => {
  const { options, engine } = setup(t), original = fs.writeSync, seen = {};
  const lock = path.join(options.directory, 'admission.lock'), marker = path.join(options.directory, 'admission.uncertain');
  const script = `const fs=require('node:fs');const r={};for(const p of ${JSON.stringify([lock, marker])}){for(const [k,f] of [['rename',()=>fs.renameSync(p,p+'.moved')],['unlink',()=>fs.unlinkSync(p)],['open',()=>fs.openSync(p,'r')]]){try{f();r[p+k]='ALLOWED'}catch(e){r[p+k]=e.code}}}process.stdout.write(JSON.stringify(r))`;
  fs.writeSync = function (...args) {
    if (!seen.done) {
      seen.done = true;
      for (const [k, f] of [['rename', () => fs.renameSync(lock, lock + '.moved')], ['unlink', () => fs.unlinkSync(lock)]]) { try { f(); seen[k] = 'ALLOWED'; } catch (e) { seen[k] = e.code; } }
      seen.other = JSON.parse(require('node:child_process').spawnSync(process.execPath, ['-e', script], { timeout: 10000 }).stdout);
    }
    return original.apply(this, args);
  };
  try { assert.equal(engine.revoke(1).revoked, true); } finally { fs.writeSync = original; }
  assert.deepEqual([seen.rename, seen.unlink], ['EBUSY', 'EBUSY']);
  assert.ok(Object.values(seen.other).every(code => code === 'EBUSY'), JSON.stringify(seen.other));
  assert.deepEqual(fs.readdirSync(options.directory), ['admission.jsonl']);
  assert.equal(engine.status().revision, 2);
});

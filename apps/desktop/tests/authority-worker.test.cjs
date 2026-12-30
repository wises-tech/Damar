'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawnSync } = require('node:child_process');
const { provisionAdmission } = require('../src/core-host/protected-admission.cjs');
test('service worker reuses admission engine and denies scope, bypass and missing state', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-worker-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scopeId = 'a'.repeat(64), file = path.join(directory, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ directory, scopeId }));
  provisionAdmission({ directory, scopeId, limits: { attempts: 1, tokens: 10, costMicros: 1 } });
  const call = request => {
    const run = spawnSync(process.execPath, [path.join(__dirname, '../src/core-host/authority-worker.cjs'), file], { input: JSON.stringify(request), encoding: 'utf8', timeout: 10000 });
    return JSON.parse(run.stdout);
  };
  assert.equal(call({ scopeId, operation: 'status' }).data.revoked, true);
  assert.equal(call({ scopeId: 'b'.repeat(64), operation: 'status' }).error, 'AUTHORITY_SCOPE_MISMATCH');
  for (const operation of ['dispatch', 'reserve', 'settle', 'provision']) assert.equal(call({ scopeId, operation }).error, 'AUTHORITY_PROVIDER_CONTRACT_UNAVAILABLE');
  assert.equal(call({ scopeId, operation: 'advance', revision: 0, digest: 'c'.repeat(64), expiresAt: Date.now() + 10000 }).success, true);
  assert.equal(call({ scopeId, operation: 'revoke', revision: 0 }).error, 'ADMISSION_STALE_OR_INVALID');
  assert.equal(call({ scopeId, operation: 'revoke', revision: 1 }).data.revoked, true);
  fs.unlinkSync(path.join(directory, 'admission.jsonl'));
  assert.equal(call({ scopeId, operation: 'status' }).error, 'ADMISSION_NOT_PROVISIONED');
});

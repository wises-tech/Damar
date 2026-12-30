'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { IntentStore, validate } = require('../src/cli/intents.cjs');
const scratch = TEST_SCRATCH + '/oneshot-20261113-212021';
test('unknown outcomes remain held after client restart without age expiry', () => {
  const directory = fs.mkdtempSync(path.join(scratch, 'cli-intents-'));
  const store = new IntentStore(directory);
  const record = store.begin({ sessionId: 'test-session', runtimeId: 'test-runtime', action: 'execute' });
  assert.equal(store.list().length, 1);
  assert.throws(() => new IntentStore(directory).begin({ sessionId: 'other', runtimeId: 'other', action: 'execute' }), /HELD/);
  const target = path.join(directory, record.operationId + '.json');
  fs.writeFileSync(target, JSON.stringify({ ...record, createdAt: 0 }));
  assert.equal(new IntentStore(directory).list()[0].state, 'HELD');
});
test('extra fields and credentials cannot enter intent schema', () => {
  assert.throws(() => validate({ schema: 1, operationId: 'x', sessionId: 'y', runtimeId: 'z', action: 'plan', state: 'HELD', createdAt: 1, credential: 'test-only' }));
});
test('corruption is a fail-closed hold, not an empty store', () => {
  const directory = fs.mkdtempSync(path.join(scratch, 'cli-corrupt-'));
  fs.writeFileSync(path.join(directory, 'bad.json'), '{');
  assert.throws(() => new IntentStore(directory).list(), /CORRUPT_INTENT_HOLD_REQUIRED/);
});

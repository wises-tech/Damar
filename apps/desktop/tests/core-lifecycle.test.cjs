'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lifecycle = require('../src/core-host/core-lifecycle.cjs');
const { coreEndpoint } = require('../src/cli/core-endpoint.cjs');

test('Core lifecycle status is atomically persisted and excludes arbitrary fields', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-lifecycle-'));
  const file = path.join(dir, 'core-lifecycle.json');
  lifecycle.writeStatus(file, { state: 'READY', reason: 'SAFE', attempt: 2, token: 'must-not-persist' });
  assert.deepEqual(lifecycle.readStatus(file), { state: 'READY', updatedAt: lifecycle.readStatus(file).updatedAt, reason: 'SAFE', attempt: 2 });
  assert.equal(fs.readFileSync(file, 'utf8').includes('must-not-persist'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Core restart bridge requires a bounded supervisor reservation before commit', async () => {
  class FakeProcess extends EventEmitter {
    connected = true;
    messages = [];
    send(message, callback) { this.messages.push(message); callback?.(); }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-lifecycle-'));
  const proc = new FakeProcess();
  const bridge = lifecycle.createChildBridge({ processRef: proc, file: path.join(dir, 'status.json'), ackTimeoutMs: 50 });
  const pending = bridge.reserve();
  const request = proc.messages.at(-1);
  assert.equal(request.type, 'R7R3_RESTART_RESERVE');
  proc.emit('message', { type: 'R7R3_RESTART_RESERVED', requestId: request.requestId });
  const reservation = await pending;
  assert.equal(reservation, request.requestId);
  assert.equal(bridge.commit(reservation), true);
  assert.equal(proc.messages.at(-1).type, 'R7R3_RESTART_COMMIT');
  assert.equal(await bridge.reserve(), null, 'a supervisor that does not acknowledge must fail closed at the deadline');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Core endpoint can be isolated on a distinct loopback port and rejects non-loopback URLs', () => {
  assert.equal(coreEndpoint('http://127.0.0.1:29624'), 'http://127.0.0.1:29624');
  assert.throws(() => coreEndpoint('http://example.com:29624'), /CORE_ENDPOINT_INVALID/);
  assert.throws(() => coreEndpoint('http://127.0.0.1:29624/private'), /CORE_ENDPOINT_INVALID/);
});

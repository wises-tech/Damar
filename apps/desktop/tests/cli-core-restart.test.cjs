'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { restartCoreSession, writeCliResumeMarker } = require('../src/cli/core-restart.cjs');

test('/restart orchestrator asks the Core restart command, waits for READY, then reattaches the same CLI session', async () => {
  const calls = [], history = { id: 'a'.repeat(64), async flush() { calls.push('flush'); }, async attach(id) { calls.push(['attach', id]); } };
  let reads = 0, syncs = 0, confirmations = 0;
  const engine = {
    async dispatch(parsed, options) { calls.push(['dispatch', parsed.action, parsed.op]); await options.confirmOwner({ action: 'core restart' }); return { state: 'CORE_RESTART_ACCEPTED' }; },
    client: { async r9(route) { calls.push(route); reads++; return { ok: true, body: { success: true, data: { state: { state: reads < 2 ? 'RESTARTING' : 'READY' } } } }; } },
  };
  const result = await restartCoreSession({ engine, history, sessions: { sync() { syncs++; } }, confirmOwner: async () => { confirmations++; return true; }, pollMs: 0 });
  assert.equal(result.state, 'READY');
  assert.equal(confirmations, 1);
  assert.equal(syncs, 1);
  assert.deepEqual(calls.slice(0, 2), ['flush', ['dispatch', 'core', 'restart']]);
  assert.deepEqual(calls.slice(-1), [['attach', 'a'.repeat(64)]]);
});

test('/restart orchestrator fails closed without restarting the CLI when Core restart is refused', async () => {
  let attached = false;
  const engine = { async dispatch() { throw Error('CORE_RESTART_BLOCKED_OUTSTANDING_WORK'); }, client: { async r9() { throw Error('MUST_NOT_POLL'); } } };
  await assert.rejects(restartCoreSession({ engine, history: { id: 'b'.repeat(64), async flush() {}, async attach() { attached = true; } }, confirmOwner: async () => true }), /CORE_RESTART_BLOCKED_OUTSTANDING_WORK/);
  assert.equal(attached, false);
});

test('CLI restart marker contains only the validated session id for launcher resume', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-cli-resume-'));
  try {
    const id = 'c'.repeat(64), file = writeCliResumeMarker(dir, id);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { sessionId: id });
    assert.throws(() => writeCliResumeMarker(dir, 'not-a-session'), /CLI_RESTART_MARKER_INVALID/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

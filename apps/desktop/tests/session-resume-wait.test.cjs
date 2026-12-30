'use strict';
// Resume after a crash: attach waits while the dead window's lease runs out (telling the Owner), then succeeds;
// it never takes a session from a window that keeps its lease (gives up at the deadline); other errors are not retried.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { SessionHistory } = require('../src/cli/session-history.cjs');
const ID = 'a'.repeat(64);
const fake = answers => { const calls = []; return { calls, client: { r9: async route => { calls.push(route); const a = answers.shift(); return a === 'ok' ? { ok: true, body: { success: true, data: { sessionId: ID, conversation: [] } } } : { ok: false, status: a === 'busy' ? 409 : 404, body: { success: false, error: a === 'busy' ? 'SESSION_ATTACHED_ELSEWHERE' : 'SESSION_NOT_FOUND' } }; } } }; };

test('waits for an expiring lease, then attaches', async () => {
  const { client, calls } = fake(['busy', 'busy', 'ok']); const h = new SessionHistory(client), waits = [];
  const d = await h.attach(ID, { onWait: s => waits.push(s) });
  assert.equal(d.sessionId, ID); assert.equal(calls.length, 3); assert.equal(waits.length, 2); assert.ok(waits.every(s => s > 0 && s <= 16));
  clearInterval(h.timer);
});

test('a window that keeps its lease is never displaced; other errors fail at once', async () => {
  const realNow = Date.now; let shift = 0; Date.now = () => realNow() + shift;
  try {
    const { client, calls } = fake(Array(50).fill('busy')); const h = new SessionHistory(client);
    const p = h.attach(ID, { onWait: () => { shift += 9000; } });
    await assert.rejects(p, /SESSION_ATTACHED_ELSEWHERE/); assert.ok(calls.length <= 3);
  } finally { Date.now = realNow; }
  const { client, calls } = fake(['missing']); await assert.rejects(new SessionHistory(client).attach(ID), /SESSION_NOT_FOUND/); assert.equal(calls.length, 1);
});

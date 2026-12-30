'use strict';
// A permission card answered on Damar Notch closes in the CLI; a late CLI answer (409 PERMISSION_NOT_PENDING) is not an error.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { runTurn } = require('../src/cli/agent-turn.cjs');
const TURN = 'turn-11111111-2222-3333-4444-555555555555';
const tr = (id, en) => en;
function harness(events, { decision, permissionStatus = 200 } = {}) {
  const posts = [];
  const rl = { messages: [], render() {}, approval: null,
    confirmPermission(card) { return decision ? Promise.resolve(decision) : new Promise(resolve => { rl.approval = { agent: true, card, resolve }; }); },
    dismissPermission() { const p = rl.approval; if (!p) return; rl.approval = null; p.resolve('external'); } };
  const client = { sessionId: 'a'.repeat(64),
    async r9(route, opts = {}) {
      if (route === '/api/r9/turns') return { ok: true, status: 202, body: { success: true, data: { turnId: TURN } } };
      posts.push({ route, body: opts.body });
      return permissionStatus === 200 ? { ok: true, status: 200, body: { success: true, data: {} } } : { ok: false, status: 409, body: { success: false, error: 'PERMISSION_NOT_PENDING' } };
    },
    // Same contract as ServiceClient.turnEvents: one awaited onEvent per event, in order.
    async turnEvents(id, onEvent) { for (const e of events) { await onEvent(e); await new Promise(r => setImmediate(r)); } return events.at(-1); } };
  return { rl, client, posts };
}
const card = { tool: 'write_file', run: 'notes.txt', change: 'create', scope: 'workspace', risk: 'file write' };

test('an answer from Damar Notch closes the open CLI card with a one-line note and sends nothing', async () => {
  const h = harness([{ seq: 0, type: 'permission', id: 'perm-1', card }, { seq: 1, type: 'permission_answer', id: 'perm-1', decision: 'once', surface: 'notch' }, { seq: 2, type: 'final', text: 'done' }]);
  await runTurn({ client: h.client, clientId: 'cli-client-1', rl: h.rl, text: 'write it', cwd: 'D:/x', tr });
  await new Promise(r => setImmediate(r));
  assert.equal(h.rl.approval, null, 'card closed');
  assert.deepEqual(h.posts.filter(p => p.route.endsWith('/permission')), [], 'the CLI did not answer a second time');
  assert.ok(h.rl.messages.some(m => m.kind === 'notice' && m.text === 'Answered from Damar Notch: Allowed once'));
  const id = harness([{ seq: 0, type: 'permission', id: 'perm-9', card }, { seq: 1, type: 'permission_answer', id: 'perm-9', decision: 'deny', surface: 'notch' }, { seq: 2, type: 'final' }]);
  await runTurn({ client: id.client, clientId: 'cli-client-1', rl: id.rl, text: 'x', cwd: 'D:/x', tr: (i) => i });
  assert.ok(id.rl.messages.some(m => m.text === 'Dijawab dari Damar Notch: Ditolak'), 'Indonesian when cli.language is id');
});

test('answering after another surface already did is "already answered elsewhere", not an error', async () => {
  const h = harness([{ seq: 0, type: 'permission', id: 'perm-2', card }, { seq: 1, type: 'final' }], { decision: 'once', permissionStatus: 409 });
  await runTurn({ client: h.client, clientId: 'cli-client-1', rl: h.rl, text: 'write it', cwd: 'D:/x', tr });
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.equal(h.posts.filter(p => p.route.endsWith('/permission')).length, 1);
  const note = h.rl.messages.find(m => m.kind === 'notice');
  assert.equal(note.text, 'Already answered elsewhere: notes.txt');
  assert.doesNotMatch(note.text, /PERMISSION_NOT_PENDING|409/);
});

test('the CLI answering its own card still posts once and ignores the echoed permission_answer', async () => {
  const h = harness([{ seq: 0, type: 'permission', id: 'perm-3', card }, { seq: 1, type: 'permission_answer', id: 'perm-3', decision: 'session' }, { seq: 2, type: 'final' }], { decision: 'session' });
  await runTurn({ client: h.client, clientId: 'cli-client-1', rl: h.rl, text: 'write it', cwd: 'D:/x', tr });
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.equal(h.posts.filter(p => p.route.endsWith('/permission')).length, 1);
  assert.deepEqual(h.rl.messages.filter(m => m.kind === 'notice').map(m => m.text), ['Allowed for this session: notes.txt']);
});

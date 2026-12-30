'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// agent-turns.cjs with a recording fake runtime: lease authorization before any model call, per-session model context
// (session B never receives session A's words), cancelled turns never become context, durable reload after restart.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { createAgentTurns } = require('../src/core-host/agent-turns.cjs');
const { appendDurable, readJsonl } = require('../src/core-host/r9-routes.cjs');
const scratch = () => fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/agent-turns-');
const sid = s => crypto.createHash('sha256').update(s).digest('hex');

function setup(dir, { slow = false } = {}) {
  const payloads = [];
  const aiRuntime = { async *stream({ messages, signal }) {
    payloads.push(messages.map(m => `${m.role}:${m.content}`));
    if (slow) await new Promise((res, rej) => { const t = setTimeout(res, 2000); signal.addEventListener('abort', () => { clearTimeout(t); rej(Error('aborted')); }); });
    yield { delta: 'ok' };
  } };
  const allowed = new Set();
  const turns = createAgentTurns({ aiRuntime, isProtectedRoot: () => false, recordUsage: () => {}, activeProvider: () => ({ id: 'offline-fixture-test', kind: 'offline-fixture', executable: true }),
    authorize: (session, client) => { if (!allowed.has(session + '|' + client)) throw Object.assign(Error('SESSION_NOT_ATTACHED'), { status: 409 }); },
    historyFile: path.join(dir, 'agent-turn-history.jsonl'), appendDurable, readJsonl });
  return { turns, payloads, allowed };
}
const finish = (turns, id) => new Promise(res => { const t = turns.get(id); const check = () => (t.status !== 'RUNNING' ? res(t.status) : setTimeout(check, 10)); check(); });

test('a turn needs the session and the client holding its lease; refused before any model call', async () => {
  const dir = scratch(), { turns, payloads, allowed } = setup(dir), A = sid('a');
  assert.throws(() => turns.start({ cliSession: A, text: 'hi', cwd: dir, owner: true }), /CLIENT_ID_REQUIRED/);
  assert.throws(() => turns.start({ cliSession: A, client: 'cli_other_client', text: 'hi', cwd: dir, owner: true }), /SESSION_NOT_ATTACHED/);
  assert.equal(payloads.length, 0);
  allowed.add(A + '|cli_owner_client');
  const { turnId } = turns.start({ cliSession: A, client: 'cli_owner_client', text: 'hi', cwd: dir, owner: true });
  assert.equal(await finish(turns, turnId), 'COMPLETED');
});

test('model context is per session, cancelled turns are never replayed, history survives a restart', async () => {
  const dir = scratch(), A = sid('A'), B = sid('B');
  let s = setup(dir); s.allowed.add(A + '|cli_client_a'); s.allowed.add(B + '|cli_client_b');
  const say = async (st, session, client, text) => { const { turnId } = st.turns.start({ cliSession: session, client, text, cwd: dir, owner: true }); return finish(st.turns, turnId); };
  await say(s, A, 'cli_client_a', 'codeword ALPHA-1');
  await say(s, B, 'cli_client_b', 'hello from B');
  assert.ok(!s.payloads.at(-1).some(m => m.includes('ALPHA-1')), 'B never receives A\'s words');
  const slow = setup(dir, { slow: true }); slow.allowed.add(A + '|cli_client_a');
  const { turnId } = slow.turns.start({ cliSession: A, client: 'cli_client_a', text: 'cancel me CANCEL-9', cwd: dir, owner: true });
  await new Promise(r => setTimeout(r, 50)); slow.turns.cancel(turnId);
  assert.equal(await finish(slow.turns, turnId), 'CANCELLED');
  s = setup(dir); s.allowed.add(A + '|cli_client_a2');   // restart: a fresh instance reloads the durable history
  await say(s, A, 'cli_client_a2', 'what did I ask');
  const last = s.payloads.at(-1);
  assert.ok(last.some(m => m === 'user:codeword ALPHA-1'), 'A\'s earlier turn is reloaded after restart');
  assert.ok(!last.some(m => m.includes('CANCEL-9')), 'the cancelled turn is not context');
  assert.ok(!last.some(m => m.includes('hello from B')), 'B\'s turn is not in A\'s context');
  const rows = readJsonl(path.join(dir, 'agent-turn-history.jsonl'));
  assert.ok(rows.every(r => r.session === A || r.session === B) && !rows.some(r => /CANCEL-9/.test(r.content)));
});

test('a turn ended by the CLI exiting is INTERRUPTED and resumable once; a restart interrupts running turns', async () => {
  const dir = scratch(), A = sid('J');
  const journalFile = path.join(dir, 'agent-turns.jsonl');
  const withJournal = () => { const payloads = [];
    const aiRuntime = { async *stream({ signal }) { await new Promise((res, rej) => { const t = setTimeout(res, 3000); signal.addEventListener('abort', () => { clearTimeout(t); rej(Error('aborted')); }); }); yield { delta: 'ok' }; } };
    return createAgentTurns({ aiRuntime, isProtectedRoot: () => false, recordUsage: () => {}, activeProvider: () => ({ id: 'offline-fixture-test', kind: 'offline-fixture', executable: true }), authorize: () => {}, appendDurable, readJsonl, journalFile }); };
  let t = withJournal();
  const { turnId } = t.start({ cliSession: A, client: 'cli_client_j', text: 'long task JOURNAL-1', cwd: dir, owner: true });
  await new Promise(r => setTimeout(r, 50)); t.cancel(turnId, 'CLI_EXITED');
  assert.equal(await finish(t, turnId), 'INTERRUPTED');
  assert.equal(t.interrupted(A).text, 'long task JOURNAL-1');
  t.resolveInterrupted(A, turnId, 'dismissed');
  assert.equal(t.interrupted(A), null);
  assert.throws(() => t.resolveInterrupted(A, turnId, 'continued'), /NOTHING_TO_RESOLVE/);
  const second = t.start({ cliSession: A, client: 'cli_client_j', text: 'crash during JOURNAL-2', cwd: dir, owner: true });
  await new Promise(r => setTimeout(r, 50));
  t = withJournal();   // "restart": the turn that was RUNNING is recorded INTERRUPTED, never re-run
  const pending = t.interrupted(A);
  assert.equal(pending.turnId, second.turnId); assert.equal(pending.reason, 'CORE_RESTARTED_DURING_TURN');
});

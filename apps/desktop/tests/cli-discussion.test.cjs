'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// CLI /discuss, /delegate and /team: parsing, live rendering of rounds and synthesis, Owner interjection, Esc stop.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { discussCommand, runDiscussion, teamText } = require('../src/cli/discussion.cjs');
const ID = 'disc_' + 'a'.repeat(32), tr = (id, en) => en;

test('command parsing', () => {
  assert.deepEqual(discussCommand('/discuss Should we ship on Friday?'), { name: 'discuss', mode: 'debate', topic: 'Should we ship on Friday?' });
  assert.deepEqual(discussCommand('/delegate janaka: verify tests; sadewa: audit the diff').tasks, [{ worker: 'janaka', task: 'verify tests' }, { worker: 'sadewa', task: 'audit the diff' }]);
  assert.equal(discussCommand('/delegate nobody: x').error, 'DELEGATE_USAGE');
  assert.deepEqual(discussCommand('/discuss'), { name: 'team' }); assert.deepEqual(discussCommand('team'), { name: 'team' });
  assert.equal(discussCommand('hello'), null);
});

test('a discussion renders rounds, members, DAMAR synthesis; typed lines interject; Esc asks Core to stop', async () => {
  const posts = [], rl = { messages: [], render() {} };
  const models = { damar: { connection: 'conn-a', model: 'm-lead', assigned: true }, janaka: { connection: 'conn-b', model: 'm-2', assigned: true }, sadewa: { connection: 'conn-a', model: 'm-lead', assigned: false } };
  const events = [{ seq: 0, type: 'started' }, { seq: 1, type: 'round', round: 1, of: 2 }, { seq: 2, type: 'message', member: 'janaka', round: 1, text: 'Ship it.' },
    { seq: 3, type: 'round', round: 2, of: 2 }, { seq: 4, type: 'message', member: 'sadewa', round: 2, text: 'Wait for the audit.' },
    { seq: 5, type: 'synthesis', text: 'Decision: ship Monday\nRationale: audit first\nDissent: janaka' }, { seq: 6, type: 'final', status: 'COMPLETED', reason: null, tokens: 321 }];
  const abort = new AbortController();
  const client = { sessionId: 'b'.repeat(64),
    async r9(route, o = {}) { posts.push({ route, body: o.body }); return route.endsWith('/pandawa/discussions')
      ? { ok: true, status: 202, body: { success: true, data: { discussionId: ID, mode: 'debate', members: ['janaka', 'sadewa'], maxRounds: 2, models } } } : { ok: true, status: 200, body: { success: true, data: {} } }; },
    async discussionEvents(id, onEvent) { for (const e of events) { await onEvent(e); if (e.seq === 2) { await rl.discussion.interject('Consider the holiday'); abort.abort(); } } return events.at(-1); } };
  const final = await runDiscussion({ client, clientId: 'cli-client-1', rl, command: discussCommand('/discuss When to ship?'), signal: abort.signal, tr });
  assert.equal(final.status, 'COMPLETED');
  const text = rl.messages.map(m => m.text).join('\n');
  assert.match(text, /janaka -> conn-b\/m-2/); assert.match(text, /sadewa -> conn-a\/m-lead \(active\)/);
  assert.match(text, /Round 1\/2/); assert.match(text, /\[janaka · round 1\/2\] Ship it\./); assert.match(text, /\[sadewa · round 2\/2\]/);
  assert.match(text, /synthesis \(Decision \/ Rationale \/ Dissent\)\nDecision: ship Monday/); assert.match(text, /Discussion ended: COMPLETED · 321 tokens/);
  assert.match(text, /You \(interjection\): Consider the holiday/);
  assert.deepEqual(posts[0].body, { cliSession: 'b'.repeat(64), client: 'cli-client-1', mode: 'debate', topic: 'When to ship?' });
  assert.ok(posts.some(p => p.route === `/api/r9/pandawa/discussions/${ID}/interject` && p.body.text === 'Consider the holiday'));
  assert.ok(posts.some(p => p.route === `/api/r9/pandawa/discussions/${ID}/cancel`), 'Esc asks Core to stop');
  assert.equal(rl.discussion, null);
});

test('/team lists member -> model from Core settings', async () => {
  const client = { async r9() { return { ok: true, body: { data: { settings: { models: { damar: null, puntadewa: null, werkudara: 'c/x', janaka: null, nakula: null, sadewa: null }, discussion: { maxRounds: 3, tokenBudget: 60000 } } } } }; } };
  const t = await teamText(client, tr);
  assert.match(t, /damar\s+-> active provider/); assert.match(t, /werkudara\s+-> c\/x/); assert.match(t, /janaka\s+-> DAMAR's model/); assert.match(t, /up to 3 rounds/);
});

test('help points to GitHub Issues and Discussions from the single support-links constant', async () => {
  const links = require('../src/control/support-links.js');
  const help = await require('../src/cli/main.cjs').run('help', {});
  assert.deepEqual(help.support, { issues: links.issues, discussions: links.discussions, license: 'MIT' });
  assert.match(help.quickStart.join('\n'), /discuss <topic>/);
});

test('the CLI service client may call the CLI-settings and Pandawa-discussion routes (regression: they were refused locally)', async () => {
  const fs = require('node:fs'), path = require('node:path'), { ServiceClient } = require('../src/cli/service.cjs');
  const dir = fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/svc-routes-');
  fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify({ owner: 'o'.repeat(32), requester: 'r'.repeat(32) }));
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ address: require('../src/cli/core-endpoint.cjs').coreEndpoint(), authority: 'isolated-test' }));
  const seen = [];
  const transport = async (url, o) => { seen.push(o.method + ' ' + new URL(url).pathname); return new Response('{"success":true,"data":{}}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  const c = new ServiceClient({ sessionDirectory: dir, intentDirectory: path.join(dir, 'intents'), transport });
  const body = { cliSession: 'c'.repeat(64), client: 'cli-client-1' };
  await c.r9('/api/r9/cli/settings'); await c.r9('/api/r9/pandawa/discussions'); await c.r9('/api/r9/pandawa/discussions/' + ID);
  await c.r9('/api/r9/pandawa/discussions', { method: 'POST', role: 'owner', body });
  await c.r9(`/api/r9/pandawa/discussions/${ID}/interject`, { method: 'POST', role: 'owner', body: { ...body, text: 'x' } });
  await c.r9(`/api/r9/pandawa/discussions/${ID}/cancel`, { method: 'POST', role: 'owner', body });
  assert.equal(seen.length, 6, seen.join('\n'));
  await assert.rejects(c.r9('/api/r9/pandawa/discussions/disc_bad'), /SERVICE_ROUTE_DENIED/);
  await assert.rejects(c.r9('/api/r9/pandawa/discussions', { method: 'POST', body }), /ROLE_DENIED/, 'starting a discussion needs the Owner role');
});

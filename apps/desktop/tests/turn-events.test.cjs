'use strict';
// ServiceClient.turnEvents resilience (unit, fake transport): resume from the next event after a break, each event
// delivered exactly once, final from Core's journal after a restart, bounded retries, no retry on malformed events.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { ServiceClient } = require('../src/cli/service.cjs');

function makeClient(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-turn-events-'));
  fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify({ owner: 'o'.repeat(64), requester: 'r'.repeat(64) }));
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ address: 'http://127.0.0.1:29623' }));
  const calls = [];
  const transport = async (url, opts) => { calls.push(String(url)); return script(String(url), opts, calls); };
  return { client: new ServiceClient({ sessionDirectory: dir, intentDirectory: path.join(dir, 'intents'), transport }), calls };
}
const sse = (events, { breakAfter = Infinity } = {}) => {
  const body = (async function* () {
    let n = 0;
    yield new TextEncoder().encode(': hb\n\n');
    for (const e of events) { if (n++ >= breakAfter) throw Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } }); yield new TextEncoder().encode(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`); }
  })();
  return { ok: true, status: 200, headers: new Map([['content-type', 'text/event-stream']]), body };
};
const json = (status, body) => ({ ok: status < 400, status, headers: new Map([['content-type', 'application/json']]), text: async () => JSON.stringify(body), json: async () => body,
  body: (async function* () { yield new TextEncoder().encode(JSON.stringify(body)); })() });
const ID = 'turn-11111111-2222-4333-8444-555555555555';
const all = [{ seq: 0, type: 'delta', text: 'a' }, { seq: 1, type: 'permission', id: 'p1', card: {} }, { seq: 2, type: 'delta', text: 'b' }, { seq: 3, type: 'final', status: 'COMPLETED' }];

test('a broken stream is resumed from the next event; every event is delivered once, in order', async () => {
  let connections = 0;
  const { client, calls } = makeClient(url => {
    if (url.endsWith('/' + ID)) return json(200, { success: true, data: { turnId: ID, status: 'RUNNING', live: true, final: null } });
    const from = Number(/from=(\d+)/.exec(url)[1]); connections++;
    // First connection breaks after 2 events; the second replays from `from` (the server would) plus a duplicate.
    return connections === 1 ? sse(all, { breakAfter: 2 }) : sse(all.slice(Math.max(0, from - 1)));
  });
  const got = [], reconnects = [];
  const final = await client.turnEvents(ID, async e => { got.push(e.seq); }, { onReconnect: r => reconnects.push(r) });
  assert.deepEqual(got, [0, 1, 2, 3], 'each event once, in order (the duplicated seq 1 is dropped)');
  assert.equal(final.status, 'COMPLETED'); assert.equal(reconnects.length, 1);
  assert.ok(calls.some(u => /events\?from=2$/.test(u)), 'resumed from the next event');
});

test('Core restarted after the turn ended: the final comes from its journal, delivered once', async () => {
  const { client } = makeClient(url => {
    if (url.endsWith('/' + ID)) return json(200, { success: true, data: { turnId: ID, status: 'COMPLETED', live: false, final: { type: 'final', status: 'COMPLETED', text: 'the answer', recovered: true } } });
    return json(404, { success: false, error: 'TURN_NOT_FOUND' });
  });
  const got = [];
  const final = await client.turnEvents(ID, async e => { got.push(e); }, { from: 2 });
  assert.equal(final.recovered, true); assert.equal(final.text, 'the answer'); assert.equal(got.length, 1); assert.equal(got[0].seq, 2);
});

test('retries are bounded (TURN_STREAM_LOST), an unknown turn stops at once (TURN_LOST), malformed events are not retried', { timeout: 35000 }, async () => {
  const down = makeClient(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
  const t0 = Date.now(); let error = null;
  // Deadline: if retries are unbounded (mutant M75) the client must still be aborted and fail the
  // assertion above instead of hanging the test process on a timer forever.
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 30000);
  try { await down.client.turnEvents(ID, async () => {}, { signal: deadline.signal }); } catch (e) { error = e; }
  finally { clearTimeout(timer); }
  assert.equal(error.message, 'TURN_STREAM_LOST'); assert.ok(Date.now() - t0 < 30000);
  const unknown = makeClient(url => url.endsWith('/' + ID) ? json(404, { success: false, error: 'TURN_NOT_FOUND' }) : json(404, {}));
  await assert.rejects(unknown.client.turnEvents(ID, async () => {}), /TURN_LOST/);
  let connections = 0;
  const bad = makeClient(() => { connections++; return { ok: true, status: 200, headers: new Map([['content-type', 'text/event-stream']]), body: (async function* () { yield new TextEncoder().encode('data: {not json\n\n'); })() }; });
  await assert.rejects(bad.client.turnEvents(ID, async () => {}), /TURN_EVENT_MALFORMED/); assert.equal(connections, 1);
});

test('Esc during a reconnect wait stops waiting at once', async () => {
  const ctl = new AbortController();
  const { client } = makeClient(url => url.endsWith('/' + ID) ? json(200, { success: true, data: { live: true, final: null } }) : sse([], {}));
  setTimeout(() => ctl.abort(), 300);
  const t0 = Date.now();
  await assert.rejects(client.turnEvents(ID, async () => {}, { signal: ctl.signal }));
  assert.ok(Date.now() - t0 < 3000);
});

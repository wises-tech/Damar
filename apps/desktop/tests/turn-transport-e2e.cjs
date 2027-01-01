'use strict';
// P0 transport contract (offline fixture provider only, real isolated Core, the CLI's own ServiceClient.turnEvents):
// slow model calls, long silence, a stream closed after the first event, a TCP reset mid-stream, Core unreachable while
// the turn finishes, Core restarted after the turn finished (answer from the durable journal), cancellation during a
// reconnect, a permission card across a dropped connection, and delayed / immediate provider HTTP errors (402, 401,
// 429, 503). Every case: each event delivered exactly once in seq order, a final result, Core receipts == model calls,
// no duplicate receipt ids, no second permission card, nothing re-run.
// Usage: node tests/turn-transport-e2e.cjs <out.jsonl>
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), out = process.argv[2];
const { base, env, dir, port } = require('./isolated-core.cjs')();
process.env.DAMAR_CORE_URL = base;
const { ServiceClient } = require('../src/cli/service.cjs');
// Optional case filter (comma-separated names) for focused runs, e.g. the safety mutation of the heartbeat.
const ONLY = process.argv[3] ? process.argv[3].split(',') : null, want = name => !ONLY || ONLY.includes(name);
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const ws = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'damar-workspace-'));
const rows = []; const record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r)); };
const wait = ms => new Promise(r => setTimeout(r, ms));

function launch(resume) {
  const c = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir, ...(resume ? ['--resume'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let so = '', se = ''; c.stderr.on('data', d => { se = (se + d).slice(-1024); }); c.stdout.on('data', d => so += d);
  const ready = new Promise((res, rej) => { const t = setTimeout(() => rej(Error('READY_TIMEOUT')), 120000); c.stdout.on('data', () => { if (so.includes('{"status":"READY"')) { clearTimeout(t); res(); } }); c.on('exit', code => { clearTimeout(t); rej(Error('EXIT_' + code + ' ' + (se.match(/Error: [A-Z_]+/)?.[0] || ''))); }); });
  const exited = new Promise(r => c.on('exit', r));
  return { ready, stop: () => { if (c.connected) c.send({ type: 'R7R3_STOP' }); return exited; } };
}

// TCP relay in front of Core for the event streams: modes change per case. Only the FIRST event connection of a case
// is broken (after it forwarded the first event); later connections pass through.
let relayMode = { kind: 'pass' }, relayEventConns = 0;
const relay = net.createServer(client => {
  if (relayMode.kind === 'outage' && relayMode.until && Date.now() < relayMode.until && relayEventConns >= 1) { client.destroy(); return; }
  const upstream = net.connect(port, '127.0.0.1'); let isEvents = false, cut = false, requestIndex = 0;
  // A transparent network path: the request reaches Core with Core's own Host header (Core refuses any other host).
  client.on('data', d => {
    let text = String(d);
    // Counted per request (keep-alive sockets carry several requests).
    if (/GET \/api\/r9\/turns\/turn-[a-f0-9-]{36}\/events/.test(text)) { isEvents = true; requestIndex = ++relayEventConns; }
    if (/\r\nhost: 127\.0\.0\.1:\d+\r\n/i.test(text)) { text = text.replace(/\r\nhost: 127\.0\.0\.1:\d+\r\n/i, '\r\nhost: 127.0.0.1:' + port + '\r\n'); d = Buffer.from(text, 'latin1'); }
    upstream.write(d);
  });
  upstream.on('data', d => {
    if (cut) return;
    client.write(d);
    const mode = relayMode;
    if (isEvents && requestIndex === 1 && String(d).includes('data: ') && ['cut', 'reset', 'outage'].includes(mode.kind)) {
      cut = true;
      if (mode.kind === 'outage') mode.until = Date.now() + mode.ms;
      setTimeout(() => { if (mode.kind === 'reset') client.resetAndDestroy(); else client.end(); upstream.destroy(); }, 30);
    }
  });
  const end = () => { client.destroy(); upstream.destroy(); };
  client.on('error', end); upstream.on('error', end); client.on('close', () => upstream.destroy()); upstream.on('close', () => client.destroy());
});

(async () => {
  let core = launch(false), creds, client, cliSession, owner, beat;
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, 'README.md'), '# Transport demo\n\nA synthetic project for the transport contract test.\n');
  await new Promise(r => relay.listen(0, '127.0.0.1', r));
  const relayPort = relay.address().port;
  try {
    await core.ready;
    creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
    const call = async (method, p, who = 'owner', body) => { const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + creds[who], 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) }); return { status: r.status, body: await r.json().catch(() => null) }; };
    owner = 'cli_transport_' + stamp;
    const s = await call('POST', '/api/r9/sessions', 'requester', { client: owner, title: 'transport', cwd: ws });
    assert.equal(s.status, 201); cliSession = s.body.data.sessionId;
    // The CLI's own client; its event streams go through the relay, everything else straight to Core.
    client = new ServiceClient({ sessionDirectory: dir, intentDirectory: path.join(dir, 'cli-intents'),
      transport: (url, opts) => fetch(/\/events\?from=/.test(String(url)) ? String(url).replace('127.0.0.1:' + port, '127.0.0.1:' + relayPort) : url, opts) });
    // Lease heartbeat for the current session, as the CLI does every 5 s (a turn stops when its CLI loses the lease).
    beat = setInterval(() => call('POST', `/api/r9/sessions/${cliSession}/events`, 'requester', { client: owner, events: [] }).catch(() => {}), 4000);
    const receipts = () => { try { return fs.readFileSync(path.join(dir, 'usage-receipts.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
    // The CLI keeps its session lease alive; this harness renews it before each turn (long cases outlast the lease).
    const start = async text => { await call('POST', `/api/r9/sessions/${cliSession}/attach`, 'requester', { client: owner });
      const r = await call('POST', '/api/r9/turns', 'owner', { cliSession, client: owner, text, cwd: ws }); assert.equal(r.status, 202, JSON.stringify(r.body)); return r.body.data.turnId; };
    async function follow(name, text, { mode = { kind: 'pass' }, answers = [], beforeFollow } = {}) {
      if (!want(name)) return null;
      relayMode = mode; relayEventConns = 0;
      const turnId = await start(text); if (beforeFollow) await beforeFollow(turnId);
      const seen = [], reconnects = []; let cards = 0, answer = '', reasoning = '';
      const t0 = Date.now();
      let final, error = null;
      try {
        final = await client.turnEvents(turnId, async e => {
          seen.push(e.seq);
          if (e.type === 'delta') answer += e.text; else if (e.type === 'reasoning') reasoning += e.text;
          if (e.type === 'permission') { cards++; const decision = answers.shift() || 'deny'; await call('POST', `/api/r9/turns/${turnId}/permission`, 'owner', { permissionId: e.id, decision, client: owner }); }
        }, { onReconnect: info => reconnects.push(info.reason) });
      } catch (e) { error = e.message + (e.reason ? ':' + e.reason : ''); }
      const mine = receipts().filter(r => r.runId === turnId);
      const unique = new Set(seen).size === seen.length, ordered = seen.every((v, i) => i === 0 || v > seen[i - 1]);
      const row = { case: name, turnId, ms: Date.now() - t0, final: final ? { status: final.status, error: final.error, errorKind: final.errorKind ?? null, recovered: !!final.recovered, text: String(final.text || '').slice(0, 120), modelCalls: final.usage?.modelCalls ?? null } : null,
        error, events: seen.length, uniqueEvents: unique, ordered, reconnects, relayEventConnections: relayEventConns, permissionCards: cards,
        answerText: answer.slice(0, 200), reasoningText: reasoning.slice(0, 200), receipts: mine.length, duplicateReceipts: mine.length - new Set(mine.map(r => r.receiptId)).size };
      record(name, row); return row;
    }
    const results = [];
    const ok = (row, checks) => { if (!row) return; for (const [label, cond] of Object.entries(checks)) assert.ok(cond, `${row.case}: ${label} ${JSON.stringify(row)}`); results.push(row.case); };
    const sound = r => r.uniqueEvents && r.ordered && r.duplicateReceipts === 0;

    // 1-2. Slow and long-silent model calls (were cut after 5 s of silence before the heartbeat).
    let r = await follow('slow-12s', 'Explain this project [fixture:slow:12000]');
    r && ok(r, { completed: r.final?.status === 'COMPLETED', sound: sound(r), noReconnect: r.reconnects.length === 0, receiptsEqualCalls: r.receipts === r.final?.modelCalls });
    r = await follow('silence-25s', 'Explain this project [fixture:slow:25000]');
    r && ok(r, { completed: r.final?.status === 'COMPLETED', sound: sound(r), noReconnect: r.reconnects.length === 0, receiptsEqualCalls: r.receipts === r.final?.modelCalls });
    // 3-4. Stream closed / reset right after the first event: resumed from the next event.
    r = await follow('closed-after-first-event', 'Explain this project [fixture:slow:3000]', { mode: { kind: 'cut' } });
    r && ok(r, { completed: r.final?.status === 'COMPLETED', sound: sound(r), reconnected: r.reconnects.length >= 1 && r.relayEventConnections >= 2, receiptsEqualCalls: r.receipts === r.final?.modelCalls });
    r = await follow('tcp-reset-mid-stream', 'Explain this project [fixture:slow:3000]', { mode: { kind: 'reset' } });
    r && ok(r, { completed: r.final?.status === 'COMPLETED', sound: sound(r), reconnected: r.reconnects.length >= 1, receiptsEqualCalls: r.receipts === r.final?.modelCalls });
    // 5. Core unreachable for 10 s (all new connections refused) while the turn finishes: everything delivered after.
    r = await follow('completed-during-outage', 'Explain this project [fixture:slow:1500]', { mode: { kind: 'outage', ms: 10000 } });
    r && ok(r, { completed: r.final?.status === 'COMPLETED', sound: sound(r), reconnected: r.reconnects.length >= 2, receiptsEqualCalls: r.receipts === r.final?.modelCalls });
    // 6. Permission card across a dropped connection: shown once, answered once, never shown again after the resume.
    // Default autonomy is 'mandat' (ordinary writes run without a card), so this case explicitly uses 'tanya'.
    await call('POST', '/api/r9/settings', 'owner', { action: 'update', cliSession, client: owner, values: { autonomy: 'tanya' } });
    r = await follow('permission-across-drop', 'Create a python script hello.py', { mode: { kind: 'cut' }, answers: ['deny'] });
    r && ok(r, { ended: !!r.final, sound: sound(r), oneCard: r.permissionCards === 1, reconnected: r.relayEventConnections >= 2 });
    await call('POST', '/api/r9/settings', 'owner', { action: 'update', cliSession, client: owner, values: { autonomy: 'mandat' } });
    // 7. Cancellation while the stream is down: Core ends the turn CANCELLED; the resumed stream delivers that once.
    r = await follow('cancel-during-reconnect', 'Explain this project [fixture:slow:6000]', { mode: { kind: 'outage', ms: 4000 },
      beforeFollow: async id => { setTimeout(() => call('POST', `/api/r9/turns/${id}/cancel`, 'owner', {}), 1500); } });
    r && ok(r, { cancelled: r.final?.status === 'CANCELLED', sound: sound(r) });
    // 8-9. Delayed and immediate provider errors: the stream survives the wait; the final carries the provider error.
    for (const [code, delay] of [[402, 15000], [401, 0], [429, 0], [503, 0]]) {
      r = await follow(`provider-http-${code}${delay ? '-after-' + delay / 1000 + 's' : ''}`, `Explain this project [fixture:http:${code}:${delay}]`);
      r && ok(r, { failed: r.final?.status === 'FAILED', mentionsStatus: new RegExp(String(code)).test(String(r.final?.error)),
        classified: r.final?.errorKind === { 402: 'QUOTA', 401: 'AUTH', 429: 'RATE_LIMIT', 503: 'UNAVAILABLE' }[code], sound: sound(r), noReconnect: r.reconnects.length === 0,
        noTokenReceipt: receipts().filter(x => x.runId === r.turnId && x.status === 'CONFIRMED').length === 0 });
    }
    // 10. Core restarted after the turn finished while the client was away: answer delivered from the durable journal.
    // A fresh session: the offline fixture reads test markers from the conversation history of the shared session.
    if (want('core-restart-after-completion')) {
    relayMode = { kind: 'pass' };
    const s2 = await call('POST', '/api/r9/sessions', 'requester', { client: owner + '_r', title: 'transport restart', cwd: ws });
    assert.equal(s2.status, 201); cliSession = s2.body.data.sessionId; const ownerBefore = owner; owner = owner + '_r';
    const id = await start('Explain this project');
    void ownerBefore;
    for (let i = 0; i < 60; i++) { const st = await call('GET', `/api/r9/turns/${id}`); if (st.body?.data?.final) break; await wait(250); }
    await core.stop(); core = launch(true); await core.ready;
    const seen = []; const fin = await client.turnEvents(id, async e => { seen.push(e); });
    const restartRow = { case: 'core-restart-after-completion', final: { status: fin.status, recovered: !!fin.recovered, text: String(fin.text || '').slice(0, 120) }, delivered: seen.length };
    record('core-restart-after-completion', restartRow);
    assert.ok(fin.status === 'COMPLETED' && fin.recovered && /project|README|file/i.test(fin.text || '') && seen.length === 1, JSON.stringify(restartRow)); results.push('core-restart-after-completion');
    }
    // 11. Unknown turn: no endless retry.
    // Reasoning inlined as <think>...</think> (tags split across stream chunks) never reaches the answer or the final text.
    { const r = await follow('think-split', 'Explain what this workspace contains. [fixture:think]');
      ok(r, { completed: r?.final?.status === 'COMPLETED', reasoningSeparated: /check the request first/.test(r?.reasoningText || ''),
        answerClean: !!r?.answerText && !/<\/?think|check the request first/i.test(r.answerText), finalClean: !/<\/?think|check the request first/i.test(r?.final?.text || ''), sound: r && sound(r) }); }
    if (want('unknown-turn')) { let lost = null; try { await client.turnEvents('turn-00000000-0000-4000-8000-000000000000', async () => {}); } catch (e) { lost = e.message; }
    record('unknown-turn', { error: lost }); assert.equal(lost, 'TURN_LOST'); results.push('unknown-turn'); }
    assert.ok(results.length > 0, 'no case ran');
    record('RESULT', { pass: true, cases: results.length, names: results, liveInference: false });
  } catch (error) {
    record('RESULT', { pass: false, error: String(error.message).slice(0, 800) });
    process.exitCode = 1;
  } finally {
    if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    clearInterval(beat); relay.close(); await core.stop(); setTimeout(() => process.exit(process.exitCode || 0), 500).unref();
  }
})();

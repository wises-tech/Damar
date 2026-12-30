'use strict';
// P0 long-delay transport matrix + session fencing (offline fixture provider only, real isolated Core, the CLI's own
// ServiceClient.turnEvents). Delays of 8, 38, 110, 180 and 300 s before the provider's first byte, and 180 / 300 s of
// silence after the provider accepted the request (with and without SSE keep-alive comments); a reconnect during a
// 110 s wait; a stream interrupted mid-answer; HTTP 402 after 110 s; cancellation 60 s into a 180 s wait; recovery from
// the durable journal after a Core restart; a Core restart during a turn. Fencing: a turn stops when its CLI loses the
// lease, a stale or foreign client cannot answer a card, start a turn or use session services.
// Every turn: the final is delivered exactly once, events unique and ordered, streamed answer == final text,
// Core receipts == model calls, no duplicate receipt, no confirmed receipt for a failed or cancelled call.
// Usage: node tests/turn-delay-matrix.cjs <out.jsonl> [case,case,...]
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const { ServiceClient } = require('../src/cli/service.cjs');
const root = path.resolve(__dirname, '..'), out = process.argv[2], base = 'http://127.0.0.1:29623';
const ONLY = process.argv[3] ? process.argv[3].split(',') : null, want = name => !ONLY || ONLY.includes(name);
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const dir = `D:/Damar/R9_WORK/r7r3-scratch/claude-delay-${stamp}`, ws = `D:/Damar/R9_WORK/r7r3-scratch/claude-delay-ws-${stamp}`;
const rows = []; const record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r)); };
const wait = ms => new Promise(r => setTimeout(r, ms));

function launch(resume) {
  const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const c = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir, ...(resume ? ['--resume'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let so = ''; c.stdout.on('data', d => so += d);
  const ready = new Promise((res, rej) => { const t = setTimeout(() => rej(Error('READY_TIMEOUT')), 120000); c.stdout.on('data', () => { if (so.includes('{"status":"READY"')) { clearTimeout(t); res(); } }); c.on('exit', code => rej(Error('EXIT_' + code))); });
  const exited = new Promise(r => c.on('exit', r));
  return { ready, stop: () => { if (c.connected) c.send({ type: 'R7R3_STOP' }); return exited; } };
}

// One relay per case in front of Core's event stream. 'cut': the first event connection ends after its first event;
// 'cut-delta': after its first answer chunk (an answer interrupted mid-stream). Later connections pass through.
function relayFor(kind) {
  let conns = 0;
  const server = net.createServer(client => {
    const upstream = net.connect(29623, '127.0.0.1'); let index = 0, cut = false;
    client.on('data', d => {
      const text = String(d);
      if (/GET \/api\/r9\/turns\/turn-[a-f0-9-]{36}\/events/.test(text)) index = ++conns;
      if (/\r\nhost: 127\.0\.0\.1:\d+\r\n/i.test(text)) d = Buffer.from(text.replace(/\r\nhost: 127\.0\.0\.1:\d+\r\n/i, '\r\nhost: 127.0.0.1:29623\r\n'), 'latin1');
      upstream.write(d);
    });
    upstream.on('data', d => {
      if (cut) return;
      client.write(d);
      const hit = kind === 'cut' ? String(d).includes('data: ') : kind === 'cut-delta' ? String(d).includes('"type":"delta"') : false;
      if (index === 1 && hit) { cut = true; setTimeout(() => { client.end(); upstream.destroy(); }, 30); }
    });
    const end = () => { client.destroy(); upstream.destroy(); };
    client.on('error', end); upstream.on('error', end); client.on('close', () => upstream.destroy()); upstream.on('close', () => client.destroy());
  });
  return { listen: () => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))), connections: () => conns, close: () => server.close() };
}

(async () => {
  // Optional owner policy fixture for a genuinely exceeded deadline; written before Core starts.
  if (process.argv[4]) {
    const ms = Number(process.argv[4]); assert.ok(Number.isSafeInteger(ms) && ms >= 1000 && ms <= 900000);
    const policy = dir + '-deadlines.json';
    fs.writeFileSync(policy, JSON.stringify({ version: 1, providerRequestMs: ms, inactivityMs: ms, executionMs: 1800000, heartbeatMs: 2000 }));
    process.env.DAMAR_PROVIDER_DEADLINES_FILE = policy;
  }
  let core = launch(false), creds;
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, 'README.md'), '# Delay demo\n\nA synthetic project for the long-delay transport test.\n');
  const beats = new Set();
  try {
    await core.ready;
    creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
    const call = async (method, p, who = 'owner', body) => { const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + creds[who], 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) }); return { status: r.status, body: await r.json().catch(() => null) }; };
    const receipts = () => { try { return fs.readFileSync(path.join(dir, 'usage-receipts.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
    // A session per case, opened by its own client, with the CLI's 5 s lease heartbeat (stoppable to emulate a dead CLI).
    let n = 0;
    async function session(tag) {
      const client = `cli_delay_${stamp}_${++n}_${tag}`.slice(0, 80).replace(/[^A-Za-z0-9_-]/g, '_');
      const s = await call('POST', '/api/r9/sessions', 'requester', { client, title: tag, cwd: ws }); assert.equal(s.status, 201, JSON.stringify(s.body));
      const id = s.body.data.sessionId;
      const beat = setInterval(() => call('POST', `/api/r9/sessions/${id}/events`, 'requester', { client, events: [] }).catch(() => {}), 4000); beats.add(beat);
      return { id, client, stopBeat: () => { clearInterval(beat); beats.delete(beat); } };
    }
    const startTurn = async (s, text) => { const r = await call('POST', '/api/r9/turns', 'owner', { cliSession: s.id, client: s.client, text, cwd: ws }); assert.equal(r.status, 202, JSON.stringify(r.body)); return r.body.data.turnId; };
    const clientFor = port => new ServiceClient({ sessionDirectory: dir, intentDirectory: path.join(dir, 'cli-intents'),
      transport: (url, opts) => fetch(port && /\/events\?from=/.test(String(url)) ? String(url).replace('127.0.0.1:29623', '127.0.0.1:' + port) : url, opts) });

    async function follow(name, text, { relay = 'pass', answers = [], during } = {}) {
      const s = await session(name), r = relayFor(relay), port = relay === 'pass' ? null : await r.listen();
      const turnId = await startTurn(s, text); if (during) during(turnId, s);
      const seen = [], reconnects = []; let cards = 0, answer = '', finals = 0, final = null, error = null;
      const t0 = Date.now();
      try {
        final = await clientFor(port).turnEvents(turnId, async e => {
          seen.push(e.seq); if (e.type === 'final') finals++;
          if (e.type === 'delta') answer += e.text;
          if (e.type === 'permission') { cards++; await call('POST', `/api/r9/turns/${turnId}/permission`, 'owner', { permissionId: e.id, decision: answers.shift() || 'deny', client: s.client }); }
        }, { onReconnect: info => reconnects.push(info.reason) });
      } catch (e) { error = e.message + (e.reason ? ':' + e.reason : ''); }
      s.stopBeat(); r.close();
      const mine = receipts().filter(x => x.runId === turnId);
      const row = { case: name, turnId, seconds: Math.round((Date.now() - t0) / 100) / 10, error, events: seen.length, finalsDelivered: finals,
        uniqueEvents: new Set(seen).size === seen.length, ordered: seen.every((v, i) => i === 0 || v > seen[i - 1]), reconnects, relayConnections: r.connections(), permissionCards: cards,
        final: final ? { status: final.status, error: final.error ? String(final.error).slice(0, 160) : null, errorKind: final.errorKind ?? null, recovered: !!final.recovered, modelCalls: final.usage?.modelCalls ?? null, textChars: String(final.text || '').length } : null,
        answerEqualsFinal: !!final && answer === String(final.text || ''), receipts: mine.length, confirmedReceipts: mine.filter(x => x.status === 'CONFIRMED').length,
        duplicateReceipts: mine.length - new Set(mine.map(x => x.receiptId)).size };
      record(name, row); return row;
    }
    const results = [], failures = [];
    const check = (row, checks) => { if (!row) return; const bad = Object.entries(checks).filter(([, c]) => !c).map(([l]) => l); if (bad.length) failures.push(`${row.case}: ${bad.join(',')}`); else results.push(row.case); };
    // Exactly-once delivery and token accounting, for every case.
    const sound = r => !!r.final && r.finalsDelivered === 1 && r.uniqueEvents && r.ordered && !r.error && r.duplicateReceipts === 0 && r.receipts === r.final.modelCalls;
    const completed = r => sound(r) && r.final.status === 'COMPLETED' && r.answerEqualsFinal && r.final.textChars > 0 && r.confirmedReceipts === r.final.modelCalls && r.final.modelCalls >= 1;
    // Beyond Core's own provider limits (canonical: 120 s to the first byte; undici: 300 s without body bytes) the turn
    // must end FAILED + TIMEOUT, delivered once, with no confirmed token receipt. Nothing is lost either way.
    const completedOrTimeout = r => sound(r) && (completed(r) || (r.final.status === 'FAILED' && r.final.errorKind === 'TIMEOUT' && r.confirmedReceipts === 0));

    // Batch 1 (parallel): the delay matrix.
    const batch = [
      ['ttfb-8s', 'Explain this project [fixture:slow:8000]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['deadline-exceeded-8s', 'Explain this project [fixture:slow:8000]', {}, r => ({ sound: sound(r), timedOut: r.final.status === 'FAILED' && r.final.errorKind === 'TIMEOUT', noConfirmed: r.confirmedReceipts === 0 })],
      ['ttfb-38s', 'Explain this project [fixture:slow:38000]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['ttfb-110s', 'Explain this project [fixture:slow:110000]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['ttfb-180s', 'Hello [fixture:slow:180000]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['ttfb-300s', 'Hello [fixture:slow:300000]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['silent-after-accept-180s', 'Hello [fixture:hold:180000]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['keepalive-after-accept-300s', 'Hello [fixture:hold:300000:ka]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['silent-after-accept-300s', 'Hello [fixture:hold:300000]', {}, r => ({ completed: completed(r), noReconnect: r.reconnects.length === 0 })],
      ['reconnect-during-110s-wait', 'Explain this project [fixture:slow:110000]', { relay: 'cut' }, r => ({ completed: completed(r), reconnected: r.reconnects.length >= 1 && r.relayConnections >= 2 })],
      ['answer-interrupted-mid-stream-38s', 'Explain this project [fixture:slow:38000]', { relay: 'cut-delta' }, r => ({ completed: completed(r), reconnected: r.reconnects.length >= 1 && r.relayConnections >= 2 })],
      ['http-402-after-110s', 'Explain this project [fixture:http:402:110000]', {}, r => ({ sound: sound(r), failed: r.final?.status === 'FAILED', quota: r.final?.errorKind === 'QUOTA', noConfirmed: r.confirmedReceipts === 0, noReconnect: r.reconnects.length === 0 })],
      ['cancel-60s-into-180s-wait', 'Explain this project [fixture:hold:180000]', { during: id => setTimeout(() => call('POST', `/api/r9/turns/${id}/cancel`, 'owner', {}), 60000) },
        r => ({ sound: sound(r), cancelled: r.final?.status === 'CANCELLED', near60s: r.seconds >= 59 && r.seconds < 90, noConfirmed: r.confirmedReceipts === 0 })],
    ].filter(([name]) => want(name));
    await Promise.all(batch.map(async ([name, text, opts, expect]) => { const r = await follow(name, text, opts); check(r, expect(r)); }));

    // Batch 2: session fencing.
    if (want('fence-lease-expiry-stops-turn')) {
      // The CLI dies (no heartbeat) during a long wait: the turn is interrupted (LEASE_LOST) within lease + 1 s.
      const s = await session('fence1'); const id = await startTurn(s, 'Explain this project [fixture:hold:120000]'); const t0 = Date.now(); s.stopBeat();
      let st; for (let i = 0; i < 60; i++) { st = await call('GET', `/api/r9/turns/${id}`); if (st.body?.data?.final) break; await wait(1000); }
      const fin = st.body?.data?.final, secs = (Date.now() - t0) / 1000, again = await call('POST', '/api/r9/turns', 'owner', { cliSession: s.id, client: s.client, text: 'hello', cwd: ws });
      const row = { case: 'fence-lease-expiry-stops-turn', status: fin?.status, seconds: Math.round(secs), staleStart: again.status, confirmedReceipts: receipts().filter(x => x.runId === id && x.status === 'CONFIRMED').length };
      record(row.case, row); check(row, { interrupted: fin?.status === 'INTERRUPTED', withinLease: secs <= 22, staleStartRefused: again.status === 409, noConfirmed: row.confirmedReceipts === 0 });
    }
    if (want('fence-stale-client-after-takeover')) {
      // A waits on a permission card; A's lease expires; B takes the session over. A (stale) cannot approve the card,
      // start a turn, append to the session or use session services; nothing is written.
      const A = await session('fenceA'); const B = { client: `cli_delay_${stamp}_takeover` };
      const id = await startTurn(A, 'Create a python script fenced.py');
      const ev = await fetch(`${base}/api/r9/turns/${id}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner }, signal: AbortSignal.timeout(90000) });
      let buf = '', perm = null; const dec = new TextDecoder(); const reader = ev.body.getReader();
      while (!perm) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); const m = /data: (\{[^\n]*"type":"permission"[^\n]*\})/.exec(buf); if (m) perm = JSON.parse(m[1]); }
      assert.ok(perm, 'no permission card');
      // Foreign client while A's lease is valid: refused.
      const foreign = await call('POST', `/api/r9/turns/${id}/permission`, 'owner', { permissionId: perm.id, decision: 'once', client: B.client });
      A.stopBeat();
      let take; const t0 = Date.now(); for (;;) { take = await call('POST', `/api/r9/sessions/${A.id}/attach`, 'requester', { client: B.client }); if (take.status === 200 || Date.now() - t0 > 25000) break; await wait(1000); }
      const staleAnswer = await call('POST', `/api/r9/turns/${id}/permission`, 'owner', { permissionId: perm.id, decision: 'once', client: A.client });
      const staleStart = await call('POST', '/api/r9/turns', 'owner', { cliSession: A.id, client: A.client, text: 'Create a python script fenced2.py', cwd: ws });
      const staleAppend = await call('POST', `/api/r9/sessions/${A.id}/events`, 'requester', { client: A.client, events: [] });
      const staleMemory = await call('POST', '/api/r9/memory', 'owner', { cliSession: A.id, client: A.client, action: 'list', root: ws });
      const staleUndo = await call('POST', '/api/r9/checkpoints', 'owner', { cliSession: A.id, client: A.client, action: 'list', root: ws });
      reader.cancel().catch(() => {});
      let st; for (let i = 0; i < 20; i++) { st = await call('GET', `/api/r9/turns/${id}`); if (st.body?.data?.final) break; await wait(500); }
      const row = { case: 'fence-stale-client-after-takeover', foreignAnswer: foreign.status, takeover: take.status, takeoverSeconds: Math.round((Date.now() - t0) / 1000), staleAnswer: [staleAnswer.status, staleAnswer.body?.error],
        staleStart: staleStart.status, staleAppend: staleAppend.status, staleMemory: staleMemory.status, staleUndo: staleUndo.status, turn: st.body?.data?.final?.status, fileWritten: fs.existsSync(path.join(ws, 'fenced.py')) };
      record(row.case, row);
      check(row, { foreignRefused: foreign.status === 409, takeover: take.status === 200, staleAnswerRefused: staleAnswer.status === 409, staleStartRefused: staleStart.status === 409,
        staleAppendRefused: staleAppend.status === 409, staleMemoryRefused: staleMemory.status === 409, staleUndoRefused: staleUndo.status === 409, turnStopped: row.turn === 'INTERRUPTED', nothingWritten: !row.fileWritten });
    }

    // Batch 3 (sequential, restarts Core): recovery from the durable journal; a restart during a turn.
    if (want('recovery-after-38s-core-restart')) {
      const s = await session('recover'); const id = await startTurn(s, 'Explain this project [fixture:slow:38000]');
      let st; for (let i = 0; i < 400; i++) { st = await call('GET', `/api/r9/turns/${id}`); if (st.body?.data?.final) break; await wait(500); }
      s.stopBeat(); await core.stop(); core = launch(true); await core.ready;
      const seen = []; const fin = await clientFor(null).turnEvents(id, async e => { seen.push(e); });
      const row = { case: 'recovery-after-38s-core-restart', status: fin.status, recovered: !!fin.recovered, delivered: seen.length, textMatchesLive: fin.text === st.body?.data?.final?.text, confirmedReceipts: receipts().filter(x => x.runId === id && x.status === 'CONFIRMED').length };
      record(row.case, row); check(row, { completed: fin.status === 'COMPLETED', recovered: row.recovered, once: seen.length === 1, sameText: row.textMatchesLive, receiptKept: row.confirmedReceipts >= 1 });
    }
    if (want('core-restart-during-turn')) {
      const s = await session('restartmid'); const id = await startTurn(s, 'Explain this project [fixture:hold:120000]');
      const seen = []; let finals = 0, err = null;
      const followed = clientFor(null).turnEvents(id, async e => { seen.push(e.seq); if (e.type === 'final') finals++; }).catch(e => { err = e.message; });
      await wait(8000); await core.stop(); core = launch(true); await core.ready;
      const fin = await followed; s.stopBeat();
      const row = { case: 'core-restart-during-turn', status: fin?.status ?? null, recovered: !!fin?.recovered, finalsDelivered: finals, error: err, confirmedReceipts: receipts().filter(x => x.runId === id && x.status === 'CONFIRMED').length };
      record(row.case, row); check(row, { interrupted: row.status === 'INTERRUPTED', once: row.finalsDelivered === 1, noError: !err, noConfirmed: row.confirmedReceipts === 0 });
    }
    assert.ok(results.length + failures.length > 0, 'no case ran');
    record('RESULT', { pass: failures.length === 0, passed: results.length, failures, names: results, liveInference: false });
    if (failures.length) process.exitCode = 1;
  } catch (error) {
    record('RESULT', { pass: false, error: String(error.stack || error.message).slice(0, 800) });
    process.exitCode = 1;
  } finally {
    for (const b of beats) clearInterval(b);
    if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    await core.stop(); setTimeout(() => process.exit(process.exitCode || 0), 500).unref();
  }
})();

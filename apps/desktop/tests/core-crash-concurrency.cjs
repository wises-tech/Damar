'use strict';
// (1) Concurrent writers: two independent client processes POST the same / different requestIds at once (30 pairs each).
// (2) Real dispatch crash: 30 hard kills of the Core authority while a canonical Pandawa run is RUNNING against the
//     offline fixture, recovery into a NEW identity, then invariants: OUTCOME_UNKNOWN, receipts byte-identical,
//     no replay, old credentials rejected. Usage: node tests/core-crash-concurrency.cjs <out.jsonl> [iterations]
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict'), { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), node = path.join(root, 'inherited-v53/node.exe');
const out = process.argv[2], N = Number(process.argv[3] || 30);
const base = 'http://127.0.0.1:29623';
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const rows = [], launched = [];
const record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); if (!/iteration|pair/.test(step)) console.log(JSON.stringify(r)); };
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
function launch(dir, extra = []) {
  const c = spawn(node, [path.join(root, 'src/core-host/core-host.cjs'), dir, ...extra], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  launched.push(c); let so = '', se = '';
  c.stdout.on('data', d => so += d); c.stderr.on('data', d => se += d);
  const ready = new Promise((res, rej) => { const t = setTimeout(() => rej(Error('READY_TIMEOUT')), 90000); c.stdout.on('data', () => { const l = so.split('\n').find(x => x.startsWith('{"status":"READY"')); if (l) { clearTimeout(t); res(JSON.parse(l)); } }); c.on('exit', code => { clearTimeout(t); rej(Error('EXIT_' + code + ' ' + se.trim().split('\n').pop())); }); });
  return { c, ready, exited: new Promise(r => c.on('exit', r)) };
}
const call = async (creds, method, p, body, who = 'owner') => {
  const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + creds[who], ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const runs = async creds => (await call(creds, 'GET', '/api/r9/pandawa/runs', null, 'requester')).body.data.runs;
async function waitState(creds, runId, states, ms = 20000) { const until = Date.now() + ms; for (;;) { const r = (await runs(creds)).find(x => x.runId === runId); if (r && states.includes(r.state)) return r; if (Date.now() > until) throw Error('WAIT_' + states + '_' + r?.state); await new Promise(z => setTimeout(z, 50)); } }
// Independent client process: posts once and prints the response; used for concurrent writers.
const CHILD = `const [token,body]=process.argv.slice(1);fetch('${base}/api/r9/pandawa/runs',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body}).then(async r=>console.log(JSON.stringify({status:r.status,body:await r.json()}))).catch(e=>console.log(JSON.stringify({error:e.message})))`;
const post = (token, body) => new Promise(res => { const c = spawn(node, ['-e', CHILD, token, JSON.stringify(body)], { stdio: ['ignore', 'pipe', 'ignore'] }); let o = ''; c.stdout.on('data', d => o += d); c.on('exit', () => res(JSON.parse(o || '{}'))); });
(async () => {
  let dir = `D:/Damar/R9_WORK/r7r3-scratch/claude-crash-${stamp}-0`;
  let h = launch(dir); await h.ready;
  let creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  const X = crypto.createHash('sha256').update('crash-x').digest('hex');
  let sameOk = 0, diffOk = 0;
  const drain = async () => { for (let k = 0; k < 400; k++) { const q = (await call(creds, 'GET', '/api/r9/pandawa/runs', null, 'requester')).body.data.queued; if (q === 0) return; await new Promise(z => setTimeout(z, 50)); } throw Error('QUEUE_NOT_DRAINED'); };
  for (let i = 0; i < N; i++) {
    await drain();
    const same = { requestId: 'req_same_' + i + '_' + crypto.randomUUID().slice(0, 8), cliSession: X, worker: 'nakula', task: 'Synthetic concurrent ' + i };
    const [a, b] = await Promise.all([post(creds.owner, same), post(creds.owner, same)]);
    const statuses = [a.status, b.status].sort().join();
    const oneRun = a.body?.data?.runId && a.body.data.runId === b.body?.data?.runId;
    if (statuses === '200,202' && oneRun) sameOk++;
    const [c1, c2] = await Promise.all([post(creds.owner, { ...same, requestId: 'req_a_' + i + '_' + crypto.randomUUID().slice(0, 8) }), post(creds.owner, { ...same, requestId: 'req_b_' + i + '_' + crypto.randomUUID().slice(0, 8) })]);
    if (c1.status === 202 && c2.status === 202 && c1.body.data.runId !== c2.body.data.runId) diffOk++;
    record('pair', { i, statuses, oneRun, diffStatuses: [c1.status, c2.status], distinct: !!c1.body?.data?.runId && c1.body.data.runId !== c2.body?.data?.runId });
  }
  const after = await runs(creds);
  await new Promise(z => setTimeout(z, 3000));
  record('concurrent-writers', { pairs: N, sameRequestIdExactlyOneRun: sameOk, differentRequestIdsTwoRuns: diffOk, runsListed: after.length });
  assert.equal(sameOk, N); assert.equal(diffOk, N);
  // Backpressure: a burst beyond the bounded queue is refused with 429, never 5xx, never a duplicate run.
  await drain();
  const burst = await Promise.all(Array.from({ length: 14 }, (_, k) => post(creds.owner, { requestId: 'req_burst_' + k + '_' + crypto.randomUUID().slice(0, 8), cliSession: X, worker: 'sadewa', task: '[fixture:slow:300] Synthetic burst ' + k })));
  const bs = burst.map(b => b.status), accepted = burst.filter(b => b.status === 202).map(b => b.body.data.runId);
  record('backpressure', { burst: bs.length, accepted: accepted.length, refused429: bs.filter(s => s === 429).length, other: bs.filter(s => s !== 202 && s !== 429).length, distinctAccepted: new Set(accepted).size });
  assert.ok(bs.every(s => s === 202 || s === 429)); assert.ok(bs.includes(429)); assert.equal(new Set(accepted).size, accepted.length);
  await drain();

  const crash = [];
  for (let i = 0; i < N; i++) {
    const before = fs.existsSync(path.join(dir, 'usage-receipts.jsonl')) ? fs.readFileSync(path.join(dir, 'usage-receipts.jsonl')) : Buffer.alloc(0);
    const r = await call(creds, 'POST', '/api/r9/pandawa/runs', { requestId: 'req_crash_' + i + '_' + crypto.randomUUID().slice(0, 8), cliSession: X, worker: 'puntadewa', task: '[fixture:slow:20000] Synthetic crash ' + i });
    assert.equal(r.status, 202);
    await waitState(creds, r.body.data.runId, ['RUNNING']);
    const receiptsAtCrash = fs.existsSync(path.join(dir, 'usage-receipts.jsonl')) ? fs.readFileSync(path.join(dir, 'usage-receipts.jsonl')) : Buffer.alloc(0);
    const pid = JSON.parse(fs.readFileSync(path.join(dir, 'core-host.json'), 'utf8')).pid;
    const t0 = performance.now();
    execFileSync('taskkill.exe', ['/PID', String(pid), '/F'], { stdio: 'ignore' }); // run-owned authority only
    await h.exited;
    const next = `D:/Damar/R9_WORK/r7r3-scratch/claude-crash-${stamp}-${i + 1}`;
    h = launch(next, ['--recover-from', dir]); await h.ready;
    const old = creds; creds = JSON.parse(fs.readFileSync(path.join(next, 'credentials.json'), 'utf8'));
    const oldStatus = (await fetch(base + '/api/r9/pandawa/runs', { headers: { authorization: 'Bearer ' + old.owner } })).status;
    const ledger = fs.readFileSync(path.join(next, 'pandawa-runs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(e => e.runId === r.body.data.runId);
    await new Promise(z => setTimeout(z, 300));
    const receiptsNow = fs.existsSync(path.join(next, 'usage-receipts.jsonl')) ? fs.readFileSync(path.join(next, 'usage-receipts.jsonl')) : Buffer.alloc(0);
    const rec = { i, recoverMs: Math.round(performance.now() - t0), finalState: ledger.at(-1).state, reason: ledger.at(-1).reason, runningEvents: ledger.filter(e => e.state === 'RUNNING').length,
      receiptsByteIdentical: receiptsNow.equals(receiptsAtCrash) && receiptsAtCrash.equals(before), oldCredentialStatus: oldStatus, recoveredFrom: fs.existsSync(path.join(next, 'RECOVERED_FROM_INTERRUPTION.json')) };
    crash.push(rec); record('iteration', rec);
    assert.equal(rec.finalState, 'OUTCOME_UNKNOWN'); assert.equal(rec.reason, 'HOST_RESTARTED_DURING_RUN'); assert.equal(rec.runningEvents, 1);
    assert.ok(rec.receiptsByteIdentical); assert.equal(oldStatus, 401); assert.ok(rec.recoveredFrom);
    dir = next;
  }
  const ms = crash.map(c => c.recoverMs).sort((a, b) => a - b), q = p => ms[Math.min(ms.length - 1, Math.ceil(p * ms.length) - 1)];
  record('crash-recovery', { samples: crash.length, allOutcomeUnknown: crash.every(c => c.finalState === 'OUTCOME_UNKNOWN'), noReplay: crash.every(c => c.runningEvents === 1), receiptsByteIdentical: crash.every(c => c.receiptsByteIdentical), oldCredentialsRejected: crash.every(c => c.oldCredentialStatus === 401), recoverMs: { p50: q(0.5), p95: q(0.95), max: ms.at(-1) } });
  h.c.send({ type: 'R7R3_STOP' }); assert.equal(await h.exited, 0);
  record('RESULT', { pass: true, classification: 'LIVE_ISOLATED_CORE_REAL_DISPATCH_CRASH + INDEPENDENT_CLIENT_PROCESSES', liveProviderInference: 0 });
  fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
})().catch(e => { record('RESULT', { pass: false, error: String(e.message).slice(0, 300) }); fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); process.exitCode = 1; for (const c of launched) if (c.exitCode === null) { if (c.connected) c.send({ type: 'R7R3_STOP' }); setTimeout(() => c.exitCode === null && c.kill(), 4000).unref(); } });

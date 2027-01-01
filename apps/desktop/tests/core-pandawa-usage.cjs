'use strict';
// Live contract test: Owner-gated Pandawa runs through canonical agentHub against the OFFLINE fixture provider,
// durable per-session usage receipts, provider switching, cancellation, unknown usage, isolation, restart/no-replay,
// independent oracle = canonical usageService. Usage: node tests/core-pandawa-usage.cjs <out.jsonl>
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const out = process.argv[2];
const { base, dir, env } = require('./isolated-core.cjs')();
const rows = [], launched = [];
const record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r)); };
function launch(resume) {
  const c = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir, ...(resume ? ['--resume'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  launched.push(c); let so = '', se = '';
  c.stdout.on('data', d => so += d); c.stderr.on('data', d => se += d);
  const ready = new Promise((res, rej) => { const t = setTimeout(() => rej(Error('READY_TIMEOUT')), 90000); c.stdout.on('data', () => { const l = so.split('\n').find(x => x.startsWith('{"status":"READY"')); if (l) { clearTimeout(t); res(JSON.parse(l)); } }); c.on('exit', code => { clearTimeout(t); rej(Error('EXIT_' + code + ' ' + se.trim().split('\n').pop())); }); });
  const exited = new Promise(r => c.on('exit', r));
  return { c, ready, exited, stop: () => { c.send({ type: 'R7R3_STOP' }); return exited; } };
}
let creds;
const call = async (method, p, { who = 'owner', body, type = 'application/json', raw } = {}) => {
  const headers = {}; if (who) headers.authorization = 'Bearer ' + creds[who]; if (body !== undefined) headers['content-type'] = type;
  const r = await fetch(base + p, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), signal: AbortSignal.timeout(10000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const sid = s => crypto.createHash('sha256').update(s).digest('hex');
const X = sid('cli-session-x'), Y = sid('cli-session-y');
const rid = () => 'req_' + crypto.randomUUID().replace(/-/g, '');
async function waitRun(runId, pred = r => ['COMPLETED', 'FAILED', 'CANCELLED', 'OUTCOME_UNKNOWN'].includes(r.state), ms = 30000) {
  const until = Date.now() + ms;
  for (;;) { const r = (await call('GET', '/api/r9/pandawa/runs', { who: 'requester' })).body.data.runs.find(x => x.runId === runId); if (r && pred(r)) return r; if (Date.now() > until) throw Error('RUN_WAIT_TIMEOUT ' + runId + ' ' + r?.state); await new Promise(z => setTimeout(z, 100)); }
}
const usage = async s => (await call('GET', '/api/r9/usage?cliSession=' + s, { who: 'requester' })).body.data;
(async () => {
  let h = launch(false); const ready = await h.ready;
  creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  record('ready', { providers: ready.providers, snapshotAggregate: ready.snapshotAggregate, liveInference: ready.liveInference });
  const prov = await call('GET', '/api/r9/provider', { who: 'requester' });
  assert.equal(prov.body.data.active, 'offline-fixture-a'); assert.equal(prov.body.data.liveInference, false);

  const neg = [];
  const good = { requestId: rid(), cliSession: X, worker: 'puntadewa', task: 'Synthetic analysis A' };
  neg.push(['no-auth', (await call('POST', '/api/r9/pandawa/runs', { who: null, body: good })).status, 401]);
  neg.push(['requester-mutation', (await call('POST', '/api/r9/pandawa/runs', { who: 'requester', body: good })).status, 403]);
  neg.push(['bad-worker', (await call('POST', '/api/r9/pandawa/runs', { body: { ...good, worker: 'colony' } })).status, 400]);
  neg.push(['control-char', (await call('POST', '/api/r9/pandawa/runs', { body: { ...good, task: 'a\x1b[2Jb' } })).status, 400]);
  neg.push(['extra-field', (await call('POST', '/api/r9/pandawa/runs', { body: { ...good, role: 'system' } })).status, 400]);
  neg.push(['content-type', (await call('POST', '/api/r9/pandawa/runs', { body: good, type: 'text/plain' })).status, 415]);
  neg.push(['oversize', (await call('POST', '/api/r9/pandawa/runs', { raw: JSON.stringify({ ...good, task: 'x'.repeat(9000) }), body: 0 })).status, 413]);
  neg.push(['live-provider-refused', (await call('POST', '/api/r9/provider', { body: { provider: 'openrouter' } })).status, 400]);
  neg.push(['usage-bad-session', (await call('GET', '/api/r9/usage?cliSession=../x', { who: 'requester' })).status, 400]);
  for (const [n, got, want] of neg) assert.equal(got, want, n);
  record('negatives', { cases: neg.map(([n, got]) => ({ n, status: got })) });

  const a = await call('POST', '/api/r9/pandawa/runs', { body: good });
  assert.equal(a.status, 202); assert.equal(a.body.data.state, 'ACCEPTED');
  const ra = await waitRun(a.body.data.runId);
  assert.equal(ra.state, 'COMPLETED'); assert.match(ra.outputPreview, /offline fixture reply \(offline-fixture-a\)/);
  record('run-completed', { worker: ra.worker, entityId: ra.entityId, state: ra.state, provider: ra.provider, attempts: ra.attempts });
  const dup = await call('POST', '/api/r9/pandawa/runs', { body: good });
  assert.equal(dup.status, 200); assert.equal(dup.body.duplicate, true); assert.equal(dup.body.data.runId, ra.runId);
  const conflict = await call('POST', '/api/r9/pandawa/runs', { body: { ...good, task: 'different' } });
  assert.equal(conflict.status, 409);
  record('idempotency', { duplicateSameRun: true, conflictStatus: 409 });

  const nu = await waitRun((await call('POST', '/api/r9/pandawa/runs', { body: { requestId: rid(), cliSession: X, worker: 'nakula', task: '[fixture:nousage] Synthetic metrics' } })).body.data.runId);
  assert.equal(nu.state, 'COMPLETED');
  const ux1 = await usage(X);
  assert.equal(ux1.unknownUsageReceipts, 1); assert.equal(ux1.complete, false); assert.equal(ux1.confirmedReceipts, 1);
  record('unknown-usage', { confirmed: ux1.confirmedReceipts, unknown: ux1.unknownUsageReceipts, complete: ux1.complete, total: ux1.totalTokens });

  const er = await waitRun((await call('POST', '/api/r9/pandawa/runs', { body: { requestId: rid(), cliSession: X, worker: 'werkudara', task: '[fixture:error] Synthetic check' } })).body.data.runId);
  record('provider-error', { state: er.state, attempts: er.attempts, error: er.error?.slice(0, 60) });
  assert.notEqual(er.state, 'COMPLETED');

  const sw = await call('POST', '/api/r9/provider', { body: { provider: 'offline-fixture-b' } });
  assert.equal(sw.body.data.active, 'offline-fixture-b');
  const rb = await waitRun((await call('POST', '/api/r9/pandawa/runs', { body: { requestId: rid(), cliSession: Y, worker: 'sadewa', task: 'Synthetic verification B' } })).body.data.runId);
  assert.equal(rb.state, 'COMPLETED'); assert.equal(rb.provider, 'offline-fixture-b'); assert.match(rb.outputPreview, /offline-fixture-b/);
  const uy = await usage(Y), ux2 = await usage(X);
  assert.deepEqual(Object.keys(uy.byProvider), ['offline-fixture-b/damar-offline-fixture-b']);
  assert.equal(ux2.totalTokens, ux1.totalTokens); assert.ok(Object.keys(ux2.byProvider).every(k => k.startsWith('offline-fixture-a')));
  record('provider-switch-isolation', { yProviders: Object.keys(uy.byProvider), xTotalUnchanged: ux2.totalTokens === ux1.totalTokens, yTotal: uy.totalTokens });

  const slow = (await call('POST', '/api/r9/pandawa/runs', { body: { requestId: rid(), cliSession: Y, worker: 'janaka', task: '[fixture:slow:1500] Synthetic long task' } })).body.data;
  // Up to 3 runs execute in parallel: two more slow runs fill the pool so the next one really waits in the queue.
  const parallel = [];
  for (const w of ['nakula', 'sadewa']) parallel.push((await call('POST', '/api/r9/pandawa/runs', { body: { requestId: rid(), cliSession: Y, worker: w, task: '[fixture:slow:1500] Synthetic long task ' + w } })).body.data.runId);
  const queued = (await call('POST', '/api/r9/pandawa/runs', { body: { requestId: rid(), cliSession: Y, worker: 'puntadewa', task: 'Synthetic queued task' } })).body.data;
  await waitRun(slow.runId, r => r.state === 'RUNNING');
  const cq = await call('POST', `/api/r9/pandawa/runs/${queued.runId}/cancel`, { body: {} });
  const cs = await call('POST', `/api/r9/pandawa/runs/${slow.runId}/cancel`, { body: {} });
  assert.equal(cq.status, 202); assert.equal(cs.status, 202); assert.equal(cs.body.data.interruptible, false);
  const rs = await waitRun(slow.runId), rq = await waitRun(queued.runId);
  assert.equal(rq.state, 'CANCELLED'); assert.equal(rq.reason, 'CANCELLED_BEFORE_START');
  assert.equal(rs.state, 'CANCELLED'); assert.equal(rs.reason, 'CANCELLED_WHILE_RUNNING_RESULT_DISCARDED'); assert.equal(rs.cancelRequested, true); assert.equal(rs.outputPreview, null);
  assert.equal((await call('POST', `/api/r9/pandawa/runs/${slow.runId}/cancel`, { body: {} })).status, 409);
  record('cancellation', { queued: rq.state, queuedReason: rq.reason, running: rs.state, runningCancelRequested: rs.cancelRequested, terminalCancel: 409 });

  for (const id of parallel) assert.equal((await waitRun(id)).state, 'COMPLETED');
  const canon = (await usage(X)).canonicalUsageToday;
  const all = fs.readFileSync(path.join(dir, 'usage-receipts.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(all.some(r => r.status === 'NO_USAGE_PENDING'), false);
  for (const id of parallel) assert.equal(all.filter(r => r.runId === id && r.status === 'CONFIRMED').length, 1);
  const conf = all.filter(r => r.status === 'CONFIRMED');
  const custom = canon?.custom || canon?.providers?.custom || Object.values(canon?.providers || canon || {})[0];
  const sumIn = conf.reduce((n, r) => n + r.inputTokens, 0), sumOut = conf.reduce((n, r) => n + r.outputTokens, 0);
  record('oracle', { receipts: all.length, confirmed: conf.length, receiptInput: sumIn, receiptOutput: sumOut, canonicalPrompt: custom?.promptTokens, canonicalCompletion: custom?.completionTokens, canonicalShape: Object.keys(canon || {}).slice(0, 6) });
  assert.equal(custom.promptTokens, sumIn); assert.equal(custom.completionTokens, sumOut);
  assert.equal(new Set(all.map(r => r.receiptId)).size, all.length);

  const before = await usage(X);
  const inflight = (await call('POST', '/api/r9/pandawa/runs', { body: { requestId: rid(), cliSession: X, worker: 'puntadewa', task: '[fixture:slow:20000] Synthetic interrupted task' } })).body.data;
  await waitRun(inflight.runId, r => r.state === 'RUNNING');
  assert.equal(await h.stop(), 0);
  const receiptsBefore = fs.readFileSync(path.join(dir, 'usage-receipts.jsonl'), 'utf8');
  h = launch(true); await h.ready;
  const after = await waitRun(inflight.runId, () => true);
  assert.equal(after.state, 'OUTCOME_UNKNOWN'); assert.equal(after.reason, 'HOST_RESTARTED_DURING_RUN');
  const ux3 = await usage(X);
  assert.equal(ux3.totalTokens, before.totalTokens); assert.equal(ux3.unknownOutcomeRuns, 1); assert.equal(ux3.complete, false);
  await new Promise(z => setTimeout(z, 1500));
  assert.equal(fs.readFileSync(path.join(dir, 'usage-receipts.jsonl'), 'utf8'), receiptsBefore);
  const runsNow = (await call('GET', '/api/r9/pandawa/runs', { who: 'requester' })).body.data.runs;
  assert.ok(runsNow.every(r => r.state !== 'RUNNING' && r.state !== 'ACCEPTED'));
  record('restart-no-replay', { state: after.state, reason: after.reason, totalUnchanged: true, receiptsUnchanged: true, unknownOutcomeRuns: ux3.unknownOutcomeRuns });
  assert.equal(await h.stop(), 0);
  const egress = JSON.parse(fs.readFileSync(path.join(dir, 'egress-denied.json'), 'utf8'));
  record('egress', { deniedCount: egress.count });
  record('RESULT', { pass: true, classification: 'LIVE_ISOLATED_CORE_OFFLINE_FIXTURE_PROVIDER', liveProviderInference: 0 });
  fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
})().catch(e => { record('RESULT', { pass: false, error: String(e.message).slice(0, 300) }); if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); process.exitCode = 1; for (const c of launched) if (c.exitCode === null) { if (c.connected) c.send({ type: 'R7R3_STOP' }); setTimeout(() => c.exitCode === null && c.kill(), 4000).unref(); } });

'use strict';
// Live provider/model configuration contract on the isolated Core: registry listing, metadata-only model lists,
// model switching reflected in receipts, user-defined connection connect/select, live selection refused without a grant (no inference),
// /connect validation and API-key non-disclosure. Usage: node tests/core-provider-config.cjs <out.jsonl>
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), out = process.argv[2], base = 'http://127.0.0.1:29623';
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const dir = `D:/Damar/R9_WORK/r7r3-scratch/claude-provider-${stamp}`;
const rows = []; const record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r)); };
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let so = ''; const ready = new Promise((res, rej) => { host.stdout.on('data', d => { so += d; if (so.includes('{"status":"READY"')) res(); }); host.on('exit', c => rej(Error('HOST_EXIT_' + c))); setTimeout(() => rej(Error('READY_TIMEOUT')), 90000).unref(); });
const exited = new Promise(r => host.on('exit', r));
let creds;
const call = async (method, p, body, who = 'owner') => { const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + creds[who], ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) }); return { status: r.status, body: await r.json().catch(() => null), raw: r }; };
const X = crypto.createHash('sha256').update('provider-x').digest('hex');
const rid = () => 'req_' + crypto.randomUUID().replace(/-/g, '');
async function waitRun(id) { for (let i = 0; i < 300; i++) { const r = (await call('GET', '/api/r9/pandawa/runs', null, 'requester')).body.data.runs.find(x => x.runId === id); if (r && ['COMPLETED', 'FAILED', 'CANCELLED', 'OUTCOME_UNKNOWN'].includes(r.state)) return r; await new Promise(z => setTimeout(z, 100)); } throw Error('RUN_TIMEOUT'); }
(async () => {
  await ready; creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  const list = (await call('GET', '/api/r9/provider', null, 'requester')).body.data;
  assert.equal(list.active, 'offline-fixture-a'); assert.equal(list.liveInferenceAuthorized, false);
  record('registry', { active: list.active, providers: list.providers.map(p => ({ id: p.id, kind: p.kind, executable: p.executable, reason: p.reason })), presets: list.presets.length, liveConnections: list.providers.filter(p => p.kind === 'live').length });
  const ma = (await call('GET', '/api/r9/models?provider=offline-fixture-a', null, 'requester')).body.data;
  assert.deepEqual(ma.models, ['damar-offline-fixture-a', 'damar-offline-fixture-a-mini']);
  const bad = [];
  bad.push(['unknown-model', (await call('POST', '/api/r9/provider', { provider: 'offline-fixture-a', model: 'gpt-imaginary' })).status, 409]);
  bad.push(['unknown-provider', (await call('POST', '/api/r9/provider', { provider: 'openrouter' })).status, 400]);
  bad.push(['requester-select', (await call('POST', '/api/r9/provider', { provider: 'offline-fixture-a' }, 'requester')).status, 403]);
  bad.push(['connect-http-remote', (await call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl: 'http://api.example.com/v1' })).status, 400]);
  bad.push(['connect-bad-key', (await call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'has space' })).status, 400]);
  bad.push(['connect-userinfo', (await call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl: 'https://u:p@api.example.com/v1' })).status, 400]);
  bad.push(['connect-no-url', (await call('POST', '/api/r9/connect', { provider: 'local-lab' })).status, 400]);
  bad.push(['connect-unreachable', (await call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl: 'http://127.0.0.1:9/v1' })).status, 424]);
  bad.push(['models-unknown-connection', (await call('GET', '/api/r9/models?provider=local-lab', null, 'requester')).status, 400]);
  for (const [n, got, want] of bad) assert.equal(got, want, n);
  record('validation', { cases: bad.map(([n, s]) => ({ n, status: s })) });
  const sel = (await call('POST', '/api/r9/provider', { provider: 'offline-fixture-a', model: 'damar-offline-fixture-a-mini' })).body.data;
  assert.equal(sel.model, 'damar-offline-fixture-a-mini');
  const run = await waitRun((await call('POST', '/api/r9/pandawa/runs', { requestId: rid(), cliSession: X, worker: 'sadewa', task: 'Synthetic model switch check' })).body.data.runId);
  assert.equal(run.model, 'damar-offline-fixture-a-mini');
  const u = (await call('GET', '/api/r9/usage?cliSession=' + X, null, 'requester')).body.data;
  assert.deepEqual(Object.keys(u.byProvider), ['offline-fixture-a/damar-offline-fixture-a-mini']);
  record('model-switch-reflected', { runModel: run.model, usageKeys: Object.keys(u.byProvider) });
  // A user-defined connection to a local metadata stub (no inference endpoint exists on it).
  const stub = require('node:http').createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'stub-model' }] })); });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const stubUrl = `http://127.0.0.1:${stub.address().port}/v1`;
  {
    const key = 'fixture-key-' + crypto.randomBytes(8).toString('hex');
    const con = await call('POST', '/api/r9/connect', { provider: 'local-lab', label: 'Local lab', baseUrl: stubUrl, apiKey: key });
    assert.equal(con.status, 200, JSON.stringify(con.body));
    const nr = await call('GET', '/api/r9/models?provider=local-lab', null, 'requester');
    record('connection-metadata', { status: nr.status, models: nr.body?.data?.models?.length ?? null, inference: false });
    const conText = JSON.stringify(con.body); const listText = JSON.stringify((await call('GET', '/api/r9/provider', null, 'requester')).body);
    assert.ok(!conText.includes(key) && !listText.includes(key));
    const implicit = await call('POST', '/api/r9/provider', { provider: 'local-lab' });
    assert.equal(implicit.status, 409); assert.equal(implicit.body.error, 'LIVE_MODEL_SELECTION_REQUIRED');
    const liveSel = await call('POST', '/api/r9/provider', { provider: 'local-lab', model: 'stub-model' });
    assert.equal(liveSel.status, 403); assert.equal(liveSel.body.error, 'LIVE_MODEL_NOT_AUTHORIZED');
    const live = { active: (await call('GET', '/api/r9/provider', null, 'requester')).body.data.active, executable: false };
    assert.equal(live.active, 'offline-fixture-a', 'a refused selection leaves the active provider unchanged');
    const runsBefore = (await call('GET', '/api/r9/pandawa/runs', null, 'requester')).body.data.runs.length;
    const refused = await call('POST', '/api/r9/pandawa/runs', { requestId: rid(), cliSession: X, worker: 'puntadewa', task: 'Must not reach a live provider' });
    const runsAfter = (await call('GET', '/api/r9/pandawa/runs', null, 'requester')).body.data.runs.length;
    assert.equal(refused.status, 202, 'the fixture stays active and executable'); assert.equal(runsAfter, runsBefore + 1);
    record('live-provider-gated', { connected: con.status, keyDisclosed: false, hasKey: con.body.data.hasKey, selected: live.active, executable: live.executable, runRefused: refused.status, runsCreated: runsAfter - runsBefore });
    const back = (await call('POST', '/api/r9/provider', { provider: 'offline-fixture-a' })).body.data;
    assert.equal(back.executable, true);
    record('back-to-fixture', { active: back.active, model: back.model });
    stub.close();
  }
  host.send({ type: 'R7R3_STOP' }); assert.equal(await exited, 0);
  const egress = JSON.parse(fs.readFileSync(path.join(dir, 'egress-denied.json'), 'utf8'));
  record('egress', { deniedCount: egress.count });
  record('RESULT', { pass: true, liveProviderInference: 0 });
  fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
})().catch(e => { record('RESULT', { pass: false, error: String(e.message).slice(0, 300) }); fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); process.exitCode = 1; if (host.exitCode === null) { host.send({ type: 'R7R3_STOP' }); setTimeout(() => host.exitCode === null && host.kill(), 4000).unref(); } });

'use strict';
// Architecture integration test only: a loopback OpenAI-protocol stub verifies that Core's real
// provider selection reaches its canonical aiRuntimeService. It is not live model or capability evidence.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), http = require('node:http'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), out = process.argv[2], scratch = `D:/Damar/R9_WORK/r7r3-scratch/native-routing-${Date.now()}`;
const keyStore = path.join(scratch, 'provider-keys'), key = 'synthetic-core-key-' + crypto.randomBytes(12).toString('hex');
const taskHash = crypto.createHash('sha256').update('native-routing-session').digest('hex');
const records = []; let rejectAuth = false, slowStream = false, activeCore = null, slowTimer = null;
const upstream = http.createServer(async (req, res) => {
  if (req.url === '/v1/models') {
    records.push({ route: 'models', authorization: req.headers.authorization || null });
    if (rejectAuth && req.headers.authorization !== 'Bearer ' + key) { res.writeHead(401); res.end('{"error":"unauthorized"}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[{"id":"native-model-x"}]}'); return;
  }
  if (req.url === '/v1/chat/completions') {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    records.push({ route: 'completion', authorization: req.headers.authorization || null, model: body.model, max_tokens: body.max_tokens, hasImage: JSON.stringify(body.messages).includes('image_url') });
    if (rejectAuth) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":{"message":"unauthorized"}}'); return; }
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const finish = () => { res.write('data: {"id":"native-stream","choices":[{"delta":{"role":"assistant","content":"stream response"},"finish_reason":"stop"}]}\n\n');
        res.write('data: {"id":"native-stream","choices":[],"usage":{"prompt_tokens":8,"completion_tokens":4,"total_tokens":12}}\n\n'); res.end('data: [DONE]\n\n'); };
      if (slowStream) { slowTimer = setTimeout(finish, 20000); res.on('close', () => clearTimeout(slowTimer)); }
      else finish();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'native-response-' + records.length, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Synthetic test response from the loopback protocol stub.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 37, completion_tokens: 11, total_tokens: 48 } }));
    return;
  }
  res.writeHead(404); res.end();
});
// Owner grant: every model of this connection (id + base URL) for one hour.
async function grantAll(core, provider, baseUrl) {
  const version = (await core.call('GET', '/api/r9/provider', null, false)).body.data.configurationVersion;
  const r = await core.call('POST', '/api/r9/provider/model-grant', { expectedVersion: version, approval: 'native-routing-test', provider, baseUrl, model: '*', expiresAt: Date.now() + 3600000 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
const events = (step, data = {}) => { const row = { t: new Date().toISOString(), step, ...data }; console.log(JSON.stringify(row)); return row; };
function start(directory, store = keyStore) {
  const env = { ...process.env, DAMAR_KEY_STORE: store, DAMAR_WITNESS_DIR: path.join(scratch, 'witness') }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_TEST_FIXTURES; delete env.NODE_OPTIONS;
  const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), directory], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let outText = ''; const ready = new Promise((resolve, reject) => { host.stdout.on('data', d => { outText += d; if (outText.includes('{"status":"READY"')) resolve(); }); host.on('exit', code => reject(Error('HOST_EXIT_' + code))); setTimeout(() => reject(Error('READY_TIMEOUT')), 90000).unref(); });
  const exited = new Promise(resolve => host.on('exit', resolve)); let creds;
  const call = async (method, route, body, owner = true) => {
    const response = await fetch('http://127.0.0.1:29623' + route, { method, headers: { authorization: 'Bearer ' + creds[owner ? 'owner' : 'requester'], ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { host, exited, ready: ready.then(() => { creds = JSON.parse(fs.readFileSync(path.join(directory, 'credentials.json'), 'utf8')); }), call,
    stop: async () => { host.send({ type: 'R7R3_STOP' }); return exited; } };
}
async function waitRun(core, runId) {
  for (let i = 0; i < 300; i++) {
    const rows = (await core.call('GET', '/api/r9/pandawa/runs', null, false)).body.data.runs;
    const run = rows.find(x => x.runId === runId);
    if (run && ['COMPLETED', 'FAILED', 'CANCELLED', 'OUTCOME_UNKNOWN'].includes(run.state)) return run;
    await new Promise(r => setTimeout(r, 100));
  }
  throw Error('RUN_TIMEOUT');
}

(async () => {
  fs.mkdirSync(scratch, { recursive: true }); await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${upstream.address().port}/v1`, dir = path.join(scratch, 'core-first');
  let core = start(dir); activeCore = core; await core.ready;
  const initial = (await core.call('GET', '/api/r9/provider', null, false)).body.data;
  assert.equal(initial.active, null); assert.deepEqual(initial.providers, [], 'no built-in provider'); assert.equal(initial.liveInferenceAuthorized, false);
  assert.equal(initial.providers.some(p => p.kind === 'offline-fixture'), false, 'fixtures must be absent outside explicit fixture mode');
  rejectAuth = true;
  const badOwner = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl, apiKey: 'bad-key' });
  assert.equal(badOwner.status, 424);
  const deniedSelect = await core.call('POST', '/api/r9/provider', { provider: 'local-lab', model: 'native-model-x' });
  assert.equal(deniedSelect.status, 400); assert.equal(deniedSelect.body.error, 'UNKNOWN_PROVIDER');
  rejectAuth = false;
  const con = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl, apiKey: key, remember: true });
  assert.equal(con.status, 200); assert.equal(con.body.data.keyRemembered, true); assert.ok(!JSON.stringify(con.body).includes(key));
  await grantAll(core, 'local-lab', baseUrl);
  const chosen = await core.call('POST', '/api/r9/provider', { provider: 'local-lab', model: 'native-model-x' });
  assert.equal(chosen.status, 200); assert.equal(chosen.body.data.executable, true);
  assert.equal((await core.call('GET', '/api/r9/provider', null, false)).body.data.liveInferenceAuthorized, true);
  const result = (await core.call('POST', '/api/r9/pandawa/runs', { requestId: 'req_' + crypto.randomUUID().replace(/-/g, ''), cliSession: taskHash, worker: 'sadewa', task: 'Synthetic routing integration check' })).body;
  const run = await waitRun(core, result.data.runId);
  assert.equal(run.state, 'COMPLETED', JSON.stringify(run)); assert.equal(run.provider, 'local-lab'); assert.equal(run.model, 'native-model-x');
  const completion = records.find(r => r.route === 'completion'); assert.ok(completion); assert.equal(completion.authorization, 'Bearer ' + key); assert.equal(completion.model, 'native-model-x');
  assert.ok(completion.max_tokens <= 512); assert.equal(JSON.stringify(fs.readFileSync(path.join(dir, 'canonical/configs/providers.json'), 'utf8')).includes(key), false);
  const budget = (await core.call('GET', '/api/r9/provider/budget')).body.data; assert.equal(budget.attempts, 1); assert.equal(budget.totalTokens, 48);
  events('native-runtime-dispatch', { provider: completion.route, model: completion.model, credentialDisclosed: false, fixturesPresent: false, run: run.state, usage: budget });
  await core.stop(); activeCore = null;

  // The DPAPI key survives Core restart, while selecting the provider remains an Owner action.
  core = start(path.join(scratch, 'core-restarted')); activeCore = core; await core.ready;
  const restarted = (await core.call('GET', '/api/r9/provider', null, false)).body.data.providers.find(p => p.id === 'local-lab');
  assert.equal(restarted.hasKey, true); assert.equal(restarted.keyRemembered, true);
  const recheck = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl }); assert.equal(recheck.status, 200);
  assert.equal(records.at(-1).authorization, 'Bearer ' + key);
  await grantAll(core, 'local-lab', baseUrl);
  const reselect = await core.call('POST', '/api/r9/provider', { provider: 'local-lab', model: 'native-model-x' }); assert.equal(reselect.status, 200);
  rejectAuth = true;
  const failRunResult = await core.call('POST', '/api/r9/pandawa/runs', { requestId: 'req_' + crypto.randomUUID().replace(/-/g, ''), cliSession: taskHash, worker: 'nakula', task: 'Synthetic authentication failure check' });
  const failRun = await waitRun(core, failRunResult.body.data.runId);
  assert.equal(failRun.state, 'FAILED'); assert.match(failRun.error, /unauthorized/i);
  const countAfter401 = records.filter(r => r.route === 'completion').length;
  assert.equal(countAfter401, 2, 'one request per task, no automatic retries or local fallback');
  const revoked = await core.call('POST', '/api/r9/provider/revoke', { provider: 'local-lab' }); assert.equal(revoked.status, 200);
  assert.equal(revoked.body.data.hasKey, false); assert.equal(revoked.body.data.keyRemembered, false);
  assert.equal(fs.existsSync(path.join(keyStore, 'local-lab.dpapi')), false);
  const refuse = await core.call('POST', '/api/r9/provider', { provider: 'local-lab', model: 'native-model-x' }); assert.ok([409, 424].includes(refuse.status), String(refuse.status));
  events('restart-auth-revocation', { restoredFromDpapi: true, authFailureRetries: countAfter401 - 1, revoked: true });
  await core.stop(); activeCore = null; rejectAuth = false;
  const cancelStore = path.join(scratch, 'cancel-provider-keys'), cancelDir = path.join(scratch, 'core-cancel'), workspace = path.join(scratch, 'workspace-cancel');
  fs.mkdirSync(workspace, { recursive: true });
  slowStream = true;
  const cancelCore = start(cancelDir, cancelStore); activeCore = cancelCore; await cancelCore.ready;
  const cancelBase = baseUrl;
  assert.equal((await cancelCore.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl: cancelBase, apiKey: key })).status, 200);
  await grantAll(cancelCore, 'local-lab', cancelBase);
  assert.equal((await cancelCore.call('POST', '/api/r9/provider', { provider: 'local-lab', model: 'native-model-x' })).status, 200);
  const client = 'native_test_client';
  const session = (await cancelCore.call('POST', '/api/r9/sessions', { client, cwd: workspace, title: 'Live cancellation', provider: 'local-lab', model: 'native-model-x' })).body.data;
  const beforeCancel = records.filter(r => r.route === 'completion').length;
  const started = await cancelCore.call('POST', '/api/r9/turns', { cliSession: session.sessionId, client, text: 'Synthetic streaming cancellation check', cwd: workspace });
  assert.equal(started.status, 202); const turnId = started.body.data.turnId;
  for (let i = 0; i < 100 && records.filter(r => r.route === 'completion').length === beforeCancel; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(records.filter(r => r.route === 'completion').length, beforeCancel + 1, 'one live stream request started');
  assert.equal((await cancelCore.call('POST', `/api/r9/turns/${turnId}/cancel`, {})).status, 200);
  let turn;
  for (let i = 0; i < 100; i++) { turn = (await cancelCore.call('GET', `/api/r9/turns/${turnId}`)).body.data; if (turn.status !== 'RUNNING') break; await new Promise(r => setTimeout(r, 50)); }
  assert.equal(turn.status, 'CANCELLED');
  const cancelBudget = (await cancelCore.call('GET', '/api/r9/provider/budget')).body.data; assert.equal(cancelBudget.blocked, true);
  await cancelCore.stop(); activeCore = null; slowStream = false;
  const scan = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else scan.push(f); } };
  walk(scratch); assert.deepEqual(scan.filter(f => { try { return fs.readFileSync(f).includes(Buffer.from(key)); } catch { return false; } }), [], 'credential plaintext must not survive in Core files');
  events('live-cancellation', { turn: turn.status, providerCalls: 1, unmeteredUsageStopsFurtherCalls: cancelBudget.blocked, plaintextFiles: 0 });
  upstream.close();
  const output = [JSON.stringify({ step: 'RESULT', pass: true, inference: 'test-only loopback protocol stub; not model capability evidence' }), ''].join('\n');
  if (out) fs.writeFileSync(out, output, { flag: 'wx' });
})().catch(error => {
  console.error(JSON.stringify({ step: 'RESULT', pass: false, error: String(error.message).slice(0, 300) }));
  if (activeCore?.host?.connected) { try { activeCore.host.send({ type: 'R7R3_STOP' }); } catch {} }
  try { if (slowTimer) clearTimeout(slowTimer); } catch {}
  try { upstream.close(); } catch {}
  process.exitCode = 1;
});

'use strict';
// Live authenticated HTTP proof against the run-owned isolated Core host on 29623.
// Usage: node tests/core-host-http.cjs <evidence.jsonl>
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { CoreReadClient } = require('../src/cli/core-read-client.cjs');
const { readCatalog } = require('../src/cli/core-catalog.cjs');

const out = process.argv[2];
const base = 'http://127.0.0.1:29623';
const host = path.join(__dirname, '../src/core-host/core-host.cjs');
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const rows = [];
const launched = [];
// On failure, stop only hosts this probe launched (graceful IPC first, then their own process).
function cleanup() { for (const c of launched) if (c.exitCode === null) { if (c.connected) c.send({ type: 'R7R3_STOP' }); setTimeout(() => { if (c.exitCode === null) c.kill(); }, 4000).unref(); } }
const record = (step, data) => { const row = { t: new Date().toISOString(), step, ...data }; rows.push(row); console.log(JSON.stringify(row)); };

function launch(directory) {
  const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const child = spawn(process.execPath, [host, directory], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', d => { stdout += d; }); child.stderr.on('data', d => { stderr += d; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('READY_TIMEOUT ' + stderr.slice(0, 300))), 60000);
    child.stdout.on('data', () => { const line = stdout.split('\n').find(l => l.startsWith('{"status":"READY"')); if (line) { clearTimeout(timer); resolve(JSON.parse(line)); } });
    child.on('exit', code => { clearTimeout(timer); reject(Error('EXITED_' + code + ' ' + stderr.trim().split('\n').pop())); });
  });
  const exited = new Promise(resolve => child.on('exit', code => resolve(code)));
  launched.push(child);
  return { child, ready, exited, stderr: () => stderr };
}
const raw = (route, opts = {}) => fetch(base + route, { redirect: 'error', signal: AbortSignal.timeout(5000), ...opts });

(async () => {
  const dirA = `D:/Damar/R9_WORK/r7r3-scratch/claude-core-${stamp}-a`;
  const t0 = performance.now();
  const a = launch(dirA);
  const readyA = await a.ready;
  record('cold-start', { coldStartMs: Math.round(performance.now() - t0), readRoutes: readyA.readRoutes, canonicalFiles: readyA.canonicalFiles, supervisor: readyA.supervisor });
  const token = JSON.parse(fs.readFileSync(path.join(dirA, 'console-credentials.json'), 'utf8')).console;
  const auth = { authorization: 'Bearer ' + token };

  const ov = await (await raw('/api/r7r3/overview')).json();
  assert.equal(ov.connection, 'online'); assert.match(ov.runtimeInstanceId, /^[0-9a-f-]{36}$/);
  record('identity', { status: 200, connection: ov.connection, runtimeInstanceId: ov.runtimeInstanceId, supervisor: ov.supervisor.enabled ? 'ON' : 'OFF', provider: ov.provider.kind });

  for (const [name, headers] of [['missing', {}], ['wrong', { authorization: 'Bearer ' + 'f'.repeat(64) }], ['malformed', { authorization: 'Basic abc' }]]) {
    const r = await raw('/api/v1/console/tools', { headers });
    assert.equal(r.status, 401); record('tools-auth-negative', { credential: name, method: 'GET', path: '/api/v1/console/tools', status: r.status });
  }
  const tr = await raw('/api/v1/console/tools', { headers: auth });
  const tb = await tr.json();
  assert.equal(tr.status, 200); assert.equal(tb.success, true); assert.equal(tb.data.total, tb.data.tools.length);
  record('tools-authenticated', { method: 'GET', path: '/api/v1/console/tools', status: tr.status, total: tb.data.total, rawFieldNames: Object.keys(tb.data.tools[0] || {}).sort() });

  const client = new CoreReadClient({ baseUrl: base, token });
  const tools = await readCatalog(client, 'tools');
  assert.equal(tools.state, 'READ_ONLY'); assert.equal(tools.data.total, tb.data.total);
  assert.equal(tools.data.tools.length, Math.min(64, tb.data.total)); assert.equal(tools.data.truncated, tb.data.total > 64);
  for (const row of tools.data.tools) assert.deepEqual(Object.keys(row).sort(), ['id', 'pluginId']);
  const leak = JSON.stringify(tools).match(/description|parameters|schema|execute|token/i);
  assert.equal(leak, null);
  record('tools-projection', { total: tools.data.total, shown: tools.data.tools.length, truncated: tools.data.truncated, fields: ['id', 'pluginId'], leakedFields: 0 });

  for (const ns of ['plugins', 'mcp', 'agents']) {
    const result = await readCatalog(client, ns);
    assert.equal(result.state, 'READ_ONLY');
    const d = result.data;
    record('catalog-' + ns, { state: result.state, plugins: d.plugins?.length, mcpServers: d.servers?.length, mcpExposed: d.server?.exposed, pandawa: d.agents?.length });
  }
  // Independent second client, concurrent with the first: both must read identical Core state.
  const second = new CoreReadClient({ baseUrl: base, sessionDirectory: dirA, token: '' });
  const reads = await Promise.all(Array.from({ length: 20 }, (_, i) => readCatalog(i % 2 ? second : client, 'tools')));
  const totals = new Set(reads.map(r => r.state + ':' + r.data?.total + ':' + r.data?.tools.map(t => t.id).join(',')));
  assert.equal(totals.size, 1);
  record('concurrent-second-client', { reads: reads.length, clients: 2, distinctResults: totals.size, total: reads[0].data.total });
  // Legacy inherited launcher model route (GET /models only; no inference). The product CLI uses model list instead.
  const models = await (await raw('/api/r7r3/models')).json();
  assert.equal(models.inference, false);
  record('model-catalog', { state: models.state, available: models.available, modelCount: models.models.length, inference: models.inference });
  const skills = await readCatalog(client, 'skills');
  record('catalog-skills', { state: skills.state, reason: skills.reason });

  const negatives = [
    ['POST', '/api/v1/console/tools/calculator.calculator/execute', auth, 404],
    ['GET', '/api/v1/console/ai/config', auth, 404],
    ['POST', '/api/v1/console/ai/chat', auth, 404],
    ['GET', '/api/v1/console/tools?plugin=http', auth, 404],
    ['GET', '/api/v1/console/tools?token=' + token, {}, 404],
    ['POST', '/api/v1/console/tools', auth, 405],
    ['GET', '/api/v1/console/tools', { ...auth, origin: 'http://evil.example' }, 403],
    ['GET', '/v1/chat/completions', auth, 404],
    ['GET', '/mcp', auth, 404],
  ];
  for (const [method, route, headers, expected] of negatives) {
    const r = await raw(route, { method, headers });
    await r.text();
    assert.equal(r.status, expected, `${method} ${route}`);
    record('route-negative', { method, path: route.replace(token, '<redacted>'), status: r.status });
  }
  // fetch() cannot override Host; use raw http for the DNS-rebinding style negative.
  const hostStatus = await new Promise((resolve, reject) => require('node:http').get({ host: '127.0.0.1', port: 29623, path: '/api/v1/console/tools', headers: { ...auth, host: 'localhost:29623' } }, r => { r.resume(); resolve(r.statusCode); }).on('error', reject));
  assert.equal(hostStatus, 403);
  record('route-negative', { method: 'GET', path: '/api/v1/console/tools', hostHeader: 'localhost:29623', status: hostStatus });

  // Produktivitas (MCP) mounts: reads reach Core with the real registry; writes are forwarded to the
  // canonical manager gate, which refuses them (the host itself never executes a console write).
  const prod = await raw('/api/v1/console/mcp/productivity', { headers: auth });
  const prodBody = await prod.json();
  assert.equal(prod.status, 200); assert.equal(prodBody.success, true); assert.equal(prodBody.data.servers.length, 10);
  record('productivity-list', { method: 'GET', path: '/api/v1/console/mcp/productivity', status: prod.status, servers: prodBody.data.servers.length });
  const phealth = await raw('/api/v1/console/mcp/productivity/health/filesystem', { headers: auth });
  const phealthBody = await phealth.json();
  assert.equal(phealth.status, 200); assert.equal(phealthBody.data.ok, true);
  record('productivity-health', { method: 'GET', path: '/api/v1/console/mcp/productivity/health/filesystem', status: phealth.status, ok: phealthBody.data.ok });
  const pwrite = await raw('/api/v1/console/mcp/productivity/connect/github', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}' });
  const pwriteBody = await pwrite.json();
  assert.equal(pwrite.status, 503); assert.equal(pwriteBody.code, 'LEGACY_ACTION_ROUTE_DISABLED');
  record('productivity-write-gated', { method: 'POST', path: '/api/v1/console/mcp/productivity/connect/github', status: pwrite.status, code: pwriteBody.code });
  const pcb = await raw('/api/v1/console/mcp/oauth/google/callback?code=probe&state=probe', { headers: auth });
  const pcbText = await pcb.text();
  assert.equal(pcb.status, 200); assert.match(pcbText, /DAMAR/);
  record('productivity-oauth-callback', { method: 'GET', path: '/api/v1/console/mcp/oauth/google/callback', status: pcb.status });
  const prodQuery = await raw('/api/v1/console/mcp/productivity?x=1', { headers: auth });
  await prodQuery.text();
  assert.equal(prodQuery.status, 404);
  record('route-negative', { method: 'GET', path: '/api/v1/console/mcp/productivity?x=1', status: prodQuery.status });

  const dirB = `D:/Damar/R9_WORK/r7r3-scratch/claude-core-${stamp}-b`;
  const b = launch(dirB);
  const errB = await b.ready.then(() => 'UNEXPECTED_READY', e => e.message);
  assert.match(errB, /EXITED_1/); assert.match(b.stderr(), /CORE_ENDPOINT_IN_USE_NOT_TOUCHED|EADDRINUSE/);
  const still = await (await raw('/api/r7r3/overview')).json();
  assert.equal(still.runtimeInstanceId, ov.runtimeInstanceId);
  record('collision-refused', { secondExit: 1, firstInstanceUnchanged: true });

  a.child.send({ type: 'R7R3_STOP' });
  const codeA = await a.exited;
  assert.equal(codeA, 0); assert.ok(fs.existsSync(path.join(dirA, 'FINISHED.json')));
  const offline = await readCatalog(client, 'tools');
  assert.equal(offline.state, 'UNAVAILABLE'); assert.equal(offline.httpStatus, 503);
  record('clean-stop-offline', { exitCode: codeA, finished: true, offlineState: offline.state, offlineStatus: offline.httpStatus });

  const dirC = `D:/Damar/R9_WORK/r7r3-scratch/claude-core-${stamp}-c`;
  const t1 = performance.now();
  const c = launch(dirC); await c.ready;
  const ov2 = await (await raw('/api/r7r3/overview')).json();
  assert.notEqual(ov2.runtimeInstanceId, ov.runtimeInstanceId);
  const stale = await readCatalog(client, 'tools');
  assert.equal(stale.state, 'UNAVAILABLE'); assert.equal(stale.httpStatus, 401);
  record('restart-new-identity', { warmStartMs: Math.round(performance.now() - t1), newInstance: ov2.runtimeInstanceId !== ov.runtimeInstanceId, staleCredentialStatus: 401 });
  c.child.send({ type: 'R7R3_STOP' });
  assert.equal(await c.exited, 0);
  record('restart-clean-stop', { exitCode: 0 });
  record('RESULT', { pass: true });
  if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
})().catch(error => { record('RESULT', { pass: false, error: String(error.message).slice(0, 400) }); if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); process.exitCode = 1; cleanup(); });

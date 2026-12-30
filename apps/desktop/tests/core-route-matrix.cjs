'use strict';
// Live route census of the composed isolated Core host. Every canonical console route declared in
// src/routes/api/v1/console.js is probed through the host; only the allowlisted GET reads plus the
// Produktivitas (MCP) mounts may reach Core, and mounted writes must stop at the canonical manager
// gate (503 LEGACY_ACTION_ROUTE_DISABLED), never execute.
// Usage: node tests/core-route-matrix.cjs <CORE_ACTIVE_ROUTE_MATRIX.json>
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const out = process.argv[2];
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const session = `D:/Damar/R9_WORK/r7r3-scratch/claude-route-matrix-${stamp}`;
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), session], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let buf = '';
const ready = new Promise((res, rej) => { host.stdout.on('data', d => { buf += d; if (buf.includes('{"status":"READY"')) res(); }); host.on('exit', c => rej(Error('HOST_EXIT_' + c))); setTimeout(() => rej(Error('READY_TIMEOUT')), 60000).unref(); });
const call = (method, p, headers) => new Promise((res, rej) => { const body = method === 'GET' ? undefined : '{}'; const r = http.request({ host: '127.0.0.1', port: 29623, method, path: p, headers: { 'content-type': 'application/json', ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, x => { x.resume(); x.on('end', () => res(x.statusCode)); }); r.on('error', rej); r.setTimeout(5000, () => r.destroy(Error('TIMEOUT'))); r.end(body); });
(async () => {
  let report;
  try {
    await ready;
    const token = JSON.parse(fs.readFileSync(path.join(session, 'console-credentials.json'), 'utf8')).console;
    const runtime = JSON.parse(fs.readFileSync(path.join(session, 'credentials.json'), 'utf8'));
    const consoleSrc = fs.readFileSync(path.join(session, 'canonical/src/routes/api/v1/console.js'), 'utf8');
    const declared = [...consoleSrc.matchAll(/router\.(get|post|put|patch|delete)\(\s*"([^"]+)"\s*,\s*([^)]*)\)/g)].map(m => ({ method: m[1].toUpperCase(), route: '/api/v1/console' + m[2], handler: m[3].trim().split(/\s*,\s*/).pop(), args: m[3], gated: /ManagerOnly/.test(m[3]) }));
    const rows = [];
    for (const d of declared) {
      // The Produktivitas health probe needs a real server id (an unknown id is a controller 500 by design).
      const probePath = d.route.includes('/mcp/productivity/health/') ? d.route.replace(/:([A-Za-z]+)/g, 'filesystem') : d.route.replace(/:([A-Za-z]+)/g, 'probe-$1');
      const status = await call(d.method, probePath, { authorization: 'Bearer ' + token });
      rows.push({ ...d, probePath, status, disposition: status === 200 ? 'MOUNTED_READ_ONLY_AUTHENTICATED' : status === 503 && d.gated ? 'MOUNTED_FORWARDED_TO_CANONICAL_GATE' : d.gated ? 'NOT_MOUNTED_CANONICAL_LEGACY_DISABLED' : d.method === 'GET' ? 'NOT_MOUNTED_ISOLATION_ALLOWLIST' : 'NOT_MOUNTED_MUTATION_OR_INFERENCE_OUTSIDE_CLI_AUTHORITY' });
    }
    const prior = ['/api/mcp', '/api/plugins', '/api/skills', '/api/r7r3/mcp', '/api/r7r3/plugins', '/api/r7r3/skills', '/api/v1/console/mcp/servers', '/api/v1/console/plugins', '/api/v1/console/skills'];
    const priorRows = [];
    for (const p of prior) priorRows.push({ method: 'GET', route: p, status: await call('GET', p, { authorization: 'Bearer ' + (p.startsWith('/api/v1/console') ? token : runtime.owner) }), declaredInCanonicalConsole: declared.some(d => d.method === 'GET' && d.route === p) });
    const r6 = [];
    for (const [method, p, who] of [['GET', '/api/r6/state', 'requester'], ['GET', '/api/r7r3/overview', null], ['GET', '/api/r7/supervisor/status', null], ['GET', '/api/r7/control', null]]) r6.push({ method, route: p, status: await call(method, p, who ? { authorization: 'Bearer ' + runtime[who] } : {}) });
    const counts = rows.reduce((a, r) => (a[r.disposition] = (a[r.disposition] || 0) + 1, a), {});
    const EXPECTED_MOUNTED = ['/api/v1/console/tools', '/api/v1/console/plugins', '/api/v1/console/mcp/servers', '/api/v1/console/agents', '/api/v1/console/safety', '/api/v1/console/memory/stats', '/api/v1/console/context', '/api/v1/console/mcp/productivity', '/api/v1/console/mcp/productivity/health/:serverId', '/api/v1/console/mcp/oauth/:providerId/callback'];
    const mounted = rows.filter(r => r.status === 200).map(r => r.route);
    const okRow = r => r.status === 200 ? EXPECTED_MOUNTED.includes(r.route) : r.status === 404 ? true : r.status === 503 ? r.gated : r.status === 405 ? (r.method !== 'GET' && rows.some(x => x.method === 'GET' && x.route === r.route && x.status === 200)) : false;
    report = { classification: 'LIVE_ISOLATED_CORE_HOST_ROUTE_CENSUS', endpoint: 'http://127.0.0.1:29623', declaredConsoleRoutes: rows.length, counts, mountedReadOnly: mounted, unexpectedStatus: rows.filter(r => !okRow(r)).length, consoleRoutes: rows, priorNineRoutes: priorRows, r6r7Routes: r6, pass: EXPECTED_MOUNTED.every(r => mounted.includes(r)) && mounted.every(r => EXPECTED_MOUNTED.includes(r)) && rows.every(okRow) };
  } catch (error) { report = { pass: false, error: error.message }; }
  host.send({ type: 'R7R3_STOP' });
  host.once('exit', code => { report.hostExitCode = code; fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ pass: report.pass, declared: report.declaredConsoleRoutes, counts: report.counts, prior: report.priorNineRoutes?.map(r => r.status), r6: report.r6r7Routes?.map(r => r.status), hostExitCode: code })); process.exitCode = report.pass && code === 0 ? 0 : 1; });
})();

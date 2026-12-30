'use strict';
// Sandbox grant lifecycle through the real Core host (offline fixture, real AppContainer grants via job-run.py):
//  1. Core A runs an approved write: the workspace gets the DAMAR AppContainer ACE, recorded in A's ledger + registry.
//  2. Core A is killed hard (process tree, no cleanup): the ACE stays (a crash cannot clean up).
//  3. Core B starts: its sweep revokes A's grants (ACE gone, ledger revocation rows, A's registry row dropped).
//  4. Core B runs an approved write, then stops normally: B's grant is revoked on stop and the registry is empty.
// Usage: node tests/sandbox-lifecycle-e2e.cjs <out.json>
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { spawn, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), out = process.argv[2], base = 'http://127.0.0.1:29623';
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14), scratch = `D:/Damar/R9_WORK/r7r3-scratch/claude-sandbox-life-${stamp}`;
const registry = path.join(scratch, 'registry.jsonl');
const result = { t: new Date().toISOString(), steps: [] }; const step = (name, data) => { result.steps.push({ name, ...data }); console.log(JSON.stringify({ name, ...data })); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const aceOf = (dir, sid) => spawnSync('icacls', [dir], { encoding: 'utf8', windowsHide: true }).stdout.includes(sid);
const rows = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
const owner = l => path.basename(path.dirname(l));

function launch(dir) {
  const env = { ...process.env, DAMAR_SANDBOX_REGISTRY: registry, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const c = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let so = ''; c.stdout.on('data', d => so += d);
  const ready = new Promise((res, rej) => { const t = setTimeout(() => rej(Error('READY_TIMEOUT')), 120000); c.stdout.on('data', () => { if (so.includes('{"status":"READY"')) { clearTimeout(t); res(); } }); c.on('exit', code => rej(Error('EXIT_' + code))); });
  const exited = new Promise(r => c.on('exit', r));
  return { pid: c.pid, ready, exited, stop: () => { if (c.connected) c.send({ type: 'R7R3_STOP' }); return exited; } };
}

async function approvedWrite(dir, ws, file) {
  const creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  const call = async (method, p, who, body) => { const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + creds[who], 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const client = 'cli_sandbox_' + stamp + '_' + path.basename(dir);
  const s = await call('POST', '/api/r9/sessions', 'requester', { client, title: 'sandbox', cwd: ws }); assert.equal(s.status, 201);
  const t = await call('POST', '/api/r9/turns', 'owner', { cliSession: s.body.data.sessionId, client, text: `Create a python script ${file}`, cwd: ws }); assert.equal(t.status, 202, JSON.stringify(t.body));
  const id = t.body.data.turnId, r = await fetch(`${base}/api/r9/turns/${id}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner }, signal: AbortSignal.timeout(90000) });
  const dec = new TextDecoder(); let buf = '', final = null;
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i).split('\n').find(l => l.startsWith('data: ')); buf = buf.slice(i + 2); if (!line) continue;
      const e = JSON.parse(line.slice(6));
      if (e.type === 'permission') await call('POST', `/api/r9/turns/${id}/permission`, 'owner', { permissionId: e.id, decision: 'once', client });
      if (e.type === 'final') final = e;
    }
  }
  return final;
}

(async () => {
  let B;
  try {
    const wsA = path.join(scratch, 'wsA'), wsB = path.join(scratch, 'wsB'), dirA = path.join(scratch, 'coreA'), dirB = path.join(scratch, 'coreB');
    fs.mkdirSync(wsA, { recursive: true }); fs.mkdirSync(wsB, { recursive: true });
    const A = launch(dirA); await A.ready;
    const fa = await approvedWrite(dirA, wsA, 'alpha.py');
    const grantsA = rows(path.join(dirA, 'sandbox-grants.jsonl')).filter(r => !r.revoked), sid = grantsA[0]?.sid;
    step('A-granted', { final: fa?.status, file: fs.existsSync(path.join(wsA, 'alpha.py')), grants: grantsA.map(g => [path.basename(g.path), g.rights]), ace: !!sid && aceOf(wsA, sid), registry: rows(registry).map(r => owner(r.ledger)) });
    assert.ok(fa?.status === 'COMPLETED' && sid && aceOf(wsA, sid) && rows(registry).some(r => owner(r.ledger) === 'coreA'), 'A granted and registered');
    // Crash: kill the whole Core A tree; no cleanup code runs.
    spawnSync('taskkill', ['/PID', String(A.pid), '/T', '/F'], { windowsHide: true }); await A.exited; await wait(500);
    step('A-killed', { aceStill: aceOf(wsA, sid), releaseFile: fs.existsSync(path.join(dirA, 'sandbox-release.json')) });
    assert.ok(aceOf(wsA, sid), 'a hard kill leaves the grant (precondition for the sweep)');
    B = launch(dirB); await B.ready;
    const sweep = JSON.parse(fs.readFileSync(path.join(dirB, 'sandbox-sweep.json'), 'utf8')), ledgerA = rows(path.join(dirA, 'sandbox-grants.jsonl'));
    step('B-swept', { swept: sweep.swept, revoked: sweep.revoked.map(p => path.basename(p)), failed: sweep.failed, aceGone: !aceOf(wsA, sid), revocationRows: ledgerA.filter(r => r.revoked).length, registry: rows(registry).map(r => owner(r.ledger)) });
    assert.ok(sweep.swept >= 1 && !sweep.failed.length && !aceOf(wsA, sid) && ledgerA.filter(r => r.revoked).length === grantsA.length, 'crash sweep revoked A');
    assert.deepEqual(rows(registry).map(r => owner(r.ledger)), ['coreB']);
    const fb = await approvedWrite(dirB, wsB, 'beta.py');
    step('B-granted', { final: fb?.status, ace: aceOf(wsB, sid) });
    assert.ok(fb?.status === 'COMPLETED' && aceOf(wsB, sid), 'B granted');
    await B.stop(); B = null;
    const release = JSON.parse(fs.readFileSync(path.join(dirB, 'sandbox-release.json'), 'utf8'));
    step('B-stopped', { revoked: release.revoked.map(p => path.basename(p)), failed: release.failed, aceGone: !aceOf(wsB, sid), registry: rows(registry).length });
    assert.ok(!release.failed.length && !aceOf(wsB, sid) && rows(registry).length === 0, 'normal stop revoked B and emptied the registry');
    result.pass = true;
  } catch (error) {
    result.pass = false; result.error = String(error.stack || error.message).slice(0, 600); process.exitCode = 1;
  } finally {
    if (B) await B.stop();
    console.log(JSON.stringify({ RESULT: result.pass, error: result.error }));
    if (out) fs.writeFileSync(out, JSON.stringify(result, null, 1));
  }
})();

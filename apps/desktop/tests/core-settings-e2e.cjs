'use strict';
// Real isolated Core settings route: Owner credential, live lease, persistence across Core restart, stale-client fence.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), stamp = Date.now(), dir = `D:/Damar/R9_WORK/r7r3-scratch/settings-e2e-${stamp}`, freshDir = dir + '-fresh', settingsFile = dir + '-profile/core-settings.json', ws = dir + '-ws', extra = dir + '-extra';
const out = process.argv[2], rows = [];
function launch(resume, target = dir) {
  const env = { ...process.env, DAMAR_CORE_SETTINGS_FILE: settingsFile, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const child = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), target, ...(resume ? ['--resume'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let stdout = '', stderr = ''; child.stdout.on('data', d => stdout += d); child.stderr.on('data', d => stderr += d);
  const ready = new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('READY_TIMEOUT ' + stderr.slice(-300))), 120000); child.stdout.on('data', () => { if (stdout.includes('"status":"READY"')) { clearTimeout(timer); resolve(); } }); child.on('exit', code => reject(Error('EXIT_' + code + ' ' + stderr.slice(-300)))); });
  const exited = new Promise(resolve => child.on('exit', resolve));
  return { ready, stop: () => { if (child.connected) child.send({ type: 'R7R3_STOP' }); return exited; } };
}
(async () => {
  fs.mkdirSync(ws, { recursive: true }); fs.mkdirSync(extra, { recursive: true });
  let core = launch(false);
  try {
    await core.ready;
    let creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
    const call = async (route, body, who = 'owner') => { const r = await fetch('http://127.0.0.1:29623' + route, { method: 'POST', headers: { authorization: 'Bearer ' + creds[who], 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }); return { status: r.status, body: await r.json() }; };
    const client = 'cli_settings_' + stamp, opened = await call('/api/r9/sessions', { client, title: 'settings', cwd: ws }, 'requester');
    assert.equal(opened.status, 201); const cliSession = opened.body.data.sessionId;
    const request = (action, extraBody = {}, who = 'owner', clientId = client) => call('/api/r9/settings', { action, cliSession, client: clientId, ...extraBody }, who);
    assert.equal((await request('read')).body.data.autonomy, 'ask');
    assert.equal((await request('update', { values: { autonomy: 'full-access' } }, 'requester')).status, 403);
    assert.equal((await request('update', { values: { autonomy: 'workspace-auto' } }, 'owner', 'cli_foreign_123')).status, 409);
    const changed = await request('update', { values: { autonomy: 'read-only', extraDirs: [extra], skills: { routing: 'off' } } });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    rows.push({ step: 'updated', data: changed.body.data });
    const bad = await request('update', { values: { extraDirs: [path.parse(extra).root] } }); assert.equal(bad.status, 400);
    assert.equal((await request('read')).body.data.autonomy, 'read-only');
    await core.stop(); core = launch(true); await core.ready;
    const attached = await call('/api/r9/sessions/' + cliSession + '/attach', { client: 'cli_settings_resume_' + stamp }, 'requester'); assert.equal(attached.status, 200);
    const resumed = await request('read', {}, 'owner', 'cli_settings_resume_' + stamp);
    assert.equal(resumed.body.data.autonomy, 'read-only'); assert.deepEqual(resumed.body.data.extraDirs.map(p => path.resolve(p).toLowerCase()), [path.resolve(extra).toLowerCase()]);
    rows.push({ step: 'restart', data: resumed.body.data });
    await core.stop(); core = launch(false, freshDir); await core.ready;
    creds = JSON.parse(fs.readFileSync(path.join(freshDir, 'credentials.json'), 'utf8'));
    const newClient = 'cli_settings_fresh_' + stamp;
    const freshOpen = await call('/api/r9/sessions', { client: newClient, title: 'fresh settings', cwd: ws }, 'requester');
    assert.equal(freshOpen.status, 201, JSON.stringify(freshOpen.body));
    const fresh = await call('/api/r9/settings', { action: 'read', cliSession: freshOpen.body.data.sessionId, client: newClient }, 'owner');
    assert.equal(fresh.body.data.autonomy, 'read-only');
    assert.deepEqual(fresh.body.data.extraDirs.map(p => path.resolve(p).toLowerCase()), [path.resolve(extra).toLowerCase()]);
    rows.push({ step: 'distinct-core-session', data: fresh.body.data });
    console.log(JSON.stringify({ RESULT: true, checks: 11 })); if (out) fs.writeFileSync(out, JSON.stringify({ pass: true, rows }, null, 1));
  } catch (error) { console.log(JSON.stringify({ RESULT: false, error: String(error.stack || error).slice(0, 800) })); if (out) fs.writeFileSync(out, JSON.stringify({ pass: false, error: String(error.stack || error).slice(0, 800), rows }, null, 1)); process.exitCode = 1; }
  finally { await core.stop(); }
})();

'use strict';
// Real isolated Core probe: profile-level model grants with the user witness. No provider requests, no credentials.
// A grant made in one Core session is effective in a NEW session over the same profile; revoke is per connection;
// restoring an older journal is refused by the witness. Usage: node tests/core-model-grants.cjs [port]
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const port = Number(process.argv[2] || 29993);
const base = 'D:/Damar/R9_WORK/r7r3-scratch/model-grants-' + Date.now();
const profile = base + '-profile', witness = base + '-witness';
async function boot(directory) {
  const env = { ...process.env, DAMAR_CORE_PORT: String(port), DAMAR_KEY_STORE: profile, DAMAR_WITNESS_DIR: witness,
    DAMAR_CORE_SETTINGS_FILE: base + '-settings.json', DAMAR_SANDBOX_REGISTRY: base + '-sandbox.jsonl' };
  delete env.NODE_OPTIONS; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_TEST_FIXTURES;
  const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), directory], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const exit = new Promise(resolve => host.on('exit', resolve));
  await new Promise((resolve, reject) => {
    let output = ''; const timer = setTimeout(() => reject(Error('CORE_READY_TIMEOUT')), 90000);
    host.stdout.on('data', d => { output += d; if (output.includes('"status":"READY"')) { clearTimeout(timer); resolve(); } });
    host.on('exit', code => { clearTimeout(timer); reject(Error('CORE_EXIT_' + code)); });
  });
  const credentials = JSON.parse(fs.readFileSync(path.join(directory, 'credentials.json'), 'utf8'));
  return { async call(method, route, body, role = 'owner') {
    const r = await fetch(`http://127.0.0.1:${port}/api/r9/` + route, { method, headers: { authorization: 'Bearer ' + credentials[role], 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  }, async stop() { host.send({ type: 'R7R3_STOP' }); assert.equal(await exit, 0); } };
}
const grant = { approval: 'probe-owner-approval', provider: 'my-router', baseUrl: 'http://localhost:8080/v1', model: '*' };
(async () => {
  let core = await boot(base + '-s1');
  try {
    assert.equal((await core.call('GET', 'provider/model-grant', null, 'requester')).status, 403);
    assert.equal((await core.call('POST', 'provider/model-grant', { ...grant, expiresAt: Date.now() + 600000 })).status, 409, 'expectedVersion required');
    const version = (await core.call('GET', 'provider')).body.data.configurationVersion;
    const made = await core.call('POST', 'provider/model-grant', { ...grant, expiresAt: Date.now() + 600000, expectedVersion: version });
    assert.equal(made.status, 200, JSON.stringify(made.body)); assert.equal(made.body.data.grants[0].effective, true);
    await core.stop(); core = null;
    const journal = fs.readFileSync(path.join(profile, 'model-grants.jsonl'));
    core = await boot(base + '-s2');
    const carried = (await core.call('GET', 'provider/model-grant')).body.data;
    assert.deepEqual(carried.grants.map(g => [g.provider, g.model, g.effective]), [['my-router', '*', true]], 'grant durable across Core sessions');
    const v2 = (await core.call('GET', 'provider')).body.data.configurationVersion;
    assert.equal((await core.call('POST', 'provider/model-grant/revoke', { expectedVersion: v2, approval: 'probe-revoke', provider: 'my-router' })).status, 200);
    assert.deepEqual((await core.call('GET', 'provider/model-grant')).body.data.grants, []);
    await core.stop(); core = null;
    fs.writeFileSync(path.join(profile, 'model-grants.jsonl'), journal);   // restore the older (granting) journal
    core = await boot(base + '-s3');
    const rolled = await core.call('GET', 'provider/model-grant');
    assert.equal(rolled.status, 503); assert.equal(rolled.body.error, 'MODEL_GRANT_ROLLBACK_AUTHORITY_UNAVAILABLE');
    console.log(JSON.stringify({ pass: true, port, profile, durableAcrossSessions: true, perConnectionRevoke: true, rollbackRefused: true, providerRequests: 0 }));
  } finally { if (core) await core.stop(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });

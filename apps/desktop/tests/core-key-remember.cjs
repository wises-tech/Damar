'use strict';
// Remembered provider key (DPAPI) across a Core restart, end to end through the real Core host:
// connect with remember:true -> only ciphertext on disk -> new Core loads it and sends it to the provider's metadata
// endpoint -> remember:false deletes it. Synthetic key, loopback metadata stub (no inference), scratch key store.
// Usage: node tests/core-key-remember.cjs <out.jsonl>
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), http = require('node:http'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), out = process.argv[2], base = 'http://127.0.0.1:' + (process.env.DAMAR_CORE_PORT || '29623');
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const scratch = `D:/Damar/R9_WORK/r7r3-scratch/claude-keys-${stamp}`, keyStore = path.join(scratch, 'provider-keys');
const rows = []; const record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r)); };
const key = 'sk-synthetic-' + crypto.randomBytes(16).toString('hex');
const seenAuth = [];
const stub = http.createServer((req, res) => { seenAuth.push(req.headers.authorization || null); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: [{ id: 'stub-model' }, {id:'vendor/model-a'}] })); });

function startCore(dir) {
  const env = { ...process.env, DAMAR_KEY_STORE: keyStore, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let so = ''; const ready = new Promise((res, rej) => { host.stdout.on('data', d => { so += d; if (so.includes('{"status":"READY"')) res(); }); host.on('exit', c => rej(Error('HOST_EXIT_' + c))); setTimeout(() => rej(Error('READY_TIMEOUT')), 90000).unref(); });
  const exited = new Promise(r => host.on('exit', r));
  let creds;
  const call = async (method, p, body, who = 'owner') => { const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + creds[who], ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  return { host, ready: ready.then(() => { creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8')); }), call, stop: async () => { host.send({ type: 'R7R3_STOP' }); return exited; } };
}
const files = d => { const all = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else all.push(f); } }; try { walk(d); } catch {} return all; };
const leaks = d => files(d).filter(f => { try { return fs.readFileSync(f).includes(Buffer.from(key)); } catch { return false; } });

(async () => {
  fs.mkdirSync(scratch);
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${stub.address().port}/v1`;
  const custom = list => list.providers.find(p => p.id === 'local-lab');
  // 1. First Core: connect with remember:true.
  let core = startCore(path.join(scratch, 'core-1')); await core.ready;
  assert.equal(custom((await core.call('GET', '/api/r9/provider', null, 'requester')).body.data), undefined, 'fresh install: no connection');
  const noKey = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl, remember: true });
  assert.equal(noKey.status, 400); assert.equal(noKey.body.error, 'NO_KEY_TO_REMEMBER');
  const badType = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl, apiKey: key, remember: 'yes' });
  assert.equal(badType.status, 400);
  const con = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl, apiKey: key, remember: true });
  assert.equal(con.status, 200, JSON.stringify(con.body)); assert.equal(con.body.data.keyRemembered, true); assert.ok(!JSON.stringify(con.body).includes(key));
  const invalid = await core.call('POST', '/api/r9/connect', {provider:'local-lab',apiKey:'synthetic-rejected-replacement',remember:true,model:'vendor/unapproved'});
  assert.equal(invalid.status,403);
  const selected = await core.call('POST','/api/r9/connect',{provider:'local-lab',label:'Local lab',expectedVersion:con.body.data.configurationVersion});
  assert.equal(selected.status,200, 'preflight rejection did not change configuration version');
  const stale = await core.call('POST','/api/r9/connect',{provider:'local-lab',label:'Local lab 2',expectedVersion:con.body.data.configurationVersion});
  assert.equal(stale.status,409);assert.equal(stale.body.error,'PROVIDER_CONFIGURATION_CHANGED');
  record('transaction-boundaries',{invalidModelRejectedBeforeCommit:true,selectedStatus:selected.status,staleVersionRejected:true,inferenceRequests:0});
  assert.deepEqual(fs.readdirSync(keyStore).filter(f => f.endsWith('.dpapi')), ['local-lab.dpapi']);
  record('remembered', { status: con.status, keyRemembered: con.body.data.keyRemembered, storeFiles: fs.readdirSync(keyStore) });
  assert.equal(await core.stop(), 0);
  // 2. Second Core (fresh session): the key is loaded from DPAPI and used for the provider's metadata call.
  core = startCore(path.join(scratch, 'core-2')); await core.ready;
  const row = custom((await core.call('GET', '/api/r9/provider', null, 'requester')).body.data);
  assert.equal(row.hasKey, true); assert.equal(row.keyRemembered, true);
  seenAuth.length = 0;
  const again = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl });
  assert.equal(again.status, 200); assert.deepEqual(seenAuth, ['Bearer ' + key], 'the remembered key reached the provider');
  record('restored-after-restart', { hasKey: row.hasKey, keyRemembered: row.keyRemembered, providerSawRememberedKey: true });
  // 3. Forget: the ciphertext is deleted; the in-memory key stays for this Core only.
  const forget = await core.call('POST', '/api/r9/connect', { provider: 'local-lab', baseUrl, remember: false });
  assert.equal(forget.status, 200); assert.equal(forget.body.data.keyRemembered, false); assert.deepEqual(fs.readdirSync(keyStore).filter(f => f.endsWith('.dpapi')), []);
  record('forgotten', { keyRemembered: forget.body.data.keyRemembered, storeFiles: fs.readdirSync(keyStore) });
  assert.equal(await core.stop(), 0);
  // 4. Third Core: no key.
  core = startCore(path.join(scratch, 'core-3')); await core.ready;
  const gone = custom((await core.call('GET', '/api/r9/provider', null, 'requester')).body.data);
  assert.equal(gone.hasKey, false); assert.equal(gone.keyRemembered, false);
  assert.equal(await core.stop(), 0);
  const leaked = leaks(scratch).map(f => path.relative(scratch, f));
  assert.deepEqual(leaked, [], 'plaintext key in no file (sessions, logs, journals, key store)');
  record('no-plaintext', { filesScanned: files(scratch).length, leaked });
  record('RESULT', { pass: true, liveInference: false });
  stub.close(); fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
})().catch(e => { record('RESULT', { pass: false, error: String(e.message).slice(0, 300) }); stub.close(); fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); process.exitCode = 1; setTimeout(() => process.exit(1), 5000).unref(); });

'use strict';
// Router-grade providers without network: local fake OpenAI-compatible servers. Key rotation + cooldown/failover,
// bulk keys, combos fallback, canonical-path rewrite, DAMAR gateway auth/isolation, streaming passthrough, usage.
const { test } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createKeyPool } = require('../src/core-host/provider-keys.cjs');
const { createProviderRegistry } = require('../src/core-host/provider-registry.cjs');
const { createProviderRouter } = require('../src/core-host/provider-router.cjs');
const { createProviderBudget, byteInputBound } = require('../src/core-host/provider-budget.cjs');
const { createGateway } = require('../src/core-host/gateway.cjs');
const { createProviderAdminRoutes } = require('../src/core-host/provider-admin-routes.cjs');

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-router-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
// keyBehaviour: secret -> 'ok' | HTTP status. Records every request (auth + model) it receives.
async function fakeProvider(t, { keyBehaviour = {}, models = ['m-1', 'm-2'], statusAll = null } = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const auth = (req.headers.authorization || '').replace(/^Bearer /, ''); let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {}; seen.push({ url: req.url, auth, model: body.model, stream: body.stream === true, include_usage: body.stream_options?.include_usage === true });
    const isModels = req.url.endsWith('/models');
    const b = keyBehaviour[auth] ?? (isModels ? 'ok' : statusAll ?? 'ok');
    if (b !== 'ok') { res.writeHead(b, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'fake ' + b } })); }
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: models.map(id => ({ id })) })); }
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'he' } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'llo' } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 2 } }) + '\n\n');
      return res.end('data: [DONE]\n\n');
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'cmpl', model: body.model, choices: [{ message: { role: 'assistant', content: 'ok from ' + body.model } }], usage: { prompt_tokens: 5, completion_tokens: 1 } }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/v1`, seen };
}
function memoryKeys() { const saved = {}; return { saved, load: id => saved[id] ?? null, has: id => Object.hasOwn(saved, id), save(id, k) { saved[id] = k; }, forget(id) { delete saved[id]; } }; }
function grantsFor(list) { // [{ provider, baseUrl, model }] effective grants, no limits
  return { view: () => ({ revision: 1, grants: list.map((g, i) => ({ ...g, expiresAt: 9e15, effective: true, revision: i + 1 })) }),
    authorization: (p, u, m) => { const i = list.findIndex(g => g.provider === p && g.baseUrl === u && (g.model === '*' || g.model === m)); return i < 0 ? null : { revision: i + 1, limits: undefined }; }, revoke() {} };
}
async function setup(t, servers, extra = {}) {
  const dir = tmp(t), keys = memoryKeys();
  const grants = grantsFor(servers.map(s => ({ provider: s.id, baseUrl: s.url, model: '*' })));
  let time = 1_000_000; const now = () => time;
  const registry = createProviderRegistry({ keyStore: keys, routeFile: path.join(dir, 'provider-connections.json'), modelGrants: grants, now, applyLive: async () => {} });
  for (const s of servers) await registry.connect(s.id, { baseUrl: s.url, ...(s.apiKey ? { apiKey: s.apiKey } : {}) });
  const budget = createProviderBudget({ file: path.join(dir, 'usage.jsonl'), httpClient: { post: async () => {}, stream: async () => {} }, turnContext: { getStore: () => null }, provider: () => registry.active(), inputTokenBound: byteInputBound });
  const router = createProviderRouter({ registry, budget, now });
  return { dir, keys, registry, budget, router, advance: ms => { time += ms; }, ...extra };
}

test('key pool: round-robin, fill-first and LRU; 429 backs off exponentially, 401 parks for the maximum; ok resets', () => {
  let t = 0; const pool = createKeyPool({ now: () => t, routing: { cooldownMs: 1000, maxCooldownMs: 60000 } });
  pool.set('c', [{ kid: 'a', secret: 'sa' }, { kid: 'b', secret: 'sb' }, { kid: 'x', secret: 'sx', enabled: false }]);
  assert.deepEqual([pool.pick('c').kid, pool.pick('c').kid, pool.pick('c').kid], ['a', 'b', 'a'], 'round-robin skips disabled keys');
  pool.set('c', [{ kid: 'a', secret: 'sa' }, { kid: 'b', secret: 'sb' }], 'fill-first');
  assert.equal(pool.pick('c').kid, 'a'); assert.equal(pool.pick('c').kid, 'a');
  assert.equal(pool.report('c', 'a', 429), true); assert.equal(pool.view('c').keys[0].status, 'cooldown');
  assert.equal(pool.pick('c').kid, 'b', 'cooling key skipped');
  t = 1001; assert.equal(pool.pick('c').kid, 'a', 'cooldown over');
  pool.report('c', 'a', 429); assert.equal(pool.view('c').keys[0].health.cooldownUntil, 1001 + 2000, 'second failure doubles');
  pool.report('c', 'b', 401); assert.equal(pool.view('c').keys[1].health.cooldownUntil, 1001 + 60000, 'auth failure parks for the maximum');
  assert.equal(pool.pick('c'), null, 'no usable key: never an infinite retry');
  assert.equal(pool.report('c', 'b', 400), false, '400 is not a failover reason');
  t = 100000; pool.report('c', 'a', 'ok'); assert.deepEqual([pool.view('c').keys[0].status, pool.view('c').keys[0].health.failures], ['ok', 0]);
  pool.set('c', [{ kid: 'a', secret: 'secret-alpha-1' }, { kid: 'b', secret: 'secret-beta-22' }], 'lru');
  assert.ok(!JSON.stringify(pool.view('c')).includes('secret-'), 'views never carry secrets');
  assert.throws(() => pool.setRouting({ cooldownMs: 10 }), /ROUTING_SETTINGS_INVALID/);
});

test('bulk keys: one per line, dedupe, invalid lines counted, DPAPI per key id, masked views; enable/disable/delete', async t => {
  const up = await fakeProvider(t);
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'primary-key-0001' }]);
  const r = h.registry.addKeys('cloud', 'key-aaaa-1111\nkey-bbbb-2222\n\nkey-aaaa-1111\nprimary-key-0001\nhas space\n');
  assert.deepEqual([r.added.length, r.duplicates, r.invalid], [2, 2, 1]);
  assert.deepEqual(r.added.map(a => a.suffix), ['…1111', '…2222']);
  assert.deepEqual(Object.keys(h.keys.saved).sort(), r.added.map(a => 'cloud--' + a.kid).sort(), 'each bulk key DPAPI-stored under its own id (the unremembered primary stays in memory)');
  const view = h.registry.list().providers.find(p => p.id === 'cloud');
  assert.deepEqual(view.keys.map(k => k.kid), ['primary', ...r.added.map(a => a.kid)]);
  assert.ok(!JSON.stringify(h.registry.list()).match(/key-aaaa|key-bbbb|primary-key-0001/), 'keys are never read back');
  h.registry.setKey('cloud', r.added[0].kid, { enabled: false });
  assert.equal(h.registry.list().providers.find(p => p.id === 'cloud').keys[1].status, 'disabled');
  h.registry.deleteKey('cloud', r.added[1].kid);
  assert.equal(h.keys.has('cloud--' + r.added[1].kid), false);
  assert.throws(() => h.registry.addKeys('cloud', 'x'.repeat(256 * 600 + 1)), /KEY_IMPORT_INVALID/);
  // Restart: metadata + DPAPI blobs reload.
  const again = createProviderRegistry({ keyStore: h.keys, routeFile: path.join(h.dir, 'provider-connections.json'), modelGrants: grantsFor([]) });
  assert.deepEqual(again.list().providers[0].keys.map(k => [k.kid, k.enabled]), [[r.added[0].kid, false]], 'bulk keys reload from DPAPI; the unremembered primary does not');
  h.registry.setStrategy('cloud', 'lru'); assert.throws(() => h.registry.setStrategy('cloud', 'random'), /KEY_STRATEGY_INVALID/);
});

test('rotation: a 429 key fails over to the next key, each attempt metered, refusals do not lock the meter', async t => {
  const up = await fakeProvider(t, { keyBehaviour: { 'k-limited-1': 429, 'k-good-0002': 'ok' } });
  const h = await setup(t, [{ id: 'cloud', url: up.url }]);
  h.registry.setStrategy('cloud', 'fill-first');
  h.registry.addKeys('cloud', 'k-limited-1\nk-good-0002');
  const r = await h.router.dispatch({ targets: h.registry.targets('cloud', 'm-1'), body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.equal(r.ok, true); assert.equal(r.attempts, 2);
  assert.deepEqual(up.seen.filter(s => s.url.endsWith('/chat/completions')).map(s => s.auth), ['k-limited-1', 'k-good-0002']);
  const keys = h.registry.list().providers[0].keys;
  assert.deepEqual(keys.map(k => k.status), ['cooldown', 'ok']); assert.equal(keys[0].lastError, '429');
  assert.deepEqual([h.budget.view().attempts, h.budget.view().totalTokens, h.budget.view().blocked], [2, 6, false]);
  // Next request goes straight to the healthy key while the limited one cools down.
  await h.router.dispatch({ targets: h.registry.targets('cloud', 'm-1'), body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.equal(up.seen.at(-1).auth, 'k-good-0002');
});

test('failover is bounded: every key refusing ends with the last refusal, no infinite retry', async t => {
  const up = await fakeProvider(t, { statusAll: 503 });
  const h = await setup(t, [{ id: 'cloud', url: up.url }]);
  h.registry.addKeys('cloud', Array.from({ length: 10 }, (_, i) => 'k-down-' + i).join('\n'));
  const r = await h.router.dispatch({ targets: h.registry.targets('cloud', 'm-1'), body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.equal(r.ok, false); assert.equal(r.attempts, h.router.MAX_ATTEMPTS); assert.equal(up.seen.filter(x => x.url.endsWith('/chat/completions')).length, h.router.MAX_ATTEMPTS);
});

test('combos: ordered targets with fallback on error, aliases resolved, ungranted targets skipped; selectable as provider `combos`', async t => {
  const a = await fakeProvider(t, { statusAll: 500 }), b = await fakeProvider(t, { models: ['big-model'] });
  const h = await setup(t, [{ id: 'first', url: a.url, apiKey: 'ka' }, { id: 'second', url: b.url, apiKey: 'kb' }]);
  h.registry.editCatalog('second', { alias: { name: 'smart', model: 'big-model' } });
  h.registry.setCombo({ id: 'best', targets: [{ connection: 'first', model: 'm-1' }, { connection: 'nope', model: 'x' }, { connection: 'second', model: 'smart' }] });
  assert.deepEqual(h.registry.targets('combos', 'best').map(x => [x.id, x.model]), [['first', 'm-1'], ['second', 'big-model']]);
  const r = await h.router.dispatch({ targets: h.registry.targets('combos', 'best'), body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.equal(r.ok, true); assert.equal(r.target.id, 'second'); assert.equal(b.seen.at(-1).model, 'big-model');
  const combos = h.registry.list().providers.find(p => p.id === 'combos');
  assert.deepEqual([combos.virtual, combos.authorizedModels], [true, ['best']]);
  const sel = await h.registry.select('combos', 'best');
  assert.equal(sel.executable, true); assert.equal(h.registry.active().baseUrl, h.registry.COMBO_BASE);
  assert.ok(h.registry.catalog().some(m => m.id === 'best') && h.registry.catalog().some(m => m.id === 'second/smart'));
  assert.throws(() => h.registry.setCombo({ id: 'Bad Id', targets: [] }), /COMBO_INVALID/);
  h.registry.deleteCombo('best'); assert.equal(h.registry.list().providers.some(p => p.id === 'combos'), false);
});

test('canonical path: the meter sees the selection, the router rewrites URL, model and key per attempt', async t => {
  const up = await fakeProvider(t, { keyBehaviour: { 'k-bad-00001': 401 } });
  const h = await setup(t, [{ id: 'cloud', url: up.url }]);
  h.registry.setStrategy('cloud', 'fill-first'); h.registry.addKeys('cloud', 'k-bad-00001\nk-ok-000002');
  h.registry.editCatalog('cloud', { alias: { name: 'fast', model: 'm-2' } });
  await h.registry.select('cloud', 'fast');
  const HttpClient = { async post(url, o) { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...o.headers }, body: JSON.stringify(o.body) }); return { success: r.ok, status: r.status, data: await r.json() }; }, async stream() { throw Error('unused'); } };
  h.router.installCanonical(HttpClient);
  const r = await HttpClient.post(up.url + '/chat/completions', { headers: { Authorization: 'Bearer stale' }, body: { model: 'fast', messages: [] } });
  assert.equal(r.success, true);
  assert.deepEqual(up.seen.filter(s => s.url.endsWith('/chat/completions')).map(s => [s.auth, s.model]), [['k-bad-00001', 'm-2'], ['k-ok-000002', 'm-2']]);
  assert.equal(h.registry.list().providers[0].keys[0].status, 'cooldown', '401 parks the bad key');
  const other = await HttpClient.post('http://127.0.0.1:9/elsewhere', { body: {} }).catch(e => e);
  assert.ok(other instanceof Error, 'non-provider URLs pass through untouched');
});

test('key and model tests: /models per key (no tokens), bulk test, tiny completion metered and labelled as spending tokens', async t => {
  const up = await fakeProvider(t, { keyBehaviour: { 'k-revoked-01': 403 } });
  const h = await setup(t, [{ id: 'cloud', url: up.url }]);
  const { added } = h.registry.addKeys('cloud', 'k-revoked-01\nk-fine-00002');
  const all = await h.router.testKeys('cloud');
  assert.deepEqual(all.map(r => [r.kid, r.ok]), [[added[0].kid, false], [added[1].kid, true]]);
  assert.equal(all[1].models, 2); assert.equal(h.budget.view().attempts, 0, 'key tests spend no tokens');
  const m = await h.router.testModel('cloud', 'm-1');
  assert.deepEqual([m.ok, m.spendsTokens, m.tokens], [true, true, { input: 5, output: 1 }]); assert.ok(m.latencyMs >= 0);
  const k = await h.router.testKey('cloud', added[1].kid, { model: 'm-2' });
  assert.equal(k.completion.ok, true); assert.equal(up.seen.at(-1).auth, 'k-fine-00002', 'completion test uses the tested key');
  assert.equal(h.budget.view().attempts, 2);
});

async function gatewaySetup(t) {
  const up = await fakeProvider(t);
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'upstream-key-1' }]);
  await h.registry.models('cloud');
  h.registry.setCombo({ id: 'team', targets: [{ connection: 'cloud', model: 'm-2' }] });
  const gateway = createGateway({ file: path.join(h.dir, 'gateway.json'), registry: h.registry, router: h.router, budget: h.budget });
  await gateway.admin.setSettings({ enabled: true, port: 0 }).catch(() => {});
  return { ...h, up, gateway };
}
test('gateway: DAMAR-issued keys (shown once, hashed), /v1/models filtered per key, chat completions, isolation from R9', async t => {
  const up = await fakeProvider(t);
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'upstream-key-1' }]);
  await h.registry.models('cloud');
  h.registry.setCombo({ id: 'team', targets: [{ connection: 'cloud', model: 'm-2' }] });
  const gateway = createGateway({ file: path.join(h.dir, 'gateway.json'), registry: h.registry, router: h.router, budget: h.budget });
  await assert.rejects(gateway.admin.setSettings({ bind: '192.168.1.5' }), /GATEWAY_SETTINGS_INVALID/);
  const server = http.createServer((req, res) => gateway.handle(req, res)); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const full = gateway.admin.createKey({ label: 'opencode' });
  const narrow = gateway.admin.createKey({ label: 'hermes', models: ['team'], limits: { requests: 1 } });
  assert.match(full.key, /^dmr-/); assert.equal(full.shownOnce, true);
  const stored = fs.readFileSync(path.join(h.dir, 'gateway.json'), 'utf8');
  assert.ok(!stored.includes(full.key) && !JSON.stringify(gateway.admin.view()).includes(full.key), 'only the hash is stored');
  const call = (p, key, body) => fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...(key ? { authorization: 'Bearer ' + key } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  assert.equal((await call('/v1/models')).status, 401);
  assert.equal((await call('/v1/models', 'owner-token')).status, 401, 'an R9 Owner token is not a gateway key');
  assert.equal((await call('/api/r9/provider', full.key)).status, 404, 'the gateway serves /v1/* only');
  const models = await (await call('/v1/models', full.key)).json();
  assert.deepEqual(models.data.map(m => m.id).sort(), ['cloud/m-1', 'cloud/m-2', 'team']);
  assert.deepEqual((await (await call('/v1/models', narrow.key)).json()).data.map(m => m.id), ['team']);
  const chat = await call('/v1/chat/completions', full.key, { model: 'cloud/m-1', messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(chat.status, 200); assert.equal((await chat.json()).choices[0].message.content, 'ok from m-1');
  assert.equal(up.seen.at(-1).auth, 'upstream-key-1', 'upstream gets the provider key, never the gateway key');
  assert.equal((await call('/v1/chat/completions', narrow.key, { model: 'cloud/m-1', messages: [] })).status, 403, 'per-key model allowlist');
  assert.equal((await call('/v1/chat/completions', narrow.key, { model: 'team', messages: [{ role: 'user', content: 'x' }] })).status, 200);
  assert.equal((await call('/v1/chat/completions', narrow.key, { model: 'team', messages: [{ role: 'user', content: 'x' }] })).status, 429, 'per-key request limit');
  assert.equal((await call('/v1/chat/completions', full.key, { model: 'cloud/unknown-x', messages: [] })).status, 200, 'grant * covers any model id; upstream decides');
  assert.equal((await call('/v1/chat/completions', full.key, { model: 'nope/m', messages: [] })).status, 404);
  const usage = gateway.admin.view().keys.find(k => k.id === full.id).usage;
  assert.deepEqual([usage.requests, usage.inputTokens, usage.outputTokens], [2, 10, 2], 'usage attributed per gateway key');
  assert.ok(h.budget.ledger.some(r => r.gatewayKey === full.id && r.source === 'gateway'), 'same ledger as every live call');
  gateway.admin.revokeKey(full.id);
  assert.equal((await call('/v1/models', full.key)).status, 401);
  // R9 side: a gateway key is not an R9 credential.
  const routes = require('../src/core-host/r9-routes.cjs').createR9Routes({ directory: h.dir, credentials: { owner: 'owner-token', requester: 'requester-token' }, hub: {}, registry: h.registry,
    providerAdmin: createProviderAdminRoutes({ registry: h.registry, router: h.router, gateway }) });
  const r9 = async (p, key) => { let status; await routes(Object.assign(require('node:stream').Readable.from([]), { method: 'GET', headers: { authorization: 'Bearer ' + key } }), { writeHead(s) { status = s; }, end() {} }, new URL('http://x' + p)); return status; };
  assert.equal(await r9('/api/r9/gateway', narrow.key), 401);
  assert.equal(await r9('/api/r9/gateway', 'requester-token'), 403);
  assert.equal(await r9('/api/r9/gateway', 'owner-token'), 200);
  assert.equal(await r9('/api/r9/provider-admin/state', 'owner-token'), 200);
});

test('gateway streaming passthrough: SSE relayed chunk by chunk, include_usage requested upstream, usage metered per key', async t => {
  const up = await fakeProvider(t);
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'upstream-key-1' }]);
  const gateway = createGateway({ file: path.join(h.dir, 'gateway.json'), registry: h.registry, router: h.router, budget: h.budget });
  const server = http.createServer((req, res) => gateway.handle(req, res)); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const { key, id } = gateway.admin.createKey({ label: 'stream' });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'cloud/m-1', stream: true, messages: [{ role: 'user', content: 'hi' }] }) });
  assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const text = await res.text();
  assert.ok(text.includes('"he"') && text.includes('"llo"') && text.includes('[DONE]'));
  assert.equal(up.seen.at(-1).include_usage, true);
  const usage = gateway.admin.view().keys.find(k => k.id === id).usage;
  assert.deepEqual([usage.requests, usage.inputTokens, usage.outputTokens], [1, 7, 2]);
  assert.equal(h.budget.view().blocked, false);
});

test('gateway listener: off by default, loopback bind, settings validated; snippets for opencode, Hermes and generic clients', async t => {
  const up = await fakeProvider(t);
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'k' }]);
  const gateway = createGateway({ file: path.join(h.dir, 'gateway.json'), registry: h.registry, router: h.router, budget: h.budget });
  assert.equal(await gateway.start(), null, 'disabled by default');
  assert.deepEqual(gateway.admin.view().settings, { enabled: false, bind: '127.0.0.1', port: 29631 });
  const free = await new Promise(r => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const v = await gateway.admin.setSettings({ enabled: true, port: free }); t.after(() => gateway.stop());
  assert.deepEqual(v.listening, { address: '127.0.0.1', port: free });
  assert.equal((await fetch(`http://127.0.0.1:${free}/v1/models`)).status, 401);
  const s = gateway.snippets('cloud/m-1');
  assert.equal(s.baseUrl, `http://127.0.0.1:${free}/v1`);
  assert.equal(JSON.parse(s.opencode).provider.damar.options.baseURL, s.baseUrl);
  assert.match(s.hermes, /provider: "custom"/); assert.ok(s.hermes.includes('base_url: "' + s.baseUrl + '"')); assert.match(s.generic, /chat\/completions/);
  for (const k of ['continue', 'cline', 'aider', 'librechat', 'openwebui']) assert.ok(s[k].includes(s.baseUrl), k + ' snippet carries the base URL');
  assert.match(s.aider, /--model openai\/cloud\/m-1/);
  assert.match(s.continue, /name: DAMAR Gateway\nversion: 0\.0\.1\nschema: v1/);
  assert.match(s.continue, /apiBase: http:\/\/127\.0\.0\.1:/);
  assert.match(s.cline, /Cline \/ Roo Code: Settings > API Provider: "OpenAI Compatible"/);
  assert.match(s.cline, /Model ID: cloud\/m-1/);
  assert.match(s.aider, /AIDER_OPENAI_API_BASE/);
  assert.match(s.aider, /AIDER_OPENAI_API_KEY/);
  assert.match(s.librechat, /apiKey: "\$\{DAMAR_API_KEY\}"/);
  assert.match(s.librechat, /models:\n        default: \["cloud\/m-1"\]/);
  assert.match(s.openwebui, /set DAMAR Gateway bind to 0\.0\.0/);
  await gateway.admin.setSettings({ enabled: false }); assert.equal(gateway.address(), null);
});

test('Control Providers view: masked keys with health and actions, combos, gateway status and copy-ready snippets; no secrets', () => {
  const control = require('../src/control/control.js');
  const ok = data => ({ ok: true, data });
  const provider = ok({ active: 'cloud', configurationVersion: 'v', presets: [], providers: [{ id: 'cloud', label: 'Cloud', kind: 'live', baseUrl: 'https://api.example.com/v1', configured: true, executable: true, hasKey: true, grantStatus: 'granted', grant: { model: '*', expiresAt: 9e15 }, authorizedModels: ['*'], capabilities: { imageInput: 'unverified' } }] });
  const padmin = ok({ strategies: ['round-robin', 'fill-first', 'lru'], routing: { cooldownMs: 30000, maxCooldownMs: 600000 },
    connections: [{ id: 'cloud', strategy: 'fill-first', extraModels: ['extra-1'], aliases: { fast: 'm-2' }, keys: [{ kid: 'a1b2c3', suffix: '…9f3a', enabled: true, status: 'cooldown', lastOk: null, lastError: '429', cooldownUntil: Date.now() + 60000 }] }],
    combos: [{ id: 'team', strategy: 'fallback', targets: [{ connection: 'cloud', model: 'm-1' }], available: ['cloud/m-1'] }],
    gateway: { settings: { enabled: true, bind: '127.0.0.1', port: 29631 }, listening: { address: '127.0.0.1', port: 29631 }, keys: [{ id: 'k1', label: 'opencode', prefix: 'dmr-abcd…wxyz', models: ['*'], usage: { requests: 3, inputTokens: 10, outputTokens: 2 } }],
      snippets: { baseUrl: 'http://127.0.0.1:29631/v1', opencode: '{"provider":{"damar":{}}}', hermes: 'OPENAI_BASE_URL=http://127.0.0.1:29631/v1', generic: 'curl http://127.0.0.1:29631/v1/chat/completions' } } });
  const html = control.renderView('providers', { core: { provider, padmin, grant: ok({ revision: 1, grants: [] }) }, models: {}, usage: {}, checkpoints: {}, control: { held: {} } });
  for (const needle of ['…9f3a', 'data-keys-import="cloud"', 'data-key-test="cloud"', 'data-model-test="cloud"', 'spends tokens', 'data-combo-new', 'team', 'data-gw-key-new', 'listening on', 'OPENAI_BASE_URL=http://127.0.0.1:29631/v1', 'opencode (opencode.json)', 'fast→m-2'])
    assert.ok(html.includes(needle), needle);
  control.setLanguage?.('id');
  const id = control.renderView('providers', { core: { provider, padmin, grant: ok({ revision: 1, grants: [] }) }, models: {}, usage: {}, checkpoints: {}, control: { held: {} } });
  assert.ok(id.includes('Impor key') && id.includes('Gateway DAMAR'), 'Indonesian strings');
  control.setLanguage?.('en');
});

test('registry.target(): aliases resolve to the real model, combos to their first granted target, key from the rotation pool', async t => {
  const a = await fakeProvider(t), b = await fakeProvider(t);
  const h = await setup(t, [{ id: 'one', url: a.url }, { id: 'two', url: b.url }]);
  h.registry.addKeys('two', 'pool-key-0001');
  h.registry.editCatalog('two', { alias: { name: 'fast', model: 'm-2' } });
  assert.deepEqual([h.registry.target('two', 'fast').model, h.registry.target('two', 'fast').apiKey], ['m-2', 'pool-key-0001']);
  h.registry.setCombo({ id: 'duo', targets: [{ connection: 'two', model: 'fast' }, { connection: 'one', model: 'm-1' }] });
  const c = h.registry.target('combos', 'duo');
  assert.deepEqual([c.id, c.model, c.executable, c.via], ['two', 'm-2', true, 'combos/duo']);
  assert.equal(h.registry.target('combos', 'missing'), null);
});

// A slow OpenAI-compatible fake: holds each completion `delayMs`, optionally streams without [DONE] / without usage.
async function slowProvider(t, { delayMs = 60, done = true, usage = true, silentMs = 0 } = {}) {
  let active = 0, peak = 0;
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c; const body = raw ? JSON.parse(raw) : {};
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'm-1' }] })); }
    active++; peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, delayMs));
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'hi' } }] }) + '\n\n');
      if (silentMs) await new Promise(r => setTimeout(r, silentMs));
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '!' } }], ...(usage ? { usage: { prompt_tokens: 3, completion_tokens: 2 } } : {}) }) + '\n\n');
      active--; return res.end(done ? 'data: [DONE]\n\n' : '');
    }
    active--; res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }], ...(usage ? { usage: { prompt_tokens: 3, completion_tokens: 1 } } : {}) }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/v1`, peak: () => peak };
}

test('concurrency: 20 parallel gateway-style calls overlap, the per-connection cap queues the rest, the budget is never exceeded', async t => {
  const up = await slowProvider(t, { delayMs: 50 });
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'k' }]);
  h.registry.setLimits('cloud', { maxConcurrency: 4 });
  const results = await Promise.all(Array.from({ length: 20 }, () => h.router.dispatch({ targets: h.registry.targets('cloud', 'm-1'), body: { messages: [{ role: 'user', content: 'x' }], max_tokens: 8 } })));
  assert.ok(results.every(r => r.ok)); assert.equal(up.peak(), 4, 'at most 4 in flight upstream; never 1 (no global lock)');
  assert.deepEqual([h.budget.view().attempts, h.budget.view().totalTokens, h.budget.view().inFlight], [20, 80, 0]);
});

test('gateway: [DONE] appended when the upstream omits it; usage still metered; per-key concurrency cap answers 429', async t => {
  const up = await slowProvider(t, { delayMs: 80, done: false });
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'k' }]);
  const gateway = createGateway({ file: path.join(h.dir, 'gateway.json'), registry: h.registry, router: h.router, budget: h.budget });
  const server = http.createServer((req, res) => gateway.handle(req, res)); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const { key, id } = gateway.admin.createKey({ label: 'x', limits: { concurrency: 2 } });
  const call = stream => fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'cloud/m-1', stream, messages: [{ role: 'user', content: 'x' }] }) });
  const text = await (await call(true)).text();
  assert.ok(text.trimEnd().endsWith('data: [DONE]'), 'terminator appended'); assert.equal((text.match(/\[DONE\]/g) || []).length, 1);
  assert.deepEqual([gateway.admin.view().keys[0].usage.inputTokens, gateway.admin.view().keys[0].usage.outputTokens], [3, 2]);
  const statuses = (await Promise.all([call(false), call(false), call(false)])).map(r => r.status).sort();
  assert.deepEqual(statuses, [200, 200, 429]);
  assert.throws(() => gateway.admin.createKey({ label: 'y', limits: { concurrency: 999 } }), /GATEWAY_KEY_LIMITS_INVALID/);
});

test('gateway transport: a stream silent longer than the header timeout is not cut (separate inactivity clock); a model without usage is estimated', async t => {
  const up = await slowProvider(t, { delayMs: 10, silentMs: 400, usage: false });
  const h = await setup(t, [{ id: 'cloud', url: up.url, apiKey: 'k' }]);
  const router = createProviderRouter({ registry: h.registry, budget: h.budget, timeouts: () => ({ providerRequestMs: 300, inactivityMs: 2000 }) });
  const r = await router.dispatch({ targets: h.registry.targets('cloud', 'm-1'), body: { messages: [{ role: 'user', content: 'x' }], max_tokens: 8 }, stream: true });
  const reader = r.value.getReader(); let text = ''; const dec = new TextDecoder();
  for (;;) { const p = await reader.read(); if (p.done) break; text += dec.decode(p.value); }
  assert.ok(text.includes('"hi"') && text.includes('"!"'), 'whole stream received after a 400 ms silence: ' + JSON.stringify(text));
  const row = h.budget.ledger.at(-1);
  assert.deepEqual([row.status, row.estimated, row.completionTokens, h.budget.view().blocked], ['ESTIMATED', true, 3, false]);
  const tooSlow = createProviderRouter({ registry: h.registry, budget: h.budget, timeouts: () => ({ providerRequestMs: 2000, inactivityMs: 150 }) });
  const r2 = await tooSlow.dispatch({ targets: h.registry.targets('cloud', 'm-1'), body: { messages: [{ role: 'user', content: 'x' }], max_tokens: 8 }, stream: true });
  await assert.rejects((async () => { const rd = r2.value.getReader(); for (;;) { const p = await rd.read(); if (p.done) break; } })(), /INACTIVITY/);
});

test('model test auto-calibration: prompt tokens above the bound suggest a per-connection allowance', async t => {
  const server = http.createServer(async (req, res) => { for await (const _ of req) {} res.writeHead(200, { 'content-type': 'application/json' });
    res.end(req.url.endsWith('/models') ? JSON.stringify({ data: [{ id: 'm-1' }] }) : JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 9000, completion_tokens: 1 } })); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const h = await setup(t, [{ id: 'router', url: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'k' }]);
  const m = await h.router.testModel('router', 'm-1');
  assert.equal(m.ok, true); assert.equal(m.calibration.currentInjectedTokens, 4096);
  assert.ok(m.calibration.suggestedInjectedTokens > 9000 && m.calibration.suggestedInjectedTokens % 256 === 0, String(m.calibration.suggestedInjectedTokens));
  await h.registry.connect('router', { injectedTokens: m.calibration.suggestedInjectedTokens });
  assert.equal((await h.router.testModel('router', 'm-1')).calibration, null, 'no suggestion once the allowance covers it');
});

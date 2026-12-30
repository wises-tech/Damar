'use strict';
// Provider-agnostic registry: user-defined connections, no built-in or default provider, presets prefill only,
// URL policy, per-connection grants and keys. (Pre-v2 migration: scripts/owner, tests/owner-migrate-legacy-providers.test.cjs.)
const http = require('node:http'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { test } = require('node:test');
const { createProviderRegistry, BASE_URL, PRESETS, CATALOG_SYNC_INTERVAL_MS } = require('../src/core-host/provider-registry.cjs');
const { createProviderAdminRoutes } = require('../src/core-host/provider-admin-routes.cjs');

async function endpoint(t, models = ['model-a', 'model-b']) {
  const server = http.createServer((req, res) => {
    if (!req.url.endsWith('/models')) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: models.map(id => ({ id })) }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/v1`;
}
function memoryKeys(initial = {}) {
  const saved = { ...initial };
  return { saved, load: id => saved[id] ?? null, has: id => Object.hasOwn(saved, id), save(id, k) { saved[id] = k; }, forget(id) { delete saved[id]; } };
}
// In-memory grant journal with the same per-connection semantics as model-grants.cjs (journal covered there).
function memoryGrants(now = () => 1000) {
  let revision = 0; const grants = {};
  return { grants,
    grant(g) { revision++; grants[g.provider] = { ...g, revision }; },
    revoke(approval, provider) { revision++; delete grants[provider]; },
    view: () => ({ revision, grants: Object.values(grants).map(g => ({ ...g, effective: now() < g.expiresAt })) }),
    authorization(provider, baseUrl, model) { const g = grants[provider]; return g && now() < g.expiresAt && g.baseUrl === baseUrl && (g.model === '*' || g.model === model) ? { revision: g.revision, limits: {} } : null; } };
}
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-providers-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('fresh install: no provider, nothing active, onboarding asks to connect one; presets are listed but never connected', t => {
  const registry = createProviderRegistry({ keyStore: memoryKeys(), routeFile: path.join(tmp(t), 'provider-connections.json') });
  const list = registry.list();
  assert.deepEqual(list.providers, []);
  assert.equal(list.active, null);
  assert.equal(list.onboarding, 'CONNECT_A_PROVIDER');
  assert.equal(registry.active().executable, false);
  assert.equal(registry.active().reason, 'NO_PROVIDER_CONNECTED');
  assert.ok(Array.isArray(registry.active().ledger));
  assert.deepEqual(PRESETS.map(p => p.id), ['openai', 'openrouter', 'groq', 'together', 'deepseek', 'mistral', 'gemini', 'anthropic', 'xai', 'ollama', 'lmstudio', 'custom']);
  for (const p of PRESETS.filter(p => p.baseUrl)) assert.match(p.baseUrl, BASE_URL, p.id + ' preset URL passes the policy');
  assert.equal(list.presets, PRESETS);
});

test('URL policy: https any host, plain http only to loopback, no credentials, no other schemes', () => {
  for (const ok of ['https://api.openai.com/v1', 'https://openrouter.ai/api/v1', 'https://generativelanguage.googleapis.com/v1beta/openai', 'http://127.0.0.1:11434/v1', 'http://localhost:20127/v1', 'http://[::1]:1234/v1', 'https://localhost:8443/v1'])
    assert.match(ok, BASE_URL, ok);
  for (const bad of ['http://api.openai.com/v1', 'http://192.168.1.5:11434/v1', 'https://user:pw@api.example.com/v1', 'https://user@api.example.com/v1', 'http://user:pw@127.0.0.1:1/v1', 'file:///C:/x', 'ftp://example.com/v1', 'http://localhost.evil.com/v1', 'https://api.example.com/v1?x=1', 'javascript:alert(1)'])
    assert.doesNotMatch(bad, BASE_URL, bad);
});

test('several user-defined connections: add, rename, change URL, persist without secrets, reload, remove', async t => {
  const a = await endpoint(t, ['a-1', 'a-2']), b = await endpoint(t, ['b-1']), dir = tmp(t), routeFile = path.join(dir, 'provider-connections.json');
  const keys = memoryKeys(), registry = createProviderRegistry({ keyStore: keys, routeFile });
  await assert.rejects(registry.connect('home', {}), /PROVIDER_URL_REQUIRED/);
  await assert.rejects(registry.connect('Bad Id', { baseUrl: a }), /CONNECTION_ID_INVALID/);
  await assert.rejects(registry.connect('remote', { baseUrl: 'http://example.com/v1' }), /PROVIDER_URL_NOT_ALLOWED/);
  await assert.rejects(registry.connect('remote', { baseUrl: 'https://u:p@example.com/v1' }), /PROVIDER_URL_NOT_ALLOWED/);
  await assert.rejects(registry.connect('offline-fixture-z', { baseUrl: a }), /FIXTURE_NEEDS_NO_CONNECTION/);
  const home = await registry.connect('home', { baseUrl: a, label: 'Home router', apiKey: 'synthetic-key-a', remember: true });
  assert.equal(home.models, 2); assert.equal(home.label, 'Home router'); assert.equal(home.protocol, 'openai-compatible'); assert.equal(home.injectedTokens, 4096);
  assert.equal(registry.list().active, 'home', 'the first connection becomes active (still not executable without a grant)');
  await registry.connect('lab', { baseUrl: b, injectedTokens: 0 });
  assert.deepEqual(registry.list().providers.map(p => p.id), ['home', 'lab']);
  await registry.connect('home', { label: 'Router at home' });
  const saved = fs.readFileSync(routeFile, 'utf8');
  assert.ok(!saved.includes('synthetic-key-a'), 'no key in the connection file');
  const empty = { strategy: 'round-robin', keys: [], models: [], aliases: {} };
  assert.deepEqual(JSON.parse(saved), { schemaVersion: 2, combos: [], routing: { cooldownMs: 30000, maxCooldownMs: 600000, maxConcurrency: 8, maxPerKey: 8 }, connections: [
    { id: 'lab', label: 'lab', baseUrl: b, kind: 'openai-compatible', injectedTokens: 0, ...empty },
    { id: 'home', label: 'Router at home', baseUrl: a, kind: 'openai-compatible', injectedTokens: 4096, ...empty }] });
  const reloaded = createProviderRegistry({ keyStore: keys, routeFile });
  assert.deepEqual(reloaded.list().providers.map(p => [p.id, p.label, p.baseUrl, p.hasKey]).sort(), [['home', 'Router at home', a, true], ['lab', 'lab', b, false]]);
  assert.equal(reloaded.migration, null);
  await reloaded.remove('home');
  assert.equal(keys.has('home'), false, 'removing a connection forgets its remembered key');
  assert.deepEqual(createProviderRegistry({ keyStore: keys, routeFile }).list().providers.map(p => p.id), ['lab']);
  await assert.rejects(reloaded.select('home', 'a-1'), /UNKNOWN_PROVIDER/);
});

test('preset id prefill: a connection named after a preset takes its label; presets never auto-connect', async t => {
  const local = await endpoint(t, ['llama3']);
  const registry = createProviderRegistry({ keyStore: memoryKeys() });
  assert.deepEqual(registry.list().providers, []);
  const c = await registry.connect('ollama', { baseUrl: local });
  assert.equal(c.label, 'Ollama (this computer)');
});

test('grants are per connection id + base URL; * covers every model; changing the URL needs a new grant', async t => {
  const a = await endpoint(t, ['a-1', 'a-2']), b = await endpoint(t, ['b-1']), b2 = await endpoint(t, ['b-1']);
  const grants = memoryGrants(); let applied = null;
  const registry = createProviderRegistry({ keyStore: memoryKeys(), modelGrants: grants, applyLive: async x => { applied = x; } });
  await registry.connect('one', { baseUrl: a }); await registry.connect('two', { baseUrl: b });
  await assert.rejects(registry.select('one', 'a-1'), /LIVE_MODEL_NOT_AUTHORIZED/);
  await assert.rejects(registry.select('one'), /LIVE_MODEL_SELECTION_REQUIRED/, 'never the first listed model');
  grants.grant({ provider: 'one', baseUrl: a, model: '*', expiresAt: 9999 });
  const one = registry.list().providers.find(p => p.id === 'one');
  assert.deepEqual([one.grantStatus, one.authorizedModels], ['granted', ['*']]);
  assert.equal(registry.list().providers.find(p => p.id === 'two').grantStatus, 'none');
  assert.equal((await registry.select('one', 'a-2')).executable, true, 'local http connection runs without a key');
  assert.deepEqual([applied.id, applied.model, applied.baseUrl], ['one', 'a-2', a]);
  await assert.rejects(registry.select('two', 'b-1'), /LIVE_MODEL_NOT_AUTHORIZED/, "one connection's grant does not cover another");
  grants.grant({ provider: 'two', baseUrl: b, model: 'b-1', expiresAt: 9999 });
  assert.equal(registry.active().executable, true, 'granting another connection does not disturb the active one');
  await registry.connect('two', { baseUrl: b2 });
  const two = registry.list().providers.find(p => p.id === 'two');
  assert.deepEqual([two.grantStatus, two.authorizedModels], ['needs-new-grant', []]);
  await assert.rejects(registry.select('two', 'b-1'), /LIVE_MODEL_NOT_AUTHORIZED/);
});

test('remote https connection without a key cannot be selected; keys are remembered and forgotten per connection', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  const seen = [];
  global.fetch = async (url, init) => { seen.push([url, init.headers.authorization || null]); return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'm' }] }) }; };
  const keys = memoryKeys(), grants = memoryGrants();
  const registry = createProviderRegistry({ keyStore: keys, modelGrants: grants, applyLive: async () => {} });
  await registry.connect('cloud-a', { baseUrl: 'https://api.a.example/v1', apiKey: 'key-a', remember: true });
  await registry.connect('cloud-b', { baseUrl: 'https://api.b.example/v1' });
  assert.deepEqual(seen.map(s => s[1]), ['Bearer key-a', null]);
  assert.deepEqual(Object.keys(keys.saved), ['cloud-a']);
  grants.grant({ provider: 'cloud-b', baseUrl: 'https://api.b.example/v1', model: '*', expiresAt: 9999 });
  await assert.rejects(registry.select('cloud-b', 'm'), /PROVIDER_AUTH_REQUIRED/);
  await assert.rejects(registry.connect('cloud-b', { remember: true }), /NO_KEY_TO_REMEMBER/);
  await registry.revoke('cloud-a');
  assert.deepEqual(Object.keys(keys.saved), []);
  assert.equal(registry.list().providers.find(p => p.id === 'cloud-a').hasKey, false);
  assert.ok(!JSON.stringify(registry.list()).includes('key-a'), 'keys are never read back');
});

test('the product registry never migrates or invents connections from pre-v2 files', t => {
  const dir = tmp(t), routeFile = path.join(dir, 'provider-connections.json');
  fs.writeFileSync(routeFile, JSON.stringify({ ninerouter: 'http://localhost:20127/v1' }));
  const r = createProviderRegistry({ keyStore: memoryKeys({ ninerouter: 'k' }), routeFile });
  assert.deepEqual(r.list().providers, []); assert.equal(r.migration, null);
});

test('rename touches no endpoint; removing a connection also revokes its grant', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  let calls = 0; global.fetch = async () => { calls++; return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'm' }] }) }; };
  const grants = memoryGrants(), registry = createProviderRegistry({ keyStore: memoryKeys(), modelGrants: grants });
  await registry.connect('home', { baseUrl: 'http://127.0.0.1:9/v1' });
  global.fetch = async () => { calls++; throw Error('endpoint down'); };
  const renamed = await registry.connect('home', { label: 'Home router', injectedTokens: 100 });
  assert.deepEqual([renamed.label, renamed.injectedTokens, renamed.models, calls], ['Home router', 100, null, 1]);
  grants.grant({ provider: 'home', baseUrl: 'http://127.0.0.1:9/v1', model: '*', expiresAt: 9999 });
  await registry.remove('home');
  assert.equal(grants.grants.home, undefined, 'grant revoked with the connection');
});

test('catalog sync: adds new upstream models, drops removed ones, and persists snapshot across reload', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  let clock = 10000;
  let upstream = ['kohak/deepseek-v2', 'kohak/gpt-4o'];
  global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: upstream.map(id => ({ id })) }) });
  const dir = tmp(t), routeFile = path.join(dir, 'provider-connections.json');
  const registry = createProviderRegistry({ keyStore: memoryKeys(), routeFile, now: () => clock });
  await registry.connect('router', { baseUrl: 'http://127.0.0.1:20127/v1' });
  assert.deepEqual([...await registry.models('router')], ['kohak/deepseek-v2', 'kohak/gpt-4o']);
  assert.equal(registry.catalogStatus('router').syncedAt, 10000);
  assert.equal(registry.catalogStatus('router').stale, false);

  const snapshotFile = path.join(dir, 'provider-catalog-snapshots.json');
  assert.equal(fs.existsSync(snapshotFile), true, 'companion snapshot file is written');

  clock = 25000;
  upstream = ['kohak/deepseek-pro', 'kohak/gpt-4o'];
  const synced = await registry.syncAll();
  assert.equal(synced.length, 1);
  assert.equal(synced[0].ok, true);
  assert.equal(synced[0].syncedAt, 25000);
  assert.deepEqual([...await registry.models('router')], ['kohak/deepseek-pro', 'kohak/gpt-4o']);

  const reloaded = createProviderRegistry({ keyStore: memoryKeys(), routeFile, now: () => 26000 });
  assert.deepEqual(reloaded.catalogEntries('router').map(e => e.id), ['kohak/deepseek-pro', 'kohak/gpt-4o']);
  assert.equal(reloaded.catalogStatus('router').syncedAt, 25000);
  assert.equal(reloaded.catalogStatus('router').snapshotAgeMs, 1000);
  assert.equal(reloaded.catalogStatus('router').stale, false);
});

test('catalog sync: failed fetch keeps last snapshot intact and marks catalog stale with age', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  let clock = 10000;
  let failFetch = false;
  global.fetch = async () => {
    if (failFetch) throw Error('network down');
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'm-1' }, { id: 'm-2' }] }) };
  };
  const dir = tmp(t), routeFile = path.join(dir, 'provider-connections.json');
  const registry = createProviderRegistry({ keyStore: memoryKeys(), routeFile, now: () => clock });
  await registry.connect('router', { baseUrl: 'http://127.0.0.1:20127/v1' });

  clock = 15000;
  failFetch = true;
  const [res] = await registry.syncAll();
  assert.equal(res.ok, false);
  assert.equal(res.stale, true);
  assert.equal(res.syncedAt, 10000);
  assert.equal(res.snapshotAgeMs, 5000);
  assert.equal(res.lastError, 'PROVIDER_UNREACHABLE');

  const models = await registry.models('router');
  assert.deepEqual([...models], ['m-1', 'm-2'], 'cached snapshot remains selectable when upstream is down');
  const savedSnap = JSON.parse(fs.readFileSync(path.join(dir, 'provider-catalog-snapshots.json'), 'utf8'));
  assert.deepEqual(savedSnap.snapshots.router.upstream, ['m-1', 'm-2']);
  assert.equal(savedSnap.snapshots.router.syncedAt, 10000);
});

test('catalog sync: owner extraModels and aliases missing from upstream stay selectable and are marked upstreamMissing', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'm-live' }] }) });
  const grants = memoryGrants(), dir = tmp(t), routeFile = path.join(dir, 'provider-connections.json');
  const registry = createProviderRegistry({ keyStore: memoryKeys(), routeFile, modelGrants: grants, now: () => 5000 });
  await registry.connect('router', { baseUrl: 'http://127.0.0.1:20127/v1' });
  grants.grant({ provider: 'router', baseUrl: 'http://127.0.0.1:20127/v1', model: '*', expiresAt: 99999 });
  registry.editCatalog('router', { addModel: 'owner-dead-model' });
  registry.editCatalog('router', { alias: { name: 'dead-alias', model: 'm-removed' } });
  registry.editCatalog('router', { alias: { name: 'live-alias', model: 'm-live' } });

  const models = await registry.models('router');
  assert.deepEqual([...models], ['m-live', 'owner-dead-model', 'dead-alias', 'live-alias']);

  const entries = registry.catalogEntries('router');
  assert.deepEqual(entries, [
    { id: 'm-live', source: 'upstream', upstreamMissing: false },
    { id: 'owner-dead-model', source: 'extra', upstreamMissing: true },
    { id: 'dead-alias', source: 'alias', target: 'm-removed', upstreamMissing: true },
    { id: 'live-alias', source: 'alias', target: 'm-live', upstreamMissing: false },
  ]);

  const gwCatalog = registry.catalog();
  assert.equal(gwCatalog.find(x => x.model === 'owner-dead-model').upstreamMissing, true);
  assert.equal(gwCatalog.find(x => x.model === 'dead-alias').upstreamMissing, true);
  assert.equal(gwCatalog.find(x => x.model === 'live-alias').upstreamMissing, false);
});

test('activeModelMissing guard: surfaces warning and suggestions via provider admin route without switching or blocking', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  let clock = 1000;
  let upstream = ['kohak/deepseek-v2', 'openai/gpt-4o'];
  global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: upstream.map(id => ({ id })) }) });
  const grants = memoryGrants(() => clock), dir = tmp(t), routeFile = path.join(dir, 'provider-connections.json');
  const registry = createProviderRegistry({ keyStore: memoryKeys(), routeFile, modelGrants: grants, applyLive: async () => {}, now: () => clock });
  await registry.connect('router', { baseUrl: 'http://127.0.0.1:20127/v1' });
  grants.grant({ provider: 'router', baseUrl: 'http://127.0.0.1:20127/v1', model: '*', expiresAt: 999999 });
  await registry.select('router', 'kohak/deepseek-v2');
  assert.equal(registry.list().activeModelMissing, null);

  clock = 5000;
  upstream = ['kohak/deepseek-pro', 'kohak/deepseek-chat', 'openai/gpt-4o'];
  await registry.syncAll();

  assert.equal(registry.active().model, 'kohak/deepseek-v2', 'active model is never silently changed');
  assert.equal(registry.active().executable, true, 'chat execution is never blocked');

  const warn = registry.list().activeModelMissing;
  assert.ok(warn, 'activeModelMissing warning is surfaced');
  assert.equal(warn.connection, 'router');
  assert.equal(warn.model, 'kohak/deepseek-v2');
  assert.equal(warn.syncedAt, 5000);
  assert.ok(warn.suggestions.length >= 1);
  assert.ok(warn.suggestions[0].startsWith('kohak/deepseek-'), 'closest name match is suggested first');

  const admin = createProviderAdminRoutes({ registry, router: { concurrency: () => ({}) }, gateway: null });
  let statusCode = 0, payload = null;
  await admin.handle(
    { method: 'GET' },
    {},
    new URL('http://127.0.0.1:29623/api/r9/provider-admin/state'),
    { who: 'owner', json: (s, v) => { statusCode = s; payload = v; return true; }, body: async () => ({}), enqueue: fn => fn() },
  );
  assert.equal(statusCode, 200);
  assert.deepEqual(payload.data.activeModelMissing, warn);
  assert.equal(payload.data.connections[0].catalogSync.syncedAt, 5000);

  // If the owner explicitly adds the missing model to extraModels, the warning clears.
  registry.editCatalog('router', { addModel: 'kohak/deepseek-v2' });
  assert.equal(registry.list().activeModelMissing, null);
});

test('catalog sync scheduler: default interval is 15 minutes; startCatalogSync runs boot + periodic sync and stops cleanly', async t => {
  assert.equal(CATALOG_SYNC_INTERVAL_MS, 15 * 60 * 1000);
  const original = global.fetch; t.after(() => { global.fetch = original; });
  let calls = 0;
  global.fetch = async () => { calls++; return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'm-' + calls }] }) }; };
  const dir = tmp(t), routeFile = path.join(dir, 'provider-connections.json');
  const registry = createProviderRegistry({ keyStore: memoryKeys(), routeFile });
  t.after(() => registry.stopCatalogSync());
  await registry.connect('router', { baseUrl: 'http://127.0.0.1:20127/v1' });
  assert.equal(calls, 1);

  registry.startCatalogSync({ intervalMs: 30, initialDelayMs: 0 });
  await new Promise(r => setTimeout(r, 95));
  registry.stopCatalogSync();
  const afterStop = calls;
  assert.ok(afterStop >= 3, 'boot sync plus at least one periodic tick ran');
  await new Promise(r => setTimeout(r, 60));
  assert.equal(calls, afterStop, 'stopCatalogSync halts further periodic fetches');
});

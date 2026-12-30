'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createModelGrants, profileSecret } = require('../src/core-host/model-grants.cjs');
const { createProviderRegistry } = require('../src/core-host/provider-registry.cjs');
function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-grants-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let time = 1000;
  let head = { revision: 0, digest: null }, highTime = 0;
  const witness = {
    verify(scope, value, clock) { if (clock < highTime) return false; highTime = clock; return JSON.stringify(value) === JSON.stringify(head); },
    advance(scope, previous, next, clock) { if (!this.verify(scope, previous, clock)) return false; head = next; return true; },
  };
  const options = { directory, candidate: __dirname, port: 29991, ownerAuthority: 'offline-owner-authority-'.repeat(3), now: () => time, witness };
  const input = { approval: 'owner-test-reference', provider: 'my-router', baseUrl: 'http://localhost:8080/v1', model: 'vendor/model-a', expiresAt: 5000, limits: { completions: 2, maxTokens: 16, totalTokens: 1000 } };
  return { directory, options, input, store: createModelGrants(options), advance: () => { time = 5001; } };
}
// A registry whose only connection is the grant's own (id + base URL), as the Owner would have added it.
function seeded(options, input, extra = {}) {
  const routeFile = path.join(options.directory, 'provider-connections.json');
  fs.writeFileSync(routeFile, JSON.stringify({ schemaVersion: 2, connections: [{ id: input.provider, label: 'My router', baseUrl: input.baseUrl, kind: 'openai-compatible', injectedTokens: 4096 }] }));
  return createProviderRegistry({ routeFile, modelGrants: options.store, ...extra });
}
test('grant exact scope, durable restart, expiry and revocation', t => {
  const h = setup(t), { store, input, options } = h;
  assert.equal(store.authorization(input.provider, input.baseUrl, input.model), null);
  assert.equal(store.grant(input).effective, true);
  const restarted = createModelGrants(options);
  assert.deepEqual(restarted.authorization(input.provider, input.baseUrl, input.model).limits, input.limits);
  for (const tuple of [['other-router', input.baseUrl, input.model], [input.provider, 'http://127.0.0.1:8080/v1', input.model], [input.provider, input.baseUrl, 'prefix/vendor/model-a']]) assert.equal(store.authorization(...tuple), null);
  restarted.revoke('owner-revokes');
  assert.equal(store.authorization(input.provider, input.baseUrl, input.model), null);
  store.grant(input); h.advance(); assert.equal(store.view().effective, false);
  assert.equal(store.authorization(input.provider, input.baseUrl, input.model), null);
});
test('copied journal fails closed for other session, candidate, port and authority', t => {
  const { options, store, input, directory } = setup(t); store.grant(input);
  for (const change of [{ port: 29992 }, { candidate: path.dirname(__dirname) }, { ownerAuthority: 'another-owner-authority-'.repeat(3) }]) {
    assert.throws(() => createModelGrants({ ...options, ...change }).view(), /MODEL_GRANT_STORE_UNAVAILABLE/);
  }
  const other = path.join(directory, 'other'); fs.mkdirSync(other);
  fs.copyFileSync(path.join(directory, 'model-grants.jsonl'), path.join(other, 'model-grants.jsonl'));
  assert.throws(() => createModelGrants({ ...options, directory: other }).view(), /MODEL_GRANT_STORE_UNAVAILABLE/);
});
test('invalid limits, alias, expiry, extra fields and journal damage rejected', t => {
  const { options, store, input, directory } = setup(t);
  for (const change of [{ limits: { tokens: 5 } }, { limits: { maxTokens: 0 } }, { model: 'bad model\n' }, { provider: 'Bad Id' }, { baseUrl: 'http://example.com/v1' }, { baseUrl: 'file:///C:/x' }, { baseUrl: 'https://u:p@example.com/v1' }, { expiresAt: 1000 }, { expiresAt: 1000 + 367 * 86400000 }, { apiKey: 'not-accepted' }, { approval: 'unsafe\ntext' }]) assert.throws(() => store.grant({ ...input, ...change }), /MODEL_GRANT_/);
  // Owner policy: limits optional, any model or '*', up to a year.
  for (const change of [{ limits: {} }, { model: '*' }, { model: 'dhl/zai-org/GLM-5.3-Flash' }, { expiresAt: 1000 + 365 * 86400000 }]) assert.equal(store.grant({ ...input, ...change }).effective, true);
  const { limits, ...noLimits } = input; assert.equal(store.grant(noLimits).effective, true);
  assert.equal(store.authorization(input.provider, input.baseUrl, 'any/model'), null);
  store.grant({ ...input, model: '*' }); assert.equal(store.authorization(input.provider, input.baseUrl, 'any/model').limits.maxTokens, 16);
  store.grant(input);
  fs.appendFileSync(path.join(directory, 'model-grants.jsonl'), '{}');
  assert.throws(() => createModelGrants(options).view(), /MODEL_GRANT_STORE_UNAVAILABLE/);
});

test('valid-old journal rollback and truncation cannot restore revoked grant', t => {
  const { options, store, input, directory } = setup(t);
  store.grant(input); const file = path.join(directory, 'model-grants.jsonl'); const old = fs.readFileSync(file);
  store.revoke('owner-revokes'); fs.writeFileSync(file, old);
  assert.throws(() => createModelGrants(options).view(), /ROLLBACK_AUTHORITY/);
  fs.writeFileSync(file, '');
  assert.throws(() => createModelGrants(options).grant(input), /ROLLBACK_AUTHORITY/);
});
test('production without independently protected witness refuses grant and prior grant replay', t => {
  const { options, input, store } = setup(t);
  assert.throws(() => createModelGrants({ ...options, witness: null }).grant(input), /ROLLBACK_AUTHORITY/);
  store.grant(input);
  assert.throws(() => createModelGrants({ ...options, witness: null }).view(), /ROLLBACK_AUTHORITY/);
});

test('witness advancement followed by lost journal fails closed on restart', t => {
  const { options, store, input, directory } = setup(t);
  store.grant(input);
  const old = fs.readFileSync(path.join(directory, 'model-grants.jsonl'));
  store.revoke('owner-revokes');
  // Models an acknowledged independent advance with the local write lost.
  fs.writeFileSync(path.join(directory, 'model-grants.jsonl'), old);
  assert.throws(() => createModelGrants(options).authorization(input.provider, input.baseUrl, input.model), /ROLLBACK_AUTHORITY/);
});
test('registry readback, configuration, selection and dispatch reflect grant and stale revision', async t => {
  const { options, store, input } = setup(t);
  const original = global.fetch;
  global.fetch = async () => ({ ok: true, text: async () => JSON.stringify({ data: [{ id: input.model }, { id: 'unapproved' }] }) });
  t.after(() => { global.fetch = original; });
  let calls = 0;
  const registry = seeded({ ...options, store }, input, { applyLive: async () => { calls++; }, keyStore: { load: () => 'offline-only', has: () => true } });
  const version = () => registry.list().configurationVersion;
  const old = version();
  await assert.rejects(registry.connect(input.provider, { model: input.model }), /LIVE_MODEL_NOT_AUTHORIZED/);
  await assert.rejects(registry.select(input.provider, input.model), /LIVE_MODEL_NOT_AUTHORIZED/);
  store.grant(input);
  assert.ok(registry.list().providers[0].authorizedModels.includes(input.model));
  await assert.rejects(registry.select(input.provider, input.model, old), /PROVIDER_CONFIGURATION_CHANGED/);
  await registry.select(input.provider, input.model, version());
  assert.equal(calls, 1); assert.equal(registry.active().executable, true);
  assert.deepEqual(registry.active().limits, input.limits);
  await assert.rejects(registry.select(input.provider, 'unapproved'), /LIVE_MODEL_NOT_AUTHORIZED/);
  store.revoke('owner-revokes'); assert.equal(registry.active().executable, false);
  store.grant(input); assert.equal(registry.active().executable, false, 'new grant requires explicit reselect');
});
test('revocation during metadata wait prevents configuration mutation', async t => {
  const { options, store, input } = setup(t); store.grant(input);
  const original = global.fetch; let release;
  global.fetch = () => new Promise(resolve => { release = () => resolve({ ok: true, text: async () => JSON.stringify({ data: [{ id: input.model }] }) }); });
  t.after(() => { global.fetch = original; });
  const registry = seeded({ ...options, store }, input);
  const version = registry.list().configurationVersion;
  const pending = registry.connect(input.provider, { model: input.model, expectedVersion: version });
  store.revoke('owner-revokes'); release();
  await assert.rejects(pending, /PROVIDER_CONFIGURATION_CHANGED/);
  assert.equal(registry.active().model, null);
});

test('Owner-only routes serialize concurrent grants and reject stale versions', async t => {
  const { options, store, input } = setup(t);
  const registry = seeded({ ...options, store }, input);
  const routes = require('../src/core-host/r9-routes.cjs').createR9Routes({ directory: options.directory,
    credentials: { owner: 'owner', requester: 'requester' }, hub: {}, registry, modelGrants: store });
  async function call(method, suffix, payload, role = 'owner') {
    const req = require('node:stream').Readable.from(payload ? [Buffer.from(JSON.stringify(payload))] : []);
    Object.assign(req, { method, headers: { authorization: 'Bearer ' + role, 'content-type': 'application/json' } });
    let status, result;
    await routes(req, { writeHead(s) { status = s; }, end(text) { result = JSON.parse(text); } }, new URL('http://localhost/api/r9/provider/model-grant' + suffix));
    return { status, result };
  }
  assert.equal((await call('GET', '', null, 'requester')).status, 403);
  assert.equal((await call('POST', '', input, 'requester')).status, 403);
  assert.equal((await call('POST', '', input)).status, 409);
  const body = { ...input, expectedVersion: registry.list().configurationVersion };
  const results = await Promise.all([call('POST', '', body), call('POST', '', body)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal((await call('GET', '')).result.data.revision, 1);
  assert.equal((await call('POST', '/revoke', { approval: 'owner-revokes', expectedVersion: registry.list().configurationVersion })).status, 200);
  assert.equal((await call('GET', '')).result.data.effective, false);
});

test('grants are kept per connection: granting one keeps the other, revoking one by id leaves the other, restart replays both', t => {
  const { options, store, input } = setup(t);
  const other = { ...input, provider: 'cloud-openai', baseUrl: 'https://api.openai.com/v1', model: '*' };
  store.grant(input); store.grant(other);
  assert.ok(store.authorization(input.provider, input.baseUrl, input.model));
  assert.ok(store.authorization(other.provider, other.baseUrl, 'gpt-anything'));
  assert.equal(store.authorization(other.provider, input.baseUrl, 'gpt-anything'), null, 'base URL must match the connection');
  assert.notEqual(store.authorization(input.provider, input.baseUrl, input.model).revision, store.authorization(other.provider, other.baseUrl, 'x').revision);
  assert.deepEqual(store.view().grants.map(g => [g.provider, g.model, g.effective]), [[input.provider, input.model, true], [other.provider, '*', true]]);
  store.revoke('owner-revokes', input.provider);
  const restarted = createModelGrants(options);
  assert.equal(restarted.authorization(input.provider, input.baseUrl, input.model), null);
  assert.ok(restarted.authorization(other.provider, other.baseUrl, 'gpt-anything'));
  assert.throws(() => store.revoke('owner-revokes', 'Bad Id'), /MODEL_GRANT_REQUEST_INVALID/);
  store.revoke('owner-revokes-all');
  assert.deepEqual(createModelGrants(options).view().grants, []);
});

test('profile-level journal key: created once, stable, so a new Core session over the same profile replays the grant', t => {
  const { options, store, input, directory } = setup(t);
  const secret = profileSecret(directory);
  assert.match(secret, /^[a-f0-9]{64}$/); assert.equal(profileSecret(directory), secret);
  const a = createModelGrants({ ...options, ownerAuthority: secret }); a.grant(input);
  const nextSession = createModelGrants({ ...options, ownerAuthority: profileSecret(directory) });
  assert.ok(nextSession.authorization(input.provider, input.baseUrl, input.model), 'durable across sessions');
  fs.writeFileSync(path.join(directory, 'model-grants.key'), 'tampered');
  assert.throws(() => profileSecret(directory), /MODEL_GRANT_STORE_UNAVAILABLE/);
});

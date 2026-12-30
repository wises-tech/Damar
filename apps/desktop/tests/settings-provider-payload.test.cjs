'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyProvider } = require('../src/cli/subagents.cjs');
const { sameEndpoint } = require('../src/cli/provider-endpoint.cjs');
test('a localhost/127.0.0.1 alias of the saved endpoint is omitted from credential-only Apply; no revoke or selection request', async () => {
  const posts = [];
  const client = { granted: ['vendor/model-a'], r9: async (route, options = {}) => {
    if (!options.method) return { ok: true, body: { data: { liveInferenceAuthorized: false, providers: [{ id: 'my-router', kind: 'live', baseUrl: 'http://127.0.0.1:8080/v1', authorizedModels: client.granted }] } } };
    posts.push({ route, body: options.body }); return { ok: true, body: { data: {} } };
  } };
  const result = await applyProvider(client, { provider: 'my-router', baseUrl: 'http://localhost:8080/v1', apiKey: 'synthetic-only' }, { confirmOwner: async () => true });
  assert.equal(result.state, 'CONNECTED');
  assert.deepEqual(posts, [{ route: '/api/r9/connect', body: { provider: 'my-router', apiKey: 'synthetic-only', remember: true } }]);
  posts.length = 0;
  const denied = await applyProvider(client, { provider: 'my-router', baseUrl: 'http://localhost:8080/v1', apiKey: 'replacement', model: 'vendor/model-b' }, { confirmOwner: async () => true });
  assert.equal(denied.error, 'LIVE_MODEL_NOT_AUTHORIZED'); assert.equal(posts.length, 0);
  client.granted = ['vendor/model-a', '*'];  // Owner granted every model: no client-side refusal remains
  const allowed = await applyProvider(client, { provider: 'my-router', apiKey: 'replacement', model: 'vendor/model-b' }, { confirmOwner: async () => true });
  assert.notEqual(allowed.error, 'LIVE_MODEL_NOT_AUTHORIZED'); assert.equal(posts[0].body.model, 'vendor/model-b');
  const { modelAuthorized } = require('../src/cli/subagents.cjs');
  assert.equal(modelAuthorized({ authorizedModels: ['vendor/other'] }, 'vendor/other'), true);
  assert.equal(modelAuthorized({ authorizedModels: ['vendor/model-a'] }, 'prefix/vendor/model-a'), false, 'no vendor-specific prefix aliasing');
  assert.equal(modelAuthorized({ authorizedModels: ['*'] }, 'anything/at-all'), true);
  assert.equal(modelAuthorized({}, 'anything'), true, 'no Core list: Core decides');
});
test('endpoint equivalence: localhost == 127.0.0.1 for any connection, never a different port, path, protocol, host or credentials', () => {
  const base = 'http://127.0.0.1:8080/v1';
  assert.equal(sameEndpoint('any-connection', base, 'http://localhost:8080/v1'), true);
  for (const other of ['http://localhost:8081/v1', 'http://localhost:8080/v2', 'https://localhost:8080/v1', 'http://user@localhost:8080/v1', 'https://api.example.com/v1']) assert.equal(sameEndpoint('any-connection', base, other), false);
});

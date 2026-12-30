'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { ServiceClient } = require('../src/cli/service.cjs');
const { CoreReadClient } = require('../src/cli/core-read-client.cjs');

function liveData(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-live-core-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'core-tokens.json'), JSON.stringify({ console: 'console-fixture', owner: 'owner-fixture' }));
  return directory;
}

test('live data directory binds stable session and Core tokens without a private session', async t => {
  const directory = liveData(t), calls = [];
  const client = new ServiceClient({ dataDirectory: directory, transport: async (url, request) => {
    calls.push({ url, request });
    return new Response(JSON.stringify({ success: true, data: { total: 3, skills: [] } }), { status: 200 });
  } });
  assert.equal(client.sessionDirectory, undefined);
  assert.equal(client.sessionId, crypto.createHash('sha256').update(path.resolve(directory).toLowerCase()).digest('hex'));
  const response = await client.r9('/api/r9/skills');
  assert.equal(response.ok, true);
  assert.equal(calls[0].request.headers.authorization, 'Bearer console-fixture');
  await client.r9('/api/r9/provider', { method: 'POST', role: 'owner', body: { provider: 'fixture' } });
  assert.equal(calls[1].request.headers.authorization, 'Bearer owner-fixture');
});

test('live Core read client loads the in-place console token', async t => {
  const directory = liveData(t);
  let authorization = null;
  const client = new CoreReadClient({ dataDirectory: directory, transport: async (_url, request) => {
    authorization = request.headers.authorization;
    return new Response(JSON.stringify({ success: true, data: { tools: [], total: 0 } }), { status: 200 });
  } });
  assert.equal((await client.request('/api/v1/console/tools')).ok, true);
  assert.equal(authorization, 'Bearer console-fixture');
});

test('explicit private session remains authoritative over live data defaults', async t => {
  const directory = liveData(t), session = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-private-session-'));
  t.after(() => fs.rmSync(session, { recursive: true, force: true }));
  const endpoint = require('../src/cli/core-endpoint.cjs').coreEndpoint();
  fs.writeFileSync(path.join(session, 'session.json'), JSON.stringify({ address: endpoint }));
  fs.writeFileSync(path.join(session, 'credentials.json'), JSON.stringify({ requester: 'private-requester', owner: 'private-owner' }));
  let authorization = null;
  const client = new ServiceClient({ sessionDirectory: session, dataDirectory: directory, intentDirectory: path.join(session, 'intents'), transport: async (_url, request) => {
    authorization = request.headers.authorization;
    return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
  } });
  await client.r9('/api/r9/provider');
  assert.equal(authorization, 'Bearer private-requester');
});

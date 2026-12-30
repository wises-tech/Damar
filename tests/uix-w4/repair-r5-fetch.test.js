'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { ApiClient } = require('../../src/ui-platform/apiClient');

test('N1 default fetch preserves the host receiver; detached transport is rejected', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = function () {
    assert.equal(this, globalThis, 'native host receiver'); calls++;
    return Promise.resolve(new Response('{"revision":7}'));
  };
  try {
    const api = new ApiClient();
    assert.equal((await api.request('/projection')).data.revision, 7);
    await assert.rejects(new ApiClient({ fetchImpl: globalThis.fetch }).request('/projection'), /native host receiver/);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test('N1 injected transport preserves request and response semantics', async () => {
  let received;
  const api = new ApiClient({ fetchImpl: async (url, init) => {
    received = { url, init }; return new Response('{"accepted":true}', { status: 201 });
  }});
  const response = await api.request('/command', { method: 'POST', body: { value: 7 } });
  assert.equal(response.status, 201); assert.equal(response.data.accepted, true);
  assert.equal(received.init.method, 'POST'); assert.equal(received.init.body, '{"value":7}');
});

test('N1 native default transport propagates HTTP, network, abort and timeout failures', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/network') return req.socket.destroy();
    if (req.url === '/pending') return;
    res.writeHead(403, { 'content-type': 'application/json' }); res.end('{"message":"denied"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const api = new ApiClient({ baseUrl });
    await assert.rejects(api.request('/error'), e => e.status === 403 && e.kind === 'authority_denial');
    await assert.rejects(api.request('/network'), e => e.kind === 'network' && e.cause instanceof TypeError);
    const controller = new AbortController(); const pending = api.request('/pending', { signal: controller.signal });
    controller.abort(); await assert.rejects(pending, e => e.cause.name === 'AbortError');
    await assert.rejects(new ApiClient({ baseUrl, timeoutMs: 20 }).request('/pending'), e => e.cause.name === 'AbortError');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

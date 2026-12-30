'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { AsyncLocalStorage } = require('node:async_hooks');
const { createProviderDeadlines } = require('../src/core-host/provider-deadlines.cjs');
test('Core provider deadlines are bounded, persisted and applied only to agent provider calls', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-deadlines-')), file = path.join(dir, 'deadlines.json');
  try {
    const deadlines = createProviderDeadlines(file), context = new AsyncLocalStorage(), calls = [];
    const HttpClient = { stream: async (_url, options) => { calls.push(options.timeout); return null; } };
    const runtime = { executor: { callTimeout: 120000 } };
    const aiRuntime = { ensure: () => ({ runtime }), reconfigure: () => { runtime.executor.callTimeout = 120000; } };
    deadlines.install({ aiRuntime, HttpClient, turnContext: context });
    assert.equal(runtime.executor.callTimeout, 600000);
    await HttpClient.stream('local', { timeout: 120000 });
    const server = http.createServer((req, res) => { assert.equal(req.headers['x-damar-turn'], 'turn'); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ok\n\n'); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const stream = await context.run({ id: 'turn', signal: new AbortController().signal }, () => HttpClient.stream(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, { body: { stream: true } }));
      assert.match(new TextDecoder().decode((await stream.getReader().read()).value), /data: ok/);
    } finally { await new Promise(resolve => server.close(resolve)); }
    assert.deepEqual(calls, [120000]);
    assert.throws(() => deadlines.update({ providerRequestMs: 0 }), /DEADLINE_INVALID/);
    assert.equal(fs.existsSync(file), false);
    deadlines.update({ providerRequestMs: 420000, inactivityMs: 410000 });
    assert.equal(createProviderDeadlines(file).view().providerRequestMs, 420000);
    assert.equal(runtime.executor.callTimeout, 410000);
    aiRuntime.reconfigure(); assert.equal(runtime.executor.callTimeout, 410000);
    assert.equal(deadlines.view().providerRequestMs, 420000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

'use strict';
// Core classifies why a provider call failed; the CLI words each kind in the Owner's language. Unknown stays unknown.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { providerErrorKind: kind } = require('../src/core-host/agent-turns.cjs');

test('provider failures are classified from status codes and transport errors', () => {
  const cases = { QUOTA: ['402 Payment Required', 'insufficient_quota: You exceeded your current quota'], AUTH: ['401 Unauthorized', '403 Forbidden', 'Invalid API key'],
    RATE_LIMIT: ['429 Too Many Requests', 'rate_limit_exceeded'], TIMEOUT: ['UND_ERR_HEADERS_TIMEOUT', '504 Gateway Timeout', 'Request timed out', 'Model tidak menjawab dalam 120 detik (putaran tool ke-1).', 'PROVIDER_REQUEST_TIMEOUT', 'PROVIDER_INACTIVITY_TIMEOUT', 'Turn execution deadline exceeded'],
    UNAVAILABLE: ['503 Service Unavailable', '502 Bad Gateway', 'fetch failed', 'UND_ERR_SOCKET', 'ECONNREFUSED', 'EMPTY_PROVIDER_STREAM'] };
  for (const [k, errors] of Object.entries(cases)) for (const e of errors) assert.equal(kind(e), k, e);
  for (const e of ['', null, 'TOOL_FAILED', 'model returned 14020 tokens']) assert.equal(kind(e), null, String(e));
});

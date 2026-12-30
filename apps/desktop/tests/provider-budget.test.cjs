'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const { test } = require('node:test');
const { createProviderBudget } = require('../src/core-host/provider-budget.cjs');

function harness({ response, chunks, limits = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-provider-budget-'));
  const calls = [], state = { kind: 'live', id: 'my-router', model: 'model-x', baseUrl: 'http://127.0.0.1:9999/v1', executable: true };
  const http = {
    async post(url, options) { calls.push({ url, body: options.body }); return response ? response(options) : { success: true, data: { id: 'r1', usage: { prompt_tokens: 3, completion_tokens: 2 } } }; },
    async stream(url, options) {
      calls.push({ url, body: options.body });
      const encoder = new TextEncoder();
      const rows = chunks || ['data: {"id":"r1","choices":[{"delta":{"content":"ok"}}]}\n\n', 'data: {"id":"r1","usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n', 'data: [DONE]\n\n'];
      return new ReadableStream({ start(controller) { for (const row of rows) controller.enqueue(encoder.encode(row)); controller.close(); } });
    }
  };
  const budget = createProviderBudget({ file: path.join(dir, 'usage.jsonl'), httpClient: http, turnContext: { getStore: () => ({ id: 'turn-test' }) }, provider: () => state, limits: { completions: 2, maxTokens: 4, totalTokens: 10, ...limits } });
  return { dir, calls, http, state, budget };
}

test('live post uses selected model, preserves multimodal message, clamps output, and stops at budget (paid answers are returned)', async () => {
  const h = harness({ response: (() => { let n = 0; return async () => ({ success: true, data: { id: 'r' + ++n, usage: n === 1 ? { prompt_tokens: 3, completion_tokens: 2 } : { prompt_tokens: 4, completion_tokens: 2 } } }); })() });
  const body = { model: 'model-x', max_tokens: 20, messages: [{ role: 'user', content: [{ type: 'text', text: 'inspect' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] }] };
  const first = await h.http.post('http://127.0.0.1:9999/v1/chat/completions', { body });
  assert.equal(first.success, true); assert.equal(h.calls[0].body.max_tokens, 4);
  assert.equal(h.calls[0].body.messages[0].content[1].image_url.url, 'data:image/png;base64,iVBORw0KGgo=');
  const second = await h.http.post('http://127.0.0.1:9999/v1/chat/completions', { body });
  assert.equal(second.success, true, 'generated within the reservation; its overshoot is visible to the next reservation');
  await assert.rejects(h.http.post('http://127.0.0.1:9999/v1/chat/completions', { body }), /LIVE_INFERENCE_BUDGET_EXHAUSTED/);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.budget.view(), { attempts: 2, totalTokens: 11, inFlight: 0, reservedTokens: 0, uncertain: 0, estimated: 0, boundExceeded: 0, recentUncertain: [], usageReporting: { 'my-router/model-x': 'reports' }, blocked: false, limits: { completions: 2, maxTokens: 4, totalTokens: 10 } });
  fs.rmSync(h.dir, { recursive: true, force: true });
});

test('missing usage is fail-closed for that request only (charged its upper bound, uncertain); a pre-generation refusal (401) is zero tokens', async () => {
  const missing = harness({ response: async () => ({ success: true, data: { id: 'no-usage' } }) });
  const body = { model: 'model-x', messages: [{ role: 'user', content: 'test' }] };
  const r = await missing.http.post('http://127.0.0.1:9999/v1/chat/completions', { body });
  assert.equal(r.success, true);
  assert.deepEqual([missing.budget.view().uncertain, missing.budget.view().totalTokens, missing.budget.view().blocked], [1, 4, false], 'charged the reserved upper bound');
  assert.equal(missing.budget.view().recentUncertain[0].status, 'UNKNOWN_USAGE');
  await missing.http.post('http://127.0.0.1:9999/v1/chat/completions', { body });
  assert.equal(missing.calls.length, 2, 'other requests keep running');
  const unauthorized = harness({ response: async () => ({ success: false, status: 401, data: { error: 'unauthorized' } }) });
  const refusedOnce = await unauthorized.http.post('http://127.0.0.1:9999/v1/chat/completions', { body });
  assert.deepEqual([refusedOnce.success, refusedOnce.status, unauthorized.calls.length], [false, 401, 1], 'no automatic retry');
  assert.equal(unauthorized.budget.view().blocked, false);
  const settled = fs.readFileSync(path.join(unauthorized.dir, 'usage.jsonl'), 'utf8').trim().split(String.fromCharCode(10)).map(JSON.parse).at(-1);
  assert.deepEqual([settled.status, settled.totalTokens], ['HTTP_401_REFUSED', 0]);
  await unauthorized.http.post('http://127.0.0.1:9999/v1/chat/completions', { body });
  assert.equal(unauthorized.calls.length, 2, 'the next explicit request is allowed (failover across keys relies on this)');
  fs.rmSync(missing.dir, { recursive: true, force: true }); fs.rmSync(unauthorized.dir, { recursive: true, force: true });
});

test('stream request records provider usage and preserves cancellation as unmetered stop', async () => {
  const h = harness();
  const body = { model: 'model-x', stream: true, messages: [{ role: 'user', content: 'test' }] };
  const stream = await h.http.stream('http://127.0.0.1:9999/v1/chat/completions', { body });
  const reader = stream.getReader(); while (!(await reader.read()).done) {}
  assert.equal(h.budget.view().totalTokens, 5); assert.equal(h.budget.view().blocked, false);
  const cancelled = harness({ chunks: ['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'] });
  const interrupted = await cancelled.http.stream('http://127.0.0.1:9999/v1/chat/completions', { body });
  const r = interrupted.getReader(); await r.read(); await r.cancel('owner cancellation');
  assert.deepEqual([cancelled.budget.view().blocked, cancelled.budget.view().uncertain, cancelled.budget.view().totalTokens], [false, 1, 4]);
  fs.rmSync(h.dir, { recursive: true, force: true }); fs.rmSync(cancelled.dir, { recursive: true, force: true });
});

test('reservation is durable before network; a missing receipt is charged and uncertain after restart, never replayed', async () => {
  const h = harness({ response: async () => {
    const rows = fs.readFileSync(path.join(h.dir, 'usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(rows.at(-1).event, 'RESERVED');
    throw Error('simulated-dispatch-uncertainty');
  } });
  await assert.rejects(h.http.post(h.state.baseUrl + '/chat/completions', { body: { model: h.state.model } }), /simulated/);
  const file = path.join(h.dir, 'usage.jsonl');
  const reservation = fs.readFileSync(file, 'utf8').split('\n')[0];
  fs.writeFileSync(file, reservation + '\n');
  let calls = 0;
  const http = { post: async () => { calls++; }, stream: async () => {} };
  const budget = createProviderBudget({ file, httpClient: http, turnContext: { getStore: () => null }, provider: () => h.state });
  assert.deepEqual([budget.view().attempts, budget.view().uncertain, budget.view().blocked], [1, 1, false]);
  await http.post(h.state.baseUrl + '/chat/completions', { body: { model: h.state.model } });
  assert.equal(calls, 1, 'nothing replayed; new requests are not blocked');
  fs.rmSync(h.dir, { recursive: true, force: true });
});

test('scoped budget rejects untrusted token bound; concurrent requests never exceed the completion cap', async () => {
  const h = harness(); h.state.limits = { completions: 2, maxTokens: 4, totalTokens: 10 };
  await assert.rejects(h.http.post(h.state.baseUrl + '/chat/completions', { inputTokenUpperBound: 0, body: { model: h.state.model } }), /INPUT_TOKEN_BOUND_REQUIRED/);
  assert.equal(h.calls.length, 0);
  delete h.state.limits;
  const results = await Promise.allSettled(Array.from({ length: 3 }, () => h.http.post(h.state.baseUrl + '/chat/completions', { body: { model: h.state.model } })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 2);
  assert.equal(h.calls.length, 2);
  fs.rmSync(h.dir, { recursive: true, force: true });
});

test('Core token upper bound reserves total before dispatch and settles conservatively', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-reservation-'));
  const state = { kind: 'live', id: 'my-router', model: 'model-x', baseUrl: 'http://localhost:9999/v1', executable: true, limits: { completions: 100, maxTokens: 4, totalTokens: 10 } };
  let calls = 0;
  const http = { async post() { calls++; return { success: true, data: { usage: { prompt_tokens: 4, completion_tokens: 3 } } }; }, async stream() {} };
  const args = { file: path.join(dir, 'usage.jsonl'), httpClient: http, turnContext: { getStore: () => null }, provider: () => state, inputTokenBound: () => 4 };
  const budget = createProviderBudget(args);
  const body = { model: state.model, max_tokens: 4 };
  assert.equal((await http.post(state.baseUrl + '/chat/completions', { body })).success, true);
  await assert.rejects(http.post(state.baseUrl + '/chat/completions', { body }), /BUDGET_EXHAUSTED/);
  assert.equal(calls, 1); assert.equal(budget.view().attempts, 1);
  const restored = createProviderBudget({ ...args, httpClient: { post: async () => { calls++; }, stream: async () => {} } });
  assert.equal(restored.view().totalTokens, 7); assert.equal(restored.view().attempts, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('partial usage stays charged and uncertain after restart', async () => {
  const h = harness({ response: async () => ({ success: true, data: { usage: { prompt_tokens: 3 } } }) });
  await h.http.post(h.state.baseUrl + '/chat/completions', { body: { model: h.state.model } });
  assert.equal(h.budget.view().uncertain, 1);
  const restored = createProviderBudget({ file: path.join(h.dir, 'usage.jsonl'), httpClient: { post: async () => {}, stream: async () => {} }, turnContext: {}, provider: () => h.state });
  assert.deepEqual([restored.view().blocked, restored.view().uncertain, restored.view().attempts, restored.view().totalTokens], [false, 1, 1, 4]);
  fs.rmSync(h.dir, { recursive: true, force: true });
});

for (const phase of ['before-network', 'after-network']) test('process exit at ' + phase + ' preserves unresolved reservation without replay', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-crash-budget-'));
  try {
    const file = path.join(dir, 'usage.jsonl'), marker = path.join(dir, 'network-called');
    const modulePath = require.resolve('../src/core-host/provider-budget.cjs');
    const script = `const fs=require('node:fs');const {createProviderBudget}=require(${JSON.stringify(modulePath)});const original=fs.fsyncSync;fs.fsyncSync=function(fd){original(fd);${phase === 'before-network' ? 'process.exit(71);' : ''}};const http={post:async()=>{fs.writeFileSync(${JSON.stringify(marker)},'called');process.exit(72)},stream:async()=>{}};createProviderBudget({file:${JSON.stringify(file)},httpClient:http,turnContext:{getStore:()=>null},provider:()=>({kind:'live',id:'my-router',model:'m',baseUrl:'http://localhost:9999/v1',executable:true})});http.post('http://localhost:9999/v1/chat/completions',{body:{model:'m'}});`;
    const child = require('node:child_process').spawnSync(process.execPath, ['-e', script], { timeout: 10000 });
    assert.equal(child.status, phase === 'before-network' ? 71 : 72);
    assert.equal(fs.existsSync(marker), phase === 'after-network');
    let calls = 0;
    const http = { post: async () => { calls++; }, stream: async () => {} };
    const budget = createProviderBudget({ file, httpClient: http, turnContext: {}, provider: () => ({ kind: 'live', executable: true }) });
    assert.deepEqual([budget.view().attempts, budget.view().uncertain, budget.view().blocked, calls], [1, 1, false, 0]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('byteInputBound uses the connection injected-token allowance (default 4096) and refuses remote image URLs', () => {
  const { byteInputBound } = require('../src/core-host/provider-budget.cjs');
  const body = { messages: [{ role: 'user', content: 'pong' }] };
  const base = byteInputBound(body, { injectedTokens: 0 });
  assert.equal(byteInputBound(body), base + 4096);
  assert.equal(byteInputBound(body, { injectedTokens: 10 }), base + 10);
  assert.equal(byteInputBound(body, { injectedTokens: -1 }), base + 4096);
  assert.equal(byteInputBound({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://x/y.png' } }] }] }), null);
});

test('parallel load: 20 concurrent calls run in parallel, reservations never exceed the shared budget', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-parallel-'));
  let active = 0, peak = 0, calls = 0;
  const http = { async post() { calls++; active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 30)); active--; return { success: true, data: { usage: { prompt_tokens: 3, completion_tokens: 2 } } }; }, async stream() {} };
  const state = { kind: 'live', id: 'c', model: 'm', baseUrl: 'http://127.0.0.1:9/v1', executable: true, limits: { completions: 1000, maxTokens: 4, totalTokens: 100 } };
  const budget = createProviderBudget({ file: path.join(dir, 'usage.jsonl'), httpClient: http, turnContext: { getStore: () => null }, provider: () => state, inputTokenBound: () => 6 });
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => http.post(state.baseUrl + '/chat/completions', { body: { model: 'm', max_tokens: 4 } })));
  const ok = results.filter(r => r.status === 'fulfilled').length;
  assert.equal(ok, 10, 'reserve 10 tokens each (6 input bound + 4 output) against 100');
  assert.ok(results.filter(r => r.status === 'rejected').every(r => /BUDGET_EXHAUSTED/.test(r.reason.message)));
  assert.equal(calls, 10); assert.ok(peak > 1, 'calls overlapped (no global lock): peak ' + peak);
  assert.deepEqual([budget.view().totalTokens, budget.view().inFlight, budget.view().reservedTokens], [50, 0, 0]);
  // Settled actuals free the unused reservation: the next requests fit again.
  assert.equal((await http.post(state.baseUrl + '/chat/completions', { body: { model: 'm', max_tokens: 4 } })).success, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('refusals: 400/401/403/404/413/422/429 are zero tokens; a 5xx reporting usage is recorded; a bare 5xx is uncertain', async () => {
  for (const [status, data, expect] of [[422, {}, ['HTTP_422_REFUSED', 0, 0]], [429, {}, ['HTTP_429_REFUSED', 0, 0]], [502, { usage: { prompt_tokens: 7, completion_tokens: 1 } }, ['HTTP_502_WITH_USAGE', 8, 0]], [500, { error: 'x' }, ['HTTP_500_UNCERTAIN', 4, 1]]]) {
    const h = harness({ response: async () => ({ success: false, status, data }) });
    await h.http.post(h.state.baseUrl + '/chat/completions', { body: { model: h.state.model } });
    const row = h.budget.ledger.at(-1);
    assert.deepEqual([row.status, h.budget.view().totalTokens, h.budget.view().uncertain], expect, String(status));
    fs.rmSync(h.dir, { recursive: true, force: true });
  }
});

test('a model that reports no usage is metered by a conservative estimate (input bound + output bytes), per request, never blocking', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-estimate-'));
  const state = { kind: 'live', id: 'r', model: 'quiet-model', baseUrl: 'http://127.0.0.1:9/v1', executable: true };
  const enc = new TextEncoder();
  const http = { async post() { return { success: true, data: { choices: [{ message: { content: 'five!' } }] } }; },
    async stream() { const nl = String.fromCharCode(10); return new ReadableStream({ start(c) { c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"ab"}}]}' + nl + nl + 'data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"f","arguments":"{}"}}]}}]}' + nl + nl)); c.close(); } }); } };
  const budget = createProviderBudget({ file: path.join(dir, 'usage.jsonl'), httpClient: http, turnContext: { getStore: () => null }, provider: () => state, inputTokenBound: () => 40 });
  await http.post(state.baseUrl + '/chat/completions', { body: { model: 'quiet-model', max_tokens: 100 } });
  const row = budget.ledger.at(-1);
  assert.deepEqual([row.status, row.estimated, row.promptTokens, row.completionTokens, row.usageReported], ['ESTIMATED', true, 40, 5, false]);
  const s = await http.stream(state.baseUrl + '/chat/completions', { body: { model: 'quiet-model', max_tokens: 100 } });
  const reader = s.getReader(); while (!(await reader.read()).done) {}
  assert.deepEqual([budget.ledger.at(-1).status, budget.ledger.at(-1).completionTokens], ['ESTIMATED', 5], 'stream: content + tool-call bytes');
  assert.deepEqual([budget.view().estimated, budget.view().uncertain, budget.view().blocked, budget.view().totalTokens], [2, 0, false, 90]);
  assert.deepEqual(budget.view().usageReporting, { 'r/quiet-model': 'missing' });
  const settled = fs.readFileSync(path.join(dir, 'usage.jsonl'), 'utf8').trim().split(String.fromCharCode(10)).map(JSON.parse).filter(r => r.event === 'SETTLED');
  assert.ok(settled.every(r => r.estimated === true));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a member route is billed to and limited by the routed target, not the selection', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-billed-'));
  const state = { kind: 'live', id: 'selected', model: 'sel-model', baseUrl: 'http://127.0.0.1:9/v1', executable: true, limits: { completions: 5, maxTokens: 8, totalTokens: 1000 }, billed: { id: 'member-conn', model: 'member-model' } };
  const http = { async post() { return { success: true, data: { usage: { prompt_tokens: 1, completion_tokens: 1 } } }; }, async stream() {} };
  const budget = createProviderBudget({ file: path.join(dir, 'usage.jsonl'), httpClient: http, turnContext: { getStore: () => null }, provider: () => state, inputTokenBound: () => 10 });
  await http.post(state.baseUrl + '/chat/completions', { body: { model: 'sel-model' } });
  assert.deepEqual([budget.ledger.at(-1).provider, budget.ledger.at(-1).model, budget.ledger.at(-1).outputLimit], ['member-conn', 'member-model', 8]);
  fs.rmSync(dir, { recursive: true, force: true });
});

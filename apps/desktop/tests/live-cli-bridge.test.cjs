'use strict';
// Live Core bridge contracts for the desktop CLI. Every test uses an in-process mock client;
// nothing here binds a port or talks to a real Core.
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { project } = require('../src/cli/core-catalog.cjs');
const { CommandEngine, parseServiceCommand } = require('../src/cli/commands.cjs');
const { dispatch, applyProvider, revokeProvider, providers } = require('../src/cli/subagents.cjs');
const { parseArguments, main } = require('../src/cli/main.cjs');
const COUNCIL = 'council-1798701654604', DELEGATE = 'delegate-1798701654604';

function liveClient(responses) {
  const calls = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-live-bridge-'));
  const client = {
    dataDirectory: dir,
    sessionDirectory: undefined,
    sessionId: 'c'.repeat(64),
    async r9(route, opts = {}) {
      calls.push({ route, ...opts });
      const r = responses.shift();
      if (r === undefined) throw Error('UNEXPECTED_MOCK_CALL: ' + route);
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return { dir, calls, client };
}

const providerData = (extra = {}) => ({ success: true, data: {
  active: '9router-local', model: 'old-model', executable: true, liveInference: true,
  presets: [{ id: '9router', label: '9router', baseUrl: 'http://127.0.0.1:20128/v1', keyRequired: false }],
  providers: [
    { id: '9router-local', label: '9router-local', kind: 'live', grantStatus: 'granted', authorizedModels: ['*'], baseUrl: 'http://127.0.0.1:20128/v1', configurationVersion: 1, hasKey: true },
    { id: '9router', label: '9router', kind: 'live', grantStatus: 'granted', authorizedModels: ['*'], baseUrl: 'http://127.0.0.1:20128/v1', configurationVersion: 1, hasKey: true },
  ],
  ...extra,
} });

test('live safety and skills projections keep counts only and strip addresses, hosts, paths, descriptions and secrets', () => {
  const safety = project('safety', { success: true, data: {
    autonomy: 'mandat', stopped: false, verdict: 'risky-exposed-ports-found',
    findings: [{ address: '10.1.2.3', port: 3389, exposed: true, risky: true }, { address: '10.1.2.4', port: 22, exposed: false, risky: false }],
    risk: { destructive: 4 }, reason: 'owner-secret', authorizations: { a: 1 },
  } });
  assert.deepEqual([safety.killSwitch, safety.autonomy, safety.verdict, safety.findingsCount, safety.riskyFindings, safety.toolRisk.destructive, safety.standingAuthorizations],
    ['RUNNING', 'mandat', 'risky-exposed-ports-found', 2, 1, 4, null]);
  const safetyText = JSON.stringify(safety);
  for (const leaked of ['10.1.2.3', '10.1.2.4', '3389', 'owner-secret']) assert.equal(safetyText.includes(leaked), false, leaked);

  const skills = project('skills', { success: true, data: {
    total: 4919,
    counts: { owner: 0, builtin: 0, local: 0, disk: 4919 },
    items: [
      { id: 'alpha', name: "'alpha'", source: 'disk', origin: 'disk', enabled: true, description: 'private description', path: 'C:\\Users\\owner\\skills\\alpha' },
      { id: 'beta', name: 'beta', source: 'bundled', enabled: false, tools: ['secret_tool'] },
    ],
  } });
  assert.deepEqual(skills.skills, [{ name: 'alpha', origin: 'disk', enabled: true }, { name: 'beta', origin: 'builtin', enabled: false }]);
  assert.deepEqual([skills.total, skills.shown, skills.truncated, skills.counts.disk], [4919, 2, true, 4919]);
  const skillsText = JSON.stringify(skills);
  for (const leaked of ['private description', 'C:\\\\Users', 'secret_tool']) assert.equal(skillsText.includes(leaked), false, leaked);
  assert.throws(() => project('safety', { success: true, data: {} }), /UNRECOGNIZED_CORE_CATALOG/);
});

test('live plan family is refused before any request or Owner prompt', async () => {
  for (const line of ['plan hello', 'revise PLAN 1 more', 'approve PLAN 1', 'execute PLAN 1', 'verify PLAN 1', 'revoke PLAN 1', 'cancel PLAN 1']) {
    const { calls, client } = liveClient([]);
    let asked = false;
    await assert.rejects(new CommandEngine(client).dispatch(parseServiceCommand(line), { confirmOwner: async () => { asked = true; return true; } }), /PLAN_COMMAND_UNAVAILABLE_ON_LIVE_CORE/);
    assert.equal(calls.length, 0, line);
    assert.equal(asked, false, line);
  }
});

test('live core status accepts the nested lifecycle state object', async () => {
  const { client, calls } = liveClient([{ ok: true, status: 200, body: { data: { corePort: 29623, lifecycle: 'READY', state: { state: 'READY', attempt: 0 }, outstanding: { activeTurns: 0 } } } }]);
  const result = await new CommandEngine(client).dispatch(parseServiceCommand('core status'));
  assert.equal(result.state.state, 'READY');
  assert.equal(result.lifecycle, 'READY');
  assert.equal(calls[0].route, '/api/r9/lifecycle');
});

test('live provider allow/rename/revoke are refused before the network; remove sends only id+provider', async () => {
  for (const line of ['provider allow 9router', 'provider rename 9router Home']) {
    const { calls, client } = liveClient([]);
    let asked = false;
    const r = await dispatch(client, parseServiceCommand(line), { confirmOwner: async () => { asked = true; return true; } });
    assert.equal(r.state, 'REJECTED');
    assert.match(r.error, /_UNAVAILABLE_ON_LIVE_CORE$/);
    assert.ok(r.hint);
    assert.equal(calls.length, 0);
    assert.equal(asked, false);
  }
  const revoke = liveClient([]);
  await assert.rejects(revokeProvider(revoke.client, '9router', { confirmOwner: async () => true }), /PROVIDER_REVOKE_UNAVAILABLE_ON_LIVE_CORE/);
  assert.equal(revoke.calls.length, 0);

  const declined = liveClient([{ ok: true, status: 200, body: providerData() }]);
  await assert.rejects(dispatch(declined.client, parseServiceCommand('provider remove 9router'), { confirmOwner: async () => false }), /OWNER_CONFIRMATION_CANCELLED/);
  assert.equal(declined.calls.length, 1);

  const removed = liveClient([{ ok: true, status: 200, body: providerData() }, { ok: true, status: 200, body: { data: { deleted: 1 } } }]);
  const r = await dispatch(removed.client, parseServiceCommand('provider remove 9router'), { confirmOwner: async () => true });
  assert.equal(r.state, 'REMOVED');
  assert.equal(r.deleted, 1);
  assert.deepEqual([removed.calls[1].route, removed.calls[1].method, removed.calls[1].role, removed.calls[1].body], ['/api/r9/provider/remove', 'POST', 'owner', { id: '9router', provider: '9router' }]);

  const zero = liveClient([{ ok: true, status: 200, body: providerData() }, { ok: true, status: 200, body: { data: { deleted: 0 } } }]);
  const z = await dispatch(zero.client, parseServiceCommand('provider remove 9router'), { confirmOwner: async () => true });
  assert.equal(z.state, 'REJECTED');
  assert.equal(z.error, 'PROVIDER_NOT_FOUND_IN_REGISTRY');
});

test('live provider use rejects an unknown connection before confirmation and selects a known one', async () => {
  const unknown = liveClient([{ ok: true, status: 200, body: providerData() }]);
  let asked = false;
  const u = await dispatch(unknown.client, parseServiceCommand('provider use nope'), { confirmOwner: async () => { asked = true; return true; } });
  assert.equal(u.state, 'REJECTED');
  assert.equal(u.error, 'UNKNOWN_PROVIDER');
  assert.ok(u.hint);
  assert.equal(asked, false);
  assert.deepEqual(unknown.calls.map(c => c.route), ['/api/r9/provider']);

  const declined = liveClient([{ ok: true, status: 200, body: providerData() }]);
  await assert.rejects(dispatch(declined.client, parseServiceCommand('provider use 9router'), { confirmOwner: async () => false }), /OWNER_CONFIRMATION_CANCELLED/);
  assert.equal(declined.calls.length, 1);

  const selected = liveClient([{ ok: true, status: 200, body: providerData() }, { ok: true, status: 200, body: { data: { ok: true, active: '9router', model: 'old-model' } } }]);
  const s = await dispatch(selected.client, parseServiceCommand('provider use 9router'), { confirmOwner: async () => true });
  assert.equal(s.state, 'SELECTED');
  assert.deepEqual([selected.calls[1].route, selected.calls[1].method, selected.calls[1].body], ['/api/r9/provider', 'POST', { provider: '9router' }]);

  const badModel = liveClient([{ ok: true, status: 200, body: providerData() }, { ok: true, status: 200, body: { data: { error: 'MODEL_INVALID' } } }]);
  const bm = await dispatch(badModel.client, parseServiceCommand('provider use 9router'), { confirmOwner: async () => true });
  assert.equal(bm.state, 'REJECTED');
  assert.equal(bm.error, 'MODEL_INVALID');
});

test('live subagent list projects only bounded run fields and refuses unknown states', async () => {
  const body = { success: true, data: { queued: 0, workers: ['werkudara'], runs: [
    { runId: COUNCIL, worker: 'pandawa', state: 'COMPLETED', provider: '9router-local', model: 'm', outputPreview: 'ok', attempts: 1,
      memberModels: [{ member: 'werkudara', name: 'Werkudara', model: 'm', provider: '9router-local' }],
      trigger: { kind: 'manual', source: 'control', triggered_at_ms: 1, interval_sec: 0 }, autonomous: false, createdAt: 1, updatedAt: 2, requestId: 'private-request' },
  ] } };
  const { client, calls } = liveClient([{ ok: true, status: 200, body }]);
  const r = await dispatch(client, parseServiceCommand('subagent list'), {});
  assert.equal(calls[0].route, '/api/r9/pandawa/runs');
  assert.equal(r.sessionScoped, false);
  assert.equal(r.includesSyncDelegates, false);
  assert.deepEqual(r.runs[0], { runId: COUNCIL, worker: 'pandawa', state: 'COMPLETED', cancelRequested: false, provider: '9router-local', model: 'm',
    outputPreview: 'ok', attempts: 1, members: [{ member: 'werkudara', name: 'Werkudara', model: 'm', provider: '9router-local' }], trigger: 'manual', autonomous: false, createdAt: 1, updatedAt: 2 });
  assert.equal(JSON.stringify(r).includes('private-request'), false);

  const forged = liveClient([{ ok: true, status: 200, body: { success: true, data: { runs: [{ runId: COUNCIL, state: 'VERIFIED_BY_AGENT' }] } } }]);
  await assert.rejects(dispatch(forged.client, parseServiceCommand('subagent list'), {}), /UNRECOGNIZED_SUBAGENT_READBACK/);
});

test('live subagent run routes delegate and council correctly and never writes a hold file', async () => {
  const declined = liveClient([]);
  await assert.rejects(dispatch(declined.client, parseServiceCommand('subagent run sadewa task'), { confirmOwner: async () => false }), /OWNER_CONFIRMATION_CANCELLED/);
  assert.equal(declined.calls.length, 0);

  const delegate = liveClient([{ ok: true, status: 200, body: { data: { id: DELEGATE, worker: 'sadewa', task: 'task', answer: 'done', at: 123, model: 'm', provider: '9router-local' } } }]);
  const d = await dispatch(delegate.client, parseServiceCommand('subagent run sadewa task'), { confirmOwner: async () => true });
  assert.equal(d.state, 'COMPLETED');
  assert.equal(d.sync, true);
  assert.equal(d.run.runId, DELEGATE);
  assert.equal(d.run.answer, 'done');
  assert.deepEqual([delegate.calls[0].route, delegate.calls[0].method, delegate.calls[0].role, delegate.calls[0].body], ['/api/r9/pandawa/discussions', 'POST', 'owner', { mode: 'delegate', worker: 'sadewa', task: 'task', role: 'owner' }]);
  assert.equal(fs.existsSync(path.join(delegate.dir, 'cli-subagent-intents')), false);

  const council = liveClient([{ ok: true, status: 202, body: { data: { discussionId: COUNCIL, id: COUNCIL, topic: 'debate topic', state: 'RUNNING', trigger: { kind: 'manual' } } } }]);
  const c = await dispatch(council.client, parseServiceCommand('subagent run council debate topic'), { confirmOwner: async () => true });
  assert.equal(c.state, 'ACCEPTED');
  assert.equal(c.run.runId, COUNCIL);
  assert.equal(council.calls[0].body.worker, 'council');
  assert.equal(fs.existsSync(path.join(council.dir, 'cli-subagent-intents')), false);

  const refused = liveClient([{ ok: false, status: 503, body: { error: 'PROVIDER_NOT_CONFIGURED' } }]);
  const f = await dispatch(refused.client, parseServiceCommand('subagent run sadewa task'), { confirmOwner: async () => true });
  assert.equal(f.state, 'REJECTED');
  assert.equal(f.error, 'PROVIDER_NOT_CONFIGURED');
  assert.equal(fs.existsSync(path.join(refused.dir, 'cli-subagent-intents')), false);

  const unreachable = liveClient([Error('SERVICE_RESPONSE_UNAVAILABLE')]);
  const u = await dispatch(unreachable.client, parseServiceCommand('subagent run sadewa task'), { confirmOwner: async () => true });
  assert.equal(u.state, 'OUTCOME_UNKNOWN');
  assert.equal(u.replay, 'never automatic');
  assert.equal(unreachable.calls.length, 1);
});

test('live subagent cancel and reconcile follow Core council semantics', async () => {
  const delegate = liveClient([]);
  const dc = await dispatch(delegate.client, parseServiceCommand('subagent cancel ' + DELEGATE), { confirmOwner: async () => true });
  assert.equal(dc.state, 'REJECTED');
  assert.equal(dc.error, 'DELEGATE_SYNC_NOT_CANCELLABLE');
  assert.equal(delegate.calls.length, 0);

  const declined = liveClient([]);
  await assert.rejects(dispatch(declined.client, parseServiceCommand('subagent cancel ' + COUNCIL), { confirmOwner: async () => false }), /OWNER_CONFIRMATION_CANCELLED/);
  assert.equal(declined.calls.length, 0);

  const cancelled = liveClient([{ ok: true, status: 200, body: { data: { id: COUNCIL, cancelRequested: true } } }]);
  const cr = await dispatch(cancelled.client, parseServiceCommand('subagent cancel ' + COUNCIL), { confirmOwner: async () => true });
  assert.equal(cr.state, 'CANCEL_REQUESTED');
  assert.equal(cr.cancelRequested, true);
  assert.deepEqual([cancelled.calls[0].route, cancelled.calls[0].method, cancelled.calls[0].role, cancelled.calls[0].body], ['/api/r9/pandawa/discussions/' + COUNCIL + '/cancel', 'POST', 'owner', { role: 'owner' }]);

  const notRunning = liveClient([{ ok: false, status: 409, body: { error: 'DISCUSSION_NOT_RUNNING' } }]);
  const nr = await dispatch(notRunning.client, parseServiceCommand('subagent cancel ' + COUNCIL), { confirmOwner: async () => true });
  assert.equal(nr.state, 'REJECTED');
  assert.equal(nr.error, 'DISCUSSION_NOT_RUNNING');

  const lost = liveClient([Error('SERVICE_RESPONSE_UNAVAILABLE')]);
  const l = await dispatch(lost.client, parseServiceCommand('subagent cancel ' + COUNCIL), { confirmOwner: async () => true });
  assert.equal(l.state, 'OUTCOME_UNKNOWN');
  assert.equal(l.replay, 'never automatic');

  const dr = await dispatch(liveClient([]).client, parseServiceCommand('subagent reconcile ' + DELEGATE), {});
  assert.equal(dr.state, 'NOT_TRACKED');

  const runsBody = { success: true, data: { runs: [{ runId: COUNCIL, state: 'RUNNING', worker: 'pandawa' }] } };
  const rec = liveClient([{ ok: true, status: 200, body: runsBody }]);
  const rr = await dispatch(rec.client, parseServiceCommand('subagent reconcile ' + COUNCIL), {});
  assert.equal(rr.state, 'RECONCILED');
  assert.equal(rr.run.runId, COUNCIL);

  const missing = liveClient([{ ok: true, status: 200, body: { success: true, data: { runs: [] } } }]);
  const mr = await dispatch(missing.client, parseServiceCommand('subagent reconcile ' + COUNCIL), {});
  assert.equal(mr.state, 'NOT_FOUND');
  assert.equal(mr.replay, 'never automatic');
});

test('live provider apply selects an existing model without probing and connects only with a new endpoint/key', async () => {
  // Model-only apply on an existing connected provider: GET provider, POST provider, GET readback.
  const selectOnly = liveClient([
    { ok: true, status: 200, body: providerData() },
    { ok: true, status: 200, body: { data: { ok: true, active: '9router', model: 'new-model' } } },
    { ok: true, status: 200, body: providerData({ model: 'new-model' }) },
  ]);
  const r = await applyProvider(selectOnly.client, { provider: '9router', model: 'new-model' }, { confirmOwner: async () => true });
  assert.equal(r.state, 'SELECTED');
  assert.deepEqual(selectOnly.calls.map(c => c.route), ['/api/r9/provider', '/api/r9/provider', '/api/r9/provider']);
  assert.equal(selectOnly.calls[1].method, 'POST');
  assert.deepEqual(selectOnly.calls[1].body, { provider: '9router', model: 'new-model' });
  assert.equal(selectOnly.calls.some(c => c.route === '/api/r9/connect'), false);
  assert.equal(selectOnly.calls.some(c => c.body && 'expectedVersion' in c.body), false);
  assert.equal(fs.existsSync(path.join(selectOnly.dir, 'provider-apply-receipt.json')), false);

  // New endpoint + key + model: POST connect (no expectedVersion, no remember), then select, then readback.
  const withConnect = liveClient([
    { ok: true, status: 200, body: providerData({ providers: [] }) },
    { ok: true, status: 200, body: { success: true, data: { ok: true, provider: 'my-router', models: 5 } } },
    { ok: true, status: 200, body: { data: { ok: true, active: 'my-router', model: 'm1' } } },
    { ok: true, status: 200, body: providerData({ active: 'my-router', model: 'm1', providers: [{ id: 'my-router', label: 'my-router', kind: 'live', grantStatus: 'granted', authorizedModels: ['*'], baseUrl: 'https://api.example.test/v1', configurationVersion: 1, hasKey: true }] }) },
  ]);
  const c = await applyProvider(withConnect.client, { provider: 'my-router', model: 'm1', baseUrl: 'https://api.example.test/v1', apiKey: 'synthetic-key' }, { confirmOwner: async () => true });
  assert.equal(c.state, 'SELECTED');
  assert.deepEqual(withConnect.calls[1].body, { provider: 'my-router', baseUrl: 'https://api.example.test/v1', model: 'm1', apiKey: 'synthetic-key' });
  assert.equal('expectedVersion' in withConnect.calls[1].body, false);
  assert.equal(JSON.stringify(c).includes('synthetic-key'), false);

  // A connect whose HTTP 200 body still reports ok:false is a rejection, never a selection.
  const probeFailed = liveClient([
    { ok: true, status: 200, body: providerData({ providers: [] }) },
    { ok: true, status: 200, body: { success: true, data: { ok: false, stage: 'test', error: 'PROVIDER_UNREACHABLE' } } },
  ]);
  const pf = await applyProvider(probeFailed.client, { provider: 'my-router', model: 'm1', baseUrl: 'https://api.example.test/v1', apiKey: 'synthetic-key' }, { confirmOwner: async () => true });
  assert.equal(pf.state, 'REJECTED');
  assert.equal(pf.error, 'PROVIDER_UNREACHABLE');
  assert.equal(pf.stage, 'test');
  assert.equal(probeFailed.calls.length, 2);

  // A model outside the provider's grant list is refused before any POST or Owner prompt.
  const unauthorized = liveClient([{ ok: true, status: 200, body: providerData({ providers: [{ id: '9router', label: '9router', kind: 'live', grantStatus: 'granted', authorizedModels: ['only-this'], baseUrl: null, configurationVersion: 1 }] }) }]);
  let asked = false;
  const un = await applyProvider(unauthorized.client, { provider: '9router', model: 'other' }, { confirmOwner: async () => { asked = true; return true; } });
  assert.equal(un.state, 'REJECTED');
  assert.equal(un.error, 'LIVE_MODEL_NOT_AUTHORIZED');
  assert.equal(asked, false);
  assert.equal(unauthorized.calls.length, 1);

  // Declined confirmation sends nothing after the initial provider read.
  const declined = liveClient([{ ok: true, status: 200, body: providerData() }]);
  await assert.rejects(applyProvider(declined.client, { provider: '9router', model: 'new-model' }, { confirmOwner: async () => false }), /OWNER_CONFIRMATION_CANCELLED/);
  assert.equal(declined.calls.length, 1);
});

test('live provider readback keeps the active label/row naming and never invents a duplicate row', async () => {
  const { client } = liveClient([{ ok: true, status: 200, body: providerData() }]);
  const s = await providers(client);
  assert.equal(s.active, '9router-local');
  assert.equal(s.providers.filter(p => p.id === '9router-local').length, 1);
  assert.equal(s.providers.length, 2);
});

test('live provider apply re-sends the unchanged endpoint when only a new key is stored', async () => {
  const c = liveClient([
    { ok: true, status: 200, body: providerData() },
    { ok: true, status: 200, body: { success: true, data: { ok: true, provider: '9router', models: 3 } } },
    { ok: true, status: 200, body: providerData() },
  ]);
  const r = await applyProvider(c.client, { provider: '9router', apiKey: 'synthetic-key' }, { confirmOwner: async () => true });
  assert.equal(r.state, 'CONNECTED');
  assert.deepEqual(c.calls.map(x => x.route), ['/api/r9/provider', '/api/r9/connect', '/api/r9/provider']);
  assert.deepEqual(c.calls[1].body, { provider: '9router', baseUrl: 'http://127.0.0.1:20128/v1', apiKey: 'synthetic-key' });
  // A model selection on the same connected provider does not probe /connect again.
  const selectOnly = liveClient([
    { ok: true, status: 200, body: providerData() },
    { ok: true, status: 200, body: { data: { ok: true, active: '9router', model: 'new-model' } } },
    { ok: true, status: 200, body: providerData({ model: 'new-model' }) },
  ]);
  const s = await applyProvider(selectOnly.client, { provider: '9router', model: 'new-model' }, { confirmOwner: async () => true });
  assert.equal(s.state, 'SELECTED');
  assert.equal(selectOnly.calls.some(x => x.route === '/api/r9/connect'), false);
});

test('Core read allowlists reject unknown routes and never route live traffic to /api/v1/console/skills', async () => {
  const { CoreReadClient } = require('../src/cli/core-read-client.cjs');
  const { ServiceClient } = require('../src/cli/service.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-live-routes-'));
  fs.writeFileSync(path.join(dir, 'core-tokens.json'), JSON.stringify({ console: 'synthetic-console', owner: 'synthetic-owner' }));
  const calls = [];
  const transport = async (url, opts) => { calls.push({ url, opts }); return new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const reader = new CoreReadClient({ dataDirectory: dir, transport });
  for (const route of ['/api/v1/console/skills', '/api/r9/provider', '/api/r6/state']) await assert.rejects(reader.request(route), /CORE_ROUTE_DENIED/);
  await assert.rejects(reader.request('/api/r9/skills', { method: 'POST', body: {} }), /CORE_ROUTE_DENIED/);
  const live = new ServiceClient({ dataDirectory: dir, transport });
  for (const [route, opts] of [
    ['/api/v1/console/skills', {}],
    ['/api/r6/state', {}],
    ['/api/r9/provider/model-grant', { method: 'POST', role: 'owner', body: { provider: 'x', model: '*' } }],
    ['/api/r9/provider', { method: 'POST', role: 'requester', body: {} }],
  ]) await assert.rejects(live.r9(route, opts), /SERVICE_ROUTE_DENIED|ROLE_DENIED/);
  assert.equal(calls.length, 0);
  const ok = await reader.request('/api/v1/console/safety');
  assert.equal(ok.ok, true);
  assert.equal(calls[0].url.endsWith('/api/v1/console/safety'), true);
  assert.equal(calls[0].opts.headers.authorization, 'Bearer synthetic-console');
  // Provider projection keeps only allowlisted fields (no apiKey/key/command/env/path).
  const { providers } = require('../src/cli/subagents.cjs');
  const { client: mock } = liveClient([{ ok: true, status: 200, body: { success: true, data: {
    active: 'p', model: 'm', executable: true, liveInference: true,
    providers: [{ id: 'p', label: 'P', kind: 'live', grantStatus: 'granted', authorizedModels: ['*'], hasKey: true, apiKey: 'synthetic-secret', key: 'synthetic-secret', env: { SECRET: 'synthetic-secret' }, baseUrl: 'https://example.test/v1', configurationVersion: 1 }],
    presets: [],
  } } }]);
  const projected = await providers(mock);
  assert.equal(JSON.stringify(projected).includes('synthetic-secret'), false);
  assert.equal(projected.providers[0].id, 'p');
});

test('--command bridges service commands while keeping strict flags and interactive-only commands', () => {
  const parsed = parseArguments(['--command', 'provider status']);
  assert.equal(parsed.command, 'provider');
  assert.deepEqual(parsed.serviceCommand, { action: 'provider', op: 'status', mutating: false });
  assert.deepEqual(parseArguments(['--command', 'subagent run council topic']).serviceCommand, { action: 'subagent', op: 'run', worker: 'council', task: 'topic', mutating: true });
  assert.equal(parseArguments(['--command', 'status']).command, 'status');
  assert.equal(parseArguments(['--command', 'status']).serviceCommand, undefined);
  for (const command of ['exit', 'reload', 'restart']) assert.throws(() => parseArguments(['--command', command]), /COMMAND_REQUIRES_INTERACTIVE_SESSION/);
  assert.throws(() => parseArguments(['--command', 'status --owner']));
  assert.throws(() => parseArguments(['--command', 'jobs extra']));
});

test('one-shot main prints JSON, refuses live plan commands and exits non-zero for Owner-gated refusals', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-live-oneshot-'));
  const prev = process.env.DAMAR_RUST_DATA_DIR;
  const logs = [], savedLog = console.log, savedCode = process.exitCode;
  process.env.DAMAR_RUST_DATA_DIR = dir;
  console.log = (...args) => logs.push(args.join(' '));
  try {
    await assert.rejects(main(['--command', 'plan hello']), /PLAN_COMMAND_UNAVAILABLE_ON_LIVE_CORE/);
    await main(['--command', 'provider allow 9router']);
    const result = JSON.parse(logs.join('\n'));
    assert.equal(result.state, 'REJECTED');
    assert.equal(result.error, 'PROVIDER_ALLOW_UNAVAILABLE_ON_LIVE_CORE');
    assert.equal(process.exitCode, 1);
  } finally {
    console.log = savedLog;
    process.exitCode = savedCode;
    if (prev === undefined) delete process.env.DAMAR_RUST_DATA_DIR; else process.env.DAMAR_RUST_DATA_DIR = prev;
  }
});

test('launcher forwards -Command/--command through RUN_DAMAR_CLI.ps1 and documents it in damar.cmd', () => {
  const root = path.resolve(__dirname, '..');
  const ps1 = fs.readFileSync(path.join(root, 'RUN_DAMAR_CLI.ps1'), 'utf8');
  const cmd = fs.readFileSync(path.join(root, 'damar.cmd'), 'utf8');
  assert.match(ps1, /\[string\]\$Command/);
  assert.match(ps1, /--command "/);
  assert.match(ps1, /Invalid command text/);
  assert.match(ps1, /if \(-not \$Command -and \$Verb\)/);
  assert.match(cmd, /-Command/);
});

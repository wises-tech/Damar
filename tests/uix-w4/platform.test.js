'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const ui = require('../../src/ui-platform');

test('W3 state binding preserves thinking, acting, verifying, and authority distinctions', () => {
  assert.equal(ui.bindVisualState({ presence: 'thinking' }).visualState, 'THINKING');
  assert.equal(ui.bindVisualState({ mission: { state: 'RUNNING' } }).visualState, 'ACTING');
  assert.equal(ui.bindVisualState({ verificationPending: true }).visualState, 'VERIFYING');
  assert.equal(ui.bindVisualState({ mission: { state: 'RUNNING' }, approval: { state: 'PENDING' } }).visualState, 'WAITING_FOR_AUTHORITY');
  assert.notEqual(ui.bindVisualState({ presence: 'thinking' }).visualState, 'ACTING');
});

test('W3 priority makes security and attention supersede processing and degraded completion', () => {
  assert.equal(ui.bindVisualState({ presence: 'thinking', securityAlert: true }).visualState, 'SECURITY_ALERT');
  assert.equal(ui.bindVisualState({ mission: { state: 'COMPLETED' }, degraded: true }).visualState, 'DEGRADED');
  assert.equal(ui.bindVisualState({ offline: true, mission: { state: 'COMPLETED' } }).visualState, 'OFFLINE');
});

test('entity deep links carry canonical identity only and support future project entities', () => {
  const ref = ui.entityRef('project', 'project-42', { context: { revision: 'main' }, sourceSurface: 'cli' });
  const link = ui.deepLink(ref, { surface: 'web_dashboard' });
  assert.equal(link.path, '/s/web_dashboard/entity/project/project-42');
  assert.equal(ui.parseDeepLink(link.path).entity_id, 'project-42');
  assert.equal(link.context.revision, 'main');
});

test('query cache deduplicates concurrent reads and preserves stale metadata', async () => {
  let now = 0; let calls = 0; const cache = new ui.QueryCache({ now: () => now, staleAfterMs: 10 });
  const loader = async () => { calls += 1; return { value: 1 }; };
  const [a, b] = await Promise.all([cache.fetch({ id: 'x' }, loader), cache.fetch({ id: 'x' }, loader)]);
  assert.equal(calls, 1); assert.deepEqual(a.data, b.data); now = 20; assert.equal(cache.get({ id: 'x' }).stale, true);
});

test('subscription ignores duplicate revisions and resyncs gaps', async () => {
  const events = []; const statuses = []; let snapshots = 0;
  async function snapshot() { snapshots += 1; return { revision: snapshots, data: { snapshot: snapshots } }; }
  async function* stream() { yield { revision: 1, data: 'duplicate' }; yield { gap: true, revision: 3 }; yield { revision: 4, data: 'fresh' }; }
  const manager = new ui.SubscriptionManager({ onUpdate: (v, meta) => events.push({ v, meta }), onStatus: (s) => statuses.push(s) });
  const close = manager.attach({ snapshot, stream }); await new Promise((resolve) => setTimeout(resolve, 10)); close();
  assert.equal(snapshots, 2); assert.equal(events.filter((e) => e.meta.source === 'stream').length, 1); assert.ok(statuses.includes('resync_required'));
});

test('density only controls inspection visibility and never authority', () => {
  assert.equal(ui.forensicMetadata({ canonicalId: 'm1' }, 'NORMAL').canonicalId, undefined);
  assert.equal(ui.forensicMetadata({ canonicalId: 'm1' }, 'FORENSIC').canonicalId, 'm1');
  assert.deepEqual(ui.gate('FUTURE_CAPABILITY_DEPENDENT', { enabled: true }).enabled, false);
});

test('status primitives are not color-only and command client preserves command taxonomy', async () => {
  const status = ui.StateIndicator({ state: 'UNKNOWN', label: 'Unknown', icon: '?' }); assert.equal(status.props.redundantCue, true); assert.equal(status.props.text, '? Unknown');
  const calls = []; const command = new ui.CommandClient({ request: async (path, options) => { calls.push({ path, options }); return { ok: true }; } });
  await command.decideApproval({ approvalId: 'a1', decision: 'APPROVE' }); assert.equal(calls[0].options.body.kind, 'APPROVAL_DECISION');
});

test('gateway concepts and terminal truth remain separate/current-partial', () => {
  assert.notEqual(ui.entityRef('model_gateway', 'g1').entity_type, ui.entityRef('agent_gateway', 'g1').entity_type);
  const route = require('../../data/uix-w4-routes.json').routes.find((r) => r.route_id === 'terminal.future'); assert.equal(route.current_future_classification, 'CURRENT_PARTIAL'); assert.notEqual(route.implementation_state, 'implemented');
});

'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { project, voiceStatusRecord } = require('../../src/presence-ui/projection');
const { bindVisualState } = require('../../src/ui-platform/stateBinding');
const ready = data => ({ status: 'ready', freshness: 'LIVE', data });
test('source priority is exactly the frozen W4 binding', () => {
  for (const source of [{ securityAlert: true, approval: { state: 'PENDING' } }, { verificationPending: true, mission: { state: 'RUNNING' } }, { presence: 'thinking' }, { listening: true }, { presence: 'dormant' }]) assert.deepEqual(project(ready(source)).binding, bindVisualState(source));
});
test('unknown or stale snapshots cannot retain a healthy mission projection', () => {
  const source = { mission: { state: 'COMPLETED' }, progress: 1 };
  assert.equal(project({ status: 'unknown', freshness: 'UNKNOWN', data: source }).binding.visualState, 'UNKNOWN');
  assert.equal(project({ status: 'ready', freshness: 'STALE', data: source }).binding.visualState, 'DEGRADED');
  assert.equal(project({ status: 'unknown', freshness: 'UNKNOWN', data: source }).mission, null);
});
test('completion respects verification uncertainty and progress is source-only', () => {
  const view = project(ready({ mission: { state: 'COMPLETED' }, verificationRequired: true, verificationResult: 'UNCERTAIN' }));
  assert.notEqual(view.binding.visualState, 'COMPLETED'); assert.equal(view.binding.progress, null);
  for (const progress of [-1, 1.1, '0.5', NaN]) assert.equal(project(ready({ progress })).binding.progress, null);
  assert.equal(project(ready({ progress: .4 })).binding.progress, .4);
});
test('source-backed voice thinking differs from pending HTTP or unavailable voice', () => {
  const payload = (state, running) => ready({ success: true, data: { runtime: { state, running } } });
  assert.equal(project(voiceStatusRecord(payload('thinking', true))).binding.visualState, 'THINKING');
  assert.equal(project(voiceStatusRecord(payload('listening', true))).binding.visualState, 'LISTENING');
  assert.equal(project(voiceStatusRecord(payload('unexpected-private-value', true))).voice.state, 'UNKNOWN');
  for (const state of ['IDLE', 'SPEAKING', 'UNAVAILABLE']) {
    const view = project(voiceStatusRecord(payload(state, false))); assert.equal(view.binding.visualState, 'UNKNOWN'); assert.equal(view.voice.available, false);
  }
  assert.equal(project({ status: 'loading', freshness: 'UNKNOWN' }).binding.visualState, 'UNKNOWN');
});
test('sensitive projection strips transcript and mission details before rendering', () => {
  const source = { privacy_sensitivity: 'SENSITIVE', messages: [{ role: 'user', content: 'private' }], mission: { title: 'private', activity: 'private' }, approval: { effect: 'private', state: 'PENDING' } };
  const redacted = project(ready(source)); assert.equal(JSON.stringify(redacted).includes('private'), false); assert.deepEqual(redacted.messages, []);
  assert.equal(project(ready(source), { revealed: true }).messages[0].content, 'private');
});
test('notification projection consumes canonical target policy and sensitivity', () => {
  const notifications = [{ notification_id: 'n1', target_surfaces: ['web_dashboard'], summary: 'excluded' }, { notification_id: 'n2', target_surfaces: ['idle_presence'], privacy_sensitivity: 'SENSITIVE', summary: 'private' }];
  const view = project(ready({ notifications })); assert.equal(view.notifications.length, 1); assert.equal(view.notifications[0].notificationId, 'n2'); assert.equal(view.notifications[0].summary, 'Sensitive notification');
});
test('unknown fields including secret values never enter a Presence projection', () => {
  const view = project(ready({ vault: { raw: 'DO_NOT_RENDER' }, messages: [{ role: 'system', content: 'DO_NOT_RENDER' }], voice: { available: true, secret: 'DO_NOT_RENDER' } }));
  assert.equal(JSON.stringify(view).includes('DO_NOT_RENDER'), false);
});
test('reduced motion preserves state, labels and progress meaning', () => {
  const source = ready({ approval: { state: 'PENDING' } });
  const moving = project(source), reduced = project(source, { reducedMotion: true });
  assert.deepEqual(reduced.binding, moving.binding); assert.equal(reduced.motion.mode, 'static_semantic_fallback');
});

'use strict';
// Fase 3b/3a: presence projection - per-session pills from Core session
// state + now-playing media. The pills' source is the Core session
// registry (cli-sessions summaries polled by core-presence), never
// surface-local state: CLI and headless work must reflect identically.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { project, projectSessionPills, projectMedia } = require('../src/presence/projection.cjs');

const SESSION = { sessionId: 'a'.repeat(64), title: 'Fix the parser', cwd: 'C:/secret/path', createdAt: 100, updatedAt: 500,
  provider: 'x', model: 'model-1', messages: 3, closed: false, attached: true,
  openOperations: [{ operationId: 'o1' }], activeSubagentRuns: 2 };

test('session pills are allowlisted: no session id, no cwd, no message text', () => {
  const [pill] = projectSessionPills([SESSION]);
  assert.deepEqual(Object.keys(pill).sort(), ['activeSubagentRuns', 'label', 'model', 'openOperations', 'state', 'updatedAt']);
  assert.equal(pill.label, 'Fix the parser');
  assert.equal(pill.state, 'WORKING'); // open operation + active subagents
  assert.equal(pill.openOperations, 1);
  assert.equal(pill.activeSubagentRuns, 2);
  assert.ok(!JSON.stringify(pill).includes('a'.repeat(64)));
  assert.ok(!JSON.stringify(pill).includes('secret'));
});

test('pill states: closed, attached, idle; open sessions sort before closed', () => {
  const pills = projectSessionPills([
    { ...SESSION, closed: true, closedAt: 900, updatedAt: 900 },
    { ...SESSION, openOperations: [], activeSubagentRuns: 0, updatedAt: 100 },
    { ...SESSION, openOperations: [], activeSubagentRuns: 0, attached: false, updatedAt: 50 },
  ]);
  assert.deepEqual(pills.map(p => p.state), ['ATTACHED', 'IDLE', 'CLOSED']);
});

test('counts-only privacy strips the session title', () => {
  const [pill] = projectSessionPills([SESSION], 'counts-only');
  assert.equal(pill.label, 'CLI session');
});

test('media projection: unavailable stays null, live media is trimmed', () => {
  assert.equal(projectMedia(null), null);
  assert.equal(projectMedia({ available: false, reason: 'NO_SESSION' }), null);
  const m = projectMedia({ available: true, title: 'T', artist: 'A', sourceApp: 'Spotify.exe', status: 'Playing' });
  assert.deepEqual(m, { title: 'T', artist: 'A', sourceApp: 'Spotify.exe', status: 'Playing', playing: true, positionSec: 0, durationSec: 0, artwork: '' });
  const m2 = projectMedia({ available: true, title: 'T2', artist: 'A', sourceApp: 'Spotify.exe', status: 'Paused', positionSec: 12.5, durationSec: 200, artwork: 'data:image/png;base64,x', secret: 'no' });
  assert.equal(m2.positionSec, 12.5); assert.equal(m2.durationSec, 200);
  assert.equal(m2.artwork, 'data:image/png;base64,x'); assert.equal('secret' in m2, false);
});

test('project() carries sessionPills + media from Core state', () => {
  const core = { reachable: true, asOf: 'now', lifecycle: { state: { state: 'READY' }, outstanding: {} },
    sessions: [SESSION], runs: [], activity: [], media: { available: true, title: 'T', artist: 'A', sourceApp: 'S', status: 'Paused' } };
  const out = project(core);
  assert.equal(out.presence.sessionPills.length, 1);
  assert.equal(out.presence.media.playing, false);
  assert.equal(out.presence.activity.sessions, 1); // count projection unchanged
});

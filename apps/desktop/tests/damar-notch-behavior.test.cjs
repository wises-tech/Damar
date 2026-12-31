'use strict';
// Damar Notch behavior engine: pure signal -> decision tests.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const DamarNotchBehavior = require(path.join(__dirname, '../src/presence/renderer/damar-notch-behavior.js'));
const decide = DamarNotchBehavior.decideBehavior;
const BASE = { alertActive: false, pendingApprovals: 0, recentFailure: false, recentCompletion: false, missionActive: false, mediaPlaying: false, matadewaMode: false, pc: null };

test('idle default: pulih, no costume, no gesture', () => {
  const d = decide({ ...BASE }, null, 1000);
  assert.equal(d.emote, 'pulih'); assert.equal(d.costume, null); assert.equal(d.changed, true);
});

test('alert preempts everything and points', () => {
  const d = decide({ ...BASE, alertActive: true, missionActive: true, pc: { category: 'code', idleMs: 0 } }, { emote: 'berpikir', costume: 'hacker', since: 999 }, 1000);
  assert.equal(d.emote, 'siaga'); assert.equal(d.gesture, 'point'); assert.equal(d.changed, true);
});

test('mata-dewa alert wears the signature costume', () => {
  const d = decide({ ...BASE, alertActive: true, matadewaMode: true }, null, 0);
  assert.equal(d.costume, 'matadewa');
});

test('pending approval: siaga + point, no costume', () => {
  const d = decide({ ...BASE, pendingApprovals: 2 }, null, 0);
  assert.equal(d.emote, 'siaga'); assert.equal(d.gesture, 'point'); assert.equal(d.costume, null);
});

test('failure -> pulih; completion -> senang + celebrate + wave', () => {
  assert.equal(decide({ ...BASE, recentFailure: true }, null, 0).emote, 'pulih');
  const c = decide({ ...BASE, recentCompletion: true }, null, 0);
  assert.equal(c.emote, 'senang'); assert.equal(c.celebrate, true); assert.equal(c.gesture, 'wave');
});

test('mission active: berpikir + chef costume, whatever the pc class (Owner assignment)', () => {
  const d = decide({ ...BASE, missionActive: true, pc: { category: 'code', idleMs: 0 } }, null, 0);
  assert.equal(d.emote, 'berpikir'); assert.equal(d.costume, 'chef');
  assert.equal(decide({ ...BASE, missionActive: true }, null, 0).costume, 'chef');
});

test('pc context classes map to costumes; media does not change the face (Owner decision)', () => {
  assert.equal(decide({ ...BASE, pc: { category: 'design', idleMs: 0 } }, null, 0).costume, 'artist');
  assert.equal(decide({ ...BASE, pc: { category: 'engineering', idleMs: 0 } }, null, 0).costume, 'engineer');
  assert.equal(decide({ ...BASE, pc: { category: 'security', idleMs: 0 } }, null, 0).costume, 'hacker');
  assert.equal(decide({ ...BASE, pc: { category: 'search', idleMs: 0 } }, null, 0).costume, 'detective');
  assert.equal(decide({ ...BASE, pc: { category: 'code', idleMs: 0 } }, null, 0).costume, null);
  assert.equal(decide({ ...BASE, pc: { category: 'other', idleMs: 0 } }, null, 0).costume, null);
  assert.equal(decide({ ...BASE, pc: { category: 'media', idleMs: 0 } }, null, 0).emote, 'pulih', 'media no longer changes the face');
});

test('searching: detective costume, beats chef and pc rest; matadewa beats searching (Owner assignments)', () => {
  assert.equal(decide({ ...BASE, searching: true }, null, 0).costume, 'detective');
  assert.equal(decide({ ...BASE, searching: true, missionActive: true }, null, 0).costume, 'detective');
  assert.equal(decide({ ...BASE, searching: true, pc: { category: 'other', idleMs: 999999 } }, null, 0).costume, 'detective');
  assert.equal(decide({ ...BASE, searching: true, matadewaMode: true }, null, 0).costume, 'matadewa');
});

test('mission beats pc rest: chef while Damar works, even when the pc is idle', () => {
  const d = decide({ ...BASE, missionActive: true, pc: { category: 'other', idleMs: 999999 } }, null, 0);
  assert.equal(d.costume, 'chef'); assert.equal(d.emote, 'berpikir');
});

test('long pc idle -> pulih (resting), matadewa mode -> signature costume', () => {
  assert.equal(decide({ ...BASE, pc: { category: 'other', idleMs: 999999 } }, null, 0).emote, 'pulih');
  assert.equal(decide({ ...BASE, matadewaMode: true }, null, 0).costume, 'matadewa');
});

test('dwell: calm change inside 2.5 s is held; urgent preempts dwell', () => {
  const prev = { emote: 'senang', costume: null, gesture: null, since: 1000, kind: 'context' };
  const held = decide({ ...BASE, missionActive: true }, prev, 2000);
  assert.equal(held.changed, false); assert.equal(held.emote, 'senang');
  const urg = decide({ ...BASE, alertActive: true }, prev, 2000);
  assert.equal(urg.changed, true); assert.equal(urg.emote, 'siaga');
  const after = decide({ ...BASE, missionActive: true }, prev, 4000);
  assert.equal(after.changed, true); assert.equal(after.emote, 'berpikir');
});

test('unchanged decision reports changed:false', () => {
  const prev = { emote: 'pulih', costume: null, gesture: null, since: 0, kind: 'context' };
  assert.equal(decide({ ...BASE }, prev, 10000).changed, false);
});

test('speaking: talk channel runs parallel to mission, below alert/approval', () => {
  const m = decide({ ...BASE, missionActive: true, speaking: true }, null, 0);
  assert.equal(m.emote, 'berpikir'); assert.equal(m.talk, true);
  assert.equal(decide({ ...BASE, speaking: true }, null, 0).talk, true);
  assert.equal(decide({ ...BASE, speaking: true, alertActive: true }, null, 0).talk, false);
  assert.equal(decide({ ...BASE, speaking: true, pendingApprovals: 1 }, null, 0).talk, false);
  assert.equal(decide({ ...BASE }, null, 0).talk, false);
});

test('speaking: talk is fresh even when the visual decision is dwell-held', () => {
  const prev = { emote: 'senang', costume: null, gesture: null, since: 1000, kind: 'context' };
  const held = decide({ ...BASE, missionActive: true, speaking: true }, prev, 2000);
  assert.equal(held.changed, false); assert.equal(held.emote, 'senang');
  assert.equal(held.talk, true);
});

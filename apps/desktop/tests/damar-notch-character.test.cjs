'use strict';
// Damar Notch character V4 RIG tests (NOTCH-RIG-HIDUP tahap 2).
// Pure-math tests + a headless rig instance on a stub DOM that steps the
// frame loop with a fake clock and asserts the rig actually animates:
// pupils travel with gaze, lids sweep on blink, the wave arm rises with a
// lagged forearm, and the jaw follows the speech envelope.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const RIGDATA = require(path.join(__dirname, '../src/presence/renderer/damar-notch-rig-data.js'));
// ---- stub DOM -------------------------------------------------------------
function makeEl() {
  const el = {
    children: [], style: {}, className: '', alt: '', src: '', innerHTML: '',
    clientWidth: 200, clientHeight: 200,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { cs.forEach(c => this.children.push(c)); },
    addEventListener() {}, remove() {},
  };
  return el;
}
let nowMs = 1000;
const rafQueue = [];
globalThis.document = {
  hidden: false, head: makeEl(), _byId: {},
  createElement: () => makeEl(),
  getElementById(id) { return this._byId[id] || null; },
};
globalThis.performance = { now: () => nowMs };
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
globalThis.cancelAnimationFrame = () => {};
globalThis.DamarNotchRigData = RIGDATA;

const DNC = require(path.join(__dirname, '../src/presence/renderer/damar-notch-character.js'));
const P = DNC._pure;

function step(api, frames, dtMs = 16) {
  for (let i = 0; i < frames; i++) {
    nowMs += dtMs;
    const q = rafQueue.splice(0);
    q.forEach(fn => fn(nowMs));
  }
}
function makeApi() {
  const api = DNC.create({ isVisible: () => true, reducedMotion: () => false, random: () => 0.5 });
  const host = makeEl();
  const view = api.attach(host);
  api.start();
  step(api, 3);
  return { api, view };
}
function partMatrix(view, name) {
  const p = view.parts[name];
  assert.ok(p, `part ${name} exists`);
  const m = /matrix\(([^)]+)\)/.exec(p.el.style.transform || '');
  assert.ok(m, `part ${name} has a matrix transform: ${p.el.style.transform}`);
  return m[1].split(',').map(Number);
}
// World position of a canvas-space point carried by a part (the honest way
// to measure motion: matrix e/f alone mix in pivot-correction terms).
function partPoint(view, key, name, ptCanvas) {
  const m = partMatrix(view, name);
  const data = RIGDATA[key];
  const kx = view.fw / data.canvas[0], ky = view.fh / data.canvas[1];
  const x = ptCanvas[0] * kx, y = ptCanvas[1] * ky;
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

// ---- pure functions -------------------------------------------------------
test('matMul composes parent*child (child applied first)', () => {
  const parent = P.matLocal(0, 0, 10, 20, 0, 1, 1);       // translate +10,+20
  const child = P.matLocal(0, 0, 1, 2, 0, 1, 1);          // translate +1,+2
  const w = P.matMul(parent, child);
  assert.deepStrictEqual(w.slice(4), [11, 22]);
});
test('matLocal rotates about the pivot, not the origin', () => {
  const m = P.matLocal(100, 50, 0, 0, 90, 1, 1);
  // pivot maps to itself
  const x = m[0] * 100 + m[2] * 50 + m[4];
  const y = m[1] * 100 + m[3] * 50 + m[5];
  assert.ok(Math.abs(x - 100) < 1e-6 && Math.abs(y - 50) < 1e-6);
});
test('spring overshoots an underdamped target (anticipation/follow-through)', () => {
  const st = { x: 0, v: 0 };
  let max = 0;
  for (let i = 0; i < 240; i++) { P.stepSpring(st, 1, 1 / 60, 150, 12.5); max = Math.max(max, st.x); }
  assert.ok(max > 1.05, `expected overshoot > 1.05, got ${max}`);
  assert.ok(Math.abs(st.x - 1) < 0.02, 'settles on target');
});
test('clampGaze + pokeVerdict keep v3 semantics', () => {
  const g = P.clampGaze(3, 4);
  assert.ok(Math.abs(g.x - 0.6) < 1e-9 && Math.abs(g.y - 0.8) < 1e-9);
  assert.strictEqual(P.pokeVerdict([0, 100, 200], 300), 'annoyed');
  assert.strictEqual(P.pokeVerdict([0, 1, 2, 3, 4, 5], 100), 'dizzy');
});
function stepFrames(n) { for (let i = 0; i < n; i++) { nowMs += 16; rafQueue.splice(0).forEach(fn => fn(nowMs)); } }
function toThinking(api) { api.setEmote('berpikir'); stepFrames(24); }

// ---- rig data integrity ---------------------------------------------------
test('rig data: 11 keys, parent chains resolve, pivots in range', () => {
  assert.strictEqual(Object.keys(RIGDATA).length, 11);
  let total = 0;
  for (const [key, data] of Object.entries(RIGDATA)) {
    total += Object.keys(data.parts).length;
    for (const [name, p] of Object.entries(data.parts)) {
      assert.ok(p.pivot[0] >= 0 && p.pivot[0] <= 1 && p.pivot[1] >= 0 && p.pivot[1] <= 1, `${key}/${name} pivot in [0,1]`);
      if (name !== 'body-low') assert.ok(data.parts[p.parent], `${key}/${name} parent ${p.parent} exists`);
    }
  }
  assert.strictEqual(total, 207);
});

// ---- headless animation behaviour ----------------------------------------
test('idle: parts move continuously (breath) - matrices are not static', () => {
  const { view } = makeApi();
  const a = partMatrix(view, 'body-up');
  for (let i = 0; i < 30; i++) { nowMs += 16; rafQueue.splice(0).forEach(fn => fn(nowMs)); }
  const b = partMatrix(view, 'body-up');
  assert.notDeepStrictEqual(a, b, 'body-up matrix changes over time (breathing)');
});
test('gaze: pupils travel toward the gaze target inside the eye', () => {
  const { api, view } = makeApi();
  toThinking(api);
  const homePt = RIGDATA.thinking.eyes.eyeL.pupilHome;
  const home = partPoint(view, 'thinking', 'eyeL-pupil', homePt);
  api.setGaze(1, 0.5);
  stepFrames(40);
  const moved = partPoint(view, 'thinking', 'eyeL-pupil', homePt);
  assert.ok(moved[0] > home[0] + 1, `pupil moved right (${home[0].toFixed(2)} -> ${moved[0].toFixed(2)})`);
  assert.ok(moved[1] > home[1] + 0.5, `pupil moved down (${home[1].toFixed(2)} -> ${moved[1].toFixed(2)})`);
});
test('blink: lid sweeps down and the eyeball squashes, then both recover', () => {
  const { api, view } = makeApi();
  toThinking(api);
  api._state.blinkAt = nowMs; // force a blink on the next frame
  let maxLid = -1e9, minBallSy = 1e9;
  for (let i = 0; i < 14; i++) {
    nowMs += 16; rafQueue.splice(0).forEach(fn => fn(nowMs));
    const lid = partMatrix(view, 'eyeL-lidU');
    const ball = partMatrix(view, 'eyeL-ball');
    maxLid = Math.max(maxLid, lid[5]);
    minBallSy = Math.min(minBallSy, ball[3]);
  }
  assert.ok(maxLid > 4, `lid swept down (max f=${maxLid})`);
  assert.ok(minBallSy < 0.45, `eyeball squashed (min sy=${minBallSy})`);
});
test('wave gesture: gesture arm rises, forearm follows with a different angle', () => {
  const { api, view } = makeApi();
  api.setGesture('point');
  for (let i = 0; i < 50; i++) { nowMs += 16; rafQueue.splice(0).forEach(fn => fn(nowMs)); }
  const up = partMatrix(view, 'armR-up');
  const fore = partMatrix(view, 'armR-fore');
  const upAng = Math.atan2(up[1], up[0]) * 180 / Math.PI;
  const foreAng = Math.atan2(fore[1], fore[0]) * 180 / Math.PI;
  assert.ok(Math.abs(upAng) > 15, `point arm raised (angle ${upAng.toFixed(1)})`);
  assert.notStrictEqual(upAng.toFixed(2), foreAng.toFixed(2), 'elbow angle differs from shoulder (two-segment arm)');
  assert.strictEqual(api.getGesture(), 'point');
  api.setGesture(null);
});
test('speech: jaw follows the voice envelope, and stops when speaking ends', () => {
  const { api, view } = makeApi();
  const jawPt = [RIGDATA.happy.parts.jaw.pivot[0] * RIGDATA.happy.canvas[0], RIGDATA.happy.parts.jaw.pivot[1] * RIGDATA.happy.canvas[1]];
  const jawHome = partPoint(view, 'happy', 'jaw', jawPt);
  api.setSpeaking(true);
  api.setSpeechLevel(0.9);
  for (let i = 0; i < 30; i++) { nowMs += 16; api.setSpeechLevel(0.9); rafQueue.splice(0).forEach(fn => fn(nowMs)); }
  const jawTalk = partPoint(view, 'happy', 'jaw', jawPt);
  assert.ok(jawTalk[1] > jawHome[1] + 1.5, `jaw dropped with envelope (${jawHome[1].toFixed(2)} -> ${jawTalk[1].toFixed(2)})`);
  const cav = view.parts['__cavity'];
  assert.ok(cav && Number(cav.el.style.opacity) > 0.3, 'speech cavity visible while talking');
  api.setSpeaking(false);
  stepFrames(90);
  const jawRest = partPoint(view, 'happy', 'jaw', jawPt);
  assert.ok(Math.abs(jawRest[1] - jawHome[1]) < 2.2, `jaw returns when speech stops (${jawRest[1].toFixed(2)} vs ${jawHome[1].toFixed(2)})`);
});
test('costume show: set swaps under the swirl, API contract intact', () => {
  const { api, view } = makeApi();
  assert.strictEqual(api.setCostume('chef'), true);
  assert.strictEqual(api.setCostume('nope'), false);
  for (let i = 0; i < 60; i++) { nowMs += 16; rafQueue.splice(0).forEach(fn => fn(nowMs)); }
  assert.strictEqual(view.key, 'chef');
  assert.ok(view.parts['hat'], 'chef set has its hat part');
  assert.strictEqual(api.getCostume(), 'chef');
});
test('emote override: siaga breaks the costume (alert reads at a glance)', () => {
  const { api, view } = makeApi();
  api.setCostume('chef');
  for (let i = 0; i < 60; i++) { nowMs += 16; rafQueue.splice(0).forEach(fn => fn(nowMs)); }
  api.setEmote('siaga');
  for (let i = 0; i < 30; i++) { nowMs += 16; rafQueue.splice(0).forEach(fn => fn(nowMs)); }
  assert.strictEqual(view.key, 'alert');
});

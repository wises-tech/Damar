'use strict';
// Fase 5 fix: reflex replay died at step 0 because recorded window
// targets carry the record session's pid. remapWindowTargets re-resolves
// pid/hwnd from a fresh window list by exact title; unmatched steps are
// left untouched and fail honestly.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { remapWindowTargets, replayProcedure } = require('../src/core-host/cu-procedures.cjs');

const STEPS = [
  { tool: 'computer_use_act', args: { title: 'App - Doc', pid: 111, action: 'type', text: 'halo' } },
  { tool: 'computer_use_act', args: { title: 'App - Doc', pid: 111, action: 'hotkey', vk: 83 } },
  { tool: 'computer_use_observe', args: { target: 'screen' } },
];

test('remap rewrites pid for matching titles only', () => {
  const out = remapWindowTargets(STEPS, [{ title: 'App - Doc', pid: 222, hwnd: 9001 }, { title: 'Other', pid: 5 }]);
  assert.equal(out[0].args.pid, 222);
  assert.equal(out[1].args.pid, 222);
  assert.equal(out[0].args.text, 'halo'); // other args untouched
  assert.deepEqual(out[2], STEPS[2]); // no title -> untouched
});

test('unmatched title keeps the recorded pid (fails honestly, no guessing)', () => {
  const out = remapWindowTargets(STEPS, [{ title: 'Something Else', pid: 9 }]);
  assert.equal(out[0].args.pid, 111);
});

test('replay with remapping reaches the runner with the current pid', async () => {
  const seen = [];
  const runTool = async (tool, args) => { seen.push(args.pid); return { ok: true }; };
  const proc = { steps: STEPS.slice(0, 1) };
  const r = await replayProcedure(proc, {}, runTool, { windows: [{ title: 'App - Doc', pid: 222 }] });
  assert.equal(r.ok, true);
  assert.deepEqual(seen, [222]);
});

test('replay without remapping reproduces the step-0 failure mode', async () => {
  const runTool = async (tool, args) => (args.pid === 222 ? { ok: true } : { ok: false, error: 'WINDOW_NOT_FOUND' });
  const proc = { steps: STEPS.slice(0, 1) };
  const r = await replayProcedure(proc, {}, runTool);
  assert.equal(r.ok, false);
  assert.equal(r.failedStep, 0);
});

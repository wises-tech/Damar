'use strict';
// Unit tests for the Computer-Use foundations: procedural memory (section 9
// PROCEDURAL) with reflex replay, and hybrid grounding channel order.
// Live UIA/desktop proof lives in the interactive benchmark, not here.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createProcedureStore, replayProcedure, slotify, fillSlots, goalSignature } = require('../src/core-host/cu-procedures.cjs');
const { createGrounding, UIA_SCRIPT } = require('../src/core-host/cu-grounding.cjs');

test('procedures: record/find roundtrip persists to disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-proc-'));
  const file = path.join(dir, 'procedures.json');
  const store = createProcedureStore({ file });
  const proc = store.record({
    app: 'notepad', goal: 'Type text and save file',
    steps: [{ tool: 'computer_use_act', args: { action: 'type', text: '{{sentence}}' } }],
    verify: { kind: 'fileContains', path: '{{path}}', text: '{{sentence}}' },
  });
  assert.ok(proc.id && proc.digest);
  const again = createProcedureStore({ file });
  const hit = again.find('notepad', 'type   text and save file');
  assert.equal(hit.id, proc.id, 'signature match is whitespace/case tolerant');
  assert.equal(again.find('notepad', 'some other goal'), null);
  assert.equal(goalSignature('A  B\tC'), 'a b c');
});

test('procedures: slots are templates, not transcripts', () => {
  const step = { tool: 'computer_use_act', args: { action: 'type', text: 'hello DAMAR world' } };
  const templated = fillSlots(slotify(JSON.stringify(step), { sentence: 'hello DAMAR world' }), {});
  assert.ok(JSON.stringify(step).includes('hello DAMAR world'));
  const stored = slotify(step.args.text, { sentence: 'hello DAMAR world' });
  assert.equal(stored, '{{sentence}}');
  assert.equal(fillSlots(stored, { sentence: 'new text' }), 'new text');
  assert.equal(templated.includes('{{sentence}}'), true, 'the stored form carries the slot, not the literal');
  assert.equal(templated.includes('hello DAMAR world'), false);
});

test('procedures: reflex replay runs steps in order, stops at first failure, no model involved', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-proc-'));
  const store = createProcedureStore({ file: path.join(dir, 'p.json') });
  const proc = store.record({
    app: 'notepad', goal: 'g',
    steps: [
      { tool: 'computer_use_act', args: { action: 'type', text: '{{sentence}}' } },
      { tool: 'computer_use_act', args: { action: 'hotkey', vk: 83 } },
    ],
  });
  const calls = [];
  const okRun = await replayProcedure(proc, { sentence: 'abc' }, async (tool, args) => { calls.push([tool, args]); return JSON.stringify({ ok: true }); });
  assert.equal(okRun.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][1].text, 'abc', 'slot filled at replay');
  const failRun = await replayProcedure(proc, { sentence: 'abc' }, async () => JSON.stringify({ ok: false, error: 'X' }));
  assert.equal(failRun.ok, false);
  assert.equal(failRun.failedStep, 0);
  store.noteReplay(proc.id, true); store.noteReplay(proc.id, false);
  const after = store.find('notepad', 'g');
  assert.equal(after.uses, 2); assert.equal(after.successes, 1);
});

test('grounding: channel order is api > uia > vision, vision invents no coordinates', async () => {
  const uiaHit = async () => ({ ok: true, x: 100, y: 50, name: 'CuTombol', automationId: 'bPress' });
  const g1 = createGrounding({ runUia: uiaHit, apiResolvers: { fixture: async () => ({ x: 7, y: 9 }) } });
  const api = await g1.resolve({ app: 'fixture', windowTitle: 'W', automationId: 'bPress' });
  assert.equal(api.channel, 'api'); assert.equal(api.x, 7);
  const g2 = createGrounding({ runUia: uiaHit });
  const uia = await g2.resolve({ app: 'fixture', windowTitle: 'W', automationId: 'bPress' });
  assert.equal(uia.channel, 'uia'); assert.equal(uia.x, 100); assert.equal(uia.element.automationId, 'bPress');
  const g3 = createGrounding({ runUia: async () => ({ ok: false, error: 'ELEMENT_NOT_FOUND' }) });
  const vision = await g3.resolve({ windowTitle: 'W', elementName: 'Nope' });
  assert.equal(vision.channel, 'vision'); assert.equal(vision.x, null);
  const g4 = createGrounding({ runUia: async () => { throw Error('boom'); } });
  const fallen = await g4.resolve({ windowTitle: 'W', elementName: 'X' });
  assert.equal(fallen.channel, 'vision', 'a failing channel falls through, never fabricates a point');
});

test('grounding: the UIA probe is one fixed script; caller values never enter its text', () => {
  assert.ok(!UIA_SCRIPT.includes('CuTombol'));
  assert.ok(UIA_SCRIPT.includes('$env:DAMAR_UIA_TITLE'), 'window title travels as environment data');
  assert.ok(UIA_SCRIPT.includes('AutomationElement'), 'real UIA API');
  assert.ok(!UIA_SCRIPT.includes('\\"'), 'no backslash-escaped quotes: PowerShell does not escape with backslash (regression: broken JSON literals made every UIA lookup fail)');
});

'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// checkpoints.cjs with the REAL single-file writer process and a recording stub authority, and project-memory.cjs:
// whole-turn undo/redo, all-or-nothing refusal when a file changed since the agent, a created file is deleted on undo,
// redo stack cleared by a new change, durability after reload, Core grant per restore; project memory isolated per
// workspace, bounded, durable.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createCheckpoints } = require('../src/core-host/checkpoints.cjs');
const { createProjectMemory } = require('../src/core-host/project-memory.cjs');
const { writeFile } = require('../src/core-host/workspace-tools.cjs');
const { appendDurable, readJsonl } = require('../src/core-host/r9-routes.cjs');
const scratch = () => fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/cp-');
// Agent processes run in the Job Object + AppContainer sandbox (job-run.py); tests configure it like the Core host does.
const sandboxPython = String(process.env.PATH || '').split(path.delimiter).filter(d => d && !/WindowsApps/i.test(d)).map(d => path.join(d, 'python.exe')).find(f => fs.existsSync(f));
require('../src/core-host/workspace-tools.cjs').configureSandbox({ python: sandboxPython, ledger: path.join(fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/sandbox-ledger-'), 'sandbox-grants.jsonl') });


function setup(dir) {
  const grants = [];
  const authority = {
    grant: async g => { grants.push(g.op + ':' + g.mode); },
    execute: async ({ driver, verify, parameters }) => { const r = await driver({ parameters }); const v = await verify(parameters, r); return { outcome: v.checks.every(c => c.passed) ? 'EXECUTED_VERIFIED' : 'UNVERIFIED' }; },
    consume: async () => {},
  };
  const cp = createCheckpoints({ file: path.join(dir, 'checkpoints.jsonl'), appendDurable, readJsonl, writeFile, authority, protectedRoots: [], node: path.join(__dirname, '..', 'inherited-v53', 'node.exe') });
  return { cp, grants };
}

test('undo restores a whole turn, deletes created files, redo re-applies; refusal is all-or-nothing', async () => {
  const dir = scratch(), ws = path.join(dir, 'ws'); fs.mkdirSync(ws);
  const S = 'a'.repeat(64), f = n => path.join(ws, n);
  fs.writeFileSync(f('calc.py'), 'v1\n');
  let { cp, grants } = setup(dir);
  fs.writeFileSync(f('calc.py'), 'v2\n'); cp.record({ session: S, turnId: 't1', root: ws, rel: 'calc.py', before: 'v1\n', after: 'v2\n' });
  fs.writeFileSync(f('calc.py'), 'v3\n'); cp.record({ session: S, turnId: 't1', root: ws, rel: 'calc.py', before: 'v2\n', after: 'v3\n' });
  fs.writeFileSync(f('new.py'), 'n\n'); cp.record({ session: S, turnId: 't2', root: ws, rel: 'new.py', before: null, after: 'n\n' });
  assert.deepEqual(cp.list(S).map(t => t.turnId), ['t1', 't2']);
  assert.equal(cp.list('b'.repeat(64)).length, 0, 'other sessions see nothing');
  let pv = cp.preview(S, 'undo');
  assert.equal(pv.turnId, 't2'); assert.equal(pv.files[0].action, 'delete');
  await cp.run(S, 'undo', 't2'); assert.equal(fs.existsSync(f('new.py')), false);
  ({ cp } = setup(dir));   // reload from the durable journal
  pv = cp.preview(S, 'undo'); assert.equal(pv.turnId, 't1');
  fs.writeFileSync(f('calc.py'), 'owner edit\n');
  assert.equal(cp.preview(S, 'undo').ready, false);
  await assert.rejects(cp.run(S, 'undo', 't1'), /FILE_CHANGED_SINCE_AGENT/);
  assert.equal(fs.readFileSync(f('calc.py'), 'utf8'), 'owner edit\n', 'nothing written when refused');
  fs.writeFileSync(f('calc.py'), 'v3\n');
  await assert.rejects(cp.run(S, 'undo', 't2'), /CHECKPOINT_NOT_CURRENT/);
  await cp.run(S, 'undo', 't1'); assert.equal(fs.readFileSync(f('calc.py'), 'utf8'), 'v1\n', 'merged: back to the content before the turn');
  assert.equal(cp.preview(S, 'redo').turnId, 't1');
  await cp.run(S, 'redo', 't1'); assert.equal(fs.readFileSync(f('calc.py'), 'utf8'), 'v3\n');
  assert.equal(cp.preview(S, 'redo').turnId, 't2');
  fs.writeFileSync(f('x.py'), 'x\n'); cp.record({ session: S, turnId: 't3', root: ws, rel: 'x.py', before: null, after: 'x\n' });
  assert.equal(cp.preview(S, 'redo'), null, 'a new change clears the redo stack');
  assert.ok(grants.length >= 1 && grants.every(g => g === 'restore:once'));
});

test('project memory is isolated per workspace, bounded, and durable', () => {
  const dir = scratch(), file = path.join(dir, 'project-memory.jsonl');
  let m = createProjectMemory({ file, appendDurable, readJsonl });
  const a = path.join(dir, 'projA'), b = path.join(dir, 'projB');
  const n1 = m.add(a, 'use unittest');
  m.add(a.toUpperCase(), 'same project, other case');
  assert.equal(m.list(a).length, 2); assert.equal(m.list(b).length, 0); assert.equal(m.context(b), null);
  assert.match(m.context(a), /1\. use unittest\n2\. same project/);
  assert.throws(() => m.add(a, '   '), /NOTE_EMPTY/);
  m = createProjectMemory({ file, appendDurable, readJsonl });
  assert.equal(m.list(a).length, 2, 'survives reload');
  m.forget(a, n1.id); assert.equal(m.list(a).length, 1);
  assert.throws(() => m.forget(b, n1.id), /NOTE_NOT_FOUND/);
  for (let i = 0; i < 49; i++) m.add(b, 'n' + i);
  m.add(b, 'last'); assert.throws(() => m.add(b, 'over'), /PROJECT_MEMORY_FULL/);
});

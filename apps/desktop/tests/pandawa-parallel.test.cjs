'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createR9Routes } = require('../src/core-host/r9-routes.cjs');

async function exercise(cap) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-parallel-test-'));
  let active = 0, maximum = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const hub = {
    createPandawaSession() {},
    async run() { active++; maximum = Math.max(maximum, active); await gate; active--; return { ok: true, output: 'done' }; },
  };
  const registry = { active: () => ({ executable: true, ledger: [], id: 'fixture', model: 'fixture-model' }) };
  const routes = createR9Routes({ directory, credentials: { owner: 'owner', requester: 'requester' }, hub, registry, parallelRuns: cap });
  const ids = Array.from({ length: 4 }, (_, i) => {
    const result = routes.pandawa.start({ requestId: `req_parallel_${cap}_${i}`, cliSession: 'a'.repeat(64), worker: 'janaka', task: `task ${i}` });
    assert.equal(result.status, 202);
    return result.body.data.runId;
  });
  for (let i = 0; i < 100 && active < cap; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(active, cap);
  assert.equal(maximum, cap);
  assert.equal(ids.filter(id => routes.pandawa.view(id).state === 'ACCEPTED').length, 4 - cap);
  release();
  for (let i = 0; i < 100 && ids.some(id => routes.pandawa.view(id).state !== 'COMPLETED'); i++) await new Promise(r => setTimeout(r, 5));
  assert.ok(ids.every(id => routes.pandawa.view(id).state === 'COMPLETED'));
}

test('Pandawa run cap allows 1, 2, or 3 simultaneous runs', async () => {
  for (const cap of [1, 2, 3]) await exercise(cap);
});

test('Pandawa run cap rejects unsupported values', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-parallel-invalid-'));
  for (const cap of [0, 4, 1.5, '3']) assert.throws(() => createR9Routes({ directory, credentials: {}, hub: {}, registry: {}, parallelRuns: cap }), /PANDAWA_PARALLEL_INVALID/);
});

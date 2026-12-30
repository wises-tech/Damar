'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { runShell } = require('../src/core-host/workspace-tools.cjs');
test('workspace_shell runs in the workspace, strips DAMAR/secret env, and kills the tree on timeout', { skip: process.platform !== 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-shell-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.DAMAR_SECRET_PROBE = 'x'; process.env.MY_API_KEY = 'y';
  try {
    const ok = await runShell('(Get-Location).Path; "[$env:DAMAR_SECRET_PROBE][$env:MY_API_KEY]"; exit 3', dir, null, 30000);
    assert.equal(ok.exitCode, 3);
    assert.match(ok.stdout, new RegExp(path.basename(dir)));
    assert.match(ok.stdout, /\[\]\[\]/);
  } finally { delete process.env.DAMAR_SECRET_PROBE; delete process.env.MY_API_KEY; }
  const slow = await runShell('Start-Sleep -Seconds 30', dir, null, 1500);
  assert.equal(slow.timedOut, true); assert.equal(slow.ok, false);
  const ac = new AbortController(); setTimeout(() => ac.abort(), 500);
  const cancelled = await runShell('Start-Sleep -Seconds 30', dir, ac.signal, 30000);
  assert.equal(cancelled.cancelled, true);
});

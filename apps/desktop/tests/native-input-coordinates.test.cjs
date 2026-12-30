'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const source = path.resolve(__dirname, '../src/cli/native-input.py');

test('native mouse positions are translated from scrollback buffer to visible viewport coordinates', () => {
  const run = spawnSync('python', ['-c', `import importlib.util,json; s=importlib.util.spec_from_file_location('native_input',r'''${source}'''); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); print(json.dumps(m.viewport_coordinates(24,53,3,41)))`], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim()), [21, 12]);
});

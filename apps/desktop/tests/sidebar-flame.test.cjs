'use strict';
// Sidebar flame follows the to-do percentage (design: the whole flame scales from small to large): in one renderer
// process the flame height never shrinks while the plan advances, grows gradually (eased), and is full at 100 %.
const { test } = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const frame = done => ({ cols: 132, rows: 50, cwd: 'D:/demo', draft: '', cursor: 0, messages: [{ role: 'user', text: 'fix' }], scroll: 0, busy: true,
  theme: 'damar-ember', bannerMode: 'flame', language: 'en', sidebarEnabled: true, hudPosition: 'right', animationFrame: 3, busySeconds: 1,
  plan: ['a', 'b', 'c', 'd'].map((label, i) => ({ label, state: i < done ? 'done' : i === done ? 'active' : 'pending' })) });

test('flame height grows with plan progress, eased, from small to the full 18 rows', { timeout: 60000 }, () => {
  const sequence = [0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4];
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONPATH: path.join(root, 'python-vendor') }; delete env.NO_COLOR;
  const r = spawnSync('python', ['-u', path.join(root, 'src/cli/w5-renderer.py'), '--prototype', path.join(root, 'prototype-w5-cli/20261114-000108')],
    { input: sequence.map(d => JSON.stringify(frame(d))).join('\n') + '\n', encoding: 'utf8', env });
  const heights = r.stdout.trim().split('\n').map(line => {
    const rows = JSON.parse(line).frame.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n').map(x => x.slice(-36, -1));
    const context = rows.findIndex(x => x.includes('Context'));
    return rows.slice(1, context).filter(x => /[.·*]/.test(x)).length;
  });
  assert.equal(heights.length, sequence.length);
  assert.ok(heights[0] >= 3 && heights[0] <= 5, 'starts small: ' + heights);
  for (let i = 1; i < heights.length; i++) assert.ok(heights[i] >= heights[i - 1], 'never shrinks while progressing: ' + heights);
  assert.ok(heights.some((h, i) => i && h > heights[i - 1] && h - heights[i - 1] <= 3), 'grows gradually: ' + heights);
  assert.equal(heights.at(-1), 18, 'full flame at 100 %: ' + heights);
});

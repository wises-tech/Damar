'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const file = path.join(root, 'apps/desktop/src/presence/renderer/damar-island.js');

test('island ticker expires alert entries after 15s and keeps work entries', () => {
  const src = fs.readFileSync(file, 'utf8');
  const start = src.indexOf('const TICKER_ALERT_TTL_MS');
  const end = src.indexOf('function buildOverviewItems');
  assert.ok(start > 0 && end > start, 'ticker TTL block present');
  assert.ok(src.includes('tickerHistory.push({ text: stepText, kind: a.kind, at: Date.now() })'), 'activity stores kind and timestamp');
  assert.ok(src.includes('recentTicker.slice(-2).map(e => e.text)'), 'overview renders ticker text');
  const env = { now: 1000000000 };
  env.Date = { now: () => env.now };
  vm.runInNewContext(
    'let tickerHistory = [];\n' + src.slice(start, end) + '\n'
    + 'this.prune = pruneTickerHistory; this.get = () => tickerHistory; this.push = e => tickerHistory.push(e);',
    env
  );
  env.push({ text: 'old alert', kind: 'alert', at: env.now - 16000 });
  env.push({ text: 'work step', kind: 'run', at: env.now - 60000 });
  env.push({ text: 'fresh alert', kind: 'alert', at: env.now - 1000 });
  assert.equal(env.prune(), true);
  assert.deepEqual(Array.from(env.get(), e => e.text), ['work step', 'fresh alert']);
  assert.equal(env.prune(), false);
  env.push({ text: 'almost stale', kind: 'alert', at: env.now - 14999 });
  assert.equal(env.prune(), false);
  assert.deepEqual(Array.from(env.get(), e => e.text), ['work step', 'fresh alert', 'almost stale']);
});
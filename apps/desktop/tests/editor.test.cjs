'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Editor } = require('../src/cli/editor.cjs');
test('multiline Unicode editing preserves graphemes', () => {
  const e = new Editor(); e.insert('Halo Indonesia\n👨‍👩‍👧‍👦e\u0301');
  e.backspace(); assert.equal(e.text, 'Halo Indonesia\n👨‍👩‍👧‍👦');
  e.backspace(); assert.equal(e.text, 'Halo Indonesia\n');
  e.home(); e.left(); e.home(); assert.equal(e.cursor, 0);
  e.end(); assert.equal(e.cursor, 14);
  e.delete(); assert.equal(e.text, 'Halo Indonesia');
});
test('combining insertion resegments with prior text', () => {
  const e = new Editor(); e.insert('e'); e.insert('\u0301'); e.backspace(); assert.equal(e.text, '');
});
test('paste inserts draft without submission and rejects escape/control injection', () => {
  const e = new Editor(); e.insert('help\r\nexit'); assert.equal(e.text, 'help\nexit');
  assert.throws(() => e.insert('\x1b[31m'), /UNSAFE/);
  assert.throws(() => e.insert('a'.repeat(8193)), /OVERSIZED/);
  assert.equal(e.text, 'help\nexit');
});
test('history excludes arguments, secrets, grants, mutations and arbitrary text', () => {
  const e = new Editor();
  for (const line of ['help', 'status', '/jobs', 'approve', 'apikey fixture-key', 'session --token fixture', 'secret', 'plan synthetic']) e.remember(line);
  assert.deepEqual(e.history, ['help', 'status', '/jobs']);
  e.replace('draft'); e.previous(); assert.equal(e.text, '/jobs');
  e.previous(); assert.equal(e.text, 'status'); e.next(); e.next(); assert.equal(e.text, 'draft');
  assert.deepEqual(e.find('sta'), { index: 1, text: 'status' });
});
test('word movement and home/end are bounded', () => {
  const e = new Editor(); e.insert('satu dua\ntiga'); e.wordLeft(); assert.equal(e.cursor, 9);
  e.home(); assert.equal(e.cursor, 9); e.left(); e.home(); assert.equal(e.cursor, 0);
  e.wordRight(); assert.equal(e.cursor, 5); e.end(); assert.equal(e.cursor, 8);
  for (let n = 0; n < 100; n++) e.right(); assert.equal(e.cursor, e.cells.length);
});

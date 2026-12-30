'use strict';
// Reasoning is separated from the answer whatever the chunk boundaries (tags split anywhere, case, unclosed tags).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { createReasoningSplitter } = require('../src/core-host/reasoning-split.cjs');

function run(text, cuts) {
  const s = createReasoningSplitter(), out = { answer: '', reasoning: '' };
  let last = 0;
  for (const c of [...cuts, text.length]) { const r = s.feed(text.slice(last, c)); out.answer += r.answer; out.reasoning += r.reasoning; last = c; }
  const r = s.flush(); out.answer += r.answer; out.reasoning += r.reasoning;
  return out;
}

test('every possible split point of the tags gives the same separation', () => {
  const text = 'Hi <think>plan: read x < y</think>The answer is 4. <THINK>again</Think>Done.';
  for (let a = 0; a <= text.length; a++) for (let b = a; b <= text.length; b += 3) {
    const r = run(text, [a, b]);
    assert.equal(r.answer, 'Hi The answer is 4. Done.', `cuts ${a},${b}`);
    assert.equal(r.reasoning, 'plan: read x < yagain', `cuts ${a},${b}`);
  }
});

test('one character at a time; a lone "<" in the answer is kept; an unclosed tag stays reasoning', () => {
  const t = '<think>secret</think>a < b and <thin';
  assert.deepEqual(run(t, [...t].map((_, i) => i + 1)), { answer: 'a < b and <thin', reasoning: 'secret' });
  assert.deepEqual(run('<think>never closed', [3, 9]), { answer: '', reasoning: 'never closed' });
});

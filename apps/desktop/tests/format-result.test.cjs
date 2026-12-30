'use strict';
// W5 result layout keeps every non-null value verbatim and drops the JSON syntax.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {formatResult}=require('../src/cli/hud-state.cjs');
test('formatResult renders labelled rows, never JSON syntax, and loses no non-null value',()=>{
 const result={state:'READ_ONLY',namespace:'subagent',runs:[{runId:'run_1',state:'COMPLETED',outputPreview:'fixture reply',error:null}],tags:[],authority:'Core'};
 const text=formatResult(result,'subagent');
 assert.match(text,/^subagent · READ_ONLY\n/);assert.ok(!/[◆✓✔✗❌✅—]|Damar ·/.test(text),'no decorative symbols or branding');
 assert.match(text,/runs 1\/1/);assert.match(text,/state +COMPLETED/);assert.match(text,/tags +\(none\)/);
 for(const v of ['run_1','fixture reply','Core'])assert.ok(text.includes(v),v);
 assert.ok(!/[{}"]|\berror\b/.test(text),'no JSON syntax, null fields omitted');
 assert.equal(formatResult('plain','x'),'plain');
});

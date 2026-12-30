'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const test=require('node:test');
const {record}=require('./dispatch.cjs');
test('the witness detects changed bytes, missing files, and does not trust reported success',t=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'v5-audit-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'private-name');
  const input={root,file,id:'test',source:'tool',phase:'returned',tool:'workspace_read',ok:true,
    expected:require('node:crypto').createHash('sha256').update('secret-data').digest('hex')};
  assert.equal(record(input).gap,'READBACK_UNAVAILABLE');
  fs.writeFileSync(file,'secret-data');
  assert.equal(record(input).matched,true);
  fs.writeFileSync(file,'changed');
  assert.equal(record(input).matched,false);
  const external=record({...input,file:null,expected:null,tool:'damar_control'});
  assert.equal(external.scope,'dispatch_only');assert.equal(external.matched,null);
  assert.equal(external.next,'CHECK_POSTCONDITION_BEFORE_REPEAT');
  const log=fs.readFileSync(path.join(root,'cognition-v5/dispatch/events.jsonl'),'utf8');
  assert.doesNotMatch(log,/private-name|secret-data/);
});

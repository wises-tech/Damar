'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {OwnedWork}=require('../src/cli/owned-work.cjs');
test('thirty real fixed-worker cancellation cycles leave no live exact child PID',{timeout:15000},async()=>{
  let completed=0;
 for(let i=0;i<30;i++){
  let ready;const started=new Promise(resolve=>{ready=resolve;});
  const work=new OwnedWork({mode:i%2?'uncooperative':'cooperative',onEvent:event=>{if(event.type==='READY')ready();}});
   await started;assert.ok(Number.isInteger(work.child.pid));work.cancel();if(i%2)work.escalate();
   const result=await work.done;assert.equal(result.requested,true);assert.equal(work.stopped,true);
   assert.throws(()=>process.kill(work.child.pid,0),error=>error.code==='ESRCH');
   completed++;
  }
  assert.equal(completed,30);
});

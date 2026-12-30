'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {OwnedWork}=require('../src/cli/owned-work.cjs');
for(const mode of ['cooperative','uncooperative'])test('bounded '+mode+' worker confirms actual process exit',async()=>{
 let ready;const started=new Promise(resolve=>{ready=resolve;});
 const worker=new OwnedWork({mode,onEvent:event=>{if(event.type==='READY')ready();}});
 await started;const at=performance.now();assert.equal(worker.cancel(),true);assert.equal(worker.cancel(),false);
 const result=await worker.done;assert.equal(result.requested,true);assert.equal(result.escalated,mode==='uncooperative');
 assert.ok(performance.now()-at<2000);assert.equal(worker.stopped,true);assert.equal(worker.escalate(),false);
 assert.throws(()=>process.kill(result.pid,0));
});

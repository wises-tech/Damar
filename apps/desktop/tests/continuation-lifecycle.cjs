'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { ServiceClient } = require('../src/cli/service.cjs');
const root = path.resolve(__dirname, '..');
const scratch = fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/continuation-lifecycle-');
async function main() {
 let runtime;
 try {
  runtime = await require(path.join(root,'inherited-v53/src/r7r3/launcher.cjs')).start({directory:path.join(scratch,'private'),root:path.join(root,'inherited-v53'),port:29623});
  const client = new ServiceClient({sessionDirectory:runtime.directory,intentDirectory:path.join(scratch,'intents')});
  const plan = await client.mutate('plan',{text:'synthetic continuation lifecycle',syntheticData:true});
  assert.equal(plan.state,'ACKNOWLEDGED');
  const binding={planId:plan.data.planId,version:plan.data.version};
  const approval=await client.mutate('approve',binding,{role:'owner'}); assert.equal(approval.state,'ACKNOWLEDGED');
  const grant=client.grants.get(binding.planId);
  const normal=client.transport;
  client.transport=async (url,options)=>{
   const response=await normal(url,options);
   if(url.endsWith('/execute')) { await response.text(); throw Error('CONTROLLED_LOST_EXECUTE_ACK'); }
   return response;
  };
  const executed=await client.mutate('execute',{...binding,approvalId:grant.approvalId,requestId:'continuation-once'});
  assert.equal(executed.state,'OUTCOME_UNKNOWN_HELD');
  const restarted=new ServiceClient({sessionDirectory:runtime.directory,intentDirectory:path.join(scratch,'intents')});
  await assert.rejects(restarted.mutate('execute',{...binding,approvalId:grant.approvalId,requestId:'must-not-replay'}),/HELD/);
  const reconciled=await restarted.reconcile(executed.operationId); assert.equal(reconciled.state,'RECONCILED');
  const verified=await restarted.mutate('verify',binding); assert.equal(verified.state,'ACKNOWLEDGED'); assert.equal(verified.data.verified,true);
  assert.equal((await restarted.state()).jobs.length,1);
  const report={run:'DAMAR-CLI-SINGLE-PRODUCT-FINAL-BUILD-01-CONTINUATION',classification:'REAL_SERVICE_WITH_CONTROLLED_LOST_RESPONSE',checks:['plan acknowledged and CLI hold released','separate owner approval','execute response lost after service receipt','new client replay blocked','explicit state reconciliation releases CLI hold only','verify succeeds; exactly one service job'],pass:true};
  fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,evidence:path.join(scratch,'result.json')}));
 } finally {await runtime?.stop();}
}
main().catch(error=>{console.error(error.code||(/^[A-Z_]+$/.test(error.message)?error.message:error.name));process.exitCode=1;});

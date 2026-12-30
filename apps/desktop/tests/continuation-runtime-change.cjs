'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const{ServiceClient}=require('../src/cli/service.cjs');
const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/runtime-change-');
async function main(){let runtime;try{
 const launcher=require(path.join(root,'inherited-v53/src/r7r3/launcher.cjs'));
 const directory=path.join(scratch,'private');
 runtime=await launcher.start({directory,root:path.join(root,'inherited-v53'),port:29623});
 const client=new ServiceClient({sessionDirectory:directory,intentDirectory:path.join(scratch,'intents')});
 const oldRuntime=await client.identity();
 const plan=await client.mutate('plan',{text:'synthetic runtime-change hold',syntheticData:true});
 const binding={planId:plan.data.planId,version:1};
 const approve=await client.mutate('approve',binding,{role:'owner'});assert.equal(approve.state,'ACKNOWLEDGED');
 const grant=client.grants.get(binding.planId),transport=client.transport;
 client.transport=async(url,options)=>{const response=await transport(url,options);if(url.endsWith('/execute')){await response.text();throw Error('LOST_EXECUTE');}return response;};
 const execute=await client.mutate('execute',{...binding,approvalId:grant.approvalId,requestId:'runtime-change-once'});
 assert.equal(execute.state,'OUTCOME_UNKNOWN_HELD');
 await runtime.stop();runtime.close();runtime=null;
 runtime=await launcher.start({directory,root:path.join(root,'inherited-v53'),port:29623,resume:true});
 const restarted=new ServiceClient({sessionDirectory:directory,intentDirectory:path.join(scratch,'intents')});
 assert.notEqual(await restarted.identity(),oldRuntime);
 const reconciliation=await restarted.reconcile(execute.operationId);
 assert.equal(reconciliation.reason,'RUNTIME_CHANGED');assert.equal(reconciliation.state,'OUTCOME_UNKNOWN_HELD');
 await assert.rejects(restarted.mutate('execute',{...binding,approvalId:grant.approvalId,requestId:'no-replay'}),/HELD/);
 assert.equal((await restarted.state()).jobs.length,1);
 const report={run:'CONTINUATION',classification:'REAL_SERVICE_CLEAN_RESTART',pass:true,checks:['lost execute response held','runtime identity changed','explicit reconcile retains hold across changed authority','no execute replay','one persisted job'],crash:'NOT_RUN_IN_THIS_TEST'};
 fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,evidence:path.join(scratch,'result.json')}));
}finally{await runtime?.stop();runtime?.close();}}
main().catch(error=>{console.error(error.code||(/^[A-Z_]+$/.test(error.message)?error.message:error.name));process.exitCode=1;});

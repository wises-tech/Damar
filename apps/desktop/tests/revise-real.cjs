'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {ServiceClient}=require('../src/cli/service.cjs');
const {CommandEngine,parseServiceCommand}=require('../src/cli/commands.cjs');
async function main(){
 const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/revise-real-');let runtime;
 try{
  runtime=await require('../inherited-v53/src/r7r3/launcher.cjs').start({directory:path.join(scratch,'private'),root:path.join(root,'inherited-v53'),port:29623});
  const client=new ServiceClient({sessionDirectory:runtime.directory,intentDirectory:path.join(scratch,'intents')});const engine=new CommandEngine(client);
  const plan=await engine.dispatch(parseServiceCommand('plan synthetic revision before'));assert.equal(plan.state,'ACKNOWLEDGED');
  const id=plan.data.planId;
  await engine.dispatch(parseServiceCommand(`approve ${id} 1`),{confirmOwner:async()=>true});assert.equal(client.grants.size,1);
  const revised=await engine.dispatch(parseServiceCommand(`revise ${id} 1 synthetic revision after`));assert.equal(revised.state,'ACKNOWLEDGED');assert.equal(revised.data.version,2);assert.equal(client.grants.size,0);
  await assert.rejects(engine.dispatch(parseServiceCommand(`execute ${id} 2`)),/LIVE_SESSION_APPROVAL_REQUIRED/);
  const original=client.transport;let posts=0;
  client.transport=async(url,options)=>{const response=await original(url,options);if(url.endsWith('/revise')&&options.method==='POST'){posts++;await response.text();throw Error('CONTROLLED_LOST_REVISION_REPLY');}return response;};
  const lost=await engine.dispatch(parseServiceCommand(`revise ${id} 2 synthetic third revision`));assert.equal(lost.state,'OUTCOME_UNKNOWN_HELD');
  client.transport=original;
  const reconciled=await client.reconcile(lost.operationId);assert.equal(reconciled.state,'OUTCOME_UNKNOWN_HELD');
  await assert.rejects(engine.dispatch(parseServiceCommand(`revise ${id} 2 synthetic third revision`)),/HELD/);assert.equal(posts,1);
  const report={classification:'REAL_CORE_REVISE_CANONICAL_COMMAND',pass:true,checks:['canonical parser and engine dispatch','version increments exactly once','local approval grant invalidated','execute requires fresh approval','lost revision response held without digest correlation','replay refused'],scope:'Bounded synthetic Core operation only',evidence:path.join(scratch,'result.json')};
  fs.writeFileSync(report.evidence,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{await runtime?.stop();}
}
main().catch(error=>{console.error(error.code||error.name);process.exitCode=1;});

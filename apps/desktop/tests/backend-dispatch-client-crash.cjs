'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fork}=require('node:child_process'),{once}=require('node:events');
const {ServiceClient}=require('../src/cli/service.cjs');
let stage='START';
if(process.argv[2]==='--child'){
 process.once('message',async config=>{
  try{
   const client=new ServiceClient({sessionDirectory:config.sessionDirectory,intentDirectory:config.intentDirectory});
   const binding={planId:config.planId,version:config.version};
   stage='CHILD_APPROVE';const approval=await client.mutate('approve',binding,{role:'owner'});assert.equal(approval.state,'ACKNOWLEDGED');
   const grant=client.grants.get(binding.planId);assert.ok(grant);
   const transport=client.transport;
   client.transport=async(url,options)=>{
    const response=await transport(url,options);
    if(url.endsWith('/execute')&&options.method==='POST'){
     assert.equal(response.status,200);await response.text();
     setInterval(()=>{},1000);
     process.send({type:'BACKEND_RECEIPT_CONSUMED_BEFORE_CLIENT_ACK'});
     await new Promise(()=>{});
    }
    return response;
   };
   stage='CHILD_EXECUTE';await client.mutate('execute',{...binding,approvalId:grant.approvalId,requestId:'synthetic-client-crash-once'});
  }catch(error){process.send({type:'CHILD_FAILED',stage,error:error.code||error.name});process.exitCode=1;}
 });
}else main().catch(error=>{console.error(JSON.stringify({stage,error:error.code||error.name}));process.exitCode=1;});
async function main(){
 const root=path.resolve(__dirname,'..');
 const scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/backend-client-crash-');
 let runtime,child;
 try{
  runtime=await require(path.join(root,'inherited-v53/src/r7r3/launcher.cjs')).start({directory:path.join(scratch,'private'),root:path.join(root,'inherited-v53'),port:29623});
  const observer=new ServiceClient({sessionDirectory:runtime.directory,intentDirectory:path.join(scratch,'observer-intents')});
  const plan=await observer.mutate('plan',{text:'synthetic actual backend dispatch client crash',syntheticData:true});
  assert.equal(plan.state,'ACKNOWLEDGED');
  const intentDirectory=path.join(scratch,'child-intents');
  child=fork(__filename,['--child'],{stdio:['ignore','ignore','ignore','ipc']});
  const receipt=once(child,'message',{signal:AbortSignal.timeout(15000)});
  child.send({sessionDirectory:runtime.directory,intentDirectory,planId:plan.data.planId,version:plan.data.version});
  stage='WAIT_BACKEND_RECEIPT';const message=(await receipt)[0];if(message.type==='CHILD_FAILED')stage=message.stage+':'+message.error;else if(message.type!=='BACKEND_RECEIPT_CONSUMED_BEFORE_CLIENT_ACK')stage='UNEXPECTED_IPC_TYPE:'+String(message.type);assert.equal(message.type,'BACKEND_RECEIPT_CONSUMED_BEFORE_CLIENT_ACK');
  stage='KILL_OWNED_CLIENT';const exited=once(child,'exit');assert.equal(child.kill(),true);await exited;
  const restarted=new ServiceClient({sessionDirectory:runtime.directory,intentDirectory});
  stage='RESTART_HOLD';const pending=restarted.intents.list();assert.equal(pending.length,1);assert.equal(pending[0].action,'execute');
  let posts=0;const transport=restarted.transport;
  restarted.transport=(url,options)=>{if(options.method==='POST')posts++;return transport(url,options);};
  stage='NO_REPLAY';await assert.rejects(restarted.mutate('cancel',{planId:plan.data.planId,version:plan.data.version}),/HELD/);
  assert.equal(posts,0);assert.equal(restarted.grants.size,0);
  stage='BACKEND_JOB';const state=await observer.state();assert.equal(state.jobs.length,1);
  stage='RECONCILE';assert.equal((await restarted.reconcile(pending[0].operationId)).state,'RECONCILED');
  assert.equal(posts,0);assert.equal(restarted.intents.list().length,0);
  assert.equal((await observer.state()).jobs.length,1);
  const report={classification:'ACTUAL_OWNED_CLIENT_KILL_AFTER_BACKEND_EXECUTE_RECEIPT_BEFORE_CLI_ACK',pass:true,checks:['real execute receipt consumed','only owned client killed and observed exited','durable execute hold survives client death','new mutation refused without POST','no grant recovered from disk','one backend job before and after reconciliation','same-runtime action-specific reconciliation only'],requestReplays:posts,backendRuntimeCrash:'NOT_RUN',evidence:path.join(scratch,'result.json')};
  fs.writeFileSync(report.evidence,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited;}
  await runtime?.stop();
 }
}

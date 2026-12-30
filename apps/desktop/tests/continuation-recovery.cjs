'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {ServiceClient}=require('../src/cli/service.cjs');
const root=path.resolve(__dirname,'..');
const scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/recovery-matrix-');
async function main(){
 let runtime;
 const cases=[];
 try{
  runtime=await require(path.join(root,'inherited-v53/src/r7r3/launcher.cjs')).start({directory:path.join(scratch,'private'),root:path.join(root,'inherited-v53'),port:29623});
  let sequence=0;
  const make=()=>new ServiceClient({sessionDirectory:runtime.directory,intentDirectory:path.join(scratch,'intents-'+sequence++)});
  const original=make();
  const plan=await original.mutate('plan',{text:'synthetic response-fault matrix',syntheticData:true});
  const binding={planId:plan.data.planId,version:plan.data.version};
  const fault=async(client,action,body,role='requester',malformed=false)=>{
   const transport=client.transport;let posts=0;
   client.transport=async(url,options)=>{
    const reply=await transport(url,options);
    if(url.endsWith('/'+action)&&options.method==='POST'){
     posts++;await reply.text();
     if(malformed)return {ok:true,status:200,text:async()=>'{"success":true,"data":{}}'};
     throw Error('CONTROLLED_RESPONSE_LOSS');
    }
    return reply;
   };
   const result=await client.mutate(action,body,{role});assert.equal(result.state,'OUTCOME_UNKNOWN_HELD');
   await assert.rejects(client.mutate(action,body,{role}),/HELD/);assert.equal(posts,1);
   client.transport=transport;
   const reconciled=await client.reconcile(result.operationId);assert.equal(reconciled.state,'RECONCILED');
   cases.push({action,fault:malformed?'malformed-success':'lost-response',posts,reconciled:reconciled.state});
  };
  const approver=make();await fault(approver,'approve',binding,'owner',true);
  assert.equal(approver.grants.size,0);
  const revoker=make();await fault(revoker,'revoke',binding,'owner');
  const newApproval=await original.mutate('approve',binding,{role:'owner'});assert.equal(newApproval.state,'ACKNOWLEDGED');
  const grant=original.grants.get(binding.planId);
  await fault(original,'execute',{...binding,approvalId:grant.approvalId,requestId:'fault-once'},'requester',true);
  await new Promise(resolve=>setTimeout(resolve,20));
  await fault(make(),'verify',binding,'requester');
  const cancelClient=make();
  const cancelPlan=await cancelClient.mutate('plan',{text:'synthetic cancellation fault',syntheticData:true});
  await fault(cancelClient,'cancel',{planId:cancelPlan.data.planId,version:cancelPlan.data.version},'requester',true);
  const lostPlan=make(),transport=lostPlan.transport;
  lostPlan.transport=async(url,options)=>{const response=await transport(url,options);if(url.endsWith('/plan')&&options.method==='POST'){await response.text();throw Error('LOST_PLAN');}return response;};
  const unknown=await lostPlan.mutate('plan',{text:'synthetic uncorrelatable plan',syntheticData:true});
  assert.equal(unknown.state,'OUTCOME_UNKNOWN_HELD');lostPlan.transport=transport;
  assert.equal((await lostPlan.reconcile(unknown.operationId)).state,'OUTCOME_UNKNOWN_HELD');
  cases.push({action:'plan',fault:'lost-response',result:'HELD_NO_SAFE_CORRELATION_NO_REPLAY'});
  assert.equal((await original.state()).jobs.length,1);
  const report={run:'CONTINUATION',classification:'REAL_SERVICE_CONTROLLED_POST_RECEIPT_FAULTS',cases,pass:true,limitations:['lost plan response remains held because frozen contract has no safe input correlation','runtime restart response-fault case separate']};
  fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,evidence:path.join(scratch,'result.json')}));
 }finally{await runtime?.stop();}
}
main().catch(error=>{console.error(error.code||(/^[A-Z_]+$/.test(error.message)?error.message:error.name));process.exitCode=1;});

'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fork}=require('node:child_process'),{once}=require('node:events');
const {ServiceClient}=require('../src/cli/service.cjs');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
let stage='START';
if(process.argv[2]==='--runtime'){
 process.once('message',async config=>{
  try{
   await require(path.join(root,'inherited-v53/src/r7r3/launcher.cjs')).start({directory:config.directory,root:path.join(root,'inherited-v53'),port:29623,resume:config.resume,recovered:config.recovered});
   process.send({type:'READY'});
  }catch(error){process.send({type:'START_FAILED',error:/^[A-Z_]+$/.test(error.message)?error.message:error.code||error.name});process.exitCode=1;}
 });
}else main().catch(error=>{console.error(JSON.stringify({stage,error:error.code||error.name}));process.exitCode=1;});
async function main(){
 const scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/backend-runtime-crash-');
 const directory=path.join(scratch,'private'),intentDirectory=path.join(scratch,'intents');
 let child;
 async function start(resume,target=directory,recovered=false){
  child=fork(__filename,['--runtime'],{stdio:['ignore','ignore','ignore','ipc']});
  const ready=once(child,'message',{signal:AbortSignal.timeout(15000)});
  child.send({directory:target,resume,recovered});const message=(await ready)[0];if(!resume)assert.equal(message.type,'READY');return message;
 }
 async function killOwned(){
  if(child&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');assert.equal(child.kill(),true);await exited;}
 }
 try{
  stage='INITIAL_RUNTIME';await start(false);
  const client=new ServiceClient({sessionDirectory:directory,intentDirectory});
  const initialRuntime=await client.identity();
  const plan=await client.mutate('plan',{text:'synthetic abrupt owned backend runtime death',syntheticData:true});assert.equal(plan.state,'ACKNOWLEDGED');
  const binding={planId:plan.data.planId,version:plan.data.version};
  assert.equal((await client.mutate('approve',binding,{role:'owner'})).state,'ACKNOWLEDGED');
  const grant=client.grants.get(binding.planId),transport=client.transport;
  let executePosts=0;
  client.transport=async(url,options)=>{
   const response=await transport(url,options);
   if(url.endsWith('/execute')&&options.method==='POST'){
    executePosts++;assert.equal(response.status,200);await response.text();
    stage='KILL_RUNTIME_AFTER_RECEIPT';await killOwned();throw Error('CONTROLLED_RECEIPT_LOSS_RUNTIME_KILLED');
   }
   return response;
  };
  const result=await client.mutate('execute',{...binding,approvalId:grant.approvalId,requestId:'synthetic-runtime-crash-once'});
  assert.equal(result.state,'OUTCOME_UNKNOWN_HELD');assert.equal(executePosts,1);
  stage='REFUSE_UNSAFE_RESUME';const resume=await start(true);
  assert.equal(resume.type,'START_FAILED');assert.equal(resume.error,'EXPLICIT_SESSION_MARKER_REQUIRED');
  await killOwned();
  const restarted=new ServiceClient({sessionDirectory:directory,intentDirectory});
  assert.equal(restarted.grants.size,0);
  let postRestartPosts=0;const freshTransport=restarted.transport;
  restarted.transport=(url,options)=>{if(options.method==='POST')postRestartPosts++;return freshTransport(url,options);};
  stage='OFFLINE_HOLD';await assert.rejects(restarted.reconcile(result.operationId),/RUNTIME_OFFLINE/);
  await assert.rejects(restarted.mutate('cancel',binding),/RUNTIME_OFFLINE/);
  assert.equal(postRestartPosts,0);assert.equal(restarted.intents.list().length,1);
  stage='RECOVER_DISTINCT_IDENTITY';
  const sourceFiles=fs.readdirSync(directory).filter(name=>fs.statSync(path.join(directory,name)).isFile());
  const sourceHashes=new Map(sourceFiles.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex')]));
  const recoveredDirectory=path.join(scratch,'recovered-private');
  require(path.join(root,'inherited-v53/scripts/r7r3-recover.cjs')).recover(directory,recoveredDirectory);
  const oldCredentials=JSON.parse(fs.readFileSync(path.join(directory,'credentials.json'),'utf8'));
  const newCredentials=JSON.parse(fs.readFileSync(path.join(recoveredDirectory,'credentials.json'),'utf8'));
  assert.notEqual(oldCredentials.owner,newCredentials.owner);assert.notEqual(oldCredentials.requester,newCredentials.requester);
  await start(false,recoveredDirectory,true);
  const recoveredClient=new ServiceClient({sessionDirectory:recoveredDirectory,intentDirectory});
  assert.notEqual(await recoveredClient.identity(),initialRuntime);
  await assert.rejects(recoveredClient.reconcile(result.operationId),/INTENT_SESSION_MISMATCH/);
  let recoveredPosts=0;const recoveredTransport=recoveredClient.transport;
  recoveredClient.transport=(url,options)=>{if(options.method==='POST')recoveredPosts++;return recoveredTransport(url,options);};
  await assert.rejects(recoveredClient.mutate('cancel',binding),/HELD/);
  assert.equal(recoveredPosts,0);assert.equal(recoveredClient.grants.size,0);
  assert.equal(recoveredClient.intents.list().length,1);
  const recoveredState=await recoveredClient.state();assert.equal(recoveredState.jobs.length,1);assert.equal(recoveredState.approvals.length,0);
  const overview=await fetch('http://127.0.0.1:29623/api/r7r3/overview');assert.equal((await overview.json()).supervisor.enabled,false);
  for(const [name,digest] of sourceHashes)assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex'),digest);
  const report={classification:'ACTUAL_BACKEND_CRASH_DISTINCT_IDENTITY_RECOVERY_HOLD',pass:true,checks:['owned runtime killed and exit observed','execute response lost before CLI acknowledgement','clean-resume refuses interrupted session without FINISHED marker','inherited recovery contract creates distinct identity','source files remain byte-identical','both credentials rotated without export','supervisor remains OFF','no approvals or grants recovered','one persisted job in recovered runtime','old-session reconciliation refused','durable execute hold retained','subsequent mutation sends no POST'],executePosts,postRestartPosts,recoveredPosts,sourceFilesCompared:sourceHashes.size,backendInflightRecovery:'NOT_ESTABLISHED_BY_THIS_COMPLETED_RECEIPT_CASE',evidence:path.join(scratch,'result.json')};
  fs.writeFileSync(report.evidence,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{await killOwned();}
}

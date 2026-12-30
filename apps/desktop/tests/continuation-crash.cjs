'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{fork}=require('node:child_process'),{once}=require('node:events');
const{IntentStore}=require('../src/cli/intents.cjs');
if(process.argv[2]==='--child'){
 const store=new IntentStore(process.argv[3]);
 const intent=store.begin({sessionId:'crash-session',runtimeId:'crash-runtime',action:'execute'});
 process.send({type:'PERSISTED',operationId:intent.operationId});setInterval(()=>{},1000);
}else main().catch(error=>{console.error(error.code||error.name);process.exitCode=1;});
async function main(){
 const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/cli-crash-');
 const child=fork(__filename,['--child',path.join(scratch,'intents')],{stdio:['ignore','ignore','ignore','ipc']});
 const [message]=await once(child,'message');assert.equal(message.type,'PERSISTED');
 const exited=once(child,'exit');child.kill();await exited;
 const recovered=new IntentStore(path.join(scratch,'intents'));
 assert.equal(recovered.list()[0].operationId,message.operationId);
 assert.throws(()=>recovered.begin({sessionId:'restart',runtimeId:'changed-runtime',action:'execute'}),/HELD/);
 const report={run:'CONTINUATION',classification:'ACTUAL_OWNED_CLIENT_PROCESS_KILL_AFTER_FSYNC',checks:['killed only owned child after durable intent persistence','intent survives abrupt client death','new client cannot replay or clear by changed runtime'],pass:true,backendDispatch:'NOT_RUN_IN_THIS_TEST'};
 fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,evidence:path.join(scratch,'result.json')}));
}

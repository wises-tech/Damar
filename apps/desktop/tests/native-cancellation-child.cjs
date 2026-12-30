'use strict';
const {NativeInput}=require('../src/cli/native-input.cjs');
const {InterruptController}=require('../src/cli/interrupt.cjs');
const {OwnedWork}=require('../src/cli/owned-work.cjs');
const readline=require('node:readline');
let worker,controller,scenario,escalations=0,dispatches=0,acks=0;
const emit=value=>console.log(JSON.stringify(value));
const native=new NativeInput({onKey:(text,key)=>{if(key.name==='escape')controller?.escape({repeat:key.repeat});},onEvent:event=>{if(event.kind==='ready')emit({type:'READY'});if(event.kind==='stopped')emit({type:'RESTORED',...event});},onFailure:()=>{process.exitCode=1;emit({type:'FAILED'});}});
readline.createInterface({input:process.stdin}).on('line',async line=>{
 const command=JSON.parse(line);
 if(command.type==='CLOSE'){native.close();return;}
 if(command.type!=='START'||worker)return;
 scenario=command.scenario;acks=0;dispatches=0;escalations=0;
 worker=new OwnedWork({mode:'uncooperative',graceMs:1000,onEvent:event=>{if(event.type==='READY')emit({type:'RUNNING',sample:command.sample,scenario});}});
 controller=new InterruptController({acknowledge:()=>acks++,dispatch:()=>{dispatches++;worker.cancel();},escalate:()=>{escalations++;worker.escalate();}});
 controller.start({id:String(command.sample),kind:'owned-local'});
 const result=await worker.done;
 controller.confirm(String(command.sample),'CANCELLED_CONFIRMED');worker=null;
 emit({type:'RESULT',sample:command.sample,scenario,acks,dispatches,escalations,exited:result.pid,code:result.code});
});

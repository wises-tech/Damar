'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function record(input){
  const {root,phase,id,tool,source,ok,file,expected}=input;
  const dir=path.join(root,'cognition-v5','dispatch');
  fs.mkdirSync(dir,{recursive:true});
  const event={id,tool,phase,source,ok,at:Date.now(),scope:'dispatch_only',matched:null};
  if(phase==='returned'&&file&&/^[a-f0-9]{64}$/.test(expected)){
    event.scope='artifact_bytes';
    try{
      const fd=fs.openSync(file,'r');
      try{
        const st=fs.fstatSync(fd);
        if(!st.isFile()||st.size>64000000)throw Error('LIMIT');
        const buf=Buffer.alloc(65536),hash=crypto.createHash('sha256');
        let n,total=0;
        while((n=fs.readSync(fd,buf,0,buf.length,null))>0){
          if((total+=n)>64000000)throw Error('LIMIT');
          hash.update(buf.subarray(0,n));
        }
        event.digest=hash.digest('hex');
        event.matched=total===st.size&&event.digest===expected;
      }finally{fs.closeSync(fd)}
    }catch{event.gap='READBACK_UNAVAILABLE'}
  }
  if(phase==='returned'){
    if(!file&&/^[a-f0-9]{64}$/.test(expected)) event.gap='NO_LOCAL_TARGET';
    if(ok===false) event.next='DIAGNOSE_BEFORE_RETRY';
    else if(event.gap||event.matched===false) event.next='RECHECK_SOURCE';
    else if(event.matched===true) event.next='BYTES_ONLY';
    else if(/^(damar_control|workspace_shell|workspace_run|computer_use_act|organ_open|pandawa_delegate|damar\.assign_task)$/.test(tool))
      event.next='CHECK_POSTCONDITION_BEFORE_REPEAT';
    else event.next='NO_INDEPENDENT_OUTCOME';
  }
  const log=path.join(dir,'events.jsonl');
  if(fs.existsSync(log)&&fs.statSync(log).size>=2000000)
    fs.renameSync(log,path.join(dir,'previous.jsonl'));
  fs.appendFileSync(log,JSON.stringify(event)+'\n');
  return event;
}
if(require.main===module){
  try{process.stdout.write(JSON.stringify(record(JSON.parse(fs.readFileSync(0,'utf8')))))}
  catch{process.stdout.write('{}')}
}
module.exports={record};

'use strict';
const fs=require('node:fs'),path=require('node:path');
const pty=require('C:/Workspace/Damar/node_modules/node-pty');
const root=path.resolve(__dirname,'..');
const originalW5=process.argv.includes('--w5');
const scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/interactive-service-');
async function main(){
 let runtime,term;
 try{
  const session=path.join(scratch,'private');
  const exitReceipt=path.join(scratch,'native-child-exit.txt');
   const launch="Start-Sleep -Seconds 2; & '"+path.join(root,'inherited-v53/node.exe')+"' '"+path.join(root,'tests/native-cli-supervisor.cjs')+"' '"+(originalW5?'w5-main.cjs':'main.cjs')+"' '"+session+"' '"+exitReceipt+"'; exit $LASTEXITCODE";
  // Allocate ConPTY before the service installs its process-local filesystem write guard.
  term=pty.spawn('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',['-NoLogo','-NoProfile','-Command',launch],{cols:120,rows:40,cwd:root,env:process.env,useConpty:true});
  runtime=await require(path.join(root,'inherited-v53/src/r7r3/launcher.cjs')).start({directory:path.join(scratch,'private'),root:path.join(root,'inherited-v53'),port:29623});
  const result=await new Promise((resolve,reject)=>{
   let phase='start',buffer='',planId,timeout;
   const checks=[];
   timeout=setTimeout(()=>{fs.writeFileSync(path.join(scratch,'timeout.json'),JSON.stringify({phase,buffer,checks},null,2));term.kill();reject(Error('INTERACTIVE_TIMEOUT'));},20000);
   const send=(next,text)=>{phase=next;buffer='';setTimeout(()=>term.write(text+'\r'),50);};
   term.onData(data=>{
    buffer+=data;
    const ready=originalW5?/Enter (?:send|kirim)/.test(buffer):buffer.includes('DAMAR >');
    if(phase==='start'&&ready)send('plan','plan synthetic interactive service probe');
    else if(phase==='plan'&&buffer.includes('ACKNOWLEDGED')&&ready){
     planId=runtime.service.snapshot().plans[0]?.planId;
     if(!planId)return;
     checks.push('typed synthetic plan acknowledged');send('dismiss','approve '+planId+' 1');
    }else if(phase==='dismiss'&&buffer.includes(originalW5?'Approval required':'Type OWNER CONFIRM')){
     phase='dismissed';buffer='';term.write('\x1b');
    }else if(phase==='dismissed'&&buffer.includes('OWNER_CONFIRMATION_CANCELLED')&&ready){
     if(runtime.service.snapshot().approvals.length){clearTimeout(timeout);term.kill();reject(Error('DISMISSED_APPROVAL_DISPATCHED'));return;}
     checks.push('Esc dismisses Owner prompt without privileged mutation');send('approve','approve '+planId+' 1');
    }else if(phase==='approve'&&buffer.includes(originalW5?'Approval required':'Type OWNER CONFIRM')){
     if(originalW5){phase='approved';buffer='';term.write('\x1b[A');setTimeout(()=>term.write('\r'),100);}else send('approved','OWNER CONFIRM');
    }
    else if(phase==='approved'&&buffer.includes('ACKNOWLEDGED')&&ready){
     checks.push('distinct typed Owner confirmation accepted');send('execute','execute '+planId+' 1');
    }else if(phase==='execute'&&buffer.includes('ACKNOWLEDGED')&&(/status +QUEUED/.test(buffer)||buffer.includes('"status": "QUEUED"'))&&runtime.service.snapshot().jobs.length===1&&ready){
     checks.push('requester execute uses memory-only grant');send('verify','verify '+planId+' 1');
    }else if(phase==='verify'&&(/verified +true/.test(buffer)||buffer.includes('"verified": true'))&&ready){
     checks.push('typed verify confirms real digest');send('exit','exit');
    }
   });
    term.onExit(({exitCode})=>{
     const deadline=Date.now()+2000;
     const readReceipt=()=>{
      let receipt=null;try{const record=JSON.parse(fs.readFileSync(exitReceipt,'utf8'));if(record.kind==='child-exit'&&Number.isInteger(record.code)&&record.signal===null)receipt=record.code;}catch{}
      if(receipt===null&&Date.now()<deadline){setTimeout(readReceipt,25);return;}
      let shellAlive=false;try{process.kill(term.pid,0);shellAlive=true;}catch{}
      if(shellAlive&&Date.now()<deadline){setTimeout(readReceipt,25);return;}
      fs.writeFileSync(path.join(scratch,'exit-transcript.txt'),buffer);
      clearTimeout(timeout);resolve({pass:phase==='exit'&&receipt===0&&!shellAlive,nativeCallbackExitCode:exitCode??null,childExitReceipt:receipt,shellPid:term.pid,shellAliveAfterReceiptWait:shellAlive,checks,phase});
     };
     readReceipt();
    });
  });
  const report={run:'CONTINUATION',classification:'NATIVE_CONPTY_REAL_SERVICE',interface:originalW5?'ORIGINAL_W5_RENDERER':'ENGINEERING_LINE',physicalTyping:'NOT_RUN',visibleWindowInspection:'NOT_RUN',...result};
  fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,evidence:path.join(scratch,'result.json')}));
  if(!report.pass)process.exitCode=1;
 }finally{await runtime?.stop();setTimeout(()=>process.exit(process.exitCode||0),100);}
}
main().catch(error=>{fs.writeFileSync(path.join(scratch,'failure.json'),JSON.stringify({code:error.code,message:/^[A-Z0-9_]+$/.test(error.message)?error.message:error.name,stackLocations:error.stack?.split('\n').slice(1)},null,2));console.error(/^[A-Z_]+$/.test(error.message)?error.message:error.name);process.exitCode=1;});

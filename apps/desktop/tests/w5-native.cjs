'use strict';
const fs=require('node:fs'),path=require('node:path'),pty=require('C:/Workspace/Damar/node_modules/node-pty');
const root=path.resolve(__dirname,'..'),directory=process.argv[2];
if(!directory||!path.isAbsolute(directory))throw Error('EVIDENCE_DIRECTORY_REQUIRED');
const term=pty.spawn(path.join(root,'inherited-v53/node.exe'),[path.join(root,'src/cli/w5-main.cjs')],{cols:140,rows:40,cwd:root,env:process.env,useConpty:true});
let buffer='',phase=0,timedOut=false;const checks=[];
const timer=setTimeout(()=>{timedOut=true;term.kill();},15000);
term.onData(data=>{
 buffer+=data;
 if(phase===0&&buffer.includes('Super AI Agent')&&buffer.includes('Context')){checks.push('original W5 header and context rail rendered');phase=1;buffer='';term.write('diagnostic\r');}
 else if(phase===1&&buffer.includes('owned diagnostic ready')){checks.push('typed command starts actual owned worker through shared engine');phase=2;buffer='';term.write('\x1b');}
 else if(phase===2&&buffer.includes('CANCELLED_CONFIRMED')){checks.push('Esc stops worker and original frame shows confirmed result');phase=3;buffer='';term.resize(100,30);setTimeout(()=>term.write('exit\r'),200);}
});
term.onExit(result=>{clearTimeout(timer);fs.writeFileSync(path.join(directory,'w5-native-diagnostic-'+Date.now()+'.json'),JSON.stringify({run:'CONTINUATION_W5_FIDELITY',classification:'NATIVE_CONPTY_EXACT_ORIGINAL_RENDERER',checks,exit:result,timedOut,pass:phase===3&&result.exitCode===0&&!timedOut,visualInspection:'NOT_RUN',transcript:buffer},null,2));setTimeout(()=>process.exit(0),100);});

'use strict';
const fs=require('node:fs'),path=require('node:path'),{performance}=require('node:perf_hooks');
const pty=require('C:/Workspace/Damar/node_modules/node-pty');
const root=path.resolve(__dirname,'..');
const outputDirectory=process.argv[2];
const blocked=process.argv.includes('--blocked');
const double=process.argv.includes('--double');
const command=blocked?'diagnostic blocked\r':'diagnostic\r';
if(!outputDirectory||!path.isAbsolute(outputDirectory))throw Error('EXPLICIT_EVIDENCE_DIRECTORY_REQUIRED');
fs.mkdirSync(outputDirectory,{recursive:true});
const term=pty.spawn(path.join(root,'inherited-v53/node.exe'),[path.join(root,'src/cli/main.cjs')],{cols:80,rows:24,cwd:root,env:process.env,useConpty:true});
let buffer='',phase='start',at=0,ack=null,dispatch=null,timedOut=false;
const samples=[];
const timeout=setTimeout(()=>{timedOut=true;term.kill();},30000);
term.onData(data=>{
 buffer+=data;
 if(phase==='start'&&buffer.includes('DAMAR >')){phase='ready';buffer='';term.write(command);}
 if(phase==='ready'&&buffer.includes('owned diagnostic ready;')){
  phase='ack';buffer='';setTimeout(()=>{at=performance.now();term.write('\x1b');if(double)setTimeout(()=>term.write('\x1b'),150);},30);
 }
 if(phase==='ack'&&buffer.includes('Interrupt requested')){ack=performance.now()-at;phase='stop';}
 if(phase==='stop'&&dispatch===null&&buffer.includes('Cancel dispatched'))dispatch=performance.now()-at;
 if(phase==='stop'&&buffer.includes('CANCELLED_CONFIRMED')&&buffer.includes('DAMAR >')){
  samples.push({ackMs:ack,dispatchObservedMs:dispatch,confirmedPromptMs:performance.now()-at});buffer='';dispatch=null;
  if(samples.length<30){phase='ready';term.write(command);}else{phase='exit';term.write('exit\r');}
 }
});
term.onExit(({exitCode})=>{
 clearTimeout(timeout);
 const stats=key=>{const values=samples.map(x=>x[key]).sort((a,b)=>a-b);return {n:values.length,p50:values[Math.ceil(values.length*.5)-1]??null,p95:values[Math.ceil(values.length*.95)-1]??null,p99:values[Math.ceil(values.length*.99)-1]??null,max:values.at(-1)??null};};
 const report={run:'CONTINUATION',scenario:'actually running '+(blocked?'uncooperative':'cooperative')+' owned local worker',keySequence:double?'Esc then Esc after 150ms':'single Esc',terminal:'Windows native ConPTY',measurement:'native input write to ACK text, post-dispatch text and confirmed process exit plus prompt in ConPTY output; not display photons or human typing',load:'normal uncontrolled background',ack:stats('ackMs'),dispatch:stats('dispatchObservedMs'),stop:stats('confirmedPromptMs'),samples,exitCode,timedOut,pass:!timedOut&&exitCode===0&&samples.length===30};
 fs.writeFileSync(path.join(outputDirectory,blocked?(double?'blocked-double-esc.json':'blocked-single-esc.json'):'running-esc.json'),JSON.stringify(report,null,2));setTimeout(()=>process.exit(report.pass?0:1),100);
});

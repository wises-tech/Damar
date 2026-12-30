'use strict';
const fs=require('node:fs'),path=require('node:path'),{performance}=require('node:perf_hooks'),crypto=require('node:crypto');
const pty=require('C:/Workspace/Damar/node_modules/node-pty');
const root=path.resolve(__dirname,'..'),directory=process.argv[2],scenario=process.argv[3]||'cooperative';
if(!directory||!path.isAbsolute(directory)||!['cooperative','blocked-single','blocked-double','ctrl-c','loaded-resize','escape-storm'].includes(scenario))throw Error('INVALID_PROBE_ARGUMENTS');
fs.mkdirSync(directory,{recursive:true});
const receipt=path.join(directory,'child-exit.json');
const term=pty.spawn(path.join(root,'inherited-v53/node.exe'),[path.join(root,'tests/native-cli-supervisor.cjs'),'w5-main.cjs','-',receipt],{cols:120,rows:40,cwd:root,env:process.env,useConpty:true});
const samples=[];let buffer='',phase='start',at=0,ack=null,dispatch=null,operationId=null,timedOut=false,callbackExit=null,promptProbes=0;
const timer=setTimeout(()=>{timedOut=true;term.kill();},60000);
const load=scenario==='loaded-resize'?setInterval(()=>{const until=performance.now()+8;while(performance.now()<until)crypto.createHash('sha256').update('bounded-test-load').digest();try{term.resize(samples.length%2?100:140,samples.length%2?30:40);}catch{}},40):null;
const command=scenario.startsWith('blocked')||scenario==='escape-storm'?'diagnostic blocked\r':'diagnostic\r';
const start=()=>{phase='running';buffer='';ack=null;dispatch=null;term.write(command);};
term.onData(data=>{
 buffer+=data;
 if(phase==='start'&&/Enter (?:send|kirim)/.test(buffer))start();
 if(phase==='running'){
  const match=[...buffer.matchAll(/RUNNING ([a-f0-9-]{36}) owned diagnostic ready;/g)].findLast(item=>!samples.some(sample=>sample.operationId===item[1]));
   if(match){operationId=match[1];phase='key-pending';buffer='';setTimeout(()=>{phase='ack';at=performance.now();term.write(scenario==='ctrl-c'?'\x03':'\x1b');if(scenario==='blocked-double')setTimeout(()=>term.write('\x1b'),150);if(scenario==='escape-storm')for(let i=1;i<8;i++)setTimeout(()=>term.write('\x1b'),i*35);},30);}
 }
 if(phase==='ack'&&buffer.includes('Interrupt requested… '+operationId)){ack=performance.now()-at;phase='stop';}
 if(phase==='stop'&&dispatch===null&&buffer.includes('Cancel dispatched '+operationId))dispatch=performance.now()-at;
  if(phase==='stop'&&buffer.includes('CANCELLED_CONFIRMED '+operationId)&&/Enter (?:send|kirim)/.test(buffer)){
   samples.push({operationId,ackMs:ack,dispatchObservedMs:dispatch,confirmedPromptMs:performance.now()-at});
    phase='prompt-probe-pending';setTimeout(()=>{buffer='';phase='prompt-probe';term.write('usage\r');},scenario==='escape-storm'?350:0);
  }
  if(phase==='prompt-probe'&&buffer.includes('no-inference-dispatched')&&buffer.includes('current CLI process session only')){
   promptProbes++;phase='prompt-probe-drain';setTimeout(()=>{if(samples.length<30)start();else{phase='exit';buffer='';term.write('exit\r');}},100);
 }
});
term.onExit(result=>{
 callbackExit=result.exitCode??null;
 const deadline=Date.now()+2000;
 const finish=()=>{
  let record=null;try{record=JSON.parse(fs.readFileSync(receipt,'utf8'));}catch{}
  let alive=false;try{process.kill(term.pid,0);alive=true;}catch{}
  if((!record||alive)&&Date.now()<deadline){setTimeout(finish,25);return;}
   clearTimeout(timer);
   clearInterval(load);
  const stats=key=>{const values=samples.map(x=>x[key]).filter(Number.isFinite).sort((a,b)=>a-b);return {n:values.length,min:values[0]??null,p50:values[Math.ceil(values.length*.5)-1]??null,p95:values[Math.ceil(values.length*.95)-1]??null,p99:values[Math.ceil(values.length*.99)-1]??null,max:values.at(-1)??null};};
  const metrics={ack:stats('ackMs'),dispatch:stats('dispatchObservedMs'),stop:stats('confirmedPromptMs')};
   const complete=!timedOut&&phase==='exit'&&samples.length===30&&promptProbes===30&&new Set(samples.map(s=>s.operationId)).size===30&&record?.kind==='child-exit'&&record.code===0&&record.signal===null&&!alive;
  const target=complete&&metrics.ack.n===30&&metrics.dispatch.n===30&&metrics.ack.p95<=100&&metrics.ack.p99<=200&&metrics.dispatch.p95<=250&&metrics.stop.p95<=(scenario==='cooperative'||scenario==='ctrl-c'?1000:2000);
   const report={scenario,interface:'ORIGINAL_W5_PYTHON_RENDERER',terminal:'Windows native ConPTY, initial 120x40',measurement:'injection to output event; not photons or physical human input; prompt rendered, not yet independently type-probed',load:load?'runner 8ms SHA256 burst per 40ms plus 100/140-column resize':'normal uncontrolled background',autorepeatProvenance:'NOT_AVAILABLE_IN_VT_STREAM; storm is not key-up verified autorepeat',sourceSha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'src/cli/w5-input.cjs'))).digest('hex'),phase,timedOut,callbackExit,childExit:record,shellAlive:alive,...metrics,samples,complete,provisionalLatencyTargetPass:target,fullGatePass:false,missingCoverage:['output storm','natural completion race','key-up proven autorepeat','denied/unknown service mutation','complete native host matrix','independent child-leak inventory','usable prompt typing probe']};
   report.promptUsability={typedReadCommand:'usage',successfulRoundTrips:promptProbes,scope:'independent subsequent read dispatch after each cancelled operation; not physical typing'};
   report.missingCoverage=report.missingCoverage.filter(item=>item!=='usable prompt typing probe');
   report.measurement='injection to output event, not physical human input; restored prompt independently accepts subsequent usage command';
   fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(report,null,2));
  fs.writeFileSync(path.join(directory,'W5_ESC_NATIVE_LATENCY.csv'),'operationId,ackMs,dispatchObservedMs,confirmedPromptMs\n'+samples.map(s=>[s.operationId,s.ackMs,s.dispatchObservedMs,s.confirmedPromptMs].join(',')).join('\n')+'\n');
  fs.writeFileSync(path.join(directory,'final-transcript.txt'),buffer);
  process.exit(complete?0:1);
 };
 finish();
});

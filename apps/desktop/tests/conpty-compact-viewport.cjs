'use strict';
const fs=require('node:fs'),path=require('node:path');
const pty=require('C:/Workspace/Damar/node_modules/node-pty');
const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/compact-viewport-');
const noColor=process.argv.includes('--no-color'),env={...process.env,PYTHONIOENCODING:'utf-8'};
if(noColor)env.NO_COLOR='1';
const receipt=path.join(scratch,'child-exit.json');
const term=pty.spawn(path.join(root,'inherited-v53/node.exe'),[path.join(root,'tests/native-cli-supervisor.cjs'),'w5-main.cjs','-',receipt],{cols:20,rows:8,cwd:root,env,useConpty:true});
let output='',phase='prompt',prompts=0,timedOut=false;
const timer=setTimeout(()=>{timedOut=true;term.kill();},15000);
term.onData(data=>{
 output+=data;
 const count=(output.match(/Enter (?:send|kirim)/g)||[]).length;
 if(phase==='prompt'&&count>=1){phase='help';prompts=count;term.write('help\r');}
 else if(phase==='help'&&count>prompts){phase='exit';prompts=count;term.write('exit\r');}
});
term.onExit(async result=>{
 clearTimeout(timer);await new Promise(resolve=>setTimeout(resolve,200));
 let child=null;try{child=JSON.parse(fs.readFileSync(receipt,'utf8'));}catch{}
 const sgrCodes=[...output.matchAll(/\x1b\[([0-9;]*)m/g)].map(match=>match[1]);const colorStylesAbsent=sgrCodes.every(code=>code===''||code==='0');
 const report={classification:'W5_ORIGINAL_RENDERER_CONPTY_COMPACT_VIEWPORT',terminal:'ConPTY 20x8',colorMode:noColor?'NO_COLOR':'HOST_DEFAULT',colorStylesAbsent,sgrCodeCount:sgrCodes.length,sgrCodeSamples:[...new Set(sgrCodes)].slice(0,8),physicalInput:'NOT_RUN',visibleHostInspection:'NOT_RUN',commands:['help','exit'],promptReturnedAfterHelp:phase==='exit',childExit:child,outerExitCode:result.exitCode,timedOut,pass:!timedOut&&phase==='exit'&&child?.code===0&&child?.signal===null&&result.exitCode===0&&(!noColor||colorStylesAbsent),scope:'Automated ConPTY dimensions and command round trip, not human small-console acceptance'};
 fs.writeFileSync(require('./evidence-out.cjs')(noColor?'CONPTY_COMPACT_NO_COLOR.json':'CONPTY_COMPACT_VIEWPORT.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));process.exit(report.pass?0:1);
});

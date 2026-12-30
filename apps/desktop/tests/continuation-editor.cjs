'use strict';
const fs=require('node:fs'),path=require('node:path'),pty=require('C:/Workspace/Damar/node_modules/node-pty');
const root=path.resolve(__dirname,'..'),directory=process.argv[2];
if(!directory||!path.isAbsolute(directory))throw Error('EVIDENCE_DIRECTORY_REQUIRED');
fs.mkdirSync(directory,{recursive:true});
const term=pty.spawn(path.join(root,'inherited-v53/node.exe'),[path.join(root,'src/cli/main.cjs')],{cols:80,rows:24,cwd:root,env:process.env,useConpty:true});
let phase='start',buffer='',timedOut=false;const checks=[];
const timeout=setTimeout(()=>{timedOut=true;term.kill();},15000);
term.onData(data=>{
 buffer+=data;
 if(phase==='start'&&buffer.includes('DAMAR >')){phase='paste';buffer='';term.write('\x1b[200~Halo Indonesia\n👨‍👩‍👧‍👦 e\u0301\nexit\x1b[201~');setTimeout(()=>{if(phase==='paste'){checks.push('multiline Unicode bracketed paste remains draft; exit text not executed');term.resize(120,40);term.write('\x03');phase='clear';}},150);}
 else if(phase==='clear'&&buffer.includes('Input cleared.')){phase='help';buffer='';term.write('help\r');}
 else if(phase==='help'&&buffer.includes('candidateCloseReady')&&buffer.includes('DAMAR >')){checks.push('help after paste/resize/Ctrl+C');phase='history';buffer='';term.write('\x1b[A\r');}
 else if(phase==='history'&&buffer.includes('candidateCloseReady')&&buffer.includes('DAMAR >')){checks.push('Up history recalls safe command');phase='search';buffer='';term.write('\x12');term.write('help');term.write('\r');setTimeout(()=>term.write('\r'),80);}
 else if(phase==='search'&&buffer.includes('candidateCloseReady')&&buffer.includes('DAMAR >')){checks.push('Ctrl+R searches memory history and Enter accepts then submits');phase='exit';term.write('exit\r');}
});
term.onExit(({exitCode})=>{clearTimeout(timeout);const report={run:'CONTINUATION',classification:'NATIVE_CONPTY_EDITOR',checks,phase,exitCode,timedOut,pass:phase==='exit'&&exitCode===0&&!timedOut,visibleInspection:'NOT_RUN'};fs.writeFileSync(path.join(directory,'editor-native.json'),JSON.stringify(report,null,2));setTimeout(()=>process.exit(report.pass?0:1),100);});

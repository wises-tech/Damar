'use strict';
const fs=require('node:fs'),path=require('node:path');
const pty=require('C:/Workspace/Damar/node_modules/node-pty');
const directory=fs.mkdtempSync(path.join(__dirname,'../evidence/conpty-exit-probe-'));
const receipt=path.join(directory,'receipt.txt');
const command="[Console]::WriteLine('PROBE_READY'); Start-Sleep -Milliseconds 300; [IO.File]::WriteAllText('"+receipt+"','23'); exit 23";
const term=pty.spawn('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',['-NoLogo','-NoProfile','-Command',command],{cols:100,rows:30,cwd:path.resolve(__dirname,'..'),env:process.env,useConpty:true});
let output='',event=null;
term.onData(data=>{output+=data;});
term.onExit(result=>{event=result;});
setTimeout(()=>{
 let recorded=null;try{recorded=fs.readFileSync(receipt,'utf8');}catch{}
 const report={event,receipt:recorded,output,pass:event?.exitCode===23&&recorded==='23'};
 fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify({directory,...report}));
 process.exit(report.pass?0:1);
},2000);

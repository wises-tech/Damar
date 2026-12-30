'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const [entry,session,receipt]=process.argv.slice(2);
const root=path.resolve(__dirname,'..');
if(!['main.cjs','w5-main.cjs'].includes(entry)||!session||!receipt)throw Error('INVALID_PROBE_ARGUMENTS');
const child=spawn(path.join(root,'inherited-v53/node.exe'),[path.join(root,'src/cli',entry),...(session==='-'?[]:['--session',session])],{stdio:'inherit',shell:false});
child.once('error',()=>{fs.writeFileSync(receipt,JSON.stringify({kind:'spawn-error'}));process.exitCode=1;});
child.once('exit',(code,signal)=>{
 fs.writeFileSync(receipt,JSON.stringify({kind:'child-exit',code,signal,pid:child.pid}));
 process.exitCode=Number.isInteger(code)?code:1;
});

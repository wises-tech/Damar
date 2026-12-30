'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const pty=require('C:/Workspace/Damar/node_modules/node-pty');
const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/profile-native-');
const session=path.join(scratch,'private');fs.mkdirSync(session);
fs.writeFileSync(path.join(session,'session.json'),JSON.stringify({address:'http://127.0.0.1:29623',authority:'isolated-test'}));
async function launch(index,steps){
 const receipt=path.join(scratch,'exit-'+index+'.json');
 const term=pty.spawn(path.join(root,'inherited-v53/node.exe'),[path.join(root,'tests/native-cli-supervisor.cjs'),'w5-main.cjs',session,receipt],{cols:120,rows:40,cwd:root,env:process.env,useConpty:true});
 return new Promise((resolve,reject)=>{
  let buffer='',phase=0;
  const timer=setTimeout(()=>{term.kill();reject(Error('PROFILE_NATIVE_TIMEOUT'));},15000);
  term.onData(data=>{buffer+=data;if(!/Enter (?:send|kirim)/.test(buffer))return;
   if(phase===0||buffer.includes('APPLIED_PRIVATE_SESSION_PROFILE')){
    if(phase<steps.length){const command=steps[phase++];buffer='';setTimeout(()=>term.write(command+'\r'),100);}
   }
  });
  term.onExit(()=>{clearTimeout(timer);setTimeout(()=>{try{
   const result=JSON.parse(fs.readFileSync(receipt,'utf8'));assert.equal(result.code,0);assert.equal(result.signal,null);resolve();
  }catch(error){reject(error);}},200);});
 });
}
async function main(){
 // Appearance is stored only in DAMAR Core (cli.*). With no reachable Core the CLI must not write a divergent local copy:
 // the profile holds only core_session, unchanged across both runs.
 await launch(1,['themes emerald','banner static','exit']);
 const file=path.join(session,'cli-ui-settings.json');const before=fs.readFileSync(file,'utf8');
 assert.deepEqual(JSON.parse(before),{schema:1,core_session:session});
 await launch(2,['exit']);assert.equal(fs.readFileSync(file,'utf8'),before);
 const report={classification:'ACTUAL_W5_NATIVE_CLI_PRIVATE_PROFILE_RESTART',pass:true,checks:['without Core, theme/banner commands write no local appearance copy (Core is the only store)','both actual CLI processes exit zero','second CLI leaves the core_session-only profile unchanged','no Core mutation or inference requested'],scope:'ConPTY CLI launch, not full visible host acceptance',evidence:path.join(scratch,'result.json')};
 fs.writeFileSync(report.evidence,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().then(()=>process.exit(0)).catch(error=>{console.error(error.code||error.name);process.exit(1);});

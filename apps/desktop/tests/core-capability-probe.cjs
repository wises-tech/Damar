'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/core-capabilities-');
let stage='START';
async function main(){
 let runtime;const cases=[];
 try{
  runtime=await require(path.join(root,'inherited-v53/src/r7r3/launcher.cjs')).start({directory:path.join(scratch,'private'),root:path.join(root,'inherited-v53'),port:29623});
  for(const route of ['/api/mcp','/api/plugins','/api/skills','/api/r7r3/mcp','/api/r7r3/plugins','/api/r7r3/skills','/api/v1/console/mcp/servers','/api/v1/console/plugins','/api/v1/console/skills']){
   const reply=await fetch(runtime.address+route,{headers:{authorization:'Bearer '+runtime.credentials.owner},signal:AbortSignal.timeout(3000)});
   assert.equal(reply.status,404);await reply.text();cases.push({method:'GET',route,status:reply.status,available:false});
  }
  const status=await fetch(runtime.address+'/api/r7/supervisor/status');assert.equal(status.status,200);
  const state=await status.json();assert.equal(state.data.enabled,false);
  const cliState=await require('../src/cli/main.cjs').run('supervisor');assert.equal(cliState.enabled,false);
  const {ServiceClient}=require('../src/cli/service.cjs'),{CommandEngine,parseServiceCommand}=require('../src/cli/commands.cjs');
  const client=new ServiceClient({sessionDirectory:runtime.directory,intentDirectory:path.join(scratch,'catalog-intents')});
  const engine=new CommandEngine(client),catalogResults=[];
  for(const name of ['mcp','plugins','skills']){
   stage='CATALOG_'+name.toUpperCase();
   const result=await engine.dispatch(parseServiceCommand(name+' list'));assert.equal(result.state,'UNAVAILABLE');catalogResults.push({namespace:name,state:result.state,reason:result.reason});
  }
  assert.equal(client.intents.list().length,0);
  const report={classification:'ACTUAL_INHERITED_V53_CORE_CONTRACT_PROBE',cases,catalogResults,supervisor:{readAvailable:true,enabled:false,canonicalCliReadback:true},registryWrites:0,legacyManagersInstantiated:false,pass:true,scope:'Only tested active composition and nine candidate routes, including canonical source read-route candidates; not proof about all DAMAR installations; registry integration is unavailable, not successful'};
  fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,evidence:path.join(scratch,'result.json')}));
 }finally{await runtime?.stop();}
}
main().catch(error=>{console.error(JSON.stringify({stage,error:/^[A-Z_]+$/.test(error.message)?error.message:error.code||error.name}));process.exitCode=1;});

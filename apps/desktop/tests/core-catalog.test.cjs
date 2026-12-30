'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {project,readCatalog}=require('../src/cli/core-catalog.cjs');
const {CommandEngine,parseServiceCommand}=require('../src/cli/commands.cjs');
test('catalog and recovery read operations never classify as new remote mutations',()=>{
 const {isMutation}=require('../src/cli/commands.cjs');
   for(const name of ['agents','mcp','plugins','tools','skills','pending','reconcile'])assert.equal(isMutation(name),false);
 for(const name of ['plan','revise','approve','execute','cancel','verify','revoke'])assert.equal(isMutation(name),true);
});
test('Core catalog projection never forwards MCP commands, env, config or errors',()=>{
 const result=project('mcp',{success:true,data:{server:{exposed:1,total:2,destructiveHidden:true},clients:{running:1,bridged:1},servers:[{id:'fixture',online:true,tools:1,command:'private-command',env:{SECRET:'fixture-secret'},lastError:'fixture-secret'}]}});
 const text=JSON.stringify(result);assert.equal(text.includes('fixture-secret'),false);assert.equal(text.includes('private-command'),false);
 assert.deepEqual(result.servers,[{id:'fixture',online:true,tools:1}]);
});
test('Pandawa catalog projection uses Core health readback and drops descriptions, tools and connector details',()=>{
 const result=project('agents',{success:true,data:{agents:[
  {id:'puntadewa',entityId:'pandawa:puntadewa',label:'Puntadewa',online:true,kind:'worker',description:'private task',skills:['private skill'],tools:['private tool'],detail:'private URL'},
  {id:'damar',entityId:'damar',label:'Damar',online:true,kind:'reasoner'},
 ]}});
 assert.deepEqual(result.agents,[{id:'puntadewa',entityId:'pandawa:puntadewa',label:'Puntadewa',state:'ONLINE'}]);
 assert.equal(JSON.stringify(result).includes('private'),false);
 assert.throws(()=>project('agents',{success:true,data:{agents:[{id:'puntadewa',entityId:'pandawa:puntadewa',label:'Puntadewa\u202e spoof',online:true}]}}),/UNRECOGNIZED_CORE_CATALOG/);
});
test('Core catalog rejects malformed replies rather than inventing empty registries',()=>{
 for(const body of [{},{success:true,data:{plugins:[],total:1}},{success:true,data:{plugins:[{id:'bad\x1b',version:'1',toolCount:0}],total:1}},{success:true,data:{plugins:[{id:'fixture',version:'\x1b[31m',toolCount:0}],total:1}}])assert.throws(()=>project('plugins',body));
});
test('tools catalog exposes only a bounded identifier summary from the canonical tools route',()=>{
 const rows=Array.from({length:100},(_,i)=>({id:`plugin.tool_${i}`,pluginId:'plugin',description:'private description',parameters:{secret:'schema'},execute:'private execution'}));
 const result=project('tools',{success:true,data:{total:rows.length,tools:rows}});
 assert.deepEqual(result,{total:100,tools:rows.slice(0,64).map(({id,pluginId})=>({id,pluginId})),truncated:true});
 assert.equal(JSON.stringify(result).includes('private'),false);
 assert.throws(()=>project('tools',{success:true,data:{total:5000,tools:rows}}),/UNRECOGNIZED_CORE_CATALOG/);
 assert.throws(()=>project('tools',{success:true,data:{total:1,tools:[{id:'bad\x1b[31m',pluginId:'x'}]}}),/UNRECOGNIZED_CORE_CATALOG/);
});
test('missing Core catalog routes remain unavailable, including the live Skills registry',async()=>{
 const calls=[];const client={request:async(route,options)=>{calls.push({route,options});return {ok:false,status:404,body:{}};}};
 const engine=new CommandEngine(client);
  for(const name of ['mcp','plugins','tools']){const result=await engine.dispatch(parseServiceCommand(name+' list'));assert.equal(result.state,'UNAVAILABLE');assert.equal(result.reason,'ROUTE_NOT_MOUNTED_IN_ACTIVE_CORE');}
  const skills=await readCatalog(client,'skills');assert.equal(skills.state,'UNAVAILABLE');assert.equal(calls.length,4);
   assert.equal(calls[0].route,'/api/v1/console/mcp/servers');assert.ok(calls.every(call=>!call.options.method));
   assert.equal(calls[2].route,'/api/v1/console/tools');assert.equal(calls[3].route,'/api/r9/skills');
  assert.deepEqual(parseServiceCommand('agents list'),{action:'agents'});
   for(const name of ['agents','mcp','plugins','tools','skills'])for(const action of ['','install x','restart','execute x','list --owner'])assert.throws(()=>parseServiceCommand(name+' '+action),/CORE_CATALOG_LIST_ONLY/);
});
test('catalog authorization failures do not retry Owner or print server-provided private fields',async()=>{
 for(const status of [401,403,405,409,503]){
  let calls=0;
  const result=await readCatalog({request:async(route,options)=>{calls++;assert.equal(options.role,'requester');return {ok:false,status,body:{message:'fixture-private-value',data:{env:{SECRET:'fixture-private-value'}}}};}},'plugins');
  assert.equal(result.state,'UNAVAILABLE');assert.equal(calls,1);assert.equal(JSON.stringify(result).includes('fixture-private-value'),false);
 }
});

test('safety, memory and context projections keep counts/states only and never leak host, paths or URLs',()=>{
 const {project}=require('../src/cli/core-catalog.cjs');
 const safety=project('safety',{success:true,data:{stopped:false,reason:'x',actor:'owner-secret',engaged:false,policy:{authorizations:{a:1},enforcement:{enabled:false}},risk:{total:66,destructive:23,safe:43}}});
 assert.deepEqual([safety.killSwitch,safety.standingAuthorizations,safety.toolRisk.destructive],['RUNNING',1,23]);
 assert.ok(!JSON.stringify(safety).includes('owner-secret'));
 const memory=project('memory',{success:true,data:{memories:{total:3,pinned:1,sensitive:2},entities:{total:4},documents:{total:5},embeddings:{available:false,baseUrl:'http://10.0.0.5:1234'},database:'C:\\Users\\owner\\memory.db'}});
 assert.equal(memory.memories,3);assert.ok(!/memory\.db|10\.0\.0\.5/.test(JSON.stringify(memory)));
 const context=project('context',{success:true,data:{system:{host:'OwnerPC'},ai:{platform:'Custom (OpenAI-compatible)',model:'damar-offline-fixture-a'},memory:{memories:0,entities:0},integrations:{total:0,online:0},agents:{agents:[{id:'damar',online:true},{id:'x',online:false}]},people:{configured:true}}});
 assert.equal(context.agentsOnline,1);assert.equal(context.contextWindowOccupancy,'UNAVAILABLE_NOT_REPORTED_BY_CORE');
 assert.ok(!JSON.stringify(context).includes('OwnerPC'));
 for(const ns of ['safety','memory','context'])assert.throws(()=>project(ns,{success:true,data:{}}),/UNRECOGNIZED_CORE_CATALOG/);
 assert.equal(project('context',{success:true,data:{ai:{platform:'a\u202eb',model:'m'}}}).provider,'UNKNOWN');
});

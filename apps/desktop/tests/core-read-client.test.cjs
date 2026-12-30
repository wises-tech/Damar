'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {CoreReadClient,loopbackUrl}=require('../src/cli/core-read-client.cjs');
const {CommandEngine,parseServiceCommand}=require('../src/cli/commands.cjs');

test('canonical Core read client pins loopback URLs and rejects API mutations or arbitrary routes',async()=>{
 assert.equal(loopbackUrl(undefined),'http://127.0.0.1:29623');
 assert.equal(loopbackUrl('https://[::1]:3443'),'https://[::1]:3443');
 for(const url of ['https://example.com','http://127.0.0.1:3000/private','http://user@127.0.0.1','http://127.0.0.1/?token=x','ftp://127.0.0.1'])assert.throws(()=>loopbackUrl(url),/CORE_ENDPOINT_INVALID/);
 const client=new CoreReadClient({token:'secret',transport:async()=>{throw Error('must not dispatch');}});
 await assert.rejects(client.request('/api/v1/console/orchestrate',{method:'POST',body:{request:'do it'}}),/CORE_ROUTE_DENIED/);
 await assert.rejects(client.request('/api/v1/console/agents/extra'),/CORE_ROUTE_DENIED/);
 await assert.rejects(client.request('/api/v1/console/tools?plugin=x'),/CORE_ROUTE_DENIED/);
});

test('canonical Core read client keeps the Owner token in a bounded allowlisted request only',async()=>{
 let capture;
 const client=new CoreReadClient({baseUrl:'http://127.0.0.1:3001',token:'owner-token-not-for-renderer',transport:async(url,options)=>{
  capture={url,options};return new Response(JSON.stringify({success:true,data:{agents:[{id:'puntadewa',entityId:'pandawa:puntadewa',label:'Puntadewa',online:true,kind:'worker',description:'private',skills:['secret'],detail:'private'}]}}),{status:200,headers:{'content-type':'application/json'}});
 }});
 const result=await client.request('/api/v1/console/agents');
 assert.equal(result.ok,true);assert.equal(result.body.data.agents[0].description,'private');
 assert.equal(capture.url,'http://127.0.0.1:3001/api/v1/console/agents');
 assert.equal(capture.options.headers.authorization,'Bearer owner-token-not-for-renderer');
 assert.equal(capture.options.redirect,'error');assert.equal(capture.options.method,'GET');
});

test('missing Core token reports unavailable without attempting network access',async()=>{
 let requests=0;const client=new CoreReadClient({baseUrl:'http://127.0.0.1:3000',token:'',transport:async()=>{requests++;}});
 const result=await client.request('/api/v1/console/plugins');
 assert.equal(result.ok,false);assert.equal(result.status,401);assert.equal(requests,0);
 const catalog=await new CommandEngine(null,{coreClient:client}).dispatch(parseServiceCommand('agents list'));
 assert.equal(catalog.state,'UNAVAILABLE');assert.equal(catalog.reason,'CORE_AUTHORIZATION_REQUIRED');assert.equal(requests,0);
});

test('invalid or rejected Core credentials never reach transport or error output',async()=>{
 let requests=0;
 for(const token of ['secret\r\nX-Injected: yes','x'.repeat(4097)]){
  const client=new CoreReadClient({baseUrl:'http://127.0.0.1:3000',token,transport:async()=>{requests++;}});
  const result=await client.request('/api/v1/console/agents');
  assert.equal(result.status,401);assert.equal(requests,0);
 }
 const failing=new CoreReadClient({baseUrl:'http://127.0.0.1:3000',token:'secret-fixture',transport:async()=>{throw Error('secret-fixture internal failure');}});
 const result=await failing.request('/api/v1/console/agents');
 assert.equal(result.status,503);assert.equal(JSON.stringify(result).includes('secret-fixture'),false);
});

test('authenticated agent catalog dispatch projects the canonical response and hides authorization bodies',async()=>{
 let routeSeen,requestSeen;
 const client=new CoreReadClient({baseUrl:'http://127.0.0.1:3000',token:'fixture-token',transport:async(url,request)=>{
  routeSeen=url;requestSeen=request;
  return new Response(JSON.stringify({success:true,data:{agents:[
   {id:'puntadewa',entityId:'pandawa:puntadewa',label:'Puntadewa',online:true,skills:['not-forwarded'],description:'not-forwarded'},
   {id:'damar',entityId:'damar',label:'Damar',online:true},
  ]}}),{status:200});
 }});
 const result=await new CommandEngine(null,{coreClient:client}).dispatch(parseServiceCommand('agents list'));
 assert.deepEqual(result.data.agents,[{id:'puntadewa',entityId:'pandawa:puntadewa',label:'Puntadewa',state:'ONLINE'}]);
 assert.equal(routeSeen,'http://127.0.0.1:3000/api/v1/console/agents');
 assert.equal(requestSeen.method,'GET');assert.equal(requestSeen.headers.authorization,'Bearer fixture-token');
 assert.equal(JSON.stringify(result).includes('not-forwarded'),false);

 const deniedClient=new CoreReadClient({baseUrl:'http://127.0.0.1:3000',token:'fixture-token',transport:async()=>new Response(JSON.stringify({message:'private-owner-error',details:{token:'private-owner-error'}}),{status:401})});
 const denied=await new CommandEngine(null,{coreClient:deniedClient}).dispatch(parseServiceCommand('agents list'));
 assert.equal(denied.state,'UNAVAILABLE');assert.equal(denied.reason,'CORE_AUTHORIZATION_REQUIRED');
 assert.equal(JSON.stringify(denied).includes('private-owner-error'),false);
});

test('tools list uses only the canonical authenticated GET and returns a capped safe summary',async()=>{
 let captured;
 const entries=Array.from({length:100},(_,i)=>({id:`plugin.tool_${i}`,pluginId:'plugin',description:'not-forwarded-secret',parameters:{secret:'not-forwarded-secret'}}));
 const client=new CoreReadClient({baseUrl:'http://127.0.0.1:3000',token:'fixture-token',transport:async(url,request)=>{
  captured={url,request};return new Response(JSON.stringify({success:true,data:{total:entries.length,tools:entries}}),{status:200});
 }});
 const result=await new CommandEngine(null,{coreClient:client}).dispatch(parseServiceCommand('tools list'));
 assert.equal(captured.url,'http://127.0.0.1:3000/api/v1/console/tools');
 assert.equal(captured.request.method,'GET');assert.equal(captured.request.headers.authorization,'Bearer fixture-token');
 assert.equal(result.state,'READ_ONLY');assert.equal(result.data.total,100);assert.equal(result.data.tools.length,64);assert.equal(result.data.truncated,true);
 assert.deepEqual(result.data.tools[0],{id:'plugin.tool_0',pluginId:'plugin'});
 assert.equal(JSON.stringify(result).includes('not-forwarded-secret'),false);
});

test('session console credential is used only when no explicit token is provided and malformed files fail closed',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'damar-core-cred-'));
 try{
  let seen;const transport=async(url,request)=>{seen=request.headers.authorization;return new Response(JSON.stringify({success:true,data:{tools:[],total:0}}),{status:200});};
  fs.writeFileSync(path.join(dir,'console-credentials.json'),JSON.stringify({console:'session-fixture'}));
  await new CoreReadClient({token:'',sessionDirectory:dir,transport}).request('/api/v1/console/tools');
  assert.equal(seen,'Bearer session-fixture');
  await new CoreReadClient({token:'explicit-fixture',sessionDirectory:dir,transport}).request('/api/v1/console/tools');
  assert.equal(seen,'Bearer explicit-fixture');
  fs.writeFileSync(path.join(dir,'console-credentials.json'),'{not json');
  let sent=0;const r=await new CoreReadClient({token:'',sessionDirectory:dir,transport:async()=>{sent++;}}).request('/api/v1/console/tools');
  assert.deepEqual([r.status,sent],[401,0]);
  fs.writeFileSync(path.join(dir,'console-credentials.json'),JSON.stringify({console:'a\r\nInjected: x'}));
  const r2=await new CoreReadClient({token:'',sessionDirectory:dir,transport:async()=>{sent++;}}).request('/api/v1/console/tools');
  assert.deepEqual([r2.status,sent],[401,0]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

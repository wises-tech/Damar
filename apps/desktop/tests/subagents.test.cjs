'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {parseServiceCommand,isMutation}=require('../src/cli/commands.cjs');
const {dispatch}=require('../src/cli/subagents.cjs');
const hud=require('../src/cli/hud-state.cjs');
const RUN='run_'+'a'.repeat(32);
function fakeClient(responses){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'damar-subagent-'));const calls=[];
 return {dir,calls,client:{sessionDirectory:dir,sessionId:'b'.repeat(64),async r9(route,opts={}){calls.push({route,...opts});const r=responses.shift();if(r instanceof Error)throw r;return r;}}};
}
const run=(state,extra={})=>({runId:RUN,requestId:'req_x',worker:'puntadewa',state,...extra});
test('subagent and provider parsing is exact and marks mutation per operation',()=>{
 assert.deepEqual(parseServiceCommand('/subagent list'),{action:'subagent',op:'list',mutating:false});
 const p=parseServiceCommand('subagent run sadewa verify synthetic input');
 assert.deepEqual([p.op,p.worker,p.task,isMutation(p)],['run','sadewa','verify synthetic input',true]);
 assert.equal(isMutation(parseServiceCommand('provider status')),false);
 assert.equal(parseServiceCommand('provider use offline-fixture-b').provider,'offline-fixture-b');
 assert.deepEqual(parseServiceCommand('provider use my-router some-model'),{action:'provider',op:'use',provider:'my-router',model:'some-model',mutating:true});
 assert.deepEqual(parseServiceCommand('connect local-lab http://127.0.0.1:1234/v1 --key-env MY_KEY'),{action:'connect',op:'connect',provider:'local-lab',baseUrl:'http://127.0.0.1:1234/v1',keyEnv:'MY_KEY',mutating:true});
 assert.equal(parseServiceCommand('model').op,'pick');assert.equal(parseServiceCommand('model use damar-offline-fixture-a-mini').model,'damar-offline-fixture-a-mini');
 for(const line of ['subagent run colony x','subagent run puntadewa a\x1bb','subagent cancel run_x','provider use Open Router','subagent','provider','subagent list extra','connect bad id','connect my-router --key-env lower','provider allow x 366','provider remove','provider rename x','model use','model use a b'])
  assert.throws(()=>parseServiceCommand(line),/SUBAGENT_USAGE|PROVIDER_USAGE|CONNECT_USAGE|MODEL_USAGE|SYNTHETIC_TEXT_REQUIRED/);
 assert.equal(parseServiceCommand('subagentx list'),null);
});
test('run requires Owner confirmation and never dispatches when declined',async()=>{
 const {client,calls}=fakeClient([]);
 await assert.rejects(dispatch(client,parseServiceCommand('subagent run janaka synthetic'),{confirmOwner:async()=>false}),/OWNER_CONFIRMATION_CANCELLED/);
 assert.equal(calls.length,0);
});
test('accepted run clears hold; lost response keeps durable hold and never replays',async()=>{
 const ok=fakeClient([{ok:true,status:202,body:{success:true,data:run('ACCEPTED')}}]);
 const a=await dispatch(ok.client,parseServiceCommand('subagent run puntadewa synthetic'),{confirmOwner:async()=>true});
 assert.equal(a.state,'ACCEPTED');assert.equal(ok.calls[0].role,'owner');assert.equal(ok.calls[0].body.cliSession,'b'.repeat(64));
 assert.deepEqual(fs.readdirSync(path.join(ok.dir,'cli-subagent-intents')),[]);
 const lost=fakeClient([Error('SERVICE_RESPONSE_UNAVAILABLE')]);
 const u=await dispatch(lost.client,parseServiceCommand('subagent run puntadewa synthetic'),{confirmOwner:async()=>true});
 assert.equal(u.state,'OUTCOME_UNKNOWN_HELD');assert.equal(lost.calls.length,1);
 assert.deepEqual(fs.readdirSync(path.join(lost.dir,'cli-subagent-intents')),[u.requestId+'.json']);
  const notFound=await dispatch({...lost.client,r9:async()=>({ok:true,status:200,body:{success:true,data:{runs:[]}}})},parseServiceCommand('subagent reconcile '+u.requestId),{});
  assert.equal(notFound.state,'NOT_FOUND_HELD');
  const delayed={...lost.client,calls:[],async r9(route,opts={}){this.calls.push({route,...opts});
   return {ok:true,status:200,body:{success:true,data:{runs:this.calls.length===1?[]:[run('ACCEPTED',{requestId:u.requestId})]}}};}};
  const late=await dispatch(delayed,parseServiceCommand('subagent reconcile '+u.requestId),{});
  assert.equal(late.state,'RECONCILED','a delayed Core acceptance is found during the bounded retry window');
  assert.ok(delayed.calls.length>=2);
  assert.deepEqual(fs.readdirSync(path.join(lost.dir,'cli-subagent-intents')),[]);
  const found=await dispatch({...lost.client,r9:async()=>({ok:true,status:200,body:{success:true,data:{runs:[run('COMPLETED',{requestId:u.requestId})]}}})},parseServiceCommand('subagent reconcile '+u.requestId),{});
 assert.equal(found.state,'RECONCILED');assert.deepEqual(fs.readdirSync(path.join(lost.dir,'cli-subagent-intents')),[]);
 const server=fakeClient([{ok:false,status:503,body:null}]);
 assert.equal((await dispatch(server.client,parseServiceCommand('subagent run puntadewa s'),{confirmOwner:async()=>true})).state,'OUTCOME_UNKNOWN_HELD');
 const rejected=fakeClient([{ok:false,status:409,body:null}]);
 assert.equal((await dispatch(rejected.client,parseServiceCommand('subagent run puntadewa s'),{confirmOwner:async()=>true})).state,'REJECTED');
 assert.deepEqual(fs.readdirSync(path.join(rejected.dir,'cli-subagent-intents')),[]);
});
test('malformed or hostile readback is rejected and HUD only reflects Core states',async()=>{
 const bad=fakeClient([{ok:true,status:200,body:{success:true,data:{runs:[{runId:'x',state:'COMPLETED'}]}}}]);
 await assert.rejects(dispatch(bad.client,parseServiceCommand('subagent list'),{}),/UNRECOGNIZED_SUBAGENT_READBACK/);
 // A well-formed run id with a state Core never emits (e.g. a forged success) must also be refused.
 const forged=fakeClient([{ok:true,status:200,body:{success:true,data:{runs:[run('VERIFIED_BY_AGENT')]}}}]);
 await assert.rejects(dispatch(forged.client,parseServiceCommand('subagent list'),{}),/UNRECOGNIZED_SUBAGENT_READBACK/);
 const esc=fakeClient([{ok:true,status:200,body:{success:true,data:{runs:[run('COMPLETED',{outputPreview:'a\x1b[2Jb‮'})]}}}]);
 const l=await dispatch(esc.client,parseServiceCommand('subagent list'),{});
 assert.ok(!/[\x1b‮]/.test(l.runs[0].outputPreview));
 const h=hud.createHud();hud.updateHud(h,'subagent',l);
 assert.deepEqual(hud.projection(h).subagentRuns,[{runId:RUN,worker:'puntadewa',state:'COMPLETED',cancelRequested:false}]);
 hud.updateHud(h,'subagent',{state:'CANCEL_REQUESTED',run:run('RUNNING',{cancelRequested:true})});
 assert.deepEqual(hud.projection(h).subagentRuns[0],{runId:RUN,worker:'puntadewa',state:'RUNNING',cancelRequested:true});
});
test('provider use is Owner-gated, persists only Core-confirmed selections and surfaces Core refusals with a hint',async()=>{
 const f=fakeClient([{ok:true,status:200,body:{success:true,data:{active:'offline-fixture-b',model:'m',executable:true}}}]);
 await assert.rejects(dispatch(f.client,parseServiceCommand('provider use offline-fixture-b'),{confirmOwner:async()=>false}),/OWNER_CONFIRMATION_CANCELLED/);
 assert.equal(f.calls.length,0);
 const ok=await dispatch(f.client,parseServiceCommand('provider use offline-fixture-b'),{confirmOwner:async()=>true});
 assert.deepEqual([ok.state,ok.provider,ok.persist],['SELECTED','offline-fixture-b',{provider:'offline-fixture-b',model:'m'}]);
 const refused=fakeClient([{ok:false,status:400,body:{success:false,error:'UNKNOWN_PROVIDER'}}]);
 const r=await dispatch(refused.client,parseServiceCommand('provider use openrouter'),{confirmOwner:async()=>true});
 assert.equal(r.state,'REJECTED');assert.equal(r.error,'UNKNOWN_PROVIDER');assert.match(r.hint,/connect/);assert.equal(r.persist,undefined);
 const live=fakeClient([{ok:true,status:200,body:{success:true,data:{active:'my-router',model:'x',executable:false}}}]);
 const l=await dispatch(live.client,parseServiceCommand('provider use my-router x'),{confirmOwner:async()=>true});
 assert.equal(l.executable,false);assert.match(l.notice,/no model grant yet.*Control > Providers/);
});

test('connection management commands parse exactly',()=>{
 assert.deepEqual(parseServiceCommand('provider allow my-router'),{action:'provider',op:'allow',provider:'my-router',days:30,mutating:true});
 assert.deepEqual(parseServiceCommand('provider allow my-router 365').days,365);
 assert.deepEqual(parseServiceCommand('provider rename my-router Home router'),{action:'provider',op:'rename',provider:'my-router',label:'Home router',mutating:true});
 assert.deepEqual(parseServiceCommand('provider remove my-router'),{action:'provider',op:'remove',provider:'my-router',mutating:true});
 assert.deepEqual(parseServiceCommand('connect openai --key-env OPENAI_API_KEY'),{action:'connect',op:'connect',provider:'openai',baseUrl:undefined,keyEnv:'OPENAI_API_KEY',mutating:true});
});
function providerCore(providers,posts){
 const presets=[{id:'openai',label:'OpenAI',baseUrl:'https://api.openai.com/v1',keyRequired:true},{id:'ollama',label:'Ollama (this computer)',baseUrl:'http://127.0.0.1:11434/v1',keyRequired:false},{id:'custom',label:'Custom',baseUrl:'',keyRequired:false}];
 return {r9:async(route,o={})=>{
  if(!o.method)return {ok:true,status:200,body:{success:true,data:{active:providers[0]?.id||null,model:null,executable:false,liveInferenceAuthorized:false,presets,onboarding:providers.length?null:'CONNECT_A_PROVIDER',providers}}};
  posts.push([route,o.body]);return {ok:true,status:200,body:{success:true,data:{id:o.body.provider,models:3,grantStatus:'none',configurationVersion:'v2'}}};
 }};
}
test('connect: presets prefill a new connection (never auto-connected), remote presets need a key, unknown names need a URL',async()=>{
 const posts=[],client=providerCore([],posts),ok=async()=>true;
 const pick=await dispatch(client,parseServiceCommand('connect'),{confirmOwner:ok});
 assert.equal(pick.pick.title,'Connect a provider (none connected yet)');assert.deepEqual(pick.pick.ids,['openai','ollama']);assert.equal(posts.length,0);
 const noKey=await dispatch(client,parseServiceCommand('connect openai'),{confirmOwner:ok,env:{}});
 assert.equal(noKey.error,'PROVIDER_AUTH_REQUIRED');assert.match(noKey.hint,/--key-env/);
 const r=await dispatch(client,parseServiceCommand('connect openai --key-env K'),{confirmOwner:ok,env:{K:'synthetic'}});
 assert.equal(r.state,'CONNECTED');assert.match(r.next,/provider allow openai/);
 assert.deepEqual(posts[0],['/api/r9/connect',{provider:'openai',baseUrl:'https://api.openai.com/v1',label:'OpenAI',apiKey:'synthetic'}]);
 await dispatch(client,parseServiceCommand('connect ollama'),{confirmOwner:ok});
 assert.deepEqual(posts[1],['/api/r9/connect',{provider:'ollama',baseUrl:'http://127.0.0.1:11434/v1',label:'Ollama (this computer)'}]);
 const unknown=await dispatch(client,parseServiceCommand('connect my-router'),{confirmOwner:ok});
 assert.equal(unknown.error,'PROVIDER_URL_REQUIRED');assert.equal(posts.length,2);
});
test('provider allow grants * for this connection id + its base URL after Owner confirmation; rename and remove go to Core',async()=>{
 const posts=[],row={id:'my-router',label:'My router',kind:'live',baseUrl:'http://localhost:8080/v1',configurationVersion:'v1',grantStatus:'none'};
 const client=providerCore([row],posts),bindings=[];
 await assert.rejects(dispatch(client,parseServiceCommand('provider allow my-router 7'),{confirmOwner:async()=>false}),/OWNER_CONFIRMATION_CANCELLED/);
 const r=await dispatch(client,parseServiceCommand('provider allow my-router 7'),{confirmOwner:async b=>{bindings.push(b);return true;}});
 assert.equal(r.state,'ALLOWED');assert.match(bindings[0].planId,/every model of my-router \(http:\/\/localhost:8080\/v1\) for 7 days/);
 const [route,body]=posts[0];assert.equal(route,'/api/r9/provider/model-grant');
 assert.deepEqual([body.provider,body.baseUrl,body.model,body.expectedVersion],['my-router','http://localhost:8080/v1','*','v1']);
 assert.ok(body.expiresAt>Date.now()+6*86400000&&body.expiresAt<=Date.now()+7*86400000);
 await dispatch(client,parseServiceCommand('provider rename my-router Home'),{confirmOwner:async()=>true});
 await dispatch(client,parseServiceCommand('provider remove my-router'),{confirmOwner:async()=>true});
 assert.deepEqual(posts.slice(1),[['/api/r9/connect',{provider:'my-router',label:'Home',expectedVersion:'v1'}],['/api/r9/provider/remove',{provider:'my-router',expectedVersion:'v1'}]]);
 assert.equal((await dispatch(client,parseServiceCommand('provider allow nope'),{confirmOwner:async()=>true})).error,'UNKNOWN_PROVIDER');
});

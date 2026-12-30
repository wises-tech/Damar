'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {applyProvider}=require('../src/cli/subagents.cjs');
test('failure between connect and select survives CLI restart as a nonsecret receipt; reconciliation never replays',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'damar-apply-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const posts=[]; const key='synthetic-not-for-replay';
 const client={sessionDirectory:dir,r9:async(route,o={})=>{
  if(!o.method)return {ok:true,body:{data:{active:'my-router',liveInferenceAuthorized:false,providers:[{id:'my-router',kind:'live',baseUrl:'http://127.0.0.1:8080/v1',hasKey:true,keyRemembered:true,model:null}]}}};
  posts.push(route);
  if(route==='/api/r9/connect')return {ok:true,body:{data:{configurationVersion:'epoch:1'}}};
  assert.equal(o.body.expectedVersion,'epoch:1');throw Error('LOST_RESPONSE');
 }};
 const args={provider:'my-router',apiKey:key,model:'vendor/model-a'};
 const first=await applyProvider(client,args,{confirmOwner:async()=>true});
 assert.equal(first.state,'OUTCOME_UNKNOWN');assert.equal(first.configurationSaved,true);
 const disk=fs.readFileSync(path.join(dir,'provider-apply-receipt.json'),'utf8');assert.ok(!disk.includes(key));assert.equal(JSON.parse(disk).phase,'PARTIAL');
 const second=await applyProvider({...client},args,{confirmOwner:async()=>{throw Error('must not prompt');}});
 assert.equal(second.error,'PROVIDER_APPLY_RECONCILED_REVIEW_STATE');assert.equal(second.reconciliation.replayed,false);assert.equal(posts.length,2);
});
test('lost connect response never advances to selection or replays a credential',async()=>{
 const posts=[];const c={r9:async(route,o={})=>{if(!o.method)return {ok:true,body:{data:{liveInferenceAuthorized:false,providers:[{id:'my-router',kind:'live'}]}}};posts.push(route);throw Error('TIMEOUT');}};
 const r=await applyProvider(c,{provider:'my-router',apiKey:'synthetic',model:'vendor/model-a'},{confirmOwner:async()=>true});
 assert.equal(r.state,'OUTCOME_UNKNOWN');assert.deepEqual(posts,['/api/r9/connect']);
});
test('denied selection reports persisted connection, never success or rollback',async()=>{
 const calls=[];
 const c={r9:async(route,o={})=>{
  if(!o.method)return {ok:true,body:{data:{liveInferenceAuthorized:false,providers:[{id:'my-router',kind:'live'}]}}};
  calls.push(route);return route==='/api/r9/connect'?{ok:true,body:{data:{configurationVersion:'epoch:3'}}}:{ok:false,status:403,body:{error:'OWNER_REQUIRED'}};
 }};
 const r=await applyProvider(c,{provider:'my-router',apiKey:'synthetic',model:'vendor/model-a'},{confirmOwner:async()=>true});
 assert.equal(r.state,'REJECTED');assert.equal(r.configurationSaved,true);assert.equal(r.error,'OWNER_REQUIRED');assert.equal(calls.length,2);
});

'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict');
const{parseServiceCommand,CommandEngine}=require('../src/cli/commands.cjs');
test('canonical mutation grammar has no raw credential or grant arguments',()=>{
 assert.deepEqual(parseServiceCommand('plan data\nIndonesia'),{action:'plan',body:{text:'data\nIndonesia',syntheticData:true}});
 for(const line of ['approve p 1 --owner','execute p 1 grant','reconcile','pending extra','cancel ../path 1','verify p 0'])assert.throws(()=>parseServiceCommand(line));
 assert.equal(parseServiceCommand('status'),null);
});
test('privileged commands require distinct interactive confirmation',async()=>{
 let calls=0;const engine=new CommandEngine({mutate:async(_action,_body,{role})=>{calls++;return {role};}});
 const parsed=parseServiceCommand('approve p 1');
 await assert.rejects(engine.dispatch(parsed),/OWNER_CONFIRMATION_CANCELLED/);assert.equal(calls,0);
 assert.deepEqual(await engine.dispatch(parsed,{confirmOwner:async()=>true}),{role:'owner'});assert.equal(calls,1);
});
test('execute requires memory-only unexpired grant bound to current runtime',async()=>{
 let calls=0;const client={grants:new Map(),identity:async()=>'runtime',mutate:async()=>{calls++;}};
 const engine=new CommandEngine(client),parsed=parseServiceCommand('execute p 1');
 await assert.rejects(engine.dispatch(parsed),/APPROVAL_REQUIRED/);
 client.grants.set('p',{approvalId:'fixture',expiresAt:Date.now()+10000,runtimeId:'old'});
 await assert.rejects(engine.dispatch(parsed),/RUNTIME_CHANGED/);assert.equal(calls,0);
});

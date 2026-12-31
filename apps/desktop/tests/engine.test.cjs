'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict');
const{parse,run,STATES,commands}=require('../src/cli/main.cjs');
const {parseArguments}=require('../src/cli/main.cjs');
const {safeError}=require('../src/cli/main.cjs');
test('strict read-only command dispatch',()=>{for(const name of Object.keys(commands))assert.equal(parse('/'+name+(name==='supervisor'?' status':'')).command,name);assert.equal(parse('?').command,'help');assert.equal(parse('/quit').command,'exit');assert.equal(parse('q').command,'exit');for(const bad of ['shell rm','status --owner','approve','jobs extra'])assert.throws(()=>parse(bad));});
test('help is truthful about engineering gates',async()=>{const h=await run('help');assert.equal(h.candidateCloseReady,false);assert.match(h.mutations,/UNAVAILABLE/);assert.equal(h.historyPersistence,undefined);});
test('declared interrupt/recovery states',()=>{for(const s of ['INTERRUPT_REQUESTED','CANCELLING','OUTCOME_UNKNOWN_HELD','RECONCILING','EXITING'])assert.ok(STATES.includes(s));});
test('status reports online when live Core lifecycle state is a READY object',async()=>{
 const client={r9:async route=>route==='/api/r9/lifecycle'
  ?{ok:true,status:200,body:{success:true,data:{corePort:29623,lifecycle:'READY',state:{attempt:0,reason:'Core berjalan di Session 1',state:'READY',updatedAt:1},outstanding:{activeTurns:0}}}}
  :{ok:true,status:200,body:{success:true,data:{active:'fixture-provider',model:'fixture-model'}}}}
 const result=await run('status',{client});
 assert.equal(result.connection,'online');
 assert.equal(result.provider,'fixture-provider');
 assert.equal(result.model,'fixture-model');
});
test('strict automation flags cannot bypass command schema',()=>{
 assert.equal(parseArguments(['--command','status']).command,'status');
 for(const args of [['--bad'],['--session'],['--command','status --owner'],['--help','--owner'],['--command','help','--command','status'],['--session','relative'],['--command','exit']])assert.throws(()=>parseArguments(args));
});
test('untrusted parser and filesystem errors never print credential fragments',()=>{
 for(const value of ['Unexpected token fixture-secret in JSON', 'ENOENT private-path', '\x1b[31m', 'fixture-token'])assert.equal(safeError(Error(value)).includes(value),false);
 assert.equal(safeError(Error('ROLE_DENIED')),'ROLE_DENIED');
 assert.throws(()=>parse('? secret'));
});

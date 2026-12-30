'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict');
const{W5Input}=require('../src/cli/w5-input.cjs');
function harness(){const input=Object.create(W5Input.prototype);input.render=()=>{};return input;}
test('original approval card starts on Deny and bare Enter never approves',async()=>{
 const input=harness(),decision=input.confirmOwner({action:'approve',planId:'p',version:1});
 assert.equal(input.approval.index,1);input.onKey('',{name:'return'});assert.equal(await decision,false);
});
test('explicit selection allows once; Esc denies regardless of selected option',async()=>{
 const input=harness();let decision=input.confirmOwner({action:'approve',planId:'p',version:1});
 input.onKey('',{name:'up'});input.onKey('',{name:'return'});assert.equal(await decision,true);
 decision=input.confirmOwner({action:'revoke',planId:'p',version:1});input.onKey('',{name:'up'});input.onKey('',{name:'escape'});assert.equal(await decision,false);
});
test('approval original navigation clamps and letter/number shortcuts remain explicit',async()=>{
 const input=harness();let decision=input.confirmOwner({action:'approve',planId:'p',version:1});
 input.onKey('',{name:'down'});assert.equal(input.approval.index,1);
 input.onKey('k',{});input.onKey('k',{});assert.equal(input.approval.index,0);
 input.onKey('j',{});input.onKey('j',{});assert.equal(input.approval.index,1);
 input.onKey('a',{});assert.equal(await decision,true);
 for(const text of ['2','d','N']){decision=input.confirmOwner({});input.onKey(text,{});assert.equal(await decision,false);}
 decision=input.confirmOwner({});input.onKey('1',{});assert.equal(await decision,true);
});

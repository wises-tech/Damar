'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {SessionUsage}=require('../src/cli/usage.cjs');
test('fresh session reports exact zero without pretending to have queried Core billing',()=>{
 const one=new SessionUsage(),two=new SessionUsage();
 assert.equal(one.snapshot().totalTokens,0);assert.equal(one.snapshot().complete,true);
 assert.equal(one.snapshot().source,'no-inference-dispatched');assert.notEqual(one.sessionId,two.sessionId);
});
test('usage requires authoritative counts and closing receipts are counted once',()=>{
 const usage=new SessionUsage();usage.begin('one');
 assert.equal(usage.snapshot().complete,false);assert.equal(usage.snapshot().unknownRequests,1);
 assert.throws(()=>usage.record('one',{}),/AUTHORITATIVE/);
 assert.throws(()=>usage.record('one',{input_tokens:2,output_tokens:3,total_tokens:6}),/CONFLICTING/);
 usage.record('one',{prompt_tokens:2,completion_tokens:3,total_tokens:5});
 assert.equal(usage.record('one',{input_tokens:2,output_tokens:3}),false);
 assert.throws(()=>usage.record('one',{input_tokens:3,output_tokens:3}),/CONFLICTING/);
 assert.equal(usage.snapshot().totalTokens,5);assert.equal(usage.snapshot().complete,true);
 assert.throws(()=>usage.record('not-dispatched',{input_tokens:1,output_tokens:1}),/UNKNOWN/);
});
test('missing usage after cancellation remains unknown, never converted to zero or estimated',()=>{
 const usage=new SessionUsage();usage.begin('lost');
 assert.equal(usage.snapshot().unknownRequests,1);assert.equal(usage.snapshot().estimated,false);
 for(const value of [-1,NaN,Infinity,1.5,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>usage.record('lost',{input_tokens:value,output_tokens:0}));
 assert.equal(usage.snapshot().complete,false);
});
test('session dispatch exposes the same accounting instance without resetting counts',async()=>{
 const {run}=require('../src/cli/main.cjs');const usage=new SessionUsage();
 usage.begin('receipt');usage.record('receipt',{input_tokens:13,output_tokens:7});
 assert.equal((await run('usage',{usage})).totalTokens,20);
 assert.equal((await run('usage',{usage})).sessionId,usage.sessionId);
 usage.begin('overflow');assert.throws(()=>usage.record('overflow',{input_tokens:Number.MAX_SAFE_INTEGER,output_tokens:1}),/USAGE_OVERFLOW/);
 assert.equal(usage.snapshot().totalTokens,20);assert.equal(usage.snapshot().unknownRequests,1);
});

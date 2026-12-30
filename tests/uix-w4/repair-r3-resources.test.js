'use strict';
const test = require('node:test'); const assert = require('node:assert/strict'); const { getEventListeners } = require('node:events');
const { SubscriptionManager } = require('../../src/ui-platform/subscriptions');
const { ApiClient } = require('../../src/ui-platform/apiClient');
const { QueryCache } = require('../../src/ui-platform/queryCache');
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };
function fixture() { const updates=[], statuses=[]; const manager=new SubscriptionManager({ onUpdate:v=>updates.push(v), onStatus:s=>statuses.push(s) }); return { updates,statuses,manager }; }
test('F2 disposed subscription ignores a late stream event and double disposal', async () => {
  const f=fixture(), event=deferred();
  const dispose=f.manager.attach({ snapshot:async()=>({revision:1}), stream:async function*(){yield await event.promise;} });
  await tick(); dispose(); dispose(); const before=[f.updates.length,f.statuses.length]; event.resolve({revision:2}); await tick();
  assert.deepEqual([f.updates.length,f.statuses.length],before); assert.equal(f.manager.lastRevision,1);
});
test('F2 queued snapshot publication is terminal after disposal', async () => {
  const f=fixture(), pending=deferred(); const dispose=f.manager.attach({snapshot:()=>pending.promise}); dispose(); const statuses=f.statuses.length;
  pending.resolve({revision:9}); await tick(); assert.equal(f.updates.length,0); assert.equal(f.statuses.length,statuses); assert.equal(f.manager.lastRevision,null);
});
test('F2 queued gap resync cannot publish after disposal', async () => {
  const f=fixture(), pending=deferred(); let calls=0;
  const dispose=f.manager.attach({snapshot:()=>++calls===1?Promise.resolve({revision:1}):pending.promise,stream:async function*(){yield {gap:true};}});
  await tick(); dispose(); const before=f.statuses.length; pending.resolve({revision:8}); await tick(); assert.equal(f.updates.length,1); assert.equal(f.statuses.length,before); assert.equal(f.manager.lastRevision,1);
});
test('F2 resubscribe supersedes old ownership with exactly one active attachment', async () => {
  const f=fixture(), old=deferred(); const closeOld=f.manager.attach({snapshot:()=>old.promise});
  const closeNew=f.manager.attach({snapshot:async()=>({revision:2})}); closeOld(); old.resolve({revision:100}); await tick();
  assert.deepEqual(f.updates,[{revision:2}]); assert.equal(f.manager.closed,false); closeNew(); closeNew(); assert.equal(f.manager.closed,true);
});
test('F2 disposal cancels reconnect timer and suppresses downstream callbacks', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const schedule=global.setTimeout, clear=global.clearTimeout, handles=new Set();
  t.mock.method(global,'setTimeout',(fn,ms)=>{const handle=schedule(fn,ms);handles.add(handle);return handle;});
  t.mock.method(global,'clearTimeout',handle=>{handles.delete(handle);return clear(handle);});
  for(let i=0;i<10;i++) {
    const f=fixture(); let streams=0;
    const dispose=f.manager.attach({snapshot:async()=>({revision:1}),stream:async function*(){streams++;throw Error('offline');}});
    await tick(); assert.equal(streams,1); assert.ok(f.statuses.includes('reconnecting')); assert.equal(handles.size,1);
    dispose(); dispose(); assert.equal(handles.size,0); const before=[f.updates.length,f.statuses.length,f.manager.lastRevision];
    t.mock.timers.tick(10000); await tick(); assert.equal(streams,1); assert.deepEqual([f.updates.length,f.statuses.length,f.manager.lastRevision],before);
  }
});
const ok = async()=>({ok:true,status:200,headers:{},text:async()=>'{"ok":true}'});
test('F3 completed API requests release caller listeners across repeated cycles', async () => {
  const external=new AbortController(); const internal=[]; const api=new ApiClient({fetchImpl:async(_url,{signal})=>{internal.push(signal);return ok();}});
  for(let i=0;i<20;i++){await api.request('/x',{signal:external.signal});assert.equal(getEventListeners(external.signal,'abort').length,0);}
  external.abort(); assert.ok(internal.every(s=>!s.aborted));
});
test('F3 API abort before completion forwards exactly once and releases listener', async () => {
  const external=new AbortController(); let aborts=0;
  const api=new ApiClient({fetchImpl:async(_url,{signal})=>{signal.addEventListener('abort',()=>aborts++);external.abort();return ok();}});
  await api.request('/x',{signal:external.signal});assert.equal(aborts,1);assert.equal(getEventListeners(external.signal,'abort').length,0);
});
test('F3 already aborted signals reach API and query cancellation', async () => {
  const external=new AbortController();external.abort();let apiAborted=false,loads=0;
  await new ApiClient({fetchImpl:async(_u,{signal})=>{apiAborted=signal.aborted;return ok();}}).request('/x',{signal:external.signal});
  await assert.rejects(new QueryCache().fetch('x',async()=>{loads++;},{signal:external.signal}),{name:'AbortError'});assert.equal(apiAborted,true);assert.equal(loads,0);
});
test('F3 query settlement releases listeners on success and failure', async () => {
  const external=new AbortController(),cache=new QueryCache();const internal=[];
  for(let i=0;i<20;i++){await cache.fetch(i,async({signal})=>{internal.push(signal);return i;},{signal:external.signal}); await assert.rejects(cache.fetch(`f${i}`,async()=>{throw Error('failed');},{signal:external.signal}));assert.equal(getEventListeners(external.signal,'abort').length,0);}
  external.abort();assert.ok(internal.every(s=>!s.aborted));
});
test('F3 query owner cancellation removes listener immediately and double cancel is safe', async () => {
  const external=new AbortController(),cache=new QueryCache(),pending=deferred();let aborts=0;
  const work=cache.fetch('x',({signal})=>{signal.addEventListener('abort',()=>aborts++);return pending.promise;},{signal:external.signal});await tick();
  cache.cancel('x');cache.cancel('x');assert.equal(getEventListeners(external.signal,'abort').length,0);external.abort();assert.equal(aborts,1);pending.resolve('late');await assert.rejects(work,{name:'AbortError'});assert.equal(cache.get('x'),null);
});
test('F4 unique failed queries enforce the shared cache bound', async () => {
  const cache=new QueryCache({maxEntries:2});for(let i=0;i<50;i++){await assert.rejects(cache.fetch(i,async()=>{throw Error('failed');}));assert.ok(cache.records.size<=2);}assert.equal(cache.records.size,2);
});
test('F4 failed TTL eviction preserves successful records', async () => {
  let now=0;const cache=new QueryCache({now:()=>now,maxEntries:3,failedTtlMs:10});await cache.fetch('ok',async()=>1);await assert.rejects(cache.fetch('bad',async()=>{throw Error('bad');}));now=10;
  assert.equal(cache.get('bad'),null);assert.equal(cache.get('ok').data,1);assert.equal(cache.records.size,1);
});
test('F4 failure-only eviction does not displace successes under a failure storm', async () => {
  const cache=new QueryCache({maxEntries:2});await cache.fetch('a',async()=>1);await cache.fetch('b',async()=>2);
  for(let i=0;i<20;i++)await assert.rejects(cache.fetch(`bad${i}`,async()=>{throw Error('bad');}));assert.equal(cache.get('a').data,1);assert.equal(cache.get('b').data,2);
});
test('F4 retry after failed eviction loads fresh data and never reports failure as truth', async () => {
  let now=0,loads=0;const cache=new QueryCache({now:()=>now,failedTtlMs:10});await assert.rejects(cache.fetch('x',async()=>{throw Error('bad');}));assert.equal(cache.get('x').stale,true);assert.equal(cache.get('x').data,null);now=10;
  const result=await cache.fetch('x',async()=>{loads++;return {revision:2};});assert.equal(loads,1);assert.equal(result.cacheHit,false);assert.equal(result.error,undefined);assert.equal(result.data.revision,2);
  now=40000;assert.equal(cache.get('x').stale,true);
});

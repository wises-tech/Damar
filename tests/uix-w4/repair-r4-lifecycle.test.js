'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { QueryCache } = require('../../src/ui-platform/queryCache');
const { SubscriptionManager } = require('../../src/ui-platform/subscriptions');
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };
for (const outcome of ['reject', 'resolve']) {
  test(`R4 cancelled late ${outcome} cannot write cache across 10 independent owners`, async () => {
    for (let i=0;i<10;i++) {
      const cache=new QueryCache(), pending=deferred(), owner=new AbortController(); let publications=0;
      const work=cache.fetch('x',()=>pending.promise,{signal:owner.signal});
      const settled=assert.rejects(work.then(v=>{publications++;return v;}),{name:'AbortError'});
      await tick(); owner.abort();
      pending[outcome](outcome==='reject'?Error('late ordinary transport failure'):{revision:99}); await settled; await tick();
      assert.equal(cache.records.size,0); assert.equal(cache.get('x'),null); assert.equal(publications,0);
    }
  });
  test(`R4 stale ${outcome} cannot overwrite or remove the newer inflight generation`, async () => {
    const cache=new QueryCache(), old=deferred(), next=deferred();
    const first=cache.fetch('x',()=>old.promise); const cancelled=assert.rejects(first,{name:'AbortError'});
    await tick(); cache.cancel('x'); await cancelled;
    let loads=0; const second=cache.fetch('x',()=>{loads++;return next.promise;}); await tick();
    old[outcome](outcome==='reject'?Error('stale failure'):{revision:99}); await tick();
    assert.equal(cache.get('x'),null);
    const joined=cache.fetch('x',()=>{throw Error('old finally deleted new ownership');});
    next.resolve({revision:2}); assert.equal((await second).data.revision,2); assert.equal((await joined).data.revision,2);
    assert.equal(loads,1); assert.equal(cache.get('x').data.revision,2);
  });
}
test('R4 cancelled late failure permits a fresh retry of the same key', async () => {
  const cache=new QueryCache(), late=deferred(); const work=cache.fetch('x',()=>late.promise); const cancelled=assert.rejects(work,{name:'AbortError'});
  await tick(); cache.cancel('x'); await cancelled; late.reject(Error('late failure')); await tick();
  let loads=0; const result=await cache.fetch('x',async()=>{loads++;return {revision:2};});
  assert.equal(loads,1); assert.equal(result.cacheHit,false); assert.equal(result.error,undefined); assert.equal(result.data.revision,2);
});
test('R4 cancelling either shared consumer preserves the other legitimate completion', async () => {
  for(const cancelledIndex of [0,1]) {
    const cache=new QueryCache(), pending=deferred(), owners=[new AbortController(),new AbortController()]; let loads=0, cancelledCallbacks=0;
    const works=owners.map(owner=>cache.fetch('x',()=>{loads++;return pending.promise;},{signal:owner.signal}));
    const cancelled=assert.rejects(works[cancelledIndex].then(()=>cancelledCallbacks++),{name:'AbortError'});
    await tick(); owners[cancelledIndex].abort(); await cancelled; pending.resolve({revision:7});
    assert.equal((await works[1-cancelledIndex]).data.revision,7); assert.equal(cache.get('x').data.revision,7); assert.equal(loads,1); assert.equal(cancelledCallbacks,0);
  }
});
test('R4 global cancellation suppresses every shared consumer and both late outcomes', async () => {
  for(const outcome of ['resolve','reject']) {
    const cache=new QueryCache(), pending=deferred(); const a=cache.fetch('x',()=>pending.promise), b=cache.fetch('x',()=>pending.promise);
    const results=[assert.rejects(a,{name:'AbortError'}),assert.rejects(b,{name:'AbortError'})]; await tick(); cache.cancel('x'); await Promise.all(results);
    pending[outcome](outcome==='reject'?Error('late network failure'):42); await tick(); assert.equal(cache.records.size,0);
  }
});
test('R4 repeated cancelled late failures leave the bounded cache clean', async () => {
  const cache=new QueryCache({maxEntries:2});
  for(let i=0;i<100;i++) { const pending=deferred(), work=cache.fetch(i,()=>pending.promise); const result=assert.rejects(work,{name:'AbortError'}); await tick(); cache.cancel(i); await result; pending.reject(Error('late custom failure')); await tick(); assert.equal(cache.records.size,0); assert.equal(cache.inflight.size,0); }
});
test('R4 reconnect deadline establishes a real replacement stream and restores projected revision, bounded across repeated failures', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for(let repetition=0;repetition<10;repetition++) {
    const updates=[], statuses=[]; let streams=0; const held=deferred();
    const manager=new SubscriptionManager({onUpdate:v=>updates.push(v),onStatus:s=>statuses.push(s),maxReconnects:2});
    const dispose=manager.attach({snapshot:async()=>({revision:1}),stream:async function*({after}) {
      streams++; assert.equal(after,1);
      if(streams<=2) throw Error('disconnected');
      yield {revision:2,state:'restored'}; await held.promise;
    }});
    await tick(); assert.equal(streams,1); t.mock.timers.tick(999); await tick(); assert.equal(streams,1);
    t.mock.timers.tick(1); await tick(); assert.equal(streams,2);
    t.mock.timers.tick(1999); await tick(); assert.equal(streams,2);
    t.mock.timers.tick(1); await tick(); assert.equal(streams,3); assert.equal(manager.lastRevision,2);
    assert.deepEqual(updates,[{revision:1},{revision:2,state:'restored'}]); assert.equal(statuses.filter(s=>s==='reconnecting').length,2);
    t.mock.timers.tick(10000); await tick(); assert.equal(streams,3); dispose(); held.resolve(); await tick();
  }
});

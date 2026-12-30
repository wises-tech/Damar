'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { InterruptController } = require('../src/cli/interrupt.cjs');
function setup(kind = 'owned-local') {
  let at = 0; const calls = [];
  const controller = new InterruptController({ now: () => at, acknowledge: () => calls.push('ack'), dispatch: () => calls.push('dispatch'), escalate: () => calls.push('escalate') });
  controller.start({ id: 'test', kind });
  return { controller, calls, advance: ms => { at += ms; } };
}
test('first Esc acknowledges before dispatch, second escalates once', () => {
  const s = setup(); s.controller.escape(); assert.deepEqual(s.calls, ['ack', 'dispatch']);
  s.advance(200); s.controller.escape(); for (let i = 0; i < 20; i++) s.controller.escape();
  assert.deepEqual(s.calls, ['ack', 'dispatch', 'escalate']);
});
test('remote mutations never escalate or claim cancellation from local keys', () => {
  const s = setup('remote-mutation'); s.controller.escape(); s.advance(200); s.controller.escape();
  assert.deepEqual(s.calls, ['ack', 'dispatch']); assert.equal(s.controller.state, 'CANCELLING');
  s.controller.unknown(); assert.equal(s.controller.state, 'OUTCOME_UNKNOWN_HELD');
});
test('autorepeat and slow second press do not escalate', () => {
  const s = setup(); s.controller.escape(); s.advance(100); s.controller.escape({ repeat: true });
  s.advance(700); s.controller.escape(); assert.deepEqual(s.calls, ['ack', 'dispatch']);
});
test('confirmed cancellation makes later Esc editor-only', () => {
  const s = setup(); s.controller.escape(); s.controller.confirm('test', 'CANCELLED_CONFIRMED');
  assert.equal(s.controller.escape().action, 'EDITOR_ONLY'); assert.equal(s.calls.length, 2);
});
test('dispatch failure is held rather than falsely cancelled', async () => {
  const c = new InterruptController({ acknowledge() {}, dispatch() { throw Error('offline'); }, escalate() {} });
  c.start({ id: 'test', kind: 'remote-mutation' }); c.escape();
  assert.equal(c.state, 'OUTCOME_UNKNOWN_HELD');
  assert.throws(() => c.confirm('wrong-id', 'CANCELLED_CONFIRMED'));
});
test('late cancel rejection from completed operation cannot poison next operation',async()=>{
 let reject;
 const controller=new InterruptController({acknowledge(){},dispatch(){return new Promise((resolve,failed)=>{reject=failed;});},escalate(){}});
 controller.start({id:'first',kind:'owned-local'});controller.escape();controller.confirm('first','COMPLETED');
 controller.start({id:'second',kind:'read'});reject(Error('late cancellation failure'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(controller.state,'RUNNING');assert.equal(controller.operation.id,'second');
});
test('natural completion race never dispatches cancellation after confirmation',()=>{
 for(let i=0;i<100;i++){
  const s=setup();s.controller.confirm('test','COMPLETED');
  assert.equal(s.controller.escape().action,'EDITOR_ONLY');assert.deepEqual(s.calls,[]);
 }
});
for(const phase of ['dispatch','escalate'])test(`late ${phase} rejection cannot poison a later generation with reused external ID`,async()=>{
 let reject;
 const callbacks={acknowledge(){},dispatch(){},escalate(){},now:()=>0};
 callbacks[phase]=()=>new Promise((resolve,failed)=>{reject=failed;});
 const controller=new InterruptController(callbacks);
 controller.start({id:'same-external-id',kind:'owned-local'});
 controller.escape();if(phase==='escalate')controller.escape();
 controller.confirm('same-external-id','COMPLETED');
 controller.start({id:'same-external-id',kind:'owned-local'});
 reject(Error('previous generation failure'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(controller.state,'RUNNING');assert.equal(controller.first,null);
});

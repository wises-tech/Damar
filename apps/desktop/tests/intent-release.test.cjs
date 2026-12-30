'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { IntentStore } = require('../src/cli/intents.cjs');
function store() {
  return new IntentStore(fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/release-'));
}
test('matching authoritative acknowledgement releases only CLI intent and archives receipt', () => {
  const s = store();
  const first = s.begin({ sessionId: 'session', runtimeId: 'runtime', action: 'plan' });
  s.acknowledge(first.operationId, { runtimeId: 'runtime', action: 'plan' });
  assert.deepEqual(s.list(), []);
  assert.equal(fs.existsSync(path.join(s.directory, 'confirmed', first.operationId + '.json')), true);
  assert.ok(s.begin({ sessionId: 'session', runtimeId: 'runtime', action: 'verify' }));
});
test('wrong runtime, operation or action never releases hold', () => {
  const s = store();
  const record = s.begin({ sessionId: 'session', runtimeId: 'runtime', action: 'execute' });
  for (const [id, runtimeId, action] of [['wrong', 'runtime', 'execute'], [record.operationId, 'changed', 'execute'], [record.operationId, 'runtime', 'cancel']]) {
    assert.throws(() => s.acknowledge(id, { runtimeId, action }), /BINDING_MISMATCH/);
    assert.equal(s.list().length, 1);
  }
});
test('crash after receipt archive and marker removal can finish the same acknowledgement', () => {
 const s=store(); const record=s.begin({sessionId:'session',runtimeId:'runtime',action:'verify'});
 fs.mkdirSync(path.join(s.directory,'confirmed'));
 fs.renameSync(path.join(s.directory,record.operationId+'.json'),path.join(s.directory,'confirmed',record.operationId+'.json'));
 s.acknowledge(record.operationId,{runtimeId:'runtime',action:'verify'});
 assert.equal(fs.existsSync(path.join(s.directory,'mutation.lock')),false);
});
test('live or malformed acknowledgement guard cannot be cleared',()=>{
 const s=store();s.begin({sessionId:'session',runtimeId:'runtime',action:'execute'});
 const guard=path.join(s.directory,'reconciliation.lock');
 fs.writeFileSync(guard,JSON.stringify({schema:1,pid:process.pid,operationId:'operation',nonce:'test-nonce'}));
 assert.throws(()=>s.recoverAcknowledgementGuard(),/ALIVE_HOLD_REQUIRED/);assert.equal(s.list().length,1);
 fs.writeFileSync(guard,'{');assert.throws(()=>s.recoverAcknowledgementGuard(),/OWNER_UNKNOWN/);assert.equal(fs.existsSync(guard),true);
});
test('guard recovery refuses malformed typed identity and unknown schema fields',()=>{
 const s=store(),record=s.begin({sessionId:'session',runtimeId:'runtime',action:'execute'});
 const guard=path.join(s.directory,'reconciliation.lock');
 const base={schema:1,pid:process.pid,operationId:record.operationId,nonce:'test-nonce'};
 for(const owner of [null,[],{...base,operationId:undefined},{...base,operationId:12},{...base,nonce:''},{...base,nonce:'bad nonce'},{...base,extra:true}]){
  const bytes=JSON.stringify(owner);fs.writeFileSync(guard,bytes);
  assert.throws(()=>s.recoverAcknowledgementGuard(),/OWNER_UNKNOWN_HOLD_REQUIRED/);
  assert.equal(fs.readFileSync(guard,'utf8'),bytes);assert.equal(s.list().length,1);
 }
});
test('existing corrupt or mismatched receipt cannot release mutation hold',()=>{
 for(const bad of ['{',JSON.stringify({schema:1,operationId:'different',sessionId:'session',runtimeId:'runtime',action:'verify',state:'HELD',createdAt:1})]){
  const s=store(),record=s.begin({sessionId:'session',runtimeId:'runtime',action:'verify'});
  fs.mkdirSync(path.join(s.directory,'confirmed'));
  fs.writeFileSync(path.join(s.directory,'confirmed',record.operationId+'.json'),bad);
  assert.throws(()=>s.acknowledge(record.operationId,{runtimeId:'runtime',action:'verify'}),/CORRUPT_RECEIPT_HOLD_REQUIRED|RECEIPT_BINDING_MISMATCH/);
  assert.equal(s.list().length,1);assert.equal(fs.existsSync(path.join(s.directory,'mutation.lock')),true);
 }
});

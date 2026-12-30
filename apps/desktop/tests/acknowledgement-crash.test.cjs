'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {IntentStore}=require('../src/cli/intents.cjs');
for(const point of ['guard-fsynced','receipt-fsynced','marker-unlinked','hold-unlinked']){
 test('actual child crash at '+point+' preserves conservative recovery',()=>{
  const directory=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ack-crash-');
  const store=new IntentStore(directory),record=store.begin({sessionId:'session',runtimeId:'runtime',action:'verify'});
  const child=spawnSync(process.execPath,[path.join(__dirname,'acknowledgement-crash-child.cjs'),directory,record.operationId,point],{timeout:5000,encoding:'utf8'});
  assert.equal(child.status,91,child.stderr);
  assert.equal(fs.existsSync(path.join(directory,'reconciliation.lock')),true);
  const held=fs.existsSync(path.join(directory,'mutation.lock'));
  assert.equal(held,point!=='hold-unlinked');
  if(held)assert.throws(()=>store.begin({sessionId:'session',runtimeId:'runtime',action:'execute'}),/HELD/);
  const result=store.recoverAcknowledgementGuard();
  assert.equal(result.mutationHold,'UNCHANGED');
  assert.equal(fs.existsSync(path.join(directory,'mutation.lock')),held);
  if(held)store.acknowledge(record.operationId,{runtimeId:'runtime',action:'verify'});
  assert.equal(store.list().length,0);
  assert.equal(fs.existsSync(path.join(directory,'mutation.lock')),false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'confirmed',record.operationId+'.json'),'utf8')).operationId,record.operationId);
  assert.ok(store.begin({sessionId:'session',runtimeId:'runtime',action:'plan'}));
 });
}

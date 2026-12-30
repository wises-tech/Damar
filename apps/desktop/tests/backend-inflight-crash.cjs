'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fork}=require('node:child_process'),{once}=require('node:events');
const {createSupervisorStore}=require('../inherited-v53/src/r7/supervisorStore.js');
if(process.argv[2]==='--fixture'){
 const store=createSupervisorStore({directory:process.argv[3],ownerId:'synthetic-inflight-fixture',capabilityValidator:({capability})=>capability==='synthetic-not-live-authority'});
 store.acquire();
 store.configure('ON','synthetic-not-live-authority',{policy:{synthetic:true},budget:{maxSpendUnits:10}});
 const reservation=store.reserve({eventId:'synthetic-event',requestId:'synthetic-request',maxInputTokens:5,maxOutputTokens:5,maxSpendUnits:7});
 assert.equal(reservation.allowed,true);assert.equal(store.markDispatched(reservation.reservationId).ok,true);
 process.send({type:'INFLIGHT_PERSISTED',reservationId:reservation.reservationId});
 setInterval(()=>{},1000);
}else main().catch(error=>{console.error(error.code||error.name);process.exitCode=1;});
async function main(){
 const scratch=fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/inflight-fixture-');
 const directory=path.join(scratch,'ledger');let child,lease;
 try{
  child=fork(__filename,['--fixture',directory],{stdio:['ignore','ignore','ignore','ipc']});
  const [message]=await once(child,'message',{signal:AbortSignal.timeout(15000)});assert.equal(message.type,'INFLIGHT_PERSISTED');
  const exited=once(child,'exit');assert.equal(child.kill(),true);await exited;
  const store=createSupervisorStore({directory,ownerId:'synthetic-inflight-fixture'});lease=store.acquire();
  const before=store.snapshot();assert.equal(before.config.state,'OFF');assert.equal(before.ledger.reserved,7);
  assert.equal(before.ledger.reservations[0].status,'INFLIGHT');
  assert.equal(store.cancelReservation(message.reservationId),false);
  assert.equal(store.cancelQueued(),0);
  const retry=store.reserve({eventId:'synthetic-event',requestId:'synthetic-request',maxInputTokens:5,maxOutputTokens:5,maxSpendUnits:7});
  assert.equal(retry.allowed,false);assert.equal(retry.code,'ALREADY_DISPATCHED');
  assert.equal(store.markDispatched(message.reservationId),false);
  const after=store.snapshot();assert.equal(after.ledger.reserved,7);assert.equal(after.ledger.reservations.length,1);
  assert.equal(after.ledger.reservations[0].status,'INFLIGHT');assert.deepEqual(after.ledger.events,['synthetic-event']);
  const report={classification:'REAL_CORE_STORE_SYNTHETIC_INFLIGHT_PROCESS_CRASH',pass:true,checks:['actual store persists INFLIGHT before owned fixture death','Core lease recovers only dead owned process','restart defaults OFF','cancelReservation and cancelQueued do not release INFLIGHT','duplicate request refused ALREADY_DISPATCHED','second dispatch refused','reserved synthetic units unchanged'],reservedUnits:after.ledger.reserved,providerCalls:0,paidInference:0,scope:'Direct inherited Core store fixture, not live supervisor activation, provider dispatch or CLI end-to-end integration',evidence:path.join(scratch,'result.json')};
  fs.writeFileSync(report.evidence,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{
  lease?.release();if(child&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited;}
 }
}

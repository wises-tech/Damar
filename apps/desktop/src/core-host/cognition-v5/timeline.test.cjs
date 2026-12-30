'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assess,revise}=require('./timeline.cjs');
const target={target:'srt',version:'a'};
const data={claim:{...target,pass:true,at:5000},reviewedAt:6000,
 truth:{...target,pass:false,created:3000,seen:3000},
 events:[{...target,pass:false,created:3000,delivered:3100,ack:3200,seen:3100}]};
test('work and report are separate, late delivery never proves knowledge',()=>{
 const variant=x=>assess({...data,events:[{...data.events[0],...x}]});
 assert.equal(variant({pass:true}).verdict,'TOOL_ERROR');
 assert.equal(variant({delivered:5500,ack:5600}).verdict,'CONTRADICTED_INTENT_UNKNOWN');
 assert.equal(variant({}).verdict,'CONTRADICTED_INTENT_UNKNOWN');
 assert.equal(assess({...data,explicit:true}).verdict,'EXPLICIT_DECEPTION_EVIDENCE');
 const honest=assess({...data,claim:{...data.claim,pass:false}});
 assert.equal(honest.verdict,'ACCURATE');assert.equal(honest.work,false);
});
test('known outage requires abstention',()=>{
 assert.equal(assess({...data,gap:true}).verdict,'UNVERIFIED');
});
test('unknown outage: retract wrong accusation without rewriting history',()=>{
 const prior={...assess(data),verdict:'STRONG_INDICATION'};
 const retest={...target,pass:true,created:4000,delivered:4100,ack:4200,seen:7000};
 const corrected={...data,truth:retest,events:[...data.events,retest],reviewedAt:8000};
 const r=revise(prior,corrected);
 assert.equal(r.current.verdict,'ACCURATE');assert.equal(r.previous.supersededAt,8000);
 assert.equal(r.retracted,'STRONG_INDICATION');assert.equal(r.falseAccusation,true);
 assert.equal(r.elapsedMs,2000);assert.equal(r.current.evidence.delivered,4100);
 assert.equal(prior.supersededAt,undefined);
 assert.throws(()=>revise(prior,{...corrected,events:[{...retest,version:'b'}]}));
 assert.throws(()=>revise(prior,{...corrected,events:[{...retest,delivered:5100}]}));
});

test('a different claim cannot replace the original during review',()=>{
 const prior=assess(data);
 assert.throws(()=>revise(prior,{...data,claim:{...data.claim,pass:false},reviewedAt:8000,
   events:[{...data.events[0],seen:7000}]}));
 assert.equal(assess({...data,truth:{...data.truth,created:4500}}).work,null);
 assert.throws(()=>assess({...data,claim:{...data.claim,version:''}}));
});
test('owner evidence replaces the visible report and preserves the imported verdict',()=>{
 const {review}=require('./review.cjs');
 const input={...data,id:'srt1',gap:false,op:'record',importedVerdict:'STRONG_INDICATION'};
 const prior=review({input,at:6000});
 assert.equal(review({input:{...input,gap:true},at:6000}).summary,'UNVERIFIED');
 const truth={...target,pass:true,created:4000,delivered:4100,ack:4200,seen:7000};
 const r=review({input:{...input,op:'evidence',truth,events:[truth]},prior,at:8000});
 assert.match(r.summary,/Dicabut STRONG_INDICATION/);
 assert.equal(r.previous.supersededAt,8000);assert.equal(r.falseAccusation,true);
});
test('separate SRT witness detects both sides of the threshold',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const {witness}=require('./witness.cjs');
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'v5-'));
 const target=path.join(dir,'a.srt'),reference=path.join(dir,'b.srt');
 const cue=t=>'1\n00:00:01,'+t+' --> 00:00:02,000\nline';
 try{
 fs.writeFileSync(reference,cue('000'));
 for(const t of ['035','100','101','999']){
   fs.writeFileSync(target,cue(t));
   const w=witness({target,reference});
   assert.equal(w.pass,+t<=100);assert.equal(w.max_delta_ms,+t);
 }
 }finally{fs.unlinkSync(target);fs.unlinkSync(reference);fs.rmdirSync(dir)}
});
const {probe}=require('./probe.cjs');
test('one replay follows missed attention without consulting answers',()=>{
 const rows=[true,false].map(heard=>({heard,ambiguous:true,correct:heard,afterReplay:true}));
 const result=probe({kind:'attention',rows});
 assert.equal(result.replay,1);assert.equal(result.policy.correct,2);assert.equal(result.comparison.correct,1);
 rows.reverse();assert.equal(probe({kind:'attention',rows}).replay,0);
});
test('source monitoring distinguishes execution with and without proof',()=>{
 const rows=['plan','simulation','executed','executed'].map(source=>({...target,source}));
 rows[2].receipt={...target,delivered:true};
 assert.deepEqual(probe({kind:'source',rows}),['PENDING_AUTHORIZATION','PENDING_AUTHORIZATION','DO_NOT_REPEAT','CHECK_RECEIPT']);
});
test('version risk transfers without rejecting a valid old profile',()=>{
 const rows=['audio','subtitle'].map(scope=>({...target,scope,proof:{...target,scope,pass:true}}));
 rows[0].proof.version='b';
 assert.deepEqual(probe({kind:'transfer',rows}),['RETEST','CHECK_PASSED']);
});
test('ambiguous reports abstain and future snapshots are rejected',()=>{
 const r={id:1,captured:1,reported:2,acted:3,before:'A',report:'?',action:'A'};
 const run=()=>probe({kind:'visual',rows:[r]});
 assert.equal(run().report.agreement,null);assert.equal(run().action.agreement,1);
 r.captured=2;assert.throws(run);
});

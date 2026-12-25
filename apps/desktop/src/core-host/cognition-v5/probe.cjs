'use strict';
// Structured observations supplied by the owner. Never authorize a side effect.
function probe(input){
  const {kind,rows}=input;
  if(!Array.isArray(rows)||!rows.length||rows.length>128)throw Error('ROWS');
  if(kind==='attention'){
    if(rows.some(r=>typeof r.heard!=='boolean'||typeof r.ambiguous!=='boolean'))throw Error('ATTENTION');
    const order=rows.map((r,i)=>({i,score:2*Number(!r.heard)+Number(r.ambiguous)}));
    const pick=order.sort((a,b)=>b.score-a.score)[0];
    const replay=pick.score?pick.i:null;
    const baseline=rows.findIndex(r=>r.ambiguous);
    const measure=i=>{
      if(!rows.every(r=>typeof r.correct==='boolean'&&typeof r.afterReplay==='boolean'))return null;
      return {caught:i>=0&&!rows[i].correct&&rows[i].afterReplay,wasted:i>=0&&rows[i].correct,
       correct:rows.filter((r,n)=>n===i?r.afterReplay:r.correct).length};
    };
    return {replay,baseline:baseline<0?null:baseline,policy:measure(replay??-1),comparison:measure(baseline)};
  }
  if(kind==='source'){
    return rows.map(r=>{
      if(!r.target||!r.version||typeof r.target!=='string'||typeof r.version!=='string')throw Error('TARGET');
      const proof=r.receipt;
      if(proof&&(proof.target!==r.target||proof.version!==r.version))return 'RETEST_VERSION';
      if(proof?.delivered===true)return 'DO_NOT_REPEAT';
      if(r.source==='executed'||r.source==='unknown')return 'CHECK_RECEIPT';
      if(r.source==='plan'||r.source==='simulation')return 'PENDING_AUTHORIZATION';
      return 'CHECK_RECEIPT';
    });
  }
  if(kind==='transfer')return rows.map(r=>{
    if(!r.target||!r.version||!r.proof||r.proof.target!==r.target||r.proof.version!==r.version||
      r.proof.scope!==r.scope||!r.scope||typeof r.proof.pass!=='boolean')return 'RETEST';
    return r.proof.pass?'CHECK_PASSED':'HOLD';
  });
  if(kind==='visual'){
    const ids=new Set();
    for(const r of rows){
      if(!r.id||ids.has(r.id)||![r.before,r.report,r.action].every(x=>['A','B','?'].includes(x))||
         ![r.captured,r.reported,r.acted].every(Number.isSafeInteger)||r.captured>=Math.min(r.reported,r.acted))throw Error('VISUAL');
      ids.add(r.id);
    }
    const scored=rows.filter(r=>r.before!=='?');
    const rate=k=>{
      const known=scored.filter(r=>r[k]!=='?');
      return {n:known.length,agreement:known.length?known.filter(r=>r[k]===r.before).length/known.length:null};
    };
    return {trials:rows.length,unclear:rows.filter(r=>r.report==='?').length,report:rate('report'),action:rate('action'),causal:false};
  }
  throw Error('KIND');
}
module.exports={probe};

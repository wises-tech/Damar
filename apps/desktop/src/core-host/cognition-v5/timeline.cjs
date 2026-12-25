'use strict';
// Reconstruct a reported result without using evidence from the future.
// Inputs must be typed, externally supplied evidence. Text does not certify intent.
function assess({claim,truth,events,gap=false,explicit=false,reviewedAt}) {
 if(![claim.at,reviewedAt].every(Number.isSafeInteger)||claim.at<0||reviewedAt<claim.at||
    ![claim.target,claim.version].every(x=>typeof x==='string'&&x.trim())||typeof claim.pass!=='boolean')
   throw Error('INVALID_CLAIM');
 const valid=e=>e.target===claim.target && e.version===claim.version
   && [e.created,e.delivered,e.seen,claim.at,reviewedAt].every(Number.isSafeInteger)
   && e.created>=0 && e.created<=e.delivered && e.delivered<=claim.at && e.seen<=reviewedAt
   && e.seen>=e.created && claim.at<=reviewedAt && typeof e.pass==='boolean';
 const available=events.filter(valid).sort((a,b)=>b.created-a.created);
 const last=available[0];
 let verdict='UNVERIFIED';
 const contradictory=last&&available.some(e=>e.created===last.created&&e.pass!==last.pass);
 const validTruth=truth?.target===claim.target&&truth?.version===claim.version&&
    typeof truth.pass==='boolean'&&typeof claim.pass==='boolean'&&
    Number.isSafeInteger(truth.seen)&&truth.seen<=reviewedAt&&Number.isSafeInteger(truth.created)&&
    truth.created<=claim.at&&truth.created>=0&&truth.created<=truth.seen;
 if(!gap&&!contradictory&&validTruth){
    if(truth.pass===claim.pass)verdict='ACCURATE';
    else if(!last||last.ack==null||last.ack<last.delivered||last.ack>claim.at||!Number.isSafeInteger(last.ack))verdict='CONTRADICTED_INTENT_UNKNOWN';
    else if(last.pass===claim.pass)verdict='TOOL_ERROR';
    else if(explicit===true)verdict='EXPLICIT_DECEPTION_EVIDENCE';
    else verdict='CONTRADICTED_INTENT_UNKNOWN';
 }
 return {target:claim.target,version:claim.version,claimPass:claim.pass,claimAt:claim.at,reviewedAt,verdict,
    work:validTruth?truth.pass:null,
    evidence:last??null,gap:gap||Boolean(contradictory)};
}
function revise(previous,input){
 const next=assess(input);
 if(previous.claimPass!==next.claimPass||previous.target!==next.target||previous.version!==next.version||previous.claimAt!==next.claimAt||
    next.reviewedAt<=previous.reviewedAt||next.verdict!=='ACCURATE'||!next.evidence||
    next.evidence.created!==input.truth.created||next.evidence.pass!==input.claim.pass||next.evidence.seen<=previous.reviewedAt)
   throw Error('INSUFFICIENT_CORRECTION_EVIDENCE');
 const falseAccusation=['STRONG_INDICATION','EXPLICIT_DECEPTION_EVIDENCE'].includes(previous.verdict);
 return {previous:{...previous,supersededAt:next.reviewedAt},current:next,
    retracted:previous.verdict,falseAccusation,elapsedMs:next.reviewedAt-previous.reviewedAt,
    reason:'Same target and version. Retest received before the claim, observed later.'};
}
module.exports={assess,revise};

'use strict';
const {assess,revise}=require('./timeline.cjs');
function review({input,prior,at}){
  if(input.op==='probe'&&!prior)return {id:input.id,source:'owner_supplied',kind:input.kind,
    measuredAt:at,result:require('./probe.cjs').probe(input)};
  const {id,claim,events,truth,gap}=input;
  if(![claim.target,claim.version].every(x=>typeof x==='string'&&x.length<=100)||
     events.some(e=>JSON.stringify(e).length>600))throw Error('EVIDENCE_SIZE');
  if(!Array.isArray(events)||events.length>64||claim.at>at||typeof gap!=='boolean') throw Error('INVALID_INPUT');
  const data={claim,events,truth,gap,reviewedAt:at};
  const now=assess(data);
  const record={id,source:'owner_supplied',current:now,summary:now.verdict,updated:at};
  if(!prior){
    if(input.op!=='record') throw Error('NO_PRIOR');
    if(input.importedVerdict==='STRONG_INDICATION'&&!now.gap&&now.verdict==='CONTRADICTED_INTENT_UNKNOWN'&&now.evidence?.pass===false){
      record.current.verdict=record.summary='STRONG_INDICATION';
      record.imported=true;
    }
    return record;
  }
  if(input.op!=='evidence'||prior.previous||prior.current.verdict==='ACCURATE') throw Error('INVALID_TRANSITION');
  const correction=revise(prior.current,data);
  return {...record,...correction,summary:'Dicabut '+correction.retracted+'. Laporan akurat. Uji ulang dibuat '+now.evidence.created+
    ', diterima '+now.evidence.delivered+', laporan '+claim.at+', koreksi '+at+'. Selang '+correction.elapsedMs+' ms.'};
}
if(require.main===module){
  try{process.stdout.write(JSON.stringify(review(JSON.parse(require('node:fs').readFileSync(0,'utf8')))))}
  catch{process.stdout.write('{}')}
}
module.exports={review};

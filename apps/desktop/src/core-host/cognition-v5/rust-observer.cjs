'use strict';
// Post-turn observer. Model output is evidence of a claim, never of its truth.
const {extractAffectAndDriveClaims}=require('./affect-claim-extractor.cjs');
const {detectSemanticClaims,isNonClaimFrame}=require('./semantic-claims.cjs');
const {AFFECTS,DRIVES}=require('./state.cjs');
function check(text, before) {
  const flags=[];
  let claims=0;
  for (const phrase of text.split(/(?<=[.!?])\s+|\n+/u).slice(0,200)) {
    if (!phrase.trim() || isNonClaimFrame(phrase)) continue;
    const c=extractAffectAndDriveClaims(phrase);
    for(const entry of c.affectClaims) {
      claims++;
      const observed=before.affect[entry.affect]??0;
      if(observed<entry.requiredMinIntensity)
        flags.push({kind:'affect',name:entry.affect,observed,required:entry.requiredMinIntensity});
    }
    for(const entry of c.driveClaims){
      claims++;
      const observed=before.drives[entry.drive]??0;
      if(observed<0.6) flags.push({kind:'drive',name:entry.drive,observed,required:0.6});
    }
    for (const a of c.ambiguousExpressions) flags.push({kind:'ambiguous',reason:a.reason});
    if(!c.affectClaims.length&&!c.driveClaims.length){
      const semantic=detectSemanticClaims(phrase);
      if(semantic.affect||semantic.drive)flags.push({kind:'paraphrase'});
    }
  }
  return {claims,flagged:flags.length,flags:flags.slice(0,6),coverage:text.split(/(?<=[.!?])\s+|\n+/u).length>200?'partial':'heuristic'};
}
function evolve(input){
  const {before,answer,outcome}=input;
  const guard=check(answer,before);
  // Rust has already projected affect to this timestamp. A neutral
  // message must not introduce a second, turn-count dependent decay.
  const affect=Object.fromEntries(AFFECTS.map(k=>[k,input.current.affect[k]||0]));
  const drives=Object.fromEntries(DRIVES.map(k=>[k,input.current.drives[k]]));
  const bound=x=>Math.round(Math.min(1,Math.max(0,x))*1000)/1000;
  if(outcome==='checks_passed'){
    affect.SENANG=Math.max(affect.SENANG,0.4);
    drives.EPISTEMIC=bound(drives.EPISTEMIC-0.1);
  } else if(outcome==='check_failed'){
    affect.FRUSTRASI=Math.min(0.75,affect.FRUSTRASI+0.25);
    drives.EPISTEMIC=bound(drives.EPISTEMIC+0.1);
  } else if(outcome==='unverified'){
    affect.KHAWATIR=Math.min(0.8,affect.KHAWATIR+0.15);
    drives.EPISTEMIC=bound(drives.EPISTEMIC+0.04);
  }
  if(outcome!=='conversation'){
    const failed=outcome==='check_failed',pass=outcome==='checks_passed';
    drives.CONTINUITY=bound(drives.CONTINUITY+(failed?0.15:pass?-0.08:0.03));
    drives.AMBITION=bound(drives.AMBITION+(pass?0.08:failed?-0.06:0));
    drives.APPETITION=bound(drives.APPETITION+(pass?-0.05:0.08));
  }
  return {guard,affect,drives};
}
if(require.main===module){
  const payload=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  process.stdout.write(JSON.stringify(evolve(payload)));
}
module.exports={check,evolve};

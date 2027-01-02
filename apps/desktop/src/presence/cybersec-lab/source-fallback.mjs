/** Offline resolver for authorized, comparable aggregate evidence only. No networking or provider enablement.
 * Callers must verify source permissions upstream; this module does not verify credentials or quotas.
 */
import {coreAttested} from './core-attestation.mjs';
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const token=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
function reject(reason){return {state:'belum-tersedia',source:null,observedAt:null,count:null,reason,synthetic:false};}
function check(row,{layer,scope,metric,unit,approvedSources,ttlMs,now}){
 if(!row||typeof row!=='object'||row.synthetic===true)return null;
 const keys=['layer','scope','metric','unit','sourceId','observedAt','retrievedAt','count','coreAttestation','synthetic'];
 if(Object.keys(row).length!==keys.length||!keys.every(k=>Object.hasOwn(row,k)))return null;
 if(row.layer!==layer||row.scope!==scope||row.metric!==metric||row.unit!==unit||!approvedSources.includes(row.sourceId)||!coreAttested(row.coreAttestation,row.sourceId,now)||row.synthetic!==false)return null;
 if(!iso(row.observedAt)||!iso(row.retrievedAt)||!Number.isSafeInteger(row.count)||row.count<0)return null;
 const obs=Date.parse(row.observedAt),retr=Date.parse(row.retrievedAt),at=Date.parse(now);if(obs>retr||retr>at)return null;
 return {source:row.sourceId,observedAt:row.observedAt,count:row.count,ageMs:at-obs,fresh:at-obs<=ttlMs,synthetic:false};
}
/** Primary and fallback must share exact metric, scope and units. Unverified, synthetic, or incompatible observations cannot fill official gaps. */
export function resolveAggregateEvidence({primary=null,fallback=null,policy,now=new Date().toISOString()}={}){
 if(!policy||![policy.layer,policy.scope,policy.metric,policy.unit].every(token)||!Array.isArray(policy.approvedSources)||!policy.approvedSources.every(token)||!Number.isSafeInteger(policy.ttlMs)||policy.ttlMs<=0||!iso(now))return reject('Kontrak sumber belum terverifikasi');
 const cfg={...policy,now},a=check(primary,cfg),b=check(fallback,cfg);
 if(a&&b&&a.fresh&&b.fresh&&a.observedAt===b.observedAt&&a.count!==b.count)return {state:'konflik',source:null,observedAt:a.observedAt,count:null,reason:'Sumber sebanding berbeda untuk waktu yang sama; tidak digabung',synthetic:false};
 if(a?.fresh)return {...a,state:'segar',reason:'Bukti utama yang diberikan memenuhi kontrak'};
 if(b?.fresh)return {...b,state:'fallback-segar',reason:'Fallback berizin dan sebanding; sumber utama tidak segar/tersedia'};
 const stale=[a,b].filter(Boolean).sort((x,y)=>x.ageMs-y.ageMs)[0];
 if(stale)return {...stale,state:'arsip-telat',reason:'Bukti bertanggal; bukan status live'};
 return reject('Tidak ada bukti resmi berizin dan sebanding; bukan nol kejadian');
}

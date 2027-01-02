/** Provenance/incident contracts. No network, no credentials, no identity attribution. */
import {coreAttested} from './core-attestation.mjs';
export const providerCandidates=Object.freeze({
 attack:{name:'Cloudflare Radar',docs:'https://developers.cloudflare.com/radar/investigate/application-layer-attacks/',scope:'Agregat negara; target berdasarkan negara penagihan, bukan lokasi fisik',ttlMs:3600000},
 bgp:{name:'RIPEstat / RIS',docs:'https://stat.ripe.net/docs/data-api/api-endpoints/routing-status',scope:'Observasi kolektor pada interval publik, bukan lokasi perangkat',ttlMs:8*3600000},
});
function validTime(v){return typeof v==='string'&&Number.isFinite(Date.parse(v));}
export function feedHealth(layer,observation,now=new Date().toISOString()){
 const cfg=providerCandidates[layer];
 if(!observation)return {state:'belum-tersedia',source:cfg?.name??'Belum ditentukan',coverage:cfg?.scope??'Cakupan belum diketahui',observedAt:null,ageMs:null,count:null,reason:'Belum ada observasi yang terverifikasi'};
 if(observation.synthetic===true)return {state:'simulasi',source:'Fixture sintetis',coverage:'Tidak mewakili dunia nyata',observedAt:validTime(observation.observedAt)?observation.observedAt:null,ageMs:null,count:Number.isSafeInteger(observation.count)?observation.count:null,reason:'Data uji'};
 if(!cfg||!validTime(observation.observedAt)||!validTime(now)||observation.source!==cfg.name||!coreAttested(observation.coreAttestation,layer,now)||!Number.isSafeInteger(observation.count)||observation.count<0)return {state:'belum-terverifikasi',source:cfg?.name??'Belum diketahui',coverage:cfg?.scope??'Belum diketahui',observedAt:null,ageMs:null,count:null,reason:'Tidak ada bukti sumber, waktu atau jumlah yang lengkap'};
 const age=Date.parse(now)-Date.parse(observation.observedAt);if(age<0)return {state:'waktu-bertentangan',source:cfg.name,coverage:cfg.scope,observedAt:observation.observedAt,ageMs:null,count:null,reason:'Waktu observasi melebihi waktu penilaian'};
 return {state:age>cfg.ttlMs?'telat':'segar',source:cfg.name,coverage:cfg.scope,observedAt:observation.observedAt,ageMs:age,count:observation.count,reason:age>cfg.ttlMs?'Melampaui batas umur yang dipilih untuk lab':'Observasi yang diberikan memenuhi waktu dan provenance'};
}
export function mergeObservations(saved, incoming) {
 const map=new Map(saved.map(x=>[x.id,x]));const conflicts=[];
 for(const item of incoming){if(!item.id||!validTime(item.observedAt))continue;const old=map.get(item.id);if(!old){map.set(item.id,item);continue;}if(JSON.stringify(old)!==JSON.stringify(item))conflicts.push(item.id);}
 return {records:[...map.values()].sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt)),conflicts};
}
export function locationConfidence(evidence) {
 const valid=(Array.isArray(evidence)?evidence:[]).filter(x=>x&&x.synthetic!==true&&coreAttested(x.coreAttestation,'location')&&typeof x.region==='string'&&typeof x.source==='string'&&typeof x.family==='string'&&['negara','wilayah'].includes(x.level)&&Number.isFinite(x.radiusKm)&&x.radiusKm>=25);
 if(!valid.length)return {level:'belum-diketahui',region:null,radiusKm:null,reason:'Tidak ada bukti lokasi agregat'};
 const groups=new Map();for(const p of valid){if(!groups.has(p.region))groups.set(p.region,[]);groups.get(p.region).push(p);}
 if(groups.size!==1)return {level:'dugaan',region:null,radiusKm:null,reason:'Sumber menunjukkan wilayah berbeda; lokasi tidak ditentukan'};
 const [region,group]=groups.entries().next().value,families=new Set(group.map(p=>p.family));
 return {level:families.size>=2?'perkiraan-kuat':'perkiraan-lemah',region,radiusKm:Math.max(...group.map(p=>p.radiusKm)),reason:families.size>=2?'Dua atau lebih keluarga sumber cocok pada wilayah, bukan identitas orang':'Satu keluarga sumber; lokasi fisik belum diketahui'};
}
export function fixtureChain(record,records,until) {
 if(!record?.synthetic||record.layer!=='attack')return {available:false,nodes:[],edges:[],reason:'Tidak ada rantai serangan yang terverifikasi'};
 const seen=records.filter(x=>x.synthetic&&x.layer==='attack'&&(until==null||Date.parse(x.observedAt)<=Date.parse(until)));
 const nodes=seen.map(x=>({id:x.id,label:x.label,source:x.source,observedAt:x.observedAt}));
 const edges=nodes.length>1?[{from:nodes[0].id,to:nodes[1].id,confidence:'dugaan',reason:'Urutan waktu sintetis; tidak membuktikan hubungan'}]:[];
 return {available:true,nodes,edges,reason:'Replay ilustratif, tanpa IP/domain/identitas pihak ketiga'};
}
export function flagAggregateAnomaly({previous,current,elapsedSeconds,limitPerSecond}) {
 if(![previous,current,elapsedSeconds,limitPerSecond].every(Number.isFinite)||elapsedSeconds<=0||limitPerSecond<0||previous<0||current<0)return {state:'belum-diketahui',reason:'Pengukuran atau interval tidak lengkap'};
 const change=Math.abs(current-previous)/elapsedSeconds;
 return {state:change>limitPerSecond?'anomali-perlu-tinjau':'tidak-ada-anomali-pada-aturan-ini',changePerSecond:change,reason:'Aturan diagnostik agregat; bukan bukti spoofing atau pelaku'};
}

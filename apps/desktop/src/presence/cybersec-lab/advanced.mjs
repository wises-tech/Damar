/** Advanced defensive analysis components. Offline, no external requests or operational actions. */
import {coreAttested} from './core-attestation.mjs';
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const utc=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const mean=xs=>xs.reduce((s,x)=>s+x,0)/xs.length;
export function aggregateRiskForecast(samples,{window=4,minHistory=12,synthetic=false}={}){
 if(!Array.isArray(samples)||samples.length<minHistory||!Number.isInteger(window)||window<2||minHistory<=window)return {state:'belum-tersedia',reason:'Riwayat agregat belum cukup'};
 const ordered=samples.slice().sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt));
 if(ordered.some(x=>!utc(x.observedAt)||!finite(x.count)||x.count<0||x.synthetic!==synthetic||(!synthetic&&!coreAttested(x.coreAttestation,'aggregate-forecast'))))return {state:'belum-terverifikasi',reason:'Data sumber, waktu atau hitungan belum lengkap'};
 const interval=Date.parse(ordered[1].observedAt)-Date.parse(ordered[0].observedAt);if(interval<=0||ordered.slice(1).some((x,i)=>Date.parse(x.observedAt)-Date.parse(ordered[i].observedAt)!==interval))return {state:'belum-terverifikasi',reason:'Interval waktu tidak konsisten'};
 const values=ordered.map(x=>x.count),errors=[];
 for(let i=window;i<values.length;i++)errors.push(Math.abs(mean(values.slice(i-window,i))-values[i]));
 const next=mean(values.slice(-window)),mae=mean(errors);
 return {state:synthetic?'simulasi':'estimasi-agregat',nextAt:new Date(Date.parse(ordered.at(-1).observedAt)+interval).toISOString(),estimate:next,lower:Math.max(0,next-mae),upper:next+mae,walkForwardMae:mae,observations:values.length,note:'Baseline moving average dan rentang error historis; bukan probabilitas atau jaminan serangan.'};
}
export function aggregateRoutingChange(before,after){if(!before||!after||!utc(before.observedAt)||!utc(after.observedAt)||Date.parse(after.observedAt)<=Date.parse(before.observedAt)||!finite(before.announcementCount)||!finite(after.announcementCount)||before.announcementCount<0||after.announcementCount<0||before.source!==after.source||before.scope!==after.scope)return {state:'belum-diketahui',reason:'Bandingkan sumber, cakupan dan waktu yang sama'};
 return {state:'observasi-agregat',delta:after.announcementCount-before.announcementCount,note:'Perubahan jumlah pengumuman tidak membuktikan pembajakan rute.'};}
export function normalizePublicBreachNotice(notice){
 if(!notice||!coreAttested(notice.coreAttestation,'breach-notice')||typeof notice.organization!=='string'||!notice.organization.trim()||typeof notice.category!=='string'||!utc(notice.publishedAt)||typeof notice.publicSource!=='string')return {state:'belum-terverifikasi'};
 let source;try{source=new URL(notice.publicSource);}catch{return {state:'belum-terverifikasi'};}
 if(source.protocol!=='https:'||source.username||source.password||source.search||source.hash)return {state:'belum-terverifikasi'};
 // Never return bodies, samples, identities, credentials or leak URLs. Only official announcement metadata.
 return {state:'pemberitahuan-publik',organization:notice.organization.slice(0,120),category:notice.category.slice(0,80),publishedAt:notice.publishedAt,source:source.origin+source.pathname,note:'Metadata pemberitahuan publik, bukan isi data bocor.'};
}
export function decoyReplay(events,until){if(!Array.isArray(events)||!utc(until)||events.some(e=>e.synthetic!==true||!utc(e.at)||!['connection','policy-block','closed'].includes(e.kind)))return {state:'belum-tersedia',events:[]};return {state:'simulasi-offline',events:events.filter(e=>Date.parse(e.at)<=Date.parse(until)).map(e=>({at:e.at,kind:e.kind})),note:'Tidak ada layanan atau port umpan dibuka.'};}

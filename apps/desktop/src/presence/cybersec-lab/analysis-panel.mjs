import {aggregateRiskForecast,aggregateRoutingChange,decoyReplay,normalizePublicBreachNotice} from './advanced.mjs';
import {resolveAggregateEvidence} from './source-fallback.mjs';
import {signedDelta} from './core-attestation.mjs';
/** UI-only fixed synthetic examples, no live provider and no operational behavior. */
export function buildLabAnalysis(){
 const counts=[6,9,5,7,8,7,10,8,9,6,10,8],samples=counts.map((count,i)=>({count,observedAt:new Date(Date.UTC(2026,11,24,i)).toISOString(),synthetic:true}));
 const forecast=aggregateRiskForecast(samples,{synthetic:true}),before={source:'fixture',scope:'aggregate-demo',observedAt:'2026-12-24T08:00:00Z',announcementCount:120},after={...before,observedAt:'2026-12-24T09:00:00Z',announcementCount:125};
 const routing=aggregateRoutingChange(before,after),at='2026-12-24T09:00:00Z',replay=decoyReplay([{at,synthetic:true,kind:'policy-block'}],at);
 const official=resolveAggregateEvidence({policy:{layer:'aggregate',scope:'country',metric:'count',unit:'events',approvedSources:[],ttlMs:3600000},now:'2026-12-24T10:00:00.000Z'});
 return {kind:'simulasi-offline',counts,forecast,routing,replay,official,breach:normalizePublicBreachNotice(null)};
}
export function renderLabAnalysis(container){
 const data=buildLabAnalysis();const root=document.createElement('section');root.className='lab-analysis';root.dataset.labAnalysis='true';const make=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
 root.append(make('h3','Analisis agregat uji'),make('p','SIMULASI - bukan Pandawa live, sumber asli belum terverifikasi.','notice'));
 const add=(title,lines)=>{const card=document.createElement('div');card.className='detail-field';card.append(make('b',title));for(const line of lines)card.append(make('p',line));root.append(card);};
 add('Baseline estimasi agregat',[data.forecast.state,'Estimasi interval berikut: '+data.forecast.estimate.toFixed(1),'Rentang error historis: '+data.forecast.lower.toFixed(1)+'–'+data.forecast.upper.toFixed(1),'MAE walk-forward: '+data.forecast.walkForwardMae.toFixed(2),data.forecast.note]);const chart=document.createElement('div');chart.className='analysis-bars';chart.setAttribute('aria-label','12 hitungan agregat sintetis');for(const count of data.counts){const bar=make('span',String(count));bar.style.height=(count*5)+'px';chart.append(bar);}root.append(chart);
 add('Perubahan BGP agregat (fixture)',['Delta pengumuman: '+signedDelta(data.routing.delta),data.routing.note]);
 add('Replay decoy offline',[data.replay.state,'Peristiwa fixture: '+data.replay.events.length,'Tidak ada layanan umpan jaringan aktif.']);
 add('Sumber resmi / fallback',[data.official.state,data.official.reason,'Tidak ada bukti bukan berarti nol kejadian.']);
 add('Pemberitahuan kebocoran publik',[data.breach.state,'Tidak ada data asli atau isi bocor dimuat.']);
 container.append(root);return {data,dispose:()=>root.remove()};
}

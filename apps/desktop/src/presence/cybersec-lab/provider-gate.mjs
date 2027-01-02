/** Provider activation gate. Counts adapter invocations, not vendor tile/byte billing.
 * No credentials or network requests. Actual vendor quota/cost control must be verified upstream. */
import {coreAttested} from './core-attestation.mjs';
const providers=new Set(['cloudflare-radar','ripe-ris']);
export function providerDecision(grant, now=new Date().toISOString()){
 if(!grant||!providers.has(grant.provider))return {allowed:false,reason:'Penyedia tidak dikenal'};
 if(grant.ownerApproved!==true||!coreAttested(grant.coreAttestation,grant.provider,now))return {allowed:false,reason:'Akses resmi belum diatestasi Core atau izin owner belum ada'};
 if(!coreAttested(grant.spendGuardAttestation,grant.provider+':spend-guard',now)||!Number.isSafeInteger(grant.remainingInvocations)||grant.remainingInvocations<=0)return {allowed:false,reason:'Batas biaya atau kapasitas penggunaan belum terverifikasi'};
 if(grant.receiptId!==grant.coreAttestation.receiptId)return {allowed:false,reason:'Receipt tidak cocok dengan atestasi Core'};
 const at=Date.parse(now),expires=Date.parse(grant.expiresAt);
 if(!Number.isFinite(at)||!Number.isFinite(expires)||expires<=at)return {allowed:false,reason:'Persetujuan tidak berlaku'};
 return {allowed:true,reason:'Gerbang aplikasi lulus; bukan jaminan vendor bebas biaya'};
}
export function guardedFactory(provider, grant, create, getTime=()=>new Date().toISOString()){
 if(typeof create!=='function')throw Error('Factory tidak tersedia');
 let remaining=grant?.remainingInvocations??0,attempts=0;
 return {status:()=>({...providerDecision({...grant,provider,remainingInvocations:remaining},getTime()),attempts,remainingInvocations:remaining}),
 async open(input){if(grant?.provider!==provider)return {state:'diblokir',reason:'Penyedia tidak sesuai grant'};const d=providerDecision({...grant,remainingInvocations:remaining},getTime());if(!d.allowed)return {state:'diblokir',reason:d.reason};
  remaining--;attempts++;try{const result=await create(input);return {state:'tersedia',result};}catch{return {state:'gagal',reason:'Factory tidak berhasil; tidak retry otomatis'};}
 }};
}
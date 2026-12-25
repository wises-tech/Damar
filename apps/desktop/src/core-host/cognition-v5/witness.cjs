'use strict';
const fs=require('node:fs');
const {createHash}=require('node:crypto');
function read(file){
  const b=fs.readFileSync(file);
  if(!b.length||b.length>4000000) throw Error('SIZE');
  const hash=createHash('sha256').update(b).digest('hex');
  const times=b.toString('utf8').trim().split(/\r?\n\r?\n+/).flatMap((block,i)=>{
    const [num,line,...text]=block.trim().split(/\r?\n/);
    if(+num!==i+1||!text.join('').trim()) throw Error('CUE');
    const pair=line.split('-->').map(part=>{
      const m=/^(\d\d):([0-5]\d):([0-5]\d),(\d{3})$/.exec(part.trim());
      if(!m) throw Error('TIME');
      return ((+m[1]*60 + +m[2])*60 + +m[3])*1000 + +m[4];
    });
    if(pair.length!==2||pair[1]<=pair[0]) throw Error('ORDER');
    return pair;
  });
  return {hash,times};
}
function witness({target,reference}){
  const a=read(target),b=read(reference);
  if(a.times.length!==b.times.length) throw Error('COUNT');
  const max=a.times.reduce((d,t,i)=>Math.max(d,Math.abs(t-b.times[i])),0);
  return {sha256:a.hash,reference_hash:b.hash,max_delta_ms:max,pass:max<=100};
}
if(require.main===module) process.stdout.write(JSON.stringify(witness(JSON.parse(fs.readFileSync(0,'utf8')))));
module.exports={witness};

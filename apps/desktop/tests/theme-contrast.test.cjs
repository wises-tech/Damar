'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');

test('every shipped reference theme keeps readable palette text above WCAG AA normal-text contrast',()=>{
 const renderer=path.resolve(__dirname,'../prototype-w5-cli/20261114-000108/damar.py');
  const script=`import json,runpy\np=runpy.run_path(${JSON.stringify(renderer)})\nt=p['THEME_PRESETS']\ndef l(h):\n c=[int(h[i:i+2],16)/255 for i in (1,3,5)]\n c=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in c]\n return .2126*c[0]+.7152*c[1]+0.0722*c[2]\ndef c(a,b):\n x,y=sorted((l(a),l(b)),reverse=True)\n return (x+.05)/(y+.05)\nprint(json.dumps({n:{k:round(c(t[n][k],t[n]['panel']),2) for k in ('text','muted','primary','secondary','accent')} for n in t}))`;
 const result=spawnSync('python',['-c',script],{encoding:'utf8',timeout:10000});
 assert.equal(result.status,0,result.stderr);
 const ratios=JSON.parse(result.stdout);
 assert.deepEqual(Object.keys(ratios).sort(),['cyberpunk','damar-ember','emerald','tokyonight'].sort().concat(['codex-dark']).sort());
 for(const [theme,colors] of Object.entries(ratios))for(const [name,ratio] of Object.entries(colors))
  assert.ok(ratio>=4.5,`${theme}.${name}: ${ratio}:1 is below WCAG AA`);
});

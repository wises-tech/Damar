'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const {restrictedChildEnvironment}=require('../src/cli/child-environment.cjs');

test('renderer, native input and owned worker all use the restricted environment builder',()=>{
 for(const file of ['w5-input.cjs','native-input.cjs','owned-work.cjs']){
  const source=fs.readFileSync(path.join(__dirname,'../src/cli',file),'utf8');
  assert.match(source,/restrictedChildEnvironment\(\)/,file);
  assert.doesNotMatch(source,/\.\.\.process\.env|env:\s*process\.env/,file);
 }
 assert.match(fs.readFileSync(path.join(__dirname,'../src/cli/owned-work.cjs'),'utf8'),/execArgv:\[\]/);
});

test('child process cannot read Core credentials or unrelated parent secrets',()=>{
 const source={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,
  DAMAR_TOKEN:'test-owner-secret-not-for-child',CORE_SECRET:'test-core-secret-not-for-child',NODE_OPTIONS:'--require=must-not-inherit',
  TERM:'xterm-256color',NO_COLOR:'1'};
 const env=restrictedChildEnvironment(source);
 const probe=spawnSync(process.execPath,['-e','process.stdout.write(JSON.stringify({token:process.env.DAMAR_TOKEN??null,core:process.env.CORE_SECRET??null,nodeOptions:process.env.NODE_OPTIONS??null,term:process.env.TERM,noColor:process.env.NO_COLOR}))'],{encoding:'utf8',env,timeout:5000});
 assert.equal(probe.status,0,probe.stderr);
 assert.deepEqual(JSON.parse(probe.stdout),{token:null,core:null,nodeOptions:null,term:'xterm-256color',noColor:'1'});
});

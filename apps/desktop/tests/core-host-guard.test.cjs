'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const host=path.join(__dirname,'../src/core-host/core-host.cjs');
// Runs in a child so the guard's prototype patch never leaks into the test runner.
const probe=`const {installEgressGuard}=require(${JSON.stringify(host)});const net=require('node:net'),http=require('node:http');
const denied=installEgressGuard();const results={};
const srv=http.createServer((q,s)=>s.end('ok')).listen(0,'127.0.0.1',async()=>{
 const port=srv.address().port;
 results.loopback=await fetch('http://127.0.0.1:'+port).then(r=>r.status,e=>'ERR');
 results.external=await fetch('http://10.255.255.1:81',{signal:AbortSignal.timeout(3000)}).then(r=>r.status,e=>String(e.cause?.message||e.message));
 results.rawSocket=await new Promise(r=>{const s=net.connect(443,'93.184.216.34');s.on('error',e=>r(e.message));s.on('connect',()=>r('CONNECTED'));});
 results.denied=denied.length;srv.close();process.stdout.write(JSON.stringify(results));});`;
test('isolated Core egress guard allows loopback and denies every non-loopback TCP connection',()=>{
 const r=spawnSync(process.execPath,['-e',probe],{encoding:'utf8',timeout:20000});
 assert.equal(r.status,0,r.stderr);
 const out=JSON.parse(r.stdout);
 assert.equal(out.loopback,200);
 assert.match(out.external,/EGRESS_DENIED_ISOLATED_CORE/);
 assert.match(out.rawSocket,/EGRESS_DENIED_ISOLATED_CORE/);
 assert.equal(out.denied,2);
});
test('host refuses unsafe session paths and inherited credentials before starting anything',()=>{
 for(const args of [[],['C:/Windows/Temp/x'],[TEST_SCRATCH + '/../escape']]){
  const r=spawnSync(process.execPath,[host,...args],{encoding:'utf8',timeout:20000,env:{...process.env,NODE_OPTIONS:''}});
  assert.notEqual(r.status,0);assert.match(r.stderr,/EXPLICIT_NEW_SCRATCH_SESSION_REQUIRED/);
 }
 const r=spawnSync(process.execPath,[host,TEST_SCRATCH + '/claude-guard-unused'],{encoding:'utf8',timeout:20000,env:{...process.env,DAMAR_CORE_HOST_CHILD:'1',USERPROFILE:'C:\\Users\\someone',DAMAR_TOKEN:'x'}});
 assert.notEqual(r.status,0);assert.match(r.stderr,/UNISOLATED_ENVIRONMENT_REFUSED/);
});

'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ServiceClient } = require('../src/cli/service.cjs');
function setup(mutation) {
  const root = fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/client-fixture-');
  fs.writeFileSync(path.join(root, 'session.json'), JSON.stringify({ address: 'http://127.0.0.1:29623' }));
  fs.writeFileSync(path.join(root, 'credentials.json'), JSON.stringify({ owner: 'fixture-not-a-live-secret-owner', requester: 'fixture-not-a-live-secret-requester' }));
  const calls = [];
  const client = new ServiceClient({ sessionDirectory: root, intentDirectory: path.join(root, 'intents'), transport: async (url, options) => {
    calls.push({ url, method: options.method || 'GET' });
    if (url.endsWith('/overview')) return { ok: true, json: async () => ({ connection: 'online', runtimeInstanceId: 'fixture-runtime' }) };
    if (url.endsWith('/state')) return { ok: true, status: 200, text: async () => JSON.stringify({success:true,data:{authority:'isolated-test',plans:[],jobs:[],approvals:[]}}) };
    return mutation(url, options);
  } });
  return { root, client, calls };
}
test('lost response cannot replay after client restart', async () => {
  const s = setup(async () => { throw Error('fixture dropped response after possible dispatch'); });
  const result = await s.client.mutate('plan', { text: 'synthetic fixture', syntheticData: true });
  assert.equal(result.state, 'OUTCOME_UNKNOWN_HELD');
  await assert.rejects(s.client.mutate('plan', { text: 'synthetic fixture', syntheticData: true }), /HELD/);
  const restart = new ServiceClient({ sessionDirectory: s.root, intentDirectory: path.join(s.root, 'intents'), transport: s.client.transport });
  await assert.rejects(restart.mutate('plan', { text: 'synthetic fixture', syntheticData: true }), /HELD/);
  assert.equal(s.calls.filter(c => c.method === 'POST').length, 1);
});
test('wrong role is refused before any request', async () => {
  const s = setup(async () => { throw Error('must not dispatch'); });
  await assert.rejects(s.client.mutate('approve', { planId: 'plan', version: 1 }), /ROLE_DENIED/);
  assert.equal(s.calls.length, 0);
});
test('approval grant stays memory-only and is omitted from returned result', async () => {
  const grant = 'fixture-grant-not-live';
  const s = setup(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ success: true, data: { schemaVersion: 1, authority: 'isolated-test', planId: 'plan', version: 1, approvalId: grant, expiresAt: 1000 } }) }));
  const result = await s.client.mutate('approve', { planId: 'plan', version: 1 }, { role: 'owner' });
  assert.equal(result.state, 'ACKNOWLEDGED');
  assert.equal(JSON.stringify(result).includes(grant), false);
  assert.equal(JSON.stringify(s.client.intents.list()).includes(grant), false);
  assert.equal(s.client.grants.get('plan').approvalId, grant);
  assert.equal(s.client.intents.list().length, 0);
});
test('malformed and negative replies retain holds', async () => {
  for (const reply of ['{', '{}', JSON.stringify({ success: false, error: { code: 'ROLE_DENIED' } })]) {
    const s = setup(async () => ({ ok: reply === '{}', status: 403, text: async () => reply }));
    const result = await s.client.mutate('cancel', { planId: 'plan', version: 1 });
    assert.equal(result.state, 'OUTCOME_UNKNOWN_HELD');
    assert.equal(s.client.intents.list().length, 1);
  }
});
test('empty HTTP 404 remains a negative response, while malformed success fails closed',async()=>{
 const fixture=setup(async()=>({ok:false,status:404,text:async()=>''}));
 const missing=await fixture.client.request('/api/v1/console/plugins');
 assert.equal(missing.ok,false);assert.equal(missing.status,404);assert.equal(missing.body,null);
 fixture.client.transport=async()=>({ok:true,status:200,text:async()=>''});
 await assert.rejects(fixture.client.request('/api/v1/console/plugins'),/SERVICE_RESPONSE_UNAVAILABLE/);
});
test('authenticated transport cannot send credentials through URL authority/path escapes or arbitrary methods',async()=>{
 const fixture=setup(async()=>{throw Error('must not dispatch');});
 for(const route of ['@example.test/','//example.test/','/../api/r6/state','/api/r6/state?redirect=1','/api/v1/console/plugins/../ai/chat','/api/v1/console/skills'])await assert.rejects(fixture.client.request(route),/SERVICE_ROUTE_DENIED/);
 await assert.rejects(fixture.client.request('/api/v1/console/plugins',{method:'POST',body:{}}),/SERVICE_ROUTE_DENIED/);
 await assert.rejects(fixture.client.request('/api/r6/approve',{method:'POST',body:{planId:'fixture',version:1}}),/ROLE_DENIED/);
 assert.equal(fixture.calls.length,0);
});
test('identity reads have a bounded body and an internal deadline even with a caller signal',async()=>{
 const fixture=setup(async()=>{});let observedSignal;
 fixture.client.transport=async(url,options)=>{observedSignal=options.signal;return new Response('x'.repeat(1024*1024+1),{status:200});};
 const caller=new AbortController();await assert.rejects(fixture.client.identity(caller.signal),/UNRECOGNIZED_RUNTIME/);
 assert.notStrictEqual(observedSignal,caller.signal);assert.equal(observedSignal.aborted,false);
 caller.abort();assert.equal(observedSignal.aborted,true);
});

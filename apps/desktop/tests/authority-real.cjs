'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const inherited = path.join(root, 'inherited-v53');
const scratch = fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/cli-authority-');
async function main() {
  let runtime;
  const cases = [];
  try {
    runtime = await require(path.join(inherited, 'src/r7r3/launcher.cjs')).start({ directory: path.join(scratch, 'private-session'), root: inherited, port: 29623 });
    const request = async (action, body, role = 'requester') => {
      const headers = { 'content-type': 'application/json' };
      if (role !== 'none') headers.authorization = 'Bearer ' + runtime.credentials[role];
      const response = await fetch(runtime.address + '/api/r6/' + action, { method: action === 'state' ? 'GET' : 'POST', headers,
        body: action === 'state' ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(3000) });
      return { status: response.status, ...(await response.json()) };
    };
    const plan = async () => {
      const result = await request('plan', { text: 'synthetic authority test', syntheticData: true });
      assert.equal(result.success, true); return { planId: result.data.planId, version: result.data.version };
    };
    const denial = (reply, code) => { assert.equal(reply.success, false); assert.equal(reply.error.code, code); cases.push(code); };
    denial(await request('state', undefined, 'none'), 'AUTHENTICATION_REQUIRED');
    const p = await plan();
    denial(await request('approve', p), 'ROLE_DENIED');
    denial(await request('revoke', p), 'ROLE_DENIED');
    denial(await request('execute', { ...p, approvalId: 'not-approved', requestId: 'test' }), 'APPROVAL_REQUIRED');
    const approval = await request('approve', p, 'owner'); assert.equal(approval.success, true);
    const grant = approval.data.approvalId;
    const revoked = await request('revoke', p, 'owner'); assert.equal(revoked.data.revoked, true);
    denial(await request('execute', { ...p, approvalId: grant, requestId: 'revoked-request' }), 'APPROVAL_REVOKED');
    const expiryPlan = await plan();
    const expiry = await request('approve', { ...expiryPlan, ttlMs: 1 }, 'owner'); assert.equal(expiry.success, true);
    await new Promise(resolve => setTimeout(resolve, 30));
    denial(await request('execute', { ...expiryPlan, approvalId: expiry.data.approvalId, requestId: 'expired-request' }), 'APPROVAL_EXPIRED');
    const revised = await plan();
    const beforeRevise = await request('approve', revised, 'owner'); assert.equal(beforeRevise.success, true);
    const revision = await request('revise', { ...revised, text: 'synthetic revised input', syntheticData: true }); assert.equal(revision.success, true);
    const stale = await request('execute', { ...revised, approvalId: beforeRevise.data.approvalId, requestId: 'stale-request' });
    assert.equal(stale.success, false); cases.push('TOCTOU_STALE_VERSION_DENIED:' + stale.error.code);
    const valid = await plan(); const validApproval = await request('approve', valid, 'owner');
    const execution = await request('execute', { ...valid, approvalId: validApproval.data.approvalId, requestId: 'valid-request' }); assert.equal(execution.success, true);
    await new Promise(resolve => setTimeout(resolve, 30));
    const verified = await request('verify', valid); assert.equal(verified.data.verified, true); cases.push('PLAN_APPROVE_EXECUTE_VERIFY');
    const state = await request('state'); assert.equal(state.data.jobs.length, 1); cases.push('DENIED_PATHS_CREATED_NO_JOBS');
    const report = { version: 'cli-engineering-01 / inherited-v53', status: 'PASS_SCOPED', classification: 'REAL_SERVICE_DIRECT_API',
      cases, cliInteractiveApproval: 'NOT_RUN', supervisor: 'NOT_RUN', inference: 0 };
    fs.writeFileSync(path.join(scratch, 'authority-real.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally { await runtime?.stop(); }
}
main().catch(error => { console.error('AUTHORITY_PROBE_FAILED', error.code || error.name); process.exitCode = 1; });

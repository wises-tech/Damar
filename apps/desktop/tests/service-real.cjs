'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { ServiceClient } = require('../src/cli/service.cjs');
const root = path.resolve(__dirname, '..');
const inherited = path.join(root, 'inherited-v53');
const scratch = fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/cli-real-');
async function main() {
  let runtime;
  const checks = [];
  try {
    runtime = await require(path.join(inherited, 'src/r7r3/launcher.cjs')).start({ directory: path.join(scratch, 'private-session'), root: inherited, port: 29623 });
    const client = new ServiceClient({ sessionDirectory: path.join(scratch, 'private-session'), intentDirectory: path.join(scratch, 'intents') });
    const before = await client.state(); assert.equal(before.plans.length, 0);
    checks.push('authenticated fresh-state readback');
    const result = await client.mutate('plan', { text: 'synthetic CLI real-service contract probe', syntheticData: true });
    assert.equal(result.state, 'ACKNOWLEDGED');
    const after = await client.state(); assert.equal(after.plans.length, 1);
    assert.equal(after.plans[0].planId, result.data.planId);
    checks.push('real bounded synthetic plan acknowledged and independently read back');
    assert.equal(client.intents.list().length, 0);
    assert.equal((await client.state()).plans.length, 1);
    checks.push('action-specific acknowledged plan releases CLI gate without duplicate plan');
    await assert.rejects(client.mutate('approve', { planId: result.data.planId, version: 1 }), /ROLE_DENIED/);
    checks.push('requester owner-action denial before dispatch');
    await assert.rejects(client.request('/api/r6/unknown'), /SERVICE_ROUTE_DENIED/);
    await assert.rejects(client.request('/api/v1/console/skills'), /SERVICE_ROUTE_DENIED/);
    checks.push('unknown mutation-like and guessed Skills routes denied locally before authenticated dispatch');
    const restart = new ServiceClient({ sessionDirectory: path.join(scratch, 'private-session'), intentDirectory: path.join(scratch, 'intents') });
    assert.equal(restart.intents.list().length, 0);
    checks.push('new client observes confirmed receipt without pending hold');
    const report = { version: 'cli-engineering-01', classification: 'REAL_SERVICE', status: 'PASS_SCOPED', checks,
      paidInference: 0, scope: 'new client plan/read/hold only; full approval/execute/reconcile workflow NOT_RUN' };
    fs.writeFileSync(path.join(scratch, 'service-real.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally { await runtime?.stop(); }
}
main().catch(error => { console.error('REAL_SERVICE_PROBE_FAILED', /^[A-Z0-9_]+$/.test(error.message) ? error.message : error.code || error.name); process.exitCode = 1; });

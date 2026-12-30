'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateRequest, validateResponse } = require('../src/cli/contracts.cjs');
const binding = { planId: 'test-plan', version: 1 };
test('roles and fields reject direct dispatcher bypass', () => {
  for (const action of ['approve', 'revoke']) {
    assert.throws(() => validateRequest(action, binding, 'requester'), /ROLE_DENIED/);
    assert.equal(validateRequest(action, binding, 'owner'), binding);
  }
  assert.throws(() => validateRequest('execute', { ...binding, approvalId: 'test-grant', requestId: 'request', owner: true }, 'requester'), /INVALID_SCHEMA/);
  assert.throws(() => validateRequest('plan', { text: 'synthetic', syntheticData: false }, 'requester'));
  assert.throws(() => validateRequest('cancel', { ...binding, version: NaN }, 'requester'));
});
test('every mutation requires action-specific acknowledgement', () => {
  const requests = { plan: { text: 'synthetic', syntheticData: true }, revise:{...binding,text:'synthetic revision',syntheticData:true}, approve: binding, revoke: binding,
    execute: { ...binding, approvalId: 'grant', requestId: 'request' }, verify: binding, cancel: binding };
  const results = { plan: { ...binding, status: 'PLANNED', inputDigest: 'a'.repeat(64) },revise:{...binding,version:2,status:'PLANNED',inputDigest:'b'.repeat(64)},
    approve: { ...binding, approvalId: 'grant', expiresAt: 1000 }, revoke: { planId: binding.planId, revoked: true },
    execute: { ...binding, status: 'QUEUED' }, verify: { ...binding, status: 'VERIFIED', verified: true, result: { sha256: 'a'.repeat(64) } },
    cancel: { ...binding, status: 'CANCELLED' } };
  for (const [action, request] of Object.entries(requests)) {
    const response = { success: true, data: { schemaVersion: 1, authority: 'isolated-test', ...results[action] } };
    assert.ok(validateResponse(action, response, request));
    for (const malformed of [null, {}, { success: true }, { ...response, data: { ...response.data, planId: request.planId ? 'wrong' : '' } }, { ...response, data: { ...response.data, authority: 'production' } }])
      assert.throws(() => validateResponse(action, malformed, request), /OUTCOME_UNKNOWN_HELD/);
  }
});
test('revision acknowledgement requires exact next version, not matching old version',()=>{
 const request={...binding,text:'synthetic',syntheticData:true};
 assert.equal(validateRequest('revise',request,'requester'),request);
 assert.throws(()=>validateRequest('revise',{...request,version:0},'requester'),/INVALID_PLAN_BINDING/);
 const data={schemaVersion:1,authority:'isolated-test',...binding,status:'PLANNED',inputDigest:'a'.repeat(64)};
 for(const version of [1,3])assert.throws(()=>validateResponse('revise',{success:true,data:{...data,version}},request),/OUTCOME_UNKNOWN_HELD/);
});

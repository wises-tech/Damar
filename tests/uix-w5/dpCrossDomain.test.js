"use strict";

// DP-L6 — cross-domain scenarios + authority-boundary proof. Approval and
// Notification run together over the REAL frozen-HC fabric. The single physical
// execution here uses the ACTIVATE effect (the approval suite owns DEACTIVATE);
// distinct replay digests let both suites run in one process.

const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("./dpHarness");
const { createMemoryAccStore } = require("../../src/cognition");
const { createNotificationDomain } = require("../../src/notification");

test.before(async () => { await h.setup(); });

async function pendingApproval(opts) {
    const acc = createMemoryAccStore();
    const ap = h.newApprovalDomain(acc);
    const { result } = await h.suspend(opts);
    const approval = await ap.createFromSuspension(result, { sourceRef: { entity_type: "approval", entity_id: "x" } });
    return { acc, ap, result, approval, requirement: result.confirmationRequirement };
}
async function whileRevoked(fn) {
    const before = await h.ctx.composition.canonicalOwner.store.getCapability(h.DEACT);
    await h.ctx.composition.canonicalOwner.revoke(h.DEACT, "dp-test");
    try { return await fn(); }
    finally { await h.ctx.composition.canonicalOwner.store.upsertCapability(h.DEACT, before.status, before.generation, before.payload); }
}

test("D1 ActionIntent -> HC REQUIRE_CONFIRMATION -> DP Approval PENDING", async () => {
    const { approval, result } = await pendingApproval();
    assert.equal(result.outcome, "OWNER_CONFIRMATION_REQUIRED");
    assert.equal(approval.state, "PENDING");
    assert.equal(approval.confirmation_requirement_ref, result.confirmationRequirement.requirementId);
});

test("D2/D3 two surfaces observe one approval; a decision on A is seen as APPROVED on B", async () => {
    const acc = createMemoryAccStore();
    const surfaceA = h.newApprovalDomain(acc);
    const surfaceB = h.newApprovalDomain(acc);
    const { result } = await h.suspend();
    const a = await surfaceA.createFromSuspension(result);
    await surfaceB.createFromSuspension(result); // B observes the same approval
    await whileRevoked(() => surfaceA.decide({ approvalId: a.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) }));
    assert.equal((await surfaceB.get(a.approval_id)).state, "APPROVED");
});

test("D4/D5 a valid APPROVE produces HC evidence, the Gate re-evaluates, and a fresh ALLOW executes", async () => {
    h.ctx.service.deactivateMode();                       // NORMAL, so the ACTIVATE effect is observable
    const acc = createMemoryAccStore();
    const ap = h.newApprovalDomain(acc);
    const { result } = await h.suspend({ capId: h.ACT, operation: "activate" });
    const a = await ap.createFromSuspension(result);
    const r = await ap.decide({ approvalId: a.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) });
    assert.equal(r.bridge.authority_result, "ALLOW");     // D4: evidence accepted, Gate re-evaluated
    assert.ok(r.bridge.execution_id);                     // D5: fresh ALLOW executed
    assert.equal(h.ctx.service.uiMode, "MATA_DEWA");
});

test("D6/D7 a fresh DENY does not execute and APPROVED alone never executes", async () => {
    const p = await pendingApproval();
    const ui = h.ctx.service.uiMode;
    const r = await whileRevoked(() => p.ap.decide({ approvalId: p.approval.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(p.requirement) }));
    assert.equal(r.approval.state, "APPROVED");           // D7: APPROVED recorded
    assert.equal(r.bridge.authority_result, "DENY");      // D6: current authority denied
    assert.equal(r.bridge.execution_id, null);
    assert.equal(h.ctx.service.uiMode, ui);               // nothing executed
});

test("D8/D9 a PENDING approval sources a notification; dismissing it leaves the approval PENDING", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc });
    const { ap, approval } = await pendingApproval();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: approval.approval_id, event: "pending" });
    assert.notEqual(n.notification_id, approval.approval_id);   // separate identities
    assert.equal(n.source_ref.entity_id, approval.approval_id);
    await nd.dismiss(n.notification_id);                         // dismissing the notification...
    assert.equal((await ap.get(approval.approval_id)).state, "PENDING"); // ...does NOT deny/mutate the approval
});

test("D10 when an approval resolves, the related notification is updated but keeps its own identity", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc });
    const { ap, approval } = await pendingApproval();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: approval.approval_id, event: "pending" });
    await ap.decide({ approvalId: approval.approval_id, decision: "DENY" });
    const resolved = await nd.resolve(n.notification_id);       // orchestration resolves the attention
    assert.equal(resolved.state, "RESOLVED");
    assert.equal((await ap.get(approval.approval_id)).state, "DENIED");
    assert.notEqual(resolved.notification_id, approval.approval_id);
});

test("D11 restart with a pending approval: durable record remains, missing HC continuation fails closed", async () => {
    const acc = createMemoryAccStore();
    const live = h.newApprovalDomain(acc);
    const { result } = await h.suspend();
    const a = await live.createFromSuspension(result);
    const restarted = h.newApprovalDomain(acc);
    assert.equal((await restarted.get(a.approval_id)).state, "PENDING");
    const r = await restarted.decide({ approvalId: a.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) });
    assert.equal(r.approval.state, "STALE");
    assert.equal(r.bridge, null);
});

test("D12 a security/DCD incident sources a notification; dismissal does not mutate the incident", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc });
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "security_incident", sourceId: "inc-d12", event: "confirmed", severity: "critical" });
    assert.equal(n.urgency, "INTERRUPTIVE");
    const d = await nd.dismiss(n.notification_id);
    assert.deepEqual(d.source_ref, { entity_type: "security_incident", entity_id: "inc-d12" });
    // the notification domain holds no incident mutator; dismissal touches only the notification
    assert.ok(!Object.keys(nd).some((k) => /incident|resolveSource|mutate/i.test(k)));
});

test("D13 a mission event sources a notification; the notification never owns mission lifecycle", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc });
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "mission", sourceId: "mis-d13", event: "failed", severity: "high" });
    assert.equal(n.source_ref.entity_type, "mission");
    for (const k of ["mission_state", "phase", "owner_approval", "activate", "resume"]) assert.ok(!(k in n));
});

test("D14 repeated identical source events do not flood", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc });
    for (let i = 0; i < 25; i += 1) await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-d14", event: "pending" });
    assert.equal((await nd.list()).length, 1);
});

// ---- Authority boundary (DP §74) -------------------------------------------

test("§74 neither domain is an authority source, APPROVED/notifications cannot execute, zero Gate-bypass paths", async () => {
    const acc = createMemoryAccStore();
    const ap = h.newApprovalDomain(acc);
    const nd = createNotificationDomain({ acc });
    // Neither domain exposes an authority/execution capability.
    for (const k of ["evaluate", "authorize", "allow", "execute", "actuate", "grant", "mint"]) {
        assert.ok(!Object.keys(ap).includes(k), `approval must not expose ${k}()`);
        assert.ok(!Object.keys(nd).includes(k), `notification must not expose ${k}()`);
    }
    // HC confirmation evidence does NOT directly grant ALLOW: a valid human
    // decision on a since-revoked grant is re-evaluated to DENY, proving the
    // single Authority Gate still decides (AUTHORITY_GATE_BYPASS_PATHS=0).
    const p = await pendingApproval();
    const r = await whileRevoked(() => p.ap.decide({ approvalId: p.approval.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(p.requirement) }));
    assert.equal(r.approval.state, "APPROVED");
    assert.equal(r.bridge.authority_result, "DENY");
});

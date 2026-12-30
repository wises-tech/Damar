"use strict";

// DP-L1..L3 — canonical Approval Domain, over the REAL frozen-HC authority
// fabric. Only ONE test reaches a fresh ALLOW and a physical effect (the
// canonical replay ledger reserves each effect once per process); every other
// APPROVE arranges a Gate DENY (grant revoked AFTER suspension, restored after)
// so it never actuates, which still exercises evidence production + Gate
// re-evaluation and proves APPROVED != EXECUTED.

const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("./dpHarness");

test.before(async () => { await h.setup(); });

async function pending(opts) {
    const acc = h.newAcc();
    const ap = h.newApprovalDomain(acc);
    const { result } = await h.suspend(opts);          // grant ACTIVE -> SUSPENDED requirement
    const approval = await ap.createFromSuspension(result);
    return { acc, ap, result, approval, requirement: result.confirmationRequirement };
}
// Revoke the DEACT grant around a single callback, then restore (does not
// disturb other tests). Used AFTER a suspension already exists.
async function whileRevoked(fn) {
    const before = await h.ctx.composition.canonicalOwner.store.getCapability(h.DEACT);
    await h.ctx.composition.canonicalOwner.revoke(h.DEACT, "dp-test");
    try { return await fn(); }
    finally { await h.ctx.composition.canonicalOwner.store.upsertCapability(h.DEACT, before.status, before.generation, before.payload); }
}
function approve(ap, approval, requirement, extra = {}) {
    return ap.decide({ approvalId: approval.approval_id, decision: "APPROVE",
        authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(requirement), ...extra });
}

// ---- happy path: the single executing test (A7/A10/A11 + authority boundary) -
test("A7/A10/A11 APPROVE records a decision, HC mints evidence, the Gate re-evaluates and only then executes", async () => {
    const { ap, approval, requirement } = await pending();
    assert.equal(h.ctx.service.uiMode, "MATA_DEWA");
    const r = await approve(ap, approval, requirement);
    assert.equal(r.approval.state, "APPROVED");            // A7: human decision recorded
    assert.equal(r.bridge.authority_result, "ALLOW");      // A10/A11: evidence valid, Gate re-evaluated to ALLOW
    assert.ok(r.bridge.execution_id);                      // only a fresh ALLOW reaches execution
    assert.equal(h.ctx.service.uiMode, "NORMAL");          // the governed effect ran AFTER re-evaluation
});

test("A1/A2/A4 one canonical approval per requirement, stable id, bound to the exact HC requirement", async () => {
    const { ap, result, approval, requirement } = await pending();
    assert.ok(approval.approval_id.startsWith("apr-"));
    assert.equal(approval.state, "PENDING");
    const again = await ap.createFromSuspension(result);
    assert.equal(again.approval_id, approval.approval_id, "A2: identity stable across re-delivery");
    assert.equal(approval.confirmation_requirement_ref, requirement.requirementId, "A4: bound to exact requirement");
    assert.equal((await ap.list()).filter((x) => x.confirmation_requirement_ref === requirement.requirementId).length, 1);
});

test("A3 requirement_id != approval_id (one-way reference, never collapsed)", async () => {
    const { approval } = await pending();
    assert.notEqual(approval.approval_id, approval.confirmation_requirement_ref);
});

test("A5 approval binds the exact intent revision", async () => {
    const { acc, approval, requirement } = await pending();
    const raw = await acc.getKv(`approval:rec:${approval.approval_id}`);
    assert.equal(raw.intent_revision, requirement.intentRevision);
    assert.equal(raw.intent_id, requirement.intentId);
    assert.equal(raw.policy_revision, requirement.policyRevision);
});

test("A6 pending read model is surface-safe and non-authoritative", async () => {
    const { approval } = await pending();
    assert.equal(approval.state, "PENDING");
    assert.equal(approval.authority_result, "PENDING");
    assert.equal(approval.verification_result, "UNKNOWN");
});

test("A8/A12 DENY records a refusal, mints no positive HC evidence and never executes", async () => {
    const { ap, approval } = await pending();
    const ui = h.ctx.service.uiMode;
    const r = await ap.decide({ approvalId: approval.approval_id, decision: "DENY", actor: "dp-owner" });
    assert.equal(r.approval.state, "DENIED");
    assert.equal(r.bridge, null);                // no bridge, no evidence submitted
    assert.equal(r.approval.authority_result, "PENDING");
    assert.equal(h.ctx.service.uiMode, ui);      // no execution
});

test("A9 APPROVED != EXECUTED: a re-evaluation DENY leaves the governed effect untouched", async () => {
    const p = await pending();
    const ui = h.ctx.service.uiMode;
    const r = await whileRevoked(() => approve(p.ap, p.approval, p.requirement));
    assert.equal(r.approval.state, "APPROVED");       // the human did decide
    assert.equal(r.bridge.authority_result, "DENY");  // but the current Gate denied
    assert.equal(r.bridge.execution_id, null);
    assert.equal(h.ctx.service.uiMode, ui);           // nothing executed
});

test("A13 approve twice is idempotent — no second evidence, no second re-evaluation", async () => {
    const p = await pending();
    const { r1, r2 } = await whileRevoked(async () => {
        const r1 = await approve(p.ap, p.approval, p.requirement);
        const r2 = await approve(p.ap, p.approval, p.requirement);
        return { r1, r2 };
    });
    assert.equal(r1.idempotent, false);
    assert.equal(r2.idempotent, true);
    assert.equal(r2.approval.state, "APPROVED");
    assert.deepEqual(r2.bridge, r1.bridge);  // the recorded resolution, not a fresh bridge
});

test("A14 deny twice is idempotent", async () => {
    const { ap, approval } = await pending();
    await ap.decide({ approvalId: approval.approval_id, decision: "DENY" });
    const r2 = await ap.decide({ approvalId: approval.approval_id, decision: "DENY" });
    assert.equal(r2.idempotent, true);
    assert.equal(r2.approval.state, "DENIED");
});

test("A15/A16 conflicting decisions are deterministic and cannot rewrite the resolution", async () => {
    const p1 = await pending();
    await p1.ap.decide({ approvalId: p1.approval.approval_id, decision: "DENY" });
    await assert.rejects(approve(p1.ap, p1.approval, p1.requirement), (e) => e.code === "ALREADY_RESOLVED");

    const p2 = await pending();
    await whileRevoked(() => approve(p2.ap, p2.approval, p2.requirement));
    await assert.rejects(p2.ap.decide({ approvalId: p2.approval.approval_id, decision: "DENY" }), (e) => e.code === "ALREADY_RESOLVED");
});

test("A17 concurrent decisions resolve to exactly one canonical outcome", async () => {
    const p = await pending();
    const results = await whileRevoked(() => Promise.all([
        approve(p.ap, p.approval, p.requirement),
        approve(p.ap, p.approval, p.requirement)
    ]));
    assert.equal(results.filter((r) => !r.idempotent).length, 1);
    assert.equal(results.filter((r) => r.idempotent).length, 1);
    assert.equal((await p.ap.get(p.approval.approval_id)).state, "APPROVED");
});

test("A18/A19 a decision on a stale (intent/policy) binding is rejected", async () => {
    const { ap, approval, requirement } = await pending();
    await ap.markStale(approval.approval_id, "INTENT_REVISION_CHANGED");
    assert.equal((await ap.get(approval.approval_id)).state, "STALE");
    await assert.rejects(approve(ap, approval, requirement), (e) => e.code === "ALREADY_RESOLVED");
});

test("A20/A21 cancellation and supersession prevent any late approval use", async () => {
    const c = await pending();
    await c.ap.cancel(c.approval.approval_id);
    assert.equal((await c.ap.get(c.approval.approval_id)).state, "CANCELLED");
    await assert.rejects(approve(c.ap, c.approval, c.requirement), (e) => e.code === "ALREADY_RESOLVED");
    const s = await pending();
    await s.ap.supersede(s.approval.approval_id);
    assert.equal((await s.ap.get(s.approval.approval_id)).state, "SUPERSEDED");
    await assert.rejects(s.ap.decide({ approvalId: s.approval.approval_id, decision: "DENY" }), (e) => e.code === "ALREADY_RESOLVED");
});

test("A22 cross-surface: a second domain over the same store sees the same approval", async () => {
    const acc = h.newAcc();
    const surfaceA = h.newApprovalDomain(acc);
    const surfaceB = h.newApprovalDomain(acc);
    const { result } = await h.suspend();
    const a = await surfaceA.createFromSuspension(result);
    const b = await surfaceB.createFromSuspension(result);
    assert.equal(a.approval_id, b.approval_id);
    assert.equal((await surfaceB.get(a.approval_id)).state, "PENDING");
});

test("A23 read model exposes no secrets (principal, intent arguments, evidence, proof)", async () => {
    const { approval } = await pending();
    const keys = Object.keys(approval);
    for (const forbidden of ["principal", "arguments", "confirmationEvidence", "evidence", "proof", "authenticationEvidence", "intent_revision", "grant_revision"]) {
        assert.ok(!keys.includes(forbidden), `surface must not expose ${forbidden}`);
    }
});

test("A24 audit correlation is recorded (audit is correlation, not state owner)", async () => {
    const acc = h.newAcc();
    const audit = h.createAuditLedger();
    const ap = h.newApprovalDomain(acc, { audit });
    const { result } = await h.suspend();
    const a = await ap.createFromSuspension(result);
    await ap.decide({ approvalId: a.approval_id, decision: "DENY" });
    const events = audit.list({});
    const types = events.map((e) => e.eventType);
    assert.ok(types.includes("approval.created"));
    assert.ok(types.includes("approval.denied"));
    assert.ok(events.some((e) => e.correlation && e.correlation.sessionId === "dp-session"));
});

// ---- Restart / durability reconciliation (DP §30-§35) ----------------------

test("AR1/AR2/AR3/AR6 a durable PENDING approval survives restart but its process-local HC continuation does not; decisions fail closed", async () => {
    const acc = h.newAcc();
    const live = h.newApprovalDomain(acc);
    const { result } = await h.suspend();
    const a = await live.createFromSuspension(result);
    const restarted = h.newApprovalDomain(acc);  // brand-new domain, SAME durable store, no live binding
    assert.equal((await restarted.get(a.approval_id)).state, "PENDING", "AR1: durable record survived");
    const ui = h.ctx.service.uiMode;
    const r = await restarted.decide({ approvalId: a.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) });
    assert.equal(r.approval.state, "STALE");                 // AR2/AR3/AR6: orphaned, fail closed
    assert.equal(r.approval.stale_reason, "ORPHANED_REQUIREMENT_NO_LIVE_HC_CONTINUATION");
    assert.equal(r.bridge, null);
    assert.equal(h.ctx.service.uiMode, ui);                  // no execution after restart
});

test("AR4/AR5/AR7 an APPROVED-before-restart record does not auto-execute, grant ALLOW, or re-evaluate twice after restart", async () => {
    const acc = h.newAcc();
    const live = h.newApprovalDomain(acc);
    const { result } = await h.suspend();
    const a = await live.createFromSuspension(result);
    const first = await whileRevoked(() => live.decide({ approvalId: a.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) }));
    assert.equal(first.approval.state, "APPROVED");
    assert.equal(first.bridge.authority_result, "DENY");
    const ui = h.ctx.service.uiMode;
    const restarted = h.newApprovalDomain(acc);
    const seen = await restarted.get(a.approval_id);
    assert.equal(seen.state, "APPROVED");                 // historical truth
    assert.equal(seen.authority_result, "DENY");          // AR5: not a fresh ALLOW
    const again = await restarted.decide({ approvalId: a.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) });
    assert.equal(again.idempotent, true);                 // AR7: no second re-evaluation
    assert.equal(h.ctx.service.uiMode, ui);               // AR4: no auto-execution
});

// ---- Stress (DP §75) -------------------------------------------------------

test("stress: 200 duplicate APPROVE attempts produce 0 double evidence and 0 double execution", async () => {
    const p = await pending();
    const attempts = await whileRevoked(() => Promise.all(Array.from({ length: 200 }, () =>
        approve(p.ap, p.approval, p.requirement).then((r) => r, () => ({ error: true })))));
    const fresh = attempts.filter((r) => r && r.idempotent === false && !r.error);
    assert.equal(fresh.length, 1, "exactly one decision bridged to a re-evaluation");
    assert.equal((await p.ap.get(p.approval.approval_id)).state, "APPROVED");
});

test("stress: 100 conflicting approve/deny races resolve to one deterministic terminal state each", async () => {
    let unknownFailures = 0;
    for (let i = 0; i < 100; i += 1) {
        const p = await pending();
        const res = await Promise.allSettled([
            p.ap.decide({ approvalId: p.approval.approval_id, decision: "DENY" }),
            approve(p.ap, p.approval, p.requirement)
        ]);
        const final = await p.ap.get(p.approval.approval_id);
        assert.ok(["APPROVED", "DENIED"].includes(final.state));
        for (const r of res) {
            if (r.status === "rejected" && r.reason && r.reason.code !== "ALREADY_RESOLVED" && r.reason.code !== "CONFIRMATION_REJECTED") unknownFailures += 1;
        }
    }
    assert.equal(unknownFailures, 0);
});

"use strict";

// P2 purpose-sensitivity authority separation. purposeSensitivity is a privacy/
// projection attribute only. For the same suspended requirement, every
// classification (NORMAL, SENSITIVE, SECRET, missing, unknown) must produce the
// identical authority outcome, approval state, revision and bridge result. Runs
// over the REAL frozen HC fabric; the Gate is made to DENY so nothing executes.

const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("./dpHarness");
const { createMemoryAccStore } = require("../../src/cognition");
const { createApprovalDomain } = require("../../src/approval");
const { makeApprovalStore } = require("../../src/approval/store");

test.before(async () => { await h.setup(); });

async function whileRevoked(fn) {
    const before = await h.ctx.composition.canonicalOwner.store.getCapability(h.DEACT);
    await h.ctx.composition.canonicalOwner.revoke(h.DEACT, "dp-purpose-authority");
    try { return await fn(); }
    finally { await h.ctx.composition.canonicalOwner.store.upsertCapability(h.DEACT, before.status, before.generation, before.payload); }
}

const CLASSES = ["NORMAL", "SENSITIVE", "SECRET", null, undefined, "BOGUS"];

test("purposeSensitivity never changes the Gate outcome, approval state, revision or bridge result", async () => {
    const outcomes = [];
    for (const cls of CLASSES) {
        // Confirmation evidence is single-use per requirement: each class gets its own suspension.
        const { result } = await h.suspend();
        const ap = createApprovalDomain({ acc: createMemoryAccStore(), ownerTrust: h.ctx.ownerTrust, manager: h.ctx.manager });
        const a = await ap.createFromSuspension(result, cls === undefined ? {} : { purposeSensitivity: cls });
        const r = await whileRevoked(() => ap.decide({ approvalId: a.approval_id, decision: "APPROVE",
            authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) }));
        outcomes.push({
            cls: String(cls), state: r.approval.state, revision: r.approval.revision,
            authority_result: r.bridge.authority_result, manager_outcome: r.bridge.manager_outcome,
            execution_id: r.bridge.execution_id, capability_ref: r.approval.capability_ref
        });
    }
    const base = { ...outcomes[0], cls: null };
    for (const o of outcomes) {
        assert.equal(o.authority_result, "DENY", `${o.cls}: Gate must still DENY`);
        assert.equal(o.execution_id, null, `${o.cls}: no execution`);
        assert.deepEqual({ ...o, cls: null }, base, `classification ${o.cls} changed authority-relevant truth`);
    }
});

test("only the purpose text is classification-dependent; authority fields are written independently of it", async () => {
    const store = makeApprovalStore(createMemoryAccStore());
    const ap = createApprovalDomain({ store, ownerTrust: h.ctx.ownerTrust, manager: h.ctx.manager });
    const base = { state: "PENDING", revision: 1, created_at: 1, expires_at: 2, decision_at: null,
        authority_result: "PENDING", verification_result: "UNKNOWN", capability_id: "cap", source_ref: null, risk: null, effect: null, scope: null };
    const expect = { NORMAL: "raw-text", SENSITIVE: "[REDACTED]", SECRET: "[REDACTED]", null: "[REDACTED]", BOGUS: "[REDACTED]" };
    for (const [cls, shown] of Object.entries(expect)) {
        const id = `apr-pa-${cls}`;
        await store.createIfAbsent({ ...base, approval_id: id, requirement_ref: `req-${cls}`, purpose: "raw-text",
            purpose_sensitivity: cls === "null" ? null : cls });
        const got = await ap.get(id);
        assert.equal(got.purpose, shown, `${cls}: purpose surface`);
        assert.equal(got.state, "PENDING");
        assert.equal(got.authority_result, "PENDING", `${cls}: classification must not write authority_result`);
        assert.equal(got.verification_result, "UNKNOWN");
    }
});

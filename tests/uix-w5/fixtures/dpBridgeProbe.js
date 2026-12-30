"use strict";

// Behavioral Approval->Manager/HC bridge probe (P2-2). Spawned by
// scripts/validate-dp.js in its own process so the DP harness env (memory
// authority DB, temp owner-trust state) stays isolated. It executes the REAL
// canonical Approval decide() path over the REAL frozen HC fabric. Faults are
// injected only at dependency boundaries (the Manager's Lane 2 Gate or the
// Manager facade), never by editing production bridge code.
// Prints one JSON object: { cases: { <name>: {...} } } or { error }.

const h = require("../dpHarness");
const { createMemoryAccStore } = require("../../../src/cognition");
const { createApprovalDomain } = require("../../../src/approval");
const { createDamarManagerComposition, getCanonicalMediaContextAuthority } = require("../../../src/manager/internal/managerBootstrap");
const { CHANNEL_ADAPTERS } = require("../../../src/manager/channels");
const actionBootstrap = require("../../../src/action/bootstrap");
const { createRealtimeMultimodalProcessor } = require("../../../src/runtime/realtimeMultimodal");

// Fresh Manager composition over the same production lanes. `laneOverride` may
// replace Lane 2 members (fault injection at the Gate boundary only).
function freshManager(laneOverride = {}) {
    return createDamarManagerComposition({
        deps: {
            lane2: { ...actionBootstrap.createCanonicalActionFacade(), ...laneOverride },
            lane3: actionBootstrap.createCanonicalActuationFacade(),
            lane4: actionBootstrap.createCanonicalVerificationFacade(),
            planner: null
        },
        trustedChannelAdapters: CHANNEL_ADAPTERS.slice(),
        mediaProcessor: createRealtimeMultimodalProcessor(),
        mediaContextAuthority: getCanonicalMediaContextAuthority()
    });
}

// Drive one governed request to SUSPENDED on `manager`; returns the Manager result.
async function suspend(manager) {
    h.ctx.service.activateMode();
    const result = await manager.handle({
        channelType: "console", channelId: "dp-console", sessionId: "dp-session",
        correlationId: `dp-bridge-${Math.random().toString(36).slice(2)}`, authProof: h.authEvidence(),
        requestedOperation: { capabilityId: h.DEACT, operation: "deactivate", arguments: {} }
    });
    if (!result.confirmationRequirement) throw new Error(`no suspension: ${result.outcome}`);
    return result;
}

// Approval domain bound to the Manager that will receive the bridge call.
const domainFor = (manager) => createApprovalDomain({ acc: createMemoryAccStore(), ownerTrust: h.ctx.ownerTrust, manager });

async function decideApprove(ap, result, opts = {}) {
    const approval = await ap.createFromSuspension(result, opts);
    return ap.decide({
        approvalId: approval.approval_id, decision: "APPROVE",
        authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement)
    });
}

// Revoke the DEACT grant around one callback so the current Gate DENIES.
async function whileRevoked(fn) {
    const before = await h.ctx.composition.canonicalOwner.store.getCapability(h.DEACT);
    await h.ctx.composition.canonicalOwner.revoke(h.DEACT, "dp-bridge-probe");
    try { return await fn(); }
    finally { await h.ctx.composition.canonicalOwner.store.upsertCapability(h.DEACT, before.status, before.generation, before.payload); }
}

function summarize(r) {
    return {
        approval_state: r.approval.state,
        authority_result: r.bridge.authority_result,
        verification_result: r.bridge.verification_result,
        manager_outcome: r.bridge.manager_outcome,
        execution_id: r.bridge.execution_id
    };
}

(async () => {
    await h.setup();
    const cases = {};

    // CASE A — human APPROVED; real Manager resumes; real Gate re-evaluates and DENIES.
    {
        const result = await suspend(h.ctx.manager);
        const r = await whileRevoked(() => decideApprove(domainFor(h.ctx.manager), result));
        cases.A_TRUE_GATE_DENY = summarize(r);
    }

    // CASE B — human APPROVED; the bridge's resume call throws before any Gate result.
    {
        const result = await suspend(h.ctx.manager);
        const throwing = { resumeConfirmation: async () => { throw Object.assign(new Error("continuation store unavailable"), { reasonCode: "TRANSIENT" }); } };
        cases.B_BRIDGE_THROWS_BEFORE_GATE = summarize(await decideApprove(domainFor(throwing), result));
    }

    // CASE C — unknown/missing continuation: a real Manager that never suspended this requirement.
    {
        const result = await suspend(h.ctx.manager);
        cases.C_UNKNOWN_CONTINUATION = summarize(await decideApprove(domainFor(freshManager()), result));
    }

    // CASE D — real Manager whose Lane 2 Gate itself throws during re-evaluation.
    {
        const faulty = freshManager({
            evaluate: (intent, session, opts) => {
                if (opts && opts.confirmationEvidence) throw new Error("gate evaluation fault");
                return actionBootstrap.createCanonicalActionFacade().evaluate(intent, session, opts);
            }
        });
        const result = await suspend(faulty);
        cases.D_GATE_THROWS = summarize(await decideApprove(domainFor(faulty), result));
    }

    // CASE E — purposeSensitivity classes must not change authority truth (grant revoked => Gate DENY).
    {
        const classes = ["NORMAL", "SENSITIVE", "SECRET", null, "BOGUS"];
        const byClass = {};
        for (const cls of classes) {
            const result = await suspend(h.ctx.manager);
            const r = await whileRevoked(() => decideApprove(domainFor(h.ctx.manager), result, { purposeSensitivity: cls }));
            byClass[String(cls)] = summarize(r);
        }
        cases.E_PURPOSE_CLASSES = byClass;
    }

    console.log(JSON.stringify({ cases }));
    process.exit(0);
})().catch((e) => { console.log(JSON.stringify({ error: String((e && e.stack) || e) })); process.exit(1); });

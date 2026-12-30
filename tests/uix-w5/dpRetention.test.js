"use strict";

// DP-R6 bounded approval retention. Own file (own process): HC caps live
// suspensions at 512 per process, and dpRepair's 500-creation race needs most of it.

const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("./dpHarness");
const { createApprovalDomain } = require("../../src/approval");

function manualClock(start) {
    let t = start;
    const fn = () => t;
    fn.advance = (ms) => { t += ms; };
    return fn;
}

test.before(async () => { await h.setup(); });

test("A4 approval: 250 terminal approvals compact after window+retention, PENDING survives, list stays bounded, no reuse after compaction", async () => {
    const acc = h.createCopyingAccStore();
    const clock = manualClock(Date.now());
    const ap = createApprovalDomain({ acc, ownerTrust: h.ctx.ownerTrust, manager: h.ctx.manager, clock, retentionMs: 1_000 });
    const decided = [];
    for (let i = 0; i < 250; i += 1) {
        const { result } = await h.suspend();
        const a = await ap.createFromSuspension(result);
        await ap.decide({ approvalId: a.approval_id, decision: "DENY" });
        decided.push(a.approval_id);
    }
    const { result: pendingResult } = await h.suspend();
    const pending = await ap.createFromSuspension(pendingResult);
    assert.equal((await ap.list({ limit: 500 })).length, 251);
    clock.advance(365 * 24 * 60 * 60 * 1000);
    const removed = await ap.compact();
    assert.equal(removed, 250);
    const page = await ap.list({ limit: 500 });
    assert.equal(page.length, 1);
    assert.equal(page[0].approval_id, pending.approval_id);
    assert.equal(page[0].state, "PENDING", "active approval never dropped");
    assert.equal(await ap.get(decided[0]), null);
    await assert.rejects(ap.decide({ approvalId: decided[0], decision: "APPROVE" }), (e) => e.code === "UNKNOWN_APPROVAL");
    assert.ok((await ap.list({})).length <= 100, "default list is bounded");
});

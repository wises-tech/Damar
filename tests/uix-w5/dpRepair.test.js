"use strict";

// DP repair reproducers (F1-F4, A1, A4). Each block is a deterministic red→green
// probe for one confirmed defect of candidate 908b967. Races use the copying ACC
// store (JSON round trip, like SQLite) and several independent domain instances
// sharing one backing store — a per-instance mutex alone must not pass these.

const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("./dpHarness");
const { createNotificationDomain } = require("../../src/notification");

const NOW = 1_800_000_000_000;
function manualClock(start = NOW) {
    let t = start;
    const fn = () => t;
    fn.advance = (ms) => { t += ms; };
    return fn;
}
// Revoke the DEACT grant around one callback (stale grant revision at decision time).
async function whileRevoked(fn) {
    const before = await h.ctx.composition.canonicalOwner.store.getCapability(h.DEACT);
    await h.ctx.composition.canonicalOwner.revoke(h.DEACT, "dp-repair-test");
    try { return await fn(); }
    finally { await h.ctx.composition.canonicalOwner.store.upsertCapability(h.DEACT, before.status, before.generation, before.payload); }
}
const notify = (nd, over = {}) => nd.emitSource({
    sourceType: "approval", sourceId: "apr-x", sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1,
    occurredAt: NOW, event: "pending", ...over
});

test.before(async () => { await h.setup(); });

// ---- F1 privacy escalation --------------------------------------------------

test("F1 red: NORMAL notification escalated by SECRET source event becomes SECRET and is redacted on get/list", async () => {
    const acc = h.createCopyingAccStore();
    const nd = createNotificationDomain({ acc, clock: manualClock() });
    const n = await notify(nd, { sourceType: "device", sourceId: "dev-p", event: "error", severity: "normal", privacySensitivity: "NORMAL", summary: "temp ok" });
    assert.equal(n.privacy_sensitivity, "NORMAL");
    const e = await notify(nd, { sourceType: "device", sourceId: "dev-p", event: "error", severity: "high", privacySensitivity: "SECRET", summary: "token=sk-LIVE-SECRET-123" });
    assert.equal(e.notification_id, n.notification_id);
    assert.equal(e.privacy_sensitivity, "SECRET");
    assert.equal(e.summary, "[REDACTED]");
    assert.equal((await nd.get(n.notification_id)).summary, "[REDACTED]");
    const listed = (await nd.list()).find((x) => x.notification_id === n.notification_id);
    assert.equal(listed.privacy_sensitivity, "SECRET");
    assert.equal(listed.summary, "[REDACTED]");
});

test("F1 stress: sensitivity never downgrades across NORMAL/SENSITIVE/SECRET transitions; no raw SECRET summary on get/list", async () => {
    const orders = [["NORMAL", "SECRET"], ["NORMAL", "SENSITIVE"], ["SENSITIVE", "SECRET"], ["SECRET", "NORMAL"], ["SECRET", "SENSITIVE"], ["SENSITIVE", "NORMAL"]];
    const rank = { NORMAL: 0, SENSITIVE: 1, SECRET: 2 };
    for (let i = 0; i < 50; i += 1) {
        for (const [from, to] of orders) {
            const acc = h.createCopyingAccStore();
            const nd = createNotificationDomain({ acc, clock: manualClock() });
            const sid = `dev-s${i}`;
            await notify(nd, { sourceType: "device", sourceId: sid, sourceOccurrenceId: `o-${i}`, sourceOccurrenceSequence: 1, event: "error", severity: "high", privacySensitivity: from, summary: `raw-${from}` });
            const n = await notify(nd, { sourceType: "device", sourceId: sid, sourceOccurrenceId: `o-${i}`, sourceOccurrenceSequence: 1, event: "error", severity: "high", privacySensitivity: to, summary: `raw-${to}` });
            const expected = rank[from] >= rank[to] ? from : to;
            assert.equal(n.privacy_sensitivity, expected, `${from}->${to}`);
            if (expected === "SECRET") {
                assert.equal(n.summary, "[REDACTED]");
                assert.equal((await nd.get(n.notification_id)).summary, "[REDACTED]");
            }
        }
    }
});

// ---- F2 terminal resurrection race -----------------------------------------

test("F2 red: emitSource vs dismiss on the same occurrence, 500 repetitions, never resurrects ACTIVE", async () => {
    let resurrections = 0;
    for (let i = 0; i < 500; i += 1) {
        const acc = h.createCopyingAccStore();
        const nd = createNotificationDomain({ acc, clock: manualClock() });
        const n = await notify(nd, { sourceId: `apr-race-${i}`, sourceOccurrenceId: "occ-race" });
        const [, dismissed] = await Promise.all([
            notify(nd, { sourceId: `apr-race-${i}`, sourceOccurrenceId: "occ-race", sourceOccurrenceSequence: 1, summary: "late" }),
            nd.dismiss(n.notification_id)
        ]);
        assert.equal(dismissed.state, "DISMISSED");
        if ((await nd.get(n.notification_id)).state !== "DISMISSED") resurrections += 1;
    }
    assert.equal(resurrections, 0, "TERMINAL_NOTIFICATION_RACE_RESURRECTIONS");
});

// ---- F3 concurrent index create, multi-instance -----------------------------

test("F3 red: notification creates through 4 independent domains over one copying store lose no index entries (500 creations)", async () => {
    const acc = h.createCopyingAccStore();
    const domains = Array.from({ length: 4 }, () => createNotificationDomain({ acc, clock: manualClock() }));
    const created = await Promise.all(Array.from({ length: 500 }, (_, i) =>
        notify(domains[i % 4], { sourceId: `apr-idx-${i}`, sourceOccurrenceId: `occ-${i}` })));
    const expected = new Set(created.map((r) => r.notification_id));
    assert.equal(expected.size, 500);
    const seen = new Set((await domains[0].list({ limit: 500 })).map((r) => r.notification_id));
    const lost = [...expected].filter((id) => !seen.has(id)).length;
    assert.equal(lost, 0, "NOTIFICATION_INDEX_LOST_UPDATES");
});

test("F3 red: approval creates through 4 independent domains over one copying store lose no index entries (500 creations)", async () => {
    const acc = h.createCopyingAccStore();
    const suspensions = [];
    for (let i = 0; i < 500; i += 1) suspensions.push((await h.suspend()).result);
    const domains = Array.from({ length: 4 }, () => h.newApprovalDomain(acc));
    const created = await Promise.all(suspensions.map((s, i) => domains[i % 4].createFromSuspension(s)));
    const expected = new Set(created.map((r) => r.approval_id));
    assert.equal(expected.size, 500);
    const seen = new Set((await domains[0].list({ limit: 500 })).map((r) => r.approval_id));
    const lost = [...expected].filter((id) => !seen.has(id)).length;
    assert.equal(lost, 0, "APPROVAL_INDEX_LOST_UPDATES");
});

// ---- F4 occurrence-aware dedup ---------------------------------------------

test("F4 red: a genuinely new occurrence after the old one was dismissed creates a new notification", async () => {
    const acc = h.createCopyingAccStore();
    const clock = manualClock();
    const nd = createNotificationDomain({ acc, clock });
    const old = await notify(nd, { sourceType: "mission", sourceId: "m-redo", sourceOccurrenceId: "run-1", sourceOccurrenceSequence: 1, event: "failed", severity: "high" });
    await nd.dismiss(old.notification_id);
    clock.advance(1000);
    const fresh = await notify(nd, { sourceType: "mission", sourceId: "m-redo", sourceOccurrenceId: "run-2", sourceOccurrenceSequence: 2, occurredAt: clock(), event: "failed", severity: "high" });
    assert.notEqual(fresh.notification_id, old.notification_id);
    assert.equal(fresh.state, "ACTIVE");
});

test("F4 red: exact stale replay of a dismissed occurrence does not resurrect it", async () => {
    const acc = h.createCopyingAccStore();
    const clock = manualClock();
    const nd = createNotificationDomain({ acc, clock });
    const old = await notify(nd, { sourceType: "mission", sourceId: "m-replay", sourceOccurrenceId: "run-9", sourceOccurrenceSequence: 1, event: "failed", severity: "high" });
    await nd.dismiss(old.notification_id);
    clock.advance(500);
    const replay = await notify(nd, { sourceType: "mission", sourceId: "m-replay", sourceOccurrenceId: "run-9", sourceOccurrenceSequence: 1, occurredAt: NOW, event: "failed", severity: "high" });
    assert.equal(replay.notification_id, old.notification_id, "replay maps to the SAME occurrence");
    assert.equal(replay.state, "DISMISSED", "replay must not revive a dismissed occurrence");
    assert.equal((await nd.list({ limit: 10, state: "ACTIVE" })).length, 0);
});

test("F4 stress: 200 new same-semantic occurrences after terminal create 200 notifications; 500 replays create 0", async () => {
    const acc = h.createCopyingAccStore();
    const clock = manualClock();
    const nd = createNotificationDomain({ acc, clock });
    for (let i = 0; i < 200; i += 1) {
        const n = await notify(nd, { sourceType: "mission", sourceId: "m-storm", sourceOccurrenceId: `run-${i}`, sourceOccurrenceSequence: i + 1, occurredAt: clock(), event: "failed", severity: "high" });
        await nd.dismiss(n.notification_id);
        clock.advance(10);
    }
    assert.equal((await nd.list({ limit: 500, state: "ACTIVE" })).length, 0);
    assert.equal((await nd.list({ limit: 500 })).length, 200);
    for (let i = 0; i < 500; i += 1) {
        const k = i % 200;
        const r = await notify(nd, { sourceType: "mission", sourceId: "m-storm", sourceOccurrenceId: `run-${k}`, sourceOccurrenceSequence: k + 1, occurredAt: NOW, event: "failed", severity: "high" });
        assert.ok(r === null || r.state !== "ACTIVE", "replay must not resurrect");
    }
    assert.equal((await nd.list({ limit: 500, state: "ACTIVE" })).length, 0, "no ACTIVE resurrection from replay");
});

// ---- A1 bridge failure is not an authority denial --------------------------

test("A1 red: an Approval->HC bridge exception is recorded as BRIDGE failure, not AUTHORITY_DENIED", async () => {
    const acc = h.createCopyingAccStore();
    const { result } = await h.suspend();
    const throwing = { resumeConfirmation: async () => { throw Object.assign(new Error("continuation store unavailable"), { reasonCode: "TRANSIENT" }); } };
    const bridged = require("../../src/approval").createApprovalDomain({ acc, ownerTrust: h.ctx.ownerTrust, manager: throwing });
    const a = await bridged.createFromSuspension(result);
    const r = await bridged.decide({ approvalId: a.approval_id, decision: "APPROVE", authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) });
    assert.equal(r.approval.state, "APPROVED", "historical human decision preserved");
    assert.notEqual(r.bridge.manager_outcome, "AUTHORITY_DENIED", "bridge failure must not be reported as authority denial");
    assert.equal(r.bridge.manager_outcome, "BRIDGE_FAILED");
    assert.notEqual(r.bridge.authority_result, "DENY", "no fabricated Gate DENY");
    assert.equal(r.bridge.execution_id, null);
});

// ---- A4 bounded index / retention ------------------------------------------

test("A4 red: 400 terminal notifications, retention elapsed: compaction removes them, keeps active records, list stays bounded", async () => {
    const acc = h.createCopyingAccStore();
    const clock = manualClock();
    const nd = createNotificationDomain({ acc, clock, retentionMs: 60_000 });
    const active = await notify(nd, { sourceId: "apr-live", sourceOccurrenceId: "live" });
    for (let i = 0; i < 400; i += 1) {
        const n = await notify(nd, { sourceId: `apr-t-${i}`, sourceOccurrenceId: `t-${i}` });
        await nd.dismiss(n.notification_id);
    }
    clock.advance(120_000);
    const removed = await nd.compact();
    assert.equal(removed, 400);
    const page = await nd.list({ limit: 100 });
    assert.equal(page.length, 1);
    assert.equal(page[0].notification_id, active.notification_id);
    assert.equal(page[0].state, "ACTIVE");
    // stale replay of a compacted occurrence must not resurrect a notification
    const replay = await notify(nd, { sourceId: "apr-t-0", sourceOccurrenceId: "t-0", sourceOccurrenceSequence: 1, occurredAt: NOW });
    assert.equal(replay, null);
    assert.equal((await nd.list({ limit: 100 })).length, 1);
});

// ---- Weak-test repairs (auditor F7): Gate-level stale decision, deep read-model -

test("A18b weak→strong: a decision after the grant revision changed reaches the Gate and is never ALLOW", async () => {
    const acc = h.createCopyingAccStore();
    const ap = h.newApprovalDomain(acc);
    const { result } = await h.suspend();
    const a = await ap.createFromSuspension(result);
    const r = await whileRevoked(() => ap.decide({ approvalId: a.approval_id, decision: "APPROVE",
        authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(result.confirmationRequirement) }));
    assert.equal(r.bridge.authority_result, "DENY", "the live Gate re-evaluated and denied the stale grant");
    assert.equal(r.bridge.execution_id, null);
});

test("A23b weak→strong: no secret-bearing field appears anywhere in the serialized approval read model", async () => {
    const acc = h.createCopyingAccStore();
    const ap = h.newApprovalDomain(acc);
    const { result } = await h.suspend();
    const a = await ap.createFromSuspension(result);
    const serialized = JSON.stringify(await ap.get(a.approval_id));
    for (const forbidden of ["principal", "confirmationEvidence", "authenticationEvidence", "proof", "intent_revision", "grant_revision", "signature", "nonce"]) {
        assert.ok(!serialized.includes(`"${forbidden}"`), `read model must not carry ${forbidden}`);
    }
    // The requirement carries the Owner principal ("dp-owner" in this harness); it must be
    // present in the source record yet absent from the surface projection.
    assert.equal(typeof result.confirmationRequirement.principal, "string");
    assert.ok(!serialized.includes(result.confirmationRequirement.principal), "principal value must not leak");
});

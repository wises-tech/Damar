"use strict";

// P2-5: state-filtered list over a realistic retained dataset (5000 approvals,
// 5000 notifications, every state). The filter scans the canonical index, so the
// question is correctness and bounded response, not speed. Assertions are on
// correctness (no missing, no duplicates, page size <= limit, unfiltered reach);
// timing and heap are reported as diagnostics only, never gated.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMemoryAccStore } = require("../../src/cognition");
const { createSqliteAccStore } = require("../../src/cognition/persistence/AccStore");
const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createApprovalDomain } = require("../../src/approval");
const { makeApprovalStore } = require("../../src/approval/store");
const { createNotificationDomain } = require("../../src/notification");

const N = 5000;
const T0 = 1_800_000_000_000;
const clock = () => T0;

// Both backends: in-memory ACC (fast path) and the production SQLite ACC (real file).
const dirs = [];
const BACKENDS = [
    { name: "memory", make: async () => createMemoryAccStore() },
    { name: "sqlite", make: async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-dp-p25-"));
        dirs.push(dir);
        const database = new Database(path.join(dir, "acc.sqlite"));
        await database.open();
        await migrate(database);
        return createSqliteAccStore(database);
    } }
];
test.after(() => {
    for (const dir of dirs) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* OS releases handles later */ } }
});

const APPROVAL_STATES = ["APPROVED", "DENIED", "STALE", "EXPIRED", "CANCELLED", "SUPERSEDED"];
// PENDING is sparse (1%) so a state filter has to walk past most of the index.
const approvalStateOf = (i) => (i % 100 === 0 ? "PENDING" : APPROVAL_STATES[i % APPROVAL_STATES.length]);
const NOTIFICATION_PLAN = ["ACTIVE", "READ", "ACKNOWLEDGED", "DISMISSED", "RESOLVED", "EXPIRED"];

// Traverses every page for one filter. Heap is sampled between pages (diagnostic).
async function drain(pageFn, filter, limit) {
    const seen = [];
    let peakHeap = 0;
    let maxPageItems = 0;
    let pages = 0;
    let cursor = null;
    do {
        const r = await pageFn({ ...filter, limit, cursor });
        pages += 1;
        maxPageItems = Math.max(maxPageItems, r.items.length);
        peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
        for (const x of r.items) seen.push(x);
        cursor = r.nextCursor;
    } while (cursor);
    return { seen, pages, maxPageItems, peakHeap };
}

function assertExactSet(ids, expectedIds, label) {
    const unique = new Set(ids);
    const expected = new Set(expectedIds);
    const missing = [...expected].filter((id) => !unique.has(id));
    const extra = [...unique].filter((id) => !expected.has(id));
    assert.equal(ids.length, unique.size, `${label}: duplicate identities returned`);
    assert.deepEqual(missing, [], `${label}: missing identities`);
    assert.deepEqual(extra, [], `${label}: unexpected identities`);
}

for (const backend of BACKENDS) test(`P2-5 approvals [${backend.name}]: 5000 retained, every state filter exact, no duplicates, bounded pages`, async () => {
    const acc = await backend.make();
    const store = makeApprovalStore(acc);
    const ap = createApprovalDomain({ store });
    const byState = new Map();
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < N; i += 1) {
        const state = approvalStateOf(i);
        const id = `apr-p25-${i}`;
        await store.createIfAbsent({ approval_id: id, requirement_ref: `req-p25-${i}`, purpose: "bulk", purpose_sensitivity: "NORMAL",
            state, revision: 1, created_at: T0, expires_at: T0 + 1000, decision_at: null, authority_result: "PENDING",
            verification_result: "UNKNOWN", capability_id: "cap", source_ref: null, risk: null, effect: null, scope: null });
        if (!byState.has(state)) byState.set(state, []);
        byState.get(state).push(id);
    }
    const buildMs = Number(process.hrtime.bigint() - t0) / 1e6;

    const all = await drain((o) => ap.page(o), {}, 250);
    assertExactSet(all.seen.map((x) => x.approval_id), [...byState.values()].flat(), "approvals unfiltered");
    const metrics = { dataset_approvals: N, unfiltered_pages: all.pages, build_ms: Math.round(buildMs) };

    for (const [state, ids] of byState) {
        const t = process.hrtime.bigint();
        const r = await drain((o) => ap.page(o), { state }, 250);
        metrics[`approval_${state}_ms`] = Math.round(Number(process.hrtime.bigint() - t) / 1e6);
        assert.ok(r.maxPageItems <= 250, `${state}: page exceeded limit`);
        assert.ok(r.seen.every((x) => x.state === state), `${state}: filter leaked other state`);
        assertExactSet(r.seen.map((x) => x.approval_id), ids, `approvals state=${state}`);
    }
    metrics.approval_peak_heap_mb = Math.round(all.peakHeap / 1048576);
    console.log(JSON.stringify({ p25_approvals: { backend: backend.name, ...metrics } }));
});

for (const backend of BACKENDS) test(`P2-5 notifications [${backend.name}]: 5000 retained across all states, filtered traversal exact and bounded`, async () => {
    const acc = await backend.make();
    const nd = createNotificationDomain({ acc, clock });
    const byState = new Map();
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < N; i += 1) {
        const target = NOTIFICATION_PLAN[i % NOTIFICATION_PLAN.length];
        const n = await nd.emitSource({ sourceType: "approval", sourceId: `apr-n-${i}`, sourceOccurrenceId: `occ-n-${i}`, sourceOccurrenceSequence: 1,
            occurredAt: T0, event: "pending" });
        if (target === "READ") await nd.markRead(n.notification_id);
        if (target === "ACKNOWLEDGED") await nd.acknowledge(n.notification_id);
        if (target === "DISMISSED") await nd.dismiss(n.notification_id);
        if (target === "RESOLVED") await nd.resolve(n.notification_id);
        if (target === "EXPIRED") await nd.expire(n.notification_id);
        if (!byState.has(target)) byState.set(target, []);
        byState.get(target).push(n.notification_id);
    }
    const buildMs = Number(process.hrtime.bigint() - t0) / 1e6;

    const all = await drain((o) => nd.page(o), {}, 250);
    assertExactSet(all.seen.map((x) => x.notification_id), [...byState.values()].flat(), "notifications unfiltered");
    const metrics = { dataset_notifications: N, unfiltered_pages: all.pages, build_ms: Math.round(buildMs) };

    for (const [state, ids] of byState) {
        const t = process.hrtime.bigint();
        const r = await drain((o) => nd.page(o), { state }, 250);
        metrics[`notification_${state}_ms`] = Math.round(Number(process.hrtime.bigint() - t) / 1e6);
        assert.ok(r.maxPageItems <= 250, `${state}: page exceeded limit`);
        assert.ok(r.seen.every((x) => x.state === state), `${state}: filter leaked other state`);
        assertExactSet(r.seen.map((x) => x.notification_id), ids, `notifications state=${state}`);
    }
    metrics.notification_peak_heap_mb = Math.round(all.peakHeap / 1048576);
    console.log(JSON.stringify({ p25_notifications: { backend: backend.name, ...metrics } }));
});

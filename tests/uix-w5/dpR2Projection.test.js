"use strict";

// DP R2 read models: detached projections (F10), complete cursor pagination
// (>500 live records, every page size), invalid-cursor fail-closed, and approval
// purpose privacy. Plain memory store (the production default), not the copying store,
// because F10 only shows up when stored objects are shared by reference.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");
const { makeApprovalStore } = require("../../src/approval/store");
const { createApprovalDomain, STATE } = require("../../src/approval");
const { createNotificationDomain } = require("../../src/notification");
const W = require("./fixtures/dpProcessWorker");
const h = require("./dpHarness");

const NOW = W.NOW;
const clock = () => NOW;

test.before(async () => { await h.setup(); });

function approvalFixture(i, extra = {}) {
    return {
        ...W.approvalRecord(`apr-p-${i}`, `req-p-${i}`),
        source_ref: { entity_type: "approval", entity_id: `src-${i}` },
        risk: { level: "high", tags: ["a"] },
        scope: { target: `t-${i}`, nested: { deep: [1, 2] } },
        ...extra
    };
}

// Aggressive mutation of every nested part of a surface view. Must never reach canonical state.
function tamper(view) {
    if (view.source_ref) view.source_ref.entity_id = "TAMPERED";
    if (view.target_surfaces) view.target_surfaces.push("evil");
    if (view.risk) { view.risk.level = "LEAK"; if (view.risk.tags) view.risk.tags.push("x"); }
    if (view.scope) { view.scope.target = "X"; if (view.scope.nested) view.scope.nested.deep.push(9); }
    if (view.effect) view.effect.kind = "TAMPERED";
    return view;
}

// ---- F10: detached read models ---------------------------------------------

test("R2 F10 approval read model: mutating get/list/page results never changes canonical state (memory store)", async () => {
    const acc = createMemoryAccStore();
    const store = makeApprovalStore(acc);
    const ap = createApprovalDomain({ store });
    for (let i = 0; i < 40; i += 1) await store.createIfAbsent(approvalFixture(i));
    const canonicalBefore = JSON.stringify(await acc.getKv("approval:rec:apr-p-0"));
    const surfaceBefore = JSON.stringify(await ap.list({ limit: 500 }));

    let attempts = 0;
    const views = [
        ...(await ap.list({ limit: 500 })),
        await ap.get("apr-p-0"),
        ...(await ap.page({ limit: 500 })).items
    ];
    for (const v of views) { tamper(v); attempts += 1; }

    assert.ok(attempts >= 80);
    assert.equal(JSON.stringify(await acc.getKv("approval:rec:apr-p-0")), canonicalBefore, "APPROVAL_READ_MODEL_MUTATION_LEAKS=0 (canonical)");
    assert.equal(JSON.stringify(await ap.list({ limit: 500 })), surfaceBefore, "APPROVAL_READ_MODEL_MUTATION_LEAKS=0 (surface)");
});

test("R2 F10 approval HC path: source_ref returned by get is detached from the stored record", async () => {
    const acc = createMemoryAccStore();
    const ap = createApprovalDomain({ acc, ownerTrust: h.ctx.ownerTrust, manager: h.ctx.manager });
    const { result } = await h.suspend();
    const a = await ap.createFromSuspension(result, { sourceRef: { entity_type: "approval", entity_id: "real" } });
    tamper(a);
    const again = await ap.get(a.approval_id);
    assert.equal(again.source_ref.entity_id, "real", "NESTED_SOURCE_REF_DETACHED");
    assert.equal(again.state, STATE.PENDING);
});

test("R2 F10 notification read model: 500+ mutated projections across emit/get/list/page leave canonical state unchanged", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc, clock });
    const emitted = [];
    for (let i = 0; i < 300; i += 1) {
        emitted.push(await nd.emitSource({
            sourceType: "approval", sourceId: `apr-n-${i}`, sourceOccurrenceId: `occ-${i}`, sourceOccurrenceSequence: 1, occurredAt: NOW,
            event: "pending", targetSurfaces: ["console"], summary: `s-${i}`
        }));
    }
    const first = await nd.list({ limit: 500 });
    const canonicalBefore = JSON.stringify(await acc.getKv(`notification:rec:${first[0].notification_id}`));
    const surfaceBefore = JSON.stringify(await nd.list({ limit: 500 }));

    let attempts = 0;
    const views = [
        ...emitted,
        ...(await nd.list({ limit: 500 })),
        ...(await nd.page({ limit: 500 })).items,
        await nd.get(first[0].notification_id)
    ];
    for (const v of views) { tamper(v); attempts += 1; }

    assert.ok(attempts >= 500, `attempts=${attempts}`);
    assert.equal(JSON.stringify(await acc.getKv(`notification:rec:${first[0].notification_id}`)), canonicalBefore, "NOTIFICATION_READ_MODEL_MUTATION_LEAKS=0 (canonical)");
    assert.equal(JSON.stringify(await nd.list({ limit: 500 })), surfaceBefore, "NOTIFICATION_READ_MODEL_MUTATION_LEAKS=0 (surface)");
});

// ---- complete cursor pagination ---------------------------------------------

async function traverse(pageFn, limit, filter = {}) {
    const ids = [];
    let cursor = null;
    let pages = 0;
    do {
        const r = await pageFn({ ...filter, limit, cursor });
        pages += 1;
        for (const item of r.items) ids.push(item.approval_id ?? item.notification_id);
        cursor = r.nextCursor;
    } while (cursor && pages < 100000);
    return ids;
}

test("R2 pagination notifications: 1200 live records traversed at page sizes 1, 17, 100, 500 — exactly once each", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc, clock });
    const created = [];
    for (let i = 0; i < 1200; i += 1) {
        created.push((await nd.emitSource({ sourceType: "approval", sourceId: `apr-pg-${i}`, sourceOccurrenceId: `occ-${i}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" })).notification_id);
    }
    const expected = new Set(created);
    for (const size of [1, 17, 100, 500]) {
        const seen = await traverse((o) => nd.page(o), size);
        const set = new Set(seen);
        assert.equal(set.size, seen.length, `duplicates at page size ${size}`);
        assert.equal([...expected].filter((id) => !set.has(id)).length, 0, `missing at page size ${size}`);
        assert.equal(seen.length, 1200);
    }
});

test("R2 pagination approvals: 1200 live records traversed at page sizes 1, 17, 100, 500 — exactly once each", async () => {
    const acc = createMemoryAccStore();
    const store = makeApprovalStore(acc);
    const ap = createApprovalDomain({ store });
    const created = [];
    for (let i = 0; i < 1200; i += 1) {
        const r = await store.createIfAbsent(approvalFixture(i));
        created.push(r.id);
    }
    const expected = new Set(created);
    for (const size of [1, 17, 100, 500]) {
        const seen = await traverse((o) => ap.page(o), size);
        const set = new Set(seen);
        assert.equal(set.size, seen.length, `duplicates at page size ${size}`);
        assert.equal([...expected].filter((id) => !set.has(id)).length, 0, `missing at page size ${size}`);
        assert.equal(seen.length, 1200);
    }
});

test("R2 pagination with state filter: 300 terminal of 1200 — ACTIVE traversal returns exactly the 900 live", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc, clock });
    const ids = [];
    for (let i = 0; i < 1200; i += 1) {
        ids.push((await nd.emitSource({ sourceType: "approval", sourceId: `apr-f-${i}`, sourceOccurrenceId: `occ-${i}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" })).notification_id);
    }
    const dismissed = new Set();
    for (let i = 0; i < 300; i += 1) {
        dismissed.add(ids[i * 4]);
        await nd.dismiss(ids[i * 4]);
    }
    const active = await traverse((o) => nd.page(o), 17, { state: "ACTIVE" });
    assert.equal(active.length, 900);
    assert.equal(new Set(active).size, 900);
    assert.ok(active.every((id) => !dismissed.has(id)));
});

test("R2 pagination stable under concurrent appends: original 1200 each seen exactly once while new records arrive", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc, clock });
    const original = [];
    for (let i = 0; i < 1200; i += 1) {
        original.push((await nd.emitSource({ sourceType: "approval", sourceId: `apr-c-${i}`, sourceOccurrenceId: `occ-${i}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" })).notification_id);
    }
    const seen = [];
    let cursor = null;
    let extra = 0;
    do {
        const r = await nd.page({ limit: 100, cursor });
        seen.push(...r.items.map((x) => x.notification_id));
        cursor = r.nextCursor;
        for (let k = 0; k < 5; k += 1) {
            await nd.emitSource({ sourceType: "approval", sourceId: `apr-late-${extra}`, sourceOccurrenceId: `late-${extra}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" });
            extra += 1;
        }
    } while (cursor);
    const originalSet = new Set(original);
    const hits = seen.filter((id) => originalSet.has(id));
    assert.equal(new Set(hits).size, 1200, "no original record missed");
    assert.equal(hits.length, 1200, "no original record duplicated");
});

test("R2 cursor contract: opaque, carries only a position, invalid or compacted cursor fails closed", async () => {
    const acc = createMemoryAccStore();
    let t = NOW;
    const nd = createNotificationDomain({ acc, clock: () => t, retentionMs: 1000 });
    const ids = [];
    for (let i = 0; i < 3; i += 1) {
        ids.push((await nd.emitSource({ sourceType: "approval", sourceId: `apr-cur-${i}`, sourceOccurrenceId: `occ-${i}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" })).notification_id);
    }
    const first = await nd.page({ limit: 1 });
    assert.ok(typeof first.nextCursor === "string" && first.nextCursor.length > 0);
    assert.ok(!first.nextCursor.includes(first.items[0].notification_id), "cursor does not expose the raw id in clear text");
    const decoded = JSON.parse(Buffer.from(first.nextCursor, "base64url").toString("utf8"));
    assert.deepEqual(Object.keys(decoded).sort(), ["after", "v"], "cursor carries only its version and position");

    for (const bad of ["", "garbage!!", Buffer.from("{\"v\":2,\"after\":\"x\"}").toString("base64url"), "A".repeat(600)]) {
        await assert.rejects(nd.page({ limit: 1, cursor: bad }), (e) => e.code === "INVALID_CURSOR", `accepted ${bad.slice(0, 12)}`);
    }
    await assert.rejects(nd.page({ limit: 1, cursor: Buffer.from(JSON.stringify({ v: 1, after: "ntf-unknown" })).toString("base64url") }), (e) => e.code === "INVALID_CURSOR");

    // Compact away the record the cursor names: the cursor must now fail closed.
    for (const id of ids) await nd.dismiss(id);
    t += 10_000;
    await nd.compact();
    await assert.rejects(nd.page({ limit: 1, cursor: first.nextCursor }), (e) => e.code === "INVALID_CURSOR", "compacted cursor fails closed");
    assert.deepEqual(await traverse((o) => nd.page(o), 1), []);
});

test("R2 list() stays backward compatible: returns the bounded first page as an array", async () => {
    const acc = createMemoryAccStore();
    const nd = createNotificationDomain({ acc, clock });
    for (let i = 0; i < 120; i += 1) await nd.emitSource({ sourceType: "approval", sourceId: `apr-bc-${i}`, sourceOccurrenceId: `occ-${i}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" });
    const def = await nd.list();
    assert.ok(Array.isArray(def));
    assert.equal(def.length, 100, "default page size");
    assert.equal((await nd.list({ limit: 500 })).length, 120);
});

// ---- purpose privacy --------------------------------------------------------

const PURPOSE_SAMPLES = [
    "plain operational purpose",
    "token=sk-LIVE-PURPOSE-MARK",
    "ünïcode 🔐 secret-密钥-MARK",
    "x".repeat(5000) + "-LONG-PURPOSE-MARK",
    JSON.stringify({ nested: { token: "sk-NESTED-PURPOSE-MARK" } }),
    "Bearer eyJhbGciOiJIUzI1NiJ9.PURPOSE-MARK.sig"
];

test("R2 purpose privacy matrix: 200 free-text purposes across get/list/page/cross-instance — no raw non-NORMAL leak", async () => {
    const acc = createMemoryAccStore();
    const store = makeApprovalStore(acc);
    const ap = createApprovalDomain({ store });
    const apTwin = createApprovalDomain({ store });
    const levels = ["NORMAL", "SENSITIVE", "SECRET", null];
    const rows = [];
    for (let i = 0; i < 200; i += 1) {
        const text = `${PURPOSE_SAMPLES[i % PURPOSE_SAMPLES.length]}#${i}`;
        const sens = levels[i % 4];
        await store.createIfAbsent(approvalFixture(i, { purpose: text, purpose_sensitivity: sens }));
        rows.push({ id: `apr-p-${i}`, text, visible: sens === "NORMAL" });
    }
    let rawLeaks = 0;
    let checks = 0;
    const inspect = (view, row) => {
        checks += 1;
        if (row.visible) {
            assert.equal(view.purpose, row.text, "NORMAL purpose is visible");
            return;
        }
        const serialized = JSON.stringify(view);
        if (serialized.includes(row.text) || serialized.includes(row.text.slice(0, 40))) rawLeaks += 1;
        assert.equal(view.purpose, "[REDACTED]");
    };
    for (const row of rows) inspect(await ap.get(row.id), row);
    for (const d of [ap, apTwin]) {
        for (const view of await d.list({ limit: 500 })) inspect(view, rows.find((r) => r.id === view.approval_id));
        const paged = await traverse((o) => d.page(o), 17);
        assert.equal(paged.length, 200);
        for (const id of paged) inspect(await d.get(id), rows.find((r) => r.id === id));
    }
    assert.equal(rawLeaks, 0, "PURPOSE_RAW_GET_LEAKS / LIST / PAGE / CROSS_INSTANCE = 0");
    assert.ok(checks >= 400, `checks=${checks}`);
});

test("R2 purpose fail-safe: missing classification is redacted, not disclosed", async () => {
    const acc = createMemoryAccStore();
    const store = makeApprovalStore(acc);
    const ap = createApprovalDomain({ store });
    await store.createIfAbsent(approvalFixture(1, { purpose: "unclassified owner reason" }));
    const view = await ap.get("apr-p-1");
    assert.equal(view.purpose, "[REDACTED]");
    assert.ok(!JSON.stringify(view).includes("unclassified owner reason"));
});

test("R2 purpose policy: canonical record keeps the text; only the surface is redacted", async () => {
    const acc = createMemoryAccStore();
    const store = makeApprovalStore(acc);
    await store.createIfAbsent(approvalFixture(2, { purpose: "keep internal", purpose_sensitivity: "SECRET" }));
    assert.equal((await store.get("apr-p-2")).purpose, "keep internal");
});

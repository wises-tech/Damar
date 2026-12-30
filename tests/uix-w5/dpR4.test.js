"use strict";

// R4 — P1: transaction membership is explicit (AsyncLocalStorage confers no ownership).
// R4 — P2: a missing, invalid, or non-canonical Notification privacy label fails closed to SECRET.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAccStore } = require("../../src/cognition/persistence/AccStore");
const { createMemoryAccStore } = require("../../src/cognition");
const { createNotificationDomain, SENSITIVITY } = require("../../src/notification");

const UNSCOPED = "UNSCOPED_DB_CALL_DURING_ACTIVE_TRANSACTION";
const EXPIRED = "TX_CAPABILITY_EXPIRED";
const REENTRANT = "DB_SPAN_REENTRANT";
const LEAK = "token=sk-R4-LEAK-PROBE";

function tmpFile(name) {
    return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dp-r4-")), name);
}

async function openAcc(file) {
    const db = new Database(file);
    await migrate(db);
    return { db, acc: createSqliteAccStore(db) };
}

// Reopens the file with a fresh connection: durable truth, not same-handle state.
async function reopenJournalIds(file) {
    const db = new Database(file);
    await migrate(db);
    const rows = await createSqliteAccStore(db).eventsAfterSeq(0);
    await db.close();
    return rows.map(row => row.eventId);
}

async function reopenKeys(file) {
    const db = new Database(file);
    await migrate(db);
    const rows = await db.all("SELECT key FROM acc_kv ORDER BY key");
    await db.close();
    return rows.map(row => row.key);
}

const journalRow = id => ({
    eventId: `ev-${id}`, type: "probe", occurredAt: "2026-01-01T00:00:00Z", monotonic: id,
    source: "probe", provenance: "p", subject: "s", sessionId: "s", correlationId: "c",
    confidence: 1, payload: { id }, prevHash: "0", hash: `h${id}`
});

const tick = () => new Promise(resolve => setImmediate(resolve));

// ---- P1: explicit transaction membership ----------------------------------

test("R4 P1 red→green: unrelated write inside an open span is never acked then rolled back", async () => {
    const file = tmpFile("acc.sqlite");
    const { db, acc } = await openAcc(file);
    let outcome = null;
    await acc.transact(async tx => {
        await tx.putKv("dp:r4-span", { staged: true });
        await tick();
        outcome = await acc.appendEvent(journalRow(9001)).then(
            ack => ({ acked: true, ack }),
            error => ({ acked: false, code: error.code }));
        throw new Error("DP_ROLLBACK");
    }).catch(() => {});
    await db.close();
    assert.deepEqual(outcome, { acked: false, code: UNSCOPED });
    assert.deepEqual(await reopenJournalIds(file), []);
});

test("R4 P1: explicit tx participation commits with the span and rolls back with it", async () => {
    const file = tmpFile("tx.sqlite");
    const { db } = await openAcc(file);
    await db.transaction(async tx => {
        await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", ["k-commit", "1"]);
    });
    await db.transaction(async tx => {
        await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", ["k-rollback", "1"]);
        throw new Error("DP_ROLLBACK");
    }).catch(() => {});
    await db.close();
    assert.deepEqual(await reopenKeys(file), ["k-commit"]);
});

test("R4 P1: tx capability fails closed after COMMIT and ROLLBACK and is not serializable", async () => {
    const file = tmpFile("expire.sqlite");
    const { db } = await openAcc(file);
    let committed;
    await db.transaction(async tx => {
        committed = tx;
        await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", ["k-a", "1"]);
    });
    await assert.rejects(
        committed.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", ["k-after-commit", "1"]),
        { code: EXPIRED });
    let rolled;
    await db.transaction(async tx => {
        rolled = tx;
        throw new Error("DP_ROLLBACK");
    }).catch(() => {});
    await assert.rejects(rolled.get("SELECT 1 AS one"), { code: EXPIRED });
    assert.throws(() => JSON.stringify(committed), { code: EXPIRED });
    await db.close();
    assert.deepEqual(await reopenKeys(file), ["k-a"]);
});

test("R4 P1: external concurrent unrelated writes wait behind the owner and survive reopen", async () => {
    const file = tmpFile("concurrent.sqlite");
    const { db, acc } = await openAcc(file);
    const acked = [];
    const pending = [];
    for (let i = 0; i < 40; i += 1) {
        pending.push(acc.transact(async tx => {
            await tx.putKv(`dp:r4-conc:${i}`, { i });
            await new Promise(resolve => setTimeout(resolve, 2));
            if (i % 2 === 1) throw new Error("DP_ROLLBACK");
        }).catch(() => {}));
        pending.push(acc.appendEvent(journalRow(100 + i)).then(() => acked.push(100 + i)));
    }
    await Promise.all(pending);
    await db.close();
    const survived = new Set(await reopenJournalIds(file));
    assert.equal(acked.length, 40);
    assert.deepEqual(acked.filter(id => !survived.has(`ev-${id}`)), []);
});

test("R4 P1: nested span and plain DB call inside a span fail fast without deadlock", async () => {
    const file = tmpFile("nested.sqlite");
    const { db } = await openAcc(file);
    await db.transaction(async tx => {
        await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", ["k-n1", "1"]);
        await assert.rejects(db.exclusive(async () => {}), { code: REENTRANT });
        await assert.rejects(db.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", ["k-n2", "1"]), { code: UNSCOPED });
    });
    await db.close();
    assert.deepEqual(await reopenKeys(file), ["k-n1"]);
});

test("R4 P1: a callback created inside a finished span is an ordinary external caller", async () => {
    const file = tmpFile("stale-als.sqlite");
    const { db } = await openAcc(file);
    let late;
    await db.transaction(async () => {
        late = new Promise(resolve => setTimeout(() => resolve(
            db.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", ["k-late", "1"])), 5));
    });
    await late;
    await db.close();
    assert.deepEqual(await reopenKeys(file), ["k-late"]);
});

test("R4 P1: memory-backed ACC keeps the same contract for transact", async () => {
    const acc = createMemoryAccStore();
    await assert.rejects(acc.transact(async tx => {
        await tx.putKv("dp:r4-mem", { staged: true });
        throw new Error("DP_ROLLBACK");
    }), { message: "DP_ROLLBACK" });
    assert.equal(await acc.getKv("dp:r4-mem"), null);
});

// ---- P2: Notification privacy fails closed --------------------------------

let serial = 0;
function emit(nd, overrides = {}) {
    serial += 1;
    return nd.emitSource({
        sourceType: "approval", sourceId: `apr-r4-${serial}`, sourceOccurrenceId: `occ-r4-${serial}`,
        sourceOccurrenceSequence: 1, occurredAt: 1_800_000_000_000, event: "pending",
        summary: LEAK, ...overrides
    });
}

const OMITTED = [
    ["missing", {}],
    ["undefined", { privacySensitivity: undefined }],
    ["null", { privacySensitivity: null }],
    ["malformed", { privacySensitivity: 42 }],
    ["unknown string", { privacySensitivity: "PUBLIC" }],
    ["lowercase variant", { privacySensitivity: "normal" }],
    ["array wrapping NORMAL", { privacySensitivity: ["NORMAL"] }]
];

for (const [name, overrides] of OMITTED) {
    test(`R4 P2: ${name} privacy classification is SECRET and the raw summary never surfaces`, async () => {
        const nd = createNotificationDomain({ acc: createMemoryAccStore() });
        const created = await emit(nd, overrides);
        assert.equal(created.privacy_sensitivity, "SECRET");
        assert.equal(created.summary, "[REDACTED]");
        assert.equal((await nd.get(created.notification_id)).summary, "[REDACTED]");
        const listed = (await nd.list()).find(item => item.notification_id === created.notification_id);
        assert.equal(listed.privacy_sensitivity, "SECRET");
        assert.equal(JSON.stringify([created, await nd.get(created.notification_id), listed]).includes("sk-R4-LEAK-PROBE"), false);
    });
}

test("R4 P2: explicit canonical labels keep their meaning", async () => {
    const nd = createNotificationDomain({ acc: createMemoryAccStore() });
    const normal = await emit(nd, { privacySensitivity: "NORMAL", summary: "temp ok" });
    assert.equal(normal.privacy_sensitivity, "NORMAL");
    assert.equal(normal.summary, "temp ok");
    const sensitive = await emit(nd, { privacySensitivity: "SENSITIVE" });
    assert.equal(sensitive.privacy_sensitivity, "SENSITIVE");
    assert.equal(sensitive.summary, "[REDACTED]");
    const secret = await emit(nd, { privacySensitivity: "SECRET" });
    assert.equal(secret.privacy_sensitivity, "SECRET");
    assert.equal(secret.summary, "[REDACTED]");
    assert.deepEqual([...SENSITIVITY], ["NORMAL", "SENSITIVE", "SECRET"]);
});

test("R4 P2 ratchet: a stronger label is never downgraded by a later NORMAL or missing label", async () => {
    const nd = createNotificationDomain({ acc: createMemoryAccStore() });
    const base = { sourceId: "apr-r4-ratchet", sourceOccurrenceId: "occ-r4-ratchet", sourceOccurrenceSequence: 1 };
    const first = await emit(nd, { ...base, privacySensitivity: "NORMAL", summary: "temp ok" });
    assert.equal(first.privacy_sensitivity, "NORMAL");
    const escalated = await emit(nd, { ...base, privacySensitivity: "SECRET" });
    assert.equal(escalated.notification_id, first.notification_id);
    assert.equal(escalated.privacy_sensitivity, "SECRET");
    const downgrade = await emit(nd, { ...base, privacySensitivity: "NORMAL", summary: "temp ok" });
    assert.equal(downgrade.privacy_sensitivity, "SECRET");
    assert.equal(downgrade.summary, "[REDACTED]");
    const omitted = await emit(nd, { ...base });
    assert.equal(omitted.privacy_sensitivity, "SECRET");
});

test("R4 P2 ratchet: SENSITIVE is not downgraded by a later explicit NORMAL", async () => {
    const nd = createNotificationDomain({ acc: createMemoryAccStore() });
    const base = { sourceId: "apr-r4-sens", sourceOccurrenceId: "occ-r4-sens", sourceOccurrenceSequence: 1 };
    await emit(nd, { ...base, privacySensitivity: "SENSITIVE" });
    const again = await emit(nd, { ...base, privacySensitivity: "NORMAL", summary: "temp ok" });
    assert.equal(again.privacy_sensitivity, "SENSITIVE");
    assert.equal(again.summary, "[REDACTED]");
});

test("R4 P2: omitted privacy stays redacted across SQLite close and reopen", async () => {
    const file = tmpFile("notif.sqlite");
    const { db, acc } = await openAcc(file);
    const created = await emit(createNotificationDomain({ acc }), {});
    await db.close();
    const reopened = await openAcc(file);
    const got = await createNotificationDomain({ acc: reopened.acc }).get(created.notification_id);
    await reopened.db.close();
    assert.equal(got.privacy_sensitivity, "SECRET");
    assert.equal(got.summary, "[REDACTED]");
    assert.equal(JSON.stringify(got).includes("sk-R4-LEAK-PROBE"), false);
});

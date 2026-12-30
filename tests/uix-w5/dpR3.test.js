"use strict";

// DP R3 repair regressions. Red on 8c00d8d2, green on the R3 candidate.
//   R3-1  ACC connection ownership: an unrelated write on the SAME SQLite connection never
//         joins another subsystem's open transaction, so an acknowledged write cannot be
//         rolled back by it.
//   R3-3  Replay identity: sourceOccurrenceId is the identity. occurredAt is metadata, and a
//         compacted occurrence stays fenced by a bounded tombstone.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAccStore, createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");
const { createNotificationDomain } = require("../../src/notification");

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;

function journalRow(id) {
    return {
        eventId: id, type: "probe", occurredAt: T0, monotonic: 1, source: "test", provenance: "test",
        subject: "probe", sessionId: "s", correlationId: "c", confidence: 1, payload: {},
        prevHash: "0", hash: `h-${id}`
    };
}

async function openFile(file) {
    const database = new Database(file);
    await database.open();
    await migrate(database);
    return { database, acc: createSqliteAccStore(database) };
}

test("R3-1: acknowledged journal append survives a rolled-back transaction on the same connection", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3-tx-"));
    const file = path.join(dir, "tx.sqlite");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let { database, acc } = await openFile(file);

    let reached;
    const barrier = new Promise((resolve) => { reached = resolve; });
    const dp = acc.transact(async (tx) => {
        await tx.putKv("dp:probe", { staged: true });
        reached();
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error("DP_FAIL");
    }).then(() => "committed", (error) => error.message);

    await barrier;
    const ack = await acc.appendEvent(journalRow("journal-1"));
    assert.equal(await dp, "DP_FAIL");
    assert.equal(ack.duplicate, false);

    await database.close();
    ({ database, acc } = await openFile(file));
    try {
        assert.equal((await acc.lastJournalRow())?.eventId, "journal-1", "acknowledged journal row survives");
        assert.equal(await acc.getKv("dp:probe"), null, "rolled-back DP state is absent");
    }
    finally {
        await database.close();
    }
});

test("R3-1: committed transaction and concurrent journal append both survive a real close and reopen", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3-commit-"));
    const file = path.join(dir, "commit.sqlite");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let { database, acc } = await openFile(file);

    const [, ack] = await Promise.all([
        acc.transact(async (tx) => {
            await tx.putKv("dp:committed", { ok: true });
            await new Promise((resolve) => setTimeout(resolve, 10));
        }),
        acc.appendEvent(journalRow("journal-2"))
    ]);
    assert.equal(ack.duplicate, false);

    await database.close();
    ({ database, acc } = await openFile(file));
    try {
        assert.deepEqual(await acc.getKv("dp:committed"), { ok: true }, "COMMITTED_DP_ROWS_MISSING = 0");
        assert.equal((await acc.lastJournalRow())?.eventId, "journal-2", "COMMITTED_JOURNAL_ROWS_MISSING = 0");
    }
    finally {
        await database.close();
    }
});

test("R3-1: a transaction callback reaches the store through its facade without deadlock", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3-facade-"));
    const file = path.join(dir, "facade.sqlite");
    const { database, acc } = await openFile(file);
    t.after(async () => {
        await database.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    await acc.transact(async (tx) => {
        await tx.putKv("k", 1);
        assert.equal(await tx.getKv("k"), 1);
    });
    assert.equal(await acc.getKv("k"), 1);
});

// ---- R3-3 post-compaction replay identity ---------------------------------------------

const RETENTION = 7 * DAY;

function domainAt(clock, acc = createMemoryAccStore()) {
    return createNotificationDomain({ acc, clock: () => clock.now, retentionMs: RETENTION });
}

function emit(domain, occurrence, occurredAt) {
    return domain.emitSource({
        sourceType: "approval", sourceId: `apr-${occurrence}`, sourceOccurrenceId: occurrence, sourceOccurrenceSequence: 1,
        occurredAt, event: "pending", severity: "high"
    });
}

test("R3-3: a compacted occurrence is never resurrected, whatever occurredAt a replay carries", async () => {
    const clock = { now: T0 };
    const domain = domainAt(clock);
    const first = await emit(domain, "occ-X", T0);
    await domain.dismiss(first.notification_id);

    clock.now = T0 + 8 * DAY;
    assert.equal(await domain.compact(), 1, "terminal record compacted");

    for (const replayAt of [T0, T0 + 7.5 * DAY, T0 - 30 * DAY, T0 + 8 * DAY]) {
        assert.equal(await emit(domain, "occ-X", replayAt), null, `replay occurredAt=${replayAt} suppressed`);
    }
    assert.equal((await domain.list({ state: "ACTIVE" })).length, 0, "no resurrected ACTIVE notification");
});

test("R3-3: a genuinely new occurrence is accepted with the same or a different occurredAt", async () => {
    const clock = { now: T0 };
    const domain = domainAt(clock);
    const x = await emit(domain, "occ-X", T0);
    await domain.dismiss(x.notification_id);
    clock.now = T0 + 8 * DAY;
    await domain.compact();

    const sameTime = await emit(domain, "occ-Y", T0);
    const laterTime = await emit(domain, "occ-Z", T0 + 7.9 * DAY);
    assert.ok(sameTime && sameTime.source_occurrence_id === "occ-Y", "new id, same occurredAt: allowed");
    assert.ok(laterTime && laterTime.source_occurrence_id === "occ-Z", "new id, different occurredAt: allowed");
});

test("R3-3 / R3C: the replay fence outlives the tombstone: a pruned tombstone does not reopen the occurrence", async () => {
    const clock = { now: T0 };
    const domain = domainAt(clock);
    const x = await emit(domain, "occ-X", T0);
    await domain.dismiss(x.notification_id);
    clock.now = T0 + 8 * DAY;
    await domain.compact();
    clock.now = T0 + 8 * DAY + RETENTION + 1;
    await domain.compact();
    // The high-water (sequence 1 for this stream) is authoritative and is never pruned.
    assert.equal(await emit(domain, "occ-X", clock.now), null, "tombstone pruned: same occurrence still rejected");
});

test("R3-3 stress: 500 same-occurrence replays with varied occurredAt cause 0 resurrections; 500 new ids cause 0 false suppression", async () => {
    const clock = { now: T0 };
    const domain = domainAt(clock);
    for (let i = 0; i < 500; i += 1) {
        const r = await emit(domain, `occ-s-${i}`, T0);
        await domain.dismiss(r.notification_id);
    }
    clock.now = T0 + 8 * DAY;
    assert.equal(await domain.compact(), 500);

    let resurrections = 0;
    for (let i = 0; i < 500; i += 1) {
        const at = T0 + ((i * 7919) % 15) * DAY - 3 * DAY;
        if (await emit(domain, `occ-s-${i}`, at)) resurrections += 1;
    }
    assert.equal(resurrections, 0, "POST_COMPACTION_REPLAY_RESURRECTIONS = 0");

    let falseSuppressions = 0;
    for (let i = 0; i < 500; i += 1) {
        if (!(await emit(domain, `occ-new-${i}`, clock.now - (i % 6) * DAY))) falseSuppressions += 1;
    }
    assert.equal(falseSuppressions, 0, "POST_COMPACTION_NEW_OCCURRENCE_FALSE_SUPPRESSIONS = 0");
});

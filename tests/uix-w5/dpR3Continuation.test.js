"use strict";

// DP R3 continuation (R3C): source-owned occurrence sequence + persistent per-stream high-water.
// Red on d10d8d37 (a post-retention replay re-enters with a fresh occurredAt). Green here.
//   sourceOccurrenceId       = occurrence identity (correlation)
//   sourceOccurrenceSequence = source-owned monotonic generation per stream (entity, event)
//   occurredAt               = metadata only
// Contract: sequence < high-water is stale; sequence == high-water with the same id is a fenced
// replay (null); same id with another sequence, or same sequence with another id, is an identity
// conflict that creates nothing. A higher sequence with a new id is accepted. The high-water
// commits in the SAME ACC transaction as the notification it admits.

const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const Database = require(path.join(ROOT, "src/memory/db/Database"));
const migrate = require(path.join(ROOT, "src/memory/db/migrate"));
const { createSqliteAccStore, createMemoryAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
const { createNotificationDomain } = require(path.join(ROOT, "src/notification"));
const { approvalOccurrence } = require(path.join(ROOT, "src/approval"));

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const RETENTION = 7 * DAY;

// Copy-on-read/write ACC KV (matches the SQLite JSON round trip): no shared object references.
function copyingAcc() {
    const base = createMemoryAccStore();
    const copy = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
    return {
        ...base,
        putKv: (k, v) => base.putKv(k, copy(v)),
        getKv: async (k) => copy(await base.getKv(k)),
        transact: (work) => base.transact((tx) => work({
            getKv: async (k) => copy(await tx.getKv(k)),
            putKv: async (k, v) => tx.putKv(k, copy(v))
        }))
    };
}

function clockAt(start) { const c = { now: start }; c.fn = () => c.now; return c; }

// Approval-shaped occurrence on one stream. occurredAt is metadata and may vary per replay.
function occ(domain, id, seq, occurredAt, { sourceId = "apr-r3c", event = "pending", severity = "high" } = {}) {
    return domain.emitSource({ sourceType: "approval", sourceId, sourceOccurrenceId: id, sourceOccurrenceSequence: seq, occurredAt, event, severity });
}

async function countKeys(database, prefix) {
    return (await database.all("SELECT key FROM acc_kv WHERE key LIKE ?", [`${prefix}%`])).length;
}

async function openFile(file) {
    const database = new Database(file);
    await database.open();
    await migrate(database);
    return { database, acc: createSqliteAccStore(database) };
}

// ---- A. sequence is required and validated: fail closed, nothing written ----------------

test("R3C-A: missing or invalid sourceOccurrenceSequence fails closed and writes nothing", async () => {
    const domain = createNotificationDomain({ acc: copyingAcc(), clock: clockAt(T0).fn, retentionMs: RETENTION });
    const base = { sourceType: "approval", sourceId: "apr-A", sourceOccurrenceId: "occ-A", occurredAt: T0, event: "pending", severity: "high" };

    await assert.rejects(domain.emitSource({ ...base }), (e) => e.code === "SOURCE_OCCURRENCE_SEQUENCE_REQUIRED");
    await assert.rejects(domain.emitSource({ ...base, sourceOccurrenceSequence: null }), (e) => e.code === "SOURCE_OCCURRENCE_SEQUENCE_REQUIRED");
    for (const bad of [0, -1, 1.5, "1", Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
        await assert.rejects(domain.emitSource({ ...base, sourceOccurrenceSequence: bad }), (e) => e.code === "INVALID_SOURCE_OCCURRENCE_SEQUENCE", `bad=${bad}`);
    }
    assert.equal((await domain.list({ limit: 10 })).length, 0, "no notification created by a rejected sequence");
});

// ---- B. the red reproducer, green: post-retention replay stays rejected -----------------

test("R3C-B: after the tombstone and record windows are gone, the same occurrence with a changed occurredAt is still rejected", async () => {
    const clock = clockAt(T0);
    const domain = createNotificationDomain({ acc: copyingAcc(), clock: clock.fn, retentionMs: RETENTION });
    const first = await occ(domain, "occ-X", 1, T0);
    await domain.dismiss(first.notification_id);
    clock.now = T0 + 8 * DAY;
    assert.equal(await domain.compact(), 1, "terminal record compacted");
    clock.now = T0 + 8 * DAY + RETENTION + 1; // tombstone pruned
    await domain.compact();

    let resurrections = 0;
    for (const windows of [1, 2, 10]) {
        clock.now = T0 + windows * RETENTION;
        for (const replayAt of [T0, T0 + DAY, T0 + 30 * DAY, T0 - 400 * DAY]) {
            if (await occ(domain, "occ-X", 1, replayAt)) resurrections += 1;
        }
    }
    clock.now = T0 + 1_000 * DAY; // very large future timestamp
    if (await occ(domain, "occ-X", 1, clock.now + DAY)) resurrections += 1;
    assert.equal(resurrections, 0, "POST_RETENTION_REPLAY_RESURRECTIONS = 0");
    assert.equal((await domain.list({ state: "ACTIVE" })).length, 0, "no resurrected ACTIVE notification");
});

// ---- C. strict monotonic admission -------------------------------------------------------

test("R3C-C: a higher sequence with a new id is accepted whatever its occurredAt; an older sequence is rejected forever", async () => {
    const clock = clockAt(T0);
    const domain = createNotificationDomain({ acc: copyingAcc(), clock: clock.fn, retentionMs: RETENTION });
    const r1 = await occ(domain, "occ-1", 1, T0);
    await domain.dismiss(r1.notification_id);
    const r2 = await occ(domain, "occ-2", 2, T0 - 90 * DAY); // older occurredAt, higher sequence: genuinely new
    assert.ok(r2 && r2.source_occurrence_id === "occ-2", "higher sequence, old occurredAt: accepted");
    const r3 = await occ(domain, "occ-3", 3, T0 + 5 * DAY);
    assert.ok(r3 && r3.source_occurrence_id === "occ-3", "higher sequence, future occurredAt: accepted");

    clock.now = T0 + 40 * DAY;
    await domain.compact();
    clock.now = T0 + 80 * DAY;
    await domain.compact();
    assert.equal(await occ(domain, "occ-late", 2, T0 + 80 * DAY), null, "older sequence 2 after high-water 3: rejected");
    assert.ok(await occ(domain, "occ-4", 4, T0 + 80 * DAY), "higher sequence accepted after compaction");
});

// ---- D. identity conflicts fail closed and create nothing --------------------------------

test("R3C-D: same id with another sequence, or same sequence with another id, is an identity conflict and creates nothing", async () => {
    const clock = clockAt(T0);
    const domain = createNotificationDomain({ acc: copyingAcc(), clock: clock.fn, retentionMs: RETENTION });
    await occ(domain, "occ-K", 1, T0);

    await assert.rejects(occ(domain, "occ-K", 2, T0), (e) => e.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT", "same id, higher sequence");
    await assert.rejects(occ(domain, "occ-Q", 1, T0), (e) => e.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT", "same sequence, other id");
    assert.equal((await domain.list({ limit: 10 })).length, 1, "no second notification from a conflict");
});

// ---- E. concurrency in one process: same next sequence, and N+2 before N+1 -------------

test("R3C-E: concurrent same next sequence with the same id creates exactly one notification", async () => {
    const acc = copyingAcc();
    const clock = clockAt(T0);
    const a = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
    const b = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
    const [ra, rb] = await Promise.all([occ(a, "occ-race", 1, T0), occ(b, "occ-race", 1, T0)]);
    assert.ok(ra && rb && ra.notification_id === rb.notification_id, "both calls resolve to the one occurrence");
    assert.equal((await a.list({ limit: 10 })).length, 1, "duplicate notifications = 0");
});

test("R3C-E: concurrent different ids for the same next sequence produce one canonical outcome", async () => {
    const acc = copyingAcc();
    const clock = clockAt(T0);
    const a = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
    const b = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
    const settled = await Promise.allSettled([occ(a, "occ-X1", 1, T0), occ(b, "occ-Y1", 1, T0)]);
    const ok = settled.filter((s) => s.status === "fulfilled" && s.value);
    const conflict = settled.filter((s) => s.status === "rejected" && s.reason.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT");
    assert.equal(ok.length, 1, "exactly one canonical outcome");
    assert.equal(conflict.length, 1, "the other is an identity conflict");
    assert.equal((await a.list({ limit: 10 })).length, 1, "no second notification");
});

test("R3C-E: N+2 first makes stale N+1 fail, and the high-water ends at N+2", async () => {
    const clock = clockAt(T0);
    const domain = createNotificationDomain({ acc: copyingAcc(), clock: clock.fn, retentionMs: RETENTION });
    const [n2, n1] = await Promise.all([occ(domain, "occ-n2", 2, T0), occ(domain, "occ-n1", 1, T0)]);
    assert.equal(n2.source_occurrence_id, "occ-n2", "N+2 accepted");
    assert.equal(n1, null, "N+1 after N+2 is stale under strict monotonic delivery");
    await assert.rejects(occ(domain, "occ-n1-again", 2, T0), (e) => e.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT", "sequence 2 already bound to occ-n2");
    assert.ok(await occ(domain, "occ-n3", 3, T0), "N+3 accepted");
});

// ---- F. SQLite: high-water survives reopen; atomic with the record ----------------------

test("R3C-F: high-water survives SQLite close and reopen; old occurrence rejected, higher sequence accepted", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3c-reopen-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "reopen.sqlite");
    const clock = clockAt(T0);

    let { database, acc } = await openFile(file);
    let domain = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
    const first = await occ(domain, "occ-R", 1, T0);
    await domain.dismiss(first.notification_id);
    clock.now = T0 + 8 * DAY;
    await domain.compact();
    clock.now = T0 + 8 * DAY + RETENTION + 1;
    await domain.compact();
    await database.close();

    ({ database, acc } = await openFile(file));
    try {
        domain = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
        assert.equal(await occ(domain, "occ-R", 1, clock.now + DAY), null, "old occurrence rejected after reopen");
        await assert.rejects(occ(domain, "occ-R-other", 1, clock.now), (e) => e.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT", "sequence 1 bound to occ-R");
        const next = await occ(domain, "occ-R2", 2, clock.now);
        assert.ok(next && next.source_occurrence_id === "occ-R2", "higher sequence accepted after reopen");
    }
    finally {
        await database.close();
    }
});

test("R3C-F: an admission that fails after the high-water write leaves no notification and no advanced high-water", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3c-atomic-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { database, acc } = await openFile(path.join(dir, "atomic.sqlite"));
    const clock = clockAt(T0);
    try {
        const failing = { ...acc, transact: (work) => acc.transact((tx) => work({
            getKv: tx.getKv,
            putKv: async (k, v) => { await tx.putKv(k, v); if (String(k).startsWith("notification:seq:")) throw new Error("injected after high-water write"); }
        })) };
        const domain = createNotificationDomain({ acc: failing, clock: clock.fn, retentionMs: RETENTION });
        await assert.rejects(occ(domain, "occ-roll", 1, T0), /injected/);
        assert.equal(await countKeys(database, "notification:rec:"), 0, "no accepted notification");
        assert.equal(await countKeys(database, "notification:seq:"), 0, "no advanced high-water");
        const retry = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
        assert.ok(await occ(retry, "occ-roll", 1, T0), "sequence 1 still admissible after rollback");
    }
    finally {
        await database.close();
    }
});

// ---- G. bounded representation: O(source streams), not O(occurrences) -------------------

test("R3C-G: 10,000 sequential occurrences on one stream keep one high-water and zero tombstones once pruned", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3c-bound-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { database, acc } = await openFile(path.join(dir, "bound.sqlite"));
    const clock = clockAt(T0);
    try {
        const domain = createNotificationDomain({ acc, clock: clock.fn, retentionMs: RETENTION });
        for (let i = 1; i <= 10_000; i += 1) {
            const n = await occ(domain, `occ-b-${i}`, i, T0 + i);
            await domain.dismiss(n.notification_id);
        }
        clock.now = T0 + 20_000 * DAY;
        assert.equal(await domain.compact(), 10_000, "all terminal occurrences compacted");
        clock.now = T0 + 20_000 * DAY + RETENTION + 1;
        await domain.compact();
        assert.equal(await countKeys(database, "notification:tomb:"), 0, "tombstones bounded by retention");
        assert.equal(await countKeys(database, "notification:seq:"), 1, "REPLAY_FENCE = one high-water per stream");
        assert.equal(await occ(domain, "occ-b-5", 5, clock.now), null, "stale replay from the stream history stays rejected");
    }
    finally {
        await database.close();
    }
});

// ---- H. cross-process: OS processes race the same next sequence -------------------------

const CHILD = `
const path = require("node:path");
const [root, file, id, seq] = process.argv.slice(1);
const Database = require(path.join(root, "src/memory/db/Database"));
const migrate = require(path.join(root, "src/memory/db/migrate"));
const { createSqliteAccStore } = require(path.join(root, "src/cognition/persistence/AccStore"));
const { createNotificationDomain } = require(path.join(root, "src/notification"));
(async () => {
  const db = new Database(file); await db.open(); await migrate(db);
  const domain = createNotificationDomain({ acc: createSqliteAccStore(db), clock: () => ${T0} });
  try {
    const r = await domain.emitSource({ sourceType: "approval", sourceId: "apr-xp", sourceOccurrenceId: id, sourceOccurrenceSequence: Number(seq), occurredAt: ${T0}, event: "pending", severity: "high" });
    console.log(JSON.stringify({ result: r ? "RECORD" : "NULL", id: r ? r.notification_id : null }));
  } catch (e) { console.log(JSON.stringify({ result: "ERR", code: e.code })); }
  finally { await db.close(); }
})();
`;

function runChild(file, id, seq) {
    return new Promise((resolve, reject) => {
        const child = cp.spawn(process.execPath, ["-e", CHILD, ROOT, file, id, String(seq)], { stdio: ["ignore", "pipe", "pipe"] });
        let out = "", err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out.trim().split("\n").pop())) : reject(new Error(err || `exit ${code}`))));
    });
}

test("R3C-H: two OS processes racing the same next sequence and id create exactly one notification", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3c-xp-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "xp.sqlite");
    (await openFile(file)).database.close();

    const results = await Promise.all([runChild(file, "occ-xp", 1), runChild(file, "occ-xp", 1)]);
    const { database: check } = await openFile(file);
    try {
        assert.equal(await countKeys(check, "notification:rec:"), 1, "DUPLICATE_NOTIFICATIONS = 0");
        assert.ok(results.every((r) => r.result === "RECORD"), `both processes resolve: ${JSON.stringify(results)}`);
        assert.equal(results[0].id, results[1].id, "both resolve to the same notification");
    }
    finally {
        await check.close();
    }
});

test("R3C-H: two OS processes racing conflicting ids for the same next sequence produce one canonical outcome", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3c-xpc-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "xpc.sqlite");
    (await openFile(file)).database.close();

    const results = await Promise.all([runChild(file, "occ-P", 1), runChild(file, "occ-Q", 1)]);
    const { database: check } = await openFile(file);
    try {
        assert.equal(await countKeys(check, "notification:rec:"), 1, "identity conflict creates no second notification");
        assert.equal(results.filter((r) => r.result === "RECORD").length, 1, "one canonical winner");
        assert.equal(results.filter((r) => r.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT").length, 1, "the loser fails closed as an identity conflict");
    }
    finally {
        await check.close();
    }
});

// ---- I. Approval source generation: revision is the sequence ----------------------------

test("R3C-I: approvalOccurrence binds each approval revision to one sequence; a replayed earlier revision is not re-admitted", async () => {
    const p = approvalOccurrence({ approval_id: "apr-gen-1", revision: 1, created_at: T0, decision_at: null });
    const d = approvalOccurrence({ approval_id: "apr-gen-1", revision: 2, created_at: T0, decision_at: T0 + 1000 });
    assert.equal(p.sourceOccurrenceSequence, 1);
    assert.equal(d.sourceOccurrenceSequence, 2);
    assert.notEqual(p.sourceOccurrenceId, d.sourceOccurrenceId, "OLD OCCURRENCE != NEW OCCURRENCE");
    assert.throws(() => approvalOccurrence({ approval_id: "apr-x" }), /revision/);

    const clock = clockAt(T0);
    const domain = createNotificationDomain({ acc: copyingAcc(), clock: clock.fn, retentionMs: RETENTION });
    const emitFrom = (o, event) => domain.emitSource({ sourceType: "approval", sourceId: "apr-gen-1", event, severity: "high", ...o });
    const first = await emitFrom(p, "pending");
    assert.ok(first, "PENDING occurrence admitted");
    assert.ok(await emitFrom(d, "resolved"), "later revision admitted on its own stream");
    const again = await emitFrom(p, "pending");
    assert.equal(again.notification_id, first.notification_id, "exact replay of revision 1 coalesces into its own occurrence");
});

// ---- J. high-water stress: 1000 sequential, 500 stale after compaction, 500 new higher --

test("R3C-J stress: 1000 sequential occurrences, 500 stale replays after compaction, 500 new higher-sequence occurrences", async () => {
    const clock = clockAt(T0);
    const domain = createNotificationDomain({ acc: copyingAcc(), clock: clock.fn, retentionMs: RETENTION });
    for (let i = 1; i <= 1000; i += 1) {
        const n = await occ(domain, `occ-s-${i}`, i, T0 + i);
        await domain.dismiss(n.notification_id);
    }
    clock.now = T0 + 20 * DAY;
    await domain.compact();
    clock.now = T0 + 40 * DAY;
    await domain.compact();

    let replayFalseAccepts = 0;
    for (let i = 1; i <= 500; i += 1) {
        // stale replay of an old occurrence, with a fresh occurredAt that varies per attempt
        if (await occ(domain, `occ-s-${i}`, i, T0 + 40 * DAY + i)) replayFalseAccepts += 1;
    }
    let newFalseRejects = 0;
    for (let i = 1; i <= 500; i += 1) {
        const seq = 1000 + i;
        if (!(await occ(domain, `occ-new-${seq}`, seq, T0 + (i % 7) * DAY))) newFalseRejects += 1;
    }
    assert.equal(replayFalseAccepts, 0, "REPLAY_FALSE_ACCEPTS = 0");
    assert.equal(newFalseRejects, 0, "NEW_OCCURRENCE_FALSE_REJECTS = 0");
});

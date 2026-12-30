"use strict";

// DP R2 persistence: atomic create (record + discovery entry), crash windows A-D,
// real OS-process races on one SQLite file, real SQLite close/reopen, and reopen over
// the frozen-HC path. Child processes run tests/uix-w5/fixtures/dpProcessWorker.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAccStore, createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");
const { makeApprovalStore } = require("../../src/approval/store");
const { createApprovalDomain, STATE } = require("../../src/approval");
const { createNotificationDomain } = require("../../src/notification");
const { withSharedLock, lockRegistrySize } = require("../../src/canonical/kvIndex");
const W = require("./fixtures/dpProcessWorker");
const h = require("./dpHarness");

const WORKER = path.join(__dirname, "fixtures", "dpProcessWorker.js");
const NOW = W.NOW;

function tmpDb() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-dp-r2-"));
    return { dir, file: path.join(dir, "acc.sqlite") };
}
function cleanup(dir) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* OS releases handles later */ }
}
async function openDb(file) {
    const database = new Database(file);
    await database.open();
    await migrate(database);
    return { database, acc: createSqliteAccStore(database) };
}
// ACC store whose transaction fails the write to any key matching failFor(key).
function failingAcc(acc, failFor) {
    return {
        ...acc,
        transact: (work) => acc.transact((tx) => work({
            getKv: (k) => tx.getKv(k),
            putKv: async (k, v) => {
                const err = failFor(k);
                if (err) throw err;
                return tx.putKv(k, v);
            }
        }))
    };
}
function runWorker(args) {
    return new Promise((resolve, reject) => {
        const child = cp.spawn(process.execPath, [WORKER, ...args], { stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });
        child.on("error", reject);
        child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
    });
}
async function runOk(args) {
    const r = await runWorker(args);
    assert.equal(r.code, 0, `worker ${args[0]} failed: ${r.stderr}`);
    return JSON.parse(r.stdout);
}
function stats(acked, discovered) {
    const set = new Set(discovered);
    return {
        lost: acked.filter((id) => !set.has(id)).length,
        dups: discovered.length - set.size,
        phantoms: discovered.filter((id) => !acked.includes(id)).length
    };
}

test.before(async () => { await h.setup(); });

// ---- atomic create: failure windows A and B ---------------------------------

test("R2 atomic create (approval): failure in record or index write rolls back everything; store keeps working", async (t) => {
    const { dir, file } = tmpDb();
    const { database, acc } = await openDb(file);
    t.after(async () => { await database.close(); cleanup(dir); });
    const injected = (prefixes) => (k) => (prefixes.some((p) => k.startsWith(p)) ? new Error(`injected failure at ${k}`) : null);
    // A: index/discovery mutation succeeds, record write fails.
    // B: record write succeeds, index mutation fails (both orders inside one tx).
    const cases = [["approval:rec:"], ["approval:byreq:"], ["approval:idx:meta"], ["approval:idx:p:"]];
    for (const [i, prefixes] of cases.entries()) {
        const failing = makeApprovalStore(failingAcc(acc, injected(prefixes)));
        await assert.rejects(failing.createIfAbsent(W.approvalRecord(`apr-f-${i}`, `req-f-${i}`)), /injected failure/);
    }
    const store = makeApprovalStore(acc);
    assert.deepEqual(await W.enumerate((o) => createApprovalDomain({ store }).page(o), 100), [], "no phantom or undiscoverable state");
    for (let i = 0; i < cases.length; i += 1) assert.equal(await store.get(`apr-f-${i}`), null);
    assert.equal((await store.createIfAbsent(W.approvalRecord("apr-ok", "req-ok"))).created, true);
    assert.deepEqual(await W.enumerate((o) => createApprovalDomain({ store }).page(o), 100), ["apr-ok"]);
});

test("R2 atomic create (notification): failure in record, dedup or index write leaves no record and no dedup key", async (t) => {
    const { dir, file } = tmpDb();
    const { database, acc } = await openDb(file);
    t.after(async () => { await database.close(); cleanup(dir); });
    const sourceFor = (i) => ({ sourceType: "approval", sourceId: `apr-n-${i}`, sourceOccurrenceId: `occ-${i}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" });
    const prefixes = ["notification:rec:", "notification:dedup:", "notification:idx:meta", "notification:idx:p:"];
    for (const [i, prefix] of prefixes.entries()) {
        const failing = createNotificationDomain({ acc: failingAcc(acc, (k) => (k.startsWith(prefix) ? new Error("injected") : null)), clock: () => NOW });
        await assert.rejects(failing.emitSource(sourceFor(i)), /injected/);
    }
    const nd = createNotificationDomain({ acc, clock: () => NOW });
    assert.equal((await nd.list({ limit: 500 })).length, 0);
    const ok = await nd.emitSource(sourceFor(99));
    assert.ok(ok && ok.state === "ACTIVE");
    assert.deepEqual((await nd.list({ limit: 500 })).map((x) => x.notification_id), [ok.notification_id]);
});

// ---- crash windows C and D: real process death and lost acknowledgement ----

test("R2 crash window C: SIGKILL inside an open transaction leaves no partial state after restart", async (t) => {
    const { dir, file } = tmpDb();
    const seed = await openDb(file);
    await makeApprovalStore(seed.acc).createIfAbsent(W.approvalRecord("apr-seed", "req-seed"));
    await seed.database.close();

    const r = await runWorker(["die-in-tx", file, "c"]);
    assert.notEqual(r.code, 0, "the worker must die inside the transaction");
    assert.ok(!r.stdout.includes("UNREACHABLE"));

    const { database, acc } = await openDb(file);
    t.after(async () => { await database.close(); cleanup(dir); });
    const store = makeApprovalStore(acc);
    assert.equal(await store.get("apr-c-crash"), null, "uncommitted record must not survive");
    assert.deepEqual(await W.enumerate((o) => createApprovalDomain({ store }).page(o), 100), ["apr-seed"]);
    assert.equal((await store.createIfAbsent(W.approvalRecord("apr-after", "req-after"))).created, true, "store is not wedged after the crash");
    assert.deepEqual((await W.enumerate((o) => createApprovalDomain({ store }).page(o), 100)).sort(), ["apr-after", "apr-seed"]);
});

test("R2 crash window D: commit, then lost acknowledgement — discoverable once; re-create returns the same approval", async (t) => {
    const { dir, file } = tmpDb();
    const seed = await openDb(file);
    await seed.database.close();

    const r = await runWorker(["ack-lost", file, "d"]);
    assert.equal(r.code, 0);
    const { database, acc } = await openDb(file);
    t.after(async () => { await database.close(); cleanup(dir); });
    const store = makeApprovalStore(acc);
    assert.deepEqual(await W.enumerate((o) => createApprovalDomain({ store }).page(o), 100), ["apr-d-lost"]);
    const again = await store.createIfAbsent(W.approvalRecord("apr-retry", "req-d-lost"));
    assert.equal(again.created, false, "the retried requirement must not mint a second approval");
    assert.equal(again.id, "apr-d-lost");
    assert.deepEqual(await W.enumerate((o) => createApprovalDomain({ store }).page(o), 100), ["apr-d-lost"]);
});

// ---- cross-process races: 2 processes, then 4 mixed processes ---------------

test("R2 cross-process approval creates: 2 OS processes x 500 = 1000 creates; 0 lost, 0 duplicates", async (t) => {
    const { dir, file } = tmpDb();
    const seed = await openDb(file);
    await seed.database.close();
    t.after(() => cleanup(dir));

    const [a, b] = await Promise.all([
        runOk(["create", file, "approval", "pa", "500"]),
        runOk(["create", file, "approval", "pb", "500"])
    ]);
    const acked = [...a.ids, ...b.ids];
    const reader = await runOk(["read", file, "approval", "100"]);
    const s = stats(acked, reader.ids);
    t.diagnostic(`CROSS_PROCESS_APPROVAL attempts=${a.attempts + b.attempts} created=${acked.length} discovered=${reader.ids.length} lost=${s.lost} dups=${s.dups} phantoms=${s.phantoms}`);
    assert.equal(a.attempts + b.attempts, 1000);
    assert.equal(new Set(acked).size, 1000, "no duplicate canonical ids");
    assert.equal(s.lost, 0, "CROSS_PROCESS_APPROVAL_LOST_UPDATES");
    assert.equal(s.dups, 0);
    assert.equal(s.phantoms, 0);
    assert.equal(reader.ids.length, 1000);
});

test("R2 cross-process notification creates: 2 OS processes x 500 = 1000 creates; 0 lost, 0 duplicates", async (t) => {
    const { dir, file } = tmpDb();
    const seed = await openDb(file);
    await seed.database.close();
    t.after(() => cleanup(dir));

    const [a, b] = await Promise.all([
        runOk(["create", file, "notification", "na", "500"]),
        runOk(["create", file, "notification", "nb", "500"])
    ]);
    const acked = [...a.ids, ...b.ids];
    const reader = await runOk(["read", file, "notification", "500"]);
    const s = stats(acked, reader.ids);
    t.diagnostic(`CROSS_PROCESS_NOTIFICATION attempts=${a.attempts + b.attempts} created=${acked.length} discovered=${reader.ids.length} lost=${s.lost} dups=${s.dups}`);
    assert.equal(new Set(acked).size, 1000);
    assert.equal(s.lost, 0, "CROSS_PROCESS_NOTIFICATION_LOST_UPDATES");
    assert.equal(s.dups, 0);
    assert.equal(s.phantoms, 0);
    assert.equal(reader.ids.length, 1000);
});

test("R2 four-process mixed stress: 2 approval + 2 notification processes interleave on one store; 0 lost", async (t) => {
    const { dir, file } = tmpDb();
    const seed = await openDb(file);
    await seed.database.close();
    t.after(() => cleanup(dir));

    const results = await Promise.all([
        runOk(["create", file, "approval", "m1", "500"]),
        runOk(["create", file, "notification", "m2", "500"]),
        runOk(["create", file, "approval", "m3", "500"]),
        runOk(["create", file, "notification", "m4", "500"])
    ]);
    const approvals = [...results[0].ids, ...results[2].ids];
    const notes = [...results[1].ids, ...results[3].ids];
    const apprRead = await runOk(["read", file, "approval", "17"]);
    const noteRead = await runOk(["read", file, "notification", "17"]);
    const sa = stats(approvals, apprRead.ids);
    const sn = stats(notes, noteRead.ids);
    t.diagnostic(`FOUR_PROCESS_MIXED attempts=2000 approvals=${approvals.length}/${apprRead.ids.length} notifications=${notes.length}/${noteRead.ids.length} lost=${sa.lost + sn.lost} dups=${sa.dups + sn.dups}`);
    assert.equal(sa.lost + sn.lost, 0);
    assert.equal(sa.dups + sn.dups, 0);
    assert.equal(apprRead.ids.length, 1000);
    assert.equal(noteRead.ids.length, 1000);
});

// ---- real SQLite close / reopen --------------------------------------------

test("R2 real SQLite close/reopen: 50 cycles of create -> close -> reopen; identity and discovery never drift", async (t) => {
    const { dir, file } = tmpDb();
    t.after(() => cleanup(dir));
    let failures = 0;
    const expectedApprovals = [];
    const expectedNotes = [];
    for (let c = 0; c < 50; c += 1) {
        const { database, acc } = await openDb(file);
        const store = makeApprovalStore(acc);
        for (let k = 0; k < 2; k += 1) {
            const id = `apr-cy-${c}-${k}`;
            const r = await store.createIfAbsent(W.approvalRecord(id, `req-cy-${c}-${k}`));
            if (!r.created) failures += 1;
            expectedApprovals.push(id);
        }
        const nd = createNotificationDomain({ acc, clock: () => NOW });
        const n = await nd.emitSource({ sourceType: "approval", sourceId: `apr-cy-${c}`, sourceOccurrenceId: `occ-cy-${c}`, sourceOccurrenceSequence: 1, occurredAt: NOW, event: "pending" });
        expectedNotes.push(n.notification_id);
        await database.close();
    }
    const { database, acc } = await openDb(file);
    t.after(() => database.close());
    const store = makeApprovalStore(acc);
    const approvals = await W.enumerate((o) => createApprovalDomain({ store }).page(o), 17);
    const notes = await W.enumerate((o) => createNotificationDomain({ acc, clock: () => NOW }).page(o), 17);
    t.diagnostic(`SQLITE_CLOSE_REOPEN cycles=50 failures=${failures} approvals=${approvals.length} notifications=${notes.length}`);
    assert.equal(failures, 0);
    assert.deepEqual(approvals.sort(), expectedApprovals.sort());
    assert.deepEqual(notes.sort(), expectedNotes.sort());
});

// ---- reopen over the real frozen-HC path ------------------------------------

test("R2 real reopen with frozen HC: identity kept, PENDING survives, orphan fails closed, terminal does not resurrect, APPROVED stays", async (t) => {
    const { dir, file } = tmpDb();
    t.after(() => cleanup(dir));
    let { database, acc } = await openDb(file);
    const ap = createApprovalDomain({ acc, ownerTrust: h.ctx.ownerTrust, manager: h.ctx.manager });
    const nd = createNotificationDomain({ acc, clock: () => NOW });

    const pendingSus = await h.suspend();
    const pending = await ap.createFromSuspension(pendingSus.result);
    // R2C2: a secret purpose with a caller NORMAL hint must stay redacted across reopen.
    const purposeLeak = await ap.createFromSuspension(await h.mintRequirement("token=sk-r2c2-reopen-mark"), { purposeSensitivity: "NORMAL" });
    const approvedSus = await h.suspend();
    const approvedA = await ap.createFromSuspension(approvedSus.result);
    const decided = await ap.decide({
        approvalId: approvedA.approval_id, decision: "APPROVE", actor: "dp-owner",
        authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(approvedSus.result.confirmationRequirement)
    });
    const secret = await nd.emitSource({
        sourceType: "approval", sourceId: pending.approval_id, sourceOccurrenceId: "occ-reopen", sourceOccurrenceSequence: 1, occurredAt: NOW,
        event: "pending", privacySensitivity: "SECRET", summary: "token=sk-LIVE-REOPEN"
    });
    await nd.dismiss(secret.notification_id);
    await database.close();

    ({ database, acc } = await openDb(file));
    t.after(() => database.close());
    const ap2 = createApprovalDomain({ acc, ownerTrust: h.ctx.ownerTrust, manager: h.ctx.manager });
    const nd2 = createNotificationDomain({ acc, clock: () => NOW });

    const survivor = await ap2.get(pending.approval_id);
    assert.equal(survivor.approval_id, pending.approval_id, "approval identity preserved");
    assert.equal(survivor.state, STATE.PENDING, "PENDING survives reopen");
    const purposeAfter = await ap2.get(purposeLeak.approval_id);
    assert.equal(purposeAfter.purpose, "[REDACTED]", "caller NORMAL cannot disclose purpose after reopen");
    assert.ok(!JSON.stringify(purposeAfter).includes("sk-r2c2-reopen-mark"), "no raw purpose after reopen");
    assert.ok((await ap2.list({ limit: 100 })).some((x) => x.approval_id === pending.approval_id));

    const orphan = await ap2.decide({
        approvalId: pending.approval_id, decision: "APPROVE", actor: "dp-owner",
        authenticationEvidence: h.authEvidence(), confirmationProof: h.confirmProof(pendingSus.result.confirmationRequirement)
    });
    assert.equal(orphan.approval.state, STATE.STALE, "missing HC continuation fails closed");
    assert.equal(orphan.bridge, null, "no execution path after reopen");

    const persistedApproved = await ap2.get(approvedA.approval_id);
    assert.equal(persistedApproved.state, STATE.APPROVED, "APPROVED persisted");
    assert.equal(persistedApproved.authority_result, decided.approval.authority_result, "recorded Gate result persisted, not recomputed");
    const replay = await ap2.decide({ approvalId: approvedA.approval_id, decision: "APPROVE", actor: "dp-owner" });
    assert.equal(replay.idempotent, true, "APPROVED is not re-executed on replay");

    const again = await nd2.emitSource({
        sourceType: "approval", sourceId: pending.approval_id, sourceOccurrenceId: "occ-reopen", sourceOccurrenceSequence: 1, occurredAt: NOW,
        event: "pending", privacySensitivity: "SECRET", summary: "token=sk-LIVE-REOPEN"
    });
    assert.equal(again.state, "DISMISSED", "terminal notification does not resurrect after reopen");
    const got = await nd2.get(secret.notification_id);
    assert.equal(got.privacy_sensitivity, "SECRET", "sensitivity survives reopen");
    assert.equal(got.summary, "[REDACTED]");
    assert.ok(!JSON.stringify(got).includes("sk-LIVE-REOPEN"), "no raw secret after reopen");
});

// ---- bounded write lock ------------------------------------------------------

test("R2 bounded write lock: a create that cannot take the write lock fails with ACC_TRANSACTION_BUSY, then recovers", async (t) => {
    const { dir, file } = tmpDb();
    const holder = await openDb(file);
    const contender = await openDb(file);
    t.after(async () => { await holder.database.close(); await contender.database.close(); cleanup(dir); });
    await contender.database.exec("PRAGMA busy_timeout = 1");
    const contended = makeApprovalStore(contender.acc);

    await new Promise((resolve, reject) => holder.database.db.run("BEGIN IMMEDIATE", err => err ? reject(err) : resolve())); // another connection holds the write lock
    await assert.rejects(contended.createIfAbsent(W.approvalRecord("apr-busy", "req-busy")), (e) => e.code === "ACC_TRANSACTION_BUSY");
    await new Promise((resolve, reject) => holder.database.db.run("COMMIT", err => err ? reject(err) : resolve()));

    assert.equal((await contended.createIfAbsent(W.approvalRecord("apr-busy", "req-busy"))).created, true, "recovers once the lock is free");
    assert.equal(await makeApprovalStore(holder.acc).get("apr-busy").then((r) => r.approval_id), "apr-busy");
});

// ---- lock registry ----------------------------------------------------------

test("R2 lock registry: 20000 distinct keys leave no residue (LOCK_REGISTRY_UNBOUNDED=NO)", async () => {
    await Promise.all(Array.from({ length: 20000 }, (_, i) => withSharedLock(`stress:${i}`, async () => i)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(lockRegistrySize(), 0);
});

// ---- memory backend: same atomicity contract --------------------------------

test("R2 memory transact: a throw discards every staged write", async () => {
    const mem = createMemoryAccStore();
    await mem.putKv("k:existing", "old");
    await assert.rejects(mem.transact(async (tx) => {
        await tx.putKv("k:existing", "new");
        await tx.putKv("k:added", "x");
        throw new Error("abort");
    }), /abort/);
    assert.equal(await mem.getKv("k:existing"), "old");
    assert.equal(await mem.getKv("k:added"), null);
});

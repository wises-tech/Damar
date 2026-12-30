const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createSqliteAuthorityStore } = require("../../src/authority/store");
const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");

/**
 * F3 (R5 audit): ROLLBACK failure inside the authority SQLite transaction
 * was swallowed. The caller saw a normal result while the connection stayed
 * inside an open transaction, and a later acknowledged write vanished on
 * close/reopen.
 *
 * Fault injection wraps the instance's exec/run. An injected ROLLBACK is
 * never executed, so the open transaction is real, not simulated.
 */

async function openStore(dbFile) {
    const database = new Database(dbFile);
    await database.open();
    await migrate(database, {});
    return { database, store: createSqliteAuthorityStore(database) };
}

function injectFault(database) {
    const origRun = database.db.run.bind(database.db);
    const fault = { rollbackFails: false, commitFails: false,
                    eventInsertFails: false, injected: [] };
    database.db.run = function (sql, params, cb) {
        if (typeof params === "function") { cb = params; params = []; }
        const s = String(sql).trim().toUpperCase();
        if ((s === "ROLLBACK" && fault.rollbackFails) ||
            (s === "COMMIT" && fault.commitFails)) {
            fault.injected.push(s);
            const err = new Error(`SQLITE_IOERR injected ${s}`);
            if (cb) process.nextTick(() => cb.call(this, err));
            return this;
        }
        if (fault.eventInsertFails && /INTO capability_events/.test(sql)) {
            fault.injected.push("EVENT_INSERT");
            const err = new Error("SQLITE_IOERR injected event insert");
            if (cb) process.nextTick(() => cb.call(this, err));
            return this;
        }
        return origRun(sql, params, cb);
    };
    return fault;
}

/** true when BEGIN fails because a transaction is already open, or when the database is poisoned. */
async function transactionStillOpen(database) {
    if (database.gate?.poisonError) return true;
    try {
        await database.exec("BEGIN IMMEDIATE");
    } catch (error) {
        return /within a transaction|poisoned/i.test(error.message);
    }
    await database.exec("ROLLBACK");
    return false;
}

async function seedRatification(store, ratificationId) {
    await store.upsertRatification({ ratificationId, proposalDigest: "d1",
        decision: "APPROVED", proposalRevision: 1, approvedAuthorityDigest: "a1" });
}

const grant = (store, capabilityId, ratificationId, events = []) =>
    store.issueRootGrantAtomic({ capabilityId, status: "ACTIVE", generation: 0,
        payload: { subject: "subj", maxExecutions: 3 }, ratificationId,
        expectProposalDigest: "d1", expectProposalRevision: 1,
        expectApprovedAuthorityDigest: "a1", events });

/** Business rollback: ratification missing -> denial sentinel path. */
const denied = (store) => grant(store, "cap.denied", "no-such-ratification");

function tmpDbFile(name) {
    return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hc-txsafety-")), `${name}.db`);
}

test("F3 control: normal ROLLBACK is clean and the next acked write survives reopen", async () => {
    const dbFile = tmpDbFile("control");
    const { database, store } = await openStore(dbFile);

    const result = await denied(store);
    assert.equal(result.ok, false);
    assert.equal(result.reasonCode, "CAP_RATIFICATION_REQUIRED");
    assert.equal(await transactionStillOpen(database), false);

    await store.upsertCapability("ctl.cap", "ACTIVE", 0, { subject: "subj" });
    await database.close();

    const reopened = await openStore(dbFile);
    assert.ok(await reopened.store.getCapability("ctl.cap"));
    await reopened.database.close();
});

test("F3 RED: ROLLBACK failure is not swallowed; caller is not told a clean denial", async () => {
    const { database, store } = await openStore(tmpDbFile("rb-swallow"));
    const fault = injectFault(database);
    fault.rollbackFails = true;

    await assert.rejects(denied(store), { code: "AUTHORITY_TX_ROLLBACK_FAILED" });

    // Precondition: the injected fault really left the transaction open.
    fault.rollbackFails = false;
    assert.equal(await transactionStillOpen(database), true);
    await database.close();
});

test("F3 RED: uncertain connection is not reused; ack-then-lose cannot happen", async () => {
    const dbFile = tmpDbFile("ack-loss");
    const { database, store } = await openStore(dbFile);
    const fault = injectFault(database);
    fault.rollbackFails = true;
    await denied(store).catch(() => {});
    fault.rollbackFails = false;

    await assert.rejects(store.upsertCapability("ack.cap", "ACTIVE", 0, { subject: "subj" }),
        { code: "AUTHORITY_TX_POISONED" });
    await assert.rejects(denied(store), { code: "AUTHORITY_TX_POISONED" });
    await database.close();

    const reopened = await openStore(dbFile);
    assert.equal(await reopened.store.getCapability("ack.cap"), null);
    await reopened.store.upsertCapability("fresh.cap", "ACTIVE", 0, { subject: "subj" });
    await reopened.database.close();

    const again = await openStore(dbFile);
    assert.ok(await again.store.getCapability("fresh.cap"));
    assert.equal(await again.store.getCapability("ack.cap"), null);
    await again.database.close();
});

test("F3 RED: partial mutation + failed ROLLBACK leaves no half-applied state and no reuse", async () => {
    const dbFile = tmpDbFile("partial");
    const { database, store } = await openStore(dbFile);
    await seedRatification(store, "rat-partial");
    const fault = injectFault(database);
    fault.eventInsertFails = true;
    fault.rollbackFails = true;

    await assert.rejects(grant(store, "cap.partial", "rat-partial",
        [{ eventId: "e-partial", type: "T", capability_id: "cap.partial",
           actor: "x", at: "t", payload: {} }]), { code: "AUTHORITY_TX_ROLLBACK_FAILED" });
    fault.rollbackFails = false;
    await assert.rejects(store.upsertCapability("after.cap", "ACTIVE", 0, { subject: "s" }),
        { code: "AUTHORITY_TX_POISONED" });
    await database.close();

    const reopened = await openStore(dbFile);
    assert.equal(await reopened.store.getCapability("cap.partial"), null);
    const rat = await reopened.store.getRatification("rat-partial");
    assert.equal(rat.consumedAt, undefined);
    await reopened.database.close();
});

test("COMMIT failure: uncertain commit fails closed, instance poisoned, write unacknowledged", async () => {
    const dbFile = tmpDbFile("commit-clean");
    const { database, store } = await openStore(dbFile);
    await seedRatification(store, "rat-c");
    const fault = injectFault(database);
    fault.commitFails = true;

    await assert.rejects(grant(store, "cap.c", "rat-c"), { code: "AUTHORITY_TX_POISONED" });
    fault.commitFails = false;
    assert.equal(await transactionStillOpen(database), true);
    await assert.rejects(store.upsertCapability("c.after", "ACTIVE", 0, { subject: "s" }),
        { code: "AUTHORITY_TX_POISONED" });
    await database.close();

    const reopened = await openStore(dbFile);
    assert.equal(await reopened.store.getCapability("cap.c"), null);
    assert.equal(await reopened.store.getCapability("c.after"), null);
    await reopened.store.upsertCapability("fresh.cap", "ACTIVE", 0, { subject: "s" });
    assert.ok(await reopened.store.getCapability("fresh.cap"));
    await reopened.database.close();
});

test("COMMIT failure + failed ROLLBACK: uncertain commit fails closed, never acknowledged", async () => {
    const dbFile = tmpDbFile("commit-dirty");
    const { database, store } = await openStore(dbFile);
    await seedRatification(store, "rat-d");
    const fault = injectFault(database);
    fault.commitFails = true;
    fault.rollbackFails = true;

    await assert.rejects(grant(store, "cap.d", "rat-d"), { code: "AUTHORITY_TX_POISONED" });
    fault.commitFails = false;
    fault.rollbackFails = false;
    await assert.rejects(store.upsertCapability("d.after", "ACTIVE", 0, { subject: "s" }),
        { code: "AUTHORITY_TX_POISONED" });
    await database.close();

    const reopened = await openStore(dbFile);
    assert.equal(await reopened.store.getCapability("cap.d"), null);
    assert.equal(await reopened.store.getCapability("d.after"), null);
    const rat = await reopened.store.getRatification("rat-d");
    assert.equal(rat.consumedAt, undefined);
    await reopened.database.close();
});

test("normal error path: mid-op failure with clean ROLLBACK leaves no partial mutation", async () => {
    const dbFile = tmpDbFile("err-path");
    const { database, store } = await openStore(dbFile);
    await seedRatification(store, "rat-e");
    const fault = injectFault(database);
    fault.eventInsertFails = true;

    await assert.rejects(grant(store, "cap.e", "rat-e",
        [{ eventId: "e-e", type: "T", capability_id: "cap.e", actor: "x", at: "t", payload: {} }]),
        /injected event insert/);
    fault.eventInsertFails = false;
    assert.equal(await transactionStillOpen(database), false);
    assert.equal(await store.getCapability("cap.e"), null);
    await store.upsertCapability("e.after", "ACTIVE", 0, { subject: "s" });
    await database.close();

    const reopened = await openStore(dbFile);
    assert.equal(await reopened.store.getCapability("cap.e"), null);
    assert.ok(await reopened.store.getCapability("e.after"));
    await reopened.database.close();
});

test("normal success path: grant commits and survives reopen", async () => {
    const dbFile = tmpDbFile("success");
    const { database, store } = await openStore(dbFile);
    await seedRatification(store, "rat-s");

    const ok = await grant(store, "cap.s", "rat-s");
    assert.equal(ok.ok, true);
    await database.close();

    const reopened = await openStore(dbFile);
    assert.ok(await reopened.store.getCapability("cap.s"));
    const rat = await reopened.store.getRatification("rat-s");
    assert.ok(rat.consumedAt);
    await reopened.database.close();
});

test("consecutive transactions: success / rollback alternate with no state leak", async () => {
    const dbFile = tmpDbFile("consecutive");
    const { database, store } = await openStore(dbFile);
    const expectedPresent = [];
    for (let i = 0; i < 5; i++) {
        await seedRatification(store, `rat-seq-${i}`);
        const ok = await grant(store, `cap.seq.${i}`, `rat-seq-${i}`);
        assert.equal(ok.ok, true);
        expectedPresent.push(`cap.seq.${i}`);
        const bad = await denied(store);
        assert.equal(bad.ok, false);
    }
    await database.close();

    const reopened = await openStore(dbFile);
    for (const id of expectedPresent) assert.ok(await reopened.store.getCapability(id), id);
    assert.equal(await reopened.store.getCapability("cap.denied"), null);
    await reopened.database.close();
});

test("concurrent callers: no deadlock, every resolved write is durable", async () => {
    const dbFile = tmpDbFile("concurrent");
    const { database, store } = await openStore(dbFile);
    const ops = [];
    for (let i = 0; i < 10; i++) {
        await seedRatification(store, `rat-cc-${i}`);
        ops.push(grant(store, `cap.cc.${i}`, `rat-cc-${i}`));
        ops.push(denied(store));
        ops.push(store.upsertCapability(`up.cc.${i}`, "ACTIVE", 0, { subject: "s" }));
    }
    const settled = await Promise.allSettled(ops);
    assert.ok(settled.every(s => s.status === "fulfilled"));
    await database.close();

    const reopened = await openStore(dbFile);
    for (let i = 0; i < 10; i++) {
        assert.ok(await reopened.store.getCapability(`cap.cc.${i}`));
        assert.ok(await reopened.store.getCapability(`up.cc.${i}`));
    }
    await reopened.database.close();
});

test("concurrent callers with a rollback fault: resolved ok writes are durable, none accepted after poison", async () => {
    const dbFile = tmpDbFile("concurrent-fault");
    const { database, store } = await openStore(dbFile);
    for (let i = 0; i < 8; i++) await seedRatification(store, `rat-cf-${i}`);
    const fault = injectFault(database);
    fault.rollbackFails = true;
    const ops = [];
    for (let i = 0; i < 8; i++) {
        ops.push(grant(store, `cap.cf.${i}`, `rat-cf-${i}`).then(r => ({ id: `cap.cf.${i}`, r })));
        ops.push(denied(store).then(r => ({ id: null, r })));
        ops.push(store.upsertCapability(`up.cf.${i}`, "ACTIVE", 0, { subject: "s" })
            .then(() => ({ id: `up.cf.${i}`, r: { ok: true } })));
    }
    const settled = await Promise.allSettled(ops);
    assert.ok(settled.some(s => s.status === "rejected" && s.reason.code === "AUTHORITY_TX_POISONED"));
    const acked = settled.filter(s => s.status === "fulfilled" && s.value.r.ok === true && s.value.id)
        .map(s => s.value.id);
    fault.rollbackFails = false;
    await database.close();

    const reopened = await openStore(dbFile);
    for (const id of acked) assert.ok(await reopened.store.getCapability(id), `acked ${id} lost`);
    await reopened.database.close();
});

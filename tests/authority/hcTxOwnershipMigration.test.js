const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sqlite3 = require("sqlite3");

const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAuthorityStore } = require("../../src/authority/store");
const { createCanonicalReplayLedger } = require("../../src/manager/internal/canonicalReplayLedger");

function tmpFile(prefix, ext = ".sqlite") {
    return path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), `damar-hcmig-${prefix}-`)),
        `test${ext}`
    );
}

async function openAuthorityStore(file) {
    const database = new Database(file);
    await database.open();
    await migrate(database, {});
    const store = createSqliteAuthorityStore(database);
    return { database, store };
}

function binding(digest) {
    return {
        digest,
        capabilityId: "cap.test",
        operation: "op.test",
        principal: "principal.test",
        scope: null,
        authorityGeneration: 1,
        driverId: "driver.test"
    };
}

// -----------------------------------------------------------------------------
// 1. Authority concurrent read cannot see uncommitted state
// -----------------------------------------------------------------------------
test("HC Migration: Authority concurrent read cannot see uncommitted state (waits/queues)", async () => {
    const file = tmpFile("isolation-read");
    const { database, store } = await openAuthorityStore(file);

    await store.upsertRatification({
        ratificationId: "rat.iso.1",
        proposalDigest: "d.iso.1",
        decision: "APPROVED",
        proposalRevision: 1,
        approvedAuthorityDigest: "a.iso.1"
    });

    let pauseTx = null;
    const txPaused = new Promise(r => { pauseTx = r; });
    let resumeTx = null;
    const txResumed = new Promise(r => { resumeTx = r; });

    const origTx = database.transaction.bind(database);
    database.transaction = function (work) {
        return origTx(async (tx) => {
            const res = await work(tx);
            pauseTx();
            await txResumed;
            return res;
        });
    };

    let readFinished = false;
    let readResult = null;

    (async () => {
        await txPaused;
        setTimeout(async () => {
            readResult = await store.getCapability("cap.uncommitted");
            readFinished = true;
        }, 0);
    })();

    const grantPromise = store.issueRootGrantAtomic({
        capabilityId: "cap.uncommitted",
        status: "ACTIVE",
        generation: 0,
        payload: { subject: "s.iso", maxExecutions: 5 },
        ratificationId: "rat.iso.1",
        expectProposalDigest: "d.iso.1",
        expectProposalRevision: 1,
        expectApprovedAuthorityDigest: "a.iso.1",
        events: []
    });

    await txPaused;
    await new Promise(r => setTimeout(r, 60));

    // While transaction is in-flight, read MUST NOT have completed
    assert.strictEqual(readFinished, false, "read must remain queued behind active tx");

    resumeTx();
    await grantPromise;

    // After commit, queued read completes and observes committed state
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(readFinished, true, "read must complete after commit");
    assert.strictEqual(readResult?.status, "ACTIVE");

    await database.close();
});

// -----------------------------------------------------------------------------
// 2. Authority rollback does not expose temporary state
// -----------------------------------------------------------------------------
test("HC Migration: Authority rollback does not expose temporary state to concurrent readers", async () => {
    const file = tmpFile("isolation-rollback");
    const { database, store } = await openAuthorityStore(file);

    let pauseTx = null;
    const txPaused = new Promise(r => { pauseTx = r; });
    let resumeTx = null;
    const txResumed = new Promise(r => { resumeTx = r; });

    const origTx = database.transaction.bind(database);
    database.transaction = function (work) {
        return origTx(async (tx) => {
            await tx.run(
                "INSERT INTO authority_capabilities (capability_id,status,subject,generation,payload) VALUES (?,?,?,?,?)",
                ["cap.rolledback", "ACTIVE", "s.rb", 0, JSON.stringify({ subject: "s.rb" })]
            );
            pauseTx();
            await txResumed;
            throw new Error("INTENTIONAL_ROLLBACK");
        });
    };

    let readFinished = false;
    let readResult = null;

    (async () => {
        await txPaused;
        setTimeout(async () => {
            readResult = await store.getCapability("cap.rolledback");
            readFinished = true;
        }, 0);
    })();

    const txPromise = database.transaction(() => {}).catch(e => e.message);

    await txPaused;
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(readFinished, false, "read must not see uncommitted temporary state");

    resumeTx();
    await txPromise;

    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(readFinished, true, "read must finish after rollback");
    assert.strictEqual(readResult, null, "read must observe null after rollback");

    await database.close();
});

// -----------------------------------------------------------------------------
// 3. Unrelated write cannot join HC transaction & unrelated ACK cannot be rolled back
// -----------------------------------------------------------------------------
test("HC Migration: unrelated write cannot join HC tx and unrelated ACK is never lost on HC rollback", async () => {
    const file = tmpFile("unrelated-isolation");
    const { database, store } = await openAuthorityStore(file);

    let pauseTx = null;
    const txPaused = new Promise(r => { pauseTx = r; });
    let resumeTx = null;
    const txResumed = new Promise(r => { resumeTx = r; });

    const origTx = database.transaction.bind(database);
    database.transaction = function (work) {
        return origTx(async (tx) => {
            await tx.run(
                "INSERT INTO authority_capabilities (capability_id,status,subject,generation,payload) VALUES (?,?,?,?,?)",
                ["cap.hc.ephemeral", "ACTIVE", "s.hc", 0, JSON.stringify({ subject: "s.hc" })]
            );
            pauseTx();
            await txResumed;
            throw new Error("HC_POLICY_ROLLBACK");
        });
    };

    let unrelatedWriteFinished = false;

    (async () => {
        await txPaused;
        setTimeout(async () => {
            await store.upsertCapability("cap.unrelated", "ACTIVE", 0, { subject: "s.unrelated" });
            unrelatedWriteFinished = true;
        }, 0);
    })();

    const hcTxPromise = database.transaction(() => {}).catch(e => e.message);

    await txPaused;
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(unrelatedWriteFinished, false, "unrelated write must wait outside HC tx");

    resumeTx();
    await hcTxPromise;

    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(unrelatedWriteFinished, true, "unrelated write must complete successfully");

    await database.close();

    // Verify persistence across close/reopen
    const reopened = await openAuthorityStore(file);
    const hcCap = await reopened.store.getCapability("cap.hc.ephemeral");
    const unrelCap = await reopened.store.getCapability("cap.unrelated");
    await reopened.database.close();

    assert.strictEqual(hcCap, null, "HC rolled-back state must not exist");
    assert.ok(unrelCap, "unrelated acknowledged write must survive HC rollback");
    assert.strictEqual(unrelCap.status, "ACTIVE");
});

// -----------------------------------------------------------------------------
// 4. Migrated Authority success
// -----------------------------------------------------------------------------
test("HC Migration: migrated Authority success commits and persists across restart", async () => {
    const file = tmpFile("auth-success");
    const { database, store } = await openAuthorityStore(file);

    await store.upsertRatification({
        ratificationId: "rat.succ.1",
        proposalDigest: "d.succ.1",
        decision: "APPROVED",
        proposalRevision: 1,
        approvedAuthorityDigest: "a.succ.1"
    });

    const res = await store.issueRootGrantAtomic({
        capabilityId: "cap.succ.1",
        status: "ACTIVE",
        generation: 0,
        payload: { subject: "s.succ", maxExecutions: 3 },
        ratificationId: "rat.succ.1",
        expectProposalDigest: "d.succ.1",
        expectProposalRevision: 1,
        expectApprovedAuthorityDigest: "a.succ.1",
        events: [{
            eventId: "ev.succ.1",
            type: "GRANT_ISSUED",
            capabilityId: "cap.succ.1",
            actor: "owner",
            at: new Date().toISOString(),
            payload: {}
        }]
    });

    assert.strictEqual(res.ok, true);
    await database.close();

    const reopened = await openAuthorityStore(file);
    const cap = await reopened.store.getCapability("cap.succ.1");
    assert.ok(cap);
    assert.strictEqual(cap.status, "ACTIVE");
    assert.strictEqual(cap.payload.maxExecutions, 3);
    const rat = await reopened.store.getRatification("rat.succ.1");
    assert.ok(rat.consumedAt, "ratification consumedAt must be persisted");
    await reopened.database.close();
});

// -----------------------------------------------------------------------------
// 5. Migrated Authority denial
// -----------------------------------------------------------------------------
test("HC Migration: migrated Authority denial rolls back cleanly and leaves no side effects", async () => {
    const file = tmpFile("auth-deny");
    const { database, store } = await openAuthorityStore(file);

    // Call grant without seed ratification -> CAP_RATIFICATION_REQUIRED
    const res = await store.issueRootGrantAtomic({
        capabilityId: "cap.denied.1",
        status: "ACTIVE",
        generation: 0,
        payload: { subject: "s.deny", maxExecutions: 3 },
        ratificationId: "rat.missing",
        expectProposalDigest: "d.x",
        expectProposalRevision: 1,
        expectApprovedAuthorityDigest: "a.x",
        events: []
    });

    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.reasonCode, "CAP_RATIFICATION_REQUIRED");

    // Ensure store is usable for subsequent operations
    await store.upsertCapability("cap.fresh", "ACTIVE", 0, { subject: "s.fresh" });
    await database.close();

    const reopened = await openAuthorityStore(file);
    assert.strictEqual(await reopened.store.getCapability("cap.denied.1"), null);
    assert.ok(await reopened.store.getCapability("cap.fresh"));
    await reopened.database.close();
});

// -----------------------------------------------------------------------------
// 6. F3 rollback failure remains closed (poison truth preserved)
// -----------------------------------------------------------------------------
test("HC Migration: F3 rollback failure poisons the instance and fails closed", async () => {
    const file = tmpFile("f3-fail-closed");
    const { database, store } = await openAuthorityStore(file);

    const origRun = database.db.run.bind(database.db);
    let rollbackFailed = false;
    database.db.run = function (sql, params, cb) {
        if (typeof params === "function") { cb = params; params = []; }
        if (String(sql).trim().toUpperCase() === "ROLLBACK") {
            rollbackFailed = true;
            const err = new Error("SQLITE_IOERR injected ROLLBACK");
            if (cb) process.nextTick(() => cb.call(this, err));
            return this;
        }
        return origRun(sql, params, cb);
    };

    await assert.rejects(
        store.issueRootGrantAtomic({
            capabilityId: "cap.f3",
            status: "ACTIVE",
            generation: 0,
            payload: { subject: "s.f3", maxExecutions: 3 },
            ratificationId: "no-such-rat",
            expectProposalDigest: "d.x",
            expectProposalRevision: 1,
            expectApprovedAuthorityDigest: "a.x"
        }),
        { code: "AUTHORITY_TX_ROLLBACK_FAILED" }
    );

    assert.strictEqual(rollbackFailed, true, "injected rollback failure must occur");
    // Verify instance is poisoned and refuses further writes
    await assert.rejects(
        store.upsertCapability("cap.after_poison", "ACTIVE", 0, { subject: "s" }),
        { code: "AUTHORITY_TX_POISONED" }
    );

    await database.close();
});

// -----------------------------------------------------------------------------
// 7. Replay Ledger uncommitted state isolation
// -----------------------------------------------------------------------------
test("HC Migration: Replay Ledger uncommitted state is isolated from concurrent lookups", async () => {
    const file = tmpFile("replay-iso");
    const L = createCanonicalReplayLedger({ file });

    let pauseTx = null;
    const txPaused = new Promise(r => { pauseTx = r; });
    let resumeTx = null;
    const txResumed = new Promise(r => { resumeTx = r; });

    const origTx = L._database.transaction.bind(L._database);
    L._database.transaction = function (work) {
        return origTx(async (tx) => {
            const res = await work(tx);
            pauseTx();
            await txResumed;
            return res;
        });
    };

    let lookupFinished = false;
    let lookupResult = null;

    (async () => {
        await txPaused;
        setTimeout(async () => {
            lookupResult = await L.lookup("digest.iso.replay");
            lookupFinished = true;
        }, 0);
    })();

    const reservePromise = L.reserve(binding("digest.iso.replay"));

    await txPaused;
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(lookupFinished, false, "replay lookup must be queued behind active reserve tx");

    resumeTx();
    const res = await reservePromise;
    assert.strictEqual(res.reserved, true);

    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(lookupFinished, true, "replay lookup completes after tx commits");
    assert.strictEqual(lookupResult?.state, "RESERVED");
});

// -----------------------------------------------------------------------------
// 8. Replay atomic failure & rollback
// -----------------------------------------------------------------------------
test("HC Migration: Replay atomic failure rolls back without partial state", async () => {
    const file = tmpFile("replay-atomic-fail");
    const L = createCanonicalReplayLedger({ file });

    await L.reserve(binding("digest.valid"));

    // Attempt reservation with binding mismatch -> rolls back cleanly
    await assert.rejects(
        L.reserve({ ...binding("digest.valid"), principal: "mismatch.attacker" }),
        /REPLAY_LEDGER_BINDING_MISMATCH/
    );

    // Instance remains usable
    const res = await L.reserve(binding("digest.valid2"));
    assert.strictEqual(res.reserved, true);

    const L2 = createCanonicalReplayLedger({ file });
    const prior = await L2.lookup("digest.valid");
    assert.strictEqual(prior?.principal, "principal.test");
    assert.strictEqual(prior?.state, "RESERVED");
});

// -----------------------------------------------------------------------------
// 9. F6 rollback failure remains closed (poison truth preserved)
// -----------------------------------------------------------------------------
test("HC Migration: F6 rollback failure poisons the replay ledger", async () => {
    const file = tmpFile("f6-fail-closed");
    const L = createCanonicalReplayLedger({ file });

    await L.reserve(binding("digest.initial"));

    const origRun = sqlite3.Database.prototype.run;
    sqlite3.Database.prototype.run = function (sql, params, cb) {
        if (String(sql).trim().toUpperCase() === "ROLLBACK") {
            const err = new Error("SQLITE_IOERR injected ROLLBACK");
            process.nextTick(() => cb && cb.call(this, err));
            return this;
        }
        return origRun.call(this, sql, params, cb);
    };

    try {
        await assert.rejects(
            L.reserve({ ...binding("digest.initial"), principal: "bad" }),
            { code: "REPLAY_TX_ROLLBACK_FAILED" }
        );

        // Instance is poisoned
        await assert.rejects(
            L.lookup("digest.initial"),
            { code: "REPLAY_TX_POISONED" }
        );
    } finally {
        sqlite3.Database.prototype.run = origRun;
    }

    // Fresh instance is safe and unaffected
    const L2 = createCanonicalReplayLedger({ file });
    const item = await L2.lookup("digest.initial");
    assert.strictEqual(item?.state, "RESERVED");
});

// -----------------------------------------------------------------------------
// 10. Raw lifecycle removed from HC production owners
// -----------------------------------------------------------------------------
test("HC Migration: zero raw transaction lifecycle SQL in HC production source", () => {
    const storePath = path.resolve(__dirname, "../../src/authority/store.js");
    const replayPath = path.resolve(__dirname, "../../src/manager/internal/canonicalReplayLedger.js");

    function countRawTxCalls(filePath) {
        const content = fs.readFileSync(filePath, "utf8");
        const lines = content.split("\n");
        let count = 0;
        const rawSqlRegex = /(?:["'`]\s*(?:BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b)/i;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            // Skip comments
            if (line.startsWith("//") || line.startsWith("*") || line.startsWith("/*")) continue;
            if (rawSqlRegex.test(line)) {
                count++;
            }
        }
        return count;
    }

    const storeRawCalls = countRawTxCalls(storePath);
    const replayRawCalls = countRawTxCalls(replayPath);

    assert.strictEqual(storeRawCalls, 0, `store.js must have 0 raw tx calls, found ${storeRawCalls}`);
    assert.strictEqual(replayRawCalls, 0, `canonicalReplayLedger.js must have 0 raw tx calls, found ${replayRawCalls}`);
});

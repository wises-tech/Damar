"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAuthorityStore } = require("../../src/authority/store");
const { createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");
const { createCanonicalReplayLedger } = require("../../src/manager/internal/canonicalReplayLedger");

const CODES = Database.CODES;

let counter = 0;
function tmpDb(name = "tx-r3") {
    counter += 1;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-tx-r3-"));
    return path.join(dir, `${counter}-${name}.db`);
}

async function openDb(filePath) {
    const db = new Database(filePath);
    await migrate(db);
    return db;
}

test("1. HC Foreign Capture Closure (>=100 attempts)", async () => {
    const file = tmpDb("hc-foreign-capture");
    const db = await openDb(file);
    const store = createSqliteAuthorityStore(db);

    let foreignBeginFalseAccepts = 0;
    let hcCaptureAckLosses = 0;
    let hcDirtyMembership = 0;

    for (let i = 0; i < 100; i++) {
        const capId = `cap_test_${i}`;
        let beginAccepted = false;
        try {
            await db.run("BEGIN IMMEDIATE");
            beginAccepted = true;
        } catch (err) {
            assert.strictEqual(err.code, CODES.TX_CONTROL);
        }
        if (beginAccepted) {
            foreignBeginFalseAccepts += 1;
        }

        // HC write completes normally and durably
        await store.upsertCapability(capId, "ACTIVE", 0, {
            subject: "subj_1",
            resource: "res_x",
            action: "read"
        });

        // Foreign ROLLBACK must also be rejected
        let rollbackAccepted = false;
        try {
            await db.run("ROLLBACK");
            rollbackAccepted = true;
        } catch (err) {
            assert.strictEqual(err.code, CODES.TX_CONTROL);
        }
        if (rollbackAccepted) {
            hcDirtyMembership += 1;
        }
    }

    await db.close();

    // Verify after reopen that all 100 capabilities persist durably
    const verifyDb = await openDb(file);
    const verifyStore = createSqliteAuthorityStore(verifyDb);
    for (let i = 0; i < 100; i++) {
        const cap = await verifyStore.getCapability(`cap_test_${i}`);
        if (!cap) {
            hcCaptureAckLosses += 1;
        }
    }
    await verifyDb.close();

    assert.strictEqual(foreignBeginFalseAccepts, 0, "FOREIGN_BEGIN_FALSE_ACCEPTS must be 0");
    assert.strictEqual(hcCaptureAckLosses, 0, "HC_CAPTURE_ACK_LOSSES_AFTER must be 0");
    assert.strictEqual(hcDirtyMembership, 0, "HC_CAPTURE_DIRTY_MEMBERSHIP_AFTER must be 0");
});

test("2. Generic Foreign Capture Closure (>=100 iterations)", async () => {
    const file = tmpDb("generic-foreign-capture");
    const db = await openDb(file);

    let foreignBeginFalseAccepts = 0;
    let ackLosses = 0;

    for (let i = 0; i < 100; i++) {
        const key = `key_${i}`;
        try {
            await db.run("BEGIN IMMEDIATE");
            foreignBeginFalseAccepts += 1;
        } catch (err) {
            assert.strictEqual(err.code, CODES.TX_CONTROL);
        }

        await db.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", [key, `val_${i}`]);

        try {
            await db.run("ROLLBACK");
            foreignBeginFalseAccepts += 1;
        } catch (err) {
            assert.strictEqual(err.code, CODES.TX_CONTROL);
        }
    }

    await db.close();

    const verifyDb = await openDb(file);
    for (let i = 0; i < 100; i++) {
        const row = await verifyDb.get("SELECT value FROM acc_kv WHERE key = ?", [`key_${i}`]);
        if (!row || row.value !== `val_${i}`) {
            ackLosses += 1;
        }
    }
    await verifyDb.close();

    assert.strictEqual(foreignBeginFalseAccepts, 0, "GLOBAL_LIFECYCLE_FALSE_ACCEPTS must be 0");
    assert.strictEqual(ackLosses, 0, "GLOBAL_ACK_LOSSES_AFTER must be 0");
});

test("3. SAVEPOINT and RELEASE Escape Hatch Matrix", async () => {
    const file = tmpDb("savepoint-matrix");
    const db = await openDb(file);

    const forbiddenStatements = [
        "SAVEPOINT sp1",
        "savepoint sp2",
        "RELEASE sp1",
        "release savepoint sp2",
        "ROLLBACK TO sp1",
        "rollback to savepoint sp2"
    ];

    const methods = ["run", "exec", "execRaw", "get", "all"];

    for (const sql of forbiddenStatements) {
        for (const m of methods) {
            let accepted = false;
            try {
                await db[m](sql);
                accepted = true;
            } catch (err) {
                assert.strictEqual(err.code, CODES.TX_CONTROL, `Expected TX_CONTROL for ${m}("${sql}"), got ${err.code}`);
            }
            assert.strictEqual(accepted, false, `Public ${m} must reject ${sql}`);
        }
    }

    // Inside canonical transaction facade, SAVEPOINT / RELEASE must also be rejected
    await db.transaction(async tx => {
        for (const sql of forbiddenStatements) {
            for (const m of ["run", "exec", "get", "all"]) {
                let accepted = false;
                try {
                    await tx[m](sql);
                    accepted = true;
                } catch (err) {
                    assert.strictEqual(err.code, CODES.TX_CONTROL, `Expected TX_CONTROL for tx.${m}("${sql}")`);
                }
                assert.strictEqual(accepted, false, `tx.${m} must reject ${sql}`);
            }
        }
    });

    await db.close();
});

test("4. Multi-statement Smuggling Matrix & Zero Partial Execution", async () => {
    const file = tmpDb("smuggling-matrix");
    const db = await openDb(file);

    const smugglingAttempts = [
        "SELECT 1; BEGIN IMMEDIATE",
        "SELECT '--'; COMMIT",
        "SELECT 'x;'; ROLLBACK",
        "/* comment */ BEGIN",
        "-- comment\nBEGIN",
        "BEGIN; SELECT 1",
        "SELECT 1; SAVEPOINT x",
        "SELECT 1; RELEASE x"
    ];

    for (const sql of smugglingAttempts) {
        let accepted = false;
        try {
            await db.exec(sql);
            accepted = true;
        } catch (err) {
            assert.ok(
                err.code === CODES.TX_CONTROL || err.code === CODES.MULTI_STATEMENT || err.code === CODES.MALFORMED_SQL,
                `Expected rejection code for smuggling, got ${err.code}`
            );
        }
        assert.strictEqual(accepted, false, `exec("${sql}") must be rejected`);
    }

    // Test zero partial execution:
    // If a multi-statement query contains an INSERT followed by BEGIN, the INSERT MUST NOT run.
    let partialAccepted = false;
    try {
        await db.exec("INSERT INTO acc_kv (key, value) VALUES ('smuggle_test', '1'); BEGIN IMMEDIATE;");
        partialAccepted = true;
    } catch (err) {
        assert.strictEqual(err.code, CODES.TX_CONTROL);
    }
    assert.strictEqual(partialAccepted, false);

    const row = await db.get("SELECT value FROM acc_kv WHERE key = 'smuggle_test'");
    assert.strictEqual(row, null, "PARTIAL_EXECUTION_BEFORE_REJECTION must be 0: prefix statement must not execute");

    await db.close();
});

test("5. Harmless Lexical SQL Permitted (Zero False Rejects)", async () => {
    const file = tmpDb("harmless-lexical");
    const db = await openDb(file);

    const harmless = [
        "SELECT 'BEGIN' as val",
        "SELECT 'COMMIT' as val",
        "SELECT '-- ROLLBACK' as val",
        "SELECT \"BEGIN\" as val",
        "SELECT 1 as val -- BEGIN"
    ];

    for (const sql of harmless) {
        const res = await db.get(sql);
        assert.ok(res, `Harmless lexical query must execute: ${sql}`);
    }

    await db.close();
});

test("6. Malformed SQL Fails Closed", async () => {
    const file = tmpDb("malformed-sql");
    const db = await openDb(file);

    const malformed = [
        "SELECT 'unterminated quote",
        "/* unterminated comment BEGIN",
        "SELECT 1; /* unclosed comment",
        "SELECT 'abc; BEGIN"
    ];

    for (const sql of malformed) {
        let accepted = false;
        try {
            await db.exec(sql);
            accepted = true;
        } catch (err) {
            assert.ok(
                err.code === CODES.MALFORMED_SQL || err.code === CODES.TX_CONTROL || /syntax|unclosed/i.test(err.message),
                `Malformed SQL must fail closed: ${sql}`
            );
        }
        assert.strictEqual(accepted, false, `Malformed SQL must not execute: ${sql}`);
    }

    await db.close();
});

test("7. Internal Lifecycle Token Non-Forgeability", async () => {
    const file1 = tmpDb("nonforge-1");
    const file2 = tmpDb("nonforge-2");
    const db1 = await openDb(file1);
    const db2 = await openDb(file2);

    await db1.transaction(async tx1 => {
        assert.throws(() => tx1.toJSON(), { code: CODES.EXPIRED });

        const mimicToken = { [Symbol.for("Database.internalLifecycle")]: true };
        const symbols = Object.getOwnPropertySymbols(Object.getPrototypeOf(tx1));
        for (const sym of symbols) {
            if (sym.description?.includes("BEGIN") || sym.description?.includes("COMMIT") || sym.description?.includes("ROLLBACK")) {
                await assert.rejects(
                    async () => tx1[sym](mimicToken, db1),
                    err => err.code === CODES.TX_CONTROL
                );
                await assert.rejects(
                    async () => tx1[sym](JSON.parse(JSON.stringify(mimicToken)), db1),
                    err => err.code === CODES.TX_CONTROL
                );
                await assert.rejects(
                    async () => tx1[sym](mimicToken, db2),
                    err => err.code === CODES.TX_CONTROL
                );
            }
        }
    });

    await db1.close();
    await db2.close();
});

test("8. Nested Canonical Transaction Fails Fast (Explicit Policy)", async () => {
    const file = tmpDb("nested-tx");
    const db = await openDb(file);

    await db.transaction(async tx => {
        await tx.run("INSERT INTO acc_kv (key, value) VALUES ('nested_root', '1')");

        await assert.rejects(
            async () => {
                await db.transaction(async innerTx => {
                    await innerTx.run("INSERT INTO acc_kv (key, value) VALUES ('nested_inner', '1')");
                });
            },
            err => err.code === CODES.REENTRANT
        );
    });

    const innerRow = await db.get("SELECT value FROM acc_kv WHERE key = 'nested_inner'");
    assert.strictEqual(innerRow, null, "Inner nested transaction must not have executed");

    await db.close();
});

test("9. Replay Ledger and HC Transaction Isolation Under Concurrency", async () => {
    const file = tmpDb("isolation-concurrency");
    const db = await openDb(file);
    const store = createSqliteAuthorityStore(db);
    const ledger = createCanonicalReplayLedger({ file });

    for (let i = 0; i < 20; i++) {
        const actionId = `act_${i}`;
        const key = `key_${i}`;

        const txPromise = db.transaction(async tx => {
            await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", [key, "uncommitted"]);
            await new Promise(r => setTimeout(r, 10));
            await tx.run("UPDATE acc_kv SET value = ? WHERE key = ?", ["committed", key]);
        });

        const readPromise = db.get("SELECT value FROM acc_kv WHERE key = ?", [key]);
        const [, row] = await Promise.all([txPromise, readPromise]);
        assert.strictEqual(row?.value, "committed");

        await store.upsertCapability(`cap_iso_${i}`, "ACTIVE", 0, { subject: "s_iso", resource: "res" });
        const cap = await store.getCapability(`cap_iso_${i}`);
        assert.strictEqual(cap.status, "ACTIVE");

        const res = await ledger.reserve({
            digest: `digest_${i}`,
            capabilityId: `cap_iso_${i}`,
            operation: "op",
            principal: "p",
            scope: null,
            authorityGeneration: 1,
            driverId: "d"
        });
        assert.strictEqual(res.reserved, true);
    }

    await db.close();
    await ledger._database.close();
});

test("10. Memory Backend Parity", async () => {
    // 1. In-memory Database instance
    const memDb = await openDb(":memory:");

    const lifecycleSql = [
        "BEGIN IMMEDIATE",
        "COMMIT",
        "ROLLBACK",
        "SAVEPOINT sp1",
        "RELEASE sp1",
        "ROLLBACK TO sp1"
    ];

    for (const sql of lifecycleSql) {
        let accepted = false;
        try {
            await memDb.run(sql);
            accepted = true;
        } catch (err) {
            assert.strictEqual(err.code, CODES.TX_CONTROL, `In-memory Database must reject ${sql} with TX_CONTROL`);
        }
        assert.strictEqual(accepted, false, `In-memory Database must not accept ${sql}`);
    }

    // Canonical transaction on in-memory Database works
    await memDb.transaction(async tx => {
        await tx.run("INSERT INTO acc_kv (key, value) VALUES ('mem_key_1', 'val_1')");
    });
    const row1 = await memDb.get("SELECT value FROM acc_kv WHERE key = 'mem_key_1'");
    assert.strictEqual(row1?.value, "val_1");

    // Rollback works on in-memory Database
    await assert.rejects(
        async () => {
            await memDb.transaction(async tx => {
                await tx.run("INSERT INTO acc_kv (key, value) VALUES ('mem_key_2', 'val_2')");
                throw new Error("force rollback");
            });
        },
        /force rollback/
    );
    const row2 = await memDb.get("SELECT value FROM acc_kv WHERE key = 'mem_key_2'");
    assert.strictEqual(row2, null);

    await memDb.close();

    // 2. Memory AccStore parity
    const memAcc = createMemoryAccStore({ spanDeadlineMs: 50 });
    await memAcc.transact(async tx => {
        await tx.putKv("k1", "v1");
    });
    assert.strictEqual(await memAcc.getKv("k1"), "v1");

    await assert.rejects(
        async () => {
            await memAcc.transact(async tx => {
                await tx.putKv("k2", "v2");
                throw new Error("rollback memAcc");
            });
        },
        /rollback memAcc/
    );
    assert.strictEqual(await memAcc.getKv("k2"), null);
});

test("11. Child Process Durability Probe", async () => {
    const file = tmpDb("child-durability");

    // 1. Committed tx in child persists
    const child1Script = `
        const Database = require("./src/memory/db/Database");
        const migrate = require("./src/memory/db/migrate");
        (async () => {
            const db = new Database(${JSON.stringify(file)});
            await migrate(db);
            await db.transaction(async tx => {
                await tx.run("INSERT INTO acc_kv (key, value) VALUES ('child_commit', 'persists')");
            });
            await db.close();
            process.exit(0);
        })();
    `;
    const res1 = spawnSync(process.execPath, ["-e", child1Script], { cwd: process.cwd() });
    assert.strictEqual(res1.status, 0);

    const check1Db = await openDb(file);
    const row1 = await check1Db.get("SELECT value FROM acc_kv WHERE key = 'child_commit'");
    assert.strictEqual(row1?.value, "persists");

    // 2. Foreign BEGIN attempt in child rejected
    const child2Script = `
        const Database = require("./src/memory/db/Database");
        const migrate = require("./src/memory/db/migrate");
        (async () => {
            const db = new Database(${JSON.stringify(file)});
            await migrate(db);
            try {
                await db.run("BEGIN IMMEDIATE");
                process.exit(1); // should not accept
            } catch (err) {
                if (err.code === "TX_CONTROL_NOT_ALLOWED") {
                    process.exit(0); // rejected properly
                }
                process.exit(2);
            }
        })();
    `;
    const res2 = spawnSync(process.execPath, ["-e", child2Script], { cwd: process.cwd() });
    assert.strictEqual(res2.status, 0, "Child process foreign BEGIN must be rejected with TX_CONTROL_NOT_ALLOWED");

    await check1Db.close();
});

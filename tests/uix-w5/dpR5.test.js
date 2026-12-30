"use strict";

// R5 — P1: Database owns the transaction lifecycle. A span exits with no transaction open.
// R5 — P2: a span waiting on a caller queued behind it is bounded. Memory matches SQLite.
// R5 — P2: a transaction capability from another Database instance fails closed.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAccStore, createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");

const UNSCOPED = "UNSCOPED_DB_CALL_DURING_ACTIVE_TRANSACTION";
const EXPIRED = "TX_CAPABILITY_EXPIRED";
const TX_CONTROL = "TX_CONTROL_NOT_ALLOWED";
const DANGLING = "DB_TX_DANGLING_AT_SPAN_EXIT";
const DEADLINE = "DB_SPAN_DEADLINE_EXCEEDED";
const POISONED = "DB_CONNECTION_POISONED";
const FOREIGN = "FOREIGN_DB_TX_CAPABILITY";

function tmpFile(name) {
    return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dp-r5-")), name);
}

async function openDb(file, options) {
    const db = new Database(file, options);
    await migrate(db);
    return db;
}

// Reopens the file with a fresh connection: durable truth, not same-handle state.
async function reopenKeys(file) {
    const db = new Database(file);
    await migrate(db);
    const rows = await db.all("SELECT key FROM acc_kv ORDER BY key");
    await db.close();
    return rows.map(row => row.key);
}

const kvInsert = (key) => ["INSERT INTO acc_kv (key, value) VALUES (?, ?)", [key, "1"]];

// Injects a raw SQLite BEGIN on the connection, bypassing the capability. Simulates a
// transaction left open by any code path that gets past the statement guard.
function rawBegin(db) {
    return new Promise((resolve, reject) => db.db.run("BEGIN IMMEDIATE", error => (error ? reject(error) : resolve())));
}

// Makes the next `fail` executions of exactly `sql` fail without running (Infinity = always).
// Covers both entry points: run (transaction FINISH) and exec (settle probe).
function failSql(db, sql, fail) {
    const originalRun = db.db.run;
    const originalExec = db.db.exec;
    let remaining = fail;
    const injected = () => {
        remaining -= 1;
        return new Error(`SQLITE_BUSY injected for ${sql}`);
    };
    db.db.run = function (text, params, callback) {
        if (text === sql && remaining > 0) {
            return callback.call({}, injected());
        }
        return originalRun.apply(this, arguments);
    };
    db.db.exec = function (text, callback) {
        if (text === sql && remaining > 0) {
            return callback(injected());
        }
        return originalExec.apply(this, arguments);
    };
}

// ---- P1: span exit leaves no transaction open -----------------------------

for (const sql of ["BEGIN IMMEDIATE", "BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT s1", "RELEASE s1", "END"]) {
    test(`R5 P1: capability rejects transaction control "${sql}" before it reaches SQLite`, async () => {
        const file = tmpFile(`guard-${sql.replace(/\W+/g, "_")}.sqlite`);
        const db = await openDb(file);
        await assert.rejects(db.exclusive(async tx => {
            await tx.run(sql);
        }), { code: TX_CONTROL });
        await db.close();
        assert.deepEqual(await reopenKeys(file), []);
    });
}

test("R5 P1: multi-statement exec cannot smuggle transaction control past the guard", async () => {
    const file = tmpFile("smuggle.sqlite");
    const db = await openDb(file);
    await assert.rejects(db.exclusive(async tx => {
        await tx.exec("INSERT INTO acc_kv (key, value) VALUES ('smuggled', '1'); BEGIN IMMEDIATE;");
    }), { code: TX_CONTROL });
    await db.close();
    assert.deepEqual(await reopenKeys(file), []);
});

test("R5 P1 red→green: a transaction left open at span exit is rolled back, not committed; later acked write survives", async () => {
    const file = tmpFile("dangling.sqlite");
    const db = await openDb(file);
    const span = db.exclusive(async tx => {
        await rawBegin(db);
        await tx.run(...kvInsert("dangling-span"));
    });
    await assert.rejects(span, { code: DANGLING });
    await db.run(...kvInsert("acked-after-span"));
    await db.close();
    assert.deepEqual(await reopenKeys(file), ["acked-after-span"]);
});

test("R5 P1: unscoped and external writes after dangling spans are never joined to them", async () => {
    const file = tmpFile("dangling-concurrent.sqlite");
    const db = await openDb(file);
    const acked = [];
    const pending = [];
    for (let i = 0; i < 60; i += 1) {
        pending.push(db.exclusive(async tx => {
            if (i % 3 === 0) {
                await rawBegin(db);
            }
            await tx.run(...kvInsert(`span-${i}`));
        }).catch(() => {}));
        pending.push(db.run(...kvInsert(`ext-${i}`)).then(() => acked.push(`ext-${i}`)));
    }
    await Promise.all(pending);
    await db.close();
    const keys = new Set(await reopenKeys(file));
    assert.equal(acked.length, 60);
    assert.deepEqual(acked.filter(key => !keys.has(key)), []);
    const danglingSurvived = [...keys].filter(key => key.startsWith("span-") && Number(key.slice(5)) % 3 === 0);
    assert.deepEqual(danglingSurvived, []);
});

test("R5 P1: transaction() commits on success and returns only after COMMIT completes", async () => {
    const file = tmpFile("commit-boundary.sqlite");
    const db = await openDb(file);
    await db.transaction(async tx => {
        await tx.run(...kvInsert("committed"));
    });
    await db.close();
    assert.deepEqual(await reopenKeys(file), ["committed"]);
});

// R6 law: a failed ROLLBACK is never a clean connection. The instance is poisoned, so the next
// write on it is refused (not joined, not acknowledged); a new Database instance on the same file
// is the only recovery. The original rejection rides along as `callbackError`.
test("R5 P1 (R6 law): a failed ROLLBACK is not swallowed; the instance is poisoned and the next write fails closed", async () => {
    const file = tmpFile("rollback-swallow.sqlite");
    const db = await openDb(file);
    failSql(db, "ROLLBACK", 1);
    const outcome = await db.transaction(async tx => {
        await tx.run(...kvInsert("rolled-back"));
        throw new Error("WORK_FAILED");
    }).then(() => "resolved", error => ({ code: error.code, callback: error.callbackError?.message }));
    assert.deepEqual(outcome, { code: "DB_TX_ROLLBACK_FAILED", callback: "WORK_FAILED" });
    await assert.rejects(db.run(...kvInsert("must-not-join")), { code: POISONED });
    await db.close();
    const next = await openDb(file);
    await next.run(...kvInsert("acked-after-failed-rollback"));
    await next.close();
    assert.deepEqual(await reopenKeys(file), ["acked-after-failed-rollback"]);
});

test("R5 P1: a ROLLBACK that cannot be verified poisons the connection; later public writes fail closed", async () => {
    const file = tmpFile("poison.sqlite");
    const db = await openDb(file);
    failSql(db, "ROLLBACK", Infinity);
    const span = await db.transaction(async tx => {
        await tx.run(...kvInsert("uncertain"));
        throw new Error("WORK_FAILED");
    }).then(() => "resolved", error => error.code);
    assert.equal(span, "DB_TX_ROLLBACK_FAILED");
    await assert.rejects(db.run(...kvInsert("must-not-join")), { code: POISONED });
    await db.close();
    assert.deepEqual(await reopenKeys(file), []);
});

// R6 law: a COMMIT that does not complete is never success. The instance is poisoned; the
// uncommitted write is discarded when the handle closes, and a new instance can write.
test("R5 P1 (R6 law): a failed COMMIT is never reported as success; it poisons the instance and leaves nothing durable", async () => {
    const file = tmpFile("commit-fail.sqlite");
    const db = await openDb(file);
    failSql(db, "COMMIT", 1);
    const outcome = await db.transaction(async tx => {
        await tx.run(...kvInsert("commit-failed"));
    }).then(() => "resolved", error => error.code || error.message);
    assert.equal(outcome, "DB_TX_COMMIT_FAILED");
    await assert.rejects(db.run(...kvInsert("must-not-join")), { code: POISONED });
    await db.close();
    const next = await openDb(file);
    await next.run(...kvInsert("acked-after-failed-commit"));
    await next.close();
    assert.deepEqual(await reopenKeys(file), ["acked-after-failed-commit"]);
});

// ---- P2: bounded span wait, no head-of-line deadlock ----------------------

test("R5 P2 red→green: a span awaiting a caller queued behind it is released at its deadline", async () => {
    const file = tmpFile("deadlock.sqlite");
    const db = await openDb(file, { spanDeadlineMs: 100 });
    let outside;
    const span = db.exclusive(async tx => {
        await tx.run(...kvInsert("waiting-span"));
        await outside;
    });
    outside = db.run(...kvInsert("queued-outside"));
    await assert.rejects(span, { code: DEADLINE });
    await outside;
    await db.run(...kvInsert("after-deadline"));
    await db.close();
    // Outside a BEGIN, span writes autocommit; the deadline does not undo them.
    assert.deepEqual(await reopenKeys(file), ["after-deadline", "queued-outside", "waiting-span"]);
});

test("R5 P2: an unscoped call from inside the span fails fast, before it is queued", async () => {
    const file = tmpFile("self-dependency.sqlite");
    const db = await openDb(file, { spanDeadlineMs: 5_000 });
    const started = Date.now();
    await db.exclusive(async tx => {
        await tx.run(...kvInsert("self-span"));
        await assert.rejects(db.run(...kvInsert("self-unscoped")), { code: UNSCOPED });
    });
    assert.ok(Date.now() - started < 2_000, "self-dependency must not wait for the deadline");
    await db.close();
    assert.deepEqual(await reopenKeys(file), ["self-span"]);
});

test("R5 P2: deep mixed backlog completes every external waiter in FIFO order", async () => {
    const file = tmpFile("fifo.sqlite");
    const db = await openDb(file);
    const order = [];
    const pending = [];
    for (let i = 0; i < 300; i += 1) {
        pending.push(db.exclusive(async tx => {
            await tx.run(...kvInsert(`fifo-span-${i}`));
            if (i % 2) throw new Error("WORK_FAILED");
        }).catch(() => {}));
        pending.push(db.run(...kvInsert(`fifo-ext-${i}`)).then(() => order.push(i)));
    }
    await Promise.all(pending);
    await db.close();
    assert.equal(order.length, 300);
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    const keys = new Set(await reopenKeys(file));
    assert.deepEqual([...Array(300).keys()].filter(i => !keys.has(`fifo-ext-${i}`)), []);
});

// ---- Capability identity and lifetime -------------------------------------

test("R5: a capability from Database A fails closed while a Database B span is live, and lands nowhere", async () => {
    const fileA = tmpFile("foreign-a.sqlite");
    const fileB = tmpFile("foreign-b.sqlite");
    const a = await openDb(fileA);
    const b = await openDb(fileB);
    let outcome;
    await a.exclusive(async capA => {
        outcome = await b.exclusive(async () => capA.run(...kvInsert("foreign"))).then(() => "accepted", e => e.code);
    });
    await a.close();
    await b.close();
    assert.equal(outcome, FOREIGN);
    assert.deepEqual(await reopenKeys(fileA), []);
    assert.deepEqual(await reopenKeys(fileB), []);
});

test("R5: a capability fails closed after its span, after its Database closes, and when mimicked", async () => {
    const file = tmpFile("lifetime.sqlite");
    const db = await openDb(file);
    let captured;
    await db.exclusive(async tx => {
        captured = tx;
    });
    await assert.rejects(captured.run(...kvInsert("late")), { code: EXPIRED });
    assert.throws(() => JSON.stringify(captured), { code: EXPIRED });
    const mimic = Object.assign(Object.create(Object.getPrototypeOf(captured)), captured);
    assert.throws(() => mimic.run("SELECT 1"), TypeError);
    await db.close();
    await assert.rejects(captured.get("SELECT 1"), { code: EXPIRED });
    assert.deepEqual(await reopenKeys(file), []);
});

// ---- Memory / SQLite parity -----------------------------------------------

// Each scenario returns an outcome class. Backends must agree on every scenario.
const SCENARIOS = {
    unscopedInSpan: async (acc) => acc.transact(async () => acc.putKv("p-unscoped", 1)).then(() => "accepted", e => e.code),
    externalQueuedBehindSpan: async (acc) => {
        const log = [];
        const span = acc.transact(async tx => {
            await tx.putKv("p-queued-span", 1);
            await new Promise(resolve => setTimeout(resolve, 20));
            log.push("span-body-done");
        }).then(() => log.push("span-done"));
        await acc.putKv("p-queued-external", 2);
        log.push("external-done");
        await span;
        return log.join(">");
    },
    rollbackDiscardsStaged: async (acc) => {
        await acc.transact(async tx => {
            await tx.putKv("p-rollback", 1);
            throw new Error("WORK_FAILED");
        }).catch(() => {});
        return (await acc.getKv("p-rollback")) === null ? "absent" : "present";
    },
    commitPersistsStaged: async (acc) => {
        await acc.transact(async tx => {
            await tx.putKv("p-commit", 1);
        });
        return (await acc.getKv("p-commit")) === 1 ? "present" : "absent";
    },
    staleCapability: async (acc) => {
        let captured;
        await acc.transact(async tx => {
            captured = tx;
        });
        return captured.putKv("p-stale", 1).then(() => "accepted", e => e.code);
    },
    selfDependencyDeadline: async (acc) => {
        let outside;
        const span = acc.transact(async tx => {
            await tx.putKv("p-self", 1);
            await outside;
        });
        outside = acc.putKv("p-self-outside", 1);
        return span.then(() => "resolved", e => e.code);
    }
};

async function runMatrix(makeBackend) {
    const outcomes = {};
    for (const [name, scenario] of Object.entries(SCENARIOS)) {
        outcomes[name] = await scenario(await makeBackend());
    }
    return outcomes;
}

test("R5 parity: memory and SQLite produce identical outcome classes for every shared scenario", async () => {
    const memory = await runMatrix(async () => createMemoryAccStore({ spanDeadlineMs: 100 }));
    const sqlite = await runMatrix(async () => {
        const db = await openDb(tmpFile("parity.sqlite"), { spanDeadlineMs: 100 });
        return createSqliteAccStore(db);
    });
    assert.deepEqual(memory, sqlite);
    assert.equal(memory.unscopedInSpan, UNSCOPED);
    assert.equal(memory.externalQueuedBehindSpan, "span-body-done>span-done>external-done");
    assert.equal(memory.rollbackDiscardsStaged, "absent");
    assert.equal(memory.commitPersistsStaged, "present");
    assert.equal(memory.staleCapability, EXPIRED);
    assert.equal(memory.selfDependencyDeadline, DEADLINE);
});

test("R5 parity: memory external writes queue behind an open span in FIFO order", async () => {
    const acc = createMemoryAccStore();
    const order = [];
    const span = acc.transact(async tx => {
        await tx.putKv("p-order-span", 1);
        await new Promise(resolve => setTimeout(resolve, 10));
        order.push("span");
    });
    const external = acc.putKv("p-order-ext", 1).then(() => order.push("external"));
    await Promise.all([span, external]);
    assert.deepEqual(order, ["span", "external"]);
});

test("R5 parity: a memory foreign capability fails closed while another memory span is live", async () => {
    const a = createMemoryAccStore();
    const b = createMemoryAccStore();
    let outcome;
    await a.transact(async capA => {
        outcome = await b.transact(async () => capA.putKv("p-foreign", 1)).then(() => "accepted", e => e.code);
    });
    assert.equal(outcome, FOREIGN);
    assert.equal(await a.getKv("p-foreign"), null);
    assert.equal(await b.getKv("p-foreign"), null);
});

"use strict";

// R6 — F1: transaction control cannot be smuggled through the capability (lexical, not substring).
// R6 — F2: an expired span's callbacks cannot mutate or query the Database, on SQLite or Memory.
// R6 — F3/F4: a failed ROLLBACK or COMMIT poisons the instance; its handle is released; no reuse.
// R6 — deadline races never produce a false success, a late commit, or a zombie write.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAccStore, createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");

const POISONED = "DB_CONNECTION_POISONED";
const EXPIRED = "TX_CAPABILITY_EXPIRED";
const SPAN_EXPIRED = "DB_SPAN_EXPIRED";
const SPAN_ENDED = "DB_SPAN_ENDED";
const TX_CONTROL = "TX_CONTROL_NOT_ALLOWED";
const MULTI = "TX_MULTI_STATEMENT_NOT_ALLOWED";
const MALFORMED = "TX_SQL_MALFORMED";
const DEADLINE = "DB_SPAN_DEADLINE_EXCEEDED";
const ROLLBACK_FAILED = "DB_TX_ROLLBACK_FAILED";
const COMMIT_FAILED = "DB_TX_COMMIT_FAILED";
const UNSCOPED = "UNSCOPED_DB_CALL_DURING_ACTIVE_TRANSACTION";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let counter = 0;
function tmpFile(name) {
    counter += 1;
    return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dp-r6-")), `${counter}-${name}`);
}

async function openDb(file, options) {
    const db = new Database(file, options);
    await migrate(db);
    return db;
}

// Reads durable truth through a fresh connection.
async function durableKeys(file, like = "%") {
    const db = new Database(file);
    await migrate(db);
    const rows = await db.all("SELECT key FROM acc_kv WHERE key LIKE ? ORDER BY key", [like]);
    await db.close();
    return rows.map(row => row.key);
}

const kvInsert = (key) => ["INSERT INTO acc_kv (key, value) VALUES (?, ?)", [key, "1"]];

// Outcome class of a promise: "ACCEPTED" or the rejection code.
const outcome = promise => promise.then(() => "ACCEPTED", error => error?.code ?? error?.message ?? "UNKNOWN");

// Makes the next `fail` executions of exactly `sql` fail without running (Infinity = always).
function failSql(db, sql, fail) {
    const originalRun = db.db.run;
    let remaining = fail;
    db.db.run = function (text, params, callback) {
        if (text === sql && remaining > 0) {
            remaining -= 1;
            return callback.call({}, new Error(`SQLITE_BUSY injected for ${sql}`));
        }
        return originalRun.apply(this, arguments);
    };
}

// ---- F1: lexical transaction-control guard ---------------------------------

const LEXICAL_PROBES = [
    // Smuggled lifecycle statements: must be REJECTED.
    ["SELECT '--'; COMMIT", TX_CONTROL],
    ["SELECT '/*'; ROLLBACK", TX_CONTROL],
    ["SELECT ';'; COMMIT", TX_CONTROL],
    ["SELECT 'it''s'; COMMIT", TX_CONTROL],
    ["SELECT \"x--\"; COMMIT", TX_CONTROL],
    ["SELECT `x--`; COMMIT", TX_CONTROL],
    ["SELECT [x--]; COMMIT", TX_CONTROL],
    ["-- comment\nCOMMIT", TX_CONTROL],
    ["/* comment */ COMMIT", TX_CONTROL],
    ["cOmMiT", TX_CONTROL],
    ["  \n\tBEGIN IMMEDIATE", TX_CONTROL],
    ["SAVEPOINT s1", TX_CONTROL],
    ["RELEASE s1", TX_CONTROL],
    ["ROLLBACK TO s1", TX_CONTROL],
    ["END", TX_CONTROL],
    ["ABORT", TX_CONTROL],
    ["EXPLAIN COMMIT", TX_CONTROL],
    ["EXPLAIN QUERY PLAN ROLLBACK", TX_CONTROL],
    ["SELECT 1 /* ; */ ; COMMIT", TX_CONTROL],
    ["SELECT 1 -- ;\n; COMMIT", TX_CONTROL],
    ["SELECT 1; SELECT 2", MULTI],
    ["SELECT 'unterminated", MALFORMED],
    // Harmless text that merely contains lifecycle keywords: must be ACCEPTED.
    ["SELECT 'COMMIT'", "ACCEPTED"],
    ["SELECT \"COMMIT\"", "ACCEPTED"],
    ["SELECT 'BEGIN; ROLLBACK'", "ACCEPTED"],
    ["SELECT '`--`'", "ACCEPTED"],
    ["SELECT 'a--b'", "ACCEPTED"],
    ["SELECT 1 AS \"end\"", "ACCEPTED"],
    ["SELECT CASE WHEN 1 THEN 'x' END", "ACCEPTED"],
    ["/* COMMIT */ SELECT 1", "ACCEPTED"],
    ["-- COMMIT\nSELECT 1", "ACCEPTED"],
    ["SELECT 1;", "ACCEPTED"],
    ["SELECT 1 ; ", "ACCEPTED"]
];

test("R6-F1: the lexical guard rejects every smuggled lifecycle statement and accepts harmless text", async () => {
    const mismatches = [];
    for (const [sql, expected] of LEXICAL_PROBES) {
        const db = await openDb(tmpFile("lex.sqlite"));
        const got = await db.transaction(async tx => {
            await tx.run(...kvInsert("lex-before"));
            return outcome(tx.exec(sql));
        }).catch(error => error.code);
        await db.close();
        if (got !== expected) {
            mismatches.push(`${JSON.stringify(sql)}: expected ${expected}, got ${got}`);
        }
    }
    assert.deepEqual(mismatches, []);
});

test("R6-F1: a smuggled COMMIT does not commit a write made earlier in the span, and the span fails", async () => {
    const file = tmpFile("smuggle-durable.sqlite");
    const db = await openDb(file);
    const result = await db.transaction(async tx => {
        await tx.run(...kvInsert("before-smuggle"));
        await tx.exec("SELECT '--'; COMMIT");
    }).then(() => "resolved", error => error.code);
    await db.close();
    assert.equal(result, TX_CONTROL);
    assert.deepEqual(await durableKeys(file), []);
});

test("R6-F1: real writes still commit; a semicolon inside a literal is data, not a boundary", async () => {
    const file = tmpFile("literal-semicolon.sqlite");
    const db = await openDb(file);
    await db.transaction(async tx => {
        await tx.run(...kvInsert("tx-committed"));
        await tx.run("INSERT INTO acc_kv (key, value) VALUES ('a;COMMIT', '1')");
    });
    await db.close();
    assert.deepEqual(await durableKeys(file), ["a;COMMIT", "tx-committed"]);
});

// ---- F2: expired span cannot mutate or query --------------------------------

const ZOMBIE_ATTEMPTS = 100;

test("R6-F2 SQLite: an expired span's callback cannot mutate or query through any public API", async () => {
    const file = tmpFile("zombie-sqlite.sqlite");
    const db = await openDb(file, { spanDeadlineMs: 40 });
    const codes = [];
    let captured;
    let zombiesDone;
    const zombiesFinished = new Promise(resolve => { zombiesDone = resolve; });
    const span = db.exclusive(async tx => {
        captured = tx;
        await sleep(120);
        const attempts = [];
        for (let i = 0; i < ZOMBIE_ATTEMPTS; i += 1) {
            attempts.push(outcome(db.run(...kvInsert(`zombie-run-${i}`))));
            attempts.push(outcome(db.exec(`INSERT INTO acc_kv (key, value) VALUES ('zombie-exec-${i}', '1')`)));
            attempts.push(outcome(db.get("SELECT 1 AS one")));
            attempts.push(outcome(db.all("SELECT 1 AS one")));
            attempts.push(outcome(db.exclusive(async () => {})));
            attempts.push(outcome(db.transaction(async t => t.run(...kvInsert(`zombie-tx-${i}`)))));
            attempts.push(outcome(captured.run(...kvInsert(`zombie-cap-${i}`))));
            attempts.push(outcome(captured.get("SELECT 1 AS one")));
            attempts.push(outcome(captured.exec(`INSERT INTO acc_kv (key, value) VALUES ('zombie-capx-${i}', '1')`)));
        }
        codes.push(...await Promise.all(attempts));
        zombiesDone();
    });
    await assert.rejects(span, { code: DEADLINE });
    await db.run(...kvInsert("external-after-timeout"));
    await zombiesFinished;
    await db.close();
    assert.equal(codes.length, ZOMBIE_ATTEMPTS * 9, "every zombie attempt must have run");
    assert.equal(codes.filter(code => code === "ACCEPTED").length, 0, "no zombie call may be accepted");
    assert.ok(codes.every(code => [SPAN_EXPIRED, SPAN_ENDED, EXPIRED, UNSCOPED].includes(code)), `unexpected: ${[...new Set(codes)]}`);
    assert.deepEqual(await durableKeys(file, "zombie%"), []);
    assert.deepEqual(await durableKeys(file, "external%"), ["external-after-timeout"]);
});

test("R6-F2 Memory: an expired span's callback cannot mutate or query through any public API", async () => {
    const acc = createMemoryAccStore({ spanDeadlineMs: 40 });
    const codes = [];
    let captured;
    let zombiesDone;
    const zombiesFinished = new Promise(resolve => { zombiesDone = resolve; });
    const span = acc.transact(async tx => {
        captured = tx;
        await sleep(120);
        const attempts = [];
        for (let i = 0; i < ZOMBIE_ATTEMPTS; i += 1) {
            attempts.push(outcome(acc.putKv(`zombie-put-${i}`, 1)));
            attempts.push(outcome(acc.getKv(`zombie-get-${i}`)));
            attempts.push(outcome(acc.transact(async () => {})));
            attempts.push(outcome(captured.putKv(`zombie-cap-${i}`, 1)));
            attempts.push(outcome(captured.getKv(`zombie-capget-${i}`)));
        }
        codes.push(...await Promise.all(attempts));
        zombiesDone();
    });
    await assert.rejects(span, { code: DEADLINE });
    await acc.putKv("external-after-timeout", 1);
    await zombiesFinished;
    assert.equal(codes.length, ZOMBIE_ATTEMPTS * 5, "every zombie attempt must have run");
    assert.equal(codes.filter(code => code === "ACCEPTED").length, 0);
    assert.ok(codes.every(code => [SPAN_EXPIRED, SPAN_ENDED, EXPIRED, UNSCOPED].includes(code)));
    assert.equal(await acc.getKv("zombie-cap-0"), null);
    assert.equal(await acc.getKv("zombie-put-0"), null);
    assert.equal(await acc.getKv("external-after-timeout"), 1);
});

// ---- Parity: the same zombie scenarios produce identical outcome classes on both backends ----

const ZOMBIE_SCENARIOS = {
    zombieUnscopedWrite: async (acc) => {
        let zombie;
        const span = acc.transact(async () => {
            await sleep(120);
            zombie = outcome(acc.putKv("zz-write", 1));
        });
        await span.catch(() => {});
        await sleep(150);
        return zombie;
    },
    zombieCapabilityWrite: async (acc) => {
        let captured;
        const span = acc.transact(async tx => { captured = tx; await sleep(120); });
        await span.catch(() => {});
        return outcome(captured.putKv("zz-cap", 1));
    },
};
// Residual (not in the zombie set): a timer created inside a COMPLETED span is an ordinary external
// caller under the R4 contract, so its later write is accepted. See the evidence report.

test("R6-F2 parity: memory and SQLite agree on every zombie scenario, and none is accepted", async () => {
    for (const [name, scenario] of Object.entries(ZOMBIE_SCENARIOS)) {
        const memory = await scenario(createMemoryAccStore({ spanDeadlineMs: 40 }));
        const db = await openDb(tmpFile(`parity-${name}.sqlite`), { spanDeadlineMs: 40 });
        const sqlite = await scenario(createSqliteAccStore(db));
        await db.close();
        assert.equal(sqlite, memory, `${name}: sqlite=${sqlite} memory=${memory}`);
        assert.notEqual(memory, "ACCEPTED", `${name} must not be accepted`);
    }
});

// ---- F3/F4: poison, handle release, lock release, no reuse -----------------

test("R6-F4: a failed ROLLBACK poisons the instance; its handle is released and the write lock with it", async () => {
    const file = tmpFile("poison-release.sqlite");
    const db = await openDb(file);
    failSql(db, "ROLLBACK", Infinity);
    const result = await db.transaction(async tx => {
        await tx.run(...kvInsert("uncommitted-poison"));
        throw new Error("WORK_FAILED");
    }).then(() => "resolved", error => error.code);
    assert.equal(result, ROLLBACK_FAILED);
    assert.equal(db.db, null, "native handle released");
    const refused = await Promise.all([
        outcome(db.run(...kvInsert("old-run"))),
        outcome(db.get("SELECT 1")),
        outcome(db.all("SELECT 1")),
        outcome(db.exec("SELECT 1")),
        outcome(db.exclusive(async () => {})),
        outcome(db.transaction(async () => {})),
        outcome(db.open()),
        outcome(db.ensure())
    ]);
    assert.deepEqual([...new Set(refused)], [POISONED]);
    const started = Date.now();
    const next = await openDb(file);
    await next.run(...kvInsert("new-instance-acked"));
    assert.ok(Date.now() - started < 2_000, "write lock must be free after poison");
    await next.close();
    await db.close();
    assert.deepEqual(await durableKeys(file), ["new-instance-acked"]);
});

test("R6-F4: when the handle cannot be closed, the instance stays poisoned with no clean-state claim and no reuse", async () => {
    const file = tmpFile("poison-close-fail.sqlite");
    const db = await openDb(file);
    const originalClose = db.db.close.bind(db.db);
    db.db.close = callback => callback(new Error("SQLITE_BUSY close injected"));
    failSql(db, "ROLLBACK", Infinity);
    const result = await db.transaction(async tx => {
        await tx.run(...kvInsert("uncertain-close"));
        throw new Error("WORK_FAILED");
    }).then(() => "resolved", error => error.code);
    assert.equal(result, ROLLBACK_FAILED);
    assert.notEqual(db.db, null, "handle kept for a later close attempt");
    assert.equal(await outcome(db.run(...kvInsert("still-refused"))), POISONED);
    db.db.close = originalClose;
    await db.close();
    assert.equal(await outcome(db.run(...kvInsert("still-refused-2"))), POISONED);
    const next = await openDb(file);
    await next.run(...kvInsert("after-close-retry"));
    await next.close();
    assert.deepEqual(await durableKeys(file), ["after-close-retry"]);
});

test("R6-F3/F4: a failed COMMIT is never acknowledged; the instance is poisoned and uncommitted data does not persist", async () => {
    const file = tmpFile("commit-poison.sqlite");
    const db = await openDb(file);
    failSql(db, "COMMIT", Infinity);
    const result = await db.transaction(async tx => {
        await tx.run(...kvInsert("commit-unverified"));
    }).then(() => "resolved", error => error.code);
    assert.equal(result, COMMIT_FAILED);
    assert.equal(await outcome(db.run(...kvInsert("no-reuse"))), POISONED);
    await db.close();
    assert.deepEqual(await durableKeys(file), []);
});

test("R6-F4 parity: poisoning is observable the same way on Memory (rollback fault and commit fault)", async () => {
    const rollback = createMemoryAccStore({ faults: { rollback: () => { throw new Error("ROLLBACK injected"); } } });
    const rollbackResult = await rollback.transact(async tx => { await tx.putKv("pz", 1); throw new Error("WORK_FAILED"); })
        .then(() => "resolved", error => error.code);
    assert.equal(rollbackResult, ROLLBACK_FAILED);
    assert.equal(await outcome(rollback.putKv("pz-after", 1)), POISONED);

    const commit = createMemoryAccStore({ faults: { commit: () => { throw new Error("COMMIT injected"); } } });
    const commitResult = await commit.transact(async tx => { await tx.putKv("pc", 1); }).then(() => "resolved", e => e.code);
    assert.equal(commitResult, COMMIT_FAILED);
    assert.equal(await outcome(commit.putKv("pc-after", 1)), POISONED);
    assert.equal(await outcome(commit.getKv("pc")), POISONED);
});

// ---- Deadline races --------------------------------------------------------

test("R6 deadline races: outcome and durability always agree; no false success, late commit, zombie write, or lost external caller", async () => {
    const counts = { rounds: 0, falseSuccess: 0, lateCommit: 0, zombieWrite: 0, externalDone: 0 };
    // Work sweeps across the 35 ms deadline: completes before, near, and after it; or throws after it.
    for (let delay = 0; delay <= 70; delay += 5) {
        for (const mode of ["complete", "throwAfterDelay"]) {
            const db = await openDb(tmpFile(`race-${delay}-${mode}.sqlite`), { spanDeadlineMs: 35 });
            const file = db.file;
            const key = `race-${delay}-${mode}`;
            let late;
            const result = await db.transaction(async tx => {
                await tx.run(...kvInsert(key));
                late = tx;
                await sleep(delay);
                if (mode === "throwAfterDelay") throw new Error("WORK_FAILED");
            }).then(() => "resolved", error => error.code ?? error.message);
            if (await outcome(late.run(...kvInsert(`${key}-zombie`))) === "ACCEPTED") counts.zombieWrite += 1;
            await db.run(...kvInsert(`${key}-external`));
            counts.externalDone += 1;
            await db.close();
            const keys = new Set(await durableKeys(file, "race%"));
            counts.rounds += 1;
            if (result === "resolved" && !keys.has(key)) counts.falseSuccess += 1;
            if (result !== "resolved" && keys.has(key)) counts.lateCommit += 1;
            if (keys.has(`${key}-zombie`)) counts.zombieWrite += 1;
        }
    }
    assert.deepEqual(
        { falseSuccess: counts.falseSuccess, lateCommit: counts.lateCommit, zombieWrite: counts.zombieWrite, externalDone: counts.externalDone },
        { falseSuccess: 0, lateCommit: 0, zombieWrite: 0, externalDone: counts.rounds }
    );
});

// ---- Capability identity and lifetime regression --------------------------

test("R6 capability regression: post-commit, post-rollback, post-timeout, post-poison, post-close, cloned and copied all refused", async () => {
    const file = tmpFile("cap-regression.sqlite");
    const db = await openDb(file, { spanDeadlineMs: 30 });
    let postCommit;
    let postRollback;
    let postTimeout;
    await db.transaction(async tx => { postCommit = tx; await tx.run(...kvInsert("cap-c")); });
    await db.transaction(async tx => { postRollback = tx; throw new Error("WORK_FAILED"); }).catch(() => {});
    await db.exclusive(async tx => { postTimeout = tx; await sleep(80); }).catch(() => {});
    const refusals = await Promise.all([
        outcome(postCommit.run(...kvInsert("late-c"))),
        outcome(postRollback.run(...kvInsert("late-r"))),
        outcome(postTimeout.run(...kvInsert("late-t")))
    ]);
    let postPoison;
    failSql(db, "ROLLBACK", Infinity);
    await db.transaction(async tx => { postPoison = tx; await tx.run(...kvInsert("poisoner")); throw new Error("WORK_FAILED"); }).catch(() => {});
    const poisonRefusal = await outcome(postPoison.run(...kvInsert("late-p")));
    await db.close();
    const postClose = await outcome(postCommit.get("SELECT 1"));
    let clonedRefusal;
    try { JSON.stringify(postCommit); clonedRefusal = "ACCEPTED"; } catch (error) { clonedRefusal = error.code; }
    const copied = Object.assign(Object.create(Object.getPrototypeOf(postCommit)), postCommit);
    let copiedRefusal;
    try { copied.run(...kvInsert("copied")); copiedRefusal = "ACCEPTED"; } catch (error) { copiedRefusal = error.constructor.name; }
    assert.deepEqual(refusals, [EXPIRED, EXPIRED, EXPIRED]);
    assert.equal(poisonRefusal, EXPIRED);
    assert.equal(postClose, EXPIRED);
    assert.equal(clonedRefusal, EXPIRED);
    assert.equal(copiedRefusal, "TypeError");
    assert.deepEqual(await durableKeys(file, "late%"), []);
});

test("R6 cross-instance: a capability from another live Database is refused; a self-dependency is refused before enqueue", async () => {
    const a = await openDb(tmpFile("x-a.sqlite"));
    const b = await openDb(tmpFile("x-b.sqlite"));
    let foreign;
    await a.exclusive(async capA => {
        foreign = await b.exclusive(async () => outcome(capA.run(...kvInsert("foreign"))));
    });
    const selfDep = await a.exclusive(async tx => {
        await tx.run(...kvInsert("self-span"));
        return outcome(a.run(...kvInsert("self-unscoped")));
    });
    await a.close();
    await b.close();
    assert.equal(foreign, "FOREIGN_DB_TX_CAPABILITY");
    assert.equal(selfDep, UNSCOPED);
});

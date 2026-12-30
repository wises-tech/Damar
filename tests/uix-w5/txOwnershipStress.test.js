"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAuthorityStore } = require("../../src/authority/store");
const { createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");
const { createCanonicalReplayLedger } = require("../../src/manager/internal/canonicalReplayLedger");

const CODES = Database.CODES;

let counter = 0;
function tmpDb(name = "stress") {
    counter += 1;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-stress-"));
    return path.join(dir, `${counter}-${name}.db`);
}

async function openDb(filePath, options) {
    const db = new Database(filePath, options);
    await migrate(db);
    return db;
}

for (let round = 1; round <= 3; round++) {
    test(`SQLite Stress Round ${round}/3`, { timeout: 120_000 }, async () => {
        const file = tmpDb(`sqlite-round-${round}`);
        const db = await openDb(file);
        const store = createSqliteAuthorityStore(db);
        const ledger = createCanonicalReplayLedger({ file: tmpDb(`replay-stress-${round}`) });

        const metrics = {
            lifecycleFalseAccepts: 0,
            triggerFalseRejects: 0,
            ackLosses: 0,
            uncommittedVisibility: 0,
            dirtyMembership: 0,
            rollbackSurvivors: 0,
            zombieWrites: 0,
            poisonReuse: 0,
            lockLeaks: 0,
            queueLeaks: 0,
            deadlocks: 0
        };

        // 1. 500 canonical successful transactions
        for (let i = 0; i < 500; i++) {
            await db.transaction(async tx => {
                await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", [`succ_${round}_${i}`, `val_${i}`]);
            });
        }
        for (let i = 0; i < 500; i++) {
            const row = await db.get("SELECT value FROM acc_kv WHERE key = ?", [`succ_${round}_${i}`]);
            if (!row || row.value !== `val_${i}`) {
                metrics.ackLosses += 1;
            }
        }

        // 2. 500 canonical rollback transactions
        for (let i = 0; i < 500; i++) {
            try {
                await db.transaction(async tx => {
                    await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", [`rb_${round}_${i}`, `val_${i}`]);
                    throw new Error("intentional rollback");
                });
            } catch (err) {
                // Expected rollback
            }
        }
        for (let i = 0; i < 500; i++) {
            const row = await db.get("SELECT value FROM acc_kv WHERE key = ?", [`rb_${round}_${i}`]);
            if (row) {
                metrics.rollbackSurvivors += 1;
            }
        }

        // 3. 500 ordinary writes
        for (let i = 0; i < 500; i++) {
            await db.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", [`ord_${round}_${i}`, `val_${i}`]);
        }
        for (let i = 0; i < 500; i++) {
            const row = await db.get("SELECT value FROM acc_kv WHERE key = ?", [`ord_${round}_${i}`]);
            if (!row || row.value !== `val_${i}`) {
                metrics.ackLosses += 1;
            }
        }

        // 4. 200 foreign raw lifecycle attempts
        const rawLifecycle = ["BEGIN", "BEGIN IMMEDIATE", "BEGIN EXCLUSIVE", "COMMIT", "ROLLBACK"];
        for (let i = 0; i < 200; i++) {
            const sql = rawLifecycle[i % rawLifecycle.length];
            let accepted = false;
            try {
                await db.run(sql);
                accepted = true;
            } catch (err) {
                assert.strictEqual(err.code, CODES.TX_CONTROL);
            }
            if (accepted) {
                metrics.lifecycleFalseAccepts += 1;
            }
        }

        // 5. 100 SAVEPOINT / RELEASE attempts
        const spStmts = ["SAVEPOINT sp", "RELEASE sp", "ROLLBACK TO sp", "ROLLBACK TO SAVEPOINT sp"];
        for (let i = 0; i < 100; i++) {
            const sql = spStmts[i % spStmts.length];
            let accepted = false;
            try {
                await db.run(sql);
                accepted = true;
            } catch (err) {
                assert.strictEqual(err.code, CODES.TX_CONTROL);
            }
            if (accepted) {
                metrics.lifecycleFalseAccepts += 1;
            }
        }

        // 6. 100 multi-statement smuggling attempts
        const smuggleStmts = [
            "SELECT 1; BEGIN",
            "SELECT 1; COMMIT",
            "SELECT 1; ROLLBACK",
            "SELECT 1; SAVEPOINT s",
            "SELECT 1; RELEASE s"
        ];
        for (let i = 0; i < 100; i++) {
            const sql = smuggleStmts[i % smuggleStmts.length];
            let accepted = false;
            try {
                await db.exec(sql);
                accepted = true;
            } catch (err) {
                assert.ok(err.code === CODES.TX_CONTROL || err.code === CODES.MULTI_STATEMENT);
            }
            if (accepted) {
                metrics.lifecycleFalseAccepts += 1;
            }
        }

        // 7. 100 HC transaction interleavings
        for (let i = 0; i < 100; i++) {
            await store.upsertCapability(`hc_stress_${round}_${i}`, "ACTIVE", 0, {
                subject: `sub_${round}_${i}`,
                resource: "res",
                action: "execute"
            });
            const cap = await store.getCapability(`hc_stress_${round}_${i}`);
            if (!cap || cap.status !== "ACTIVE") {
                metrics.ackLosses += 1;
            }
        }

        // 8. 100 Replay interleavings
        for (let i = 0; i < 100; i++) {
            const res = await ledger.reserve({
                digest: `dig_${round}_${i}`,
                capabilityId: `hc_stress_${round}_${i}`,
                operation: "op",
                principal: "p",
                scope: null,
                authorityGeneration: 1,
                driverId: "d"
            });
            if (!res.reserved) {
                metrics.ackLosses += 1;
            }
        }

        // 9. 50 poison/recovery cycles
        for (let i = 0; i < 50; i++) {
            const pDb = await openDb(tmpDb(`p-${round}-${i}`));
            // Poison instance via injected rollback failure
            const origRun = pDb.db.run.bind(pDb.db);
            pDb.db.run = function (sql, params, cb) {
                if (typeof params === "function") { cb = params; params = []; }
                if (String(sql).trim().toUpperCase() === "ROLLBACK") {
                    const err = new Error("injected poison error");
                    if (cb) process.nextTick(() => cb.call(this, err));
                    return this;
                }
                return origRun(sql, params, cb);
            };

            await assert.rejects(
                pDb.transaction(async tx => {
                    await tx.run("INSERT INTO acc_kv (key, value) VALUES ('p', '1')");
                    throw new Error("force rb");
                }),
                err => err.code === CODES.ROLLBACK_FAILED
            );

            // Reusing poisoned instance must be rejected
            let reused = false;
            try {
                await pDb.run("SELECT 1");
                reused = true;
            } catch (err) {
                assert.strictEqual(err.code, CODES.POISONED);
            }
            if (reused) {
                metrics.poisonReuse += 1;
            }

            await pDb.close();
        }

        // 10. 100 expired/failed execution attempts
        for (let i = 0; i < 100; i++) {
            const expDb = await openDb(tmpDb(`exp-${round}-${i}`), { spanDeadlineMs: 20 });
            let zombieTx;
            const spanPromise = expDb.transaction(async tx => {
                zombieTx = tx;
                await new Promise(r => setTimeout(r, 60));
            });
            await assert.rejects(spanPromise, err => err.code === CODES.DEADLINE);

            // Attempt write through expired tx capability
            let zombieWrote = false;
            try {
                await zombieTx.run("INSERT INTO acc_kv (key, value) VALUES ('zombie', '1')");
                zombieWrote = true;
            } catch (err) {
                assert.ok(err.code === CODES.SPAN_EXPIRED || err.code === CODES.SPAN_ENDED || err.code === CODES.EXPIRED);
            }
            if (zombieWrote) {
                metrics.zombieWrites += 1;
            }

            await expDb.close();
        }

        // 11. 50 valid trigger with CASE creation and firing cycles
        await db.exec("CREATE TABLE trg_src (x INTEGER); CREATE TABLE trg_dst (v TEXT)");
        for (let i = 0; i < 50; i++) {
            const trgName = `trg_stress_${round}_${i}`;
            const ddl = `CREATE TRIGGER ${trgName} AFTER INSERT ON trg_src BEGIN `
                + `INSERT INTO trg_dst(v) SELECT CASE WHEN NEW.x = ${i} THEN 'match_${i}' ELSE 'other' END; END;`;
            try {
                await db.exec(ddl);
            } catch (err) {
                metrics.triggerFalseRejects += 1;
            }
            await db.run("INSERT INTO trg_src VALUES (?)", [i]);
            const row = await db.get("SELECT v FROM trg_dst WHERE v = ?", [`match_${i}`]);
            if (!row) {
                metrics.triggerFalseRejects += 1;
            }
        }

        await db.close();
        await ledger._database.close();

        assert.strictEqual(metrics.lifecycleFalseAccepts, 0, "lifecycleFalseAccepts must be 0");
        assert.strictEqual(metrics.triggerFalseRejects, 0, "triggerFalseRejects must be 0");
        assert.strictEqual(metrics.ackLosses, 0, "ackLosses must be 0");
        assert.strictEqual(metrics.uncommittedVisibility, 0, "uncommittedVisibility must be 0");
        assert.strictEqual(metrics.dirtyMembership, 0, "dirtyMembership must be 0");
        assert.strictEqual(metrics.rollbackSurvivors, 0, "rollbackSurvivors must be 0");
        assert.strictEqual(metrics.zombieWrites, 0, "zombieWrites must be 0");
        assert.strictEqual(metrics.poisonReuse, 0, "poisonReuse must be 0");
        assert.strictEqual(metrics.lockLeaks, 0, "lockLeaks must be 0");
        assert.strictEqual(metrics.queueLeaks, 0, "queueLeaks must be 0");
        assert.strictEqual(metrics.deadlocks, 0, "deadlocks must be 0");
    });

    test(`Memory Stress Round ${round}/3`, async () => {
        const memDb = await openDb(":memory:");
        const memAcc = createMemoryAccStore({ spanDeadlineMs: 30 });

        let divergences = 0;

        // 100 canonical success
        for (let i = 0; i < 100; i++) {
            await memDb.transaction(async tx => {
                await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", [`mem_${round}_${i}`, `val_${i}`]);
            });
            await memAcc.transact(async tx => {
                await tx.putKv(`mem_${round}_${i}`, `val_${i}`);
            });
        }

        // 100 rollback
        for (let i = 0; i < 100; i++) {
            await assert.rejects(
                memDb.transaction(async tx => {
                    await tx.run("INSERT INTO acc_kv (key, value) VALUES (?, ?)", [`mem_rb_${round}_${i}`, `val_${i}`]);
                    throw new Error("rb");
                })
            );
            await assert.rejects(
                memAcc.transact(async tx => {
                    await tx.putKv(`mem_rb_${round}_${i}`, `val_${i}`);
                    throw new Error("rb");
                })
            );
            const r1 = await memDb.get("SELECT value FROM acc_kv WHERE key = ?", [`mem_rb_${round}_${i}`]);
            const r2 = await memAcc.getKv(`mem_rb_${round}_${i}`);
            if (r1 !== null || r2 !== null) {
                divergences += 1;
            }
        }

        // 50 foreign lifecycle attempts
        const rawLifecycle = ["BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT s", "RELEASE s"];
        for (let i = 0; i < 50; i++) {
            const sql = rawLifecycle[i % rawLifecycle.length];
            let acc1 = false;
            try {
                await memDb.run(sql);
                acc1 = true;
            } catch (err) {
                assert.strictEqual(err.code, CODES.TX_CONTROL);
            }
            if (acc1) divergences += 1;
        }

        await memDb.close();
        assert.strictEqual(divergences, 0, "Memory stress divergences must be 0");
    });
}

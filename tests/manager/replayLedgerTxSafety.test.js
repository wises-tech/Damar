const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sqlite3 = require("sqlite3");

const { createCanonicalReplayLedger } = require("../../src/manager/internal/canonicalReplayLedger");

/**
 * F6 (R5 audit): canonicalReplayLedger swallowed a failed ROLLBACK at the
 * reserve/transition catch sites. Same root as authority F3: the write
 * transaction stayed open and the instance kept serving reads and writes.
 *
 * Fault injection patches sqlite3.Database.prototype.run for this process
 * only. An injected ROLLBACK never executes, so the open transaction is real.
 */

function installFault() {
    const orig = sqlite3.Database.prototype.run;
    const fault = { commit: false, rollback: false, handles: new Set(), injected: [] };
    sqlite3.Database.prototype.run = function (sql, params, cb) {
        fault.handles.add(this);
        const s = String(sql).trim().toUpperCase();
        if ((s === "COMMIT" && fault.commit) || (s === "ROLLBACK" && fault.rollback)) {
            fault.injected.push(s);
            const e = new Error(`SQLITE_IOERR injected ${s}`);
            process.nextTick(() => cb && cb.call(this, e));
            return this;
        }
        return orig.call(this, sql, params, cb);
    };
    fault.restore = () => { sqlite3.Database.prototype.run = orig; };
    return fault;
}

/** Release the poisoned handle the way process exit would (discards open tx). */
function releaseHandles(fault) {
    return Promise.all([...fault.handles].map(h => new Promise(resolve => h.close(() => resolve()))));
}

function binding(digest) {
    return { digest, capabilityId: "cap", operation: "op", principal: "p",
             scope: null, authorityGeneration: 1, driverId: "drv" };
}

function tmpFile(name) {
    return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "replay-txsafety-")), `${name}.sqlite`);
}

test("F6 control: normal reserve and transition commit and survive reopen", async () => {
    const file = tmpFile("control");
    const L = createCanonicalReplayLedger({ file });
    assert.deepEqual(await L.reserve(binding("A")), { reserved: true });
    assert.equal(await L.transition("A", "INVOKING", binding("A")), true);
    assert.deepEqual(await L.reserve(binding("A")).then(r => r.reserved), false);
    const L2 = createCanonicalReplayLedger({ file });
    assert.equal((await L2.lookup("A")).state, "INVOKING");
});

test("F6 RED: failed ROLLBACK is not swallowed; caller gets the rollback failure", async () => {
    const file = tmpFile("rb");
    const L = createCanonicalReplayLedger({ file });
    await L.reserve(binding("A"));
    const fault = installFault();
    try {
        fault.rollback = true;
        await assert.rejects(L.reserve({ ...binding("A"), principal: "mismatch" }), { code: "REPLAY_TX_ROLLBACK_FAILED" });
    } finally {
        fault.rollback = false;
        fault.restore();
        await releaseHandles(fault);
    }
});

test("F6 RED: uncommitted reservation is never reported as truth after a failed rollback", async () => {
    const file = tmpFile("truth");
    const L = createCanonicalReplayLedger({ file });
    await L.reserve(binding("A"));
    const fault = installFault();
    try {
        fault.rollback = true;
        await L.reserve({ ...binding("A"), principal: "mismatch" }).catch(() => {});
        fault.rollback = false;
        await assert.rejects(L.lookup("B"), { code: "REPLAY_TX_POISONED" });
        await assert.rejects(L.reserve(binding("C")), { code: "REPLAY_TX_POISONED" });
        await assert.rejects(L.transition("A", "INVOKING", binding("A")), { code: "REPLAY_TX_POISONED" });
    } finally {
        fault.restore();
        await releaseHandles(fault);
    }

    const L2 = createCanonicalReplayLedger({ file });
    assert.equal(await L2.lookup("B"), null);
    assert.equal((await L2.lookup("A")).state, "RESERVED");
    assert.deepEqual(await L2.reserve(binding("B")), { reserved: true });
});

test("F6 control: failed COMMIT is never acknowledged; instance is poisoned and uncommitted state is absent", async () => {
    const file = tmpFile("commit-only");
    const L = createCanonicalReplayLedger({ file });
    const fault = installFault();
    try {
        fault.commit = true;
        await assert.rejects(L.reserve(binding("X")), { code: "REPLAY_TX_POISONED" });
        fault.commit = false;
        await assert.rejects(L.reserve(binding("Y")), { code: "REPLAY_TX_POISONED" });
    } finally {
        fault.restore();
        await releaseHandles(fault);
    }

    const L2 = createCanonicalReplayLedger({ file });
    assert.equal(await L2.lookup("X"), null);
    assert.deepEqual(await L2.reserve(binding("Y")), { reserved: true });
});

test("F6 control: prior-digest path (explicit ROLLBACK) keeps the instance usable", async () => {
    const file = tmpFile("prior");
    const L = createCanonicalReplayLedger({ file });
    await L.reserve(binding("A"));
    assert.deepEqual((await L.reserve(binding("A"))).reserved, false);
    assert.deepEqual(await L.reserve(binding("B")), { reserved: true });
    await assert.rejects(L.reserve({ ...binding("A"), principal: "other" }),
        /REPLAY_LEDGER_BINDING_MISMATCH/);
    assert.deepEqual(await L.reserve(binding("C")), { reserved: true });
});

test("F6 concurrency: parallel reservations serialize with no poison and no lost reservation", async () => {
    const file = tmpFile("concurrent");
    const L = createCanonicalReplayLedger({ file });
    const digests = Array.from({ length: 12 }, (_, i) => `D${i}`);
    const results = await Promise.all(digests.map(d => L.reserve(binding(d))));
    assert.ok(results.every(r => r.reserved === true));
    const L2 = createCanonicalReplayLedger({ file });
    for (const d of digests) assert.equal((await L2.lookup(d)).state, "RESERVED");
});

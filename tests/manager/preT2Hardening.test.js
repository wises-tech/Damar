"use strict";

/**
 * PRE-T2 HARDENING — P3-1 and P3-2.
 *
 * P3-1: the identity snapshot crash barrier is INJECTED test code. No
 * production module reads an environment variable, a request field, or any
 * other untrusted input to decide whether to pause inside the write driver,
 * so a misconfigured environment cannot turn the production write path into
 * a fault-injection surface.
 *
 * P3-2: a failed Database.open() invalidates the instance — the incomplete
 * native handle is closed and the cached open promise is cleared — so
 * initialization failure can never publish an apparently usable database.
 * Bounded retry and fail-loud behaviour are preserved.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const Database = require("../../src/memory/db/Database");
const { createIdentityCapabilityRuntime } = require("../../src/manager/internal/identityCapabilities");
const { identityCapabilityRuntime } = require("../helpers/identityCapabilityFixture");

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "pre-t2-hardening-"));
}

function snapshotPayload(revision) {
    return JSON.stringify({ version: 1, snapshotRevision: revision, devices: [], transactions: [] });
}

test("P3-1: environment variables cannot activate a crash barrier in the production runtime", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "identity.json");
    const hookDir = path.join(dir, "hooks");
    fs.mkdirSync(hookDir);
    const previousDir = process.env.DAMAR_IDENTITY_TEST_HOOK_DIR;
    const previousPoint = process.env.DAMAR_IDENTITY_TEST_HOOK_POINT;
    process.env.DAMAR_IDENTITY_TEST_HOOK_DIR = hookDir;
    process.env.DAMAR_IDENTITY_TEST_HOOK_POINT = "after-lock";
    try {
        // Production default: a runtime created without an injected barrier.
        const runtime = identityCapabilityRuntime();
        const result = await runtime.execute({
            operation: "save",
            parameters: { filePath: file, payload: snapshotPayload(0) }
        });
        assert.equal(result.outcome, "EXECUTED_VERIFIED", "a set environment must not stall or fault the write driver");
        assert.deepEqual(fs.readdirSync(hookDir), [], "no barrier rendezvous file may be created");
    } finally {
        if (previousDir === undefined) delete process.env.DAMAR_IDENTITY_TEST_HOOK_DIR;
        else process.env.DAMAR_IDENTITY_TEST_HOOK_DIR = previousDir;
        if (previousPoint === undefined) delete process.env.DAMAR_IDENTITY_TEST_HOOK_POINT;
        else process.env.DAMAR_IDENTITY_TEST_HOOK_POINT = previousPoint;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("P3-1: an explicitly injected barrier still fires at every write checkpoint", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "identity.json");
    const hits = [];
    const runtime = identityCapabilityRuntime({ barrier: async (point) => { hits.push(point); } });
    const result = await runtime.execute({
        operation: "save",
        parameters: { filePath: file, payload: snapshotPayload(0) }
    });
    assert.equal(result.outcome, "EXECUTED_VERIFIED");
    assert.deepEqual(hits, ["after-lock", "after-tmp", "after-fsync", "after-rename"],
        "reproducible crash testing is preserved by injection");
    fs.rmSync(dir, { recursive: true, force: true });
});

test("P3-1: a non-function barrier is refused at construction", () => {
    assert.throws(() => createIdentityCapabilityRuntime({ barrier: "after-lock" }), TypeError);
    assert.throws(() => createIdentityCapabilityRuntime({ barrier: 1 }), TypeError);
});

test("P3-2: a failed open invalidates the instance instead of publishing a handle", async () => {
    const dir = tmpDir();
    // The path is an existing DIRECTORY, so sqlite3 cannot open a database
    // file there: initialization fails for real.
    const db = new Database(dir);
    await assert.rejects(() => db.open(), "a failed initialization must fail loud");
    assert.equal(db.db, null, "the incomplete native handle must be closed and dropped");
    assert.equal(db.ready, null, "the failed attempt must not stay cached as the answer");
    assert.equal(db.isClosed, false, "a failed init is invalidated and retryable, not closed");
    await assert.rejects(() => db.run("SELECT 1"), "public work must fail loudly, never use a degraded handle");
    assert.equal(db.db, null);
    fs.rmSync(dir, { recursive: true, force: true });
});

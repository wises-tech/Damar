"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const sqlite3 = require("sqlite3");

const worker = path.join(__dirname, "../helpers/identityProcessWorker.js");
const root = () => fs.mkdtempSync(path.join(os.tmpdir(), "damar-identity-process-"));
const paths = (dir) => ({ file: path.join(dir, "identity.json"), replayRoot: path.join(dir, "replay"), anchorRoot: path.join(dir, "anchor") });

function start(config, env = {}) {
    let resolveDone, rejectDone;
    const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
    const child = spawn(process.execPath, [worker, JSON.stringify(config)], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
        let out = "", err = "";
        child.stdout.on("data", (data) => out += data);
        child.stderr.on("data", (data) => err += data);
        child.on("error", rejectDone);
        child.on("close", (code) => {
            if (code !== 0) return rejectDone(new Error(`worker exit ${code}: ${err}`));
            try { resolveDone(JSON.parse(out)); } catch { rejectDone(new Error(`worker invalid JSON: ${out}; ${err}`)); }
        });
    return { child, done };
}

function run(config, env) {
    return start(config, env).done;
}

async function ready(file) {
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(file)) {
        if (Date.now() > deadline) throw new Error("worker did not reach barrier");
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

test("P01/P02/P03: OS-process revision-zero writers yield one commit and stale rejection", async () => {
    const dir = root(), p = paths(dir);
    const readyB = path.join(dir, "ready-b"), goB = path.join(dir, "go-b");
    const stale = run({ ...p, base: "fresh", mutation: "register", stableKey: "stale-b", ready: readyB, go: goB });
    await ready(readyB);
    const first = await run({ ...p, base: "fresh", mutation: "register", stableKey: "first-a" });
    assert.equal(first.ok, true);
    fs.writeFileSync(goB, "go");
    const second = await stale;
    assert.deepEqual(second, { ok: false, error: { code: "PID_SNAPSHOT_CONFLICT", message: "snapshot identitas berubah sebelum commit; muat ulang state kanonik lalu coba lagi", retryable: true, causeCode: "PID_SNAPSHOT_STALE" } });
    const readback = await run({ ...p, mode: "read" });
    assert.equal(readback.ok, true);
    assert.equal(readback.value.snapshot.snapshotRevision, 1);
    assert.equal(readback.value.snapshot.devices.length, 1);
    assert.equal(readback.value.snapshot.devices[0].displayName, "first-a");
});

test("P04/P05/P06: OS-process registration cannot roll back a later revocation", async () => {
    const dir = root(), p = paths(dir);
    const seeded = await run({ ...p, base: "fresh", mutation: "pair", stableKey: "revoke-target" });
    assert.equal(seeded.ok, true);
    const deviceId = seeded.value.deviceId;
    const registrationReady = path.join(dir, "registration-ready"), registrationGo = path.join(dir, "registration-go");
    const staleRegistration = run({ ...p, base: "durable", mutation: "register", stableKey: "late-registration", ready: registrationReady, go: registrationGo });
    await ready(registrationReady);
    const revoked = await run({ ...p, base: "durable", mutation: "revoke", deviceId });
    assert.equal(revoked.ok, true);
    fs.writeFileSync(registrationGo, "go");
    const rejected = await staleRegistration;
    assert.equal(rejected.error.code, "PID_SNAPSHOT_CONFLICT");
    const fresh = await run({ ...p, mode: "read" });
    assert.equal(fresh.ok, true);
    assert.equal(fresh.value.snapshot.snapshotRevision, 2);
    assert.equal(fresh.value.snapshot.devices.find((device) => device.deviceId === deviceId).pairingState, "REVOKED");
});

test("P07: a live OS-managed lock fails closed without reclaiming it", async () => {
    const dir = root(), p = paths(dir), lock = `${p.file}.lock.sqlite`;
    const db = new sqlite3.Database(lock);
    await new Promise((resolve, reject) => db.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE", (error) => error ? reject(error) : resolve()));
    try {
        const result = await run({ ...p, base: "fresh", mutation: "register", stableKey: "busy" });
        assert.equal(result.error.code, "PID_SNAPSHOT_BUSY");
        assert.equal(fs.existsSync(lock), true);
        assert.equal(fs.existsSync(p.file), false);
    } finally {
        await new Promise((resolve) => db.exec("ROLLBACK", () => db.close(resolve)));
    }
});

test("P08: a completed request replay in a fresh OS process invokes the driver zero times", async () => {
    const dir = root(), p = paths(dir);
    const snapshot = { version: 1, snapshotRevision: 0, devices: [], transactions: [] };
    const first = await run({ ...p, mode: "replay", requestId: "process-replay", snapshot });
    assert.equal(first.value.result.outcome, "EXECUTED_VERIFIED");
    assert.equal(first.value.invocations, 1);
    const replay = await run({ ...p, mode: "replay", requestId: "process-replay", snapshot });
    assert.equal(replay.value.result.reason, "REPLAY");
    assert.equal(replay.value.invocations, 0);
});

test("P09/P10: legacy migration is one-time and a rejected stale write preserves bytes", async () => {
    const dir = root(), p = paths(dir);
    fs.writeFileSync(p.file, JSON.stringify({ version: 1, devices: [], transactions: [] }));
    const migrated = await run({ ...p, mode: "saveSnapshot", snapshot: { version: 1, devices: [], transactions: [] } });
    assert.equal(migrated.ok, true);
    assert.equal(migrated.value.committed.snapshotRevision, 1);
    const before = fs.readFileSync(p.file, "utf8");
    const stale = await run({ ...p, mode: "saveSnapshot", snapshot: { version: 1, devices: [], transactions: [], surfaces: [] } });
    assert.equal(stale.error.code, "PID_SNAPSHOT_CONFLICT");
    assert.equal(fs.readFileSync(p.file, "utf8"), before);
});

for (const point of ["after-lock", "after-tmp", "after-fsync", "after-rename"]) {
    test(`C01-C04: Windows child crash at ${point} releases SQLite ownership safely`, async () => {
        const dir = root(), p = paths(dir);
        const launched = start({ ...p, base: "fresh", mutation: "register", stableKey: point }, {
            DAMAR_IDENTITY_TEST_HOOK_DIR: dir,
            DAMAR_IDENTITY_TEST_HOOK_POINT: point
        });
        await ready(path.join(dir, `ready-${point}`));
        launched.child.kill("SIGKILL");
        await assert.rejects(launched.done);
        const recovered = await run({ ...p, base: "fresh", mutation: "register", stableKey: `recovered-${point}` });
        if (point === "after-rename") assert.equal(recovered.error.code, "PID_SNAPSHOT_CONFLICT");
        else assert.equal(recovered.ok, true);
        const state = await run({ ...p, mode: "read" });
        assert.equal(state.ok, true);
        assert.equal(state.value.snapshot.devices.length, 1);
    });
}

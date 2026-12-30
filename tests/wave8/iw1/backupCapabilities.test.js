"use strict";

/** W8-IW1 — backup copy. The robocopy/rsync process is the spawn double. */

const { createRollbackResistantLedger } = require("../../helpers/rollbackSubstrate");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createBackupCapabilityRuntime, STATE } = require("../../../src/manager/internal/backupCapabilities.js");

function withSubstrate(opts = {}) {
    return createBackupCapabilityRuntime({ ...opts, replayStore: opts.replayStore ?? createRollbackResistantLedger() });
}
const ack = () => ({ ok: true, receipt: "backup-ack" });

function grantStore() {
    return {
        async getCapability(id) {
            if (id !== "backup.copy") return null;
            return { capabilityId: id, status: "ACTIVE", generation: 0, payload: {
                subject: "owner", capabilityId: id, kind: "root", actions: ["execute"], scope: [],
                allowedPurposes: [], restrictions: { kind: "unrestricted" }, maxExecutions: null,
                identityBinding: null, notBefore: null, expiresAt: null, issuedAt: new Date().toISOString() } };
        },
        async getGeneration() { return 0; },
        async countConsumption() { return 0; }
    };
}

function spawnDouble(code = 0) {
    const calls = [];
    const spawn = (cmd, args) => {
        calls.push({ cmd, args: [...args] });
        const child = new (require("node:events").EventEmitter)();
        process.nextTick(() => child.emit("close", code));
        return child;
    };
    return { calls, spawn };
}

const SRC = "C:\\backup\\source";
const DST = "D:\\backup\\dest";

test("backup/structural: the service starts no process", () => {
    const code = fs.readFileSync(path.join(__dirname, "../../../src/services/backupService.js"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.equal(/child_process/.test(code), false);
    assert.equal(/\bspawn\s*\(/.test(code), false);
});

test("backup/authority: no grant copies nothing", async () => {
    const fx = spawnDouble();
    const runtime = withSubstrate({ acknowledge: ack, spawnImpl: fx.spawn });
    const result = await runtime.execute({ parameters: { source: SRC, dest: DST } });
    assert.equal(result.denied, true);
    assert.equal(result.state, STATE.OWNER_RATIFICATION_REQUIRED);
    assert.equal(fx.calls.length, 0);
});

test("backup/authority: a ratified copy runs robocopy once with the two paths as their own arguments", async () => {
    const fx = spawnDouble(1);
    const runtime = withSubstrate({ authorityStore: grantStore(), acknowledge: ack, spawnImpl: fx.spawn });
    const result = await runtime.execute({ parameters: { source: SRC, dest: DST } });
    assert.equal(result.outcome, "EXECUTED_VERIFIED", JSON.stringify(result));
    assert.equal(fx.calls.length, 1);
    assert.equal(fx.calls[0].cmd, "robocopy");
    assert.equal(fx.calls[0].args[0], SRC);
    assert.equal(fx.calls[0].args[1], DST);
    assert.equal(fx.calls[0].args.includes("/MIR"), false, "the copy must not mirror-delete");
});

test("backup/binding: a relative path and a newline are refused", async () => {
    const fx = spawnDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(), acknowledge: ack, spawnImpl: fx.spawn });
    for (const source of ["relative\\dir", "C:\\ok\n/MIR", "", "/MIR", "--delete"]) {
        const result = await runtime.execute({ parameters: { source, dest: DST } });
        assert.equal(result.outcome, "REFUSED", JSON.stringify(source));
        assert.equal(result.reason, "PATH_MALFORMED");
    }
    assert.equal(fx.calls.length, 0);
});

test("backup/binding: a replay does not copy twice", async () => {
    const fx = spawnDouble(0);
    const runtime = withSubstrate({ authorityStore: grantStore(), acknowledge: ack, spawnImpl: fx.spawn });
    const first = await runtime.execute({ parameters: { source: SRC, dest: DST } });
    const second = await runtime.execute({ parameters: { source: SRC, dest: DST } });
    assert.equal(first.outcome, "EXECUTED_VERIFIED");
    assert.equal(second.reason, "REPLAY");
    assert.equal(fx.calls.length, 1);
});

test("backup/verify: a failing copy is not success", async () => {
    const fx = spawnDouble(16);
    const runtime = withSubstrate({ authorityStore: grantStore(), acknowledge: ack, spawnImpl: fx.spawn });
    const result = await runtime.execute({ parameters: { source: SRC, dest: DST } });
    assert.equal(result.outcome, "UNVERIFIED");
    assert.equal(fx.calls.length, 1);
});

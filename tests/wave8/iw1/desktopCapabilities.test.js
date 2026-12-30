"use strict";

/** W8-IW1 — desktop control. The PowerShell process is the execFile double. */

const { createRollbackResistantLedger } = require("../../helpers/rollbackSubstrate");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createDesktopCapabilityRuntime, STATE } = require("../../../src/manager/internal/desktopCapabilities.js");

function withSubstrate(opts = {}) {
    return createDesktopCapabilityRuntime({ ...opts, replayStore: opts.replayStore ?? createRollbackResistantLedger() });
}
const ack = () => ({ ok: true, receipt: "desktop-ack" });

function grantStore(grants) {
    const caps = new Map(grants.map(g => [g.capabilityId, g]));
    return {
        async getCapability(id) {
            const g = caps.get(id);
            if (!g) return null;
            return { capabilityId: id, status: "ACTIVE", generation: 0, payload: {
                subject: "owner", capabilityId: id, kind: "root", actions: ["execute"], scope: [],
                allowedPurposes: [], restrictions: { kind: "unrestricted" }, maxExecutions: null,
                identityBinding: null, notBefore: null, expiresAt: null, issuedAt: new Date().toISOString() } };
        },
        async getGeneration() { return 0; },
        async countConsumption() { return 0; }
    };
}

function execDouble() {
    const calls = [];
    const exec = async (cmd, args, opts) => { calls.push({ cmd, args: [...args], env: { ...opts.env } }); return { stdout: "ok\n" }; };
    return { calls, exec };
}

const GRANT = [{ capabilityId: "desktop.control" }];

test("desktop/structural: the service starts no process", () => {
    const code = fs.readFileSync(path.join(__dirname, "../../../src/services/desktopControlService.js"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.equal(/child_process/.test(code), false);
    assert.equal(/\b(execFile|spawn|exec|fork)\s*\(/.test(code), false);
});

test("desktop/authority: no grant starts zero powershell", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ acknowledge: ack, execFileImpl: fx.exec });
    const result = await runtime.execute({ operation: "typeText", parameters: { text: "hello" } });
    assert.equal(result.denied, true);
    assert.equal(result.state, STATE.OWNER_RATIFICATION_REQUIRED);
    assert.equal(fx.calls.length, 0);
});

test("desktop/authority: a ratified keypress runs powershell once", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    const result = await runtime.execute({ operation: "pressKey", parameters: { key: "ENTER" } });
    assert.equal(result.outcome, "EXECUTED_VERIFIED", JSON.stringify(result));
    assert.equal(fx.calls.length, 1);
    assert.equal(fx.calls[0].cmd, "powershell");
    assert.equal(fx.calls[0].env.DAMAR_DESKTOP_KEY, "ENTER");
});

test("desktop/binding: openApp launches only a named application, never a caller path", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    for (const app of ["powershell", "C:\\Windows\\System32\\cmd.exe", "notepad & calc"]) {
        const result = await runtime.execute({ operation: "openApp", parameters: { app } });
        assert.equal(result.outcome, "REFUSED", app);
        assert.equal(result.reason, "APP_UNKNOWN");
    }
    assert.equal(fx.calls.length, 0);
    const ok = await runtime.execute({ operation: "openApp", parameters: { app: "notepad" } });
    assert.equal(ok.outcome, "EXECUTED_VERIFIED");
    assert.equal(fx.calls[0].env.DAMAR_DESKTOP_EXE, "notepad.exe");
});

test("desktop/binding: a quote in the typed text stays data, never code", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    const payload = "'); Remove-Item -Recurse C:\\";
    const result = await runtime.execute({ operation: "typeText", parameters: { text: payload } });
    assert.equal(result.outcome, "EXECUTED_VERIFIED");
    const command = fx.calls[0].args.at(-1);
    assert.equal(command.includes("Remove-Item"), false, "caller text entered the script");
    assert.equal(fx.calls[0].env.DAMAR_DESKTOP_TEXT, payload, "caller text travels as data");
});

test("desktop/binding: a key with a metacharacter is refused", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    const result = await runtime.execute({ operation: "pressKey", parameters: { key: "ENTER; calc" } });
    assert.equal(result.outcome, "REFUSED");
    assert.equal(result.reason, "KEY_MALFORMED");
    assert.equal(fx.calls.length, 0);
});

test("desktop/binding: a replay does not click twice", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    const first = await runtime.execute({ operation: "click", parameters: { x: 10, y: 20, button: "left" } });
    const second = await runtime.execute({ operation: "click", parameters: { x: 10, y: 20, button: "left" } });
    assert.equal(first.outcome, "EXECUTED_VERIFIED");
    assert.equal(second.reason, "REPLAY");
    assert.equal(fx.calls.length, 1);
});

test("desktop/legacy: the production service denies without a grant", async () => {
    const { typeText } = require("../../../src/services/desktopControlService.js");
    const result = await typeText("hello");
    assert.equal(result.outcome, "AUTHENTICATION_REQUIRED");
    assert.equal(result.effectInvoked, false);
    assert.equal(result.reason, "CANONICAL_MANAGER_CONTEXT_REQUIRED");
});

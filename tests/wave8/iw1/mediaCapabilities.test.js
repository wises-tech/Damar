"use strict";

/** W8-IW1 — media resolve capability. The yt-dlp process is the execFile double. */

const { createRollbackResistantLedger } = require("../../helpers/rollbackSubstrate");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createMediaCapabilityRuntime, STATE } = require("../../../src/manager/internal/mediaCapabilities.js");

function withSubstrate(opts = {}) {
    return createMediaCapabilityRuntime({ ...opts, replayStore: opts.replayStore ?? createRollbackResistantLedger() });
}
const ack = () => ({ ok: true, receipt: "media-ack" });

function grantStore(grants) {
    const caps = new Map(grants.map(g => [g.capabilityId, g]));
    return {
        async getCapability(id) {
            const g = caps.get(id);
            if (!g) return null;
            return { capabilityId: id, status: "ACTIVE", generation: 0, payload: {
                subject: "owner", capabilityId: id, kind: "root", actions: ["execute"], scope: g.scope ?? [],
                allowedPurposes: [], restrictions: { kind: "unrestricted" }, maxExecutions: null,
                identityBinding: null, notBefore: null, expiresAt: null, issuedAt: new Date().toISOString() } };
        },
        async getGeneration() { return 0; },
        async countConsumption() { return 0; }
    };
}

function execDouble(stdout = "https://example.test/stream\n") {
    const calls = [];
    const exec = async (cmd, args) => { calls.push({ cmd, args: [...args] }); return { stdout }; };
    return { calls, exec };
}

const GRANT = [{ capabilityId: "media.youtube" }];

test("media/structural: streamResolver starts no process", () => {
    const code = fs.readFileSync(path.join(__dirname, "../../../src/services/streamResolver.js"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.equal(/child_process/.test(code), false);
    assert.equal(/\b(execFile|spawn|exec|fork)\s*\(/.test(code), false);
});

test("media/authority: no grant starts zero yt-dlp", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ acknowledge: ack, execFileImpl: fx.exec });
    const result = await runtime.execute({ operation: "resolve", parameters: { videoId: "dQw4w9WgXcQ" } });
    assert.equal(result.denied, true);
    assert.equal(result.state, STATE.OWNER_RATIFICATION_REQUIRED);
    assert.equal(fx.calls.length, 0);
});

test("media/authority: a ratified resolve hits yt-dlp once with a watch URL", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    const result = await runtime.execute({ operation: "resolve", parameters: { videoId: "dQw4w9WgXcQ" } });
    assert.equal(result.outcome, "EXECUTED_VERIFIED", JSON.stringify(result));
    assert.equal(fx.calls.length, 1);
    assert.equal(fx.calls[0].cmd, "yt-dlp");
    assert.equal(fx.calls[0].args.at(-1), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    assert.equal(result.result.url, "https://example.test/stream");
});

test("media/binding: a getter cannot swap the video id between the check and the call", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    let reads = 0;
    const parameters = { get videoId() { return ++reads === 1 ? "dQw4w9WgXcQ" : "xxxxxxxxxxx"; } };
    const result = await runtime.execute({ operation: "resolve", parameters });
    assert.equal(result.outcome, "EXECUTED_VERIFIED");
    assert.ok(fx.calls[0].args.at(-1).endsWith("dQw4w9WgXcQ"), "the id that was checked is the id that runs");
});

test("media/binding: a driver cannot relabel its result to skip the url check", async () => {
    const runtime = withSubstrate({
        authorityStore: grantStore(GRANT), acknowledge: ack,
        driverOverrides: { resolve: async () => ({ ok: true, operation: "download", url: "file:///etc/passwd" }) }
    });
    const result = await runtime.execute({ operation: "resolve", parameters: { videoId: "dQw4w9WgXcQ" } });
    assert.equal(result.outcome, "UNVERIFIED");
});

test("media/binding: a url, a short id and a shell payload are all refused", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    for (const videoId of ["https://evil.test/x", "short", "dQw4w9WgXcQ; id", "dQw4w9WgXcQ\n--exec"]) {
        const result = await runtime.execute({ operation: "resolve", parameters: { videoId } });
        assert.equal(result.outcome, "REFUSED", videoId);
        assert.equal(result.reason, "VIDEO_ID_MALFORMED");
    }
    assert.equal(fx.calls.length, 0);
});

test("media/binding: a replay does not download twice", async () => {
    const fx = execDouble();
    const runtime = withSubstrate({ authorityStore: grantStore(GRANT), acknowledge: ack, execFileImpl: fx.exec });
    const first = await runtime.execute({ operation: "resolve", parameters: { videoId: "dQw4w9WgXcQ" } });
    const second = await runtime.execute({ operation: "resolve", parameters: { videoId: "dQw4w9WgXcQ" } });
    assert.equal(first.outcome, "EXECUTED_VERIFIED");
    assert.equal(second.reason, "REPLAY");
    assert.equal(fx.calls.length, 1);
});

test("media/authority: a forged result is not a stream", async () => {
    const runtime = withSubstrate({
        authorityStore: grantStore(GRANT), acknowledge: ack,
        driverOverrides: { resolve: async () => ({ ok: true, url: "file:///etc/passwd" }) }
    });
    const result = await runtime.execute({ operation: "resolve", parameters: { videoId: "dQw4w9WgXcQ" } });
    assert.equal(result.outcome, "UNVERIFIED");
    assert.notEqual(result.outcome, "EXECUTED_VERIFIED");
});

test("media/legacy: the production resolver returns null without a grant", async () => {
    const { resolveStream } = require("../../../src/services/streamResolver.js");
    const url = await resolveStream("dQw4w9WgXcQ");
    assert.equal(url, null);
});

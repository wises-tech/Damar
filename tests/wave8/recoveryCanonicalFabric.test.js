"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");

test("recovery embodiment capabilities are admitted by the canonical Lane 2 registry", () => {
    const { createCanonicalActionFacade } = require("../../src/action/bootstrap");
    const lane2 = createCanonicalActionFacade();
    for (const [capabilityId, operation, args] of [
        ["damar.media", "download", { videoId: "dQw4w9WgXcQ" }],
        ["damar.desktop", "listWindows", {}],
        ["damar.backup", "copy", { source: "C:/source", dest: "C:/destination" }],
        ["damar.kali", "run", { command: "printf governed", cwd: null, timeout: 300000 }],
        ["damar.ml", "run", { code: "print('governed')", file: null, cwd: null, timeout: 1000 }]
        , ["damar.checkpoint", "create", { scope: "fs", target: "C:/workspace", label: "test" }]
        , ["damar.mcp", "start", {}]
        , ["damar.opencode", "run", { instruction: "inspect only", purpose: "test", dir: null, agent: null, model: null, fresh: true }]
        , ["damar.immich", "status", {}]
        , ["damar.security", "scanSecrets", { project: null, maxTemuan: 10 }]
    ]) {
        const intent = lane2.admit(JSON.stringify({ schemaVersion: 1, capabilityId, operation, arguments: args }));
        assert.equal(intent.capabilityId, capabilityId);
        assert.equal(intent.operation, operation);
        assert.ok(Array.isArray(intent.scope) && intent.scope.length > 0);
    }
});

test("recovery wiring uses the existing canonical composition and has no private execution runtime", () => {
    const bootstrap = fs.readFileSync(path.join(ROOT, "src/action/bootstrap.js"), "utf8");
    const wiring = fs.readFileSync(path.join(ROOT, "src/action/capabilities/embodimentWiring.js"), "utf8");
    assert.match(bootstrap, /wireEmbodimentCapabilities/);
    assert.match(bootstrap, /wireEmbodimentActuators/);
    assert.match(bootstrap, /wireEmbodimentVerifiers/);
    assert.doesNotMatch(wiring, /new\s+CanonicalCapabilityExecution\s*\(/);
    assert.doesNotMatch(wiring, /createCanonicalReplayLedger\s*\(/);
    assert.doesNotMatch(wiring, /loadAndEvaluateAuthority\s*\(/);
});

test("embodiment availability stays unknown without an explicit probe result", () => {
    const wiring = require("../../src/action/capabilities/embodimentWiring");
    const entries = ["media", "desktop", "backup", "kali"].map((key) => ({ id: `damar.${key}`, incarnationId: `${key}-incarnation` }));
    const observed = [];
    wiring.observeEmbodimentAvailability({
        registry: { observeAvailability: (...args) => observed.push(args) },
        wiring: Object.fromEntries(entries.map((entry, index) => [["media", "desktop", "backup", "kali"][index], entry])),
        availability: {}
    });
    assert.deepEqual(observed.map(([, state]) => state), ["UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN"]);
});

test("canonical production facades retain least-privilege surfaces after recovery wiring", () => {
    const bootstrap = require("../../src/action/bootstrap");
    assert.deepEqual(Object.keys(bootstrap.createCanonicalActuationFacade()).sort(), [
        "execute", "isCanonicalExecutionRequest", "isCanonicalExecutionResult"
    ]);
    assert.deepEqual(Object.keys(bootstrap.createCanonicalVerificationFacade()).sort(), [
        "compensate", "isCanonicalCompensationPlan", "isCanonicalVerificationRequest",
        "isCanonicalVerificationResult", "verify"
    ]);
});

test("production server composes authority before opening the listening socket", () => {
    const source = fs.readFileSync(path.join(ROOT, "src/server.js"), "utf8");
    assert.match(source, /async function listen\(/);
    assert.match(source, /await require\("\.\/authority\/productionComposition"\)\.ensureProductionAuthorityComposed\(\)/);
    assert.ok(source.indexOf("ensureProductionAuthorityComposed") < source.indexOf("server = app.listen"));
});

test("recovered service adapters fail closed without Manager context and own no process launcher", async () => {
    const desktopSource = fs.readFileSync(path.join(ROOT, "src/services/desktopControlService.js"), "utf8");
    const labSource = fs.readFileSync(path.join(ROOT, "src/controllers/labController.js"), "utf8");
    const mediaSource = fs.readFileSync(path.join(ROOT, "src/services/streamResolver.js"), "utf8");
    const backupSource = fs.readFileSync(path.join(ROOT, "src/services/backupService.js"), "utf8");
    for (const source of [desktopSource, labSource, mediaSource, backupSource]) {
        assert.doesNotMatch(source, /node:child_process|child_process|\bspawn\s*\(|\bexecFile\s*\(/);
    }
    assert.match(labSource, /channelType:\s*["']console["']/);
    assert.match(labSource, /desktop\.openApp\("code", project\.dir/);
    assert.match(labSource, /EXECUTED_UNVERIFIED/);
    assert.doesNotMatch(labSource, /outcome\s*!==\s*["']EXECUTED["']/);
    const desktop = require("../../src/services/desktopControlService");
    const media = require("../../src/services/streamResolver");
    assert.equal((await desktop.openApp("notepad")).effectInvoked, false);
    assert.equal((await desktop.openApp("code", "C:/workspace")).effectInvoked, false);
    assert.equal(await media.downloadMedia("dQw4w9WgXcQ"), null);
});

test("MCP external egress has no automatic or direct process bypass", () => {
    const clientSource = fs.readFileSync(path.join(ROOT, "src/mcp/mcpClient.js"), "utf8");
    const runtimeSource = fs.readFileSync(path.join(ROOT, "src/services/aiRuntimeService.js"), "utf8");
    assert.doesNotMatch(clientSource, /node:child_process|\bspawn\s*\(/);
    assert.match(clientSource, /capabilityId:\s*["']damar\.mcp["']/);
    assert.match(runtimeSource, /automatic external process startup disabled/);
});

test("OpenCode process ownership is canonical and direct callers fail closed", async () => {
    const source = fs.readFileSync(path.join(ROOT, "src/services/opencodeTools.js"), "utf8");
    assert.doesNotMatch(source, /node:child_process|\bspawn\s*\(/);
    assert.match(source, /capabilityId:\s*["']damar\.opencode["']/);
    const { runOpenCode } = require("../../src/services/opencodeTools");
    const result = await runOpenCode({ instruction: "denied", purpose: "test", fresh: true });
    assert.equal(result.outcome, "AUTHENTICATION_REQUIRED");
    assert.equal(result.effectInvoked, false);
});

test("Immich Docker ownership is canonical and direct callers fail closed", async () => {
    const source = fs.readFileSync(path.join(ROOT, "src/services/immichDeployService.js"), "utf8");
    assert.doesNotMatch(source, /node:child_process|require\(["']node:child_process["']\)/);
    assert.match(source, /capabilityId:\s*["']damar\.immich["']/);
    const immich = require("../../src/services/immichDeployService");
    const result = await immich.up();
    assert.equal(result.outcome, "AUTHENTICATION_REQUIRED");
    assert.equal(result.effectInvoked, false);
});

test("Security audit process ownership is canonical and direct tool calls fail closed", async () => {
    const source = fs.readFileSync(path.join(ROOT, "src/security/auditor.js"), "utf8");
    assert.doesNotMatch(source, /node:child_process|require\(["']node:child_process["']\)/);
    assert.match(fs.readFileSync(path.join(ROOT, "src/security/tools.js"), "utf8"), /capabilityId:\s*["']damar\.security["']/);
    const { securityTools } = require("../../src/security/tools");
    const result = await securityTools()[2].execute({ project: process.cwd() }, null);
    assert.equal(result.outcome, "AUTHENTICATION_REQUIRED");
    assert.equal(result.effectInvoked, false);
});

test("terminal AI tools enter the canonical Manager and never own the terminal runtime", async () => {
    const source = fs.readFileSync(path.join(ROOT, "src/services/terminalTools.js"), "utf8");
    assert.doesNotMatch(source, /runtime[\\/]terminal[\\/]TerminalRuntime/);
    assert.match(source, /executeCanonicalAction/);
    const { terminalTools } = require("../../src/services/terminalTools");
    const run = terminalTools().find((tool) => tool.name === "terminal_run");
    const result = await run.execute({ purpose: "test", command: "echo denied" }, { ingress: null });
    assert.equal(result.outcome, "AUTHENTICATION_REQUIRED");
    assert.equal(result.effectInvoked, false);
});

test("ML AI tools enter the canonical Manager and never own Python process launch", async () => {
    const source = fs.readFileSync(path.join(ROOT, "src/ml/tools.js"), "utf8");
    assert.doesNotMatch(source, /node:child_process|child_process|execFile|spawn\s*\(/);
    assert.match(source, /executeCanonicalAction/);
    const { mlTools } = require("../../src/ml/tools");
    const run = mlTools().find((tool) => tool.name === "ml_run");
    const result = await run.execute({ code: "print('denied')" }, { ingress: null });
    assert.equal(result.outcome, "AUTHENTICATION_REQUIRED");
    assert.equal(result.effectInvoked, false);
});

test("checkpoint AI tool enters the canonical Manager and cannot commit without ingress", async () => {
    const source = fs.readFileSync(path.join(ROOT, "src/services/autonomyTools.js"), "utf8");
    assert.match(source, /capabilityId:\s*["']damar\.checkpoint["']/);
    assert.doesNotMatch(source, /autonomy\.checkpoints\.create/);
    const { autonomyTools } = require("../../src/services/autonomyTools");
    const checkpoint = autonomyTools().find((tool) => tool.name === "checkpoint");
    const result = await checkpoint.execute({ scope: "fs", target: "C:/workspace", label: "denied" }, { ingress: null });
    assert.equal(result.outcome, "AUTHENTICATION_REQUIRED");
    assert.equal(result.effectInvoked, false);
});

test("Kali nonzero exit cannot manufacture an executed outcome", async () => {
    const kaliBridge = require("../../src/kali/bridge");
    const { kaliDriver } = require("../../src/services/embodimentDrivers");
    const originalRun = kaliBridge.run;
    kaliBridge.run = async () => ({ ok: false, code: 7, stderr: "command failed" });
    try {
        const result = await kaliDriver({ operation: "run", parameters: { command: "false", cwd: null, timeout: 300000 } });
        assert.equal(result.outcome, "EXECUTED_UNVERIFIED");
        assert.equal(result.ok, false);
        assert.equal(result.code, 7);
        assert.equal(result.binding.commandDigest, require("node:crypto").createHash("sha256").update("false").digest("hex"));
        assert.equal(result.binding.cwd, null);
        assert.equal(result.binding.timeout, 300000);
        assert.equal(result.binding.runtime, process.platform);
        assert.equal(result.binding.environment, process.env.DAMAR_KALI_DISTRO || "<detected>");
    } finally {
        kaliBridge.run = originalRun;
    }
});

test("replay rollback witness is durable and independent from the Owner Trust audit stream", () => {
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "damar-replay-witness-"));
    const file = path.join(dir, "witness.jsonl");
    const { createCanonicalReplayWitness } = require("../../src/manager/internal/canonicalReplayWitness");
    const witness = createCanonicalReplayWitness(file);
    assert.deepEqual(witness.read(), { seq: 0, token: null });
    witness.commit(1, "event-hmac-1");
    assert.deepEqual(createCanonicalReplayWitness(file).read(), { seq: 1, token: "event-hmac-1" });
    assert.throws(() => witness.commit(0, "old"), /ROLLBACK/);
    fs.rmSync(dir, { recursive: true, force: true });
});

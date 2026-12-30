"use strict";

/**
 * Shared, REAL-PROCESS harness for the W5-CLI peer test suites.
 *
 * Every control built on this runs the shipped artifacts across real OS process
 * boundaries: a provisioner process, a host process, one CLI process per command,
 * and raw named-pipe peers that speak the framing by hand.  Nothing here is
 * mocked, and no identity is ever fabricated.
 *
 * It is deliberately a factory: each suite gets its own disposable state root,
 * its own live-host registry and its own captured-output list, so suites can run
 * concurrently in one `node --test` invocation without sharing state.
 */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const { canonicalChallenge } = require("../../src/authority/ownerTrust");
const { currentWindowsUserSid } = require("../../src/cli/localIpc");

const HOST_SCRIPT = path.join(__dirname, "..", "..", "src", "cli", "host.js");
const CLI_SCRIPT = path.join(__dirname, "..", "..", "src", "cli", "session.js");
const FIXTURE_SCRIPT = path.join(__dirname, "..", "helpers", "cliHostFixture.js");

/**
 * The OS principal every connection from a test process must be verified as.
 * On Windows the native peer host proves the real token SID, so this is a
 * measured value, not a constant copied from documentation.
 */
const EXPECTED_PEER_SID = process.platform === "win32" ? currentWindowsUserSid() : "";

/** The statuses that mean "the endpoint's access control was proven". */
const VERIFIED_PIPE_STATUSES = Object.freeze(["HARDENED_AND_VERIFIED", "NO_FOREIGN_PRINCIPAL_HAS_ACCESS"]);

function createPeerHarness({ prefix = "damar-cli-peer-" } = {}) {
    const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    const capturedOutput = [];
    const liveHosts = new Set();

    function childEnv(stateDir, extra = {}) {
        return {
            ...process.env,
            DAMAR_AUTHORITY_DB: path.join(stateDir, "authority-v1.db"),
            DAMAR_OWNER_TRUST_STATE: path.join(stateDir, "ownertrust.json"),
            DAMAR_AUDIT_DIR: path.join(stateDir, "audit"),
            DAMAR_IDENTITY_REPLAY_DB: path.join(stateDir, "identity-replay.sqlite"),
            DAMAR_IDENTITY_REPLAY_WITNESS: path.join(stateDir, "identity-replay.witness.jsonl"),
            DAMAR_ACTION_REPLAY_DB: path.join(stateDir, "action-replay.sqlite"),
            DAMAR_ACTION_REPLAY_WITNESS: path.join(stateDir, "action-replay.witness.jsonl"),
            ...extra
        };
    }

    function parseJsonLine(text) {
        const line = String(text ?? "").split(/\r?\n/).find((entry) => entry.trim().startsWith("{"));
        if (line === undefined) return null;
        try { return JSON.parse(line); } catch { return null; }
    }

    /** Real Owner enrollment + pairing + canonical commit for a state dir. */
    function provisionRoot(root, extra = {}) {
        const argsFile = path.join(root, "fixture-args.json");
        fs.mkdirSync(root, { recursive: true });
        fs.writeFileSync(argsFile, JSON.stringify({ stateDir: root, ...extra }), "utf8");
        const result = spawnSync(process.execPath, [FIXTURE_SCRIPT, `@${argsFile}`], {
            env: childEnv(root), encoding: "utf8", timeout: 180_000
        });
        capturedOutput.push(result.stdout, result.stderr);
        const parsed = parseJsonLine(result.stdout);
        assert.ok(parsed && parsed.ok === true, `provisioner failed: ${result.stdout} ${result.stderr}`);
        return parsed;
    }

    /** A real host process.  `extraEnv` can carry an opt-in disconnect policy. */
    function startHost(stateDir, { disconnectPolicy = null, extraEnv = {} } = {}) {
        const extra = disconnectPolicy === null ? { ...extraEnv } : { ...extraEnv, DAMAR_CLI_DISCONNECT_POLICY: disconnectPolicy };
        const child = spawn(process.execPath, [HOST_SCRIPT, "--stop-on-stdin-eof"], {
            env: childEnv(stateDir, extra), stdio: ["pipe", "pipe", "pipe"]
        });
        const host = { child, pid: child.pid, stdout: "", stderr: "", info: null, ready: null, stopped: false };
        host.ready = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`host ${child.pid} never became ready: ${host.stdout} ${host.stderr}`)), 120_000);
            child.stdout.on("data", (chunk) => {
                host.stdout += chunk.toString("utf8");
                const line = host.stdout.split(/\r?\n/).find((entry) => entry.startsWith("DAMAR_CLI_HOST_READY"));
                if (line !== undefined && host.info === null) {
                    host.info = JSON.parse(line.slice(line.indexOf("{")));
                    clearTimeout(timer);
                    resolve(host.info);
                }
            });
            child.stderr.on("data", (chunk) => { host.stderr += chunk.toString("utf8"); });
            child.on("exit", (code) => {
                host.stopped = true;
                if (host.info === null) {
                    clearTimeout(timer);
                    reject(new Error(`host exited early (${code}): ${host.stdout} ${host.stderr}`));
                }
            });
        });
        host.stop = () => new Promise((resolve) => {
            if (host.stopped) return resolve();
            child.once("exit", () => resolve());
            child.kill();
            setTimeout(() => resolve(), 5_000).unref();
        });
        host.shutdown = () => new Promise((resolve) => {
            if (host.stopped) return resolve();
            child.once("exit", () => resolve());
            child.stdin.end();
            setTimeout(() => { try { child.kill(); } catch { /* best effort */ } resolve(); }, 10_000).unref();
        });
        liveHosts.add(host);
        child.on("exit", () => liveHosts.delete(host));
        return host;
    }

    /** One real CLI process per command — never an in-process shortcut. */
    function cli(stateDir, args, { json = true, timeoutMs = 120_000, extraEnv = {} } = {}) {
        const argv = json ? ["--json", ...args] : [...args];
        const result = spawnSync(process.execPath, [CLI_SCRIPT, ...argv], {
            env: childEnv(stateDir, extraEnv), encoding: "utf8", timeout: timeoutMs
        });
        capturedOutput.push(result.stdout, result.stderr);
        return {
            code: result.status,
            stdout: result.stdout ?? "",
            stderr: result.stderr ?? "",
            json: parseJsonLine(result.stdout)
        };
    }

    function cliAsync(stateDir, args, { timeoutMs = 120_000, extraEnv = {} } = {}) {
        const child = spawn(process.execPath, [CLI_SCRIPT, "--json", ...args], {
            env: childEnv(stateDir, extraEnv), stdio: ["ignore", "pipe", "pipe"]
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
        child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
        return new Promise((resolve) => {
            const timer = setTimeout(() => { try { child.kill(); } catch { /* best effort */ } }, timeoutMs);
            child.on("exit", (code) => {
                clearTimeout(timer);
                capturedOutput.push(stdout, stderr);
                resolve({ code, stdout, stderr, json: parseJsonLine(stdout) });
            });
        });
    }

    function signWith(keyFile, challenge) {
        const key = crypto.createPrivateKey(fs.readFileSync(keyFile, "utf8"));
        return crypto.sign(null, canonicalChallenge({
            purpose: challenge.purpose,
            credentialId: challenge.credentialId,
            nonce: challenge.nonce,
            context: challenge.context
        }), key).toString("base64url");
    }

    /** Establish a real session through a real CLI process; returns the handle. */
    function establishSession({ stateDir, deviceId, bindingFile, keyFile, surface = "cli:daemon" }) {
        const connected = cli(stateDir, ["auth-complete", "--device", deviceId, "--surface", surface,
            "--key-file", keyFile, "--binding-secret-file", bindingFile]);
        assert.equal(connected.json?.ok, true, `session establishment failed: ${connected.stderr}`);
        return connected.json.connectionId;
    }

    function ledgerEntries(stateDir) {
        const file = path.join(stateDir, "audit-ledger.jsonl");
        if (!fs.existsSync(file)) return [];
        return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    }

    function hostLogEvents(host, event) {
        return host.stderr.split(/\r?\n/).filter((line) => line.includes(`"event":"${event}"`));
    }

    /** A child's stderr arrives asynchronously: give it a bounded moment. */
    async function waitFor(predicate, timeoutMs = 3_000) {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
            if (predicate()) return true;
            if (Date.now() >= deadline) return false;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }

    function waitForLogCount(host, event, count, timeoutMs = 3_000) {
        return waitFor(() => hostLogEvents(host, event).length >= count, timeoutMs);
    }

    return {
        ROOT,
        capturedOutput,
        liveHosts,
        childEnv,
        parseJsonLine,
        provisionRoot,
        startHost,
        cli,
        cliAsync,
        signWith,
        establishSession,
        ledgerEntries,
        hostLogEvents,
        waitFor,
        waitForLogCount,
        HOST_SCRIPT,
        CLI_SCRIPT,
        FIXTURE_SCRIPT
    };
}

/**
 * Ask the OS for the real process table.  Used to prove absence (a helper with
 * no children, a command line with no secret) rather than to assert a claim.
 */
function queryProcesses() {
    if (process.platform !== "win32") return [];
    const script = "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress";
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
        { encoding: "utf8", timeout: 60_000, windowsHide: true });
    if (result.status !== 0 || !result.stdout) return [];
    let parsed;
    try { parsed = JSON.parse(result.stdout); } catch { return []; }
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.map((row) => ({
        pid: row.ProcessId,
        parentPid: row.ParentProcessId,
        name: String(row.Name ?? ""),
        commandLine: String(row.CommandLine ?? "")
    }));
}

/** Bounded poll until a process disappears from the OS process table. */
async function waitForProcessExit(pid, timeoutMs = 10_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const alive = queryProcesses().some((row) => row.pid === pid);
        if (!alive) return true;
        if (Date.now() >= deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
}

module.exports = {
    createPeerHarness,
    queryProcesses,
    waitForProcessExit,
    EXPECTED_PEER_SID,
    VERIFIED_PIPE_STATUSES
};

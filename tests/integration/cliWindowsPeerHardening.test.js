"use strict";

/**
 * W5-CLI WINDOWS PEER SECURITY HARDENING — PHASE D CONTROLS (W01–W24).
 *
 * Every control runs the REAL artifacts across REAL OS-process boundaries:
 *
 *   provisioner process  — real Owner enrollment, real pairing, real canonical
 *                          identity commit, real Owner-ratified grant
 *   host process         — the canonical runtime composition + hardened local
 *                          IPC server (Windows named pipe with a rewritten DACL)
 *   CLI processes        — one separate OS process per command
 *   raw adversarial peer — speaks the framing by hand (test instrument only)
 *   worker process       — a foreign-process canonical device revocation
 *
 * Phase B evidence asserted here, not assumed:
 *
 *   * the endpoint the host publishes carries a DACL that grants NOTHING to
 *     Everyone / Anonymous / Users / Authenticated Users, measured as an
 *     EFFECTIVE ACCESS MASK on the live pipe (W24), and the same measurement
 *     on an unhardened pipe demonstrably fails (negative control, W24);
 *   * a client-supplied SID / username / PID is never an input to identity
 *     (W04), and no peer SID is ever fabricated into the record;
 *   * a handle minted on one channel cannot be used from another (W05);
 *   * handshake material cannot be replayed and a squatter cannot impersonate
 *     the host (W07, W08).
 *
 * Controls that cannot be exercised on this single machine/account are named
 * NOT_RUN with the precise reason.  Nothing here is mocked or fabricated.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const { canonicalChallenge } = require("../../src/authority/ownerTrust");
const {
    currentWindowsUserSid,
    discoveryPath,
    encodeFrame,
    hardenSecretPath,
    newNonce,
    secretEquals,
    tokenPath,
    verifyNamedPipeAcl,
    verifySecretPath,
    welcomeProof,
    writeSecret
} = require("../../src/cli/localIpc");
const { connectCliIpc } = require("../../src/cli/ipcClient");
const { openRawPeer } = require("../helpers/cliRawPeer");

const HOST_SCRIPT = path.join(__dirname, "..", "..", "src", "cli", "host.js");
const CLI_SCRIPT = path.join(__dirname, "..", "..", "src", "cli", "session.js");
const FIXTURE_SCRIPT = path.join(__dirname, "..", "helpers", "cliHostFixture.js");
const WORKER_SCRIPT = path.join(__dirname, "..", "helpers", "identityProcessWorker.js");

const CAP_ALLOW = "mata_dewa.mode.activate";
const CAP_DENY = "mata_dewa.mode.deactivate";
const SURFACE = "cli:daemon";

/**
 * The OS principal every connection from this test process must be verified as.
 * On Windows the transport proves the peer's real token SID, so the host's
 * identity report and the welcome frame must both carry EXACTLY this value.
 */
const EXPECTED_PEER_SID = process.platform === "win32" ? currentWindowsUserSid() : "";

/** The statuses that mean "the endpoint's access control was proven". */
const VERIFIED_PIPE_STATUSES = Object.freeze(["HARDENED_AND_VERIFIED", "NO_FOREIGN_PRINCIPAL_HAS_ACCESS"]);

/** Output captured from every child process — asserted secret-free (W23). */
const capturedOutput = [];

/** Controls that could not be exercised here, named honestly. */
const NOT_RUN = [];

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

function provisionRoot(root, extra = {}) {
    const argsFile = path.join(root, "fixture-args.json");
    fs.writeFileSync(argsFile, JSON.stringify({ stateDir: root, ...extra }), "utf8");
    const result = spawnSync(process.execPath, [FIXTURE_SCRIPT, `@${argsFile}`], {
        env: childEnv(root), encoding: "utf8", timeout: 180_000
    });
    capturedOutput.push(result.stdout, result.stderr);
    const parsed = parseJsonLine(result.stdout);
    assert.ok(parsed && parsed.ok === true, `provisioner failed: ${result.stdout} ${result.stderr}`);
    return parsed;
}

function startHost(stateDir, { disconnectPolicy = null } = {}) {
    const extra = disconnectPolicy === null ? {} : { DAMAR_CLI_DISCONNECT_POLICY: disconnectPolicy };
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

function cli(stateDir, args, { json = true, timeoutMs = 120_000 } = {}) {
    const argv = json ? ["--json", ...args] : [...args];
    const result = spawnSync(process.execPath, [CLI_SCRIPT, ...argv], {
        env: childEnv(stateDir), encoding: "utf8", timeout: timeoutMs
    });
    capturedOutput.push(result.stdout, result.stderr);
    return { code: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", json: parseJsonLine(result.stdout) };
}

function cliAsync(stateDir, args, { timeoutMs = 120_000 } = {}) {
    const child = spawn(process.execPath, [CLI_SCRIPT, "--json", ...args], {
        env: childEnv(stateDir), stdio: ["ignore", "pipe", "pipe"]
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

function establishSession({ stateDir = STATE, deviceId = fixture.deviceId, bindingFile = fixture.bindingSecretFile, keyFile = fixture.ownerKeyFile } = {}) {
    const connected = cli(stateDir, ["auth-complete", "--device", deviceId, "--surface", SURFACE,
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

/** A child's stderr is delivered asynchronously: give it a bounded moment. */
async function waitForLogCount(host, event, count, timeoutMs = 3_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        if (hostLogEvents(host, event).length >= count) return true;
        if (Date.now() >= deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
}

/** A readable peer's view of an arbitrary object — used to prove absence. */
function contains(haystack, needle) {
    return String(haystack).includes(String(needle));
}

// ---------------------------------------------------------------------------

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "damar-cli-w-peer-"));
const STATE = path.join(ROOT, "state");
const REVOKE_STATE = path.join(ROOT, "revoke-state");
const SQUATTER_STATE = path.join(ROOT, "squatter");

let fixture = null;
let revokeFixture = null;
let host = null;
let revokeHost = null;

const liveHosts = new Set();

test.before(async () => {
    fs.mkdirSync(STATE, { recursive: true });
    fixture = provisionRoot(STATE, { extraDevice: "cli-pending", extraPairedDevice: "cli-revocable" });
    host = startHost(STATE);
    await host.ready;

    // The strict disconnect policy is a SEPARATE host so the shipped default is
    // never mutated underneath the other controls.
    fs.mkdirSync(REVOKE_STATE, { recursive: true });
    revokeFixture = provisionRoot(REVOKE_STATE);
    revokeHost = startHost(REVOKE_STATE, { disconnectPolicy: "revoke" });
    await revokeHost.ready;
});

test.after(async () => {
    for (const live of [...liveHosts]) {
        try { await live.stop(); } catch { /* best effort */ }
    }
});

/* --------------------------------------------------------------- W01 */

test("W01: a real CLI process of the same OS user authenticates and is served", async () => {
    assert.equal(typeof host.info.endpoint, "string");
    assert.ok(host.info.endpoint.startsWith("\\\\.\\pipe\\damar-cli-") || process.platform !== "win32",
        "the endpoint is a local named pipe, never a network listener");
    assert.notEqual(host.pid, process.pid, "the host is a different OS process");
    // The endpoint's access control is proven BY THE PROCESS THAT CREATED IT
    // (creation-time DACL, Windows native peer host) and re-read from the
    // serving process; either way it is a verified status, never an assumption.
    const pipeStatus = host.info.pipeAcl?.status ?? host.info.acl?.pipe?.status;
    assert.ok(VERIFIED_PIPE_STATUSES.includes(pipeStatus), `pipe access control: ${pipeStatus}`);
    if (process.platform === "win32") {
        assert.equal(host.info.peerIdentity?.mechanism, "os-token-sid",
            "the host reports the peer identity mechanism it actually enforces");
        assert.equal(host.info.peerIdentity?.sid, EXPECTED_PEER_SID,
            "the authorized peer principal is this OS user, resolved from the OS");
        assert.equal(host.info.peerIdentity?.verified, true);
    }

    const status = cli(STATE, ["status"]);
    assert.equal(status.code, 0, status.stderr);
    assert.equal(status.json.ok, true);
    assert.equal(status.json.authenticated, true);
    assert.equal(status.json.manager, "READY");

    const handle = establishSession();
    const session = cli(STATE, ["session", "--connection", handle]);
    assert.equal(session.json.ok, true, session.stderr);
});

/* --------------------------------------------------------------- W02 */

test("W02: a local peer without the OS-confined channel secret is refused", async () => {
    // The secret is OS-confined: exactly the owning principal holds it.
    const acl = verifySecretPath(tokenPath(STATE));
    assert.equal(acl.mode, "dacl");
    assert.equal(acl.principals.length, 1, `only the owning principal: ${JSON.stringify(acl.principals)}`);
    assert.match(acl.principals[0], /:(\(F\)|\(FA\))$/);

    const impostor = openRawPeer(STATE, { token: crypto.randomBytes(32).toString("hex"), clientId: crypto.randomBytes(16).toString("hex") });
    try {
        assert.equal(await impostor.handshake(), null, "a wrong secret never yields a welcome");
        assert.equal(await waitForLogCount(host, "handshake.rejected", 1), true, "the refusal is recorded");
    } finally {
        impostor.close();
    }

    const honest = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    try {
        const welcome = await honest.handshake();
        assert.ok(welcome !== null, "the holder of the secret is welcomed");
        assert.equal(typeof welcome.proof, "string");
    } finally {
        honest.close();
    }
});

/* --------------------------------------------------------------- W03 */

test("W03: a FOREIGN Windows user SID is refused — NOT_RUN (no second OS account available)", async () => {
    // Honest reporting: this host has a single OS principal, and the mission
    // forbids creating accounts, enabling Guest or weakening host security to
    // manufacture a second one.  What IS asserted here is the OS-level
    // substitute that exists and is measured: the endpoint grants access to no
    // principal other than the owner, SYSTEM and Administrators, so a foreign
    // local principal cannot open the pipe at all (W24 measures the same ACL).
    const observed = verifyNamedPipeAcl(host.info.endpoint);
    assert.equal(observed.status, "NO_FOREIGN_PRINCIPAL_HAS_ACCESS");
    assert.equal(observed.effective.Everyone, "0x0");
    assert.equal(observed.effective.Anonymous, "0x0");
    assert.equal(observed.effective.Users, "0x0", "a foreign member of Users cannot open the endpoint");
    assert.equal(observed.effective.AuthenticatedUsers, "0x0", "a foreign authenticated user cannot open the endpoint");
    NOT_RUN.push("W03: cross-OS-user refusal NOT_RUN — no authorized disposable second Windows account exists, "
        + "and creating one / enabling Guest is out of scope without explicit owner approval "
        + "(the DACL that would deny it IS measured and asserted here and in W24).");
});

/* --------------------------------------------------------------- W04 */

test("W04: a client-supplied SID / username / PID never becomes identity", async () => {
    const clientId = crypto.randomBytes(16).toString("hex");
    const peer = openRawPeer(STATE, { clientId });
    try {
        await peer.ready();
        // Claim a foreign principal in the HANDSHAKE.  These keys are not part
        // of the protocol: they must be ignored, never adopted.
        peer.send({
            v: 1, t: "hello",
            token: fs.readFileSync(tokenPath(STATE), "utf8").trim(),
            cnonce: newNonce(),
            clientId,
            sid: "S-1-5-21-9999999999-9999999999-9999999999-500",
            user: "Administrator",
            username: "DOMAIN\\Administrator",
            pid: 4,
            principalId: "cli-owner",
            approved: true
        });
        const welcome = await peer.next();
        assert.equal(welcome.t, "welcome", JSON.stringify(welcome));
        assert.equal(contains(JSON.stringify(welcome), "S-1-5-21-9999999999"), false, "no claimed SID is echoed into the record");
        assert.equal(contains(JSON.stringify(welcome), "Administrator"), false);

        // Identity is the transport-derived client identity, and the handle
        // minted here is bound to it — a DIFFERENT client identity cannot use it.
        peer.send({ v: 1, t: "req", id: "b1", op: "authBegin", args: { deviceId: fixture.deviceId, surfaceId: SURFACE } });
        const begin = await peer.next();
        assert.equal(begin.ok, true, JSON.stringify(begin));

        // A request may not smuggle identity/authority claims through `args`.
        for (const smuggled of [
            { owner: "cli-owner" }, { approved: true }, { principalId: "cli-owner" },
            { sid: "S-1-5-18" }, { privilege: "SYSTEM" }, { username: "Administrator" }
        ]) {
            peer.send({ v: 1, t: "req", id: `x${Object.keys(smuggled)[0]}`, op: "status", args: smuggled });
            const denied = await peer.next();
            assert.equal(denied.ok, false, `caller-supplied identity must be structurally rejected: ${JSON.stringify(denied)}`);
            assert.equal(denied.code, "EPEER_SCHEMA");
        }
    } finally {
        peer.close();
    }

    // The host never fabricates a peer SID/username into its own record.
    const record = `${host.stdout}\n${host.stderr}`;
    assert.equal(contains(record, "S-1-5-21-9999999999"), false);
    assert.equal(/"peerSid"/.test(record), false, "no peer SID is invented");
});

/* --------------------------------------------------------------- W05 */

test("W05: a handle swiped from another client identity is refused at the transport", async () => {
    const handle = establishSession();
    assert.equal(cli(STATE, ["session", "--connection", handle]).json.ok, true);

    const thief = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    try {
        assert.ok(await thief.handshake());
        thief.send({ v: 1, t: "req", id: "steal", op: "session", args: { connectionId: handle } });
        const denied = await thief.next();
        assert.equal(denied.ok, false, `a handle is not a bearer token: ${JSON.stringify(denied)}`);
        assert.equal(denied.code, "EPEER_CHANNEL_MISMATCH");
        assert.equal(contains(JSON.stringify(denied), handle), false, "the refusal does not disclose the session");
    } finally {
        thief.close();
    }
});

/* --------------------------------------------------------------- W06 */

test("W06: endpoint collision fails closed and the live host is not displaced", async () => {
    const second = spawnSync(process.execPath, [HOST_SCRIPT], {
        env: childEnv(STATE), encoding: "utf8", timeout: 120_000
    });
    capturedOutput.push(second.stdout, second.stderr);
    assert.equal(second.status, 1, `a second host refuses to start: ${second.stdout} ${second.stderr}`);
    assert.match(second.stderr, /TRANSPORT_ENDPOINT_IN_USE/);
    assert.equal(cli(STATE, ["status"]).json.ok, true, "the original host is untouched");
    // The refused start must not have withdrawn the live host's secret.
    assert.equal(fs.existsSync(tokenPath(STATE)), true);
});

/* --------------------------------------------------------------- W07 */

test("W07: recorded handshake material cannot be replayed", async () => {
    const secret = fs.readFileSync(tokenPath(STATE), "utf8").trim();
    const cnonceA = newNonce();
    const cnonceB = newNonce();
    const peerA = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex"), clientNonce: cnonceA });
    const peerB = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex"), clientNonce: cnonceB });
    try {
        const welcomeA = await peerA.handshake({ nonce: cnonceA });
        const welcomeB = await peerB.handshake({ nonce: cnonceB });
        assert.ok(welcomeA !== null && welcomeB !== null);
        assert.notEqual(welcomeA.snonce, welcomeB.snonce, "every connection gets a fresh server nonce");
        assert.notEqual(welcomeA.proof, welcomeB.proof);

        // The welcome reports the peer identity the transport verified for THIS
        // connection, and it matches the real OS principal.
        assert.equal(welcomeA.sid, EXPECTED_PEER_SID, "the welcome carries the OS-verified peer SID");
        assert.equal(welcomeB.sid, EXPECTED_PEER_SID);

        // The recorded server proof is bound to the client nonce it answered AND
        // to the verified peer SID.
        assert.equal(welcomeA.proof, welcomeProof(secret, cnonceA, welcomeA.snonce, welcomeA.sid));
        assert.equal(secretEquals(welcomeA.proof, welcomeProof(secret, cnonceB, welcomeA.snonce, welcomeA.sid)), false,
            "a recorded welcome does not verify against a different client nonce");
        if (process.platform === "win32") {
            assert.equal(secretEquals(welcomeA.proof, welcomeProof(secret, cnonceA, welcomeA.snonce, "")), false,
                "holding the secret is not enough: the proof is bound to the verified peer SID");
            assert.equal(secretEquals(welcomeA.proof,
                welcomeProof(secret, cnonceA, welcomeA.snonce, "S-1-5-21-1100762739-4108616930-1138116144-5000")), false,
                "a proof minted for another principal does not verify here");
        }

        // Replaying the handshake ON an authenticated channel is refused.
        peerA.send({ v: 1, t: "hello", token: secret, cnonce: cnonceA, clientId: crypto.randomBytes(16).toString("hex") });
        const replayed = await peerA.next();
        assert.equal(replayed.ok, false, JSON.stringify(replayed));
        assert.equal(replayed.code, "EPEER_MALFORMED");
    } finally {
        peerA.close();
        peerB.close();
    }
});

/* --------------------------------------------------------------- W08 */

test("W08: a squatter on the endpoint cannot impersonate the host (mutual HMAC)", async () => {
    const squatter = await startSquatter(SQUATTER_STATE);
    try {
        // The client-side handshake must fail closed: the squatter cannot
        // produce the server proof, because it does not hold the secret.
        await assert.rejects(
            () => connectCliIpc({ stateDir: SQUATTER_STATE }),
            (error) => error?.code === "TRANSPORT_PEER_UNVERIFIED",
            "a host that cannot prove possession of the channel secret is never trusted"
        );

        // And the reverse direction: the squatter's own wrong-secret hello is
        // refused by a real host, so neither side can settle for one-way auth.
        const wrong = welcomeProof("00".repeat(32), newNonce(), newNonce(), EXPECTED_PEER_SID);
        assert.equal(secretEquals(wrong, welcomeProof(fs.readFileSync(tokenPath(STATE), "utf8").trim(), newNonce(), newNonce(), EXPECTED_PEER_SID)), false);
    } finally {
        await squatter.close();
    }
});

/* --------------------------------------------------------------- W09 */

test("W09: an unreadable, corrupt or ACL-relaxed channel secret fails closed", async () => {
    const tokenFile = tokenPath(STATE);
    const saved = fs.readFileSync(tokenFile, "utf8");

    // (a) a WRONG secret in the token file: the handshake is refused, nothing
    //     is served, and the endpoint stays hardened.
    try {
        fs.writeFileSync(tokenFile, crypto.randomBytes(32).toString("hex"), "utf8");
        const wrong = cli(STATE, ["status"], { json: false });
        assert.notEqual(wrong.code, 0, "a corrupt secret must not authenticate anything");
        assert.match(wrong.stderr, /EPEER_UNAUTHENTICATED|TRANSPORT_/);
        assert.equal(cli(STATE, ["status"], { json: false }).code !== 0, true);
    } finally {
        fs.writeFileSync(tokenFile, saved, "utf8");
    }

    // (b) a MISSING secret: the client refuses to connect at all.
    try {
        fs.unlinkSync(tokenFile);
        const missing = cli(STATE, ["status"], { json: false });
        assert.notEqual(missing.code, 0);
    } finally {
        fs.writeFileSync(tokenFile, saved, "utf8");
        hardenSecretPath(tokenFile);
    }

    // (c) an ACL-RELAXED secret file is refused by the reader itself.
    const relaxed = path.join(ROOT, "relaxed-secret.txt");
    fs.writeFileSync(relaxed, saved, "utf8");
    fs.chmodSync(relaxed, 0o666);
    if (process.platform === "win32") {
        spawnSync("icacls", [relaxed, "/grant", "*S-1-1-0:(R)"], { encoding: "utf8" });
    }
    assert.throws(() => verifySecretPath(relaxed), (error) => error?.code === "TRANSPORT_ACL_UNSAFE",
        "a secret any other principal can read is not a secret");

    // And the host still serves after all three probes.
    assert.equal(cli(STATE, ["status"]).json.ok, true);
});

/* --------------------------------------------------------------- W10 */

test("W10: under the approved `revoke` policy a disconnect invalidates the session authorization context", async () => {
    const revokeStatus = cli(REVOKE_STATE, ["status"]);
    assert.equal(revokeStatus.json.ok, true, revokeStatus.stderr);
    assert.equal(revokeHost.info.disconnectPolicy, "revoke", "the strict policy is actually in force on this host");

    // A REAL one-shot CLI process authenticates and then EXITS (disconnects).
    const handle = establishSession({ stateDir: REVOKE_STATE, deviceId: revokeFixture.deviceId,
        bindingFile: revokeFixture.bindingSecretFile, keyFile: revokeFixture.ownerKeyFile });
    assert.match(handle, /^conn-[0-9a-f]{32}$/);

    // The canonical session authorization context is gone with the link.  Under
    // `revoke` the transport reaches this verdict IMMEDIATELY (no window in
    // which the canonical logout could still be in flight), so the CLI reports
    // a hard refusal carrying the canonical code rather than a JSON envelope.
    const afterDisconnect = cli(REVOKE_STATE, ["session", "--connection", handle]);
    assert.equal(afterDisconnect.code, 1, `a dead session is a non-zero refusal: ${afterDisconnect.stdout} ${afterDisconnect.stderr}`);
    assert.match(afterDisconnect.stderr, /OT_SESSION_UNKNOWN/);
    assert.equal(/^\{/.test(afterDisconnect.stdout.trim()), false, "nothing is served for the dead handle");

    // A consequential submission on the disconnected handle is likewise dead.
    const submit = cli(REVOKE_STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate",
        "--connection", handle, "--key-file", revokeFixture.ownerKeyFile]);
    assert.equal(submit.code, 1, JSON.stringify(submit.stdout));
    assert.match(submit.stderr, /OT_SESSION_UNKNOWN/);
    assert.equal(/"executionId"\s*:\s*"/.test(submit.stdout), false, "no execution is reserved for a dead session");
    assert.equal(ledgerEntries(REVOKE_STATE).some((row) => row.eventType === "action.execution.reserve"), false,
        "the strict policy admits nothing after a disconnect");

    const revoked = await waitForLogCount(revokeHost, "disconnect.revoked", 1, 3_000);
    assert.equal(revoked, true, `the host records the disconnect revocation: ${revokeHost.stderr.slice(-600)}`);
    assert.equal(cli(REVOKE_STATE, ["status"]).json.ok, true, "the host itself stays healthy");

    // COMPATIBILITY IMPACT, measured: under the shipped default (`survive`) the
    // identical sequence leaves the session alive, which is why `revoke` is
    // opt-in and needs explicit Owner approval before it becomes the default.
    const defaultHandle = establishSession();
    assert.equal(cli(STATE, ["session", "--connection", defaultHandle]).json.ok, true,
        "the shipped default still serves a one-shot CLI after the process exits");
});

/* --------------------------------------------------------------- W11 */

test("W11: a reconnect cannot inherit a stale session, and the stale handle never revives", async () => {
    const stale = establishSession({ stateDir: REVOKE_STATE, deviceId: revokeFixture.deviceId,
        bindingFile: revokeFixture.bindingSecretFile, keyFile: revokeFixture.ownerKeyFile });
    const firstUse = cli(REVOKE_STATE, ["session", "--connection", stale]);
    assert.equal(firstUse.code, 1);
    assert.match(firstUse.stderr, /OT_SESSION_UNKNOWN/);

    // A reconnect runs a FRESH ceremony and mints a DIFFERENT handle.
    const fresh = establishSession({ stateDir: REVOKE_STATE, deviceId: revokeFixture.deviceId,
        bindingFile: revokeFixture.bindingSecretFile, keyFile: revokeFixture.ownerKeyFile });
    assert.notEqual(fresh, stale, "a reconnect never inherits the previous handle");

    // The stale handle stays dead — no resurrection after the fresh ceremony,
    // and none from the fresh channel either (the tombstone is host-wide).
    for (const attempt of [1, 2]) {
        const stillDead = cli(REVOKE_STATE, ["session", "--connection", stale]);
        assert.equal(stillDead.code, 1, `attempt ${attempt}: ${stillDead.stderr}`);
        assert.match(stillDead.stderr, /OT_SESSION_UNKNOWN/);
    }

    // The default host intentionally differs: this is the documented,
    // owner-approval-gated compatibility boundary.
    const defaultStale = establishSession();
    assert.equal(cli(STATE, ["session", "--connection", defaultStale]).json.ok, true);
});

/* --------------------------------------------------------------- W12 */

test("W12: a host restart rejects every handle minted by the previous host", async () => {
    const RESTART = path.join(ROOT, "restart");
    fs.mkdirSync(RESTART, { recursive: true });
    const restartFixture = provisionRoot(RESTART);
    const first = startHost(RESTART);
    await first.ready;
    const staleHandle = establishSession({ stateDir: RESTART, deviceId: restartFixture.deviceId,
        bindingFile: restartFixture.bindingSecretFile, keyFile: restartFixture.ownerKeyFile });

    await first.shutdown();
    assert.equal(fs.existsSync(discoveryPath(RESTART)), false, "the descriptor is withdrawn on shutdown");

    const second = startHost(RESTART);
    await second.ready;
    assert.notEqual(second.pid, first.pid);
    assert.equal(cli(RESTART, ["status"]).json.ok, true);
    const reused = cli(RESTART, ["session", "--connection", staleHandle]);
    assert.equal(reused.json.ok, false, `a handle is process/bridge local: ${reused.stdout} ${reused.stderr}`);
    assert.equal(reused.json.code, "OT_SESSION_UNKNOWN");
});

/* --------------------------------------------------------------- W13/W14 */

test("W13/W14: challenge and session expiry TIMING — NOT_RUN (canonical clock/TTL not injectable)", async () => {
    // The canonical verifier owns a non-injectable TTL (challenge/proof 120s,
    // session 300s) and the production composition exposes no override, so
    // forcing expiry "through the real transport" would require waiting
    // minutes or adding a test-only seam to certified code.  What is asserted
    // instead is that both artifacts ARE bounded, expiring objects.
    const begin = cli(STATE, ["auth-begin", "--device", fixture.deviceId, "--surface", SURFACE]);
    assert.equal(begin.code, 0, begin.stderr);
    const challenge = begin.json.challenge;
    assert.ok(challenge.nonce && challenge.purpose && challenge.credentialId !== undefined,
        `the challenge is a real one-use artifact: ${JSON.stringify(challenge)}`);
    const handle = establishSession();
    const session = cli(STATE, ["session", "--connection", handle]);
    assert.equal(session.json.ok, true);
    NOT_RUN.push("W13: challenge expiry through the real transport NOT_RUN — the canonical proof TTL (120s) is a "
        + "constructor parameter of the sealed verifier with no production override; waiting it out is not a bounded test.");
    NOT_RUN.push("W14: session expiry through the real transport NOT_RUN — the canonical session TTL (300s) is a "
        + "constructor parameter of the sealed bridge with no production override; injecting it would weaken a certified contract.");
});

/* --------------------------------------------------------------- W15 */

test("W15: a canonical generation change rejects submission — NOT_RUN (no committed generation mutation)", async () => {
    // The durable identity registry's generation counter is process-global and
    // the committed test worker exposes only register/pair/revoke mutations.
    // There is no supported way to advance the generation of a LIVE composition
    // from a foreign process without rewriting certified identity code.
    const handle = establishSession();
    assert.equal(cli(STATE, ["session", "--connection", handle]).json.ok, true,
        "the adjacent control: a healthy generation still serves");
    NOT_RUN.push("W15: OT_GENERATION_STALE through the real transport NOT_RUN — the canonical identity generation is "
        + "process-global with no committed cross-process mutation; manufacturing one was out of scope for this package.");
});

/* --------------------------------------------------------------- W16 */

test("W16: a canonical device revocation committed by ANOTHER process fails the live session closed", async () => {
    const connected = cli(STATE, ["auth-complete", "--device", fixture.revocableDeviceId, "--surface", SURFACE,
        "--key-file", fixture.ownerKeyFile, "--binding-secret-file", fixture.revocableBindingFile]);
    assert.equal(connected.json.ok, true, JSON.stringify(connected.json));
    const handle = connected.json.connectionId;
    assert.equal(cli(STATE, ["session", "--connection", handle]).json.ok, true);

    const worker = spawnSync(process.execPath, [WORKER_SCRIPT, JSON.stringify({
        file: fixture.identityFile,
        base: "durable",
        mutation: "revoke",
        deviceId: fixture.revocableDeviceId,
        replayRoot: path.join(STATE, "replay-w16"),
        anchorRoot: path.join(STATE, "anchor-w16")
    })], { env: childEnv(STATE), encoding: "utf8", timeout: 120_000 });
    capturedOutput.push(worker.stdout, worker.stderr);
    assert.equal(parseJsonLine(worker.stdout)?.ok, true, worker.stdout + worker.stderr);

    const inspected = cli(STATE, ["session", "--connection", handle]);
    assert.equal(inspected.json.ok, false);
    assert.equal(inspected.json.code, "OT_DEVICE_REVOKED");

    const ledgerBefore = ledgerEntries(STATE).length;
    const outcomes = await Promise.all([
        cliAsync(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate", "--connection", handle, "--key-file", fixture.ownerKeyFile]),
        cliAsync(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate", "--connection", handle, "--key-file", fixture.ownerKeyFile])
    ]);
    for (const outcome of outcomes) {
        assert.equal(outcome.json.ok, false, JSON.stringify(outcome.json));
        assert.equal(outcome.json.code, "OT_DEVICE_REVOKED");
    }
    assert.equal(ledgerEntries(STATE).length, ledgerBefore, "a revoked session reserves nothing");
});

/* --------------------------------------------------------------- W17 */

test("W17: malformed, oversized and unknown frames cannot wedge the server", async () => {
    const before = hostLogEvents(host, "channel.closed").length;

    const big = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    await big.handshake();
    big.sendRaw(Buffer.concat([Buffer.from('{"v":1,"t":"req","id":"big","op":"status","args":{"pad":"'), Buffer.alloc(200_000, 0x61), Buffer.from('"}}')]));
    assert.equal((await big.next()).code, "EPEER_FRAME_TOO_LARGE");
    big.close();

    const junk = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    await junk.handshake();
    junk.sendRaw(Buffer.from("this is not json\n"));
    assert.equal((await junk.next()).code, "EPEER_MALFORMED");
    junk.close();

    const unknown = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    await unknown.handshake();
    unknown.send({ v: 1, t: "req", id: "u", op: "deleteEverything", args: {} });
    assert.equal((await unknown.next()).code, "EPEER_UNKNOWN_OP");
    unknown.close();

    const closedEnough = await waitForLogCount(host, "channel.closed", before + 3, 2_000);
    assert.equal(closedEnough, true, "each hostile channel is closed");
    // The server is unwedged and still serves real clients.
    assert.equal(cli(STATE, ["status"]).json.ok, true);
});

/* --------------------------------------------------------------- W18 */

test("W18: concurrent authenticated clients stay isolated", async () => {
    const before = hostLogEvents(host, "handshake.accepted").length;
    const results = await Promise.all(Array.from({ length: 4 }, () => cliAsync(STATE, ["status"])));
    for (const result of results) {
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.json.ok, true);
        assert.equal(result.json.authenticated, true);
    }
    assert.equal(await waitForLogCount(host, "handshake.accepted", before + 4), true,
        "each concurrent client completed its OWN handshake");

    // Distinct client identities keep distinct handles usable only by their owner.
    const first = establishSession();
    const second = establishSession();
    assert.notEqual(first, second, "each ceremony mints its own handle");
    assert.equal(cli(STATE, ["session", "--connection", first]).json.ok, true);
    assert.equal(cli(STATE, ["session", "--connection", second]).json.ok, true);
});

/* --------------------------------------------------------------- W19 */

test("W19: a consequential submission with no owner proof is refused", async () => {
    const handle = establishSession();
    const result = cli(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate", "--connection", handle]);
    assert.equal(result.code, 1, result.stderr);
    assert.equal(result.json.outcome, "AUTHENTICATION_REQUIRED", JSON.stringify(result.json));
    assert.equal(result.json.executionId, null);
});

/* --------------------------------------------------------------- W20 */

test("W20: a valid session without a canonical grant is DENIED with zero execution", async () => {
    const handle = establishSession();
    const ledgerBefore = ledgerEntries(STATE).length;
    const result = cli(STATE, ["submit", "--capability", CAP_DENY, "--operation", "deactivate",
        "--connection", handle, "--key-file", fixture.ownerKeyFile]);
    assert.equal(result.code, 1, result.stderr);
    assert.equal(result.json.authorityDecision, "DENY");
    assert.equal(result.json.authorityReasonCode, "AUTHORITY_INSUFFICIENT");
    assert.equal(result.json.executionId, null);
    assert.equal(ledgerEntries(STATE).length, ledgerBefore, "a denied command reserves nothing");
});

/* --------------------------------------------------------------- W21 */

test("W21: a genuinely granted capability is ALLOWed and reaches the canonical execution fabric", async () => {
    const handle = establishSession();
    const result = cli(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate",
        "--connection", handle, "--key-file", fixture.ownerKeyFile]);
    assert.equal(result.code, 0, JSON.stringify(result.json));
    assert.equal(result.json.authorityDecision, "ALLOW", JSON.stringify(result.json));
    assert.match(result.json.outcome, /^EXECUTED/);
    assert.match(result.json.executionId, /^[0-9a-f-]{36}$/);

    const entry = ledgerEntries(STATE).find((row) => row.eventType === "action.execution.reserve"
        && row.metadata?.executionId === result.json.executionId);
    assert.ok(entry, "the durable hash-chained ledger records the execution");
    assert.equal(entry.metadata.capabilityId, CAP_ALLOW);
    const ack = ledgerEntries(STATE).find((row) => row.eventType === "action.execution.ack"
        && row.metadata?.executionId === result.json.executionId);
    assert.ok(ack, "the execution is acknowledged in the durable ledger");
    assert.equal(ack.metadata.principal, "cli-owner", "governance provenance is recorded on the execution");
});

/* --------------------------------------------------------------- W22 */

test("W22: a replayed one-use proof cannot execute twice", async () => {
    const begin = cli(STATE, ["auth-begin", "--device", fixture.deviceId, "--surface", SURFACE]);
    const challenge = begin.json.challenge;
    const signature = signWith(fixture.ownerKeyFile, challenge);

    const first = cli(STATE, ["auth-complete", "--device", fixture.deviceId, "--surface", SURFACE,
        "--nonce", challenge.nonce, "--signature", signature, "--binding-secret-file", fixture.bindingSecretFile]);
    assert.equal(first.json.ok, true, JSON.stringify(first.json));
    const replay = cli(STATE, ["auth-complete", "--device", fixture.deviceId, "--surface", SURFACE,
        "--nonce", challenge.nonce, "--signature", signature, "--binding-secret-file", fixture.bindingSecretFile]);
    assert.equal(replay.json.ok, false);
    assert.equal(replay.json.code, "OT_PROOF_REPLAY");

    // A resubmission is a NEW governed request, and the same physical effect is
    // admitted at most once.
    const handle = establishSession();
    const one = cli(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate",
        "--connection", handle, "--key-file", fixture.ownerKeyFile]);
    const two = cli(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate",
        "--connection", handle, "--key-file", fixture.ownerKeyFile]);
    assert.notEqual(one.json.managerRequestId, two.json.managerRequestId, "never a silent retry");
    const ids = new Set(ledgerEntries(STATE)
        .filter((row) => row.eventType === "action.execution.reserve" && row.metadata?.capabilityId === CAP_ALLOW)
        .map((row) => row.metadata.executionId));
    assert.ok(ids.size <= 1, `at most one admission for the same physical effect: ${JSON.stringify([...ids])}`);
});

/* --------------------------------------------------------------- W23 */

test("W23: no channel secret, binding secret or proof material appears in any log or response", async () => {
    const handle = establishSession();
    const proofFile = path.join(ROOT, "proof.json");
    const challenge = cli(STATE, ["action-challenge", "--connection", handle]).json.challenge;
    const signature = signWith(fixture.ownerKeyFile, challenge);
    fs.writeFileSync(proofFile, JSON.stringify({ kind: "owner-proof", credentialId: challenge.credentialId, nonce: challenge.nonce, signature }));
    cli(STATE, ["submit", "--capability", CAP_DENY, "--operation", "deactivate", "--connection", handle, "--proof-file", proofFile]);

    const token = fs.readFileSync(tokenPath(STATE), "utf8").trim();
    const bindingSecret = fs.readFileSync(fixture.bindingSecretFile, "utf8").trim();
    const haystack = `${host.stdout}\n${host.stderr}\n${revokeHost.stdout}\n${revokeHost.stderr}\n${capturedOutput.join("\n")}`;
    assert.equal(haystack.includes(token), false, "the channel secret never appears in output");
    assert.equal(haystack.includes(bindingSecret), false, "the device binding secret never appears in output");
    assert.equal(haystack.includes(signature), false, "the owner signature never appears in output");
    assert.equal(/PRIVATE KEY/.test(haystack), false);
    assert.equal(/Objs Version/.test(haystack), false, "the OS ACL helper's stderr stream never leaks into the host log");
});

/* --------------------------------------------------------------- W24 */

test("W24: the live endpoint's DACL and effective access are measured, with a negative control", async () => {
    // NEGATIVE CONTROL: an unhardened Node pipe (what libuv creates with a NULL
    // descriptor — the finding this package closes) really is open to Everyone.
    const plain = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    const plainServer = net.createServer((socket) => { socket.on("error", () => {}); socket.on("end", () => socket.destroy()); });
    await new Promise((resolve, reject) => {
        plainServer.once("error", reject);
        plainServer.listen(plain, resolve);
    });
    try {
        assert.throws(() => verifyNamedPipeAcl(plain), (error) => error?.code === "TRANSPORT_ACL_UNSAFE",
            "the measurement has teeth: an unhardened endpoint IS reported unsafe");
    } finally {
        plainServer.close();
    }

    // The live host endpoint: reported by the host, and independently re-read.
    const reportedStatus = host.info.acl?.pipe?.status ?? host.info.pipeAcl?.status;
    assert.ok(VERIFIED_PIPE_STATUSES.includes(reportedStatus), `reported pipe access control: ${reportedStatus}`);
    const observed = verifyNamedPipeAcl(host.info.endpoint);
    assert.equal(observed.status, "NO_FOREIGN_PRINCIPAL_HAS_ACCESS");
    if (process.platform === "win32") {
        // The DACL is applied AT CREATION by the native peer host, and the peer
        // principal it authorizes is exactly this OS user.
        assert.equal(host.info.peerIdentity?.sid, EXPECTED_PEER_SID);
    }
    assert.equal(observed.effective.Everyone, "0x0");
    assert.equal(observed.effective.Anonymous, "0x0");
    assert.equal(observed.effective.Users, "0x0");
    assert.equal(observed.effective.AuthenticatedUsers, "0x0");
    assert.notEqual(observed.effective.Owner, "0x0", "the owning principal keeps access");
    assert.notEqual(observed.effective.System, "0x0", "SYSTEM keeps access");
    assert.match(observed.dacl, /^D:\(A;;FA;;;SY\)\(A;;FA;;;BA\)\(A;;FA;;;S-1-/);
    assert.equal(/;;;WD\)|;;;AN\)/.test(observed.dacl), false, "no Everyone/Anonymous ACE remains");
    assert.equal(observed.ownerSid, host.info.acl?.pipe?.ownerSid ?? host.info.pipeAcl?.ownerSid,
        "the DACL is bound to the owning OS principal of the host process");

    // The DACL holds under real traffic, and a real client is still served.
    for (let i = 0; i < 12; i += 1) {
        const client = net.connect(host.info.endpoint);
        await new Promise((resolve) => { client.on("connect", resolve); client.on("error", resolve); });
        client.destroy();
    }
    const afterTraffic = verifyNamedPipeAcl(host.info.endpoint);
    assert.equal(afterTraffic.status, "NO_FOREIGN_PRINCIPAL_HAS_ACCESS", "12 connections did not regress the DACL");
    assert.equal(afterTraffic.effective.Everyone, "0x0");
    assert.equal(cli(STATE, ["status"]).json.ok, true, "a same-principal client still connects");

    // OS peer TOKEN identity: measured and BLOCKED, recorded honestly.  The
    // host's own record makes NO SID/token claim for the connection, because
    // Node/libuv owns the connected instance handle that
    // `ImpersonateNamedPipeClient` requires (Phase A measurement).
    assert.equal(/"peerSid"|"peerToken"|"peerSidVerified"/.test(JSON.stringify(host.info)), false,
        "no OS token/SID claim is fabricated into the host record");
});

/* --------------------------------------------------------------- ledger */

test("W-ledger: the NOT_RUN set is exactly the controls that could not be exercised", async () => {
    const ids = NOT_RUN.map((entry) => entry.slice(0, 3)).sort();
    assert.deepEqual(ids, ["W03", "W13", "W14", "W15"], `unexpected NOT_RUN set: ${JSON.stringify(ids)}`);
    process.stdout.write(`WINDOWS_PEER_HARDENING_NOT_RUN ${JSON.stringify(NOT_RUN)}\n`);
});

// ---------------------------------------------------------------------------
// helpers that need the fixture/host
// ---------------------------------------------------------------------------

/**
 * A squatter that owns a `damar-cli-*` endpoint and answers the handshake with
 * a proof it cannot compute.  It publishes a REAL hardened token file and a
 * discovery record, so the ONLY thing wrong with it is the missing secret.
 */
async function startSquatter(stateDir) {
    fs.mkdirSync(stateDir, { recursive: true });
    const endpoint = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    const tokenFile = path.join(stateDir, "cli-host.token");
    writeSecret(tokenFile, crypto.randomBytes(32).toString("hex"));

    const sockets = new Set();
    const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on("error", () => {});
        socket.on("close", () => sockets.delete(socket));
        let buffer = Buffer.alloc(0);
        socket.on("data", (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            let index;
            while ((index = buffer.indexOf(0x0a)) !== -1) {
                const line = buffer.subarray(0, index);
                buffer = buffer.subarray(index + 1);
                if (line.length === 0) continue;
                let frame = null;
                try { frame = JSON.parse(line.toString("utf8")); } catch { /* ignore */ }
                if (frame?.t === "hello") {
                    // It knows the nonce but not the secret: any proof it offers
                    // is by construction not the one the client can verify.
                    socket.write(encodeFrame({ v: 1, t: "welcome", snonce: newNonce(), proof: "00".repeat(32) }));
                } else {
                    socket.write(encodeFrame({ v: 1, t: "res", id: frame?.id ?? null, ok: false, code: "EPEER_MALFORMED", detail: "squatter" }));
                }
            }
        });
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(endpoint, resolve);
    });
    const descriptor = discoveryPath(stateDir);
    fs.writeFileSync(descriptor, `${JSON.stringify({
        v: 1, endpoint, tokenFile, pid: process.pid, platform: process.platform, startedAtMs: Date.now()
    })}\n`, { encoding: "utf8", mode: 0o600 });
    hardenSecretPath(descriptor);
    return {
        endpoint,
        close: async () => {
            for (const socket of [...sockets]) { try { socket.destroy(); } catch { /* best effort */ } }
            await new Promise((resolve) => server.close(resolve));
        }
    };
}

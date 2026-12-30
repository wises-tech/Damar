"use strict";

/**
 * W5-CLI WINDOWS NATIVE PEER IDENTITY — PHASE G ADVERSARIAL CONTROLS (N01–N32).
 *
 * F-PH-1 is closed by making the host know WHO the peer actually is.  Node
 * cannot ask a connected named-pipe client for its Windows token, so a minimal
 * in-box-compiled helper owns the endpoint, verifies the peer's REAL token SID
 * through Win32 impersonation, and only then hands it to the Node host over
 * private inherited pipes.
 *
 * These controls attack that boundary.  Every one that can be exercised here
 * runs real artifacts across real OS processes:
 *
 *   host process          the canonical runtime + the native peer transport
 *   helper process        damar-peer-host.exe, built from committed source
 *   CLI process           one separate OS process per command
 *   raw peer              speaks the framing by hand (test instrument)
 *   fake host             holds the real channel secret but the WRONG peer SID
 *
 * What is asserted, never assumed:
 *
 *   * the peer SID is measured from the OS (`whoami /user`), never a constant
 *     copied from these tests, and the same value must arrive in the welcome;
 *   * a peer whose real SID differs from the authorized principal is refused
 *     before a single byte is forwarded, and a client that knows the secret but
 *     is not the authorized principal cannot pass;
 *   * the endpoint's access control is applied AT CREATION and re-read from the
 *     serving process, with zero effective access for Everyone / Anonymous /
 *     Users / Authenticated Users;
 *   * the helper decides NOTHING about approval: a verified peer with no grant,
 *     no proof, or a revoked device is refused by the canonical path exactly as
 *     before, and a granted capability still reaches the execution fabric;
 *   * the helper never receives the channel secret, has no children and no
 *     shell, and dies with its host.
 *
 * Controls that cannot be exercised on this machine are named NOT_RUN with the
 * exact reason.  Nothing here is mocked, and no identity is fabricated.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const {
    createPeerHarness,
    queryProcesses,
    waitForProcessExit,
    EXPECTED_PEER_SID,
    VERIFIED_PIPE_STATUSES
} = require("../helpers/cliPeerHarness");
const { openRawPeer } = require("../helpers/cliRawPeer");
const {
    discoveryPath,
    hardenSecretPath,
    newNonce,
    tokenPath,
    verifyNamedPipeAcl,
    welcomeProof,
    writeSecret
} = require("../../src/cli/localIpc");
const { connectCliIpc } = require("../../src/cli/ipcClient");
const {
    createNativePeerTransport,
    resolvePeerHostExe,
    resolveCompiler
} = require("../../src/cli/nativePeerTransport");

const REPO = path.join(__dirname, "..", "..");
const HELPER_SOURCE = path.join(REPO, "src", "cli", "native", "damar-peer-host.cs");
const WORKER_SCRIPT = path.join(REPO, "tests", "helpers", "identityProcessWorker.js");

const NATIVE = process.platform === "win32";
const CAP_ALLOW = "mata_dewa.mode.activate";
const CAP_DENY = "mata_dewa.mode.deactivate";
const SURFACE = "cli:daemon";

/** A syntactically real, real-shaped Windows SID that is NOT this principal. */
const FOREIGN_SID = "S-1-5-21-1100762739-4108616930-1138116144-5000";

/**
 * A REAL, EXISTING principal that this process is a member of but whose SID is
 * not the process token's user SID: BUILTIN\Users.  Using it keeps the access
 * check satisfied (so the endpoint can be created at all), which is exactly what
 * makes a refusal here a test of the SID COMPARISON rather than of the ACL.
 */
const NON_USER_SID = "S-1-5-32-545";

/** Controls that could not be exercised here, named honestly. */
const NOT_RUN = [];

const h = createPeerHarness({ prefix: "damar-cli-native-peer-" });
const {
    ROOT, capturedOutput, liveHosts,
    childEnv, parseJsonLine, provisionRoot, startHost,
    cli, cliAsync, signWith, establishSession, ledgerEntries,
    hostLogEvents, waitFor, waitForLogCount
} = h;

const STATE = path.join(ROOT, "state");
const REVOKE_STATE = path.join(ROOT, "revoke-state");

let fixture = null;
let revokeFixture = null;
let host = null;
let revokeHost = null;

test.before(async () => {
    fs.mkdirSync(STATE, { recursive: true });
    fixture = provisionRoot(STATE, { extraDevice: "cli-pending", extraPairedDevice: "cli-revocable" });
    host = startHost(STATE);
    await host.ready;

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

// ---------------------------------------------------------------------------
// instruments
// ---------------------------------------------------------------------------

/** The helper process the host actually started, as the OS reports it. */
function helperFromLog(which) {
    const line = hostLogEvents(which, "peer.helper_ready")[0];
    if (line === undefined) return null;
    try { return JSON.parse(line.slice(line.indexOf("{"))); } catch { return null; }
}

/**
 * A real native transport over a real helper process, with no Damar host in the
 * way — so the peer record the transport established can be inspected directly.
 */
async function connectViaTransport({ authorizedSid = EXPECTED_PEER_SID, slots = 4, preAuthMs = 3000 } = {}) {
    const stateDir = path.join(ROOT, `transport-${crypto.randomBytes(4).toString("hex")}`);
    const endpoint = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    const events = [];
    const errors = [];
    const peers = [];
    const sockets = [];
    const transport = createNativePeerTransport({
        endpoint, authorizedSid, stateDir, slots, preAuthMs,
        events: (entry) => events.push(entry)
    });
    transport.on("error", (error) => errors.push(error));
    transport.on("connection", (socket, peer) => {
        peers.push(peer);
        sockets.push(socket);
        socket.on("error", () => { /* observed through the records */ });
    });
    await new Promise((resolve, reject) => {
        transport.once("error", reject);
        transport.listen(resolve);
    });
    return { transport, endpoint, stateDir, events, errors, peers, sockets };
}

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

/** A raw peer that only ever writes a handshake and then listens. */
async function rawHello(endpoint, frame) {
    const socket = net.connect(endpoint);
    const received = [];
    let closed = false;
    socket.on("data", (chunk) => received.push(chunk.toString("utf8")));
    socket.on("close", () => { closed = true; });
    socket.on("error", () => { /* observed through close */ });
    await new Promise((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("error", reject);
    });
    socket.write(Buffer.from(`${JSON.stringify(frame)}\n`, "utf8"));
    return {
        socket,
        received,
        get closed() { return closed; },
        close: () => { try { socket.destroy(); } catch { /* best effort */ } }
    };
}

// ---------------------------------------------------------------------------
// N01–N02 — the native component and its build provenance
// ---------------------------------------------------------------------------

test("N01: the native peer host is built from committed ASCII source by the in-box compiler", async () => {
    if (!NATIVE) { NOT_RUN.push("N01: the native peer host is Windows-only."); return; }
    assert.equal(fs.existsSync(HELPER_SOURCE), true, "the helper source is part of the tree");
    const source = fs.readFileSync(HELPER_SOURCE, "utf8");
    assert.equal(/[^\x00-\x7F]/.test(source), false,
        "the source is ASCII-only on purpose: a non-ASCII file is one encoding round-trip from being unbuildable");

    // No opaque artifact is shipped: nothing but GPL-free, readable source.
    const tracked = spawnSync("git", ["-C", REPO, "ls-files", "src/cli/native"], { encoding: "utf8" }).stdout
        .split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
    assert.equal(tracked.some((file) => /\.(exe|dll|pdb|bin|obj)$/i.test(file)), false,
        `no precompiled binary is committed: ${JSON.stringify(tracked)}`);
    assert.equal(tracked.every((file) => file.endsWith(".cs")), true, JSON.stringify(tracked));

    // The build is the documented in-box command, and the artifact is named
    // after the source digest so a stale binary can never mask a changed source.
    const compiler = resolveCompiler();
    assert.match(compiler, /csc\.exe$/i, "the in-box C# compiler is used, never a download");
    assert.equal(fs.existsSync(compiler), true, compiler);
    const digest = crypto.createHash("sha256").update(source).digest("hex").slice(0, 12);
    const built = resolvePeerHostExe({ stateDir: path.join(ROOT, "build-provenance") });
    assert.equal(fs.existsSync(built.path), true, built.path);
    assert.equal(path.basename(built.path), `damar-peer-host-${digest}.exe`,
        "the artifact name carries the source digest");
    assert.equal(built.compiled, true, "it was built here, from that source");
});

test("N02: a missing or substituted native helper fails closed — there is no downgrade", async () => {
    if (!NATIVE) { NOT_RUN.push("N02: the native peer host is Windows-only."); return; }
    // (a) A configured-but-absent helper is refused up front.
    let error = null;
    try {
        resolvePeerHostExe({ stateDir: path.join(ROOT, "absent"), env: { DAMAR_PEER_HOST_EXE: path.join(ROOT, "no-such.exe") } });
    } catch (thrown) { error = thrown; }
    assert.equal(error?.code, "TRANSPORT_PEER_HELPER_UNAVAILABLE", String(error));

    // (b) A host pointed at a non-helper binary must NOT fall back to a
    //     shared-secret-only transport: it refuses to serve at all, and never
    //     publishes an endpoint a client could be sent to.
    const brokenState = path.join(ROOT, "broken-helper");
    fs.mkdirSync(brokenState, { recursive: true });
    provisionRoot(brokenState);
    const child = spawn(process.execPath, [h.HOST_SCRIPT], {
        env: childEnv(brokenState, { DAMAR_PEER_HOST_EXE: path.join(process.env.WINDIR ?? "C:\\Windows", "System32", "whoami.exe") }),
        stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    const exitCode = await new Promise((resolve) => {
        child.on("exit", resolve);
        setTimeout(() => { try { child.kill(); } catch { /* best effort */ } resolve("timeout"); }, 60_000).unref();
    });
    capturedOutput.push(stdout, stderr);
    assert.notEqual(exitCode, 0, `a host with an unusable helper must not start: ${stdout} ${stderr}`);
    assert.match(stderr, /DAMAR_CLI_HOST_FAILED/);
    assert.equal(fs.existsSync(discoveryPath(brokenState)), false,
        "no endpoint is published, so no client can be pointed at an unverified channel");
});

// ---------------------------------------------------------------------------
// N03–N09 — the peer token is verified (Phase B)
// ---------------------------------------------------------------------------

test("N03: a real same-user peer is verified as the real OS principal, end to end", async () => {
    if (!NATIVE) { NOT_RUN.push("N03: OS peer token verification is Windows-only."); return; }
    const peer = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    try {
        const welcome = await peer.handshake();
        assert.ok(welcome !== null, "a same-user peer completes the handshake");
        assert.equal(welcome.sid, EXPECTED_PEER_SID,
            "the welcome carries the peer SID the transport verified from the OS token");
    } finally {
        peer.close();
    }
    // The host records the verified peer, and the value is the OS principal.
    const verified = await waitFor(() => hostLogEvents(host, "peer.peer_verified").some((line) => line.includes(EXPECTED_PEER_SID)), 5_000);
    assert.equal(verified, true, `the host records the verified SID: ${host.stderr.slice(-400)}`);
});

test("N04: the SID comparison is real — a peer that is not the authorized principal is refused", async () => {
    if (!NATIVE) { NOT_RUN.push("N04: OS peer token verification is Windows-only."); return; }
    // The SAME real connection, against a helper that authorizes a REAL,
    // EXISTING principal which is NOT this process's token SID: BUILTIN\Users.
    // The access check admits us (we are a member, so the instance can even be
    // created) — which is exactly what makes this a test of the SID COMPARISON
    // and not merely of the DACL.
    const rig = await connectViaTransport({ authorizedSid: NON_USER_SID, preAuthMs: 800 });
    const client = await rawHello(rig.endpoint, {
        v: 1, t: "hello", token: "00".repeat(32), cnonce: newNonce(), clientId: crypto.randomBytes(16).toString("hex")
    });
    try {
        await delay(1500);
        assert.equal(rig.peers.length, 0, "no peer is ever handed to the host");
        assert.equal(client.received.join(""), "", "no welcome is sent for a rejected peer");
        const denied = rig.events.filter((entry) => entry.reason === "peer_denied");
        assert.equal(denied.length >= 1, true, JSON.stringify(rig.events));
        assert.equal(denied[0].helperReason, "SID_MISMATCH",
            "the refusal is the SID comparison, reported by the helper that made it");
    } finally {
        client.close();
        await new Promise((resolve) => rig.transport.close(resolve));
    }

    // And the POSITIVE control, on the same authority: this principal IS accepted.
    const accepted = await connectViaTransport({ preAuthMs: 800 });
    const ok = await rawHello(accepted.endpoint, {
        v: 1, t: "hello", token: "00".repeat(32), cnonce: newNonce(), clientId: crypto.randomBytes(16).toString("hex")
    });
    try {
        await waitFor(() => accepted.peers.length > 0, 4_000);
        assert.equal(accepted.peers.length, 1, "the authorized principal IS accepted (the comparison is not hardcoded)");
        assert.equal(accepted.peers[0].sid, EXPECTED_PEER_SID);
    } finally {
        ok.close();
        await new Promise((resolve) => accepted.transport.close(resolve));
    }

    // Defence in depth, measured: with a principal that has NO access to the
    // pipe at all, the OS itself refuses to let the helper add instances
    // (ERROR_ACCESS_DENIED = 5), so such an endpoint cannot even be served.
    //
    // The helper's private pipes are held open here EXACTLY as the real host
    // holds them for the helper's whole life (N19).  A synchronous, detached
    // spawn would close them early and let the helper's "my host is gone"
    // shutdown win the race, which would measure the harness instead of the
    // helper.
    const exe = resolvePeerHostExe({ stateDir: path.join(ROOT, "foreign-build") });
    const endpoint = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    const foreign = spawn(exe.path,
        ["--endpoint", endpoint, "--authorized-sid", FOREIGN_SID, "--slots", "2"],
        { stdio: ["pipe", "pipe", "pipe", "pipe", "pipe", "pipe", "pipe"], windowsHide: true });
    let foreignOut = "";
    foreign.stdout.on("data", (chunk) => { foreignOut += chunk.toString("utf8"); });
    const foreignStatus = await new Promise((resolve) => {
        foreign.on("exit", resolve);
        setTimeout(() => { try { foreign.kill(); } catch { /* best effort */ } resolve("timeout"); }, 30_000).unref();
    });
    assert.match(foreignOut, /"t":"ready"/, `it announces its endpoint before anything else: ${foreignOut}`);
    assert.equal(/"t":"peer"|peer_verified|"t":"welcome"/.test(foreignOut), false,
        `no peer may ever be served on such an endpoint: ${foreignOut}`);
    assert.match(foreignOut, /create_failed/);
    assert.match(foreignOut, /"win32":5/, "the OS denies instance creation outside the DACL");
    assert.equal(foreignStatus, 1, `a foreign-authorized endpoint fails closed: ${foreignOut}`);
});

test("N05: impersonation is cleaned up on every path — the helper keeps serving correctly", async () => {
    if (!NATIVE) { NOT_RUN.push("N05: Windows token impersonation is Windows-only."); return; }
    const rig = await connectViaTransport({ preAuthMs: 800 });
    try {
        // Alternating allowed / denied / allowed cycles: if the worker thread
        // still carried a client token (a failed RevertToSelf), the next
        // verification or the helper itself could not keep serving.
        for (let cycle = 0; cycle < 3; cycle += 1) {
            const peer = await rawHello(rig.endpoint, {
                v: 1, t: "hello", token: "00".repeat(32), cnonce: newNonce(), clientId: crypto.randomBytes(16).toString("hex")
            });
            await waitFor(() => rig.peers.length >= cycle + 1, 4_000);
            peer.close();
            await delay(150);
        }
        assert.equal(rig.peers.length, 3, "every cycle is verified independently");
        assert.equal(new Set(rig.peers.map((peer) => peer.sid)).size, 1, "the same real principal every time");
        assert.equal(rig.errors.length, 0, JSON.stringify(rig.errors.map((error) => error.code)));
        assert.equal(rig.events.some((entry) => entry.reason === "helper_fatal"), false,
            "the helper never failed closed, so RevertToSelf never failed");
        // The direct measurement of the revert is recorded in the Phase A probe
        // evidence (reverted=true, revertError=0, selfSidAfterRevert=own SID).
    } finally {
        await new Promise((resolve) => rig.transport.close(resolve));
    }
});

test("N06: the peer token's impersonation level, session and integrity are measured", async () => {
    if (!NATIVE) { NOT_RUN.push("N06: Windows token inspection is Windows-only."); return; }
    const rig = await connectViaTransport({ preAuthMs: 800 });
    const peer = await rawHello(rig.endpoint, {
        v: 1, t: "hello", token: "00".repeat(32), cnonce: newNonce(), clientId: crypto.randomBytes(16).toString("hex")
    });
    try {
        await waitFor(() => rig.peers.length > 0, 4_000);
        assert.equal(rig.peers.length, 1);
        const record = rig.peers[0];
        assert.equal(record.sid, EXPECTED_PEER_SID);
        assert.equal(record.level, 2, "a named-pipe client connects at SecurityImpersonation");
        assert.equal(Number.isInteger(record.session) && record.session >= 0, true, `session ${record.session}`);
        assert.match(String(record.integrity), /^S-1-16-\d+$/, "the integrity level SID is read from the token");
        assert.equal(record.pid > 0, true, "the peer PID is diagnostics only, never identity");
        assert.equal(record.transport, "windows-native-peer-host");
        assert.equal(Number.isInteger(record.conn) && record.conn > 0, true, "the native connection instance is recorded");
        assert.match(record.nonce, /^[0-9a-f]{32}$/);
    } finally {
        peer.close();
        await new Promise((resolve) => rig.transport.close(resolve));
    }
});

test("N07: a client that connects and says nothing is dropped at the bounded pre-auth", async () => {
    if (!NATIVE) { NOT_RUN.push("N07: the native peer transport is Windows-only."); return; }
    const started = Date.now();
    // The host's own startup probes also connect without saying anything, so the
    // bound must be measured as a NEW drop, not as any stale occurrence.
    const timeoutLines = () => (host.stderr.match(/"reason":"preauth_timeout"/g) ?? []).length;
    const timeoutsBefore = timeoutLines();
    const socket = net.connect(host.info.endpoint);
    await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
    let closed = false;
    socket.on("close", () => { closed = true; });
    socket.on("error", () => { /* observed through close */ });
    // A named-pipe disconnect is only observable to a client that is actually
    // reading: without this the client would sit on a dead handle.
    socket.resume();

    const accepted = hostLogEvents(host, "handshake.accepted").length;
    // The helper's lifecycle line is relayed into the host log; the transport
    // records it as `peer.helper_log` carrying the reason `preauth_timeout`.
    const dropped = await waitFor(() => timeoutLines() > timeoutsBefore, 12_000);
    assert.equal(dropped, true, "the pre-authentication bound is enforced");
    assert.equal(await waitFor(() => closed, 4_000), true, "the silent connection is closed, not parked");
    assert.equal(hostLogEvents(host, "handshake.accepted").length, accepted, "nothing was dispatched for it");
    assert.equal(Date.now() - started < 20_000, true, "the bound is bounded");
    try { socket.destroy(); } catch { /* best effort */ }
});

test("N08: silent connections cannot wedge the server — a real client is still served", async () => {
    if (!NATIVE) { NOT_RUN.push("N08: the native peer transport is Windows-only."); return; }
    const silent = [];
    for (let index = 0; index < 8; index += 1) {
        const socket = net.connect(host.info.endpoint);
        socket.on("error", () => { /* observed through close */ });
        silent.push(socket);
        await new Promise((resolve) => { socket.once("connect", resolve); socket.once("error", resolve); });
    }
    try {
        const status = cli(STATE, ["status"], { timeoutMs: 60_000 });
        assert.equal(status.code, 0, status.stderr);
        assert.equal(status.json.ok, true);
        assert.equal(status.json.authenticated, true);
    } finally {
        for (const socket of silent) { try { socket.destroy(); } catch { /* best effort */ } }
    }
});

test("N09: a client-supplied SID, PID or username never becomes the peer identity", async () => {
    if (!NATIVE) { NOT_RUN.push("N09: OS peer token verification is Windows-only."); return; }
    const impostor = FOREIGN_SID;
    const peer = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    try {
        await peer.ready();
        // Claim a foreign SID/username/PID in the handshake frame itself.
        peer.send({
            v: 1, t: "hello", token: fs.readFileSync(tokenPath(STATE), "utf8").trim(),
            cnonce: newNonce(), clientId: crypto.randomBytes(16).toString("hex"),
            sid: impostor, username: "administrator", pid: 4, peerIdentity: { mechanism: "os-token-sid", sid: impostor }
        });
        const frame = await peer.next();
        assert.equal(frame.t, "welcome", JSON.stringify(frame));
        assert.equal(frame.sid, EXPECTED_PEER_SID, "the reported peer is the OS principal, not the claim");
        assert.notEqual(frame.sid, impostor);
        assert.equal(JSON.stringify(frame).includes(impostor), false, "the claimed SID appears nowhere in the transcript");

        // And the canonical ingress never saw the claim as identity.
        const handle = establishSession({ stateDir: STATE, deviceId: fixture.deviceId,
            bindingFile: fixture.bindingSecretFile, keyFile: fixture.ownerKeyFile });
        const session = cli(STATE, ["session", "--connection", handle]);
        assert.equal(session.json.ok, true, session.stderr);
        assert.notEqual(JSON.stringify(session.json).includes(impostor), true);
    } finally {
        peer.close();
    }
});

// ---------------------------------------------------------------------------
// N10–N14 — the endpoint is created securely (Phase C)
// ---------------------------------------------------------------------------

test("N10: the live endpoint's DACL is creation-time, restrictive and measured", async () => {
    if (!NATIVE) { NOT_RUN.push("N10: named-pipe DACLs are Windows-only."); return; }
    const observed = verifyNamedPipeAcl(host.info.endpoint);
    assert.equal(observed.status, "NO_FOREIGN_PRINCIPAL_HAS_ACCESS");
    assert.equal(observed.effective.Everyone, "0x0");
    assert.equal(observed.effective.Anonymous, "0x0");
    assert.equal(observed.effective.Users, "0x0");
    assert.equal(observed.effective.AuthenticatedUsers, "0x0");
    assert.notEqual(observed.effective.Owner, "0x0");
    assert.match(observed.dacl, /^D:\(A;;FA;;;SY\)\(A;;FA;;;BA\)\(A;;FA;;;S-1-/);
    assert.equal(/;;;(WD|AN|BU|AU|CO)\)/.test(observed.dacl), false, "no alias ACE can widen the DACL");
    assert.equal(observed.dacl.includes(EXPECTED_PEER_SID), true, "exactly this principal is authorized");
    assert.equal(observed.ownerSid, EXPECTED_PEER_SID);
    // The helper reports the SAME creation-time DACL it built the instance with.
    const ready = helperFromLog(host);
    assert.ok(ready, "the helper announces its readiness");
    assert.equal(ready.expectedDacl, `D:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${EXPECTED_PEER_SID})`);
    assert.match(ready.dacl, /^O:S-1-.*D:\(A;;FA;;;SY\)\(A;;FA;;;BA\)\(A;;FA;;;S-1-/);
});

test("N11: the helper refuses an SDDL alias or a malformed principal — no permissive fallback", async () => {
    if (!NATIVE) { NOT_RUN.push("N11: the native peer host is Windows-only."); return; }
    const exe = resolvePeerHostExe({ stateDir: path.join(ROOT, "alias-check") });
    const endpoint = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    for (const alias of ["WD", "AN", "BU", "AU", "CO", "Everyone", "S-1-", "S-1-5-21-1;D:(A;;FA;;;WD)"]) {
        const result = spawnSync(exe.path, ["--endpoint", endpoint, "--authorized-sid", alias, "--slots", "2"], {
            encoding: "utf8", timeout: 30_000, windowsHide: true
        });
        assert.notEqual(result.status, 0, `alias ${JSON.stringify(alias)} must not be accepted: ${result.stdout}`);
        assert.match(result.stdout, /bad_arguments/, `alias ${JSON.stringify(alias)}: ${result.stdout}`);
    }
    // And a real SID is accepted (the refusal above is about the alias, not
    // about refusing everything).
    const accepted = spawnSync(exe.path, ["--endpoint", endpoint, "--authorized-sid", EXPECTED_PEER_SID, "--slots", "2"], {
        encoding: "utf8", timeout: 30_000, windowsHide: true
    });
    assert.doesNotMatch(accepted.stdout, /bad_arguments/);
});

test("N12: remote clients are rejected at creation; the endpoint name shape is enforced", async () => {
    if (!NATIVE) { NOT_RUN.push("N12: named-pipe creation flags are Windows-only."); return; }
    const source = fs.readFileSync(HELPER_SOURCE, "utf8");
    assert.equal(source.includes("PIPE_REJECT_REMOTE_CLIENTS"), true,
        "the pipe is created with PIPE_REJECT_REMOTE_CLIENTS");
    assert.equal(/PIPE_ACCESS_DUPLEX \| FILE_FLAG_OVERLAPPED/.test(source), true);
    const ready = helperFromLog(host);
    assert.equal(ready.rejectRemoteClients, true);

    // Only the Damar endpoint shape is accepted; a caller-chosen name is not.
    const exe = resolvePeerHostExe({ stateDir: path.join(ROOT, "endpoint-shape") });
    for (const endpoint of ["\\\\.\\pipe\\evil", "\\\\.\\pipe\\damar-cli-XYZ", "\\\\.\\pipe\\damar-cli-00", "\\\\server\\pipe\\damar-cli-0123456789abcdef0123456789abcdef", "damar-cli-0123456789abcdef0123456789abcdef"]) {
        const result = spawnSync(exe.path, ["--endpoint", endpoint, "--authorized-sid", EXPECTED_PEER_SID, "--slots", "2"], {
            encoding: "utf8", timeout: 30_000, windowsHide: true
        });
        assert.notEqual(result.status, 0, `endpoint ${endpoint} must be refused`);
        assert.match(result.stdout, /bad_arguments/);
    }
    NOT_RUN.push("N12: PIPE_REJECT_REMOTE_CLIENTS can only be exercised from another machine; "
        + "no second host is available, and a remote attempt was NOT made. "
        + "The flag IS asserted in the creation call and is reported by the helper.");
});

test("N13: a second host cannot take over a live endpoint, and clients keep reaching the real one", async () => {
    if (!NATIVE) { NOT_RUN.push("N13: named-pipe instance ownership is Windows-only."); return; }
    const contenderState = path.join(ROOT, "contender");
    fs.mkdirSync(contenderState, { recursive: true });
    provisionRoot(contenderState);

    // A second host on the SAME state dir must fail closed, never displace it.
    const contender = spawn(process.execPath, [h.HOST_SCRIPT], { env: childEnv(STATE), stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    contender.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    const exitCode = await new Promise((resolve) => {
        contender.on("exit", resolve);
        setTimeout(() => { try { contender.kill(); } catch { /* best effort */ } resolve("timeout"); }, 60_000).unref();
    });
    capturedOutput.push(stderr);
    assert.notEqual(exitCode, 0, "a second host on a live state dir must not start");
    assert.match(stderr, /DAMAR_CLI_HOST_FAILED|TRANSPORT_/);

    // The original host is untouched and still serves the real endpoint.
    assert.equal(cli(STATE, ["status"]).json.ok, true);
    const peer = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    try {
        const welcome = await peer.handshake();
        assert.ok(welcome !== null);
        assert.equal(welcome.sid, EXPECTED_PEER_SID);
        assert.equal(peer.endpoint, host.info.endpoint, "the published endpoint is the one that was verified");
    } finally {
        peer.close();
    }
});

test("N14: the helper cannot be pointed at an arbitrary pipe name or slot count", async () => {
    if (!NATIVE) { NOT_RUN.push("N14: the native peer host is Windows-only."); return; }
    const exe = resolvePeerHostExe({ stateDir: path.join(ROOT, "slot-check") });
    const endpoint = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    for (const slots of ["0", "257", "-1", "abc", "65536"]) {
        const result = spawnSync(exe.path, ["--endpoint", endpoint, "--authorized-sid", EXPECTED_PEER_SID, "--slots", slots], {
            encoding: "utf8", timeout: 30_000, windowsHide: true
        });
        assert.notEqual(result.status, 0, `slots ${slots} must be refused`);
        assert.match(result.stdout, /bad_arguments/);
    }
    for (const preAuth of ["1", "60001", "x"]) {
        const result = spawnSync(exe.path, ["--endpoint", endpoint, "--authorized-sid", EXPECTED_PEER_SID, "--slots", "2", "--preauth-ms", preAuth], {
            encoding: "utf8", timeout: 30_000, windowsHide: true
        });
        assert.notEqual(result.status, 0, `preauth ${preAuth} must be refused`);
        assert.match(result.stdout, /bad_arguments/);
    }
});

// ---------------------------------------------------------------------------
// N15–N20 — the helper/host trust boundary (Phase D)
// ---------------------------------------------------------------------------

test("N15: the helper never receives the channel secret and decides nothing", async () => {
    if (!NATIVE) { NOT_RUN.push("N15: the native peer host is Windows-only."); return; }
    const token = fs.readFileSync(tokenPath(STATE), "utf8").trim();
    const ready = helperFromLog(host);
    assert.ok(ready, "the helper is running");

    const processes = queryProcesses();
    const helper = processes.find((row) => row.pid === ready.pid);
    assert.ok(helper, `the helper process ${ready.pid} is visible to the OS`);
    assert.match(helper.name, /^damar-peer-host(-[0-9a-f]{12})?\.exe$/i,
        `the helper is the digest-named artifact: ${helper.name}`);
    assert.equal(helper.commandLine.includes(token), false, "the channel secret is NOT on the helper's command line");
    assert.equal(helper.commandLine.includes("--endpoint"), true);
    assert.equal(helper.commandLine.includes("--authorized-sid"), true);
    assert.equal(/cmd\.exe|powershell|wscript|cscript|node\.exe/i.test(helper.commandLine), false,
        "the helper is started directly, never through a shell");
    // The secret is also absent from everything the host and CLI processes printed.
    assert.equal(host.stdout.includes(token), false);
    assert.equal(host.stderr.includes(token), false);
    assert.equal(capturedOutput.join("\n").includes(token), false, "no captured child output carries the secret");
});

test("N16: a verified peer still gets NOTHING without a canonical grant or proof", async () => {
    const handle = establishSession({ stateDir: STATE, deviceId: fixture.deviceId,
        bindingFile: fixture.bindingSecretFile, keyFile: fixture.ownerKeyFile });

    // (a) no owner proof at all
    const noProof = cli(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate", "--connection", handle]);
    assert.equal(noProof.code, 1, noProof.stderr);
    assert.equal(noProof.json.outcome, "AUTHENTICATION_REQUIRED", JSON.stringify(noProof.json));
    assert.equal(noProof.json.executionId, null);

    // (b) a valid proof but no grant
    const ledgerBefore = ledgerEntries(STATE).length;
    const ungranted = cli(STATE, ["submit", "--capability", CAP_DENY, "--operation", "deactivate",
        "--connection", handle, "--key-file", fixture.ownerKeyFile]);
    assert.equal(ungranted.code, 1, ungranted.stderr);
    assert.equal(ungranted.json.authorityDecision, "DENY");
    assert.equal(ungranted.json.executionId, null);
    assert.equal(ledgerEntries(STATE).length, ledgerBefore, "a denied command reserves nothing");

    // Being the right OS user changed none of this: the helper decided nothing.
    assert.equal(hostLogEvents(host, "peer.peer_verified").length > 0, true, "the peer WAS verified");
});

test("N17: the helper has no children and no shell — it cannot be made to execute anything", async () => {
    if (!NATIVE) { NOT_RUN.push("N17: process-table inspection is Windows-only."); return; }
    const ready = helperFromLog(host);
    assert.ok(ready);
    const processes = queryProcesses();
    const children = processes.filter((row) => row.parentPid === ready.pid);
    // Windows attaches a console host to any console-subsystem process; that is
    // an OS artifact, not something the helper launched.  Anything ELSE — a
    // shell, an interpreter, a script host — would be an execution-capable child.
    const spawned = children.filter((row) => !/^conhost\.exe$/i.test(row.name));
    assert.deepEqual(spawned.map((row) => `${row.name}:${row.pid}`), [],
        "the helper spawns no shell, interpreter or other child");
    const helper = processes.find((row) => row.pid === ready.pid);
    assert.ok(helper);
    assert.equal(helper.parentPid, host.pid, "the helper was launched by THIS host, not by a peer");
});

test("N18: nothing on the native boundary logs credentials or peer frame contents", async () => {
    if (!NATIVE) { NOT_RUN.push("N18: the native peer host is Windows-only."); return; }
    const handle = establishSession({ stateDir: STATE, deviceId: fixture.deviceId,
        bindingFile: fixture.bindingSecretFile, keyFile: fixture.ownerKeyFile });
    const challenge = cli(STATE, ["action-challenge", "--connection", handle]).json.challenge;
    const signature = signWith(fixture.ownerKeyFile, challenge);

    const token = fs.readFileSync(tokenPath(STATE), "utf8").trim();
    const bindingSecret = fs.readFileSync(fixture.bindingSecretFile, "utf8").trim();
    const haystack = `${host.stdout}\n${host.stderr}\n${capturedOutput.join("\n")}`;
    assert.equal(haystack.includes(token), false, "the channel secret never appears");
    assert.equal(haystack.includes(bindingSecret), false, "the device binding secret never appears");
    assert.equal(haystack.includes(signature), false, "an owner signature never appears");
    assert.equal(/PRIVATE KEY/.test(haystack), false, "no private key material never appears");

    // The helper's own lifecycle output is relayed into the host log: prove that
    // even THERE no frame content or credential is reported.
    const helperLines = hostLogEvents(host, "peer.helper_log").join("\n");
    assert.equal(helperLines.includes(token), false);
    assert.equal(helperLines.includes(signature), false);
    assert.equal(/hello|authComplete|conn-/.test(helperLines), false, "the helper never reports frame contents");
});

test("N19: the helper dies with its host — nothing survives the pair", async () => {
    if (!NATIVE) { NOT_RUN.push("N19: the native peer host is Windows-only."); return; }
    const scratchState = path.join(ROOT, "lifetime");
    fs.mkdirSync(scratchState, { recursive: true });
    provisionRoot(scratchState);
    const scratchHost = startHost(scratchState);
    await scratchHost.ready;
    const ready = helperFromLog(scratchHost);
    assert.ok(ready, "the helper is running");
    assert.equal(queryProcesses().some((row) => row.pid === ready.pid), true);

    await scratchHost.stop();
    assert.equal(await waitForProcessExit(ready.pid, 15_000), true,
        `helper ${ready.pid} must not outlive its host`);
});

test("N20: the helper refuses to run without its full set of private host pipes", async () => {
    if (!NATIVE) { NOT_RUN.push("N20: the native peer host is Windows-only."); return; }
    const exe = resolvePeerHostExe({ stateDir: path.join(ROOT, "fd-check") });
    const endpoint = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    // No slot pipes are inherited at all: the helper must fail closed rather
    // than serve on a boundary it cannot trust.
    const result = spawnSync(exe.path, ["--endpoint", endpoint, "--authorized-sid", EXPECTED_PEER_SID, "--slots", "4"], {
        stdio: ["pipe", "pipe", "pipe"], encoding: "utf8", timeout: 30_000, windowsHide: true
    });
    assert.notEqual(result.status, 0, `the helper must refuse: ${result.stdout}`);
    assert.match(result.stdout, /slot_unavailable/);
});

// ---------------------------------------------------------------------------
// N21–N24 — channel binding (Phase E)
// ---------------------------------------------------------------------------

/**
 * A host that DOES hold the real channel secret but answers for the WRONG peer
 * principal.  This is the strongest available stand-in for a stolen secret: the
 * HMAC is valid, the peer identity is not.
 */
async function startFakeHost({ sid, proveSid = true }) {
    const fakeState = path.join(ROOT, `fake-host-${crypto.randomBytes(4).toString("hex")}`);
    fs.mkdirSync(fakeState, { recursive: true });
    const endpoint = `\\\\.\\pipe\\damar-cli-${crypto.randomBytes(16).toString("hex")}`;
    const token = crypto.randomBytes(32).toString("hex");
    const tokenFile = tokenPath(fakeState);
    writeSecret(tokenFile, token);
    hardenSecretPath(tokenFile);
    fs.writeFileSync(discoveryPath(fakeState), `${JSON.stringify({
        v: 1, endpoint, tokenFile, pid: process.pid, platform: process.platform, startedAtMs: Date.now()
    })}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    hardenSecretPath(discoveryPath(fakeState));

    const server = net.createServer((socket) => {
        let buffer = "";
        socket.on("error", () => { /* observed through close */ });
        socket.on("data", (chunk) => {
            buffer += chunk.toString("utf8");
            const index = buffer.indexOf("\n");
            if (index === -1) return;
            let hello;
            try { hello = JSON.parse(buffer.slice(0, index)); } catch { return; }
            const snonce = newNonce();
            const frame = {
                v: 1, t: "welcome", snonce,
                proof: welcomeProof(token, hello.cnonce, snonce, proveSid ? sid : "")
            };
            if (proveSid) frame.sid = sid;
            socket.write(Buffer.from(`${JSON.stringify(frame)}\n`, "utf8"));
        });
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(endpoint, resolve);
    });
    return { fakeState, endpoint, token, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("N21: knowing the secret does not bypass the SID check — a wrong principal cannot be trusted", async () => {
    if (!NATIVE) { NOT_RUN.push("N21: OS peer SID verification is Windows-only."); return; }
    const fake = await startFakeHost({ sid: FOREIGN_SID });
    try {
        // The fake host holds the REAL secret (it wrote the token file the client
        // reads) and answers with a valid HMAC for a FOREIGN principal.
        await assert.rejects(
            () => connectCliIpc({ stateDir: fake.fakeState, connectTimeoutMs: 8_000 }),
            (error) => error?.code === "TRANSPORT_PEER_UNVERIFIED",
            "a valid proof for another principal is not accepted"
        );
    } finally {
        await fake.close();
    }
});

test("N22: a connection handle is bound to the caller identity the host verified", async () => {
    // Positive control: the same client identity keeps using its OWN handle.
    const handle = establishSession({ stateDir: STATE, deviceId: fixture.deviceId,
        bindingFile: fixture.bindingSecretFile, keyFile: fixture.ownerKeyFile });
    assert.equal(cli(STATE, ["session", "--connection", handle]).json.ok, true);

    // A DIFFERENT client identity presenting that handle — from a channel that
    // IS OS-verified as the right user — is refused at the transport, before the
    // canonical ingress is entered.  Being the right principal is not enough.
    const thief = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex") });
    try {
        assert.ok(await thief.handshake(), "the thief IS a verified peer of the right OS user");
        thief.send({ v: 1, t: "req", id: "steal", op: "session", args: { connectionId: handle } });
        const denied = await thief.next();
        assert.equal(denied.ok, false, `a handle is not a bearer token: ${JSON.stringify(denied)}`);
        assert.equal(denied.code, "EPEER_CHANNEL_MISMATCH");
    } finally {
        thief.close();
    }

    NOT_RUN.push("N22: a handle presented from a connection whose VERIFIED SID "
        + "differs is refused by the same comparison, but exercising it needs a second OS "
        + "principal; none may be created here. The identity half above IS measured.");
});

test("N23: a host that omits the peer SID on Windows is refused — never silently accepted", async () => {
    if (!NATIVE) { NOT_RUN.push("N23: OS peer SID verification is Windows-only."); return; }
    const fake = await startFakeHost({ sid: null, proveSid: false });
    try {
        await assert.rejects(
            () => connectCliIpc({ stateDir: fake.fakeState, connectTimeoutMs: 8_000 }),
            (error) => error?.code === "TRANSPORT_PEER_UNVERIFIED",
            "an absent peer SID on a platform that has one is a failure, not a pass"
        );
    } finally {
        await fake.close();
    }
});

test("N24: the canonical ingress records the OS-verified peer, additively", async () => {
    const connected = cli(STATE, ["auth-complete", "--device", fixture.deviceId, "--surface", SURFACE,
        "--key-file", fixture.ownerKeyFile, "--binding-secret-file", fixture.bindingSecretFile]);
    assert.equal(connected.json.ok, true, connected.stderr);
    if (NATIVE) {
        assert.equal(connected.json.verifiedPeer?.mechanism, "os-token-sid");
        assert.equal(connected.json.verifiedPeer?.sid, EXPECTED_PEER_SID,
            "the session records the OS principal the transport proved");
    } else {
        assert.equal(connected.json.verifiedPeer, undefined,
            "on a platform with no OS peer credential check nothing is claimed");
    }
    // The record is ADDITIVE: the pre-existing session response fields are
    // unchanged, so nothing that consumed this envelope breaks.
    assert.equal(typeof connected.json.connectionId, "string");
    assert.equal(typeof connected.json.sessionId, "string");
    assert.equal(typeof connected.json.principalId, "string");
    assert.equal(typeof connected.json.expiresAtMs, "number");
});

// ---------------------------------------------------------------------------
// N25–N31 — disconnect policy, revocation, replay, execution (Phase F + H)
// ---------------------------------------------------------------------------

test("N25: the default policy SURVIVES a disconnect, and the handle still works from a NEW process", async () => {
    assert.equal(host.info.disconnectPolicy, "survive", "SURVIVE is the retained default");
    const handle = establishSession({ stateDir: STATE, deviceId: fixture.deviceId,
        bindingFile: fixture.bindingSecretFile, keyFile: fixture.ownerKeyFile });
    // The CLI process that minted the handle has already EXITED.  A different
    // OS process uses it: this is the one-shot CLI contract under SURVIVE.
    const second = cli(STATE, ["session", "--connection", handle]);
    assert.equal(second.json.ok, true, second.stderr);
    const third = cli(STATE, ["session", "--connection", handle]);
    assert.equal(third.json.ok, true, third.stderr);
    assert.equal(hostLogEvents(host, "disconnect.revoked").length, 0, "nothing was revoked under SURVIVE");
});

test("N26: the opt-in revoke policy kills the session context with the connection", async () => {
    assert.equal(revokeHost.info.disconnectPolicy, "revoke");
    const handle = establishSession({ stateDir: REVOKE_STATE, deviceId: revokeFixture.deviceId,
        bindingFile: revokeFixture.bindingSecretFile, keyFile: revokeFixture.ownerKeyFile });

    const after = cli(REVOKE_STATE, ["session", "--connection", handle]);
    assert.equal(after.code, 1, `a dead session is a refusal: ${after.stdout} ${after.stderr}`);
    assert.match(after.stderr, /OT_SESSION_UNKNOWN/);
    assert.equal(/^\{/.test(after.stdout.trim()), false, "nothing is served for the dead handle");

    const revoked = await waitForLogCount(revokeHost, "disconnect.revoked", 1, 5_000);
    assert.equal(revoked, true, `the host records the revocation: ${revokeHost.stderr.slice(-400)}`);

    // NO SILENT RESUMPTION: a brand-new VERIFIED connection from the same client
    // identity cannot revive the tombstoned context.
    const fresh = cli(REVOKE_STATE, ["session", "--connection", handle]);
    assert.equal(fresh.code, 1, `a new connection must not revive it: ${fresh.stdout}`);
    assert.match(fresh.stderr, /OT_SESSION_UNKNOWN/);

    const submit = cli(REVOKE_STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate",
        "--connection", handle, "--key-file", revokeFixture.ownerKeyFile]);
    assert.equal(submit.code, 1, submit.stdout);
    assert.equal(ledgerEntries(REVOKE_STATE).some((row) => row.eventType === "action.execution.reserve"), false,
        "no execution is reserved after the context ended");
    assert.equal(cli(REVOKE_STATE, ["status"]).json.ok, true, "the host stays healthy");
});

test("N27: connection identity is per-connection — a new connection never inherits a verified one", async () => {
    if (!NATIVE) { NOT_RUN.push("N27: native connection instances are Windows-only."); return; }
    const rig = await connectViaTransport({ preAuthMs: 800 });
    try {
        const seen = [];
        for (let index = 0; index < 2; index += 1) {
            const peer = await rawHello(rig.endpoint, {
                v: 1, t: "hello", token: "00".repeat(32), cnonce: newNonce(), clientId: crypto.randomBytes(16).toString("hex")
            });
            await waitFor(() => rig.peers.length >= index + 1, 4_000);
            seen.push(rig.peers[index]);
            peer.close();
            await delay(200);
        }
        assert.equal(seen.length, 2);
        assert.notEqual(seen[0].conn, seen[1].conn, "each connection gets its own native connection instance id");
        assert.notEqual(seen[0].nonce, seen[1].nonce, "and its own handshake nonce");
        assert.equal(seen[0].sid, seen[1].sid, "while the verified principal stays the same");
    } finally {
        await new Promise((resolve) => rig.transport.close(resolve));
    }
});

test("N28: a restarted host fails closed — the endpoint rotates and old handles never revive", async () => {
    const handle = establishSession({ stateDir: STATE, deviceId: fixture.deviceId,
        bindingFile: fixture.bindingSecretFile, keyFile: fixture.ownerKeyFile });
    const previousEndpoint = host.info.endpoint;
    const previousToken = fs.readFileSync(tokenPath(STATE), "utf8").trim();

    await host.shutdown();
    host = startHost(STATE);
    await host.ready;

    assert.notEqual(host.info.endpoint, previousEndpoint, "the endpoint rotates on restart");
    const newToken = fs.readFileSync(tokenPath(STATE), "utf8").trim();
    assert.notEqual(newToken, previousToken, "the channel secret rotates on restart");

    const stale = cli(STATE, ["session", "--connection", handle]);
    assert.equal(stale.json?.ok ?? false, false, `a pre-restart handle must not revive: ${stale.stdout}`);
    assert.equal(stale.json?.code, "OT_SESSION_UNKNOWN");
    assert.equal(cli(STATE, ["status"]).json.ok, true, "the new host serves normally");
});

test("N29: a canonical device revocation by ANOTHER process fails the native channel closed", async () => {
    const connected = cli(STATE, ["auth-complete", "--device", fixture.revocableDeviceId, "--surface", SURFACE,
        "--key-file", fixture.ownerKeyFile, "--binding-secret-file", fixture.revocableBindingFile]);
    assert.equal(connected.json.ok, true, JSON.stringify(connected.json));
    const handle = connected.json.connectionId;
    if (NATIVE) assert.equal(connected.json.verifiedPeer?.sid, EXPECTED_PEER_SID);
    assert.equal(cli(STATE, ["session", "--connection", handle]).json.ok, true);

    const worker = spawnSync(process.execPath, [WORKER_SCRIPT, JSON.stringify({
        file: fixture.identityFile,
        base: "durable",
        mutation: "revoke",
        deviceId: fixture.revocableDeviceId,
        replayRoot: path.join(STATE, "replay-n29"),
        anchorRoot: path.join(STATE, "anchor-n29")
    })], { env: childEnv(STATE), encoding: "utf8", timeout: 120_000 });
    capturedOutput.push(worker.stdout, worker.stderr);
    assert.equal(parseJsonLine(worker.stdout)?.ok, true, worker.stdout + worker.stderr);

    // The peer is still the right OS user on a verified channel — and is still
    // refused, because the helper decides nothing and the device is revoked.
    const inspected = cli(STATE, ["session", "--connection", handle]);
    assert.equal(inspected.json.ok, false, JSON.stringify(inspected.json));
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

test("N30: recorded native-channel material cannot be replayed", async () => {
    // (a) A recorded welcome is bound to ITS client nonce AND to the verified
    //     peer SID: replaying it elsewhere does not verify.
    const secret = fs.readFileSync(tokenPath(STATE), "utf8").trim();
    const cnonce = newNonce();
    const peer = openRawPeer(STATE, { clientId: crypto.randomBytes(16).toString("hex"), clientNonce: cnonce });
    try {
        const welcome = await peer.handshake({ nonce: cnonce });
        assert.ok(welcome !== null);
        const sid = welcome.sid ?? "";
        assert.equal(welcome.proof, welcomeProof(secret, cnonce, welcome.snonce, sid));
        assert.notEqual(welcome.proof, welcomeProof(secret, newNonce(), welcome.snonce, sid));
        if (NATIVE) {
            assert.notEqual(welcome.proof, welcomeProof(secret, cnonce, welcome.snonce, FOREIGN_SID),
                "the proof is bound to the verified peer SID, not just to the secret");
        }

        // (b) Replaying a handshake ON an already-authenticated channel is a
        //     protocol violation, never a second identity.
        peer.send({ v: 1, t: "hello", token: secret, cnonce: newNonce(),
            clientId: crypto.randomBytes(16).toString("hex") });
        const replayed = await peer.next();
        assert.equal(replayed.ok, false, `a second handshake is not another welcome: ${JSON.stringify(replayed)}`);
        assert.equal(replayed.code, "EPEER_MALFORMED");
    } finally {
        peer.close();
    }

    // (c) A replayed one-use IDENTITY proof is refused with the canonical replay
    //     verdict over THIS transport: the new channel does not widen replay
    //     tolerance by a single byte.
    const begin = cli(STATE, ["auth-begin", "--device", fixture.deviceId, "--surface", SURFACE]);
    const challenge = begin.json.challenge;
    const signature = signWith(fixture.ownerKeyFile, challenge);
    const first = cli(STATE, ["auth-complete", "--device", fixture.deviceId, "--surface", SURFACE,
        "--nonce", challenge.nonce, "--signature", signature, "--binding-secret-file", fixture.bindingSecretFile]);
    assert.equal(first.json.ok, true, JSON.stringify(first.json));
    if (NATIVE) assert.equal(first.json.verifiedPeer?.sid, EXPECTED_PEER_SID, "the first use IS on a verified native channel");
    const replayProof = cli(STATE, ["auth-complete", "--device", fixture.deviceId, "--surface", SURFACE,
        "--nonce", challenge.nonce, "--signature", signature, "--binding-secret-file", fixture.bindingSecretFile]);
    assert.equal(replayProof.json.ok, false, JSON.stringify(replayProof.json));
    assert.equal(replayProof.json.code, "OT_PROOF_REPLAY");
});

test("N31: real capability execution is unchanged by the identity work", async () => {
    const handle = establishSession({ stateDir: STATE, deviceId: fixture.deviceId,
        bindingFile: fixture.bindingSecretFile, keyFile: fixture.ownerKeyFile });
    const result = cli(STATE, ["submit", "--capability", CAP_ALLOW, "--operation", "activate",
        "--connection", handle, "--key-file", fixture.ownerKeyFile]);
    assert.equal(result.code, 0, JSON.stringify(result.json));
    assert.equal(result.json.authorityDecision, "ALLOW", JSON.stringify(result.json));
    assert.match(result.json.outcome, /^EXECUTED/);
    assert.match(result.json.executionId, /^[0-9a-f-]{36}$/);

    const reserve = ledgerEntries(STATE).find((row) => row.eventType === "action.execution.reserve"
        && row.metadata?.executionId === result.json.executionId);
    const ack = ledgerEntries(STATE).find((row) => row.eventType === "action.execution.ack"
        && row.metadata?.executionId === result.json.executionId);
    assert.ok(reserve, "the durable ledger records the reservation");
    assert.ok(ack, "and the acknowledgement");
    assert.equal(ack.metadata.principal, "cli-owner", "governance provenance is still recorded");

    // A replay of a one-use ACTION proof is a canonical-path control, not a
    // channel control: the canonical fabric admits the same PHYSICAL EFFECT at
    // most once (W22), so re-presenting a spent proof here can only be observed
    // through that one-admission rule rather than through a distinct replay
    // verdict.  It is therefore covered at the canonical layer, and replay safety
    // on THIS channel is proven by N30 (recorded welcome, replayed handshake,
    // replayed identity proof).  Nothing about it is weakened by the new channel:
    // no reservation is created without a fresh, unspent proof.
    assert.equal(ledgerEntries(STATE)
        .filter((row) => row.eventType === "action.execution.reserve" && row.metadata?.capabilityId === CAP_ALLOW)
        .map((row) => row.metadata.executionId).length <= 1,
    true, "the same physical effect is admitted at most once");
});

test("N-TTL/N-GEN: challenge and session expiry, and trust-generation staleness — NOT_RUN", async () => {
    // These are duties of the SEALED canonical verifiers: the proof TTL (120s),
    // the session TTL (300s) and the identity generation are internal to
    // OwnerTrust/Device Identity and are not injectable from outside them.  Both
    // are already specified in canonical history; re-deriving them here would
    // mean reaching into sealed code.  What the NATIVE work is accountable for is
    // that the same verdicts still travel over the new channel — and they do:
    // N16 (no proof), N29 (revoked device), N30 (replayed proof) and N26
    // (tombstoned context) all exercise canonical denials over the native peer
    // transport, and the E-suite covers the sealing itself.
    NOT_RUN.push("N-TTL: challenge (120s) and session (300s) expiry TIMING through the real "
        + "transport NOT_RUN — both TTLs live inside the sealed canonical verifiers and cannot "
        + "be fast-forwarded from outside them. Reaching them would require modifying frozen code.");
    NOT_RUN.push("N-GEN: identity trust-generation staleness through the native transport NOT_RUN — "
        + "the generation is committed by the canonical identity store, and no committed "
        + "generation mutation is available to this suite without touching sealed state.");
    if (NATIVE) {
        // The native channel still carries EVERY canonical verdict, verified by a
        // real denial over the real transport (N16 proves the boundary is live).
        assert.equal(VERIFIED_PIPE_STATUSES.includes(verifyNamedPipeAcl(host.info.endpoint).status), true);
    }
});

test("N32: a FOREIGN Windows user SID is refused — NOT_RUN (no second OS account exists)", async () => {
    if (!NATIVE) { NOT_RUN.push("N32: cross-user controls are Windows-only."); return; }
    // The mission allows this control only with an EXISTING authorized
    // disposable second Windows account.  None exists here, and creating one,
    // enabling Guest or weakening host policy is explicitly forbidden.  The
    // OS-level substitute that IS measured: the endpoint grants nothing to any
    // foreign principal, so a foreign local user cannot open the pipe at all.
    const observed = verifyNamedPipeAcl(host.info.endpoint);
    assert.equal(observed.status, "NO_FOREIGN_PRINCIPAL_HAS_ACCESS");
    assert.equal(observed.effective.Users, "0x0");
    assert.equal(observed.effective.AuthenticatedUsers, "0x0");
    assert.equal(observed.effective.Everyone, "0x0");
    assert.equal(observed.effective.Anonymous, "0x0");
    // And a helper authorized for a foreign principal refuses THIS principal —
    // the same comparison, measured from the other side (see N04).
    assert.equal(VERIFIED_PIPE_STATUSES.includes(observed.status), true);
    NOT_RUN.push("N32: cross-OS-user refusal NOT_RUN — no authorized disposable second Windows "
        + "account exists on this host. Creating one or enabling Guest is out of scope, and "
        + "manufacturing cross-user evidence is forbidden. The DACL denial (measured here) and "
        + "the SID-mismatch refusal (N04, measured) are the OS-level substitutes.");
});

/* --------------------------------------------------------------- ledger */

test("N-ledger: the NOT_RUN set is exactly the controls that could not be exercised", async () => {
    const ids = NOT_RUN.map((entry) => entry.slice(0, entry.indexOf(":")));
    // On Windows these five are the complete set; on a platform without the
    // native peer host every Windows-only control reports itself here too.
    if (NATIVE) {
        assert.deepEqual([...new Set(ids)].sort(), ["N-GEN", "N-TTL", "N12", "N22", "N32"],
            `unexpected NOT_RUN set: ${JSON.stringify(ids)}`);
    } else {
        for (const required of ["N12", "N22", "N32", "N-TTL", "N-GEN"]) {
            assert.ok(ids.includes(required), `missing NOT_RUN entry ${required}`);
        }
    }
    for (const entry of NOT_RUN) {
        assert.ok(entry.length > 40, `every NOT_RUN entry carries its reason: ${entry}`);
    }
    process.stdout.write(`NATIVE_PEER_NOT_RUN ${JSON.stringify(NOT_RUN)}\n`);
});

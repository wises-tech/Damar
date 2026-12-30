"use strict";

/**
 * W5-CLI REAL CONNECTED CLI — PHASE E: BRIDGE-LAYER HARDENING CONTROLS (H01–H05).
 *
 * The E-series proves the controls through the real transport across real OS
 * processes.  This file proves the SAME controls at the layer beneath it, so a
 * future transport rewrite cannot silently drop them:
 *
 *   H01  unauthenticated status is restricted to readiness (audit P3-1)
 *   H02  a connection handle is bound to the channel that minted it (P3-5/P3-8)
 *   H03  capability discovery is a public, detached, frozen read-only port (P3-3)
 *   H04  the transport argument schema is a closed allow-list (P3-7)
 *   H05  endpoint lifecycle: live-host collision refuses, shutdown withdraws (P3-6)
 *
 * Setup is the certified in-process composition (real durable OwnerTrust, real
 * Ed25519 Owner, real committed device identity, real Owner-ratified grant).
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-cli-hardening-"));
const trustFile = path.join(stateDir, "ownertrust.json");
process.env.DAMAR_AUTHORITY_DB = "memory";
process.env.DAMAR_OWNER_TRUST_STATE = trustFile;
process.env.DAMAR_ACTION_REPLAY_DB = path.join(stateDir, "replay.sqlite");
process.env.DAMAR_ACTION_REPLAY_WITNESS = path.join(stateDir, "replay.witness.jsonl");

const emb = require("../../src/embodiment");
const { persistIdentity } = require("../../src/embodiment/identity/store");
const otc = require("../../src/authority/ownerTrustComposition");
const { canonicalChallenge } = otc;
const { createCliSessionBridge } = require("../../src/integration/cliSessionBridge");
const { createCliIpcServer, clearStaleDiscovery, validateArgs, OPS } = require("../../src/cli/ipcServer");
const { connectCliIpc } = require("../../src/cli/ipcClient");
const { discoveryPath, tokenPath } = require("../../src/cli/localIpc");
const bootstrap = require("../../src/action/bootstrap");
const { openRawPeer } = require("../helpers/cliRawPeer");
const { identityCapabilityRuntime } = require("../helpers/identityCapabilityFixture");

require("../../src/manager/bootstrap").installIdentityCapabilityRuntime(identityCapabilityRuntime());

const SURFACE = "cli:daemon";

let composition = null;
let ownerTrust = null;
let key = null;
let bridge = null;
let devices = null;
let paired = null;

function sign(challenge, signingKey = key) {
    return crypto.sign(null, canonicalChallenge(challenge), signingKey.privateKey).toString("base64url");
}

async function connect(binding) {
    const begin = await bridge.request({ op: "authBegin", deviceId: paired.deviceId, surfaceId: SURFACE });
    assert.equal(begin.ok, true, JSON.stringify(begin));
    const c = begin.challenge;
    return bridge.request({
        op: "authComplete", deviceId: paired.deviceId, surfaceId: SURFACE,
        nonce: c.nonce, signature: sign({ purpose: c.purpose, credentialId: c.credentialId, nonce: c.nonce, context: c.context }),
        bindingSecret: paired.bindingSecret, channelBinding: binding
    });
}

test.before(async () => {
    composition = await require("../../src/authority/productionComposition").ensureProductionAuthorityComposed();
    ownerTrust = composition.ownerTrust;
    assert.ok(ownerTrust, "owner trust composed");

    key = crypto.generateKeyPairSync("ed25519");
    const ceremony = await ownerTrust.firstOwnerBootstrap.begin({
        principalId: "cli-owner", mode: "external",
        publicKeyPem: key.publicKey.export({ type: "spki", format: "pem" })
    });
    await ownerTrust.firstOwnerBootstrap.complete({ ceremonyId: ceremony.ceremonyId, signature: sign(ceremony.challenge) });

    bootstrap.createCanonicalActionFacade();
    require("../../src/mataDewa/composition").getOrCreateMataDewaService();
    const manager = require("../../src/manager").createDamarManager();
    bridge = createCliSessionBridge({ manager, ownerTrust, channelId: "cli-surface" });

    devices = emb.createIdentityService({});
    const device = devices.registerIdentity({ namespace: "cli", stableKey: "cli-main", displayName: "cli-main" });
    const pairing = devices.beginPairing(device.deviceId);
    devices.submitChallenge({ pairingId: pairing.pairingId, challengeId: pairing.challenge.challengeId, secret: pairing.challenge.secret });
    paired = Object.freeze({ deviceId: device.deviceId, bindingSecret: devices.ownerConfirm(pairing.pairingId).bindingCredential.secret });
    await persistIdentity(devices, ownerTrust.identityStore);
});

test.after(() => {
    if (bridge) bridge.close();
    if (composition) composition.close();
});

/* ------------------------------------------------------------------ H01 */

test("H01: an unauthenticated caller learns readiness only — no wiring detail", async () => {
    const bare = await bridge.request({ op: "status" });
    assert.equal(bare.ok, true);
    assert.equal(bare.ready, true);
    assert.equal(bare.authenticated, false, "no channel binding means no authenticated surface");
    for (const secretField of ["manager", "identityStore", "sessionContract", "durable", "connections"]) {
        assert.equal(bare[secretField], undefined, `${secretField} must not be disclosed pre-authentication`);
    }
    const authed = await bridge.request({ op: "status", channelBinding: "peer-h01" });
    assert.equal(authed.authenticated, true);
    assert.equal(authed.identityStore, "DURABLE");
    assert.equal(typeof authed.connections, "number");
});

/* ------------------------------------------------------------------ H02 */

test("H02: a connection handle is bound to the channel that minted it", async () => {
    const connected = await connect("peer-a");
    assert.equal(connected.ok, true, JSON.stringify(connected));
    assert.equal(connected.session, undefined, "the branded session object never leaves the bridge");

    const owned = await bridge.request({ op: "session", connectionId: connected.connectionId, channelBinding: "peer-a" });
    assert.equal(owned.ok, true, JSON.stringify(owned));

    const stolen = await bridge.request({ op: "session", connectionId: connected.connectionId, channelBinding: "peer-b" });
    assert.equal(stolen.ok, false, JSON.stringify(stolen));
    assert.equal(stolen.code, "OT_CHANNEL_MISMATCH");

    const malformed = await bridge.request({ op: "session", connectionId: connected.connectionId, channelBinding: 42 });
    assert.equal(malformed.ok, false);
    assert.equal(malformed.code, "OT_INGRESS_INVALID", "a malformed binding is rejected, never coerced");

    const unbound = await bridge.request({ op: "session", connectionId: connected.connectionId });
    assert.equal(unbound.ok, false, "a bound handle cannot be used without presenting its binding");
    assert.equal(unbound.code, "OT_CHANNEL_MISMATCH");

    // A submission over a foreign binding never reaches the fabric.
    const forged = await bridge.request({
        op: "submit", connectionId: connected.connectionId, channelBinding: "peer-b",
        capabilityId: "mata_dewa.mode.activate", operation: "activate"
    });
    assert.equal(forged.ok, false);
    assert.equal(forged.code, "OT_CHANNEL_MISMATCH");
});

/* ------------------------------------------------------------------ H03 */

test("H03: capability discovery is a public, detached, frozen read-only port", async () => {
    const catalog = bootstrap.getCanonicalCapabilityCatalog();
    assert.ok(Array.isArray(catalog) && catalog.length > 0, "the catalogue is published");
    assert.ok(Object.isFrozen(catalog), "the catalogue is frozen");
    assert.ok(catalog.every((entry) => Object.isFrozen(entry)), "every descriptor is frozen");
    assert.ok(catalog.every((entry) => Object.isFrozen(entry.operations)), "every operation list is frozen");
    assert.ok(catalog.some((entry) => entry.capabilityId === "mata_dewa.mode.activate"));
    assert.equal(catalog.some((entry) => entry.registry !== undefined || entry.store !== undefined), false,
        "no registry or store object is exposed through discovery");

    // Detached: mutating what the caller received cannot touch canonical state.
    const before = bootstrap.getCanonicalCapabilityCatalog().map((entry) => entry.capabilityId).join(",");
    try { catalog.push({ capabilityId: "forged.capability" }); } catch { /* frozen is acceptable too */ }
    try { catalog[0].capabilityId = "forged"; } catch { /* frozen */ }
    assert.equal(bootstrap.getCanonicalCapabilityCatalog().map((entry) => entry.capabilityId).join(","), before);

    // The bridge now consumes ONLY that port, so ingress and discovery agree.
    const connected = await connect("peer-h03");
    const caps = await bridge.request({ op: "capabilities", connectionId: connected.connectionId, channelBinding: "peer-h03" });
    assert.equal(caps.ok, true, JSON.stringify(caps));
    assert.deepEqual(
        caps.capabilities.map((entry) => entry.capabilityId).sort(),
        bootstrap.getCanonicalCapabilityCatalog().map((entry) => entry.capabilityId).sort()
    );
});

/* ------------------------------------------------------------------ H04 */

test("H04: the transport argument schema is a closed allow-list", async () => {
    assert.deepEqual([...OPS].sort(), [
        "actionChallenge", "authBegin", "authComplete", "capabilities",
        "logout", "session", "status", "submit"
    ]);

    assert.equal(validateArgs("authBegin", { deviceId: "d", surfaceId: "s" }).ok, true);
    assert.equal(validateArgs("submit", { connectionId: "c", capabilityId: "x", operation: "y", arguments: { a: 1 } }).ok, true);

    // Every caller-supplied claim of identity, authority or approval is structural.
    for (const claim of ["principalId", "ownerId", "principal", "authority", "approval", "grant", "authProof", "role"]) {
        const verdict = validateArgs("authBegin", { deviceId: "d", surfaceId: "s", [claim]: "forged" });
        assert.equal(verdict.ok, false, `${claim} must be rejected`);
        assert.match(verdict.detail, /unsupported field/);
    }
    assert.equal(validateArgs("notAnOperation", {}).ok, false);
    assert.equal(validateArgs("authBegin", { surfaceId: "s" }).ok, false, "missing required field");
    assert.equal(validateArgs("authBegin", { deviceId: "", surfaceId: "s" }).ok, false, "empty required field");
    assert.equal(validateArgs("authBegin", Object.create({ deviceId: "d", surfaceId: "s" })).ok, false, "prototype-inherited args");
});

/* ------------------------------------------------------------------ H05 */

test("H05: endpoint lifecycle — a live host owns the state dir, shutdown withdraws it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-cli-lifecycle-"));
    const calls = [];
    const stub = { async request(envelope) { calls.push(envelope.op); return { ok: true, op: envelope.op }; }, close() {} };
    const server = createCliIpcServer({ bridge: stub, stateDir: dir, limits: { maxChannels: 2 } });

    // Nothing is published before start, and the directory is claimed on start.
    assert.equal(fs.existsSync(discoveryPath(dir)), false);
    const info = await server.start();
    assert.equal(fs.existsSync(discoveryPath(dir)), true);
    assert.equal(fs.existsSync(tokenPath(dir)), true);

    // A second host on a LIVE state dir refuses, and does not displace it.
    assert.throws(() => clearStaleDiscovery(dir), /TRANSPORT_ENDPOINT_IN_USE/);
    assert.equal(fs.existsSync(discoveryPath(dir)), true, "the live descriptor is left untouched");

    // An unauthenticated request is refused (no status for anonymous callers).
    const anonymous = openRawPeer(dir, { clientId: crypto.randomBytes(16).toString("hex") });
    await anonymous.ready();
    anonymous.send({ v: 1, t: "req", id: "anon", op: "status", args: {} });
    const refused = await anonymous.next();
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "EPEER_UNAUTHENTICATED");
    anonymous.close();

    // An authenticated client is served, and the stub sees the canonical op.
    const client = await connectCliIpc({ stateDir: dir });
    assert.equal((await client.request("status")).ok, true);
    assert.deepEqual(calls, ["status"]);
    client.close();

    // Shutdown withdraws the published endpoint and the secret with it.
    await server.stop();
    assert.equal(fs.existsSync(discoveryPath(dir)), false);
    assert.equal(fs.existsSync(tokenPath(dir)), false);
    assert.equal(clearStaleDiscovery(dir).replaced, false, "a clean directory is a clean start");

    // Recovery: the same directory serves a new host instance.
    const restarted = createCliIpcServer({ bridge: stub, stateDir: dir });
    const second = await restarted.start();
    assert.notEqual(second.endpoint, info.endpoint, "every host instance gets a fresh random endpoint");
    const reconnected = await connectCliIpc({ stateDir: dir });
    assert.equal((await reconnected.request("status")).ok, true);
    reconnected.close();
    await restarted.stop();
});

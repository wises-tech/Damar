"use strict";

/**
 * W5-CLI T2 / Phase B (P3-e) — PRODUCTION DURABLE IDENTITY COMPOSITION.
 *
 * Proves the canonical production composition root wires the authoritative
 * DURABLE Device Identity store, derived from the operator-controlled
 * OwnerTrust root (never a caller-supplied path), and that a LIVE canonical
 * device read from that store governs CLI session issuance/verification —
 * including a revocation committed by ANOTHER PROCESS.
 *
 * All security decisions run through the real composition: durable OwnerTrust
 * state, a real Ed25519 Owner enrolled by the sealed ceremony, a real paired
 * DeviceIdentityService and a real file IdentityStore snapshot.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-p3e-"));
const trustFile = path.join(stateDir, "ownertrust.json");
const identityFile = path.join(stateDir, "identity-v1.json");
process.env.DAMAR_OWNER_TRUST_STATE = trustFile;

const emb = require("../../src/embodiment");
const { persistIdentity, loadIdentity } = require("../../src/embodiment/identity/store");
const otc = require("../../src/authority/ownerTrustComposition");
const { identityCapabilityRuntime } = require("../helpers/identityCapabilityFixture");

// Composition-time prerequisite: the Manager-owned identity capability runtime
// must carry a real authority store BEFORE the canonical composition resolves
// it.  A host that skips this gets a fail-closed (unwritable) identity store.
require("../../src/manager/bootstrap").installIdentityCapabilityRuntime(identityCapabilityRuntime());

const SURFACE = "cli:daemon";

function sign(challenge, key) {
    return crypto.sign(null, otc.canonicalChallenge(challenge), key.privateKey).toString("base64url");
}

function pairDevice(devices, stableKey) {
    const device = devices.registerIdentity({ namespace: "p3e", stableKey, displayName: stableKey });
    const pairing = devices.beginPairing(device.deviceId);
    devices.submitChallenge({
        pairingId: pairing.pairingId,
        challengeId: pairing.challenge.challengeId,
        secret: pairing.challenge.secret
    });
    const confirmed = devices.ownerConfirm(pairing.pairingId);
    return { deviceId: device.deviceId, bindingSecret: confirmed.bindingCredential.secret };
}

let composition = null;
let key = null;

test.before(async () => {
    composition = await otc.ensureCanonicalComposed();
    key = crypto.generateKeyPairSync("ed25519");
    const ceremony = await composition.firstOwnerBootstrap.begin({
        principalId: "p3e-owner",
        mode: "external",
        publicKeyPem: key.publicKey.export({ type: "spki", format: "pem" })
    });
    await composition.firstOwnerBootstrap.complete({
        ceremonyId: ceremony.ceremonyId,
        signature: sign(ceremony.challenge, key)
    });
});
test.after(() => composition.close());

/** Fresh real pairing committed through the CANONICAL production store. */
async function seed(stableKey = "p3e-a") {
    // Start from a genuinely new snapshot: the durable write fence requires an
    // exact revision claim, and each scenario owns its own device registry.
    try { fs.rmSync(identityFile); } catch { /* no snapshot yet */ }
    const devices = emb.createIdentityService({});
    const record = pairDevice(devices, stableKey);
    await persistIdentity(devices, composition.identityStore);
    return { devices, record };
}

async function issue(record) {
    const challenge = composition.cliSession.beginChallenge({ deviceId: record.deviceId, surfaceId: SURFACE });
    return composition.cliSession.issueSession({
        proof: { nonce: challenge.nonce, signature: sign(challenge, key) },
        deviceId: record.deviceId,
        surfaceId: SURFACE,
        bindingSecret: record.bindingSecret,
        identityService: await composition.loadCanonicalIdentity()
    });
}

test("P3E-01: memory mode resolves NO durable identity store (fail closed)", () => {
    assert.equal(otc.resolveProductionIdentityStore(null), null);
    assert.equal(otc.resolveProductionIdentityStore(undefined), null);
    assert.equal(otc.resolveProductionIdentityStore(""), null);
});

test("P3E-02: the identity path is DERIVED from the trusted trust-state root", () => {
    const store = otc.resolveProductionIdentityStore(trustFile);
    assert.ok(store, "a store is resolved when the trust root is durable");
    // No caller/env knob exists: a decoy env var cannot move canonical device truth.
    process.env.DAMAR_IDENTITY_STATE = path.join(stateDir, "attacker.json");
    try {
        const again = otc.resolveProductionIdentityStore(trustFile);
        assert.ok(again);
        assert.equal(fs.existsSync(path.join(stateDir, "attacker.json")), false);
    } finally {
        delete process.env.DAMAR_IDENTITY_STATE;
    }
});

test("P3E-03: the canonical composition wires the durable store and reads COMMITTED state", async () => {
    assert.ok(composition.identityStore, "composition exposes the durable identity store port");
    assert.equal(composition.durable, true);
    const { record } = await seed();
    assert.equal(fs.existsSync(identityFile), true, "snapshot committed beside the trust root");

    const issued = await issue(record);
    assert.equal(issued.ok, true, JSON.stringify(issued));
    const verdict = await composition.cliSession.verifySession(issued.session);
    assert.equal(verdict.ok, true);
    assert.equal(verdict.deviceId, record.deviceId);

    // The aggregate the composition loads is genuinely from committed disk.
    const reloaded = await composition.loadCanonicalIdentity();
    assert.equal(reloaded.getIdentity(record.deviceId).pairingState, "PAIRED");
});

test("P3E-04: a corrupt snapshot fails closed (OT_IDENTITY_UNAVAILABLE)", async () => {
    const { record } = await seed("p3e-corrupt");
    const issued = await issue(record);
    assert.equal(issued.ok, true);

    fs.writeFileSync(identityFile, "{ not a canonical identity snapshot", "utf8");
    const verdict = await composition.cliSession.verifySession(issued.session);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "OT_IDENTITY_UNAVAILABLE");
});

test("P3E-05: a missing snapshot is OT_DEVICE_UNKNOWN, never implicit trust", async () => {
    const { record } = await seed("p3e-missing");
    const issued = await issue(record);
    assert.equal(issued.ok, true);

    fs.rmSync(identityFile);
    const verdict = await composition.cliSession.verifySession(issued.session);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "OT_DEVICE_UNKNOWN");
});

test("P3E-06: a revocation committed by ANOTHER PROCESS rejects the pre-existing session", async () => {
    const { record } = await seed("p3e-xproc");
    const issued = await issue(record);
    assert.equal(issued.ok, true);
    assert.equal((await composition.cliSession.verifySession(issued.session)).ok, true);

    const worker = path.join(__dirname, "..", "helpers", "identityProcessWorker.js");
    const output = execFileSync(process.execPath, [worker, JSON.stringify({
        file: identityFile,
        base: "durable",
        mutation: "revoke",
        deviceId: record.deviceId,
        replayRoot: path.join(stateDir, "replay-x"),
        anchorRoot: path.join(stateDir, "anchor-x")
    })], { encoding: "utf8", timeout: 60_000 });
    assert.equal(JSON.parse(output).ok, true, output);

    const committed = await loadIdentity({ store: composition.identityStore });
    assert.equal(committed.getIdentity(record.deviceId).pairingState, "REVOKED");

    const verdict = await composition.cliSession.verifySession(issued.session);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "OT_DEVICE_REVOKED");

    // A fresh issuance for the same device is refused too.
    const refused = await issue(record);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "OT_DEVICE_REVOKED");
});

test("P3E-07: per-test compositions without a store still fail closed", async () => {
    const foreignDir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-p3e-foreign-"));
    const foreign = await otc.composeOwnerTrustForTest({ stateFile: path.join(foreignDir, "ownertrust.json") });
    try {
        assert.equal(foreign.identityStore, null);
        assert.equal(await foreign.loadCanonicalIdentity(), null);

        // A REAL Owner and a REAL proof: the ONLY missing input is canonical
        // device state, so the refusal is unambiguously the fail-closed path.
        const foreignKey = crypto.generateKeyPairSync("ed25519");
        const ceremony = await foreign.firstOwnerBootstrap.begin({
            principalId: "p3e-foreign-owner",
            mode: "external",
            publicKeyPem: foreignKey.publicKey.export({ type: "spki", format: "pem" })
        });
        await foreign.firstOwnerBootstrap.complete({
            ceremonyId: ceremony.ceremonyId,
            signature: sign(ceremony.challenge, foreignKey)
        });
        const challenge = foreign.cliSession.beginChallenge({ deviceId: "p3e-foreign-device", surfaceId: SURFACE });
        const denied = await foreign.cliSession.issueSession({
            proof: { nonce: challenge.nonce, signature: sign(challenge, foreignKey) },
            deviceId: "p3e-foreign-device",
            surfaceId: SURFACE,
            bindingSecret: "s",
            identityService: { openSession: () => ({ sessionId: "p" }) }
        });
        assert.equal(denied.ok, false);
        assert.equal(denied.code, "OT_IDENTITY_UNAVAILABLE");
        assert.equal(denied.session, undefined);
    } finally {
        foreign.close();
    }
});

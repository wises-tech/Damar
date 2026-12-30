"use strict";

/**
 * T2 — CANONICAL BOUNDED CLI SESSION: proof-of-possession + issuance.
 *
 * These are adversarial controls over the REAL canonical contracts: the
 * production OwnerTrust composition (fresh per test, durable state file) with
 * a test-generated Ed25519 Owner enrolled through the sealed first-Owner
 * ceremony, and the production Device Identity aggregate paired through the
 * canonical beginPairing/submitChallenge/ownerConfirm flow.
 *
 * No test-only authority shortcut exists here: every proof is a real Ed25519
 * signature over the canonical challenge, and every device proof is the real
 * pairing-minted binding credential.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const emb = require("../../src/embodiment");
const { createProofVerifier } = require("../../src/authority/ownerTrust");
const { createCliSessionAuthority } = require("../../src/authority/ownerTrust/cliSession");
const otc = require("../../src/authority/ownerTrustComposition");

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "cli-session-"));
}

function sign(challenge, key) {
    return crypto.sign(null, otc.canonicalChallenge(challenge), key.privateKey).toString("base64url");
}

/** Real canonical fabric: durable OwnerTrust composition + enrolled Owner + paired device. */
async function fabric({ ttlMs = 60_000 } = {}) {
    const dir = tmpDir();
    const composition = await otc.composeOwnerTrustForTest({ stateFile: path.join(dir, "ownertrust.json") });
    const key = crypto.generateKeyPairSync("ed25519");
    const ceremony = await composition.firstOwnerBootstrap.begin({
        principalId: "cli-owner",
        mode: "external",
        publicKeyPem: key.publicKey.export({ type: "spki", format: "pem" })
    });
    await composition.firstOwnerBootstrap.complete({
        ceremonyId: ceremony.ceremonyId,
        signature: sign(ceremony.challenge, key)
    });

    // Canonical device pairing (production aggregate): ownerConfirm mints the
    // one-time binding credential the device must later prove possession of.
    const devices = emb.createIdentityService({});
    const device = devices.registerIdentity({ namespace: "cli", stableKey: `dev-${path.basename(dir)}`, displayName: "CLI device" });
    const pairing = devices.beginPairing(device.deviceId);
    devices.submitChallenge({
        pairingId: pairing.pairingId,
        challengeId: pairing.challenge.challengeId,
        secret: pairing.challenge.secret
    });
    const confirmed = devices.ownerConfirm(pairing.pairingId);

    // Live canonical device view: a fresh read of the canonical aggregate for
    // every issuance/verification decision (never cached, never caller input).
    const readCanonicalDevice = async (deviceId) => {
        const snapshot = devices.serialize();
        const row = snapshot.devices.find((d) => d.deviceId === deviceId);
        if (!row) return null;
        return { deviceId: row.deviceId, pairingState: row.pairingState, bindingDigest: row.bindingDigest };
    };

    let now = Date.now();
    const clock = () => now;
    const proofVerifier = createProofVerifier({ registry: composition.registry, clock });
    const cliSession = createCliSessionAuthority({ registry: composition.registry, proofVerifier, clock, ttlMs, readCanonicalDevice });

    return {
        dir,
        composition,
        registry: composition.registry,
        key,
        devices,
        deviceId: device.deviceId,
        bindingSecret: confirmed.bindingCredential.secret,
        readCanonicalDevice,
        cliSession,
        proofVerifier,
        advance: (ms) => { now += ms; },
        close: () => composition.close()
    };
}

/** Complete ceremony for one (device, surface) pair. */
async function issue(f, { deviceId = f.deviceId, surfaceId = "cli:daemon", bindingSecret = f.bindingSecret, challenge = null } = {}) {
    const ch = challenge ?? f.cliSession.beginChallenge({ deviceId, surfaceId });
    const result = await f.cliSession.issueSession({
        proof: { nonce: ch.nonce, signature: sign(ch, f.key) },
        deviceId,
        surfaceId,
        bindingSecret,
        identityService: f.devices
    });
    return { challenge: ch, result };
}

test("T2: a canonical Owner proof + device proof-of-possession yields one bounded session", async () => {
    const f = await fabric();
    const { challenge, result } = await issue(f);
    assert.equal(result.ok, true);
    assert.equal(result.session.principalId, "cli-owner");
    assert.equal(result.session.deviceId, f.deviceId);
    assert.equal(result.session.surfaceId, "cli:daemon");
    assert.deepEqual(result.session.scope, ["cli:daemon"]);
    assert.equal(result.session.expiresAtMs - result.session.issuedAtMs, 60_000, "session carries its own bounded expiry");
    assert.ok(result.session.expiresAtMs < challenge.expiresAtMs, "the session's bound is independent of the challenge's");
    const verdict = await f.cliSession.verifySession(result.session, { deviceId: f.deviceId, surfaceId: "cli:daemon" });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.principalId, "cli-owner");
    f.close();
});

test("T2: an invalid ownership proof is refused and mints nothing", async () => {
    const f = await fabric();
    const challenge = f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });
    const forged = { nonce: challenge.nonce, signature: sign(challenge, crypto.generateKeyPairSync("ed25519")) };
    const result = await f.cliSession.issueSession({
        proof: forged, deviceId: f.deviceId, surfaceId: "cli:daemon",
        bindingSecret: f.bindingSecret, identityService: f.devices
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "OT_PROOF_INVALID");
    // The nonce was NOT burned by an invalid signature: a genuine proof still works.
    const good = await issue(f, { challenge });
    assert.equal(good.result.ok, true);
    f.close();
});

test("T2: an expired challenge cannot be redeemed", async () => {
    const f = await fabric();
    const challenge = f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });
    f.advance(121_000); // beyond the proof verifier's nonce TTL
    const { result } = await issue(f, { challenge });
    assert.equal(result.ok, false);
    assert.equal(result.code, "OT_PROOF_EXPIRED");
    f.close();
});

test("T2: a duplicate challenge response is replay-refused (one-use nonce)", async () => {
    const f = await fabric();
    const challenge = f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });
    const proof = { nonce: challenge.nonce, signature: sign(challenge, f.key) };
    const args = { proof, deviceId: f.deviceId, surfaceId: "cli:daemon", bindingSecret: f.bindingSecret, identityService: f.devices };
    const [first, second] = await Promise.all([
        f.cliSession.issueSession(args),
        f.cliSession.issueSession(args)
    ]);
    const ok = [first, second].filter((r) => r.ok);
    assert.equal(ok.length, 1, "exactly one issuance may consume the challenge");
    assert.equal([first, second].find((r) => !r.ok).code, "OT_PROOF_REPLAY");
    f.close();
});

test("T2: a proof is bound to its canonical device and surface (no substitution)", async () => {
    const f = await fabric();
    const challenge = f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });

    const other = await issue(f, { challenge, surfaceId: "cli:tunnel" });
    assert.equal(other.result.ok, false);
    assert.equal(other.result.code, "OT_PROOF_CONTEXT_MISMATCH");

    const otherDevice = await issue(f, { challenge, deviceId: "dev-elsewhere" });
    assert.equal(otherDevice.result.ok, false);
    assert.equal(otherDevice.result.code, "OT_PROOF_CONTEXT_MISMATCH");

    // The genuine pair still consumes it exactly once.
    const good = await issue(f, { challenge });
    assert.equal(good.result.ok, true);
    f.close();
});

test("T2: pairing alone is not ownership — a valid device proof without an Owner proof is refused", async () => {
    const f = await fabric();
    const stranger = crypto.generateKeyPairSync("ed25519");
    const challenge = f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });
    const result = await f.cliSession.issueSession({
        proof: { nonce: challenge.nonce, signature: sign(challenge, stranger) },
        deviceId: f.deviceId, surfaceId: "cli:daemon",
        bindingSecret: f.bindingSecret, identityService: f.devices
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "OT_PROOF_INVALID");
    f.close();
});

test("T2: a caller-controlled device reference without the binding credential is refused", async () => {
    const f = await fabric();
    const wrong = await issue(f, { bindingSecret: "not-the-pairing-secret" });
    assert.equal(wrong.result.ok, false);
    assert.equal(wrong.result.code, "OT_DEVICE_PROOF_FAILED");
    f.close();
});

test("T2: a revoked device cannot obtain a session (device revocation cascades)", async () => {
    const f = await fabric();
    f.devices.revoke(f.deviceId);
    const { result } = await issue(f);
    assert.equal(result.ok, false);
    assert.equal(result.code, "OT_DEVICE_REVOKED");
    f.close();
});

test("T2: a poisoned identity service fails closed", async () => {
    const f = await fabric();
    const poisoned = {
        openSession() { throw Object.assign(new Error("pid poisoned"), { code: "PID_PERSISTENCE_RELOAD_REQUIRED" }); }
    };
    const challenge = f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });
    const result = await f.cliSession.issueSession({
        proof: { nonce: challenge.nonce, signature: sign(challenge, f.key) },
        deviceId: f.deviceId, surfaceId: "cli:daemon",
        bindingSecret: f.bindingSecret, identityService: poisoned
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "OT_DEVICE_PROOF_FAILED");
    f.close();
});

test("T2: an expired session is refused", async () => {
    const f = await fabric({ ttlMs: 1_000 });
    const { result } = await issue(f);
    assert.equal(result.ok, true);
    f.advance(1_500);
    const verdict = await f.cliSession.verifySession(result.session);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "OT_SESSION_EXPIRED");
    f.close();
});

test("T2: an explicitly revoked session is refused", async () => {
    const f = await fabric();
    const { result } = await issue(f);
    assert.equal(f.cliSession.revokeSession(result.session.sessionId), true);
    const verdict = await f.cliSession.verifySession(result.session);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "OT_SESSION_REVOKED");
    f.close();
});

test("T2: a session is scoped to its device and surface", async () => {
    const f = await fabric();
    const { result } = await issue(f, { surfaceId: "cli:daemon" });
    assert.equal((await f.cliSession.verifySession(result.session, { surfaceId: "cli:tunnel" })).code, "OT_SESSION_SURFACE_MISMATCH");
    assert.equal((await f.cliSession.verifySession(result.session, { deviceId: "dev-elsewhere" })).code, "OT_SESSION_DEVICE_MISMATCH");
    assert.equal((await f.cliSession.verifySession(result.session, { deviceId: f.deviceId, surfaceId: "cli:daemon" })).ok, true);
    f.close();
});

test("T2: forged and foreign session objects are refused (no caller-minted trust)", async () => {
    const f = await fabric();
    const { result } = await issue(f);
    const clone = { ...result.session };
    assert.equal((await f.cliSession.verifySession(clone)).code, "OT_SESSION_FORGED", "a structural clone is not a session");
    assert.equal((await f.cliSession.verifySession(null)).code, "OT_SESSION_FORGED");
    assert.equal((await f.cliSession.verifySession({ sessionId: result.session.sessionId, principalId: "cli-owner" })).code, "OT_SESSION_FORGED");
    f.close();
});

test("T2: any security-relevant registry mutation stales outstanding sessions", async () => {
    const f = await fabric();
    const { result } = await issue(f);
    assert.equal((await f.cliSession.verifySession(result.session)).ok, true);
    // A binding change bumps the canonical trust generation (durable, persisted).
    await f.registry.addBinding({
        principalId: "cli-owner", kind: "transport", peer: "console:other", method: "test-mutation"
    });
    const verdict = await f.cliSession.verifySession(result.session);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "OT_GENERATION_STALE");
    f.close();
});

test("T2: a revoked Owner credential stops issuance and stales live sessions", async () => {
    const f = await fabric();
    const { result } = await issue(f);
    const credentialId = f.registry.getOwner().credentials[0];
    await f.registry.revokeCredential({ credentialId });

    assert.throws(() => f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" }),
        (error) => error.code === "OT_CREDENTIAL_REVOKED",
        "no new challenge may be issued for a revoked Owner credential");

    const verdict = await f.cliSession.verifySession(result.session);
    assert.equal(verdict.ok, false);
    assert.ok(["OT_GENERATION_STALE", "OT_CREDENTIAL_REVOKED"].includes(verdict.code));
    f.close();
});

test("T2: stale Owner generation (credential rotation) stales live sessions and re-binds the challenge", async () => {
    const f = await fabric();
    const { result } = await issue(f);
    assert.equal((await f.cliSession.verifySession(result.session)).ok, true);

    await f.registry.rotateCredential({
        principalId: "cli-owner",
        newCredential: {
            credentialId: "cli-owner-cred-2",
            publicKeyPem: f.key.publicKey.export({ type: "spki", format: "pem" })
        }
    });
    const stale = await f.cliSession.verifySession(result.session);
    assert.equal(stale.ok, false);
    assert.equal(stale.code, "OT_GENERATION_STALE");

    // The next challenge binds to the ROTATED credential only.
    const challenge = f.cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });
    assert.equal(challenge.credentialId, "cli-owner-cred-2");
    const fresh = await issue(f, { challenge });
    assert.equal(fresh.result.ok, true);
    f.close();
});

test("T2: restart does not resurrect authority or sessions (fail-closed reload)", async () => {
    const f = await fabric();
    const { result } = await issue(f);
    const stateFile = path.join(f.dir, "ownertrust.json");
    f.close();

    const reloaded = await otc.composeOwnerTrustForTest({ stateFile });
    try {
        const clock = () => Date.now();
        const proofVerifier = createProofVerifier({ registry: reloaded.registry, clock });
        const cliSession = createCliSessionAuthority({
            registry: reloaded.registry, proofVerifier, clock,
            readCanonicalDevice: f.readCanonicalDevice
        });
        // The pre-restart session object is not trustworthy in the new process.
        const verdict = await cliSession.verifySession(result.session);
        assert.equal(verdict.ok, false);
        assert.equal(verdict.code, "OT_SESSION_FORGED");
        // The canonical Owner identity itself survives; a FRESH ceremony is required.
        assert.equal(reloaded.registry.getOwner().principalId, "cli-owner");
        const challenge = cliSession.beginChallenge({ deviceId: f.deviceId, surfaceId: "cli:daemon" });
        const fresh = await cliSession.issueSession({
            proof: { nonce: challenge.nonce, signature: sign(challenge, f.key) },
            deviceId: f.deviceId, surfaceId: "cli:daemon",
            bindingSecret: f.bindingSecret, identityService: f.devices
        });
        assert.equal(fresh.ok, true, "a fresh proof-of-possession ceremony is required and sufficient");
    } finally {
        reloaded.close();
    }
});

test("T2: a compromised pending registration claim cannot promote a CLI surface", async () => {
    const f = await fabric();
    const { result } = await issue(f);
    assert.equal(result.ok, true);
    // Even holding a valid bounded Owner session, a caller-supplied surface claim
    // is inert: promotion requires the canonical OwnerTrust contract, which the
    // isolated identity aggregate deliberately cannot supply.
    const surface = f.devices.createPendingRegistration({
        surfaceId: "cli:daemon",
        deviceId: f.deviceId,
        ownerId: "cli-owner",
        ownerGeneration: 1,
        credentialRef: "cred:ref"
    });
    assert.equal(surface.status, "PENDING");
    assert.throws(() => f.devices.activateFromCanonicalPairing({
        surfaceId: "cli:daemon",
        pairingRef: surface.pairingRef,
        ownerId: "cli-owner",
        ownerGeneration: 1,
        revision: surface.registrationRevision
    }), (error) => error.code === "PID_SURFACE_OWNER_UNAVAILABLE",
    "a caller-supplied reference must not be promoted to owner authority");
    f.close();
});

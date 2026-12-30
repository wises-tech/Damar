"use strict";

/**
 * F-1 REPAIR — LIVE CANONICAL DEVICE TRUST for bounded CLI sessions.
 *
 * The T2 contract revalidates the OWNER TRUST REGISTRY at verify time.  This
 * suite proves the second half of the invariant: a CLI session is also void
 * as soon as the canonical DEVICE IDENTITY state stops saying PAIRED with the
 * binding minted at issuance — including a revocation committed by another
 * process after the session was minted.
 *
 * Every security decision below runs through the real production
 * composition: a durable OwnerTrust state file, a real Ed25519 Owner enrolled
 * through the sealed first-Owner ceremony, a real DeviceIdentityService
 * paired through beginPairing/submitChallenge/ownerConfirm, and a real
 * IdentityStore file snapshot.  The session authority reads COMMITTED device
 * state on every decision; nothing here is a caller-supplied status.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const emb = require("../../src/embodiment");
const {
    createFileIdentityStore, persistIdentity, loadIdentity
} = require("../../src/embodiment/identity/store");
const { createProofVerifier } = require("../../src/authority/ownerTrust");
const { createCliSessionAuthority } = require("../../src/authority/ownerTrust/cliSession");
const otc = require("../../src/authority/ownerTrustComposition");
const { identityCapabilityRuntime } = require("../helpers/identityCapabilityFixture");

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "cli-live-"));
}

function sign(challenge, key) {
    return crypto.sign(null, otc.canonicalChallenge(challenge), key.privateKey).toString("base64url");
}

async function enrollOwner(composition) {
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
    return key;
}

/** Real canonical device pairing; returns the binding credential shown once. */
function pairDevice(devices, stableKey) {
    const device = devices.registerIdentity({ namespace: "cli", stableKey, displayName: stableKey });
    const pairing = devices.beginPairing(device.deviceId);
    devices.submitChallenge({
        pairingId: pairing.pairingId,
        challengeId: pairing.challenge.challengeId,
        secret: pairing.challenge.secret
    });
    const confirmed = devices.ownerConfirm(pairing.pairingId);
    return {
        deviceId: device.deviceId,
        bindingSecret: confirmed.bindingCredential.secret,
        stableKey
    };
}

function deviceView(service, deviceId) {
    const row = service.serialize().devices.find((d) => d.deviceId === deviceId);
    if (!row) return null;
    return { deviceId: row.deviceId, pairingState: row.pairingState, bindingDigest: row.bindingDigest };
}

/** Durability-equivalent reader: committed snapshot on every call. */
function durableReader(store) {
    return async (deviceId) => {
        const service = await loadIdentity({ store });
        if (!service) return null;
        return deviceView(service, deviceId);
    };
}

/**
 * Durable fabric: composition-root wiring (compose wires the production
 * reader from the IdentityStore), real Owner, real paired devices, one
 * committed identity snapshot.
 */
async function durableFabric({ stableKeys = ["cli-a"] } = {}) {
    const dir = tmpDir();
    const identityFile = path.join(dir, "identity.json");
    const store = createFileIdentityStore(identityFile, { capabilityRuntime: identityCapabilityRuntime() });
    const composition = await otc.composeOwnerTrustForTest({
        stateFile: path.join(dir, "ownertrust.json"),
        identityStore: store
    });
    try {
        const key = await enrollOwner(composition);
        const devices = emb.createIdentityService({});
        const records = stableKeys.map((stableKey) => pairDevice(devices, stableKey));
        await persistIdentity(devices, store);
        return {
            dir, identityFile, store, composition,
            registry: composition.registry,
            key, devices, records,
            cliSession: composition.cliSession,
            commit: () => persistIdentity(devices, store),
            close: () => composition.close()
        };
    } catch (error) {
        composition.close();
        throw error;
    }
}

/** In-memory fabric: reader over the live aggregate (used for poison tests). */
async function memoryFabric() {
    const dir = tmpDir();
    const composition = await otc.composeOwnerTrustForTest({ stateFile: path.join(dir, "ownertrust.json") });
    try {
        const key = await enrollOwner(composition);
        const devices = emb.createIdentityService({});
        const record = pairDevice(devices, "cli-memory");
        const proofVerifier = createProofVerifier({ registry: composition.registry, clock: () => Date.now() });
        const cliSession = createCliSessionAuthority({
            registry: composition.registry,
            proofVerifier,
            readCanonicalDevice: async (deviceId) => deviceView(devices, deviceId)
        });
        return {
            dir, composition, registry: composition.registry, key, devices, record,
            proofVerifier, cliSession, close: () => composition.close()
        };
    } catch (error) {
        composition.close();
        throw error;
    }
}

async function issue(f, record, { surfaceId = "cli:daemon", identityService = f.devices } = {}) {
    const challenge = f.cliSession.beginChallenge({ deviceId: record.deviceId, surfaceId });
    const result = await f.cliSession.issueSession({
        proof: { nonce: challenge.nonce, signature: sign(challenge, f.key) },
        deviceId: record.deviceId,
        surfaceId,
        bindingSecret: record.bindingSecret,
        identityService
    });
    return { challenge, result };
}

/* ------------------------------------------------------------------ F01-F04 */

test("F01: a valid session passes before canonical revocation", async () => {
    const f = await durableFabric();
    try {
        const { result } = await issue(f, f.records[0]);
        assert.equal(result.ok, true);
        const verdict = await f.cliSession.verifySession(result.session);
        assert.equal(verdict.ok, true);
        assert.equal(verdict.deviceId, f.records[0].deviceId);
    } finally {
        f.close();
    }
});

test("F02: canonical device revocation commits to durable identity state", async () => {
    const f = await durableFabric();
    try {
        const { result } = await issue(f, f.records[0]);
        assert.equal(result.ok, true);
        f.devices.revoke(f.records[0].deviceId);
        const committed = await f.commit();
        assert.ok(committed.snapshotRevision >= 2, "revocation produced a new committed snapshot");

        const reloaded = await loadIdentity({ store: f.store });
        const view = reloaded.getIdentity(f.records[0].deviceId);
        assert.equal(view.pairingState, "REVOKED");
        assert.equal(view.trustState, "REVOKED");
    } finally {
        f.close();
    }
});

test("F03: the PREVIOUS session immediately rejects after committed canonical revocation", async () => {
    const f = await durableFabric();
    try {
        const { result } = await issue(f, f.records[0]);
        assert.equal((await f.cliSession.verifySession(result.session)).ok, true);

        f.devices.revoke(f.records[0].deviceId);
        await f.commit();

        const verdict = await f.cliSession.verifySession(result.session);
        assert.equal(verdict.ok, false);
        assert.equal(verdict.code, "OT_DEVICE_REVOKED");
    } finally {
        f.close();
    }
});

test("F04: a second verify attempt remains rejected", async () => {
    const f = await durableFabric();
    try {
        const { result } = await issue(f, f.records[0]);
        f.devices.revoke(f.records[0].deviceId);
        await f.commit();

        const first = await f.cliSession.verifySession(result.session);
        const second = await f.cliSession.verifySession(result.session);
        assert.equal(first.code, "OT_DEVICE_REVOKED");
        assert.equal(second.code, "OT_DEVICE_REVOKED");
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F05 */

test("F05: fresh session issuance for a revoked device is refused (even with a permissive caller-supplied service)", async () => {
    const f = await durableFabric();
    try {
        f.devices.revoke(f.records[0].deviceId);
        await f.commit();

        // This service ANSWERS "possession ok" for anything.  It must not be
        // able to override committed canonical device state.
        const permissive = {
            openSession() { return { sessionId: "forged-probe" }; },
            closeSession() { return true; }
        };
        const { result } = await issue(f, f.records[0], { identityService: permissive });
        assert.equal(result.ok, false);
        assert.equal(result.code, "OT_DEVICE_REVOKED");
        assert.equal(result.session, undefined, "no session object is minted");
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F06 */

test("F06: an existing healthy device session still works while a sibling device is revoked", async () => {
    const f = await durableFabric({ stableKeys: ["cli-a", "cli-b"] });
    try {
        const [a, b] = f.records;
        const sessionA = (await issue(f, a)).result;
        const sessionB = (await issue(f, b)).result;
        assert.equal(sessionA.ok, true);
        assert.equal(sessionB.ok, true);

        f.devices.revoke(a.deviceId);
        await f.commit();

        assert.equal((await f.cliSession.verifySession(sessionA.session)).code, "OT_DEVICE_REVOKED");
        const verdictB = await f.cliSession.verifySession(sessionB.session);
        assert.equal(verdictB.ok, true, "unrelated device trust is unaffected");
        assert.equal(verdictB.deviceId, b.deviceId);
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F07 */

test("F07: changing registry generation invalidates a previously issued session", async () => {
    const f = await durableFabric();
    try {
        const { result } = await issue(f, f.records[0]);
        assert.equal((await f.cliSession.verifySession(result.session)).ok, true);
        await f.registry.addBinding({
            principalId: "cli-owner", kind: "transport", peer: "console:other", method: "f07-generation"
        });
        const verdict = await f.cliSession.verifySession(result.session);
        assert.equal(verdict.ok, false);
        assert.equal(verdict.code, "OT_GENERATION_STALE");
    } finally {
        f.close();
    }
});

test("F07: changing the canonical binding digest invalidates a previously issued session", async () => {
    const f = await durableFabric();
    try {
        const record = f.records[0];
        const { result } = await issue(f, record);
        assert.equal((await f.cliSession.verifySession(result.session)).ok, true);

        // A real re-pair of the SAME canonical deviceId (deterministic from
        // namespace+stableKey) produces a new binding credential.  Commit it
        // at the current durable revision through the real store CAS.
        const revision = JSON.parse(fs.readFileSync(f.identityFile, "utf8")).snapshotRevision;
        const rebind = emb.createIdentityService({});
        rebind.acceptSnapshotRevision(revision);
        const rebound = pairDevice(rebind, record.stableKey);
        assert.equal(rebound.deviceId, record.deviceId, "same canonical device");
        assert.notEqual(rebound.bindingSecret, record.bindingSecret);
        await persistIdentity(rebind, f.store);

        const committed = (await loadIdentity({ store: f.store })).serialize()
            .devices.find((d) => d.deviceId === record.deviceId);
        assert.notEqual(committed.bindingDigest, result.session.bindingDigest,
            "the committed binding digest really changed");

        const verdict = await f.cliSession.verifySession(result.session);
        assert.equal(verdict.ok, false);
        assert.equal(verdict.code, "OT_DEVICE_BINDING_CHANGED");
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F08 */

test("F08: poisoned identity state cannot authorize session verification or issuance", async () => {
    const f = await memoryFabric();
    try {
        const { result } = await issue(f, f.record);
        assert.equal((await f.cliSession.verifySession(result.session)).ok, true);

        // Real poison: the aggregate's in-memory rows are no longer committed
        // truth, and its own serializer refuses to publish them.
        f.devices.invalidatePersistence();

        const verdict = await f.cliSession.verifySession(result.session);
        assert.equal(verdict.ok, false);
        assert.equal(verdict.code, "OT_IDENTITY_UNAVAILABLE");

        const issued = await issue(f, f.record);
        assert.equal(issued.result.ok, false);
        assert.equal(issued.result.code, "OT_IDENTITY_UNAVAILABLE");
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F09 */

test("F09: restart cannot resurrect revoked sessions or revoked device trust", async () => {
    const f = await durableFabric();
    try {
        const { result } = await issue(f, f.records[0]);
        f.devices.revoke(f.records[0].deviceId);
        await f.commit();

        // A fresh process/closure: empty session brand, durable registry and
        // durable identity state reloaded from disk.
        const restarted = createCliSessionAuthority({
            registry: f.registry,
            proofVerifier: createProofVerifier({ registry: f.registry, clock: () => Date.now() }),
            readCanonicalDevice: durableReader(f.store)
        });
        const oldSession = await restarted.verifySession(result.session);
        assert.equal(oldSession.ok, false);
        assert.equal(oldSession.code, "OT_SESSION_FORGED");

        const challenge = restarted.beginChallenge({ deviceId: f.records[0].deviceId, surfaceId: "cli:daemon" });
        const fresh = await restarted.issueSession({
            proof: { nonce: challenge.nonce, signature: sign(challenge, f.key) },
            deviceId: f.records[0].deviceId, surfaceId: "cli:daemon",
            bindingSecret: f.records[0].bindingSecret, identityService: f.devices
        });
        assert.equal(fresh.ok, false);
        assert.equal(fresh.code, "OT_DEVICE_REVOKED");
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F10 */

test("F10: concurrent verification and revocation respects the commit boundary", async () => {
    const f = await durableFabric();
    try {
        const { result } = await issue(f, f.records[0]);

        // Documented boundary: a verification that BEGINS after
        // persistIdentity() resolves observes the revocation.  A verification
        // already in flight may settle on the pre-commit snapshot; it can
        // never authorize a later action because the next verify re-reads.
        const inFlight = f.cliSession.verifySession(result.session);
        const revokeAndCommit = (async () => {
            f.devices.revoke(f.records[0].deviceId);
            return f.commit();
        })();
        const [concurrent] = await Promise.all([inFlight, revokeAndCommit]);
        if (concurrent.ok === false) assert.equal(concurrent.code, "OT_DEVICE_REVOKED");

        const afterCommit = await f.cliSession.verifySession(result.session);
        assert.equal(afterCommit.ok, false);
        assert.equal(afterCommit.code, "OT_DEVICE_REVOKED");
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F11 */

test("F11: a revocation committed by ANOTHER PROCESS rejects the old session here", async () => {
    const f = await durableFabric();
    try {
        const record = f.records[0];
        const { result } = await issue(f, record);
        assert.equal((await f.cliSession.verifySession(result.session)).ok, true);

        const worker = path.join(__dirname, "..", "helpers", "identityProcessWorker.js");
        const config = {
            file: f.identityFile,
            base: "durable",
            mutation: "revoke",
            deviceId: record.deviceId,
            replayRoot: path.join(f.dir, "replay-b"),
            anchorRoot: path.join(f.dir, "anchor-b")
        };
        const output = execFileSync(process.execPath, [worker, JSON.stringify(config)], {
            encoding: "utf8",
            timeout: 60_000
        });
        const parsed = JSON.parse(output);
        assert.equal(parsed.ok, true, output);

        const committed = await loadIdentity({ store: f.store });
        assert.equal(committed.getIdentity(record.deviceId).pairingState, "REVOKED");

        const verdict = await f.cliSession.verifySession(result.session);
        assert.equal(verdict.ok, false);
        assert.equal(verdict.code, "OT_DEVICE_REVOKED");
    } finally {
        f.close();
    }
});

/* ---------------------------------------------------------------------- F12 */

test("F12: an unreadable or corrupt canonical identity snapshot rejects safely", async () => {
    const f = await durableFabric();
    try {
        const record = f.records[0];
        const { result } = await issue(f, record);
        assert.equal((await f.cliSession.verifySession(result.session)).ok, true);

        fs.writeFileSync(f.identityFile, "{ not a canonical identity snapshot", "utf8");
        const corrupt = await f.cliSession.verifySession(result.session);
        assert.equal(corrupt.ok, false);
        assert.equal(corrupt.code, "OT_IDENTITY_UNAVAILABLE");

        const refusedIssue = await issue(f, record);
        assert.equal(refusedIssue.result.ok, false);
        assert.equal(refusedIssue.result.code, "OT_IDENTITY_UNAVAILABLE");

        fs.rmSync(f.identityFile);
        const missing = await f.cliSession.verifySession(result.session);
        assert.equal(missing.ok, false);
        assert.equal(missing.code, "OT_DEVICE_UNKNOWN");
    } finally {
        f.close();
    }
});

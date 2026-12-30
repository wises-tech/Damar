"use strict";

/**
 * R5B-2 — trust-read boundaries for Device Identity & Pairing.
 *
 * After a rejected persistence commit the in-memory aggregate is POISONED:
 * its mutation may or may not exist durably, so it must not supply ANY
 * authoritative trust information. The only legal recovery is a canonical
 * durable reload (loadIdentity -> DeviceIdentityService.restore).
 *
 * These controls exercise the production Manager-owned capability runtime /
 * file store path; they do not fabricate a poisoned flag directly.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const emb = require("../../src/embodiment");
const {
    createFileIdentityStore,
    persistIdentity,
    loadIdentity
} = require("../../src/embodiment/identity/store");
const { identityCapabilityRuntime } = require("../helpers/identityCapabilityFixture");

function fileStore(file) {
    return createFileIdentityStore(file, { capabilityRuntime: identityCapabilityRuntime() });
}

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "identity-trust-read-"));
}

function pairDevice(svc, stableKey) {
    const dev = svc.registerIdentity({ namespace: "channel", stableKey, displayName: stableKey });
    const pairing = svc.beginPairing(dev.deviceId);
    svc.submitChallenge({
        pairingId: pairing.pairingId,
        challengeId: pairing.challenge.challengeId,
        secret: pairing.challenge.secret
    });
    const confirmed = svc.ownerConfirm(pairing.pairingId);
    return { deviceId: dev.deviceId, bindingSecret: confirmed.bindingCredential.secret };
}

function assertPoisoned(read) {
    assert.throws(read, (error) => error.code === "PID_PERSISTENCE_RELOAD_REQUIRED");
}

function cleanup(fx) {
    fs.rmSync(fx.dir, { recursive: true, force: true });
}

/**
 * Winner commits a paired device + pending CLI surface at revision 1.
 * A second service builds divergent local state at revision 0, is rejected
 * by the durable fence, and is therefore poisoned for trust purposes.
 */
async function poisonedFixture(stableKey) {
    const dir = tmpDir();
    const file = path.join(dir, "identity.json");
    const winner = emb.createIdentityService({});
    const { deviceId, bindingSecret } = pairDevice(winner, stableKey);
    const surface = winner.createPendingRegistration({
        surfaceId: `cli:${stableKey}-surface`,
        deviceId,
        ownerId: "owner-a",
        ownerGeneration: 1,
        credentialRef: "key:1"
    });
    await persistIdentity(winner, fileStore(file));

    const stale = emb.createIdentityService({});
    const staleDevice = stale.registerIdentity({
        namespace: "channel", stableKey: `${stableKey}-stale`, displayName: "stale"
    });
    await assert.rejects(
        () => persistIdentity(stale, fileStore(file)),
        (error) => error.code === "PID_SNAPSHOT_CONFLICT"
    );
    return {
        dir, file, winner, deviceId, bindingSecret, surface,
        stale, staleDeviceId: staleDevice.deviceId
    };
}

test("A01: poisoned device trust lookup rejects", async () => {
    const fx = await poisonedFixture("a01");
    try {
        assertPoisoned(() => fx.stale.getIdentity(fx.deviceId));
    } finally { cleanup(fx); }
});

test("A02: poisoned pairing eligibility and lifecycle reads reject", async () => {
    const fx = await poisonedFixture("a02");
    try {
        for (const read of [
            () => fx.stale.history(fx.deviceId),
            () => fx.stale.stats(),
            () => fx.stale.listIdentities(),
            () => fx.stale.listIdentities({ trustState: "PAIRED" })
        ]) assertPoisoned(read);
    } finally { cleanup(fx); }
});

test("A03: poisoned credential and session eligibility reads reject", async () => {
    const fx = await poisonedFixture("a03");
    try {
        for (const read of [
            () => fx.stale.openSession({ deviceId: fx.deviceId, bindingSecret: fx.bindingSecret }),
            () => fx.stale.getSession("none"),
            () => fx.stale.listSessions(fx.deviceId)
        ]) assertPoisoned(read);
    } finally { cleanup(fx); }
});

test("A04: poisoned CLI surface lookup rejects", async () => {
    const fx = await poisonedFixture("a04");
    try {
        for (const read of [
            () => fx.stale.readRegistration(fx.surface.surfaceId),
            () => fx.stale.listRegistrationsForDevice(fx.deviceId)
        ]) assertPoisoned(read);
    } finally { cleanup(fx); }
});

test("A05: poisoned authorization projection rejects", async () => {
    const fx = await poisonedFixture("a05");
    try {
        for (const read of [
            () => fx.stale.serialize(),
            () => fx.stale.listIdentities()
        ]) assertPoisoned(read);
        // The raw projection cannot be re-published/re-committed either.
        await assert.rejects(
            () => persistIdentity(fx.stale, fileStore(fx.file)),
            (error) => error.code === "PID_PERSISTENCE_RELOAD_REQUIRED"
        );
    } finally { cleanup(fx); }
});

test("A06: poisoned mutations remain rejected before domain validation", async () => {
    const fx = await poisonedFixture("a06");
    try {
        const attempts = [
            () => fx.stale.registerIdentity({ namespace: "channel", stableKey: "another" }),
            () => fx.stale.rename(fx.staleDeviceId, "renamed"),
            () => fx.stale.setBodyRelation(fx.staleDeviceId, "COMPANION"),
            () => fx.stale.setPresence(fx.staleDeviceId, "ONLINE"),
            () => fx.stale.observeCapabilities(fx.staleDeviceId, ["camera"]),
            () => fx.stale.beginPairing(fx.staleDeviceId),
            () => fx.stale.submitChallenge({}),
            () => fx.stale.ownerConfirm("missing"),
            () => fx.stale.cancelPairing("missing"),
            () => fx.stale.setTrust(fx.staleDeviceId, "TRUSTED"),
            () => fx.stale.revoke(fx.staleDeviceId),
            () => fx.stale.reEnrollAfterExpiry(fx.staleDeviceId),
            () => fx.stale.openSession({ deviceId: fx.staleDeviceId, bindingSecret: "x" }),
            () => fx.stale.closeSession("missing"),
            () => fx.stale.createPendingRegistration({
                surfaceId: "cli:poisoned-new", deviceId: fx.staleDeviceId,
                ownerId: "owner-a", ownerGeneration: 1, credentialRef: "key:2"
            }),
            () => fx.stale.activateFromCanonicalPairing({
                surfaceId: fx.surface.surfaceId, pairingRef: "0".repeat(64),
                ownerId: "owner-a", ownerGeneration: 1, revision: 1
            }),
            () => fx.stale.revokeRegistration({ surfaceId: fx.surface.surfaceId, revision: 1 }),
            () => fx.stale.acceptSnapshotRevision(9)
        ];
        for (const mutate of attempts) assertPoisoned(mutate);
    } finally { cleanup(fx); }
});

test("A07: fresh durable reload restores usability", async () => {
    const fx = await poisonedFixture("a07");
    try {
        const restored = await loadIdentity({ store: fileStore(fx.file) });
        assert.equal(restored.getIdentity(fx.deviceId).pairingState, "PAIRED");
        assert.equal(restored.readRegistration(fx.surface.surfaceId).status, "PENDING");
        assert.equal(restored.getSession("none"), null);
        assert.deepEqual(restored.listSessions(fx.deviceId), []);
        const session = restored.openSession({
            deviceId: fx.deviceId, bindingSecret: fx.bindingSecret
        });
        assert.equal(session.deviceId, fx.deviceId);
        restored.closeSession(session.sessionId);
        assert.equal(restored.getSession(session.sessionId).state, "DISCONNECTED");
    } finally { cleanup(fx); }
});

test("A08: stale revoked identity cannot regain trust", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "identity.json");
    try {
        const owner = emb.createIdentityService({});
        const { deviceId } = pairDevice(owner, "a08");
        await persistIdentity(owner, fileStore(file));

        // A second instance loads PAIRED at revision 1 and keeps that view.
        const stale = await loadIdentity({ store: fileStore(file) });
        assert.equal(stale.getIdentity(deviceId).pairingState, "PAIRED");

        // Canonical truth moves to REVOKED at revision 2.
        owner.revoke(deviceId);
        await persistIdentity(owner, fileStore(file));

        // The stale view tries to promote trust and re-commit itself.
        stale.setTrust(deviceId, "TRUSTED");
        await assert.rejects(
            () => persistIdentity(stale, fileStore(file)),
            (error) => error.code === "PID_SNAPSHOT_CONFLICT"
        );
        assertPoisoned(() => stale.getIdentity(deviceId));

        // Canonical reload remains REVOKED; no path recreates trust.
        const canonical = await loadIdentity({ store: fileStore(file) });
        assert.equal(canonical.getIdentity(deviceId).pairingState, "REVOKED");
        assert.equal(canonical.getIdentity(deviceId).trustState, "REVOKED");
        assert.throws(
            () => canonical.setTrust(deviceId, "TRUSTED"),
            (error) => error.code === "PID_NO_ESTABLISHED_PAIRING"
        );
        assert.throws(
            () => canonical.beginPairing(deviceId),
            (error) => error.code === "PID_REVOKED"
        );
        assert.throws(
            () => canonical.reEnrollAfterExpiry(deviceId),
            (error) => error.code === "PID_INVALID_STATE"
        );
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("A09: pending CLI surface stays inert", async () => {
    const fx = await poisonedFixture("a09");
    try {
        const pairingRef = fx.winner.serialize().devices
            .find((device) => device.deviceId === fx.deviceId).bindingDigest;
        const activation = {
            surfaceId: fx.surface.surfaceId, pairingRef,
            ownerId: "owner-a", ownerGeneration: 1, revision: 1
        };
        assert.throws(
            () => fx.winner.activateFromCanonicalPairing(activation),
            (error) => error.code === "PID_SURFACE_OWNER_UNAVAILABLE"
        );
        assertPoisoned(() => fx.stale.readRegistration(fx.surface.surfaceId));
        assertPoisoned(() => fx.stale.activateFromCanonicalPairing(activation));

        const restored = await loadIdentity({ store: fileStore(fx.file) });
        assert.equal(restored.readRegistration(fx.surface.surfaceId).status, "PENDING");
        assert.equal(restored.serialize().surfaces.every((surface) => surface.status !== "ACTIVE"), true);
    } finally { cleanup(fx); }
});

test("A10: missing OwnerTrust cannot activate CLI", async () => {
    const fx = await poisonedFixture("a10");
    try {
        const restored = await loadIdentity({ store: fileStore(fx.file) });
        const pairingRef = restored.serialize().devices
            .find((device) => device.deviceId === fx.deviceId).bindingDigest;
        assert.throws(
            () => restored.activateFromCanonicalPairing({
                surfaceId: fx.surface.surfaceId, pairingRef,
                ownerId: "owner-a", ownerGeneration: 1, revision: 1
            }),
            (error) => error.code === "PID_SURFACE_OWNER_UNAVAILABLE"
        );
        assert.equal(restored.readRegistration(fx.surface.surfaceId).status, "PENDING");
    } finally { cleanup(fx); }
});

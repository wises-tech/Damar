"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createIdentityCapabilityRuntime, CAPABILITY_ID } = require("../../src/manager/internal/identityCapabilities");
const { createFileIdentityStore, persistIdentity, loadIdentity } = require("../../src/embodiment/identity/store");
const { createIdentityService } = require("../../src/embodiment");
const { createRollbackResistantLedger } = require("./rollbackSubstrate");

const config = JSON.parse(process.argv[2]);

function authorityStore() {
    return {
        async getCapability(id) {
            if (id !== CAPABILITY_ID) return null;
            return { capabilityId: id, status: "ACTIVE", generation: 0, payload: {
                subject: "owner", capabilityId: id, kind: "root", actions: ["execute"], scope: [],
                allowedPurposes: [], restrictions: { kind: "unrestricted" }, maxExecutions: null,
                identityBinding: null, notBefore: null, expiresAt: null, issuedAt: new Date().toISOString()
            } };
        },
        async getGeneration() { return 0; },
        async countConsumption() { return 0; }
    };
}

/**
 * P3-1: the fault barrier is built HERE, in test code, and INJECTED into the
 * runtime. The production module never reads these variables.
 */
function crashBarrier() {
    const root = process.env.DAMAR_IDENTITY_TEST_HOOK_DIR;
    if (!root) return null;
    const point = process.env.DAMAR_IDENTITY_TEST_HOOK_POINT;
    return async (current) => {
        if (point !== current) return;
        fs.writeFileSync(path.join(root, `ready-${current}`), String(process.pid), { flag: "wx" });
        const release = path.join(root, `release-${current}`);
        while (!fs.existsSync(release)) await new Promise((resolve) => setTimeout(resolve, 5));
    };
}

function runtime() {
    return createIdentityCapabilityRuntime({
        authorityStore: authorityStore(),
        acknowledge: () => ({ ok: true, receipt: "process-identity-ack" }),
        replayStore: createRollbackResistantLedger({ replayRoot: config.replayRoot, anchorRoot: config.anchorRoot }),
        barrier: crashBarrier()
    });
}

function pair(service, stableKey) {
    const device = service.registerIdentity({ namespace: "process", stableKey, displayName: stableKey });
    const pairing = service.beginPairing(device.deviceId);
    service.submitChallenge({ pairingId: pairing.pairingId, challengeId: pairing.challenge.challengeId, secret: pairing.challenge.secret });
    service.ownerConfirm(pairing.pairingId);
    return device;
}

async function waitFor(file) {
    while (!fs.existsSync(file)) await new Promise((resolve) => setTimeout(resolve, 5));
}

async function serviceFor(mode) {
    if (mode === "fresh") return createIdentityService({});
    const store = createFileIdentityStore(config.file, { capabilityRuntime: runtime() });
    const loaded = await loadIdentity({ store });
    if (!loaded) throw Object.assign(new Error("missing durable identity"), { code: "PID_MISSING_DURABLE" });
    return loaded;
}

async function main() {
    if (config.mode === "read") {
        const store = createFileIdentityStore(config.file, { capabilityRuntime: runtime() });
        const service = await loadIdentity({ store });
        return { snapshot: service ? service.serialize() : null };
    }
    if (config.mode === "replay") {
        const rt = runtime();
        const result = await rt.execute({ operation: "save", requestId: config.requestId, parameters: { filePath: config.file, payload: JSON.stringify(config.snapshot) } });
        return { result, invocations: rt.invocationCount() };
    }
    const store = createFileIdentityStore(config.file, { capabilityRuntime: runtime() });
    if (config.mode === "saveSnapshot") return { committed: await store.save(config.snapshot) };

    const service = await serviceFor(config.base ?? "fresh");
    let device;
    if (config.mutation === "register") device = service.registerIdentity({ namespace: "process", stableKey: config.stableKey, displayName: config.stableKey });
    if (config.mutation === "pair") device = pair(service, config.stableKey);
    if (config.mutation === "revoke") service.revoke(config.deviceId);
    if (config.ready) {
        fs.writeFileSync(config.ready, "ready", { flag: "wx" });
        await waitFor(config.go);
    }
    const committed = await persistIdentity(service, store);
    return { committed, deviceId: device?.deviceId ?? config.deviceId, snapshot: service.serialize() };
}

main().then((value) => process.stdout.write(JSON.stringify({ ok: true, value })))
    .catch((error) => process.stdout.write(JSON.stringify({ ok: false, error: { code: error?.code ?? null, message: error?.message ?? String(error), retryable: error?.retryable === true, causeCode: error?.causeCode ?? null } })));

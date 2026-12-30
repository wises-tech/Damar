"use strict";

/**
 * W5-CLI REAL CONNECTED CLI — DISPOSABLE TEST ROOT PROVISIONER.
 *
 * Runs as its OWN operating-system process so that the durable composition it
 * builds (canonical authority store + sealed OwnerTrust + committed device
 * identity) can be released before the CLI host composes the SAME root.  It
 * performs NO security shortcut: it is a real Owner enrollment ceremony, a
 * real pairing ceremony, a real canonical identity commit and a real
 * Owner-ratified authority grant, exactly as the certified in-process bridge
 * suite does.
 *
 * usage: node cliHostFixture.js '{"stateDir":"<dir>","capabilityId":"...","operation":"..."}'
 * stdout: one JSON line  { ok, principalId, deviceId, bindingSecret, ownerKeyFile, ... }
 *
 * The emitted owner key / binding secret are DISPOSABLE TEST material written
 * under the disposable root; nothing here touches a production secret store.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const args = JSON.parse(
    (typeof process.argv[2] === "string" && process.argv[2].startsWith("@")
        ? fs.readFileSync(process.argv[2].slice(1), "utf8")
        : (process.argv[2] ?? "{}")).replace(/^\uFEFF/, "")
);
const stateDir = args.stateDir;
if (typeof stateDir !== "string" || stateDir === "") {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "stateDir required" })}\n`);
    process.exit(2);
}

const capabilityId = args.capabilityId ?? "mata_dewa.mode.activate";
const operation = args.operation ?? "activate";
const extraDevice = args.extraDevice ?? null;
const extraPairedStableKey = args.extraPairedDevice ?? null;

// --- isolated durable roots, all inside the disposable directory -----------
process.env.DAMAR_AUTHORITY_DB = path.join(stateDir, "authority-v1.db");
process.env.DAMAR_OWNER_TRUST_STATE = path.join(stateDir, "ownertrust.json");
process.env.DAMAR_IDENTITY_REPLAY_DB = path.join(stateDir, "identity-replay.sqlite");
process.env.DAMAR_IDENTITY_REPLAY_WITNESS = path.join(stateDir, "identity-replay.witness.jsonl");
process.env.DAMAR_ACTION_REPLAY_DB = path.join(stateDir, "action-replay.sqlite");
process.env.DAMAR_ACTION_REPLAY_WITNESS = path.join(stateDir, "action-replay.witness.jsonl");
process.env.DAMAR_AUDIT_DIR = path.join(stateDir, "audit");

const emb = require("../../src/embodiment");
const { persistIdentity } = require("../../src/embodiment/identity/store");
const otc = require("../../src/authority/ownerTrustComposition");
const { canonicalChallenge } = otc;
const { identityCapabilityRuntime } = require("./identityCapabilityFixture");

require("../../src/manager/bootstrap").installIdentityCapabilityRuntime(identityCapabilityRuntime());

const SURFACE = "cli:daemon";

function sign(challenge, key) {
    return crypto.sign(null, canonicalChallenge(challenge), key.privateKey).toString("base64url");
}

function writeOwnerSecret(target, content) {
    fs.writeFileSync(target, content, { encoding: "utf8", mode: 0o600 });
    try { require("../../src/cli/localIpc").hardenSecretPath(target); } catch { /* best effort */ }
}

function pairDevice(devices, stableKey, { confirm = true } = {}) {
    const device = devices.registerIdentity({ namespace: "cli", stableKey, displayName: stableKey });
    const pairing = devices.beginPairing(device.deviceId);
    devices.submitChallenge({
        pairingId: pairing.pairingId,
        challengeId: pairing.challenge.challengeId,
        secret: pairing.challenge.secret
    });
    const bindingSecret = confirm ? devices.ownerConfirm(pairing.pairingId).bindingCredential.secret : null;
    return { deviceId: device.deviceId, bindingSecret };
}

(async () => {
    const composition = await require("../../src/authority/productionComposition").ensureProductionAuthorityComposed();
    const ownerTrust = composition.ownerTrust;
    if (!ownerTrust) throw new Error(`owner trust unavailable: ${composition.ownerTrustError?.message ?? ""}`);

    const key = crypto.generateKeyPairSync("ed25519");
    const ceremony = await ownerTrust.firstOwnerBootstrap.begin({
        principalId: "cli-owner",
        mode: "external",
        publicKeyPem: key.publicKey.export({ type: "spki", format: "pem" })
    });
    await ownerTrust.firstOwnerBootstrap.complete({ ceremonyId: ceremony.ceremonyId, signature: sign(ceremony.challenge, key) });

    require("../../src/action/bootstrap").createCanonicalActionFacade();

    const devices = emb.createIdentityService({});
    const main = pairDevice(devices, "cli-main");
    const device = { deviceId: main.deviceId };
    const bindingSecret = main.bindingSecret;

    let pendingDeviceId = null;
    if (extraDevice !== null) {
        pendingDeviceId = pairDevice(devices, extraDevice, { confirm: false }).deviceId;
    }
    let revocableDeviceId = null;
    let revocableBindingSecret = null;
    if (extraPairedStableKey !== null) {
        const revocable = pairDevice(devices, extraPairedStableKey);
        revocableDeviceId = revocable.deviceId;
        revocableBindingSecret = revocable.bindingSecret;
    }

    await persistIdentity(devices, ownerTrust.identityStore);

    // Real Owner-ratified grant through the canonical evolution pipeline.
    const proposalId = "cli-fixture-proposal";
    await composition.canonicalOwner.proposeEvolution({
        proposalId,
        createdBy: "cli-owner",
        kind: "authority_expansion",
        problem: "connected CLI governed command",
        proposedChange: `grant ${capabilityId}:${operation}`,
        requestedAuthority: {
            capabilityId,
            subject: "cli-owner",
            actions: [operation],
            restrictions: null,
            remainingDelegationDepth: 2
        }
    }, "cli-owner");
    const challenge = ownerTrust.proofVerifier.issueChallenge({
        purpose: "owner-proof",
        credentialId: ownerTrust.registry.getOwner().credentials[0]
    });
    await composition.ratifyAsOwner({
        proof: { nonce: challenge.nonce, signature: sign(challenge, key) },
        ratification: { ratificationId: "cli-fixture-ratification", proposalId, decision: "APPROVED" }
    });
    const issued = await composition.provisionAuthority({ proposalId, ratificationId: "cli-fixture-ratification" });
    if (issued.allowed !== true) throw new Error(`grant refused: ${JSON.stringify(issued)}`);

    const keyFile = path.join(stateDir, "owner-key.pem");
    writeOwnerSecret(keyFile, key.privateKey.export({ type: "pkcs8", format: "pem" }));
    const bindingFile = path.join(stateDir, "binding-secret.txt");
    writeOwnerSecret(bindingFile, `${bindingSecret}\n`);
    const revocableBindingFile = path.join(stateDir, "binding-secret-revocable.txt");
    if (revocableBindingSecret !== null) writeOwnerSecret(revocableBindingFile, `${revocableBindingSecret}\n`);

    composition.close();

    process.stdout.write(`${JSON.stringify({
        ok: true,
        stateDir,
        principalId: "cli-owner",
        surface: SURFACE,
        deviceId: device.deviceId,
        pendingDeviceId,
        revocableDeviceId,
        // NOTE: the disposable binding secret is deliberately NOT echoed here;
        // it is written to the confined file only, so no test log can contain it.
        bindingSecretFile: bindingFile,
        revocableBindingFile: revocableBindingSecret === null ? null : revocableBindingFile,
        ownerKeyFile: keyFile,
        identityFile: path.join(stateDir, "identity-v1.json"),
        capabilityId,
        operation
    })}\n`);
})().catch((error) => {
    process.stdout.write(`${JSON.stringify({ ok: false, error: String(error?.message ?? error) })}\n`);
    process.exit(1);
});

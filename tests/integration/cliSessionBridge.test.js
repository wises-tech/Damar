"use strict";

/**
 * W5-CLI T2 / Phases C-F — CONNECTED CLI SESSION INGRESS THROUGH THE CANONICAL
 * MANAGER.
 *
 * Every control below drives the REAL production composition: durable
 * OwnerTrust state, a real Ed25519 Owner enrolled by the sealed ceremony, a
 * real paired DeviceIdentityService committed through the canonical durable
 * IdentityStore, the canonical Authority Gate (real owner-ratified grant) and
 * the canonical Manager facade.  Nothing is a mocked security decision: the
 * bridge is INGRESS and the Gate/Manager/Lane 3 remain untouched.
 *
 * Covers F-series controls C01-C26 (see evidence report for per-control
 * status; clock-dependent controls C05/C13 and the generator-fence control
 * C15 are noted in the report).
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-cli-bridge-"));
const trustFile = path.join(stateDir, "ownertrust.json");
const identityFile = path.join(stateDir, "identity-v1.json");
process.env.DAMAR_AUTHORITY_DB = "memory";
process.env.DAMAR_OWNER_TRUST_STATE = trustFile;
process.env.DAMAR_ACTION_REPLAY_DB = path.join(stateDir, "replay.sqlite");
process.env.DAMAR_ACTION_REPLAY_WITNESS = path.join(stateDir, "replay.witness.jsonl");

const emb = require("../../src/embodiment");
const { persistIdentity, loadIdentity } = require("../../src/embodiment/identity/store");
const otc = require("../../src/authority/ownerTrustComposition");
const { canonicalChallenge } = otc;
const { createCliSessionBridge } = require("../../src/integration/cliSessionBridge");
const { identityCapabilityRuntime } = require("../helpers/identityCapabilityFixture");

require("../../src/manager/bootstrap").installIdentityCapabilityRuntime(identityCapabilityRuntime());

const SURFACE = "cli:daemon";
const CAP_ACTIVATE = "mata_dewa.mode.activate";
const CAP_DEACTIVATE = "mata_dewa.mode.deactivate";

let composition = null;
let ownerTrust = null;
let key = null;
let manager = null;
let service = null;
let bridge = null;
let devices = null;
let serial = 0;

const paired = new Map();

function sign(challenge, signingKey = key) {
    return crypto.sign(null, canonicalChallenge(challenge), signingKey.privateKey).toString("base64url");
}

function pairMore(stableKey, { confirm = true } = {}) {
    const device = devices.registerIdentity({ namespace: "cli", stableKey, displayName: stableKey });
    const pairing = devices.beginPairing(device.deviceId);
    devices.submitChallenge({
        pairingId: pairing.pairingId,
        challengeId: pairing.challenge.challengeId,
        secret: pairing.challenge.secret
    });
    let bindingSecret = null;
    if (confirm) bindingSecret = devices.ownerConfirm(pairing.pairingId).bindingCredential.secret;
    const record = Object.freeze({ deviceId: device.deviceId, bindingSecret, paired: confirm });
    paired.set(stableKey, record);
    return record;
}

async function commit() {
    return persistIdentity(devices, ownerTrust.identityStore);
}

async function connect(record, { surfaceId = SURFACE, deviceId = record.deviceId, bindingSecret = record.bindingSecret } = {}) {
    const begin = await bridge.request({ op: "authBegin", deviceId: record.deviceId, surfaceId });
    assert.equal(begin.ok, true, JSON.stringify(begin));
    const c = begin.challenge;
    const signature = sign({ purpose: c.purpose, credentialId: c.credentialId, nonce: c.nonce, context: c.context });
    return bridge.request({ op: "authComplete", deviceId, surfaceId, nonce: c.nonce, signature, bindingSecret });
}

/** A fresh one-use `owner-proof` for an action, over a live connection. */
async function actionProof(connectionId) {
    const challenge = await bridge.request({ op: "actionChallenge", connectionId });
    assert.equal(challenge.ok, true, JSON.stringify(challenge));
    const c = challenge.challenge;
    return { kind: "owner-proof", credentialId: c.credentialId, nonce: c.nonce, signature: sign(c) };
}

async function grant(capabilityId, operation) {
    const proposalId = `cli-proposal-${++serial}`;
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
    const ratificationId = `cli-ratification-${serial}`;
    const proof = await (async () => {
        const challenge = ownerTrust.proofVerifier.issueChallenge({
            purpose: "owner-proof", credentialId: ownerTrust.registry.getOwner().credentials[0]
        });
        return { nonce: challenge.nonce, signature: sign(challenge) };
    })();
    const ratified = await composition.ratifyAsOwner({ proof, ratification: { ratificationId, proposalId, decision: "APPROVED" } });
    assert.equal(ratified.applied === true || ratified.allowed === true || ratified.decision === "APPROVED", true, JSON.stringify(ratified));
    const issued = await composition.provisionAuthority({ proposalId, ratificationId });
    assert.equal(issued.allowed, true, JSON.stringify(issued));
    return issued.grant;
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

    require("../../src/action/bootstrap").createCanonicalActionFacade();
    manager = require("../../src/manager").createDamarManager();
    service = require("../../src/mataDewa/composition").getOrCreateMataDewaService();

    devices = emb.createIdentityService({});
    bridge = createCliSessionBridge({ manager, ownerTrust, channelId: "cli-surface" });

    pairMore("cli-main");
    await commit();
    await grant(CAP_ACTIVATE, "activate");
});
test.after(() => { bridge.close(); composition.close(); });

/* ------------------------------------------------------------------ C01 */

test("C01: a valid canonical CLI session authenticates, inspects, discovers and submits a governed command", async () => {
    assert.equal((await bridge.request({ op: "status" })).ok, true);

    const connected = await connect(paired.get("cli-main"));
    assert.equal(connected.ok, true, JSON.stringify(connected));
    assert.match(connected.connectionId, /^conn-[0-9a-f]{32}$/);
    assert.equal(connected.principalId, "cli-owner");
    assert.equal(connected.session, undefined, "the branded session object never leaves the bridge");
    assert.equal(connected.bindingDigest, undefined);
    assert.equal(typeof connected.sessionId, "string", "only an opaque session id is exposed for inspection");

    const inspected = await bridge.request({ op: "session", connectionId: connected.connectionId });
    assert.equal(inspected.ok, true);
    assert.equal(inspected.deviceId, paired.get("cli-main").deviceId);

    const caps = await bridge.request({ op: "capabilities", connectionId: connected.connectionId });
    assert.equal(caps.ok, true);
    assert.ok(caps.count >= 1, "canonical capability registry is non-empty");

    service.deactivateMode();
    const proof = await actionProof(connected.connectionId);
    const submitted = await bridge.request({
        op: "submit", connectionId: connected.connectionId,
        capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {}, authProof: proof
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    assert.equal(submitted.authorityDecision, "ALLOW", JSON.stringify(submitted));
    assert.ok(["EXECUTED_VERIFIED", "EXECUTED_UNVERIFIED", "COMPLETED"].includes(submitted.outcome), JSON.stringify(submitted));
    assert.equal(service.uiMode, "MATA_DEWA", "the real capability effect happened exactly once");
});

/* ------------------------------------------------------------------ C23 */

test("C23: malformed ingress is rejected structurally", async () => {
    for (const bad of [null, [], "submit", 42, { op: "nope" }, { op: "submit" }, { op: "authBegin" }]) {
        const result = await bridge.request(bad);
        assert.equal(result.ok, false, JSON.stringify(result));
        assert.equal(result.code, "OT_INGRESS_INVALID");
    }
    // A hostile prototype cannot smuggle an operation.
    const evil = Object.create({ op: "submit" });
    assert.equal((await bridge.request(evil)).code, "OT_INGRESS_INVALID");
});

/* ------------------------------------------------------------------ C02/C11 */

test("C02: with no ACTIVE Owner the ceremony fails closed", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-no-owner-"));
    const foreign = await otc.composeOwnerTrustForTest({ stateFile: path.join(dir, "ownertrust.json") });
    try {
        const fbridge = createCliSessionBridge({ manager, ownerTrust: foreign, channelId: "cli-foreign" });
        const begin = await fbridge.request({ op: "authBegin", deviceId: "d", surfaceId: SURFACE });
        assert.equal(begin.ok, false);
        assert.equal(begin.code, "OT_OWNER_UNAVAILABLE");
    } finally {
        foreign.close();
    }
});

test("C11: a composition with no canonical identity store refuses issuance", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-no-store-"));
    const foreign = await otc.composeOwnerTrustForTest({ stateFile: path.join(dir, "ownertrust.json") });
    try {
        const fkey = crypto.generateKeyPairSync("ed25519");
        const ceremony = await foreign.firstOwnerBootstrap.begin({
            principalId: "cli-foreign-owner", mode: "external",
            publicKeyPem: fkey.publicKey.export({ type: "spki", format: "pem" })
        });
        await foreign.firstOwnerBootstrap.complete({ ceremonyId: ceremony.ceremonyId, signature: sign(ceremony.challenge, fkey) });
        const fbridge = createCliSessionBridge({ manager, ownerTrust: foreign, channelId: "cli-foreign" });
        const begin = await fbridge.request({ op: "authBegin", deviceId: "d", surfaceId: SURFACE });
        assert.equal(begin.ok, true);
        const c = begin.challenge;
        const complete = await fbridge.request({
            op: "authComplete", deviceId: "d", surfaceId: SURFACE, nonce: c.nonce,
            signature: sign({ purpose: c.purpose, credentialId: c.credentialId, nonce: c.nonce, context: c.context }, fkey),
            bindingSecret: "s"
        });
        assert.equal(complete.ok, false);
        assert.equal(complete.code, "OT_IDENTITY_UNAVAILABLE");
    } finally {
        foreign.close();
    }
});

/* ------------------------------------------------------------------ C03/C04 */

test("C03: an invalid cryptographic proof never mints a session", async () => {
    const begin = await bridge.request({ op: "authBegin", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE });
    const c = begin.challenge;
    for (const proof of [
        { nonce: c.nonce, signature: "AAAA" },
        { nonce: "unknown-nonce", signature: sign(c) },
        { nonce: c.nonce, signature: sign(c, crypto.generateKeyPairSync("ed25519")) }
    ]) {
        const result = await bridge.request({
            op: "authComplete", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE,
            nonce: proof.nonce, signature: proof.signature, bindingSecret: paired.get("cli-main").bindingSecret
        });
        assert.equal(result.ok, false, JSON.stringify(result));
        assert.equal(result.connectionId, undefined);
    }
});

test("C04: a replayed challenge cannot mint a second session", async () => {
    const begin = await bridge.request({ op: "authBegin", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE });
    const c = begin.challenge;
    const signature = sign(c);
    const first = await bridge.request({ op: "authComplete", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE, nonce: c.nonce, signature, bindingSecret: paired.get("cli-main").bindingSecret });
    assert.equal(first.ok, true);
    const replay = await bridge.request({ op: "authComplete", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE, nonce: c.nonce, signature, bindingSecret: paired.get("cli-main").bindingSecret });
    assert.equal(replay.ok, false);
    assert.equal(replay.code, "OT_PROOF_REPLAY");
});

/* ------------------------------------------------------------------ C06/C08 */

test("C06: a challenge bound to one device/surface cannot be redeemed for another", async () => {
    const other = pairMore("cli-other");
    await commit();
    const begin = await bridge.request({ op: "authBegin", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE });
    const c = begin.challenge;
    const signature = sign(c);
    const wrongDevice = await bridge.request({ op: "authComplete", deviceId: other.deviceId, surfaceId: SURFACE, nonce: c.nonce, signature, bindingSecret: other.bindingSecret });
    assert.equal(wrongDevice.ok, false);
    const wrongSurface = await bridge.request({ op: "authComplete", deviceId: paired.get("cli-main").deviceId, surfaceId: "cli:other", nonce: c.nonce, signature, bindingSecret: paired.get("cli-main").bindingSecret });
    assert.equal(wrongSurface.ok, false);
});

test("C08: a non-PAIRED device is refused eligibility", async () => {
    const pending = pairMore("cli-pending", { confirm: false });
    await commit();
    const result = await connect(pending, { bindingSecret: "unpaired-secret" });
    assert.equal(result.ok, false);
    assert.equal(result.code, "OT_DEVICE_NOT_PAIRED");
});

/* ------------------------------------------------------------------ C07 */

test("C07: a caller-forged identity/foreign proof never becomes authority", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-forged-"));
    const foreign = await otc.composeOwnerTrustForTest({ stateFile: path.join(dir, "ownertrust.json") });
    try {
        const fkey = crypto.generateKeyPairSync("ed25519");
        const ceremony = await foreign.firstOwnerBootstrap.begin({
            principalId: "intruder", mode: "external",
            publicKeyPem: fkey.publicKey.export({ type: "spki", format: "pem" })
        });
        await foreign.firstOwnerBootstrap.complete({ ceremonyId: ceremony.ceremonyId, signature: sign(ceremony.challenge, fkey) });
        const fchallenge = foreign.proofVerifier.issueChallenge({ purpose: "owner-proof", credentialId: foreign.registry.getOwner().credentials[0] });

        const connected = await connect(paired.get("cli-main"));
        assert.equal(connected.ok, true);
        // A real, correctly-signed proof — but from a FOREIGN trust domain, plus
        // caller-supplied owner claims. Neither may become authority.
        const submitted = await bridge.request({
            op: "submit", connectionId: connected.connectionId,
            capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {},
            principalId: "intruder", ownerId: "intruder", principal: "intruder",
            authProof: { kind: "owner-proof", credentialId: fchallenge.credentialId, nonce: fchallenge.nonce, signature: sign(fchallenge, fkey) }
        });
        assert.equal(submitted.ok, true);
        assert.equal(submitted.outcome, "AUTHENTICATION_REQUIRED", JSON.stringify(submitted));
        assert.equal(submitted.executionId, null);
    } finally {
        foreign.close();
    }
});

/* ------------------------------------------------------------------ C16/C17 */

test("C16/C17: a valid session without a canonical grant is still DENIED, with zero execution", async () => {
    const connected = await connect(paired.get("cli-main"));
    const proof = await actionProof(connected.connectionId);
    const denied = await bridge.request({
        op: "submit", connectionId: connected.connectionId,
        capabilityId: CAP_DEACTIVATE, operation: "deactivate", arguments: {}, authProof: proof
    });
    assert.equal(denied.ok, true);
    assert.equal(denied.outcome, "AUTHORITY_DENIED", JSON.stringify(denied));
    assert.equal(denied.executionId, null);

    // No proof at all: the session alone never authenticates an action.
    const noProof = await bridge.request({
        op: "submit", connectionId: connected.connectionId,
        capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {}
    });
    assert.equal(noProof.outcome, "AUTHENTICATION_REQUIRED", JSON.stringify(noProof));
    assert.equal(noProof.executionId, null);
});

/* ------------------------------------------------------------------ C18 */

test("C18: the ingress exposes no authority-gate bypass and no bearer-token path", () => {
    assert.deepEqual(Object.keys(bridge).sort(), ["close", "operations", "request"]);
    assert.equal(bridge.operations.includes("execute"), false);
    assert.equal(bridge.operations.includes("dispatch"), false);
    // A connectionId is not authorization: it cannot be used as an authProof.
    return (async () => {
        const connected = await connect(paired.get("cli-main"));
        const submitted = await bridge.request({
            op: "submit", connectionId: connected.connectionId,
            capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {},
            authProof: { kind: "owner-proof", credentialId: connected.connectionId, nonce: connected.connectionId, signature: connected.connectionId }
        });
        assert.equal(submitted.outcome, "AUTHENTICATION_REQUIRED", JSON.stringify(submitted));
    })();
});

/* ------------------------------------------------------------------ C19 */

test("C19: live verification is ASYNC; a Promise is never an ok verdict", async () => {
    const connected = await connect(paired.get("cli-main"));
    const challenge = await bridge.request({ op: "actionChallenge", connectionId: connected.connectionId });
    assert.equal(challenge.ok, true);
    // The session contract is async by construction (live device re-read).
    const probe = ownerTrust.cliSession.verifySession({ sessionId: "x" });
    assert.equal(typeof probe.then, "function");
    const verdict = await probe;
    assert.equal(verdict.ok, false, "a forged/unbranded session resolves to a denial object");
    assert.equal(verdict.code, "OT_SESSION_FORGED");
});

/* ------------------------------------------------------------------ C20 */

test("C20: concurrent issuance for one challenge mints at most one session", async () => {
    const begin = await bridge.request({ op: "authBegin", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE });
    const c = begin.challenge;
    const signature = sign(c);
    const attempts = await Promise.allSettled([
        bridge.request({ op: "authComplete", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE, nonce: c.nonce, signature, bindingSecret: paired.get("cli-main").bindingSecret }),
        bridge.request({ op: "authComplete", deviceId: paired.get("cli-main").deviceId, surfaceId: SURFACE, nonce: c.nonce, signature, bindingSecret: paired.get("cli-main").bindingSecret })
    ]);
    const ok = attempts.filter((a) => a.status === "fulfilled" && a.value.ok === true).length;
    assert.equal(ok, 1, JSON.stringify(attempts.map((a) => a.status === "fulfilled" ? a.value.code ?? "ok" : String(a.reason))));
});

/* ------------------------------------------------------------------ C14/C21/C22 */

test("C14: logout revokes and drops the session", async () => {
    const connected = await connect(paired.get("cli-main"));
    assert.equal((await bridge.request({ op: "logout", connectionId: connected.connectionId })).ok, true);
    const after = await bridge.request({ op: "session", connectionId: connected.connectionId });
    assert.equal(after.ok, false);
    assert.equal(after.code, "OT_SESSION_UNKNOWN");
});

test("C21: restart semantics — connections and session brand do not survive", async () => {
    const connected = await connect(paired.get("cli-main"));
    const restarted = createCliSessionBridge({ manager, ownerTrust, channelId: "cli-surface" });
    const foreignView = await restarted.request({ op: "session", connectionId: connected.connectionId });
    assert.equal(foreignView.ok, false);
    assert.equal(foreignView.code, "OT_SESSION_UNKNOWN");
    // A composition-side restart (fresh authority, empty brand) cannot verify it.
    const freshAuthority = await (async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-restart-"));
        const f = await otc.composeOwnerTrustForTest({ stateFile: path.join(dir, "ownertrust.json") });
        try {
            const verdict = await f.cliSession.verifySession({ sessionId: "clisess-deadbeef" });
            assert.equal(verdict.ok, false);
            assert.equal(verdict.code, "OT_SESSION_FORGED");
        } finally { f.close(); }
    })();
    void freshAuthority;
    restarted.close();
});

test("C22: a connection handle is process/bridge local, never a transferable token", async () => {
    const connected = await connect(paired.get("cli-main"));
    const other = createCliSessionBridge({ manager, ownerTrust, channelId: "cli-surface" });
    try {
        assert.equal((await other.request({ op: "submit", connectionId: connected.connectionId, capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {} })).code, "OT_SESSION_UNKNOWN");
    } finally { other.close(); }
});

/* ------------------------------------------------------------------ C09/C10/C12/C24 */

test("C09/C24: a committed canonical device revocation stops the live session before any further execution", async () => {
    const record = pairMore("cli-revoked");
    await commit();
    const connected = await connect(record);
    assert.equal(connected.ok, true);
    assert.equal((await bridge.request({ op: "session", connectionId: connected.connectionId })).ok, true);

    devices.revoke(record.deviceId);
    await commit();

    const inspected = await bridge.request({ op: "session", connectionId: connected.connectionId });
    assert.equal(inspected.ok, false);
    assert.equal(inspected.code, "OT_DEVICE_REVOKED");

    // No execution on stale authority: the submit is refused at the ingress
    // revalidation, before the Manager is ever entered.
    service.deactivateMode();
    const submitted = await bridge.request({
        op: "submit", connectionId: connected.connectionId,
        capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {}, authProof: {}
    });
    assert.equal(submitted.ok, false);
    assert.equal(submitted.code, "OT_DEVICE_REVOKED");
    assert.equal(service.uiMode, "NORMAL", "no effect started");
});

test("C10: a revocation committed by ANOTHER PROCESS stops the live session here", async () => {
    const record = pairMore("cli-xproc");
    await commit();
    const connected = await connect(record);
    assert.equal(connected.ok, true);

    const worker = path.join(__dirname, "..", "helpers", "identityProcessWorker.js");
    const output = execFileSync(process.execPath, [worker, JSON.stringify({
        file: identityFile, base: "durable", mutation: "revoke", deviceId: record.deviceId,
        replayRoot: path.join(stateDir, "replay-x"), anchorRoot: path.join(stateDir, "anchor-x")
    })], { encoding: "utf8", timeout: 60_000 });
    assert.equal(JSON.parse(output).ok, true, output);

    const inspected = await bridge.request({ op: "session", connectionId: connected.connectionId });
    assert.equal(inspected.ok, false);
    assert.equal(inspected.code, "OT_DEVICE_REVOKED");
});

test("C12: a poisoned/corrupt canonical identity snapshot fails closed", async () => {
    const save = fs.readFileSync(identityFile, "utf8");
    const connected = await connect(paired.get("cli-main"));
    assert.equal(connected.ok, true);
    fs.writeFileSync(identityFile, "{ poisoned", "utf8");
    try {
        const inspected = await bridge.request({ op: "session", connectionId: connected.connectionId });
        assert.equal(inspected.ok, false);
        assert.equal(inspected.code, "OT_IDENTITY_UNAVAILABLE");
    } finally {
        fs.writeFileSync(identityFile, save, "utf8");
    }
});

/* ------------------------------------------------------------------ C25/C26 */

test("C25: results carry canonical provenance and leak no key material", async () => {
    const connected = await connect(paired.get("cli-main"));
    const proof = await actionProof(connected.connectionId);
    service.deactivateMode();
    const submitted = await bridge.request({
        op: "submit", connectionId: connected.connectionId,
        capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {}, authProof: proof
    });
    assert.match(submitted.managerRequestId, /^[0-9a-f-]{36}$/);
    const serialized = JSON.stringify(submitted);
    assert.equal(/PRIVATE KEY|BEGIN|secret/i.test(serialized), false, "no key material in results");
    assert.equal(serialized.includes(proof.signature), false, "the proof is never echoed back");
});

test("C26: a duplicate consequential submission never double-executes", async () => {
    const first = await connect(paired.get("cli-main"));
    const second = await connect(paired.get("cli-main"));
    service.deactivateMode();
    const outcomes = [];
    for (const connection of [first, second]) {
        const proof = await actionProof(connection.connectionId);
        outcomes.push(await bridge.request({
            op: "submit", connectionId: connection.connectionId,
            capabilityId: CAP_ACTIVATE, operation: "activate", arguments: {}, authProof: proof
        }));
    }
    assert.notEqual(outcomes[0].managerRequestId, outcomes[1].managerRequestId, "a resubmission is a NEW request, never a silent retry");
    const executed = outcomes.filter((o) => ["EXECUTED_VERIFIED", "EXECUTED_UNVERIFIED", "COMPLETED"].includes(o.outcome));
    assert.ok(executed.length <= 1, `at most one execution admitted: ${JSON.stringify(outcomes)}`);
    // The canonical replay fabric admits exactly one reservation per physical
    // effect, so the duplicate cannot apply the effect a second time: the
    // observable mode matches the number of admitted executions.
    assert.equal(service.uiMode === "MATA_DEWA", executed.length === 1, JSON.stringify(outcomes));
});

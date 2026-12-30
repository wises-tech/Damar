"use strict";

// Shared DP test harness. Builds the REAL production authority composition, a
// real Owner (test-generated Ed25519 key), the canonical Manager and Action
// facades and the Mata Dewa service — exactly the frozen-HC test path
// (tests/authority/humanConfirmation.test.js). DP tests drive the canonical
// Approval/Notification domains over this real fabric; nothing here is a
// test-only authority shortcut. Isolated durable substrate per process.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-dp-test-"));
process.env.DAMAR_AUTHORITY_DB = "memory";
process.env.DAMAR_OWNER_TRUST_STATE = path.join(stateDir, "ownertrust.json");
process.env.DAMAR_ACTION_REPLAY_DB = path.join(stateDir, "replay.sqlite");
process.env.DAMAR_ACTION_REPLAY_WITNESS = path.join(stateDir, "replay.witness.jsonl");

const { canonicalChallenge } = require("../../src/authority/ownerTrustComposition");
const { createMemoryAccStore } = require("../../src/cognition");
const { createApprovalDomain } = require("../../src/approval");
const { createNotificationDomain } = require("../../src/notification");
const { createAuditLedger } = require("../../src/runtime/auditLedger");

const RESTRICTION = "require-human-confirmation:dp-owner:1";
const DEACT = "mata_dewa.mode.deactivate";
const ACT = "mata_dewa.mode.activate";

const ctx = {};
let serial = 0;
let corr = 0;
let ready = null;

function sign(challenge, k = ctx.key) {
    return { nonce: challenge.nonce, signature: crypto.sign(null, canonicalChallenge(challenge), k.privateKey).toString("base64url") };
}
function authEvidence(sessionId = "dp-session") {
    const owner = ctx.ownerTrust.registry.getOwner();
    const challenge = ctx.ownerTrust.proofVerifier.issueChallenge({ purpose: "owner-proof", credentialId: owner.credentials[0] });
    return { kind: "owner-proof", credentialId: challenge.credentialId, ...sign(challenge), sessionId };
}
function confirmProof(requirement) {
    return sign(ctx.ownerTrust.humanConfirmation.issueChallenge(requirement));
}

async function ratifiedPolicy(capabilityId, actionName) {
    const id = `dp-proposal-${++serial}`;
    await ctx.composition.canonicalOwner.proposeEvolution({
        proposalId: id, createdBy: "dp-owner", kind: "authority_expansion",
        problem: "DP governed continuation", proposedChange: "explicit confirmation restriction",
        requestedAuthority: { capabilityId, subject: "dp-owner", actions: [actionName], restrictions: [RESTRICTION], remainingDelegationDepth: 2 }
    }, "dp-owner");
    const ratificationId = `dp-ratification-${serial}`;
    await ctx.composition.ratifyAsOwner({ proof: authEvidence(), ratification: { ratificationId, proposalId: id, decision: "APPROVED" } });
    const issued = await ctx.composition.provisionAuthority({ proposalId: id, ratificationId });
    if (!issued.allowed) throw new Error(`ratifiedPolicy failed: ${JSON.stringify(issued)}`);
    return issued.grant;
}

async function setup() {
    if (ready) return ready;
    ready = (async () => {
        ctx.composition = await require("../../src/authority/productionComposition").ensureProductionAuthorityComposed();
        ctx.ownerTrust = ctx.composition.ownerTrust;
        ctx.key = crypto.generateKeyPairSync("ed25519");
        const ceremony = await ctx.ownerTrust.firstOwnerBootstrap.begin({ principalId: "dp-owner", mode: "external", publicKeyPem: ctx.key.publicKey.export({ type: "spki", format: "pem" }) });
        await ctx.ownerTrust.firstOwnerBootstrap.complete({ ceremonyId: ceremony.ceremonyId, signature: sign(ceremony.challenge).signature });
        ctx.action = require("../../src/action/bootstrap").createCanonicalActionFacade();
        ctx.manager = require("../../src/manager").createDamarManager();
        ctx.service = require("../../src/mataDewa/composition").getOrCreateMataDewaService();
        await ratifiedPolicy(DEACT, "deactivate");
        await ratifiedPolicy(ACT, "activate");
        return ctx;
    })();
    return ready;
}

// Produce a SUSPENDED Manager result for a governed capability (the canonical
// frozen-HC path). Returns { input, result }.
async function suspend({ capId = DEACT, operation = "deactivate", signal } = {}) {
    ctx.service.activateMode();
    const input = {
        channelType: "console", channelId: "dp-console", sessionId: "dp-session",
        correlationId: `dp-correlation-${++corr}`, authProof: authEvidence(),
        requestedOperation: { capabilityId: capId, operation, arguments: {} }
    };
    const result = await ctx.manager.handle(input, { signal });
    return { input, result };
}

function newAcc() { return createMemoryAccStore(); }

// Copy-on-read/write ACC KV, matching the SQLite backend's JSON round trip. The
// plain in-memory store shares object references, which hides read-modify-write
// races; every concurrency reproduction in DP uses this copying store.
function createCopyingAccStore() {
    const base = createMemoryAccStore();
    const copy = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
    return {
        ...base,
        async putKv(key, value) { return base.putKv(key, copy(value)); },
        async getKv(key) { return copy(await base.getKv(key)); },
        transact: (work) => base.transact((tx) => work({
            getKv: async (key) => copy(await tx.getKv(key)),
            putKv: async (key, value) => tx.putKv(key, copy(value))
        }))
    };
}
function newApprovalDomain(acc, { audit = null } = {}) {
    return createApprovalDomain({ acc, ownerTrust: ctx.ownerTrust, manager: ctx.manager, audit });
}
function newNotificationDomain(acc, opts = {}) { return createNotificationDomain({ acc, ...opts }); }

// Canonical confirmation requirement minted by the REAL authority evaluator (carries
// `purpose`, which the Manager facade does not yet thread through). Returns a
// SUSPENDED-shaped Manager result so createFromSuspension sees a branded requirement.
const { loadAndEvaluateAuthority } = require("../../src/authority/evaluate");
let mintSeq = 0;
async function mintRequirement(purpose) {
    const store = ctx.composition.canonicalOwner.store;
    const cap = await store.getCapability(DEACT);
    mintSeq += 1;
    const now = Date.now();
    const r = await loadAndEvaluateAuthority(store, {
        capabilityId: DEACT, action: "deactivate", scope: [], purpose,
        intent: { intentId: `dp-mint-${mintSeq}`, capabilityId: DEACT, operation: "deactivate", createdAtMs: now, intentRevision: `r-${mintSeq}` },
        identity: { channel: "console", sessionId: "dp-session", principal: cap.payload.subject },
        nowMs: now
    }, { nowMs: now });
    if (r.reasonCode !== "OWNER_CONFIRMATION_REQUIRED") throw new Error(`mint failed: ${r.reasonCode}`);
    return { lifecycleState: "SUSPENDED", outcome: "OWNER_CONFIRMATION_REQUIRED",
        confirmationRequirement: r.confirmationRequirement, continuationId: `cont-mint-${mintSeq}` };
}

module.exports = {
    setup, ctx, sign, authEvidence, confirmProof, suspend, ratifiedPolicy,
    newAcc, createCopyingAccStore, newApprovalDomain, newNotificationDomain, createAuditLedger,
    DEACT, ACT, RESTRICTION, mintRequirement
};

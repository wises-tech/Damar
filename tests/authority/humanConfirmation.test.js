"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
// Isolated DURABLE substrate. A file-backed Owner trust state is what puts
// Lane 3 on the canonical durable-audit + replay-reservation path, so the
// confirmed continuation is verified against the real consequential actuation
// fabric rather than a non-durable shortcut. Every path is a fresh temp dir:
// no test event reaches the real Owner trust state, audit ledger or replay db.
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-hc-test-"));
process.env.DAMAR_AUTHORITY_DB = "memory";
process.env.DAMAR_OWNER_TRUST_STATE = path.join(stateDir, "ownertrust.json");
process.env.DAMAR_ACTION_REPLAY_DB = path.join(stateDir, "replay.sqlite");
process.env.DAMAR_ACTION_REPLAY_WITNESS = path.join(stateDir, "replay.witness.jsonl");
const { loadAndEvaluateAuthority: evaluate, isCanonicalConfirmationRequirement } = require("../../src/authority/evaluate");
const { buildGrant } = require("../../src/authority/model");
const { createMemoryAuthorityStore } = require("../../src/authority/store");
const { canonicalChallenge, composeOwnerTrustForTest } = require("../../src/authority/ownerTrustComposition");
const { attenuateGrant } = require("../../src/authority/delegation");
const restriction = "require-human-confirmation:hc-owner:1";
const capId = "mata_dewa.mode.deactivate";
// A second governed capability: the canonical replay ledger refuses a second
// reservation of the SAME physical effect, so the direct Lane 3 test must own
// a distinct effect rather than replaying the Manager test's deactivation.
const activateCapId = "mata_dewa.mode.activate";
let composition, ownerTrust, key, action, manager, service;
let serial = 0;

function sign(challenge) {
    return { nonce: challenge.nonce,
        signature: crypto.sign(null, canonicalChallenge(challenge), key.privateKey).toString("base64url") };
}
function authEvidence(sessionId = "hc-session") {
    const owner = ownerTrust.registry.getOwner();
    const challenge = ownerTrust.proofVerifier.issueChallenge({ purpose: "owner-proof", credentialId: owner.credentials[0] });
    return { kind: "owner-proof", credentialId: challenge.credentialId, ...sign(challenge), sessionId };
}
function confirm(requirement) {
    return ownerTrust.humanConfirmation.confirm({ requirement,
        proof: sign(ownerTrust.humanConfirmation.issueChallenge(requirement)) });
}
async function ratifiedPolicy(capabilityId = capId, action = "deactivate") {
    const id = `hc-proposal-${++serial}`;
    await composition.canonicalOwner.proposeEvolution({ proposalId: id, createdBy: "hc-owner",
        kind: "authority_expansion", problem: "HC governed continuation", proposedChange: "explicit confirmation restriction",
        requestedAuthority: { capabilityId, subject: "hc-owner", actions: [action],
            restrictions: [restriction], remainingDelegationDepth: 2 } }, "hc-owner");
    const ratificationId = `hc-ratification-${serial}`;
    const rat = await composition.ratifyAsOwner({ proof: authEvidence(),
        ratification: { ratificationId, proposalId: id, decision: "APPROVED" } });
    assert.equal(rat.allowed ?? rat.applied ?? rat.decision === "APPROVED", true);
    const issued = await composition.provisionAuthority({ proposalId: id, ratificationId });
    assert.equal(issued.allowed, true, JSON.stringify(issued));
    return issued.grant;
}
test.before(async () => {
    composition = await require("../../src/authority/productionComposition").ensureProductionAuthorityComposed();
    ownerTrust = composition.ownerTrust;
    key = crypto.generateKeyPairSync("ed25519");
    const ceremony = await ownerTrust.firstOwnerBootstrap.begin({ principalId: "hc-owner", mode: "external",
        publicKeyPem: key.publicKey.export({ type: "spki", format: "pem" }) });
    await ownerTrust.firstOwnerBootstrap.complete({ ceremonyId: ceremony.ceremonyId, signature: sign(ceremony.challenge).signature });
    action = require("../../src/action/bootstrap").createCanonicalActionFacade();
    manager = require("../../src/manager").createDamarManager();
    service = require("../../src/mataDewa/composition").getOrCreateMataDewaService();
    await ratifiedPolicy();
    await ratifiedPolicy(activateCapId, "activate");
});
test.after(() => composition.close());

async function fixture({ grantOverrides = {}, requestOverrides = {} } = {}) {
    const store = createMemoryAuthorityStore();
    const grant = buildGrant({ capabilityId: "hc.inspect", kind: "root", subject: "hc-owner", actions: ["inspect"],
        ratificationId: "fixture-ratified-root", issuedAt: new Date().toISOString(), restrictions: [restriction], ...grantOverrides });
    await store.upsertCapability(grant.capabilityId, "ACTIVE", 0, grant);
    const intent = Object.freeze({ intentId: crypto.randomUUID(), capabilityId: grant.capabilityId, operation: "inspect",
        arguments: Object.freeze({ target: "safe" }), createdAtMs: Date.now() });
    const request = { capabilityId: grant.capabilityId, action: "inspect", identity: { principal: "hc-owner" },
        intent, nowMs: Date.now(), ...requestOverrides };
    return { store, grant, intent, request };
}

test("HC real ratified policy produces a branded requirement through the production Gate", async () => {
    const intent = action.admit(JSON.stringify({ schemaVersion: 1, capabilityId: capId, operation: "deactivate", arguments: {} }));
    const decision = await action.evaluate(intent, action.authenticate(authEvidence()));
    assert.equal(decision.decision, "OWNER_CONFIRMATION_REQUIRED");
    assert.ok(isCanonicalConfirmationRequirement(decision.confirmationRequirement));
    assert.equal(decision.confirmationRequirement.intentId, intent.intentId);
    assert.equal(decision.confirmationRequirement.policyRevision, 1);
});

for (const [name, grantOverrides, requestOverrides, reason] of [
    ["wrong action", {}, { action: "delete" }, "CAP_ACTION_DENIED"],
    ["scope mismatch", { scope: ["safe"] }, { scope: ["forbidden"] }, "CAP_SCOPE_MISMATCH"],
    ["purpose mismatch", { allowedPurposes: ["inspect"] }, { purpose: "delete" }, "CAP_PURPOSE_MISMATCH"],
    ["wrong principal", {}, { identity: { principal: "intruder" } }, "CAP_IDENTITY_MISMATCH"],
    ["expired grant", { expiresAt: new Date(0).toISOString() }, {}, "CAP_EXPIRED"],
    ["unratified root", { ratificationId: null }, {}, "CAP_RESTRICTION_FAILED"],
    ["other restriction unmet", { restrictions: [restriction, "hard-deny"] }, {}, "CAP_RESTRICTION_FAILED"],
    ["malformed policy", { restrictions: ["require-human-confirmation:hc-owner:0"] }, {}, "CAP_RESTRICTION_FAILED"]
]) {
    test(`HC ${name} remains DENY, never confirmable`, async () => {
        const f = await fixture({ grantOverrides, requestOverrides });
        const result = await evaluate(f.store, f.request);
        assert.equal(result.reasonCode, reason);
        assert.equal(result.allowed, false);
        assert.equal(result.confirmationRequirement, undefined);
    });
}
test("HC missing/revoked/stale/exhausted grants remain hard denials", async () => {
    const f = await fixture({ grantOverrides: { maxExecutions: 1 } });
    assert.equal((await evaluate(f.store, { ...f.request, capabilityId: "absent" })).reasonCode, "CAP_NOT_FOUND");
    await f.store.upsertCapability(f.grant.capabilityId, "REVOKED", 0, f.grant);
    assert.equal((await evaluate(f.store, f.request)).reasonCode, "CAP_REVOKED");
    await f.store.upsertCapability(f.grant.capabilityId, "ACTIVE", 1, f.grant);
    assert.equal((await evaluate(f.store, f.request)).reasonCode, "CAP_GENERATION_STALE");
    await f.store.upsertCapability(f.grant.capabilityId, "EXHAUSTED", 0, f.grant);
    assert.equal((await evaluate(f.store, f.request)).reasonCode, "CAP_BUDGET_EXHAUSTED");
});
test("HC caller metadata cannot trigger a requirement on an unrestricted grant", async () => {
    const f = await fixture({ grantOverrides: { restrictions: null }, requestOverrides: { approvalRequired: true, risk: 100 } });
    assert.equal((await evaluate(f.store, f.request)).allowed, true);
});
test("HC verified confirmation satisfies only the restriction, with atomic single-use consumption", async () => {
    const f = await fixture();
    const requirement = (await evaluate(f.store, f.request)).confirmationRequirement;
    const evidence = confirm(requirement);
    assert.ok(evidence);
    assert.equal(confirm(requirement), null, "a second human decision cannot mint another evidence for this intent");
    const req = { ...f.request, confirmationEvidence: evidence };
    assert.equal((await evaluate(f.store, req)).allowed, true);
    const results = await Promise.all([evaluate(f.store, { ...req, consumeConfirmation: true }), evaluate(f.store, { ...req, consumeConfirmation: true })]);
    assert.equal(results.filter(r => r.allowed).length, 1);
    assert.equal((await evaluate(f.store, req)).allowed, false);
});
test("HC forged, cloned, serialized, foreign and mismatched-purpose evidence fail closed", async () => {
    const f = await fixture();
    const requirement = (await evaluate(f.store, f.request)).confirmationRequirement;
    const evidence = confirm(requirement);
    for (const fake of [{ state: "APPROVED" }, { ...evidence }, JSON.parse(JSON.stringify(evidence)),
        new Proxy({}, { get() { throw new Error("trap"); } })]) {
        assert.equal((await evaluate(f.store, { ...f.request, confirmationEvidence: fake })).allowed, false);
    }
    const other = await fixture();
    const otherRequirement = (await evaluate(other.store, other.request)).confirmationRequirement;
    const owner = ownerTrust.registry.getOwner();
    const wrong = sign(ownerTrust.proofVerifier.issueChallenge({ purpose: "owner-proof", credentialId: owner.credentials[0] }));
    assert.equal(ownerTrust.humanConfirmation.confirm({ requirement: otherRequirement, proof: wrong }), null);
    const challenge = ownerTrust.humanConfirmation.issueChallenge(otherRequirement);
    assert.equal(ownerTrust.humanConfirmation.confirm({ requirement, proof: sign(challenge) }), null);
    const foreign = await composeOwnerTrustForTest();
    assert.equal(foreign.humanConfirmation.check({ requirement, evidence, nowMs: Date.now() }), false);
    foreign.close();
});
test("HC exact intent identity, revision, grant and policy changes stale old evidence", async () => {
    const f = await fixture();
    const evidence = confirm((await evaluate(f.store, f.request)).confirmationRequirement);
    for (const intent of [{ ...f.intent, intentId: crypto.randomUUID() }, { ...f.intent, arguments: { target: "changed" } }]) {
        assert.equal((await evaluate(f.store, { ...f.request, intent, confirmationEvidence: evidence })).allowed, false);
    }
    for (const changed of [{ ...f.grant, issuedAt: new Date(Date.now() + 1).toISOString() },
        { ...f.grant, restrictions: { kind: "set", items: ["require-human-confirmation:hc-owner:2"] } },
        { ...f.grant, restrictions: { kind: "unrestricted" } }]) {
        await f.store.upsertCapability(f.grant.capabilityId, "ACTIVE", 0, changed);
        assert.equal((await evaluate(f.store, { ...f.request, confirmationEvidence: evidence })).allowed, false);
    }
});
test("HC expired intents cannot renew confirmation or produce executable requirements", async () => {
    const f = await fixture();
    const evidence = confirm((await evaluate(f.store, f.request)).confirmationRequirement);
    const late = { ...f.request, nowMs: f.intent.createdAtMs + 120_000, confirmationEvidence: evidence };
    assert.equal((await evaluate(f.store, late)).allowed, false);
    assert.equal((await evaluate(f.store, { ...late, confirmationEvidence: null })).confirmationRequirement, undefined);
});
test("HC attenuation preserves confirmation and rejects removal", async () => {
    const f = await fixture();
    const parent = { ...f.grant, remainingDelegationDepth: 2 };
    const request = { capabilityId: "hc.child", subject: "hc-owner", actions: ["inspect"], maxExecutions: 1 };
    const narrowed = attenuateGrant(parent, request);
    assert.equal(narrowed.ok, true);
    assert.deepEqual(narrowed.grant.restrictions, parent.restrictions);
    assert.equal(attenuateGrant(parent, { ...request, restrictions: null }).ok, false);
});

async function suspend({ signal } = {}) {
    const input = { channelType: "console", channelId: "hc-console", sessionId: "hc-session",
        correlationId: `hc-correlation-${++serial}`, authProof: authEvidence(),
        requestedOperation: { capabilityId: capId, operation: "deactivate", arguments: {} } };
    service.activateMode();
    const result = await manager.handle(input, { signal });
    assert.equal(result.lifecycleState, "SUSPENDED");
    assert.equal(result.executionId, null);
    assert.equal(result.completedAtMs, null);
    assert.equal(service.uiMode, "MATA_DEWA");
    return { input, result };
}
test("HC production Manager suspends, deduplicates and resumes through the real Gate and Lane 3", async () => {
    const { input, result } = await suspend();
    assert.equal(await manager.handle(input), result);
    const evidence = confirm(result.confirmationRequirement);
    assert.equal(service.uiMode, "MATA_DEWA", "APPROVED is not execution");
    const request = { continuationId: result.continuationId, authenticationEvidence: authEvidence(), confirmationEvidence: evidence };
    const outcomes = await Promise.allSettled([manager.resumeConfirmation(request), manager.resumeConfirmation({ ...request, authenticationEvidence: authEvidence() })]);
    assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 1);
    const continued = outcomes.find(r => r.status === "fulfilled").value;
    assert.ok(continued.executionId, continued.detail);
    assert.ok(["EXECUTED_UNVERIFIED", "COMPLETED"].includes(continued.outcome), continued.detail);
    assert.equal(service.uiMode, "NORMAL");
    await assert.rejects(manager.resumeConfirmation({ ...request, authenticationEvidence: authEvidence() }));
});
test("HC continuation token or fake approval alone never allows dispatch", async () => {
    const { result } = await suspend();
    await assert.rejects(manager.resumeConfirmation({ continuationId: result.continuationId, authenticationEvidence: {} }));
    const denied = await manager.resumeConfirmation({ continuationId: result.continuationId,
        authenticationEvidence: authEvidence(), confirmationEvidence: { state: "APPROVED" } });
    assert.equal(denied.outcome, "AUTHORITY_DENIED");
    assert.equal(service.uiMode, "MATA_DEWA");
});
test("HC revocation after confirmation denies Manager continuation and produces zero execution", async () => {
    const { result } = await suspend();
    const evidence = confirm(result.confirmationRequirement);
    const before = await composition.canonicalOwner.store.getCapability(capId);
    await composition.canonicalOwner.revoke(capId, "hc-test");
    const denied = await manager.resumeConfirmation({ continuationId: result.continuationId,
        authenticationEvidence: authEvidence(), confirmationEvidence: evidence });
    assert.equal(denied.outcome, "AUTHORITY_DENIED");
    assert.equal(denied.executionId, null);
    assert.equal(service.uiMode, "MATA_DEWA");
    // Restore this test's isolated store row; no public grant bypass is added.
    await composition.canonicalOwner.store.upsertCapability(capId, before.status, before.generation, before.payload);
});
test("HC cancellation and aborted suspended requests cannot continue", async () => {
    const first = await suspend();
    assert.equal(manager.cancel(first.input.correlationId), true);
    await assert.rejects(manager.resumeConfirmation({ continuationId: first.result.continuationId, authenticationEvidence: authEvidence() }));
    const controller = new AbortController();
    const second = await suspend({ signal: controller.signal });
    const evidence = confirm(second.result.confirmationRequirement);
    controller.abort();
    const cancelled = await manager.resumeConfirmation({ continuationId: second.result.continuationId,
        authenticationEvidence: authEvidence(), confirmationEvidence: evidence });
    assert.equal(cancelled.outcome, "CANCELLED");
    assert.equal(cancelled.executionId, null);
});
test("HC production actuation rejects substituted parameters and consumes evidence on one exact dispatch", async () => {
    service.deactivateMode();
    const intent = action.admit(JSON.stringify({ schemaVersion: 1, capabilityId: activateCapId, operation: "activate", arguments: {} }));
    const session = action.authenticate(authEvidence());
    const requirement = (await action.evaluate(intent, session)).confirmationRequirement;
    const evidence = confirm(requirement);
    const lane3 = require("../../src/action/bootstrap").createCanonicalActuationFacade();
    // Substituted parameters are refused BEFORE the Gate is re-entered, so the
    // confirmation is not spent by the attempt and no effect starts.
    await assert.rejects(lane3.execute({ intent, authSession: session, parameters: { mode: "normal" }, confirmationEvidence: evidence }));
    assert.equal(service.uiMode, "NORMAL");
    assert.equal((await action.evaluate(intent, session, { confirmationEvidence: evidence })).decision, "ALLOW");
    const result = await lane3.execute({ intent, authSession: session, parameters: {}, confirmationEvidence: evidence });
    assert.equal(result.state, "EXECUTED", JSON.stringify(result));
    assert.equal(service.uiMode, "MATA_DEWA");
    assert.equal((await action.evaluate(intent, session, { confirmationEvidence: evidence })).decision, "DENY");
    assert.equal(await lane3.execute({ intent, authSession: session, parameters: {}, confirmationEvidence: evidence }), result);
});

// ---------------------------------------------------------------------------
// Requirement identity, isolation and fail-closed behaviour
// ---------------------------------------------------------------------------
test("HC requirement identity is stable for an unchanged intent, grant and policy", async () => {
    const f = await fixture();
    const first = (await evaluate(f.store, f.request)).confirmationRequirement;
    const second = (await evaluate(f.store, f.request)).confirmationRequirement;
    assert.equal(first.requirementId, second.requirementId);
    assert.equal(first.intentRevision, second.intentRevision);
    assert.equal(first.grantRevision, second.grantRevision);
    assert.equal(first.policyId, "hc-owner");
    assert.notEqual(first, second, "identity is stable; the object is not a cached singleton");
    // A different intent under the same grant is a DIFFERENT requirement.
    const other = await fixture();
    assert.notEqual((await evaluate(other.store, other.request)).confirmationRequirement.requirementId,
        first.requirementId);
});
test("HC unknown and unbranded requirements are rejected by the confirmation surface", async () => {
    const f = await fixture();
    const requirement = (await evaluate(f.store, f.request)).confirmationRequirement;
    const real = confirm(requirement);
    for (const fake of [{ ...requirement }, JSON.parse(JSON.stringify(requirement)),
        { requirementId: "made-up", expiresAtMs: Date.now() + 60000 }, null, "requirement"]) {
        assert.throws(() => ownerTrust.humanConfirmation.issueChallenge(fake), /HC_REQUIREMENT_INVALID/);
        assert.equal(ownerTrust.humanConfirmation.confirm({ requirement: fake, proof: { nonce: "x", signature: "y" } }), null);
        assert.equal(ownerTrust.humanConfirmation.check({ requirement: fake, evidence: real, nowMs: Date.now() }), false);
    }
});
test("HC concurrent requirements stay isolated: evidence never crosses intents", async () => {
    const lanes = await Promise.all([fixture(), fixture(), fixture(), fixture()]);
    const pairs = [];
    for (const lane of lanes) {
        const requirement = (await evaluate(lane.store, lane.request)).confirmationRequirement;
        pairs.push({ lane, requirement, evidence: confirm(requirement) });
    }
    assert.equal(new Set(pairs.map(p => p.requirement.requirementId)).size, pairs.length);
    for (const own of pairs) {
        for (const other of pairs) {
            const result = await evaluate(own.lane.store, { ...own.lane.request, confirmationEvidence: other.evidence });
            assert.equal(result.allowed, own === other, own.requirement.intentId + " vs " + other.requirement.intentId);
        }
    }
});
test("HC an unknown continuation can never reach suspension resumption or execution", async () => {
    // Only a continuation the Manager itself minted for a branded requirement
    // can be resumed; everything else fails closed before any authority call.
    const { result } = await suspend();
    const evidence = confirm(result.confirmationRequirement);
    for (const continuationId of [result.continuationId + "0", "", null, undefined, {}]) {
        await assert.rejects(manager.resumeConfirmation({ continuationId,
            authenticationEvidence: authEvidence(), confirmationEvidence: evidence }));
    }
    assert.equal(service.uiMode, "MATA_DEWA");
    assert.equal(manager.cancel(result.confirmationRequirement.intentId), false);
});
test("HC no test-only confirmation provider exists on any production surface", () => {
    assert.deepEqual(Object.keys(manager).sort(),
        ["cancel", "handle", "isCanonicalManagerRequest", "isCanonicalManagerResult", "resumeConfirmation"]);
    assert.deepEqual(Object.keys(action).sort(), ["admit", "authenticate", "evaluate", "session"]);
    assert.deepEqual(Object.keys(ownerTrust.humanConfirmation).sort(), ["check", "confirm", "issueChallenge"]);
    assert.equal(Object.isFrozen(ownerTrust.humanConfirmation), true);
    // The confirmation surface mints nothing without a live Owner proof over
    // the exact requirement: there is no fixture or bypass provider to mount.
    const policy = require("../../src/authority/humanConfirmationPolicy");
    assert.deepEqual(Object.keys(policy), ["readConfirmationPolicy"]);
});

// ---------------------------------------------------------------------------
// Repetition and stress
// ---------------------------------------------------------------------------
test("HC 20 ALLOW-after-confirmation and 20 DENY-after-confirmation repetitions", async () => {
    let allowed = 0;
    let allowFailures = 0;
    for (let i = 0; i < 20; i += 1) {
        const f = await fixture();
        const evidence = confirm((await evaluate(f.store, f.request)).confirmationRequirement);
        const result = await evaluate(f.store, { ...f.request, confirmationEvidence: evidence, consumeConfirmation: true });
        if (result.allowed === true && result.reasonCode === "AUTHORIZED") allowed += 1;
        else allowFailures += 1;
    }
    assert.equal(allowed, 20);
    assert.equal(allowFailures, 0);
    let denied = 0;
    let denyFailures = 0;
    for (let i = 0; i < 20; i += 1) {
        const f = await fixture();
        const evidence = confirm((await evaluate(f.store, f.request)).confirmationRequirement);
        // Current authority changed after the human decided: revoked grant,
        // drifted intent, bumped policy revision, already-spent evidence.
        const mutation = i % 4;
        let request = { ...f.request, confirmationEvidence: evidence };
        if (mutation === 0) await f.store.upsertCapability(f.grant.capabilityId, "REVOKED", 0, f.grant);
        if (mutation === 1) request = { ...request, intent: { ...f.intent, arguments: { target: "drift-" + i } } };
        if (mutation === 2) {
            await f.store.upsertCapability(f.grant.capabilityId, "ACTIVE", 0,
                { ...f.grant, restrictions: { kind: "set", items: ["require-human-confirmation:hc-owner:2"] } });
        }
        if (mutation === 3) await evaluate(f.store, { ...request, consumeConfirmation: true });
        const result = await evaluate(f.store, { ...request, consumeConfirmation: true });
        if (result.allowed === false) denied += 1;
        else denyFailures += 1;
    }
    assert.equal(denied, 20);
    assert.equal(denyFailures, 0);
});
test("HC stress: 100 duplicate and 100 stale confirmation attempts", async () => {
    const f = await fixture();
    const evidence = confirm((await evaluate(f.store, f.request)).confirmationRequirement);
    const request = { ...f.request, confirmationEvidence: evidence, consumeConfirmation: true };
    const duplicates = await Promise.all(Array.from({ length: 100 }, () => evaluate(f.store, request)));
    assert.equal(duplicates.filter(r => r.allowed === true).length, 1, "exactly one ALLOW across 100 duplicates");
    // Every later duplicate stays denied once the evidence is spent.
    for (let i = 0; i < 100; i += 1) {
        assert.equal((await evaluate(f.store, request)).allowed, false);
    }
    const stale = await fixture();
    const staleEvidence = confirm((await evaluate(stale.store, stale.request)).confirmationRequirement);
    let falseAccepts = 0;
    for (let i = 0; i < 100; i += 1) {
        const drifted = { ...stale.request, intent: { ...stale.intent, arguments: { target: "stale-" + i } },
            confirmationEvidence: staleEvidence, consumeConfirmation: true };
        if ((await evaluate(stale.store, drifted)).allowed === true) falseAccepts += 1;
    }
    assert.equal(falseAccepts, 0);
});
test("HC stress: concurrent suspended Manager operations cannot cross-resume or double-execute", async () => {
    const suspended = [];
    for (let i = 0; i < 4; i += 1) suspended.push(await suspend());
    assert.equal(new Set(suspended.map(s => s.result.continuationId)).size, 4);
    assert.equal(new Set(suspended.map(s => s.result.confirmationRequirement.requirementId)).size, 4);
    const evidence = suspended.map(s => confirm(s.result.confirmationRequirement));
    // Foreign evidence cannot continue a different suspended operation.
    for (let i = 0; i < suspended.length; i += 1) {
        const foreign = await manager.resumeConfirmation({ continuationId: suspended[i].result.continuationId,
            authenticationEvidence: authEvidence(), confirmationEvidence: evidence[(i + 1) % evidence.length] });
        assert.equal(foreign.outcome, "AUTHORITY_DENIED");
        assert.equal(foreign.executionId, null);
    }
    assert.equal(service.uiMode, "MATA_DEWA", "no suspended operation executed");
    // Each operation is consumed by its single continuation attempt: its own
    // evidence cannot resurrect it afterwards.
    for (let i = 0; i < suspended.length; i += 1) {
        await assert.rejects(manager.resumeConfirmation({ continuationId: suspended[i].result.continuationId,
            authenticationEvidence: authEvidence(), confirmationEvidence: evidence[i] }));
    }
});
test("HC a superseded grant generation cannot be resurrected by an earlier confirmation", async () => {
    const f = await fixture();
    const evidence = confirm((await evaluate(f.store, f.request)).confirmationRequirement);
    // Supersession: the same capability is re-issued at a new generation.
    await f.store.bumpGeneration(f.grant.subject, new Date().toISOString());
    await f.store.upsertCapability(f.grant.capabilityId, "ACTIVE", 1, { ...f.grant, generation: 1 });
    const result = await evaluate(f.store, { ...f.request, confirmationEvidence: evidence, consumeConfirmation: true });
    assert.equal(result.allowed, false);
    assert.notEqual(result.reasonCode, "AUTHORIZED");
});

// ---------------------------------------------------------------------------
// Durability class and the DP handoff contract
// ---------------------------------------------------------------------------
test("HC continuation state is process-local, TTL-bounded and non-transferable", async () => {
    const { result } = await suspend();
    const evidence = confirm(result.confirmationRequirement);
    // HC claims NO durability. Suspensions and confirmation decisions live in
    // process-local maps only: a real restart loses them and nothing can be
    // resumed, which is the fail-closed direction. This is asserted against
    // the source so the claim cannot drift into an unearned durability claim.
    const managerSource = fs.readFileSync(require.resolve("../../src/manager/internal/managerBootstrap.js"), "utf8");
    assert.match(managerSource, /const suspendedByToken = new Map\(\);/);
    assert.match(managerSource, /const suspendedByCorrelation = new Map\(\);/);
    assert.equal(/suspendedBy[A-Za-z]+.*(?:writeFile|appendFile|persist|snapshot|ledger)/.test(managerSource), false);
    const trustSource = fs.readFileSync(require.resolve("../../src/authority/ownerTrustComposition.js"), "utf8");
    assert.match(trustSource, /const evidenceRecords = new WeakMap\(\);/);
    // Resumption is bounded: the requirement carries its own expiry.
    assert.ok(result.confirmationRequirement.expiresAtMs - Date.now() <= 120000);
    // A foreign trust composition cannot honour this composition's evidence.
    const foreign = await composeOwnerTrustForTest();
    assert.equal(foreign.humanConfirmation.check({ requirement: result.confirmationRequirement,
        evidence, nowMs: Date.now() }), false);
    foreign.close();
    assert.equal(service.uiMode, "MATA_DEWA");
});
test("HC carries no executable continuation state: requirement and evidence are pure data", async () => {
    const { result } = await suspend();
    const requirement = result.confirmationRequirement;
    const evidence = confirm(requirement);
    for (const subject of [requirement, evidence, result]) {
        const roundTripped = JSON.parse(JSON.stringify(subject));
        assert.deepEqual(roundTripped, JSON.parse(JSON.stringify(subject)));
        for (const value of Object.values(subject)) {
            assert.notEqual(typeof value, "function");
        }
    }
    assert.equal(typeof result.continuationId, "string");
    // The continuation token is an opaque reference, never a serialized plan.
    assert.match(result.continuationId, /^[0-9a-f-]{36}$/);
});
test("HC DP handoff contract exposes exactly the authority-side fields DP needs", async () => {
    const { result } = await suspend();
    const requirement = result.confirmationRequirement;
    assert.deepEqual(Object.keys(requirement).sort(), [
        "capabilityId", "channel", "expiresAtMs", "grantRevision", "intentId", "intentRevision",
        "policyId", "policyRevision", "principal", "purpose", "requirementId", "schemaVersion",
        "scope", "sessionId"
    ]);
    assert.equal(Object.isFrozen(requirement), true);
    // confirmation_requirement_id is NOT an approval_id: HC owns no approval
    // identity, lifecycle or decision record.
    assert.equal(Object.prototype.hasOwnProperty.call(requirement, "approvalId"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(result, "approvalId"), false);
    assert.equal(requirement.intentId, result.actionIntentId);
    assert.equal(requirement.capabilityId, capId);
    assert.equal(typeof requirement.expiresAtMs, "number");
    const evidence = confirm(requirement);
    assert.deepEqual(Object.keys(evidence).sort(), [
        "expiresAtMs", "grantRevision", "intentId", "intentRevision",
        "policyId", "policyRevision", "requirementId", "schemaVersion"
    ]);
    assert.equal(evidence.requirementId, requirement.requirementId);
    assert.equal(Object.isFrozen(evidence), true);
});

test("HC reads the caller's confirmation evidence exactly once, so no getter can split it", async () => {
    // The dispatcher reads the caller's object once into a sanitized bag and
    // every later stage reads the bag. This pins that: a stateful getter that
    // answered null first and real evidence afterwards would otherwise skip
    // the exact-parameter guard and still hand evidence to the Gate.
    const intent = action.admit(JSON.stringify({ schemaVersion: 1, capabilityId: capId, operation: "deactivate", arguments: {} }));
    const session = action.authenticate(authEvidence());
    const evidence = confirm((await action.evaluate(intent, session)).confirmationRequirement);
    const lane3 = require("../../src/action/bootstrap").createCanonicalActuationFacade();
    let reads = 0;
    const hostile = {
        intent, authSession: session, parameters: { mode: "normal" },
        get confirmationEvidence() { reads += 1; return reads === 1 ? null : evidence; }
    };
    const result = await lane3.execute(hostile).catch(error => error);
    assert.equal(reads, 1, "the caller's confirmationEvidence must be read exactly once");
    assert.notEqual(result?.state, "EXECUTED");
});

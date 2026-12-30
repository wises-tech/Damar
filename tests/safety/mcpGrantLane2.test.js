"use strict";
// Fase 1 (ratified Lane 2): grant-proof evidence in the canonical verifier,
// the MCP Manager adapter, and the agentfed binding bridge.
// Negatives are the point: no grant / forged / expired / revoked / replay /
// out-of-scope must all authenticate NO ONE, and the pre-existing
// owner-proof path must behave exactly as before.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { issueOwnerGrant, makeGrantVerifier, canonicalJson, HARD_ALLOWLIST } = require("../../src/mcp/ownerGrant");
const { createManagerAdapter } = require("../../src/mcp/managerAdapter");
const { createAgentfedBridge } = require("../../src/mcp/agentfedBridge");

function keypair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    return {
        pub: publicKey.export({ type: "spki", format: "pem" }),
        priv: privateKey.export({ type: "pkcs8", format: "pem" }),
    };
}
const owner = keypair();
const worker = keypair();
const NOW = 1_800_000_000_000;

function setup({ scope = ["damar.submit_intent", "damar.get_task_status"], agentId = null, ttlMs = 3600_000 } = {}) {
    const issued = issueOwnerGrant({
        ownerPrivateKeyPem: owner.priv, subject: "mcp:token-1", workerPublicKeyPem: worker.pub,
        scope, ttlMs, nowMs: NOW, agentId,
    });
    const records = new Map([[issued.grant.grantId, { grant: issued.grant, signature: issued.signature, revoked: false }]]);
    const store = { get: (id) => records.get(id) || null };
    const verifier = makeGrantVerifier({ ownerPublicKeyPem: owner.pub, grantStore: store, now: () => NOW + 1000 });
    return { issued, records, store, verifier };
}
function popFor(verifier, grant, toolId) {
    const { nonce } = verifier.issueChallenge();
    const payload = canonicalJson({ grantId: grant.grantId, nonce, toolId });
    const signature = crypto.sign(null, Buffer.from(payload, "utf8"), crypto.createPrivateKey(worker.priv)).toString("base64url");
    return { popNonce: nonce, popSignature: signature };
}
const evidence = (grant, toolId, pop) => ({ kind: "grant-proof", grantId: grant.grantId, toolId, ...pop });

test("verifier: valid grant + PoP authenticates the grant subject, scope-bound", () => {
    const { issued, verifier } = setup();
    const out = verifier.verify(evidence(issued.grant, "damar.submit_intent", popFor(verifier, issued.grant, "damar.submit_intent")));
    assert.equal(out.principal, "mcp:token-1");
    assert.deepEqual([...out.scope], ["damar.submit_intent", "damar.get_task_status"]);
});

test("verifier negatives: replay, out-of-scope, outside allowlist, unknown grant", () => {
    const { issued, verifier } = setup();
    const pop = popFor(verifier, issued.grant, "damar.submit_intent");
    assert.ok(verifier.verify(evidence(issued.grant, "damar.submit_intent", pop)));
    assert.equal(verifier.verify(evidence(issued.grant, "damar.submit_intent", pop)), null);   // replay: nonce consumed
    assert.equal(verifier.verify(evidence(issued.grant, "damar.cancel_task", popFor(verifier, issued.grant, "damar.cancel_task"))), null); // not in scope
    assert.equal(verifier.verify(evidence(issued.grant, "shell.exec", popFor(verifier, issued.grant, "shell.exec"))), null);               // outside hard allowlist
    assert.equal(verifier.verify({ kind: "grant-proof", grantId: "nope", toolId: "damar.submit_intent", popNonce: "x", popSignature: "y" }), null);
    assert.equal(verifier.verify(null), null);
    assert.equal(verifier.verify({ kind: "grant-proof" }), null);
});

test("verifier negatives: revoked and expired grants authenticate no one", () => {
    const { issued, records, verifier } = setup();
    records.get(issued.grant.grantId).revoked = true;
    assert.equal(verifier.verify(evidence(issued.grant, "damar.submit_intent", popFor(verifier, issued.grant, "damar.submit_intent"))), null);
    const short = setup({ ttlMs: 500 });
    const late = makeGrantVerifier({ ownerPublicKeyPem: owner.pub, grantStore: short.store, now: () => NOW + 5000 });
    assert.equal(late.verify(evidence(short.issued.grant, "damar.submit_intent", popFor(late, short.issued.grant, "damar.submit_intent"))), null);
});

test("verifier negatives: forged owner signature and wrong worker PoP key", () => {
    const attacker = keypair();
    const forged = issueOwnerGrant({
        ownerPrivateKeyPem: attacker.priv, subject: "mcp:token-1", workerPublicKeyPem: worker.pub,
        scope: ["damar.submit_intent"], ttlMs: 3600_000, nowMs: NOW,
    });
    const store = { get: (id) => (id === forged.grant.grantId ? { grant: forged.grant, signature: forged.signature, revoked: false } : null) };
    const verifier = makeGrantVerifier({ ownerPublicKeyPem: owner.pub, grantStore: store, now: () => NOW + 1000 });
    assert.equal(verifier.verify(evidence(forged.grant, "damar.submit_intent", popFor(verifier, forged.grant, "damar.submit_intent"))), null);
    // wrong PoP key: challenge signed by the attacker key instead of the worker key
    const { issued, verifier: v2 } = setup();
    const { nonce } = v2.issueChallenge();
    const payload = canonicalJson({ grantId: issued.grant.grantId, nonce, toolId: "damar.submit_intent" });
    const badSig = crypto.sign(null, Buffer.from(payload, "utf8"), crypto.createPrivateKey(attacker.priv)).toString("base64url");
    assert.equal(v2.verify(evidence(issued.grant, "damar.submit_intent", { popNonce: nonce, popSignature: badSig })), null);
});

test("canonical verifier: grant-proof delegates; uncomposed grant lane fails closed; owner-proof unchanged", () => {
    const { makeAuthVerifier } = require("../../src/authority/ownerTrustComposition.js");
    assert.equal(typeof makeAuthVerifier, "function");
    const { issued, verifier } = setup();
    const registry = { getPrincipal: () => ({ revokedAtMs: null }), principalState: () => "ACTIVE" };
    const proofVerifier = { verifyProof: () => ({ ok: true, principalId: "owner-1" }) };
    const withGrant = makeAuthVerifier(registry, proofVerifier, verifier);
    const out = withGrant(evidence(issued.grant, "damar.submit_intent", popFor(verifier, issued.grant, "damar.submit_intent")));
    assert.equal(out.principal, "mcp:token-1");
    const withoutGrant = makeAuthVerifier(registry, proofVerifier);
    assert.equal(withoutGrant(evidence(issued.grant, "damar.submit_intent", popFor(verifier, issued.grant, "damar.submit_intent"))), null);
    assert.deepEqual(withGrant({ kind: "owner-proof", credentialId: "c", nonce: "n", signature: "s" }), { principal: "owner-1" });
    assert.deepEqual(withGrant({ kind: "admin-proof", credentialId: "c", nonce: "n", signature: "s" }), { principal: "owner-1" });
    assert.equal(withGrant({ kind: "something-else" }), null);
    assert.equal(withGrant(null), null);
});

test("adapter: intent call builds a grant-proof ManagerRequest; evidence stripped from payload", async () => {
    const { issued, verifier } = setup();
    let seen = null;
    const adapter = createManagerAdapter({ managerHandle: async (req) => { seen = req; return { ok: true, taskId: "t-1" }; }, grantVerifier: verifier });
    const pop = popFor(verifier, issued.grant, "damar.submit_intent");
    const out = await adapter.execute("damar.submit_intent", { intent: "summarize", __grant: { grantId: issued.grant.grantId, ...pop } }, { exec: { sessionId: "sess-9" } });
    assert.equal(out.taskId, "t-1");
    assert.equal(seen.authProof.kind, "grant-proof");
    assert.equal(seen.authProof.toolId, "damar.submit_intent");
    assert.equal(seen.sessionId, "sess-9");
    assert.equal(seen.payload.action, "damar.submit_intent");
    assert.deepEqual(seen.payload.arguments, { intent: "summarize" });
    const challenge = await adapter.execute("damar.grant_challenge", {}, {});
    assert.equal(typeof challenge.nonce, "string");
});

test("adapter negatives: missing evidence and non-intent tools are refused before the Manager", async () => {
    const { verifier } = setup();
    let calls = 0;
    const adapter = createManagerAdapter({ managerHandle: async () => { calls++; }, grantVerifier: verifier });
    await assert.rejects(() => adapter.execute("damar.submit_intent", { intent: "x" }, {}), /GRANT_EVIDENCE_REQUIRED/);
    await assert.rejects(() => adapter.execute("fs.read", {}, {}), /NOT_AN_INTENT_TOOL/);
    assert.equal(calls, 0);
});

test("agentfed bridge: session binding requires the grant to name the same agent (B3/B5)", async () => {
    const mem = new Map();
    const acc = { getKv: async (k) => mem.get(k) ?? null, putKv: async (k, v) => { mem.set(k, v); } };
    const bridge = createAgentfedBridge({ acc, ownerPublicKeyPem: owner.pub, now: () => NOW + 1000 });
    const bound = issueOwnerGrant({
        ownerPrivateKeyPem: owner.priv, subject: "mcp:token-1", workerPublicKeyPem: worker.pub,
        scope: ["damar.submit_intent"], ttlMs: 3600_000, nowMs: NOW, agentId: "agent-ext-1",
    });
    const ok = bridge.bindSession({ agentId: "agent-ext-1", grant: bound.grant, signature: bound.signature });
    assert.equal(ok.ok, true);
    assert.equal(ok.principal, "mcp:token-1");
    assert.equal(bridge.bindSession({ agentId: "agent-ext-2", grant: bound.grant, signature: bound.signature }).reason, "AGENT_BINDING_MISMATCH");
    const unbound = issueOwnerGrant({
        ownerPrivateKeyPem: owner.priv, subject: "mcp:token-1", workerPublicKeyPem: worker.pub,
        scope: ["damar.submit_intent"], ttlMs: 3600_000, nowMs: NOW,
    });
    assert.equal(bridge.bindSession({ agentId: "agent-ext-1", grant: unbound.grant, signature: unbound.signature }).reason, "AGENT_BINDING_MISMATCH");
    // B4: egress redaction through the composed federation layer
    const out = bridge.egressPayload("agent-ext-1", { note: "hi", ownerToken: "x", secret: "y", internalState: {} });
    assert.equal(out.ownerToken, "[REDACTED]");
    assert.equal(out.secret, "[REDACTED]");
    assert.equal(out.note, "hi");
    // B1: lifecycle is composed and usable (register -> discovered/quarantine flow exists)
    assert.equal(typeof bridge.fed.lifecycle.register, "function");
    assert.ok(HARD_ALLOWLIST.length === 4);
});

test("end-to-end: external MCP tools/call reaches the Manager through the grant lane", async () => {
    const { issued, verifier } = setup();
    const { makeAuthVerifier } = require("../../src/authority/ownerTrustComposition.js");
    const registryStub = { getPrincipal: () => ({ revokedAtMs: null }), principalState: () => "ACTIVE" };
    const proofStub = { verifyProof: () => ({ ok: false }) };
    const authVerifier = makeAuthVerifier(registryStub, proofStub, verifier);
    const managerHandle = async (req) => {
        const auth = authVerifier(req.authProof);
        if (!auth) return { ok: false, error: "AUTHENTICATION_REQUIRED" };
        return { ok: true, principal: auth.principal, taskId: "task-42" };
    };
    const { attachMcp } = require("../../src/mcp/index.js");
    const app = { use() {}, post() {}, get() {}, delete() {} };
    const handler = attachMcp(app, { grantLane: { managerHandle, grantVerifier: verifier } });
    const exec = { sessionId: "ext-session-1", role: "user" };
    const listed = handler.visibleTools(exec).map((t) => t.name);
    assert.ok(listed.includes("damar.submit_intent") && listed.includes("damar.grant_challenge"));
    // challenge -> worker PoP -> tools/call: positive path
    const ch = await handler.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "damar.grant_challenge", arguments: {} } }, { exec });
    const nonce = JSON.parse(ch.result.content[0].text).nonce;
    const payload = canonicalJson({ grantId: issued.grant.grantId, nonce, toolId: "damar.submit_intent" });
    const popSignature = crypto.sign(null, Buffer.from(payload, "utf8"), crypto.createPrivateKey(worker.priv)).toString("base64url");
    const call = await handler.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "damar.submit_intent", arguments: { intent: "ringkas dokumen", __grant: { grantId: issued.grant.grantId, popNonce: nonce, popSignature } } } }, { exec });
    assert.equal(call.result.isError, undefined);
    const body = JSON.parse(call.result.content[0].text);
    assert.equal(body.ok, true);
    assert.equal(body.principal, "mcp:token-1");
    assert.equal(body.taskId, "task-42");
    // negative: same call without grant evidence never reaches the Manager as authenticated
    const bare = await handler.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "damar.submit_intent", arguments: { intent: "x" } } }, { exec });
    assert.equal(bare.result.isError, true);
    assert.match(bare.result.content[0].text, /GRANT_EVIDENCE_REQUIRED/);
});

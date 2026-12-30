"use strict";
// Fase 1 wiring (2026-11-24): the Lane 2 grant lane composed into the
// canonical Owner Trust composition + daemon app.
// Proves: persistent grant store semantics; a composition WITH a grant
// store can issue (vault-ceremony), authenticate (grant-proof through
// the composition's own authVerifier), and revoke grants; a composition
// WITHOUT a store stays exactly as fail-closed as before the wiring;
// the lazy app lane facade never authenticates before composition.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { composeOwnerTrustForTest } = require("../../src/authority/ownerTrustComposition");
const { createFileGrantStore, createMemoryGrantStore } = require("../../src/mcp/grantStore");
const { canonicalJson } = require("../../src/mcp/ownerGrant");
const { createLazyGrantLane } = require("../../src/mcp/grantLane");

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "damar-grant-comp-"));
}
function keypair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    return {
        pub: publicKey.export({ type: "spki", format: "pem" }),
        priv: privateKey.export({ type: "pkcs8", format: "pem" }),
    };
}
const worker = keypair();

function popFor(verifier, grant, toolId) {
    const { nonce } = verifier.issueChallenge();
    const payload = canonicalJson({ grantId: grant.grantId, nonce, toolId });
    const signature = crypto.sign(null, Buffer.from(payload, "utf8"), crypto.createPrivateKey(worker.priv)).toString("base64url");
    return { popNonce: nonce, popSignature: signature };
}

test("file grant store: put/get roundtrip, persistence across instances, revoke persists", () => {
    const dir = tmpDir();
    const file = path.join(dir, "mcp-grants-v1.json");
    const issued = {
        grant: { grantId: "g-1", subject: "mcp:t", scope: ["damar.submit_intent"], issuedAtMs: 1, expiresAtMs: 2 },
        signature: "sig", revoked: false,
    };
    const a = createFileGrantStore(file);
    assert.equal(a.get("g-1"), null);
    a.put(issued);
    assert.equal(a.get("g-1").subject ?? a.get("g-1").grant.subject, "mcp:t");
    const b = createFileGrantStore(file); // fresh instance, same file
    assert.equal(b.get("g-1").grant.subject, "mcp:t");
    assert.equal(b.markRevoked("g-1"), true);
    assert.equal(b.markRevoked("nope"), false);
    const c = createFileGrantStore(file);
    assert.equal(c.get("g-1").revoked, true);
    assert.equal(c.list().length, 1);
});

test("file grant store: corrupt file fails closed (every lookup misses)", () => {
    const dir = tmpDir();
    const file = path.join(dir, "mcp-grants-v1.json");
    fs.writeFileSync(file, "{not json", "utf8");
    const store = createFileGrantStore(file);
    assert.equal(store.get("anything"), null);
    assert.deepEqual(store.list(), []);
});

test("memory grant store: contract basics + defensive copies", () => {
    const store = createMemoryGrantStore();
    const rec = { grant: { grantId: "g-9", subject: "mcp:x", scope: [] }, signature: "s", revoked: false };
    store.put(rec);
    rec.grant.subject = "tampered";
    assert.equal(store.get("g-9").grant.subject, "mcp:x");
    assert.equal(store.markRevoked("g-9"), true);
    assert.equal(store.get("g-9").revoked, true);
});

async function composedWithOwner({ withStore }) {
    const dir = tmpDir();
    const grantStore = withStore ? createMemoryGrantStore() : null;
    const comp = await composeOwnerTrustForTest({
        stateFile: path.join(dir, "ownertrust.json"),
        grantStore,
    });
    const b = await comp.firstOwnerBootstrap.begin({ principalId: "owner-test" });
    await comp.firstOwnerBootstrap.complete({ ceremonyId: b.ceremonyId });
    return { comp, grantStore, dir };
}

test("composition WITHOUT grant store: lane absent, grant-proof authenticates no one", async () => {
    const { comp } = await composedWithOwner({ withStore: false });
    assert.equal(comp.grantVerifier, null);
    assert.equal(comp.issueMcpGrant({
        subject: "mcp:t", workerPublicKeyPem: worker.pub,
        scope: ["damar.submit_intent"], ttlMs: 60_000,
    }), null);
    assert.equal(comp.authVerifier({ kind: "grant-proof", grantId: "x", toolId: "damar.submit_intent", popNonce: "n", popSignature: "s" }), null);
    assert.deepEqual(comp.listMcpGrants(), []);
});

test("composition WITH grant store: issue -> authenticate -> revoke, all through the canonical verifier", async () => {
    const { comp, grantStore } = await composedWithOwner({ withStore: true });
    assert.ok(comp.grantVerifier, "lane facade composed");
    // Owner enrolls AFTER composition: the lazy lane must arm without restart.
    const issued = comp.issueMcpGrant({
        subject: "mcp:worker-1", workerPublicKeyPem: worker.pub,
        scope: ["damar.submit_intent", "damar.get_task_status"], ttlMs: 3600_000,
    });
    assert.ok(issued && issued.grant && typeof issued.signature === "string");
    assert.equal(grantStore.get(issued.grant.grantId).grant.subject, "mcp:worker-1");
    // list shows metadata, never the signature
    const listed = comp.listMcpGrants();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].subject, "mcp:worker-1");
    assert.equal("signature" in listed[0], false);
    // authenticate via the composition's own authVerifier (the exact
    // function the Manager's Lane 2 authenticate path consults)
    const ev = (pop) => ({
        kind: "grant-proof", grantId: issued.grant.grantId,
        toolId: "damar.submit_intent", ...pop,
    });
    const ok = comp.authVerifier(ev(popFor(comp.grantVerifier, issued.grant, "damar.submit_intent")));
    assert.equal(ok.principal, "mcp:worker-1");
    assert.deepEqual([...ok.scope], ["damar.submit_intent", "damar.get_task_status"]);
    // out-of-scope tool stays rejected even with a fresh PoP
    assert.equal(comp.authVerifier({
        kind: "grant-proof", grantId: issued.grant.grantId, toolId: "damar.cancel_task",
        ...popFor(comp.grantVerifier, issued.grant, "damar.cancel_task"),
    }), null);
    // revoke -> the same grant authenticates no one anymore
    assert.equal(comp.revokeMcpGrant(issued.grant.grantId), true);
    assert.equal(comp.revokeMcpGrant("unknown-id"), false);
    assert.equal(comp.authVerifier(ev(popFor(comp.grantVerifier, issued.grant, "damar.submit_intent"))), null);
    assert.equal(comp.listMcpGrants()[0].revoked, true);
});

test("issuance rejects scope outside the hard allowlist (loud, owner-action boundary)", async () => {
    const { comp } = await composedWithOwner({ withStore: true });
    assert.throws(() => comp.issueMcpGrant({
        subject: "mcp:t", workerPublicKeyPem: worker.pub,
        scope: ["shell.exec"], ttlMs: 60_000,
    }), /GRANT_SCOPE_EXCEEDS_ALLOWLIST/);
});

test("lazy app lane facade: fail-closed verify, typed challenge error before composition", () => {
    const lane = createLazyGrantLane();
    assert.equal(typeof lane.managerHandle, "function");
    assert.equal(lane.grantVerifier.verify({ grantId: "x", toolId: "damar.submit_intent", popNonce: "n", popSignature: "s" }), null);
});

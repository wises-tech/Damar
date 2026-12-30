const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { HARD_ALLOWLIST, MAX_TTL_MS, canonicalJson, issueOwnerGrant, verifyOwnerGrant, createGrantGate } = require("../../src/mcp/ownerGrant");

/**
 * Prototipe grant owner untuk principal MCP (isolasi — belum di-wire ke
 * komposisi produksi). Yang dijaga: grant hanya sah dengan tanda tangan
 * owner atas payload persis, scope tidak pernah melebihi allowlist keras,
 * kedaluwarsa fail-closed, dan setiap pemanggilan terikat bukti
 * kepemilikan kunci worker (nonce satu kali pakai).
 */

function keyPair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    return {
        publicPem: publicKey.export({ type: "spki", format: "pem" }),
        privatePem: privateKey.export({ type: "pkcs8", format: "pem" })
    };
}

const owner = keyPair();
const worker = keyPair();
const stranger = keyPair();
const NOW = 1_800_000_000_000;

function issue(overrides = {}) {
    return issueOwnerGrant({
        ownerPrivateKeyPem: owner.privatePem,
        subject: "mcp:worker-token-01",
        workerPublicKeyPem: worker.publicPem,
        scope: ["damar.submit_intent", "damar.get_task_status"],
        ttlMs: 60_000,
        nowMs: NOW,
        ...overrides
    });
}

function popFor(gate, grant, toolId, privatePem = worker.privatePem) {
    const { nonce } = gate.issueChallenge();
    const payload = canonicalJson({ grantId: grant.grantId, nonce, toolId });
    const signature = crypto.sign(null, Buffer.from(payload, "utf8"), crypto.createPrivateKey(privatePem)).toString("base64url");
    return { nonce, signature };
}

test("grant sah terverifikasi dan principal-nya subject grant", () => {
    const { grant, signature } = issue();
    const verdict = verifyOwnerGrant({ grant, signature, ownerPublicKeyPem: owner.publicPem, nowMs: NOW + 1 });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.principal, "mcp:worker-token-01");
    assert.deepEqual([...verdict.scope], ["damar.submit_intent", "damar.get_task_status"]);
});

test("authorize: grant sah + PoP sah + tool dalam scope -> ok", () => {
    const gate = createGrantGate({ ownerPublicKeyPem: owner.publicPem, now: () => NOW + 1 });
    const { grant, signature } = issue();
    const pop = popFor(gate, grant, "damar.submit_intent");
    const verdict = gate.authorize({ grant, signature, toolId: "damar.submit_intent", pop });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.toolId, "damar.submit_intent");
});

test("tanpa grant -> tertolak", () => {
    const gate = createGrantGate({ ownerPublicKeyPem: owner.publicPem, now: () => NOW + 1 });
    const verdict = gate.authorize({ grant: null, signature: null, toolId: "damar.submit_intent", pop: null });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reasonCode, "GRANT_MALFORMED");
});

test("tanda tangan owner palsu (kunci lain) -> tertolak", () => {
    const { grant } = issue();
    const payload = Buffer.from(canonicalJson(grant), "utf8");
    const forged = crypto.sign(null, payload, crypto.createPrivateKey(stranger.privatePem)).toString("base64url");
    const verdict = verifyOwnerGrant({ grant, signature: forged, ownerPublicKeyPem: owner.publicPem, nowMs: NOW + 1 });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reasonCode, "GRANT_SIGNATURE_INVALID");
});

test("payload diubah sesudah terbit (scope diperluas) -> tertolak", () => {
    const { grant, signature } = issue();
    const tampered = { ...grant, scope: [...grant.scope, "damar.cancel_task"] };
    const verdict = verifyOwnerGrant({ grant: tampered, signature, ownerPublicKeyPem: owner.publicPem, nowMs: NOW + 1 });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reasonCode, "GRANT_SIGNATURE_INVALID");
});

test("grant kedaluwarsa -> tertolak", () => {
    const { grant, signature } = issue();
    const verdict = verifyOwnerGrant({ grant, signature, ownerPublicKeyPem: owner.publicPem, nowMs: NOW + 60_000 });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reasonCode, "GRANT_EXPIRED");
});

test("penerbitan dengan scope di luar allowlist keras -> melempar", () => {
    assert.throws(() => issue({ scope: ["damar.submit_intent", "shell.exec"] }), /GRANT_SCOPE_EXCEEDS_ALLOWLIST/);
});

test("penerbitan dengan TTL melebihi batas 90 hari -> melempar", () => {
    assert.throws(() => issue({ ttlMs: MAX_TTL_MS + 1 }), /ttlMs/);
});

test("tool di luar scope grant -> tertolak walau dalam allowlist keras", () => {
    const gate = createGrantGate({ ownerPublicKeyPem: owner.publicPem, now: () => NOW + 1 });
    const { grant, signature } = issue();
    const pop = popFor(gate, grant, "damar.cancel_task");
    const verdict = gate.authorize({ grant, signature, toolId: "damar.cancel_task", pop });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reasonCode, "TOOL_NOT_IN_GRANT_SCOPE");
});

test("tool di luar allowlist keras -> tertolak", () => {
    const gate = createGrantGate({ ownerPublicKeyPem: owner.publicPem, now: () => NOW + 1 });
    const { grant, signature } = issue();
    const pop = popFor(gate, grant, "shell.exec");
    const verdict = gate.authorize({ grant, signature, toolId: "shell.exec", pop });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reasonCode, "TOOL_OUTSIDE_HARD_ALLOWLIST");
});

test("PoP dari kunci worker yang salah -> tertolak", () => {
    const gate = createGrantGate({ ownerPublicKeyPem: owner.publicPem, now: () => NOW + 1 });
    const { grant, signature } = issue();
    const pop = popFor(gate, grant, "damar.submit_intent", stranger.privatePem);
    const verdict = gate.authorize({ grant, signature, toolId: "damar.submit_intent", pop });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reasonCode, "POP_INVALID");
});

test("nonce PoP tidak bisa dipakai ulang (replay) -> tertolak", () => {
    const gate = createGrantGate({ ownerPublicKeyPem: owner.publicPem, now: () => NOW + 1 });
    const { grant, signature } = issue();
    const pop = popFor(gate, grant, "damar.submit_intent");
    const first = gate.authorize({ grant, signature, toolId: "damar.submit_intent", pop });
    assert.equal(first.ok, true);
    const second = gate.authorize({ grant, signature, toolId: "damar.submit_intent", pop });
    assert.equal(second.ok, false);
    assert.equal(second.reasonCode, "POP_NONCE_INVALID");
});

test("allowlist keras hanya memuat permukaan intent Manager", () => {
    assert.deepEqual([...HARD_ALLOWLIST], ["damar.submit_intent", "damar.get_task_status", "damar.cancel_task", "damar.list_capabilities"]);
});

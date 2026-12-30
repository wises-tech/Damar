"use strict";
// Fase 3c regression (2026-11-24): grant-proof evidence must survive the
// REAL Manager pipeline. The Fase 1 end-to-end test used a stub manager
// handle that called the verifier directly, which masked a real defect:
// runHandleBody forwarded only the owner-proof field shape
// (credentialId/nonce/signature) and silently dropped the grant-proof
// fields (grantId/toolId/popNonce/popSignature), so every grant call
// failed closed with AUTHENTICATION_REQUIRED. This test composes the
// canonical trust composition + the canonical Manager and proves an
// external MCP tools/call now authenticates and completes, while an
// evidence-less call is still rejected at the adapter.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("MCP grant lane through the REAL canonical Manager: authenticated completion", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-f3c-test-"));
    const prev = process.env.DAMAR_OWNER_TRUST_STATE;
    process.env.DAMAR_OWNER_TRUST_STATE = path.join(dir, "ownertrust.json");
    try {
        const otc = require("../../src/authority/ownerTrustComposition");
        const { createMemoryGrantStore } = require("../../src/mcp/grantStore");
        // Compose a FRESH test composition (not the canonical singleton)
        // whose authVerifier feeds the action facade exactly like the
        // production canonical() install does.
        const comp = await otc.composeOwnerTrustForTest({
            stateFile: path.join(dir, "ownertrust.json"),
            grantStore: createMemoryGrantStore(),
        });
        const b = await comp.firstOwnerBootstrap.begin({ principalId: "owner-f3c" });
        await comp.firstOwnerBootstrap.complete({ ceremonyId: b.ceremonyId });

        const worker = crypto.generateKeyPairSync("ed25519");
        const issued = comp.issueMcpGrant({
            subject: "mcp:f3c-test",
            workerPublicKeyPem: worker.publicKey.export({ type: "spki", format: "pem" }),
            scope: ["damar.submit_intent", "damar.list_capabilities"],
            ttlMs: 3600_000,
        });
        assert.ok(issued, "grant issued by the composition ceremony");

        // The Manager authenticates through the verifier sealed into the
        // action facade; install THIS composition's verifier the same way
        // canonical() installs the production one.
        const actionBootstrap = require("../../src/action/bootstrap");
        if (typeof actionBootstrap._setOwnerAuthVerifier === "function") {
            actionBootstrap._setOwnerAuthVerifier(comp.authVerifier);
        }
        const { createDamarManager } = require("../../src/manager");
        const manager = createDamarManager();

        const { attachMcp } = require("../../src/mcp");
        const { canonicalJson } = require("../../src/mcp/ownerGrant");
        const app = { use() {}, post() {}, get() {}, delete() {} };
        const handler = attachMcp(app, {
            grantLane: { managerHandle: (req) => manager.handle(req), grantVerifier: comp.grantVerifier },
        });
        const exec = { sessionId: "f3c-test-session", role: "user" };
        const call = (id, name, args) => handler.handle(
            { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, { exec });

        const ch = await call(10, "damar.grant_challenge", {});
        const nonce = JSON.parse(ch.result.content[0].text).nonce;
        const payload = canonicalJson({ grantId: issued.grant.grantId, nonce, toolId: "damar.submit_intent" });
        const popSignature = crypto.sign(null, Buffer.from(payload, "utf8"), worker.privateKey).toString("base64url");
        const res = await call(1, "damar.submit_intent", {
            intent: "uji regresi Fase 3c",
            __grant: { grantId: issued.grant.grantId, popNonce: nonce, popSignature },
        });
        assert.notEqual(res.result?.isError, true);
        const body = JSON.parse(res.result.content[0].text);
        assert.ok(body.managerRequestId, "a real ManagerResult came back");
        assert.notEqual(body.outcome, "AUTHENTICATION_REQUIRED",
            "grant-proof evidence must reach the canonical verifier intact");
        assert.equal(body.lifecycleState, "COMPLETED");

        const bare = await call(2, "damar.submit_intent", { intent: "tanpa bukti" });
        assert.equal(bare.result?.isError, true);
        assert.match(bare.result.content[0].text, /GRANT_EVIDENCE_REQUIRED/);
    } finally {
        if (prev === undefined) delete process.env.DAMAR_OWNER_TRUST_STATE;
        else process.env.DAMAR_OWNER_TRUST_STATE = prev;
    }
});

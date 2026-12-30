"use strict";
// Fase 1 B2 (2026-11-24): Console surface for Lane 2 grants.
// In the standard test posture (DAMAR_OWNER_TRUST_STATE=memory) the
// canonical composition is non-durable and carries NO grant store, so
// the surface must be honest and fail-closed: list reports the lane as
// uncomposed with zero grants, issuance refuses with 409, revocation of
// an unknown id reports revoked:false. The success path itself is a
// thin pass-through to comp.issueMcpGrant / revokeMcpGrant, proven by
// tests/safety/mcpGrantComposition.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");

const ctl = require("../../src/routes/api/v1/controllers/ownerTrustController");

function fakeRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
}

test("console grants: list is honest about the uncomposed lane (memory posture)", async () => {
    const res = fakeRes();
    await ctl.listMcpGrants({}, res);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.laneComposed, false);
    assert.deepEqual(res.body.grants, []);
    assert.deepEqual(res.body.agentBindings, []);
    assert.ok(res.body.federationStates, "federation lifecycle states are exposed for the UI");
});

test("console grants: issuance refuses fail-closed without a durable lane", async () => {
    const res = fakeRes();
    await ctl.issueMcpGrant({
        body: {
            subject: "mcp:t", workerPublicKeyPem: "-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----",
            scope: ["damar.submit_intent"], ttlMs: 60_000,
        },
    }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, "OT_GRANT_UNAVAILABLE");
});

test("console grants: revoke validates input and reports unknown ids honestly", async () => {
    const bad = fakeRes();
    await ctl.revokeMcpGrant({ body: {} }, bad);
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.body.code, "OT_GRANT_INVALID");

    const res = fakeRes();
    await ctl.revokeMcpGrant({ body: { grantId: "no-such-grant" } }, res);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.revoked, false);
});

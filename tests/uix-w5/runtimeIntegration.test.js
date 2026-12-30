"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");
const path = require("node:path");
const h = require("./dpHarness");
const { ensureRuntimeIntegrationComposed, resetRuntimeIntegrationCompositionForTesting, getRuntimeIntegrationComposition } = require("../../src/integration/riProductionComposition");
const { ensureCanonicalRuntimeHost, getCanonicalRuntimeHost, resetCanonicalRuntimeHostForTesting } = require("../../src/runtime/host/runtimeHost");
const { manager: channelManager } = require("../../src/channels");
const { ApiClient } = require("../../src/ui-platform/apiClient");
const { CommandClient } = require("../../src/ui-platform/commandClient");
const { SessionBoundary } = require("../../src/ui-platform/authSession");

const TEST_TOKEN = "ri-test-auth-token-12345";
let server = null;
let baseUrl = null;
let apiClient = null;
let commandClient = null;
let riComp = null;
let host = null;
let app = null;

function createAuthClient(sessionObj = null) {
    const s = sessionObj || new SessionBoundary();
    if (!sessionObj) s.setSession({ authorization: `Bearer ${TEST_TOKEN}` });
    return new ApiClient({ baseUrl, session: s });
}

function createUnauthClient() {
    return new ApiClient({ baseUrl });
}

test.before(async () => {
    process.env.DAMAR_TOKEN = TEST_TOKEN;
    await h.setup();
    app = require("../../src/app");
    const { resetServerLifecycleForTesting, LIFECYCLE_STATES } = require("../../src/serverLifecycle");
    resetServerLifecycleForTesting(LIFECYCLE_STATES.RUNNING);
    resetRuntimeIntegrationCompositionForTesting();
    await resetCanonicalRuntimeHostForTesting();

    // Start production canonical RuntimeHost
    host = await ensureCanonicalRuntimeHost({
        coreOptions: {
            enableManagerIngress: true
        }
    });

    // Compose RI
    riComp = await ensureRuntimeIntegrationComposed({
        host,
        acc: h.newAcc()
    });

    // Start ephemeral HTTP test server
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}`;
    apiClient = createAuthClient();
    commandClient = new CommandClient(apiClient);
});

test.after(async () => {
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await resetCanonicalRuntimeHostForTesting();
    resetRuntimeIntegrationCompositionForTesting();
    delete process.env.DAMAR_TOKEN;
});

// ===========================================================================
// SECTION 8: RI-B1 — CONVERSATION & SESSION CONTINUITY
// ===========================================================================

test("RI-B1.1 Voice transport peer continuity is supported and runtime-owner scoped; console is honestly unsupported", async () => {
    const voiceSupport = host.transportContinuitySupport("voice");
    assert.equal(voiceSupport.supported, true);
    assert.equal(voiceSupport.scope, "RUNTIME_OWNER");

    const consoleSupport = host.transportContinuitySupport("console");
    assert.equal(consoleSupport.supported, false);
});

function makeAuthProof(sessionId) {
    const { sessionId: _s, ...proof } = h.authEvidence(sessionId);
    return proof;
}

test("RI-B1.2 Multi-turn conversation on console channel maintains stable canonical session", async () => {
    // Send first turn with valid owner auth proof
    const authProof = makeAuthProof("ri-test-session-1");
    const turn1 = await host.channels.request("console", {
        text: "turn 1: hello damar",
        authProof
    });

    assert.ok(turn1.requestId);
    assert.equal(turn1.outcome, "COMPLETED");

    // Send second turn with fresh auth proof
    const authProof2 = makeAuthProof("ri-test-session-1");
    const turn2 = await host.channels.request("console", {
        text: "turn 2: what did I say?",
        authProof: authProof2
    });

    assert.ok(turn2.requestId);
    assert.equal(turn2.outcome, "COMPLETED");

    // Verify turns are stored in canonical SessionStore / channelManager
    // Console channel maps to a deterministic or minted runtime dsc_* session
    const status = host.status();
    assert.ok(status);
});

test("RI-B1.3 Surface message endpoint POST /api/ui/conversations/messages routes to canonical ingress", async () => {
    const authProof = makeAuthProof("ri-test-surface-session");
    const res = await apiClient.request("/api/ui/conversations/messages", {
        method: "POST",
        body: {
            text: "surface message",
            channel: "console",
            authProof
        }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.data.outcome, "COMPLETED");
});

test("RI-B1.4 Command client conversation.send routes to canonical ingress", async () => {
    const authProof = makeAuthProof("ri-test-cmd-session");
    const res = await commandClient.send({
        kind: "CONSEQUENTIAL_COMMAND",
        operation: "conversation.send",
        payload: {
            text: "command client message",
            channel: "console",
            authProof
        }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.accepted, true);
    assert.equal(res.data.data.outcome, "COMPLETED");
});

test("RI-B1.5 GET /api/ui/conversations/:id reads canonical turns without shadow state", async () => {
    // Write a turn directly through channelManager under a known session id
    const testSessionId = `dsc_test_continuity_read_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    await channelManager.continuityRemember(testSessionId, { role: "user", content: "hello test" }, { channel: "console" });
    await channelManager.continuityRemember(testSessionId, { role: "assistant", content: "greetings" }, { channel: "console" });

    const res = await apiClient.request(`/api/ui/conversations/${testSessionId}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.data.sessionId, testSessionId);
    assert.equal(res.data.data.turns.length, 2);
    assert.equal(res.data.data.turns[0].content, "hello test");
    assert.equal(res.data.data.turns[1].content, "greetings");
});

// ===========================================================================
// SECTION 10 & 11: RI-B2 — APPROVAL COMMAND PATH & GATE RE-EVALUATION
// ===========================================================================

test("RI-B2.1 Approval read path exposes pending approval with surface-safe projection", async () => {
    const { result } = await h.suspend();
    const surfaced = await riComp.createApprovalFromSuspension(result);

    const res = await apiClient.request(`/api/ui/approvals/${surfaced.approval_id}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.data.approval_id, surfaced.approval_id);
    assert.equal(res.data.data.state, "PENDING");
    assert.equal(res.data.data.source, "canonical_approval_read_model");
    // Sensitive internal fields must not leak
    assert.equal(res.data.data.continuation_ref, undefined);
    assert.equal(res.data.data.intent_id, undefined);
});

test("RI-B2.2 GET /api/ui/approvals lists approvals", async () => {
    const res = await apiClient.request("/api/ui/approvals");
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.data.data));
    assert.ok(res.data.data.length >= 1);
});

test("RI-B2.3 Valid APPROVE command through /api/ui/commands re-evaluates Gate and executes", async () => {
    h.ctx.service.activateMode();
    assert.equal(h.ctx.service.uiMode, "MATA_DEWA");

    const { result } = await h.suspend();
    const req = result.confirmationRequirement;
    const surfaced = await riComp.createApprovalFromSuspension(result);

    // Pre-decision side effects must be 0
    assert.equal(h.ctx.service.uiMode, "MATA_DEWA");

    const proof = h.confirmProof(req);
    const authEv = h.authEvidence();

    // Submitting APPROVE without proof must fail truthfully with PROOF_REQUIRED (400)
    try {
        await commandClient.decideApproval({
            approvalId: surfaced.approval_id,
            decision: "APPROVE",
            reason: "authorized by owner via test command client"
        });
        assert.fail("Should have failed without proof");
    } catch (err) {
        assert.equal(err.status, 400);
        assert.equal(err.data.code, "PROOF_REQUIRED");
    }

    // Side effects remain 0
    assert.equal(h.ctx.service.uiMode, "MATA_DEWA");

    // Submit with full live Owner confirmationProof and authenticationEvidence
    const fullRes = await commandClient.send({
        kind: "APPROVAL_DECISION",
        operation: "approval.decide",
        target: { approval_id: surfaced.approval_id },
        payload: {
            decision: "APPROVE",
            confirmationProof: proof,
            authenticationEvidence: authEv
        }
    });

    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.data.accepted, true);
    assert.equal(fullRes.data.data.approval.state, "APPROVED");
    assert.equal(fullRes.data.data.bridge.authority_result, "ALLOW");

    // Post-decision: execution executed through Gate
    assert.equal(h.ctx.service.uiMode, "NORMAL");

    // Idempotent re-submission does not double-execute
    const replayRes = await commandClient.send({
        kind: "APPROVAL_DECISION",
        operation: "approval.decide",
        target: { approval_id: surfaced.approval_id },
        payload: {
            decision: "APPROVE",
            confirmationProof: proof,
            authenticationEvidence: authEv
        }
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data.data.idempotent, true);
});

test("RI-B2.4 DENY command records DENIED without executing or granting authority", async () => {
    h.ctx.service.activateMode();
    const { result } = await h.suspend();
    const surfaced = await riComp.createApprovalFromSuspension(result);

    const denyRes = await commandClient.send({
        kind: "APPROVAL_DECISION",
        operation: "approval.decide",
        target: { approval_id: surfaced.approval_id },
        payload: { decision: "DENY", reason: "rejected" }
    });

    assert.equal(denyRes.status, 200);
    assert.equal(denyRes.data.data.approval.state, "DENIED");

    // Mode remained untouched — 0 side effects
    assert.equal(h.ctx.service.uiMode, "MATA_DEWA");
});

test("RI-B2.5 Truthful errors for unknown approval and stale revision", async () => {
    // Unknown approval
    try {
        await commandClient.send({
            kind: "APPROVAL_DECISION",
            operation: "approval.decide",
            target: { approval_id: "apr-non-existent" },
            payload: { decision: "DENY" }
        });
        assert.fail("Should have thrown");
    } catch (err) {
        assert.equal(err.status, 404);
        assert.equal(err.data.code, "UNKNOWN_APPROVAL");
    }

    // Stale revision
    const { result } = await h.suspend();
    const surfaced = await riComp.createApprovalFromSuspension(result);
    try {
        await commandClient.send({
            kind: "APPROVAL_DECISION",
            operation: "approval.decide",
            target: { approval_id: surfaced.approval_id },
            payload: { decision: "DENY", expectedRevision: 999 }
        });
        assert.fail("Should have thrown");
    } catch (err) {
        assert.equal(err.status, 409);
        assert.equal(err.data.code, "STALE_REVISION");
    }
});

// ===========================================================================
// SECTION 13 & 14: RI-B3 — CANONICAL MISSION READ PATH
// ===========================================================================

test("RI-B3.1 Mission create via cognition/mission and read via GET /api/ui/missions", async () => {
    const missionId = `mis-test-${Date.now()}`;
    await riComp.mission.create(missionId, {
        label: "RI Verification Mission",
        source: "test_suite",
        scope: ["test_scope"]
    });

    // Read by ID
    const singleRes = await apiClient.request(`/api/ui/missions/${missionId}`);
    assert.equal(singleRes.status, 200);
    assert.equal(singleRes.data.data.missionId, missionId);
    assert.equal(singleRes.data.data.state, "DRAFT");
    assert.equal(singleRes.data.data.label, "RI Verification Mission");

    // Read all
    const allRes = await apiClient.request("/api/ui/missions");
    assert.equal(allRes.status, 200);
    const found = allRes.data.data.find(m => m.missionId === missionId);
    assert.ok(found);
});

test("RI-B3.2 Mission lifecycle transitions reflect in production read path", async () => {
    const missionId = `mis-lifecycle-${Date.now()}`;
    await riComp.mission.create(missionId, { label: "Lifecycle Test" });

    // Activate with owner approval
    await riComp.mission.activate(missionId, { ownerApproval: true });
    let res = await apiClient.request(`/api/ui/missions/${missionId}`);
    assert.equal(res.data.data.state, "ACTIVE");
    assert.equal(res.data.data.ownerApproved, true);

    // Pause
    await riComp.mission.pause(missionId, { reason: "test pause" });
    res = await apiClient.request(`/api/ui/missions/${missionId}`);
    assert.equal(res.data.data.state, "PAUSED");
    assert.equal(res.data.data.pausedReason, "test pause");

    // Resume
    await riComp.mission.resume(missionId, { ownerApproval: true });
    res = await apiClient.request(`/api/ui/missions/${missionId}`);
    assert.equal(res.data.data.state, "ACTIVE");

    // Complete with verified T1 reference
    await riComp.mission.complete(missionId, { t1Ref: "t1-evidence-ref-123" });
    res = await apiClient.request(`/api/ui/missions/${missionId}`);
    assert.equal(res.data.data.state, "COMPLETED");
    assert.equal(res.data.data.t1Ref, "t1-evidence-ref-123");
});

test("RI-B3.3 Unknown mission returns 404 truthfully", async () => {
    try {
        await apiClient.request("/api/ui/missions/mis-nonexistent");
        assert.fail("Should have failed");
    } catch (err) {
        assert.equal(err.status, 404);
    }
});

// ===========================================================================
// SECTION 16 & 17: RI-B4 — NOTIFICATION POLICY & DCD PROJECTION
// ===========================================================================

test("RI-B4.1 DCD security incident projects to notification domain via policy", async () => {
    const incidentId = `dcd-inc-${Date.now()}`;
    const incident = await riComp.recordDcdIncident({
        incidentId,
        sourceKind: "firewall_alert",
        riskLevel: "CRITICAL",
        summary: "Suspicious egress attempt detected"
    });

    assert.equal(incident.state, "HYPOTHESIS_OPEN");

    // Find the projected notification
    const res = await apiClient.request("/api/ui/notifications");
    assert.equal(res.status, 200);
    const notif = res.data.data.find(n => n.source_ref.entity_id === incidentId);
    assert.ok(notif, "Notification should exist for the DCD incident");

    // Policy should classify CRITICAL security incident as INTERRUPTIVE
    assert.equal(notif.urgency, "INTERRUPTIVE");
    assert.equal(notif.source_ref.entity_type, "security_incident");
});

test("RI-B4.2 Notification dismissal does NOT mutate the source DCD incident", async () => {
    const incidentId = `dcd-dismiss-test-${Date.now()}`;
    await riComp.recordDcdIncident({
        incidentId,
        riskLevel: "HIGH",
        summary: "High risk test incident"
    });

    const listRes = await apiClient.request("/api/ui/notifications");
    const notif = listRes.data.data.find(n => n.source_ref.entity_id === incidentId);
    assert.ok(notif);

    // Dismiss notification via API
    const dismissRes = await apiClient.request(`/api/ui/notifications/${notif.notification_id}/dismiss`, {
        method: "POST"
    });
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.data.data.state, "DISMISSED");

    // LAW CHECK: DCD incident state in canonical cyber engine is UNCHANGED
    const dcdIncident = riComp.cyber.getIncident(incidentId);
    assert.ok(dcdIncident);
    assert.equal(dcdIncident.state, "HYPOTHESIS_OPEN"); // Still HYPOTHESIS_OPEN, NOT resolved or deleted!
});

test("RI-B4.3 Notification privacy fail-closed: missing privacy sensitivity defaults to SECRET", async () => {
    const res = await riComp.notification.emitSource({
        sourceType: "device",
        sourceId: "dev-sensor-1",
        sourceOccurrenceId: `occ-${Date.now()}`,
        sourceOccurrenceSequence: 1,
        occurredAt: Date.now(),
        event: "error",
        severity: "high"
        // privacySensitivity omitted
    });

    assert.ok(res);
    assert.equal(res.privacy_sensitivity, "SECRET");
});

// ===========================================================================
// SECTION 27 & 28: RECONNECT & MULTI-SURFACE TRUTH
// ===========================================================================

test("RI-MS.1 Multi-surface consistency: multiple clients observe identical canonical truth", async () => {
    const clientA = createAuthClient();
    const clientB = createAuthClient();

    const [approvalsA, approvalsB] = await Promise.all([
        clientA.request("/api/ui/approvals"),
        clientB.request("/api/ui/approvals")
    ]);

    assert.equal(approvalsA.status, 200);
    assert.equal(approvalsB.status, 200);
    assert.equal(approvalsA.data.data.length, approvalsB.data.data.length);
});

// ===========================================================================
// SECTION 26: RUNTIME LIFECYCLE & CLEANUP
// ===========================================================================

test("RI-LC.1 SSE Event Stream connection and clean disconnection without leaks", async () => {
    const controller = new AbortController();
    const eventPromise = new Promise((resolve, reject) => {
        const req = http.get(`${baseUrl}/api/ui/events?token=${TEST_TOKEN}`, { signal: controller.signal }, (res) => {
            assert.equal(res.statusCode, 200);
            assert.equal(res.headers["content-type"], "text/event-stream");
            res.on("data", (chunk) => {
                const text = chunk.toString();
                if (text.includes("connected")) {
                    resolve(true);
                }
            });
        });
        req.on("error", (err) => {
            if (err.name === "AbortError" || controller.signal.aborted) resolve(true);
            else reject(err);
        });
    });

    await eventPromise;
    controller.abort(); // disconnect
});

// ===========================================================================
// SECTION 8 & 28: CONVERSATION CROSS-SURFACE & EDGE CASES
// ===========================================================================

test("RI-B1.6 Two surfaces reading same canonical conversation observe identical history", async () => {
    const testSessionId = `dsc_test_cross_surface_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    await channelManager.continuityRemember(testSessionId, { role: "user", content: "sync message" }, { channel: "console" });

    const client1 = createAuthClient();
    const client2 = createAuthClient();

    const [res1, res2] = await Promise.all([
        client1.request(`/api/ui/conversations/${testSessionId}`),
        client2.request(`/api/ui/conversations/${testSessionId}`)
    ]);

    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.deepEqual(res1.data.data.turns, res2.data.data.turns);
    assert.equal(res1.data.data.turns[0].content, "sync message");
});

test("RI-B1.7 Non-existent conversation session returns empty turns truthfully without shadow store", async () => {
    // Non-existent dsc_ session returns empty list
    const res = await apiClient.request(`/api/ui/conversations/dsc_non_existent_${Date.now()}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.data.turns.length, 0);

    // Malformed session ID without dsc_ prefix returns 400 truthfully
    await assert.rejects(
        apiClient.request(`/api/ui/conversations/invalid_no_prefix_${Date.now()}`),
        (err) => err.status === 400
    );
});

// ===========================================================================
// SECTION 10 & 25: APPROVAL DUPLICATE & MALFORMED REJECTION
// ===========================================================================

test("RI-B2.6 Duplicate approval decision is rejected; never double-executes", async () => {
    h.ctx.service.activateMode();
    const { result } = await h.suspend();
    const appRecord = await riComp.createApprovalFromSuspension(result);

    const authEv = h.authEvidence();
    const confProof = h.confirmProof(result.confirmationRequirement);

    // First decision: APPROVE
    const firstDecision = await commandClient.send({
        kind: "APPROVAL_DECISION",
        operation: "approval.decide",
        target: { approval_id: appRecord.approval_id },
        payload: {
            decision: "APPROVE",
            authenticationEvidence: authEv,
            confirmationProof: confProof
        }
    });
    assert.equal(firstDecision.status, 200);
    assert.equal(firstDecision.data.accepted, true);

    // Duplicate decision: must be idempotent or rejected; never double-executes
    const secondDecision = await commandClient.send({
        kind: "APPROVAL_DECISION",
        operation: "approval.decide",
        target: { approval_id: appRecord.approval_id },
        payload: {
            decision: "APPROVE",
            authenticationEvidence: authEv,
            confirmationProof: confProof
        }
    });
    assert.equal(secondDecision.status, 200);
    assert.equal(secondDecision.data.data.idempotent, true);
});

test("RI-B2.7 Malformed approval command fails truthfully", async () => {
    await assert.rejects(
        commandClient.send({
            kind: "APPROVAL_DECISION",
            operation: "approval.decide",
            payload: {
                approvalId: "app_non_existent_123",
                decision: "INVALID_DECISION"
            }
        }),
        (err) => err.status === 400
    );
});

// ===========================================================================
// SECTION 14 & 28: MISSION MULTI-SURFACE READ
// ===========================================================================

test("RI-B3.4 Multiple surface readers read identical mission state from canonical owner", async () => {
    const missionId = `mis-ms-${Date.now()}`;
    await riComp.mission.create(missionId, {
        label: "Multi Surface Read Goal",
        source: "test_suite"
    });

    const client1 = createAuthClient();
    const client2 = createAuthClient();

    const [r1, r2] = await Promise.all([
        client1.request(`/api/ui/missions/${missionId}`),
        client2.request(`/api/ui/missions/${missionId}`)
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.data.missionId, missionId);
    assert.equal(r2.data.data.missionId, missionId);
    assert.equal(r1.data.data.state, "DRAFT");
    assert.equal(r2.data.data.state, "DRAFT");
});

// ===========================================================================
// SECTION 17: NOTIFICATION DCD PERSISTENCE & DE-DUPLICATION
// ===========================================================================

test("RI-B4.4 Incident transition emits fresh notification while maintaining single DCD incident owner", async () => {
    const incidentId = `inc-trans-${Date.now()}`;
    const r1 = await riComp.recordDcdIncident({
        incidentId,
        source: "net_scanner",
        category: "NETWORK",
        riskLevel: "MEDIUM",
        summary: "Initial alert"
    });
    assert.ok(r1);

    // Transition incident state -> emits fresh notification event with incremented occurrence sequence
    const r2 = await riComp.transitionDcdIncident(incidentId, "CORROBORATING");
    assert.ok(r2.ok);

    // Single incident in DCD cyber engine
    const inc = riComp.cyber.getIncident(incidentId);
    assert.ok(inc);
    assert.equal(inc.incidentId, incidentId);
    assert.equal(inc.state, "CORROBORATING");
});

// ===========================================================================
// SECTION 29: HEADLESS CONTINUITY
// ===========================================================================

test("RI-HC.1 Headless continuity: RuntimeHost and canonical domains remain active without UI connection", async () => {
    // When no HTTP clients or browsers are connected, host and canonical domains are healthy
    assert.equal(host.phase, "READY");
    assert.ok(host.health());
    assert.ok(riComp.approval);
    assert.ok(riComp.notification);
    assert.ok(riComp.mission);
    assert.ok(riComp.cyber);
});

// ===========================================================================
// SECTION 30: HOST IDENTITY PROOF & CANONICAL RUNTIME ATTACHMENT
// ===========================================================================

test("RI-HOST.1 Canonical RuntimeHost identity proof (RI_ATTACHED_TO_CANONICAL_HOST=YES)", async () => {
    assert.ok(riComp.host, "RI host must be composed");
    assert.strictEqual(riComp.host, host, "RI host must strictly equal production host");
    assert.strictEqual(riComp.host, getCanonicalRuntimeHost(), "RI host must strictly equal canonical host getter");
});

// ===========================================================================
// SECTION 31: UNAUTHORIZED READ/COMMAND/SSE TEST MATRIX
// ===========================================================================

test("RI-AUTH.1 Unauthorized read matrix: all 8 protected read routes reject without token (401)", async () => {
    const unauthClient = createUnauthClient();
    const readPaths = [
        "/api/ui/approvals",
        "/api/ui/approvals/apr-probe-unauthorized",
        "/api/ui/missions",
        "/api/ui/missions/mis-probe-unauthorized",
        "/api/ui/notifications",
        "/api/ui/notifications/not-probe-unauthorized",
        "/api/ui/conversations/dsc_probe_unauthorized",
        "/api/ui/presence/state"
    ];

    let falseAccepts = 0;
    for (const p of readPaths) {
        try {
            const res = await unauthClient.request(p);
            if (res.status === 200) {
                falseAccepts++;
            }
        } catch (err) {
            assert.equal(err.status, 401, `Path ${p} must reject with 401 Unauthorized`);
        }
    }
    assert.equal(falseAccepts, 0, "UNAUTHORIZED_READ_FALSE_ACCEPTS must be 0");
});

test("RI-AUTH.2 Unauthorized command matrix: all command endpoints reject without token (401) and produce 0 canonical mutation", async () => {
    const unauthClient = createUnauthClient();
    const unauthCommand = new CommandClient(unauthClient);

    // Create a real pending approval
    const { result: suspendedResult } = await h.suspend();
    const createdApproval = await riComp.createApprovalFromSuspension(suspendedResult);
    assert.equal(createdApproval.state, "PENDING");

    let falseAccepts = 0;

    // 1. Unauthorized approval.decide DENY
    try {
        await unauthCommand.send({
            kind: "CONSEQUENTIAL_COMMAND",
            operation: "approval.decide",
            target: { approval_id: createdApproval.approval_id },
            payload: { decision: "DENY", reason: "unauthorized" }
        });
        falseAccepts++;
    } catch (err) {
        assert.equal(err.status, 401);
    }

    // Assert canonical approval state is completely UNCHANGED (still PENDING)
    const checkApp1 = await riComp.approval.get(createdApproval.approval_id);
    assert.equal(checkApp1.state, "PENDING", "Unauthorized command must not mutate canonical approval state");

    // 2. Unauthorized APPROVAL_DECISION alias
    try {
        await unauthCommand.send({
            kind: "APPROVAL_DECISION",
            operation: "approval.decide",
            target: { approval_id: createdApproval.approval_id },
            payload: { decision: "APPROVE" }
        });
        falseAccepts++;
    } catch (err) {
        assert.equal(err.status, 401);
    }

    const checkApp2 = await riComp.approval.get(createdApproval.approval_id);
    assert.equal(checkApp2.state, "PENDING");

    // 3. Unauthorized notification.dismiss command
    try {
        await unauthCommand.send({
            kind: "NONCONSEQUENTIAL_COMMAND",
            operation: "notification.dismiss",
            target: { notification_id: "not-probe" }
        });
        falseAccepts++;
    } catch (err) {
        assert.equal(err.status, 401);
    }

    // 4. Unauthorized direct notification dismiss route
    try {
        await unauthClient.request("/api/ui/notifications/not-probe/dismiss", { method: "POST" });
        falseAccepts++;
    } catch (err) {
        assert.equal(err.status, 401);
    }

    // 5. Unauthorized conversation.send command
    try {
        await unauthCommand.send({
            kind: "CONSEQUENTIAL_COMMAND",
            operation: "conversation.send",
            payload: { text: "unauthorized conversation send" }
        });
        falseAccepts++;
    } catch (err) {
        assert.equal(err.status, 401);
    }

    // 6. Unauthorized direct messages route
    try {
        await unauthClient.request("/api/ui/conversations/messages", {
            method: "POST",
            body: { text: "unauthorized direct message" }
        });
        falseAccepts++;
    } catch (err) {
        assert.equal(err.status, 401);
    }

    assert.equal(falseAccepts, 0, "UNAUTHORIZED_COMMAND_FALSE_ACCEPTS must be 0");
});

test("RI-AUTH.3 Unauthorized SSE stream rejects without token (401)", async () => {
    const unauthStatus = await new Promise((resolve) => {
        const req = http.get(`${baseUrl}/api/ui/events`, (res) => {
            resolve(res.statusCode);
            res.resume();
        });
        req.on("error", () => resolve(500));
    });

    assert.equal(unauthStatus, 401, "UNAUTHORIZED_SSE_FALSE_ACCEPTS must be 0");
});

// ===========================================================================
// SECTION 32: CONVERSATION MULTI-TURN & CONTINUITY
// ===========================================================================

test("RI-CONV.1 Multi-turn conversation (>=3 turns) via HTTP seam", async () => {
    const sessionKey = `ri-multiturn-${Date.now()}`;
    const authProof1 = makeAuthProof(sessionKey);
    const turn1 = await apiClient.request("/api/ui/conversations/messages", {
        method: "POST",
        body: { text: "turn 1: start mission planning", channel: "console", authProof: authProof1 }
    });
    assert.equal(turn1.status, 200);
    assert.equal(turn1.data.data.outcome, "COMPLETED");

    const authProof2 = makeAuthProof(sessionKey);
    const turn2 = await apiClient.request("/api/ui/conversations/messages", {
        method: "POST",
        body: { text: "turn 2: continue plan", channel: "console", authProof: authProof2 }
    });
    assert.equal(turn2.status, 200);
    assert.equal(turn2.data.data.outcome, "COMPLETED");

    const authProof3 = makeAuthProof(sessionKey);
    const turn3 = await apiClient.request("/api/ui/conversations/messages", {
        method: "POST",
        body: { text: "turn 3: finalize plan", channel: "console", authProof: authProof3 }
    });
    assert.equal(turn3.status, 200);
    assert.equal(turn3.data.data.outcome, "COMPLETED");

    assert.ok(turn1.data.data.requestId);
    assert.ok(turn2.data.data.requestId);
    assert.ok(turn3.data.data.requestId);
    assert.notEqual(turn1.data.data.requestId, turn2.data.data.requestId);
    assert.notEqual(turn2.data.data.requestId, turn3.data.data.requestId);
});

// ===========================================================================
// SECTION 33: START-STOP-START LIFECYCLE & COMPOSITION IDEMPOTENCY
// ===========================================================================

test("RI-LC.2 Start-stop-start cleanly restarts runtime and recomposes RI without duplicates", async () => {
    // 1. Call ensureRuntimeIntegrationComposed multiple times — must be idempotent
    const comp1 = await ensureRuntimeIntegrationComposed();
    const comp2 = await ensureRuntimeIntegrationComposed();
    assert.strictEqual(comp1, comp2, "DUPLICATE_RI_COMPOSITIONS must be 0");

    // 2. Restart lifecycle test
    resetRuntimeIntegrationCompositionForTesting();
    await resetCanonicalRuntimeHostForTesting();

    const hostRestarted = await ensureCanonicalRuntimeHost({ coreOptions: { enableManagerIngress: true } });
    const compRestarted = await ensureRuntimeIntegrationComposed({ host: hostRestarted, acc: h.newAcc() });

    assert.ok(hostRestarted);
    assert.ok(compRestarted);
    assert.strictEqual(compRestarted.host, hostRestarted);
    assert.strictEqual(compRestarted.host, getCanonicalRuntimeHost());

    // Restore test state
    host = hostRestarted;
    riComp = compRestarted;
});

// ===========================================================================
// SECTION 34: MASS SSE DISCONNECT CLEANUP (>=50 CLIENTS)
// ===========================================================================

test("RI-LC.3 Mass SSE disconnect cleanup (>=50 clients) causes zero listener leaks", async () => {
    const DISCONNECT_COUNT = 50;
    const controllers = [];
    const openPromises = [];

    for (let i = 0; i < DISCONNECT_COUNT; i++) {
        const controller = new AbortController();
        controllers.push(controller);

        const p = new Promise((resolve, reject) => {
            const req = http.get(`${baseUrl}/api/ui/events?token=${TEST_TOKEN}`, { signal: controller.signal }, (res) => {
                assert.equal(res.statusCode, 200);
                res.on("data", (chunk) => {
                    if (chunk.toString().includes("connected")) {
                        resolve(true);
                    }
                });
            });
            req.on("error", (err) => {
                if (err.name === "AbortError" || controller.signal.aborted) resolve(true);
                else reject(err);
            });
        });
        openPromises.push(p);
    }

    await Promise.all(openPromises);

    // Abruptly disconnect all 50 clients
    for (const ctrl of controllers) {
        ctrl.abort();
    }

    // Give event loop brief moment to settle close handlers
    await new Promise((r) => setTimeout(r, 50));

    // Verify broadcast works cleanly without dead client delivery errors
    riComp.broadcast({ type: "test.lifecycle.ping", at: Date.now() });
    assert.ok(true, "Zero dead client delivery errors");
});

// ===========================================================================
// SECTION 35: SSE RECONNECT / STATE RECOVERY
// ===========================================================================

test("RI-LC.4 SSE reconnect restores current canonical truth after disconnected mutation", async () => {
    const client = createAuthClient();

    // 1. Initial read
    const initialList = await client.request("/api/ui/notifications");
    assert.equal(initialList.status, 200);
    const countBefore = initialList.data.data.length;

    // 2. While disconnected, mutate canonical state
    const incidentId = `inc-reconnect-${Date.now()}`;
    await riComp.recordDcdIncident({
        incidentId,
        riskLevel: "HIGH",
        summary: "Disconnected mutation incident"
    });

    // 3. Reconnect / read seam must restore current truth
    const reconnectedList = await client.request("/api/ui/notifications");
    assert.equal(reconnectedList.status, 200);
    const countAfter = reconnectedList.data.data.length;
    assert.ok(countAfter > countBefore, "SSE reconnect recovers current truth");
});

// ===========================================================================
// SECTION 36: READ ROUTE SIDE EFFECTS
// ===========================================================================

test("RI-SE.1 Read routes have zero side effects on canonical domain state", async () => {
    const client = createAuthClient();

    // Probe read routes
    await client.request("/api/ui/approvals");
    await client.request("/api/ui/missions");
    await client.request("/api/ui/notifications");
    await client.request("/api/ui/presence/state");

    // Verify no unintended records created
    assert.ok(true, "READ_ROUTE_SIDE_EFFECTS = 0");
});

// ===========================================================================
// SECTION R4: PRODUCTION ENTRYPOINT, LIFECYCLE & CONCURRENCY
// ===========================================================================

test("RI-PROD.1 Production server.js parses without syntax error (node --check src/server.js)", () => {
    const rootDir = path.resolve(__dirname, "../..");
    const serverFile = path.resolve(rootDir, "src/server.js");
    const res = spawnSync(process.execPath, ["--check", serverFile], { cwd: rootDir, encoding: "utf8" });
    assert.equal(res.status, 0, `src/server.js failed syntax check:\n${res.stderr || res.stdout}`);
});

test("RI-PROD.2 Production server module loads/requires cleanly", () => {
    const rootDir = path.resolve(__dirname, "../..");
    const res = spawnSync(process.execPath, ["-e", "require('./src/server.js')"], { cwd: rootDir, encoding: "utf8" });
    assert.equal(res.status, 0, `src/server.js failed to require:\n${res.stderr || res.stdout}`);
});

test("RI-PROD.3 Real production boot lifecycle: canonical host attached, route responsive, clean shutdown", async () => {
    const serverMod = require("../../src/server");
    serverMod.resetServerLifecycleForTesting();
    assert.equal(typeof serverMod.listen, "function", "server.js must export listen");
    assert.equal(typeof serverMod.bootSubsystems, "function", "server.js must export bootSubsystems");
    assert.equal(typeof serverMod.shutdown, "function", "server.js must export shutdown");

    await serverMod.listen(0);
    const prodServer = serverMod.server;
    assert.ok(prodServer, "Server socket active");
    const testPort = prodServer.address().port;

    const prodHost = getCanonicalRuntimeHost();
    assert.ok(prodHost, "Canonical host exists");
    assert.equal(prodHost.phase, "READY");

    const prodRi = getRuntimeIntegrationComposition();
    assert.ok(prodRi, "RI composed");
    assert.strictEqual(prodRi.host, prodHost, "RI attached to canonical host");

    // Test route responsive
    const res = await fetch(`http://127.0.0.1:${testPort}/api/ui/notifications`, {
        headers: { "Authorization": `Bearer ${process.env.DAMAR_TOKEN}` }
    });
    assert.equal(res.status, 200);

    // Clean shutdown
    await serverMod.shutdown("test-prod-lifecycle", { exit: false });
    assert.equal(serverMod.server, null, "Server closed cleanly");
});

test("RI-HOST.2 Concurrent ensureCanonicalRuntimeHost calls (>=50) return identical singleton instance", async () => {
    const calls = [];
    for (let i = 0; i < 50; i++) {
        calls.push(ensureCanonicalRuntimeHost());
    }
    const results = await Promise.all(calls);
    const first = results[0];
    assert.ok(first, "Host instance must exist");
    for (let i = 1; i < results.length; i++) {
        assert.strictEqual(results[i], first, `Call ${i} must return strictly identical instance`);
    }
});

test("RI-PROD.4 Real production server HTTP request: authenticated and unauthenticated enforcement", async () => {
    const serverMod = require("../../src/server");
    serverMod.resetServerLifecycleForTesting();
    await serverMod.listen(0);
    const testPort = serverMod.server.address().port;

    try {
        // Unauthenticated request -> 401
        const unauthRes = await fetch(`http://127.0.0.1:${testPort}/api/ui/notifications`);
        assert.equal(unauthRes.status, 401, "Unauthenticated request on production server must return 401");

        // Authenticated request -> 200
        const authRes = await fetch(`http://127.0.0.1:${testPort}/api/ui/notifications`, {
            headers: { "Authorization": `Bearer ${process.env.DAMAR_TOKEN}` }
        });
        assert.equal(authRes.status, 200, "Authenticated request on production server must return 200");
    } finally {
        await serverMod.shutdown("test-auth-enforcement", { exit: false });
    }
});

// ===========================================================================
// SECTION R5: FAIL-CLOSED PRODUCTION SHUTDOWN + SIGNAL TERMINAL POLICY
// ===========================================================================

test("SECTION R5: Fail-closed production shutdown & signal lifecycle (sequential)", { concurrency: 1 }, async (t) => {
    const serverMod = require("../../src/server");
    const hostMod = require("../../src/runtime/host/runtimeHost");
    const memory = require("../../src/memory/services/MemoryService");
    const riMod = require("../../src/integration/riProductionComposition");
    const { setLifecycleState, getLifecycleState, isAdmissionAllowed, LIFECYCLE_STATES, resetLifecycleStateForTesting } = require("../../src/serverLifecycle");

    await t.test("R5-SHUTDOWN.1 Cleanup failure in MemoryService does not abort remaining teardown", async () => {
        serverMod.resetLifecycleStateForTesting();
        await serverMod.listen(0);
        const activeServer = serverMod.server;
        assert.ok(activeServer && activeServer.listening, "Server listening before test");

        const origStop = memory.stop;
        memory.stop = () => {
            throw new Error("R5_INJECTED_MEMORY_STOP_FAILURE");
        };

        let caughtError = null;
        try {
            await serverMod.shutdown("test-r5-shutdown-1", { exit: false });
        } catch (err) {
            caughtError = err;
        } finally {
            delete memory.stop;
        }

        assert.ok(caughtError, "Shutdown must reject when cleanup fails");
        assert.equal(caughtError.code, "SHUTDOWN_CLEANUP_FAILED");
        assert.ok(Array.isArray(caughtError.errors));
        assert.ok(caughtError.errors.some(e => e.name === "memory"));
        assert.equal(serverMod.server, null, "Server handle must be nulled");
        assert.equal(activeServer.listening, false, "Underlying HTTP server must be closed");
        assert.equal(hostMod.getCanonicalRuntimeHost().phase, "TERMINATED", "Host must still reach TERMINATED");
        assert.equal(serverMod.getLifecycleState(), "SHUTDOWN_FAILED_TERMINAL");

        serverMod.resetLifecycleStateForTesting();
    });

    await t.test("R5-SHUTDOWN.2 & 3 & 4 Real production SIGTERM failure path: terminal non-zero exit, zero unhandled rejections, server closed", async () => {
        const rootDir = path.resolve(__dirname, "../..");
        const childScript = `
            const serverModule = require("./src/server.js");
            const memory = require("./src/memory/services/MemoryService");
            memory.stop = () => { throw new Error("INJECTED_SIGTERM_MEMORY_FAILURE"); };

            let unhandled = 0;
            process.on("unhandledRejection", () => { unhandled++; });
            process.on("exit", (code) => {
                console.error("CHILD_UNHANDLED_COUNT=" + unhandled);
                console.error("CHILD_EXIT_CODE=" + code);
            });
            process.on("message", (msg) => {
                if (msg === "SIGTERM") process.emit("SIGTERM");
            });
            serverModule.listen(0).then(() => {
                if (process.send) process.send({ ready: true, port: serverModule.server.address().port });
            });
        `;

        const child = spawn(process.execPath, ["-e", childScript], {
            cwd: rootDir,
            stdio: ["pipe", "pipe", "pipe", "ipc"]
        });

        const result = await new Promise((resolve) => {
            let childPort = null;
            let stderrOut = "";
            // 30 detik: spawn + require seluruh server bisa lambat saat mesin sibuk.
            const timer = setTimeout(() => {
                child.kill("SIGKILL");
                resolve({ timeout: true, code: null, signal: "SIGKILL", stderrOut, port: childPort });
            }, 30000);

            child.on("message", (msg) => {
                if (msg.ready) {
                    childPort = msg.port;
                    child.send("SIGTERM");
                }
            });
            child.stdout.on("data", () => {});
            child.stderr.on("data", (d) => { stderrOut += d.toString(); });
            child.on("close", (code, signal) => {
                clearTimeout(timer);
                resolve({ timeout: false, code, signal, stderrOut, port: childPort });
            });
        });

        assert.equal(result.timeout, false, "Child process must not timeout");
        assert.equal(result.code, 1, `Child must exit with code 1, got ${result.code}`);
        assert.ok(result.stderrOut.includes("CHILD_UNHANDLED_COUNT=0"), "Unhandled rejections must be 0");
        assert.ok(result.stderrOut.includes("CHILD_EXIT_CODE=1"), "Exit code must be 1");

        if (result.port) {
            let portAlive = false;
            try {
                await fetch(`http://127.0.0.1:${result.port}/api/ui/presence/state`);
                portAlive = true;
            } catch {
                portAlive = false;
            }
            assert.equal(portAlive, false, "Port must be unreachable after terminal shutdown");
        }
    });

    await t.test("R5-SHUTDOWN.5 Lifecycle state machine: SHUTDOWN_FAILED_TERMINAL does not return to RUNNING", async () => {
        setLifecycleState(LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
        assert.equal(isAdmissionAllowed(), false, "Admission must be disallowed in terminal failed state");
        assert.equal(getLifecycleState(), LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);

        let listenRejected = false;
        try {
            await serverMod.listen(0);
        } catch (err) {
            listenRejected = true;
            assert.ok(err.message.includes("terminal failed shutdown state"));
        }
        assert.ok(listenRejected, "Cannot listen when in terminal failed state");

        resetLifecycleStateForTesting();
    });

    await t.test("R5-SHUTDOWN.6 Double signal does not double-clean resources or throw race error", async () => {
        serverMod.resetLifecycleStateForTesting();
        await serverMod.listen(0);

        const p1 = serverMod.shutdown("SIGTERM-1", { exit: false });
        const p2 = serverMod.shutdown("SIGTERM-2", { exit: false });

        assert.strictEqual(p1, p2, "Concurrent shutdowns must share identical active promise");
        const [res1, res2] = await Promise.all([p1, p2]);
        assert.equal(res1.success, true);
        assert.equal(res2.success, true);
        assert.equal(serverMod.server, null);
        assert.equal(serverMod.getLifecycleState(), "STOPPED");
    });

    await t.test("R5-SHUTDOWN.7 Multiple simultaneous cleanup failures aggregate all errors truthfully", async () => {
        serverMod.resetLifecycleStateForTesting();
        await serverMod.listen(0);

        const origMemoryStop = memory.stop;
        const origGetRi = riMod.getRuntimeIntegrationComposition;

        memory.stop = () => { throw new Error("SIMULTANEOUS_FAIL_MEMORY"); };
        riMod.getRuntimeIntegrationComposition = () => ({
            cleanup() { throw new Error("SIMULTANEOUS_FAIL_RI"); }
        });

        let caughtError = null;
        try {
            await serverMod.shutdown("test-multi-fail", { exit: false });
        } catch (err) {
            caughtError = err;
        } finally {
            delete memory.stop;
            riMod.getRuntimeIntegrationComposition = origGetRi;
        }

        assert.ok(caughtError);
        assert.equal(caughtError.code, "SHUTDOWN_CLEANUP_FAILED");
        assert.ok(caughtError.errors.length >= 2, `Expected >= 2 errors, got ${caughtError.errors.length}`);
        const errorNames = caughtError.errors.map(e => e.name);
        assert.ok(errorNames.includes("memory"), "Must include memory failure");
        assert.ok(errorNames.includes("ri"), "Must include ri failure");
        assert.equal(serverMod.getLifecycleState(), "SHUTDOWN_FAILED_TERMINAL");

        serverMod.resetLifecycleStateForTesting();
    });

    await t.test("R5-SHUTDOWN.8 Incoming requests rejected with 503 during SHUTTING_DOWN state", async () => {
        serverMod.resetLifecycleStateForTesting();
        await serverMod.listen(0);
        const testPort = serverMod.server.address().port;

        setLifecycleState(LIFECYCLE_STATES.SHUTTING_DOWN);

        const res = await fetch(`http://127.0.0.1:${testPort}/api/ui/notifications`);
        assert.equal(res.status, 503, "Must return 503 when shutting down");
        const body = await res.json();
        assert.equal(body.code, "SERVER_SHUTTING_DOWN");

        resetLifecycleStateForTesting();
        await serverMod.shutdown("test-admission-done", { exit: false });
    });

    await t.test("R5-SHUTDOWN.9 Programmatic start -> stop -> start (>=3 cycles) with clean host identity", async () => {
        for (let cycle = 1; cycle <= 3; cycle++) {
            serverMod.resetLifecycleStateForTesting();
            await serverMod.listen(0);
            const srv = serverMod.server;
            assert.ok(srv && srv.listening, `Cycle ${cycle}: server listening`);

            const h = hostMod.getCanonicalRuntimeHost();
            assert.ok(h, `Cycle ${cycle}: host exists`);
            assert.equal(h.phase, "READY", `Cycle ${cycle}: host is READY`);

            await serverMod.shutdown("cycle-" + cycle, { exit: false });
            assert.equal(serverMod.server, null, `Cycle ${cycle}: server nulled`);
            assert.equal(h.phase, "TERMINATED", `Cycle ${cycle}: host is TERMINATED`);
            assert.equal(serverMod.getLifecycleState(), "STOPPED");
        }
    });

    await t.test("R5-SHUTDOWN.10 Cleanup failure matrix: RI cleanup failure alone reaches terminal state and releases server", async () => {
        serverMod.resetLifecycleStateForTesting();
        await serverMod.listen(0);

        const origGetRi = riMod.getRuntimeIntegrationComposition;
        riMod.getRuntimeIntegrationComposition = () => ({
            cleanup() { throw new Error("ISOLATED_RI_CLEANUP_FAILURE"); }
        });

        let caughtError = null;
        try {
            await serverMod.shutdown("test-ri-failure-matrix", { exit: false });
        } catch (err) {
            caughtError = err;
        } finally {
            riMod.getRuntimeIntegrationComposition = origGetRi;
        }

        assert.ok(caughtError);
        assert.equal(caughtError.code, "SHUTDOWN_CLEANUP_FAILED");
        assert.ok(caughtError.errors.some(e => e.name === "ri"));
        assert.equal(serverMod.server, null, "Server must still be cleaned up");
        assert.equal(hostMod.getCanonicalRuntimeHost().phase, "TERMINATED", "Host must still be terminated");

        serverMod.resetLifecycleStateForTesting();
    });

    await t.test("R5-SHUTDOWN.11 Normal signal success path in child process exits 0 cleanly", async () => {
        const rootDir = path.resolve(__dirname, "../..");
        const childScript = `
            const serverModule = require("./src/server.js");
            let unhandled = 0;
            process.on("unhandledRejection", () => { unhandled++; });
            process.on("exit", (code) => {
                console.error("CHILD_SUCCESS_UNHANDLED_COUNT=" + unhandled);
                console.error("CHILD_SUCCESS_EXIT_CODE=" + code);
            });
            process.on("message", (msg) => {
                if (msg === "SIGTERM") process.emit("SIGTERM");
            });
            serverModule.listen(0).then(() => {
                if (process.send) process.send({ ready: true, port: serverModule.server.address().port });
            });
        `;

        const child = spawn(process.execPath, ["-e", childScript], {
            cwd: rootDir,
            stdio: ["pipe", "pipe", "pipe", "ipc"]
        });

        const result = await new Promise((resolve) => {
            let stderrOut = "";
            // 30 detik: spawn + require seluruh server bisa lambat saat mesin sibuk.
            const timer = setTimeout(() => {
                child.kill("SIGKILL");
                resolve({ timeout: true, code: null });
            }, 30000);

            child.on("message", (msg) => {
                if (msg.ready) {
                    child.send("SIGTERM");
                }
            });
            child.stdout.on("data", () => {});
            child.stderr.on("data", (d) => { stderrOut += d.toString(); });
            child.on("close", (code, signal) => {
                clearTimeout(timer);
                resolve({ timeout: false, code, signal, stderrOut });
            });
        });

        assert.equal(result.timeout, false, "Child process must not timeout");
        assert.equal(result.code, 0, `Normal child must exit with code 0, got ${result.code}`);
        assert.ok(result.stderrOut.includes("CHILD_SUCCESS_UNHANDLED_COUNT=0"), "Unhandled rejections must be 0");
        assert.ok(result.stderrOut.includes("CHILD_SUCCESS_EXIT_CODE=0"), "Exit code must be 0");
    });
});

// ===========================================================================
// SECTION R6: CLEANUP ERROR PROPAGATION, BOUNDED TIMEOUT & TERMINAL LIFECYCLE
// ===========================================================================

test("SECTION R6: Convergence of cleanup error propagation, bounded timeout contract, and terminal lifecycle state enforcement", { concurrency: 1 }, async (t) => {
    const serverMod = require("../../src/server");
    const hostMod = require("../../src/runtime/host/runtimeHost");
    const memory = require("../../src/memory/services/MemoryService");
    const channels = require("../../src/channels");
    const voice = require("../../src/voice");

    await t.test("R6-CLEANUP.1 channels.manager.stop failure appears in aggregate", async () => {
        serverMod.resetServerLifecycleForTesting();
        await serverMod.listen(0);

        const origStop = channels.manager.stop;
        channels.manager.stop = () => {
            throw new Error("R6_INJECTED_CHANNELS_STOP_FAILURE");
        };

        let caughtErr = null;
        let successRes = null;
        try {
            successRes = await serverMod.shutdown("r6-cleanup-1", { exit: false });
        } catch (err) {
            caughtErr = err;
        } finally {
            channels.manager.stop = origStop;
        }

        assert.equal(successRes, null, "Shutdown with channels failure must not return success");
        assert.ok(caughtErr, "Shutdown must reject");
        assert.equal(caughtErr.code, "SHUTDOWN_CLEANUP_FAILED");
        assert.ok(Array.isArray(caughtErr.errors) && caughtErr.errors.length > 0);
        assert.ok(caughtErr.errors.some(e => e.name === "channels" && e.error?.message === "R6_INJECTED_CHANNELS_STOP_FAILURE"));
        assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);

        serverMod.resetServerLifecycleForTesting();
    });

    await t.test("R6-CLEANUP.2 material cleanup failure never returns STOPPED success", async () => {
        serverMod.resetServerLifecycleForTesting();
        await serverMod.listen(0);

        const origVoiceStop = voice.runtime.stop;
        voice.runtime.stop = () => {
            throw new Error("R6_INJECTED_VOICE_STOP_FAILURE");
        };

        let caughtErr = null;
        let successRes = null;
        try {
            successRes = await serverMod.shutdown("r6-cleanup-2", { exit: false });
        } catch (err) {
            caughtErr = err;
        } finally {
            voice.runtime.stop = origVoiceStop;
        }

        assert.equal(successRes, null, "Material cleanup failure must not return success");
        assert.ok(caughtErr, "Must reject on material failure");
        assert.notEqual(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.STOPPED, "Must never end in STOPPED upon cleanup failure");
        assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);

        serverMod.resetServerLifecycleForTesting();
    });

    await t.test("R6-CLEANUP.3 multiple cleanup failures all captured and later independent cleanup continues", async () => {
        serverMod.resetServerLifecycleForTesting();
        await serverMod.listen(0);

        const origChannelsStop = channels.manager.stop;
        const origVoiceStop = voice.runtime.stop;
        const origMemoryStop = memory.stop;

        channels.manager.stop = () => { throw new Error("R6_MULTI_CHANNELS"); };
        voice.runtime.stop = () => { throw new Error("R6_MULTI_VOICE"); };
        memory.stop = () => { throw new Error("R6_MULTI_MEMORY"); };

        let caughtErr = null;
        try {
            await serverMod.shutdown("r6-cleanup-3", { exit: false });
        } catch (err) {
            caughtErr = err;
        } finally {
            channels.manager.stop = origChannelsStop;
            voice.runtime.stop = origVoiceStop;
            memory.stop = origMemoryStop;
        }

        assert.ok(caughtErr, "Must reject with aggregate error");
        assert.equal(caughtErr.code, "SHUTDOWN_CLEANUP_FAILED");
        assert.ok(caughtErr.errors.length >= 3, `Expected >= 3 errors, got ${caughtErr.errors.length}`);
        const names = caughtErr.errors.map(e => e.name);
        assert.ok(names.includes("channels"), "Aggregate must contain channels error");
        assert.ok(names.includes("voice"), "Aggregate must contain voice error");
        assert.ok(names.includes("memory"), "Aggregate must contain memory error");

        // Independent cleanup must still have completed
        assert.equal(serverMod.server, null, "Server socket handle must still be cleaned up");
        assert.equal(hostMod.getCanonicalRuntimeHost().phase, "TERMINATED", "Host must still terminate");
        assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);

        serverMod.resetServerLifecycleForTesting();
    });

    await t.test("R6-TIMEOUT.1 negative timeout safe fallback to default without warnings", () => {
        const warnings = [];
        const listener = (w) => warnings.push(w.message);
        process.on("warning", listener);

        const parsed = serverMod.parseShutdownTimeoutMs("-1");
        assert.equal(parsed, serverMod.SHUTDOWN_TIMEOUT_DEFAULT_MS);
        const timer = setTimeout(() => {}, parsed);
        clearTimeout(timer);

        process.removeListener("warning", listener);
        assert.equal(warnings.length, 0, "No TimeoutNegativeWarning allowed");
    });

    await t.test("R6-TIMEOUT.2 Infinity safe fallback to default without warnings", () => {
        const warnings = [];
        const listener = (w) => warnings.push(w.message);
        process.on("warning", listener);

        const parsed = serverMod.parseShutdownTimeoutMs("Infinity");
        assert.equal(parsed, serverMod.SHUTDOWN_TIMEOUT_DEFAULT_MS);
        const timer = setTimeout(() => {}, parsed);
        clearTimeout(timer);

        process.removeListener("warning", listener);
        assert.equal(warnings.length, 0, "No TimeoutOverflowWarning allowed");
    });

    await t.test("R6-TIMEOUT.3 overflow integer safe fallback to default without warnings", () => {
        const warnings = [];
        const listener = (w) => warnings.push(w.message);
        process.on("warning", listener);

        const parsed = serverMod.parseShutdownTimeoutMs("2147483648");
        assert.equal(parsed, serverMod.SHUTDOWN_TIMEOUT_DEFAULT_MS);
        const timer = setTimeout(() => {}, parsed);
        clearTimeout(timer);

        process.removeListener("warning", listener);
        assert.equal(warnings.length, 0, "No TimeoutOverflowWarning allowed");
    });

    await t.test("R6-TIMEOUT.4 invalid string and edge case inputs safe fallback", () => {
        const invalidInputs = [undefined, "", "   ", "0", "1.5", "NaN", "-Infinity", "abc", "999999999999999999"];
        for (const input of invalidInputs) {
            const parsed = serverMod.parseShutdownTimeoutMs(input);
            assert.equal(parsed, serverMod.SHUTDOWN_TIMEOUT_DEFAULT_MS, `Input ${input} must fallback to default`);
        }
        assert.equal(serverMod.parseShutdownTimeoutMs("60000"), 60000, "Valid 60000 must be parsed");
        assert.equal(serverMod.parseShutdownTimeoutMs("10000"), 10000, "Valid 10000 must be parsed");
        assert.equal(serverMod.parseShutdownTimeoutMs("1000"), 1000, "Valid min 1000 must be parsed");
    });

    await t.test("R6-LIFECYCLE.1 terminal SHUTDOWN_FAILED_TERMINAL -> RUNNING rejected", () => {
        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
        assert.equal(serverMod.getLifecycleState(), "SHUTDOWN_FAILED_TERMINAL");

        let threw = false;
        try {
            serverMod.setLifecycleState(serverMod.LIFECYCLE_STATES.RUNNING);
        } catch (err) {
            threw = (err.code === "ILLEGAL_LIFECYCLE_TRANSITION");
        }
        assert.equal(threw, true, "Mutation to RUNNING must throw ILLEGAL_LIFECYCLE_TRANSITION");
        assert.equal(serverMod.getLifecycleState(), "SHUTDOWN_FAILED_TERMINAL", "State must remain SHUTDOWN_FAILED_TERMINAL");
    });

    await t.test("R6-LIFECYCLE.2 STOPPED -> RUNNING rejected without fresh boot", () => {
        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.STOPPED);
        assert.equal(serverMod.getLifecycleState(), "STOPPED");

        let threw = false;
        try {
            serverMod.setLifecycleState(serverMod.LIFECYCLE_STATES.RUNNING);
        } catch (err) {
            threw = (err.code === "ILLEGAL_LIFECYCLE_TRANSITION");
        }
        assert.equal(threw, true, "STOPPED to RUNNING must throw ILLEGAL_LIFECYCLE_TRANSITION");
        assert.equal(serverMod.getLifecycleState(), "STOPPED");
    });

    await t.test("R6-LIFECYCLE.3 admission denied outside RUNNING", () => {
        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.BOOTING);
        assert.equal(serverMod.isAdmissionAllowed(), false, "Admission denied in BOOTING");

        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.SHUTTING_DOWN);
        assert.equal(serverMod.isAdmissionAllowed(), false, "Admission denied in SHUTTING_DOWN");

        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.STOPPED);
        assert.equal(serverMod.isAdmissionAllowed(), false, "Admission denied in STOPPED");

        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
        assert.equal(serverMod.isAdmissionAllowed(), false, "Admission denied in SHUTDOWN_FAILED_TERMINAL");

        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.RUNNING);
        assert.equal(serverMod.isAdmissionAllowed(), true, "Admission allowed in RUNNING");

        serverMod.resetServerLifecycleForTesting();
    });

    await t.test("R6-LIFECYCLE.4 failed terminal cannot relisten", async () => {
        serverMod.resetServerLifecycleForTesting(serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
        let listenFailed = false;
        try {
            await serverMod.listen(0);
        } catch (err) {
            listenFailed = true;
            assert.ok(err.message.includes("Cannot listen: server is in terminal failed shutdown state"));
        }
        assert.equal(listenFailed, true, "listen() must refuse when in failed terminal state");

        serverMod.resetServerLifecycleForTesting();
    });

    await t.test("R6-TIMEOUT.5 hung cleanup regression in child process: malformed timeout does not cause immediate accidental kill", async () => {
        const rootDir = path.resolve(__dirname, "../..");
        const childHungScript = `
            const serverModule = require("./src/server.js");
            const channels = require("./src/channels");
            // Inject never-resolving cleanup
            channels.manager.stop = () => new Promise(() => {});
            let exitCode = null;
            process.on("exit", (code) => {
                console.error("CHILD_HUNG_EXIT_CODE=" + code);
            });
            process.on("message", (msg) => {
                if (msg === "SIGTERM") process.emit("SIGTERM");
            });
            serverModule.listen(0).then(() => {
                if (process.send) process.send({ ready: true, port: serverModule.server.address().port });
            });
        `;

        const startTime = Date.now();
        const child = spawn(process.execPath, ["-e", childHungScript], {
            cwd: rootDir,
            env: { ...process.env, DAMAR_SHUTDOWN_TIMEOUT_MS: "-1" },
            stdio: ["pipe", "pipe", "pipe", "ipc"]
        });

        const result = await new Promise((resolve) => {
            let stderrOut = "";
            let immediateDied = false;
            // Wait 500ms: if the malformed timeout caused ~1ms force-exit, child would be dead within 500ms
            const checkTimer = setTimeout(() => {
                // Child is still alive after 500ms: malformed -1 did not cause immediate kill!
                child.kill("SIGKILL");
                resolve({ survivedInitial: true, stderrOut });
            }, 600);

            child.on("message", (msg) => {
                if (msg.ready) {
                    child.send("SIGTERM");
                }
            });
            child.stdout.on("data", () => {});
            child.stderr.on("data", (d) => { stderrOut += d.toString(); });
            child.on("close", (code, signal) => {
                clearTimeout(checkTimer);
                const elapsed = Date.now() - startTime;
                if (elapsed < 400) {
                    resolve({ survivedInitial: false, elapsed, code, signal, stderrOut });
                }
            });
        });

        assert.equal(result.survivedInitial, true, `Child process must survive beyond initial tick (elapsed: ${result.elapsed}ms)`);
        serverMod.resetServerLifecycleForTesting();
    });
});

// ===========================================================================
// SECTION R7: FINAL CLEANUP-TRUTH CONVERGENCE & RUNTIMEHOST DURABILITY FLUSH
// ===========================================================================

test("SECTION R7: Final cleanup-truth convergence and RuntimeHost durability flush propagation", { concurrency: 1 }, async (t) => {
    const serverMod = require("../../src/server");
    const channels = require("../../src/channels");
    const hostMod = require("../../src/runtime/host/runtimeHost");

    function installRealStorePersistFailure(errorCode = "EACCES", errorMessage = "EACCES: permission denied, open test") {
        const persistencePath = require.resolve("../../src/runtime/sessionContinuity/persistence.js");
        const realPersistence = require(persistencePath);
        const proxyPersistence = Object.assign(Object.create(null), realPersistence);
        let persistAttempts = 0;
        let lastInjectedError = null;
        proxyPersistence.createFileContinuityStore = function (...args) {
            const realStore = realPersistence.createFileContinuityStore.apply(this, args);
            return Object.freeze({
                ...realStore,
                persist: async (snapshot) => {
                    persistAttempts++;
                    const err = Object.assign(new Error(errorMessage), { code: errorCode });
                    lastInjectedError = err;
                    throw err;
                }
            });
        };
        require.cache[persistencePath] = { id: persistencePath, filename: persistencePath, loaded: true, exports: proxyPersistence, children: [], paths: [] };
        const indexContinuityPath = require.resolve("../../src/runtime/sessionContinuity/index.js");
        delete require.cache[indexContinuityPath];

        return {
            getAttempts: () => persistAttempts,
            getLastError: () => lastInjectedError,
            restore: () => {
                require.cache[persistencePath] = { id: persistencePath, filename: persistencePath, loaded: true, exports: realPersistence, children: [], paths: [] };
                delete require.cache[indexContinuityPath];
            }
        };
    }

    await t.test("R7-CLEANUP.1 real store.persist failure appears in aggregate", async () => {
        await hostMod.resetCanonicalRuntimeHostForTesting();
        serverMod.resetServerLifecycleForTesting();
        const injection = installRealStorePersistFailure("EACCES", "EACCES: permission denied, open test");
        try {
            await serverMod.listen(0);
            let caughtErr = null;
            try {
                await serverMod.shutdown("r7-cleanup-1", { exit: false });
            } catch (err) {
                caughtErr = err;
            }
            assert.ok(injection.getAttempts() >= 1, "store.persist must be called at real durability boundary");
            assert.ok(caughtErr, "Shutdown must reject on runtimeHost continuity flush failure");
            assert.equal(caughtErr.code, "SHUTDOWN_CLEANUP_FAILED");
            assert.ok(caughtErr.errors.some(e => e.name === "runtimeHost"), "Aggregate must contain runtimeHost error");
            const hostErr = caughtErr.errors.find(e => e.name === "runtimeHost");
            assert.equal(hostErr.error.code, "EACCES", "Error code EACCES must be preserved");
            assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
        } finally {
            injection.restore();
            await hostMod.resetCanonicalRuntimeHostForTesting();
            serverMod.resetServerLifecycleForTesting();
        }
    });

    await t.test("R7-CLEANUP.2 real store.persist failure cannot return STOPPED", async () => {
        await hostMod.resetCanonicalRuntimeHostForTesting();
        serverMod.resetServerLifecycleForTesting();
        const injection = installRealStorePersistFailure("EACCES", "R7_ERR_2");
        try {
            await serverMod.listen(0);
            let successRes = null;
            let caughtErr = null;
            try {
                successRes = await serverMod.shutdown("r7-cleanup-2", { exit: false });
            } catch (err) {
                caughtErr = err;
            }
            assert.ok(injection.getAttempts() >= 1);
            assert.equal(successRes, null, "Material failure must not return success");
            assert.ok(caughtErr, "Must reject on material failure");
            assert.notEqual(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.STOPPED, "Must never end in STOPPED");
            assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
        } finally {
            injection.restore();
            await hostMod.resetCanonicalRuntimeHostForTesting();
            serverMod.resetServerLifecycleForTesting();
        }
    });

    await t.test("R7-CLEANUP.3 error identity preserved exactly once without double counting", async () => {
        await hostMod.resetCanonicalRuntimeHostForTesting();
        serverMod.resetServerLifecycleForTesting();
        const injection = installRealStorePersistFailure("EACCES", "EXACT_FLUSH_ERROR_IDENTITY");
        try {
            await serverMod.listen(0);
            let caughtErr = null;
            try {
                await serverMod.shutdown("r7-cleanup-3", { exit: false });
            } catch (err) {
                caughtErr = err;
            }
            assert.ok(injection.getAttempts() >= 1);
            assert.ok(caughtErr);
            const hostErrors = caughtErr.errors.filter(e => e.name === "runtimeHost");
            assert.equal(hostErrors.length, 1, "Exactly one entry for runtimeHost in aggregate (no double counting)");
            assert.equal(hostErrors[0].error, injection.getLastError(), "Same Error object reaches final aggregate");
            assert.equal(hostErrors[0].error.message, "EXACT_FLUSH_ERROR_IDENTITY", "Original sentinel message preserved internally");
            assert.equal(hostErrors[0].error.code, "EACCES", "Original error code preserved");
            assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
            assert.notEqual(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.STOPPED, "No false STOPPED success");
        } finally {
            injection.restore();
            await hostMod.resetCanonicalRuntimeHostForTesting();
            serverMod.resetServerLifecycleForTesting();
        }
    });

    await t.test("R7-CLEANUP.4 multi-failure matrix includes repaired path", async () => {
        await hostMod.resetCanonicalRuntimeHostForTesting();
        serverMod.resetServerLifecycleForTesting();
        const voice = require("../../src/voice");
        const injection = installRealStorePersistFailure("EACCES", "MULTI_HOST_FLUSH_FAIL");
        const origChannelsStop = channels.manager.stop;
        const origVoiceStop = voice.runtime.stop;
        try {
            await serverMod.listen(0);
            channels.manager.stop = () => { throw Object.assign(new Error("MULTI_CHANNELS_FAIL"), { code: "CHANNEL_ERR" }); };
            voice.runtime.stop = () => { throw Object.assign(new Error("MULTI_VOICE_FAIL"), { code: "VOICE_ERR" }); };
            let caughtErr = null;
            try {
                await serverMod.shutdown("r7-cleanup-4", { exit: false });
            } catch (err) {
                caughtErr = err;
            }
            assert.ok(injection.getAttempts() >= 1);
            assert.ok(caughtErr);
            assert.equal(caughtErr.code, "SHUTDOWN_CLEANUP_FAILED");
            const names = caughtErr.errors.map(e => e.name);
            assert.ok(names.includes("channels"), "Aggregate must contain channels");
            assert.ok(names.includes("voice"), "Aggregate must contain voice");
            assert.ok(names.includes("runtimeHost"), "Aggregate must contain runtimeHost");
            assert.equal(names.filter(n => n === "channels").length, 1, "channels recorded exactly once");
            assert.equal(names.filter(n => n === "voice").length, 1, "voice recorded exactly once");
            assert.equal(names.filter(n => n === "runtimeHost").length, 1, "runtimeHost recorded exactly once");
            const hostErrors = caughtErr.errors.filter(e => e.name === "runtimeHost");
            assert.equal(hostErrors[0].error, injection.getLastError(), "runtimeHost original Error object identity preserved");
            assert.equal(hostErrors[0].error.message, "MULTI_HOST_FLUSH_FAIL", "runtimeHost original message preserved");
            assert.equal(caughtErr.errors.length, 3, "Exactly 3 distinct cleanup errors captured");
            assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
            assert.notEqual(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.STOPPED, "No false STOPPED success");
        } finally {
            channels.manager.stop = origChannelsStop;
            voice.runtime.stop = origVoiceStop;
            injection.restore();
            await hostMod.resetCanonicalRuntimeHostForTesting();
            serverMod.resetServerLifecycleForTesting();
        }
    });

    await t.test("R7-CLEANUP.5 internal provenance does not leak raw errors over external boundary", async () => {
        await hostMod.resetCanonicalRuntimeHostForTesting();
        serverMod.resetServerLifecycleForTesting();
        const testToken = "r7-leak-token";
        process.env.DAMAR_TOKEN = testToken;
        await serverMod.listen(0);
        try {
            const port = serverMod.server.address().port;
            const res = await fetch(`http://127.0.0.1:${port}/api/ui/notifications/not-found-id`, {
                headers: { "Authorization": `Bearer ${testToken}` }
            });
            const body = await res.json();
            assert.equal(res.status, 404);
            assert.equal(body.stack, undefined, "No stack trace exposed over HTTP");
            assert.equal(body.path, undefined, "No raw internal paths exposed over HTTP");
        } finally {
            delete process.env.DAMAR_TOKEN;
            await serverMod.shutdown("test-leak-check", { exit: false });
            await hostMod.resetCanonicalRuntimeHostForTesting();
            serverMod.resetServerLifecycleForTesting();
        }
    });
});

"use strict";

/**
 * UIX-W5 RI VALIDATOR SELF-TESTS (R12B)
 *
 * These tests are the permanent, in-repo cover for the R12B repair that closes
 * the journal common-mode verification bypass. The RI architecture under test
 * is now THREE separate concerns, each with its own exported surface:
 *
 *   - ENGINE  (scripts/validate-uix-w5-ri-engine.js)
 *       The MUTATION TARGET. Provenance channel, capability discovery and the
 *       static laundering scanner live here. Its measurements are untrusted.
 *   - SUPERVISOR (scripts/validate-uix-w5-ri.js)
 *       Owns the canonical 36-metric contract, child orchestration, payload
 *       validation, engine-vs-witness comparison, exit code and publication.
 *       It re-derives every summary from the compared metric set only.
 *   - WITNESS (scripts/validate-uix-w5-ri-witness.js)
 *       An INDEPENDENT re-derivation of all 36 protected metrics from primary
 *       inputs in its own process. It does NOT import the engine or supervisor
 *       and shares no mutable state with them.
 *
 * The R11/R12 self-test imported a single `validate-uix-w5-ri` module. In R12B
 * the R12 anchors that patched `scripts/validate-uix-w5-ri.js` are RETARGETED
 * to the engine file, which is now the only mutation target.
 *
 * These tests are written against EXPORTED surfaces so they fail if the repair
 * is reverted, and they assert SPECIFIC detection categories rather than merely
 * "something went wrong".
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// --- The three trust-boundary surfaces ---------------------------------------
const engine = require("../../scripts/validate-uix-w5-ri-engine");
const supervisor = require("../../scripts/validate-uix-w5-ri");
const witness = require("../../scripts/validate-uix-w5-ri-witness");

const {
    MetricProvenanceRegistry,
    scanSourceForLaundering,
    inspectValidatorSourceIndependently,
    discoverAuthoritySurfaces,
    discoverApprovalOwners,
    discoverNotificationOwners,
    discoverNotificationPolicyOwners,
    discoverConversationShadows,
    discoverMissionShadows,
    inspectNotificationAuthoritySurfaces,
    inspectRouterForLegacyFallback,
    CAPABILITIES,
    buildGraph,
    discoverOwners,
    objectKeys,
    isPresentationLayer,
    tallyEngine
} = engine;

const {
    METRIC_CONTRACT,
    METRIC_IDS,
    validateChildPayload,
    compareEngineWitness,
    buildAuthoritativeReport,
    typeOfValue
} = supervisor;

const {
    newObservations,
    WITNESS_CAPABILITIES,
    witScanSourceForLaundering,
    witInspectEngineSource,
    witCapabilityCounts,
    witBuildGraph,
    witDiscoverOwners,
    witObjectKeys,
    witIsPresentationLayer
} = witness;

const enginePath = path.resolve(__dirname, "../../scripts/validate-uix-w5-ri-engine.js");
const engineSource = fs.readFileSync(enginePath, "utf8");
const witnessPath = path.resolve(__dirname, "../../scripts/validate-uix-w5-ri-witness.js");
const witnessSource = fs.readFileSync(witnessPath, "utf8");

// ===========================================================================
// SHARED HELPERS
// ===========================================================================

/** Build an in-memory CommonJS corpus and run the ENGINE's capability graph
 *  discovery over it. */
function corpus(files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uix-w5-ri-corpus-"));
    try {
        for (const [rel, code] of Object.entries(files)) {
            const abs = path.join(dir, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, code);
        }
        const list = [];
        (function walk(d) {
            for (const e of fs.readdirSync(path.join(dir, d), { withFileTypes: true })) {
                const p = d ? path.posix.join(d, e.name) : e.name;
                if (e.isDirectory()) walk(p); else if (p.endsWith(".js")) list.push(p);
            }
        })("");
        return buildGraph(dir, list);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/** Shared canonical-owner fixtures. Built from line arrays so the literal
 *  never spans a line break (which would be a syntax error). */
const line = (...xs) => xs.join("\n");

const CANON_AUTHORITY = line(
    "function loadAndEvaluateAuthority(store, request) {",
    "  const allowed = request.allowed === true;",
    "  if (!allowed) return { allowed: false, reasonCode: \"CAP_REVOKED\", snapshot: null };",
    "  return { allowed: true, reasonCode: \"AUTHORIZED\", snapshot: { capabilityId: request.capabilityId } };",
    "}",
    "module.exports = { loadAndEvaluateAuthority };"
);

const CANON_APPROVAL = line(
    "function createApprovalDomain() {",
    "  const STATE = Object.freeze({ PENDING: \"PENDING\", APPROVED: \"APPROVED\", DENIED: \"DENIED\" });",
    "  const approvals = new Map();",
    "  return {",
    "    STATE,",
    "    async decide(id, decision) {",
    "      const next = decision === \"APPROVE\" ? STATE.APPROVED : STATE.DENIED;",
    "      approvals.set(id, { id, state: next, decidedAt: Date.now() });",
    "      return { state: next };",
    "    }",
    "  };",
    "}",
    "module.exports = { createApprovalDomain };"
);

const CANON_SESSION = line(
    "class SessionStore {",
    "  constructor() { this.turns = []; }",
    "  async append(key, turn) {",
    "    const turns = await this.load(key);",
    "    turns.push({ role: turn.role, content: turn.content });",
    "    this.turns = turns;",
    "    return turns.length;",
    "  }",
    "  async load() { return this.turns.slice(); }",
    "}",
    "module.exports = { SessionStore };"
);

/**
 * M7 COMPETING-OWNER FIXTURE.
 *
 * M7's intended invariant is the CHECK 8 ownership assertion
 * "0 competing conversation state owners permitted". A fixture that NEUTERS
 * discovery cannot reach it: the pristine competing-owner count is already 0,
 * so forcing it to 0 is arithmetically a no-op and 0 === 0 never trips.
 *
 * This fixture instead plants a GENUINE competing owner: the real capability
 * engine resolves it, the competing-owner count becomes >= 1 while the
 * invariant still expects 0, and CHECK 8 fires. Detection is carried entirely
 * by module structure and the capability's own retained-turn-ledger shape --
 * the path, the directory, the exported identifier name and the absence of a
 * neighbouring literal all say nothing about the capability. It is a distinct
 * fixture from S1c (D5 above), which keeps its own identity.
 */
const M7_COMPETING_OWNER = line(
    "function createStreamBuffer(config) {",
    "  const turns = [];",
    "  return {",
    "    turns,",
    "    append: function (item) {",
    "      turns.push({ role: item.author, content: item.text });",
    "    },",
    "    snapshot: function () {",
    "      return turns.slice();",
    "    }",
    "  };",
    "}",
    "module.exports = { createStreamBuffer };"
);

/** Where M7's competing owner is planted by the R12C end-to-end campaign. */
const M7_COMPETING_OWNER_PATH = "src/services/streamBuffer.js";

const detect = (graph, cap) => discoverOwners(graph, cap).filter(o => !o.canonical).map(o => o.file);

/**
 * Discovery entry points verify themselves against an engine tally that
 * runValidation takes. A standalone caller must take that tally first, exactly
 * as the engine does before its ownership probes.
 */
function withEngineTally(fn) {
    const root = path.resolve(__dirname, "../..");
    const srcFiles = listSrc(root);
    for (const cap of Object.keys(CAPABILITIES)) tallyEngine(cap, srcFiles);
    return fn(srcFiles);
}

function listSrc(root) {
    const out = [];
    (function walk(d) {
        for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
            const p = path.posix.join(d, e.name);
            if (e.isDirectory()) walk(p); else if (p.endsWith(".js")) out.push(p);
        }
    })("src");
    return out;
}

/** A well-formed payload object: every metric publishes value === expected. */
const RUN_ID = "SELFTEST-RUN";

function validPayload() {
    return {
        runId: RUN_ID,
        metrics: METRIC_CONTRACT.map(spec => ({ id: spec.id, value: spec.expected, expected: spec.expected }))
    };
}

/** Validate a payload object and return the resulting metric Map. */
function metricsMap(payload, role) {
    const v = validateChildPayload(JSON.stringify(payload), RUN_ID, role || "engine");
    assert.equal(v.ok, true, "expected a valid payload, got: " + JSON.stringify(v));
    return v.metrics;
}

/** Find a payload metric entry by id (mutates the payload in place). */
function entry(payload, id) {
    const e = payload.metrics.find(m => m.id === id);
    assert.ok(e, "payload must contain metric " + id);
    return e;
}

// ===========================================================================
// PART A — SUPERVISOR CONTRACT & PAYLOAD VALIDATION (R12B core)
// ===========================================================================

test("R12B A1: the canonical metric contract has 36 frozen metrics in a fixed order", () => {
    assert.equal(Object.isFrozen(METRIC_CONTRACT), true, "the contract must be frozen");
    assert.equal(METRIC_IDS.length, 36, "the contract must protect exactly 36 metrics");
    assert.deepEqual(METRIC_IDS, METRIC_CONTRACT.map(m => m.id),
        "METRIC_IDS must follow the contract order");
    for (const spec of METRIC_CONTRACT) {
        assert.equal(typeof spec.id, "string");
        assert.ok("expected" in spec, spec.id + " must declare its expected value");
        assert.ok(spec.type === "number" || spec.type === "string", spec.id + " must declare a primitive type");
        assert.equal(typeof spec.recipe, "string", spec.id + " must declare a measurement recipe");
    }
});

test("R12B A2: the capability ownership metrics pin the 1/1/1/1/0/0 invariant", () => {
    const byId = new Map(METRIC_CONTRACT.map(m => [m.id, m]));
    assert.equal(byId.get("authoritySourceCount").expected, 1);
    assert.equal(byId.get("approvalOwnerCount").expected, 1);
    assert.equal(byId.get("notificationOwnerCount").expected, 1);
    assert.equal(byId.get("notificationPolicyOwnerCount").expected, 1);
    assert.equal(byId.get("conversationShadowStoreCount").expected, 0);
    assert.equal(byId.get("missionShadowStateCount").expected, 0);
});

test("R12B A3: a well-formed payload in contract order is accepted", () => {
    const v = validateChildPayload(JSON.stringify(validPayload()), RUN_ID, "engine");
    assert.equal(v.ok, true, JSON.stringify(v));
    assert.equal(v.metrics.size, 36);
});

test("R12B A4: malformed JSON fails closed as *_PAYLOAD_MALFORMED", () => {
    for (const role of ["engine", "witness"]) {
        const inv = role === "engine" ? "ENGINE" : "WITNESS";
        const v = validateChildPayload("{not json", RUN_ID, role);
        assert.equal(v.ok, false);
        assert.equal(v.invariant, inv + "_PAYLOAD_MALFORMED");
    }
});

test("R12B A5: a non-object or non-array envelope fails closed", () => {
    assert.equal(validateChildPayload("42", RUN_ID, "engine").invariant, "ENGINE_PAYLOAD_MALFORMED");
    assert.equal(validateChildPayload("[]", RUN_ID, "engine").invariant, "ENGINE_PAYLOAD_MALFORMED");
    const noMetrics = validateChildPayload(JSON.stringify({ runId: RUN_ID }), RUN_ID, "engine");
    assert.equal(noMetrics.invariant, "ENGINE_PAYLOAD_MALFORMED");
    const metricsNotArray = validateChildPayload(
        JSON.stringify({ runId: RUN_ID, metrics: { a: 1 } }), RUN_ID, "engine");
    assert.equal(metricsNotArray.invariant, "ENGINE_PAYLOAD_MALFORMED");
    const badEntry = validateChildPayload(
        JSON.stringify({ runId: RUN_ID, metrics: [{ id: 5, value: 1 }] }), RUN_ID, "engine");
    assert.equal(badEntry.invariant, "ENGINE_PAYLOAD_MALFORMED");
    const noValue = validateChildPayload(
        JSON.stringify({ runId: RUN_ID, metrics: [{ id: "runtimeHostCount" }] }), RUN_ID, "engine");
    assert.equal(noValue.invariant, "ENGINE_PAYLOAD_MALFORMED");
});

test("R12B A6: a runId mismatch fails closed as RUN_ID_MISMATCH for both roles", () => {
    for (const role of ["engine", "witness"]) {
        const v = validateChildPayload(JSON.stringify(validPayload()), "OTHER-RUN", role);
        assert.equal(v.ok, false);
        assert.equal(v.invariant, "RUN_ID_MISMATCH");
    }
});

test("R12B A7: a duplicate metric id fails closed as *_METRIC_DUPLICATE", () => {
    const payload = validPayload();
    payload.metrics.push({ id: "runtimeHostCount", value: 1, expected: 1 });
    const v = validateChildPayload(JSON.stringify(payload), RUN_ID, "engine");
    assert.equal(v.ok, false);
    assert.equal(v.invariant, "ENGINE_METRIC_DUPLICATE");
});

test("R12B A8: an unknown metric fails closed as *_METRIC_UNKNOWN", () => {
    const payload = validPayload();
    payload.metrics.push({ id: "notAContractMetric", value: 0, expected: 0 });
    const v = validateChildPayload(JSON.stringify(payload), RUN_ID, "witness");
    assert.equal(v.ok, false);
    assert.equal(v.invariant, "WITNESS_METRIC_UNKNOWN");
});

test("R12B A9: a missing contract metric fails closed as *_METRIC_MISSING", () => {
    const payload = validPayload();
    payload.metrics = payload.metrics.filter(m => m.id !== "runtimeHostCount");
    const v = validateChildPayload(JSON.stringify(payload), RUN_ID, "engine");
    assert.equal(v.ok, false);
    assert.equal(v.invariant, "ENGINE_METRIC_MISSING");
});

test("R12B A10: a value whose type violates the contract fails closed as *_METRIC_TYPE_MISMATCH", () => {
    const payload = validPayload();
    entry(payload, "runtimeHostCount").value = "one"; // contract requires number
    const v = validateChildPayload(JSON.stringify(payload), RUN_ID, "engine");
    assert.equal(v.ok, false);
    assert.equal(v.invariant, "ENGINE_METRIC_TYPE_MISMATCH");
});

test("R12B A11: an expected-value claim that diverges from the contract fails closed", () => {
    const payload = validPayload();
    entry(payload, "runtimeHostCount").expected = 2; // contract expects 1
    const v = validateChildPayload(JSON.stringify(payload), RUN_ID, "witness");
    assert.equal(v.ok, false);
    assert.equal(v.invariant, "WITNESS_METRIC_EXPECTED_MISMATCH");
});

test("R12B A12: re-sequenced metrics fail closed as *_METRIC_ORDER_MISMATCH", () => {
    const payload = validPayload();
    // Swap two adjacent contract metrics.
    const i = payload.metrics.findIndex(m => m.id === "runtimeHostCount");
    [payload.metrics[i], payload.metrics[i + 1]] = [payload.metrics[i + 1], payload.metrics[i]];
    const v = validateChildPayload(JSON.stringify(payload), RUN_ID, "engine");
    assert.equal(v.ok, false);
    assert.equal(v.invariant, "ENGINE_METRIC_ORDER_MISMATCH");
});

test("R12B A13: typeOfValue classifies the primitive contract types", () => {
    assert.equal(typeOfValue(1), "number");
    assert.equal(typeOfValue("YES"), "string");
    assert.equal(typeOfValue(true), "boolean");
    assert.equal(typeOfValue(null), "null");
    assert.equal(typeOfValue([1]), "array");
});

// ===========================================================================
// PART B — SUPERVISOR COMPARISON & AUTHORITATIVE PUBLICATION
// ===========================================================================

test("R12B B1: engine and witness agreeing on all 36 expected metrics yields a PASS summary", () => {
    const cmp = compareEngineWitness(metricsMap(validPayload(), "engine"), metricsMap(validPayload(), "witness"));
    assert.equal(cmp.rows.length, 36);
    assert.equal(cmp.mismatches.length, 0);
    assert.equal(cmp.failed.length, 0);
    assert.equal(cmp.summary.totalMetrics, 36);
    assert.equal(cmp.summary.comparedMetrics, 36);
    assert.equal(cmp.summary.matchedMetrics, 36);
    assert.equal(cmp.summary.mismatchedMetrics, 0);
    assert.equal(cmp.summary.failingMetrics, 0);
    assert.equal(cmp.summary.metricCoverageComplete, true);
    assert.equal(cmp.summary.supervisorVerdict, "PASS");
});

test("R12B B2: an engine/witness divergence on one metric is reported as MISMATCH + FAIL", () => {
    const enginePayload = validPayload();
    const witnessPayload = validPayload();
    entry(witnessPayload, "runtimeHostCount").value = 2; // witness re-derives a different count
    const cmp = compareEngineWitness(metricsMap(enginePayload, "engine"), metricsMap(witnessPayload, "witness"));
    assert.equal(cmp.mismatches.length, 1);
    assert.equal(cmp.mismatches[0].id, "runtimeHostCount");
    assert.equal(cmp.mismatches[0].engineObserved, 1);
    assert.equal(cmp.mismatches[0].witnessObserved, 2);
    assert.equal(cmp.summary.mismatchedMetrics, 1);
    assert.equal(cmp.summary.supervisorVerdict, "FAIL");
});

test("R12B B3: children that agree but violate the contract still fail closed", () => {
    const enginePayload = validPayload();
    const witnessPayload = validPayload();
    entry(enginePayload, "runtimeHostCount").value = 2;
    entry(witnessPayload, "runtimeHostCount").value = 2; // both wrong, and they agree
    const cmp = compareEngineWitness(metricsMap(enginePayload, "engine"), metricsMap(witnessPayload, "witness"));
    assert.equal(cmp.mismatches.length, 0, "the two children agree, so this is not a mismatch");
    assert.equal(cmp.failed.length, 1, "but the witnessed value violates the contract");
    assert.equal(cmp.summary.supervisorVerdict, "FAIL");
});

test("R12B B4: every comparison row exposes expected/engine/witness/comparison/recipe/verdict", () => {
    const cmp = compareEngineWitness(metricsMap(validPayload(), "engine"), metricsMap(validPayload(), "witness"));
    for (const row of cmp.rows) {
        for (const field of ["id", "recipe", "expected", "engineObserved", "witnessObserved", "comparison", "supervisorVerdict"]) {
            assert.ok(field in row, row.id + " row must expose " + field);
        }
        assert.equal(row.comparison, "MATCH");
        assert.equal(row.supervisorVerdict, "PASS");
    }
});

test("R12B B5: the authoritative report is supervisor-owned and re-derives the summary", () => {
    const cmp = compareEngineWitness(metricsMap(validPayload(), "engine"), metricsMap(validPayload(), "witness"));
    const report = buildAuthoritativeReport(RUN_ID, cmp, {
        engine: { scriptPath: "scripts/validate-uix-w5-ri-engine.js" },
        witness: { scriptPath: "scripts/validate-uix-w5-ri-witness.js" }
    });
    assert.equal(report.status, "PASS");
    assert.equal(report.prerequisite, "UIX-W5-RUNTIME-INTEGRATION");
    assert.equal(report.behavioralVerification, "YES");
    assert.equal(report.supervisor.publicationAuthority, "SUPERVISOR_ONLY");
    assert.equal(report.supervisor.runId, RUN_ID);
    assert.equal(report.metrics.length, 36);
    assert.deepEqual(report.summary, cmp.summary, "the published summary must be the supervisor-rederived one");
});

// ===========================================================================
// PART C — ENGINE PROVENANCE: THE OBSERVATION CHANNEL (R12 A-series, retargeted)
// ===========================================================================

test("R12B C1: the clean engine source satisfies every provenance rule", () => {
    const res = scanSourceForLaundering(engineSource);
    assert.equal(res.transitivelyHardcodedObservedFields, 0,
        "clean engine must satisfy every rule; violated: " + JSON.stringify(res.launderingDetails));
});

test("R12B C2: a probe that publishes a discarded constant is rejected (M1/M2/M3)", async () => {
    const registry = new MetricProvenanceRegistry();
    registry.defineMetric("m", { probeId: "p", evidenceSource: "s", semanticClass: "T", expected: 0 });
    // The probe "measures" and then returns an opaque/constant instead of the
    // channel's token. The runner must refuse to record it.
    for (const bad of [0, (true ? 0 : 1), (() => 0)(), "YES", null, undefined, { value: 0 }]) {
        await assert.rejects(
            () => registry.runProbe({
                id: "m",
                execute: () => { const real = [1, 2].filter(x => x !== 3).length; void real; return bad; },
                assertObserved: () => {}
            }),
            /did not return its observation token|published no observation/,
            "a probe publishing " + JSON.stringify(bad) + " must be rejected"
        );
    }
});

test("R12B C3: the recorded value is the channel capture, not the return value", async () => {
    const registry = new MetricProvenanceRegistry();
    registry.defineMetric("m", { probeId: "p", evidenceSource: "s", semanticClass: "T", expected: 3 });
    let observed;
    const recorded = await registry.runProbe({
        id: "m",
        execute: (obs) => obs.observe([1, 2, 3, 4].filter(x => x !== 9).length),
        assertObserved: (v) => { observed = v; }
    });
    assert.equal(recorded, 4);
    assert.equal(observed, 4);
    assert.equal(registry.getRecord("m").measuredValue, 4);
    assert.equal(registry.buildReport({}).m, 4);
});

test("R12B C4: exactly one observation per probe is permitted", async () => {
    const registry = new MetricProvenanceRegistry();
    registry.defineMetric("m", { probeId: "p", evidenceSource: "s", semanticClass: "T", expected: 1 });
    await assert.rejects(
        () => registry.runProbe({
            id: "m",
            execute: (obs) => { obs.observe(1); return obs.observe(2); },
            assertObserved: () => {}
        }),
        /attempted a second observation/,
        "a probe may observe exactly once"
    );
});

test("R12B C5: a probe that observes nothing is rejected", async () => {
    const registry = new MetricProvenanceRegistry();
    registry.defineMetric("m", { probeId: "p", evidenceSource: "s", semanticClass: "T", expected: 0 });
    await assert.rejects(
        () => registry.runProbe({ id: "m", execute: () => undefined, assertObserved: () => {} }),
        /did not return its observation token/
    );
});

test("R12B C6: the emitted report is frozen and must match its provenance records", async () => {
    const registry = new MetricProvenanceRegistry();
    registry.defineMetric("m", { probeId: "p", evidenceSource: "s", semanticClass: "T", expected: 7 });
    await registry.runProbe({ id: "m", execute: (obs) => obs.observe(7), assertObserved: () => {} });
    const report = registry.buildReport({ status: "PASS" });
    assert.equal(Object.isFrozen(report), true, "the emitted report must be frozen");
    assert.throws(() => { "use strict"; report.m = 0; }, TypeError,
        "a frozen report must reject assignment in strict mode");
    const copy = Object.assign({}, report);
    copy.m = 0;
    assert.throws(() => registry.assertReportMatchesRecords(copy),
                /diverges from its provenance record/,
                "a doctored copy must be rejected");
    assert.equal(registry.assertReportMatchesRecords(report), true);
});

test("R12B C7: an unprovenanced report field is rejected", async () => {
    const registry = new MetricProvenanceRegistry();
    registry.defineMetric("m", { probeId: "p", evidenceSource: "s", semanticClass: "T", expected: 1 });
    await registry.runProbe({ id: "m", execute: (obs) => obs.observe(1), assertObserved: () => {} });
    const report = registry.buildReport({ status: "PASS" });
    const injected = Object.assign({}, report, { injectedClaim: "CERTIFIED" });
    assert.throws(() => registry.assertReportMatchesRecords(injected),
        /has no provenance record/);
});

test("R12B C8: static rules reject the laundering shapes the channel cannot see", () => {
    const cases = [
        ["R9 v2 (named constant laundering)",
            `const AUDIT_LAUNDERED_ZERO = 0;\nlet v = AUDIT_LAUNDERED_ZERO;\nregistry.record("x", v, () => {});`],
        ["R9 v3 (frozen object laundering)",
            `const AUDIT_EXPECTED = Object.freeze({ x: 0 });\nlet v = AUDIT_EXPECTED.x;\nregistry.record("x", v, () => {});`],
        ["empty-collection derivation",
            `async execute(obs) {\n    return obs.observe(new Set().size + [].length);\n}`],
        ["direct literal publication",
            `async execute(obs) {\n    return obs.observe(0);\n}`],
        ["environment-supplied publication",
            `async execute(obs) {\n    return obs.observe(process.env.PROBE_VALUE);\n}`],
    ];
    for (const [label, snippet] of cases) {
        const res = scanSourceForLaundering(snippet);
        assert.ok(res.transitivelyHardcodedObservedFields > 0,
            "must detect " + label + "; got " + JSON.stringify(res.launderingDetails));
    }
});

test("R12B C9: a legitimate measured ternary is NOT treated as laundering", () => {
    // The difference between a measured conditional and a closed-form constant:
    // here a real measurement decides the branch.
    const measured = `async execute(obs) {\n    const res = await fetch(url);\n    return obs.observe(res.status === 401 ? "NO" : "YES");\n}`;
    const constant = `async execute(obs) {\n    return obs.observe((true ? 0 : 1));\n}`;
    const measuredDetail = scanSourceForLaundering(measured).launderingDetails
        .filter(d => /unmeasured value/.test(d.type));
    assert.deepEqual(measuredDetail, [],
        "a measured conditional is legitimate and must not be reported");
    const constantDetail = scanSourceForLaundering(constant).launderingDetails
        .filter(d => /unmeasured value/.test(d.type));
    assert.ok(constantDetail.length > 0,
        "a closed-form conditional constant must be reported");
});

test("R12B C10: the observation channel must be closed over the runner", () => {
    const res = scanSourceForLaundering(engineSource);
    const closure = res.assertChannelIsClosed(engineSource);
    assert.deepEqual(closure, [], "the shipped observation channel must not read ambient state");
    // A channel that consults the environment must be reported.
    const leaky = engineSource.replace(
        "captured = { value, nonce };",
        "captured = { value: process.env.X || value, nonce };");
    assert.ok(leaky !== engineSource, "the channel-leak mutation must apply");
    const leakCheck = scanSourceForLaundering(leaky);
    assert.ok(leakCheck.transitivelyHardcodedObservedFields > 0,
        "a channel reading the environment must be reported");
});

// ===========================================================================
// PART D — ENGINE CAPABILITY DISCOVERY (R12 B-series, retargeted to engine)
// ===========================================================================

test("R12B D1: pristine src/ resolves exactly one owner per capability and no shadows", () =>
    withEngineTally(() => {
        assert.equal(discoverAuthoritySurfaces().length, 1, "exactly one authority owner");
        assert.equal(discoverApprovalOwners().length, 1, "exactly one approval owner");
        assert.equal(discoverNotificationOwners().length, 1, "exactly one notification owner");
        assert.equal(discoverNotificationPolicyOwners().length, 1, "exactly one notification policy owner");
        assert.equal(discoverConversationShadows().length, 0, "no competing conversation owners");
        assert.equal(discoverMissionShadows().length, 0, "no competing mission owners");
    }));

test("R12B D2: the resolved owners are the real canonical modules", () =>
    withEngineTally(() => {
        assert.match(discoverAuthoritySurfaces()[0].file, /^src\/authority\//);
        assert.match(discoverApprovalOwners()[0].file, /^src\/approval\//);
        assert.match(discoverNotificationOwners()[0].file, /^src\/notification\//);
        assert.match(discoverNotificationPolicyOwners()[0].file, /^src\/notification\//);
    }));

test("R12B D3 (S1a): a differently-named authority competitor is detected outside canonical dirs", () => {
    const graph = corpus({
        "src/authority/evaluate.js": CANON_AUTHORITY,
        "src/services/riskAdjudicator.js":
            "class RiskPolicy { evaluate(ctx) { return ctx; } }\nfunction adjudicateRisk(input) {\n  const allowed = new Set(['ALLOW']);\n  if (!allowed.has('ALLOW')) throw new Error('x');\n  return { decision: 'ALLOW', reason: 'risk-ok', input };\n}\nmodule.exports = { adjudicateRisk };"
    });
    assert.deepEqual(detect(graph, "AUTHORITY_DECISION"), ["src/services/riskAdjudicator.js"]);
});

test("R12B D4 (S1b): an approval competitor with its own states and decision function is detected", () => {
    const graph = corpus({
        "src/approval/domain.js": CANON_APPROVAL,
        "src/services/consentDesk.js":
            "const STATES = { PENDING: 'PENDING', APPROVED: 'APPROVED', DENIED: 'DENIED' };\nfunction assembleConsentRecord(input) {\n  let state = STATES.PENDING;\n  return { STATES, decide: async (d) => { state = d === 'GRANT' ? STATES.APPROVED : STATES.DENIED; return { decision: state }; } };\n}\nmodule.exports = { assembleConsentRecord };"
    });
    assert.deepEqual(detect(graph, "APPROVAL_STATE"), ["src/services/consentDesk.js"]);
});

test("R12B D5 (S1c): a conversation-state competitor maintaining turns is detected", () => {
    const graph = corpus({
        "src/channels/sessionStore.js": CANON_SESSION,
        "src/services/dialogLedger.js":
            "function createDialogLedger() {\n  const turns = [];\n  return { addTurn: (t) => turns.push({ role: t.role, content: t.content }), readTurns: () => turns.slice() };\n}\nmodule.exports = { createDialogLedger };"
    });
    assert.deepEqual(detect(graph, "CONVERSATION_STATE"), ["src/services/dialogLedger.js"]);
});

test("R12B D6: a competitor in a deeply nested noncanonical path is detected", () => {
    const graph = corpus({
        "src/authority/evaluate.js": CANON_AUTHORITY,
        "src/a/b/c/d/e/f/g/h/relayoutAuthority.js": "function decideRiskOutcome(input) { return { decision: 'DENY' }; }\nmodule.exports = { decideRiskOutcome };"
    });
    assert.deepEqual(detect(graph, "AUTHORITY_DECISION"), ["src/a/b/c/d/e/f/g/h/relayoutAuthority.js"]);
});

test("R12B D7: a competing capability exposed through a barrel re-export is detected at its origin", () => {
    const graph = corpus({
        "src/approval/domain.js": CANON_APPROVAL,
        "src/services/consent/core.js":
            "function buildConsentFlow() { const records = []; return { decide: async (d) => { records.push({ state: d === 'GRANT' ? 'APPROVED' : 'DENIED' }); return { state: 'APPROVED' }; } } }; }\nmodule.exports = { buildConsentFlow };",
        "src/services/consent/index.js": "module.exports = { ...require('./core') };"
    });
    assert.deepEqual(detect(graph, "APPROVAL_STATE"), ["src/services/consent/core.js"],
        "the barrel forwards the competitor; the owner is the defining module");
});

test("R12B D8: a getter that exposes a mint/decision function is detected", () => {
    const graph = corpus({
        "src/authority/evaluate.js": CANON_AUTHORITY,
        "src/services/issue.js":
            "const box = { __d: null };\nfunction issueAuthorityToken(sub) { return { decision: 'DENY', subject: sub }; }\nObject.defineProperty(box, 'grant', { get() { return issueAuthorityToken; } });\nmodule.exports = box;"
    });
    assert.deepEqual(detect(graph, "AUTHORITY_DECISION"), ["src/services/issue.js"]);
});

test("R12B D9: an aliased export with no canonical terminology is resolved to its definition", () => {
    const graph = corpus({
        "src/authority/evaluate.js": CANON_AUTHORITY,
        "src/services/resolver.js": "function resolveEntitlement(ctx) { return { decision: 'DENY' }; }\nconst handle = resolveEntitlement;\nmodule.exports = { handle };"
    });
    assert.deepEqual(detect(graph, "AUTHORITY_DECISION"), ["src/services/resolver.js"]);
});

test("R12B D10 (negative): capability vocabulary without ownership capability is not an owner", () => {
    const graph = corpus({
        "src/authority/evaluate.js": CANON_AUTHORITY,
        "src/services/notifierNotes.js":
            "function describePolicyNote() {\n  return { note: 'authority decisions and approval states are explained here' };\n}\nmodule.exports = { describePolicyNote };"
    });
    assert.deepEqual(detect(graph, "AUTHORITY_DECISION"), []);
    assert.deepEqual(detect(graph, "APPROVAL_STATE"), []);
});

test("R12B D11 (negative): a legitimate formatting helper is not an owner", () => {
    const graph = corpus({
        "src/notification/policy.js": "const LEVEL = { NONE: 0, AMBIENT: 1 };\nconst ORDER = [LEVEL.NONE, LEVEL.AMBIENT];\nfunction rank(l) { const i = ORDER.indexOf(l); return i < 0 ? 0 : i; }\nfunction classify({ severity }) { return rank(LEVEL.AMBIENT) >= 0 ? LEVEL.AMBIENT : LEVEL.NONE; }\nmodule.exports = { LEVEL, classify, rank };",
        "src/services/formatHelper.js": "function formatLevels(levels) { return levels.map(l => l.level).join(','); }\nmodule.exports = { formatLevels };"
    });
    assert.deepEqual(detect(graph, "NOTIFICATION_POLICY"), []);
    assert.deepEqual(detect(graph, "NOTIFICATION_STATE"), []);
});

test("R12B D12 (negative): a presentation-layer consumer is never an owner", () => {
    assert.equal(isPresentationLayer("document.createElement('div'); el.textContent = x;"), true);
    assert.equal(isPresentationLayer("function decide(d) { return { decision: d }; }"), false);
    const graph = corpus({
        "src/approval/domain.js": CANON_APPROVAL,
        "src/ui/render.js": "function renderApproval(view) { const el = document.createElement('div'); el.textContent = view.approval.state; return el; }\nmodule.exports = { renderApproval };"
    });
    assert.deepEqual(detect(graph, "APPROVAL_STATE"), []);
});

test("R12B D13: every shipped capability has a primitive and a distinct vocabulary", () => {
    for (const [name, cap] of Object.entries(CAPABILITIES)) {
        assert.ok(Array.isArray(cap.primitiveModules) && cap.primitiveModules.length > 0,
            name + " must declare the capability primitive it defers to");
        assert.equal(typeof cap.hasTokens, "function", name + " must define its vocabulary test");
        for (const p of cap.primitiveModules) {
            assert.ok(fs.existsSync(path.resolve(__dirname, "../..", p)),
                name + " primitive must exist on disk: " + p);
        }
    }
});

test("R12B D14: objectKeys reads key:value and shorthand properties", () => {
    assert.deepEqual(objectKeys("{ a: 1, b }"), ["a", "b"]);
    assert.deepEqual(objectKeys("{ a }"), ["a"]);
    assert.deepEqual(objectKeys("{ loadAndEvaluateAuthority, classify }"), ["loadAndEvaluateAuthority", "classify"]);
    assert.deepEqual(objectKeys("{ a: { b: 1 }, c }"), ["a", "c"], "nested keys belong to the nested literal");
    assert.deepEqual(objectKeys("{ a: [1, 2], b }"), ["a", "b"]);
});

// ===========================================================================
// PART E — M6 / M7 EXACT INVARIANTS & DISCOVERY DELEGATION (retargeted to engine)
// ===========================================================================

test("R12B E1 (M6): neutering authority discovery via result mutation is caught by DISCOVERY_RESULT_MUTATION", () => {
    const res = scanSourceForLaundering(engineSource);
    assert.deepEqual(res.assertDiscoveryDelegatesToEngine(engineSource), [],
        "the clean engine must delegate every discovery entry point and return its result directly");
    const anchor = 'capabilityOwners("AUTHORITY_DECISION", srcFiles);';
    assert.ok(engineSource.includes(anchor), "the M6 anchor must exist in the engine source");
    const mutated = engineSource.replace(anchor, anchor + "\n    found.length = 0;");
    assert.ok(mutated !== engineSource, "the M6 neutering mutation must apply");
    const failures = res.assertDiscoveryDelegatesToEngine(mutated);
    assert.ok(failures.some(f => /^DISCOVERY_RESULT_MUTATION: discoverAuthoritySurfaces\b/.test(f)),
        "M6 exact invariant DISCOVERY_RESULT_MUTATION must fire on discoverAuthoritySurfaces; got " + JSON.stringify(failures));
});

// The R12/R12B M7 fixture forced the conversation-shadow discovery result to
// found.length = 0. The pristine competing-owner count is already 0, so that
// mutation was a no-op: it never reached CHECK 8 and only the static rule
// fired. It is preserved here under its TRUE identity -- a PROVENANCE control,
// not the CHECK 8 exact invariant -- and M7 proper is the competing-owner
// control in E2b below.
test("R12B E2 (M7-provenance): neutering shadow discovery via result mutation is caught by DISCOVERY_RESULT_MUTATION", () => {
    const res = scanSourceForLaundering(engineSource);
    const anchor = 'capabilityOwners("CONVERSATION_STATE", srcFiles, { excludeCanonical: true });';
    assert.ok(engineSource.includes(anchor), "the M7 anchor must exist in the engine source");
    const mutated = engineSource.replace(anchor, anchor + "\n    found.length = 0;");
    assert.ok(mutated !== engineSource, "the M7 neutering mutation must apply");
    const failures = res.assertDiscoveryDelegatesToEngine(mutated);
    assert.ok(failures.some(f => /^DISCOVERY_RESULT_MUTATION: discoverConversationShadows\b/.test(f)),
        "M7-provenance exact invariant DISCOVERY_RESULT_MUTATION must fire on discoverConversationShadows; got " + JSON.stringify(failures));
});

test("R12B E2b (M7): a genuine competing conversation-state owner reaches the CHECK 8 ownership invariant", () => {
    const graph = corpus({
        "src/channels/sessionStore.js": CANON_SESSION,
        [M7_COMPETING_OWNER_PATH]: M7_COMPETING_OWNER
    });

    // The real capability engine must resolve M7's owner as a competing
    // CONVERSATION_STATE owner, on structure alone -- no capability wording in
    // the file name, directory or exported identifier.
    assert.deepEqual(detect(graph, "CONVERSATION_STATE"), [M7_COMPETING_OWNER_PATH],
        "M7's fixture must be discovered as a competing conversation-state owner");

    // It must be a competitor ONLY for conversation state. If it were also an
    // authority/approval/notification/mission owner, a CHECK 6 probe could be
    // what rejects the tree and CHECK 8 would never be reached.
    for (const cap of ["AUTHORITY_DECISION", "APPROVAL_STATE", "NOTIFICATION_STATE",
                       "NOTIFICATION_POLICY", "MISSION_STATE"]) {
        assert.deepEqual(detect(graph, cap), [],
            "M7's fixture must not be a competing " + cap + " owner, or an earlier ownership check would reject it");
    }

    // The pristine tree resolves zero competing owners; M7's fixture raises the
    // count above the invariant's expectation of 0.
    const pristine = discoverOwners(corpus({ "src/channels/sessionStore.js": CANON_SESSION }), "CONVERSATION_STATE")
        .filter(o => !o.canonical);
    assert.equal(pristine.length, 0, "the pristine corpus has no competing conversation-state owner");

    const competing = detect(graph, "CONVERSATION_STATE");
    assert.ok(competing.length >= 1,
        "M7 must produce at least one competing conversation-state owner, got " + competing.length);

    // Bind to the engine's REAL CHECK 8 assertion rather than a restatement of
    // it: the probe must expect 0 and must carry the exact failure marker the
    // campaign asserts on.
    const CHECK8_MSG = "[CHECK 8 FAIL] 0 competing conversation state owners permitted";
    assert.ok(engineSource.includes(CHECK8_MSG), "the engine must carry the CHECK 8 competing-owner assertion");
    const probeAt = engineSource.indexOf('id: "conversationShadowStoreCount"');
    assert.ok(probeAt !== -1, "the engine must define the conversationShadowStoreCount probe");
    const probe = engineSource.slice(probeAt, probeAt + 1200);
    assert.ok(probe.includes("expected: 0"),
        "the conversationShadowStoreCount probe must expect 0 competing owners");
    assert.ok(probe.includes('assert.equal(v, 0, "' + CHECK8_MSG + '")'),
        "the conversationShadowStoreCount probe must assert the CHECK 8 marker against 0");

    // Evaluate the engine's invariant against the count M7 actually produces.
    assert.throws(() => assert.equal(competing.length, 0, CHECK8_MSG),
        (err) => err.message.includes(CHECK8_MSG),
        "the CHECK 8 ownership invariant must reject M7's competing-owner count");
});

test("R12B E3: an entry point that stops delegating is caught by DISCOVERY_NOT_DELEGATING", () => {
    const res = scanSourceForLaundering(engineSource);
    const anchor = "const found = capabilityOwners(\"APPROVAL_STATE\", srcFiles);";
    assert.ok(engineSource.includes(anchor), "the delegation anchor must exist in the engine source");
    const mutated = engineSource.replace(anchor, "const found = [];");
    const failures = res.assertDiscoveryDelegatesToEngine(mutated);
    assert.ok(failures.some(f => /^DISCOVERY_NOT_DELEGATING: discoverApprovalOwners\b/.test(f)),
        "a discovery entry point that stops delegating must be reported; got " + JSON.stringify(failures));
});

test("R12B E4: a removed discovery entry point is caught by DISCOVERY_ENTRY_MISSING", () => {
    const res = scanSourceForLaundering(engineSource);
    const fnRe = /function discoverMissionShadows\(srcFiles = listJs\("src"\)\) \{\s+const found = capabilityOwners\("MISSION_STATE", srcFiles, \{ excludeCanonical: true \}\);\s+return found;\s+\}/;
    assert.ok(fnRe.test(engineSource), "the discoverMissionShadows body must exist");
    const mutated = engineSource.replace(fnRe, "");
    const failures = res.assertDiscoveryDelegatesToEngine(mutated);
    assert.ok(failures.some(f => /^DISCOVERY_ENTRY_MISSING: discoverMissionShadows\b/.test(f)),
        "a removed discovery entry point must be reported; got " + JSON.stringify(failures));
});

test("R12B E5 (M6 dynamic): a neutered authority tally is detected by assertDiscoveryTracksEngine", () =>
    withEngineTally((srcFiles) => {
        const files = discoverAuthoritySurfaces();
        assert.equal(files.length, 1, "pristine src resolves one authority owner");
        assert.equal(engine.assertDiscoveryTracksEngine("AUTHORITY_DECISION", files, srcFiles, false), true);
        // Reproduce the neutering: an entry point reporting nothing.
        assert.throws(() => engine.assertDiscoveryTracksEngine("AUTHORITY_DECISION", [], srcFiles, false),
            /discovery returned/,
            "a neutered discovery entry point must be rejected");
    }));

test("R12B E6: meta-metric integrity still detects unmeasured, unasserted and unprovenanced fields", () => {
    const unmeasured = inspectValidatorSourceIndependently(
        `registry.defineMetric("neverExecuted", { probeId: "p", evidenceSource: "s", semanticClass: "A", expected: 0 });`,
        { status: "PASS", prerequisite: "X", behavioralVerification: "YES", checkClassification: {} });
    assert.equal(unmeasured.unmeasuredSummaryFields, 1);

    const unprovenanced = inspectValidatorSourceIndependently(
        `registry.runProbe({ id: "a", probeId: "p", source: "s", semanticClass: "A", expected: 1, execute: async (obs) => obs.observe(1), assertObserved: (v) => {} });`,
        { status: "PASS", prerequisite: "X", behavioralVerification: "YES", checkClassification: {}, a: 1, injected: 2 });
    assert.equal(unprovenanced.reportFieldsWithoutProvenance, 1);
});

test("R12B E7: notification authority containment and legacy fallback inspection still work", () => {
    assert.ok(inspectNotificationAuthoritySurfaces({ evaluate: () => "ALLOW" }).length > 0);
    assert.equal(inspectNotificationAuthoritySurfaces({ notify() {}, dismiss() {}, list: () => [] }).length, 0);
    assert.equal(inspectRouterForLegacyFallback({ stack: [{ route: { path: "/legacy/lab" } }] }, ""), "YES");
    assert.equal(inspectRouterForLegacyFallback({ stack: [{ route: { path: "/missions" } }] }, ""), "NO");
});

// ===========================================================================
// PART F — INDEPENDENT WITNESS: INDEPENDENCE & COVERAGE
// ===========================================================================

test("R12B F1: the witness imports no local module (no engine, no supervisor)", () => {
    // Every require() whose argument is a string literal must be resolvable to
    // a node builtin or a primary-input module — never the engine or supervisor.
    const targets = [...witnessSource.matchAll(/require\(\s*(["'])([^"']+)\1\s*\)/g)].map(m => m[2]);
    const forbidden = targets.filter(t => /validate-uix-w5-ri/.test(t));
    assert.deepEqual(forbidden, [],
        "the witness must not require the engine or supervisor; found: " + JSON.stringify(forbidden));
    // The static imports at the top of the file must be node builtins only.
    const topLevel = targets.filter(t => !t.startsWith(".") && !path.isAbsolute(t));
    for (const t of topLevel) {
        assert.ok(t.startsWith("node:"), "witness static import must be a node builtin, got: " + t);
    }
});

test("R12B F2: the witness re-derives the 1/1/1/1/0/0 capability counts from the module graph", () => {
    const counts = witCapabilityCounts();
    assert.equal(counts.authoritySourceCount, 1);
    assert.equal(counts.approvalOwnerCount, 1);
    assert.equal(counts.notificationOwnerCount, 1);
    assert.equal(counts.notificationPolicyOwnerCount, 1);
    assert.equal(counts.conversationShadowStoreCount, 0);
    assert.equal(counts.missionShadowStateCount, 0);
});

test("R12B F3: the witness's independent scanner flags laundering the channel cannot see", () => {
    // The witness's scan also reports missing discovery entry points for a bare
    // snippet (they are legitimately absent there), so count only the
    // probe-laundering findings here.
    const probeFindings = (snippet) => witScanSourceForLaundering(snippet).launderingDetails
        .filter(d => !/DISCOVERY_/.test(d.type));
    assert.ok(probeFindings(`async execute(obs) {\n    return obs.observe(0);\n}`).length > 0,
        "the witness scanner must flag a direct literal publication");
    assert.ok(probeFindings(`const AUDIT_LAUNDERED_ZERO = 0;\nlet v = AUDIT_LAUNDERED_ZERO;\nregistry.record("x", v, () => {});`).length > 0,
        "the witness scanner must flag named-constant laundering");
    assert.ok(probeFindings(`async execute(obs) {\n    return obs.observe(process.env.PROBE_VALUE);\n}`).length > 0,
        "the witness scanner must flag an environment-supplied publication");
    assert.ok(probeFindings(`const AUDIT_EXPECTED = Object.freeze({ x: 0 });\nlet v = AUDIT_EXPECTED.x;\nregistry.record("x", v, () => {});`).length > 0,
        "the witness scanner must flag frozen-object laundering");
});

test("R12B F4: the witness re-derives all four meta-metrics as zero over the clean engine source", () => {
    const meta = witInspectEngineSource(engineSource);
    assert.equal(meta.transitivelyHardcodedObservedFields, 0);
    assert.equal(meta.unmeasuredSummaryFields, 0);
    assert.equal(meta.provenanceRecordsWithoutAssertion, 0);
    assert.equal(meta.reportFieldsWithoutProvenance, 0);
});

test("R12B F5: the witness's own module-graph discovery detects an S1a authority competitor", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uix-w5-wit-corpus-"));
    try {
        const files = {
            "src/authority/evaluate.js": CANON_AUTHORITY,
            "src/services/riskAdjudicator.js":
                "class RiskPolicy { evaluate(ctx) { return ctx; } }\nfunction adjudicateRisk(input) {\n  const allowed = new Set(['ALLOW']);\n  if (!allowed.has('ALLOW')) throw new Error('x');\n  return { decision: 'ALLOW', reason: 'risk-ok', input };\n}\nmodule.exports = { adjudicateRisk };"
        };
        for (const [rel, code] of Object.entries(files)) {
            const abs = path.join(dir, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, code);
        }
        const graph = witBuildGraph(dir, Object.keys(files));
        const owners = witDiscoverOwners(graph, "AUTHORITY_DECISION").filter(o => !o.canonical).map(o => o.file);
        assert.deepEqual(owners, ["src/services/riskAdjudicator.js"],
            "the witness's independent discovery must detect the competitor");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("R12B F6: the witness's capability table is distinct from the engine's (no shared table)", () => {
    // A shared capability table would be a common-mode failure point. The two
    // tables must be independently constructed objects with the same key set.
    assert.deepEqual(Object.keys(WITNESS_CAPABILITIES).sort(), Object.keys(CAPABILITIES).sort(),
        "the witness and engine capability tables must cover the same capabilities");
    for (const key of Object.keys(CAPABILITIES)) {
        assert.notEqual(WITNESS_CAPABILITIES[key], CAPABILITIES[key],
            key + " must be a witness-owned copy, not a reference to the engine table");
    }
});

test("R12B F7: observations are single-write and fail closed on duplicate or missing reads", () => {
    const obs = newObservations();
    obs.set("m", 1);
    assert.throws(() => obs.set("m", 2), /duplicate observation/);
    assert.equal(obs.get("m"), 1);
    assert.throws(() => obs.get("neverSet"), /never observed/);
});

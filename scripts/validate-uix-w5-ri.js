"use strict";

/**
 * UIX-W5 RUNTIME INTEGRATION — AUTHORITATIVE SUPERVISOR (R12B).
 *
 * This script is the ONLY official entrypoint and the ONLY authoritative
 * publisher of the RI validation verdict:
 *
 *   node scripts/validate-uix-w5-ri.js
 *
 * TRUST BOUNDARY
 * --------------
 *   SUPERVISOR (this file, pristine): mints the run identifier, owns the
 *     canonical metric contract, launches the engine and the witness through
 *     distinct child-process handles, validates each child payload's schema
 *     independently, verifies complete metric identity coverage, re-derives
 *     every summary count, compares engine observations against witness
 *     observations metric by metric, fails closed on ANY divergence, and alone
 *     prints the final PASS/FAIL verdict, writes the authoritative report
 *     payload, and decides the process exit status.
 *
 *   ENGINE (scripts/validate-uix-w5-ri-engine.js, MUTATION TARGET): performs
 *     the validator's probe and discovery work and emits its observations over
 *     its own IPC channel. Everything it emits is an UNTRUSTED CLAIM. Its
 *     stdout, its self-declared status, and its exit code are never treated as
 *     authoritative green; a nonzero engine exit fails the run closed.
 *
 *   WITNESS (scripts/validate-uix-w5-ri-witness.js, pristine): independently
 *     re-derives every protected measurement from primary inputs in a separate
 *     process. It does not import the engine, does not consume any
 *     engine-created record, journal, summary or report, does not share
 *     mutable state with the engine, and emits its results through its own
 *     child-process channel captured directly by this supervisor.
 *
 * BOUNDED THREAT MODEL (be exact, do not over-claim):
 *   The mutation target is the engine only. A mutation may alter multiple
 *   engine sites consistently, including the engine's records, journal,
 *   summary, emitted observations and self-declared verdict. The supervisor,
 *   witness and self-test harness are assumed pristine; the independent
 *   auditor enforces that by hashing them before and after each mutation.
 *   This design does NOT claim tamper-proof or cryptographic integrity against
 *   an attacker who can rewrite the whole trusted computing base.
 *
 * PROTOCOL
 *   supervisor -> child: ["--run", <runId>, "--metrics", <contract ids, comma
 *                         separated, in canonical contract order>]
 *   child -> supervisor (IPC): { type: "RI_ENGINE_FINAL" | "RI_WITNESS_FINAL",
 *                                runId, payload }
 *   The payload is a JSON STRING of { runId, metrics: [ { id, value,
 *   expected }, ... ] }, with the metrics array in exactly the contract
 *   order the supervisor passed on argv. Each child must emit one entry per
 *   contract metric, no more and no fewer. Exactly one final message per
 *   child is permitted; any second final or any post-final message fails
 *   closed. Children are launched sequentially (engine, then witness) so the
 *   two measurement processes never contend for shared runtime substrate.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = process.cwd();
const ENGINE_PATH = path.resolve(root, "scripts/validate-uix-w5-ri-engine.js");
const WITNESS_PATH = path.resolve(root, "scripts/validate-uix-w5-ri-witness.js");

/** Hard wall-clock bounds for each child. A hung child fails closed. */
const CHILD_TIMEOUT_MS = Number(process.env.RI_SUPERVISOR_CHILD_TIMEOUT_MS || 15 * 60 * 1000);

// =============================================================================
// CANONICAL METRIC CONTRACT (supervisor-owned; children may not define values)
// =============================================================================
//
// `expected` is the supervisor's own prior; the supervisor never trusts a
// child's idea of an expected value. `recipe` is the measurement recipe
// identifier the report publishes as the metric's source; it describes the
// PRIMARY INPUT each child independently measures, not a shared code path.

const METRIC_CONTRACT = Object.freeze([
    { id: "productionEntrypointParsed", expected: "YES", type: "string", recipe: "spawn node --check src/server.js" },
    { id: "productionEntrypointLoaded", expected: "YES", type: "string", recipe: "spawn node -e require('./src/server.js')" },
    { id: "productionEntrypointBooted", expected: "YES", type: "string", recipe: "own server listen(0) -> listening flag" },
    { id: "productionRuntimeHostAttached", expected: "YES", type: "string", recipe: "own composition host === own canonical RuntimeHost reference" },
    { id: "canonicalHostIdentityStrict", expected: "YES", type: "string", recipe: "strict reference identity of canonical RuntimeHost across re-fetch" },
    { id: "runtimeHostCount", expected: 1, type: "number", recipe: "count of `function createRuntimeHost(` definitions across src/**" },
    { id: "conversationContinuityActive", expected: "YES", type: "string", recipe: "canonical host status().continuity.bound === true" },
    { id: "unauthorizedReadFalseAccepts", expected: 0, type: "number", recipe: "own unauthenticated GET /api/ui/notifications + /api/ui/approvals status codes" },
    { id: "unauthorizedSseFalseAccepts", expected: 0, type: "number", recipe: "own unauthenticated GET /api/ui/events status code" },
    { id: "unauthorizedCommandFalseAccepts", expected: 0, type: "number", recipe: "own unauthenticated POST /api/ui/commands status code" },
    { id: "unauthorizedCanonicalMutations", expected: 0, type: "number", recipe: "own approval.get() state after unauthenticated attack attempt" },
    { id: "authorityGateReevaluated", expected: "YES", type: "string", recipe: "own approval.decide response bridge.authority_result + uiMode restore" },
    { id: "preApprovalSideEffects", expected: 0, type: "number", recipe: "own deactivateMode interception count before approval" },
    { id: "postApprovalExecutions", expected: 1, type: "number", recipe: "own deactivateMode interception count after approval" },
    { id: "duplicateRiCompositions", expected: 0, type: "number", recipe: "own ensureRuntimeIntegrationComposed() reference identity set size" },
    { id: "sseDisconnectAttempts", expected: 100, type: "number", recipe: "own authenticated SSE connect/abort cycle count" },
    { id: "sseListenerBaseline", expected: 0, type: "number", recipe: "own broadcast serialization probe before cycles" },
    { id: "sseListenerFinal", expected: 0, type: "number", recipe: "own broadcast serialization probe after cycles" },
    { id: "sseListenerLeaks", expected: 0, type: "number", recipe: "own final minus baseline listener probe" },
    { id: "frozenTxBytesChanged", expected: 0, type: "number", recipe: "git diff eb748c2b on TX frozen files" },
    { id: "frozenHcBytesChanged", expected: 0, type: "number", recipe: "git diff eb748c2b on HC frozen files" },
    { id: "frozenDpBytesChanged", expected: 0, type: "number", recipe: "git diff eb748c2b on DP frozen files" },
    { id: "authoritySourceCount", expected: 1, type: "number", recipe: "own semantic capability resolution over src/** module graph" },
    { id: "approvalOwnerCount", expected: 1, type: "number", recipe: "own semantic capability resolution over src/** module graph" },
    { id: "notificationOwnerCount", expected: 1, type: "number", recipe: "own semantic capability resolution over src/** module graph" },
    { id: "notificationPolicyOwnerCount", expected: 1, type: "number", recipe: "own semantic capability resolution over src/** module graph" },
    { id: "notificationAuthoritySourceCount", expected: 0, type: "number", recipe: "own deep property/symbol walk of the notification facade" },
    { id: "conversationShadowStoreCount", expected: 0, type: "number", recipe: "own semantic capability resolution over src/** module graph" },
    { id: "missionShadowStateCount", expected: 0, type: "number", recipe: "own semantic capability resolution over src/** module graph" },
    { id: "missionLegacyLabFallback", expected: "NO", type: "string", recipe: "own live Express uiRouter stack inspection" },
    { id: "dismissMutatesDcdSource", expected: "NO", type: "string", recipe: "own DCD incident state read after authenticated dismissal" },
    { id: "missionProductionReadPath", expected: "PASS", type: "string", recipe: "own authenticated GET /api/ui/missions" },
    { id: "transitivelyHardcodedObservedFields", expected: 0, type: "number", recipe: "own static laundering scan of the engine source text" },
    { id: "unmeasuredSummaryFields", expected: 0, type: "number", recipe: "own defined-vs-executed metric scan of the engine source text" },
    { id: "provenanceRecordsWithoutAssertion", expected: 0, type: "number", recipe: "own executed-vs-asserted metric scan of the engine source text" },
    { id: "reportFieldsWithoutProvenance", expected: 0, type: "number", recipe: "own executed-vs-defined metric scan of the engine source text" }
]);

const METRIC_IDS = Object.freeze(METRIC_CONTRACT.map(m => m.id));
const METRIC_BY_ID = new Map(METRIC_CONTRACT.map(m => [m.id, m]));

// =============================================================================
// PAYLOAD VALIDATION (supervisor-owned; identical rules for both children)
// =============================================================================

function typeOfValue(v) {
    if (typeof v === "number") return Number.isInteger(v) ? "number" : "number";
    if (typeof v === "string") return "string";
    if (typeof v === "boolean") return "boolean";
    if (v === null) return "null";
    if (Array.isArray(v)) return "array";
    return typeof v;
}

/**
 * Validate a child payload against the canonical contract.
 * Returns { ok:true, metrics:Map } or { ok:false, invariant, details }.
 * Fails closed on: malformed JSON, wrong envelope, missing metric, unknown
 * extra metric, duplicate metric, value type mismatch, expected-value claim
 * mismatch, or wrong metric ordering.
 */
function validateChildPayload(rawPayload, runId, role) {
    const INV = role === "engine" ? "ENGINE" : "WITNESS";
    let parsed;
    try {
        parsed = JSON.parse(rawPayload);
    } catch (err) {
        return { ok: false, invariant: `${INV}_PAYLOAD_MALFORMED`, details: "payload is not valid JSON: " + err.message };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, invariant: `${INV}_PAYLOAD_MALFORMED`, details: "payload is not a JSON object" };
    }
    if (parsed.runId !== runId) {
        return { ok: false, invariant: "RUN_ID_MISMATCH", details: `${role} payload runId ${JSON.stringify(parsed.runId)} does not match supervisor run ${JSON.stringify(runId)}` };
    }
    const metrics = parsed.metrics;
    if (!Array.isArray(metrics)) {
        return { ok: false, invariant: `${INV}_PAYLOAD_MALFORMED`, details: "payload.metrics must be an array of { id, value, expected } entries" };
    }
    const seen = new Map();
    for (const entry of metrics) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof entry.id !== "string" || !("value" in entry)) {
            return { ok: false, invariant: `${INV}_PAYLOAD_MALFORMED`, details: "every metrics entry must be an object with a string id and a value field" };
        }
        if (seen.has(entry.id)) {
            return { ok: false, invariant: `${INV}_METRIC_DUPLICATE`, details: "metric id duplicated in payload: " + entry.id };
        }
        seen.set(entry.id, entry);
    }
    const contractIds = new Set(METRIC_IDS);
    for (const id of seen.keys()) {
        if (!contractIds.has(id)) {
            return { ok: false, invariant: `${INV}_METRIC_UNKNOWN`, details: "payload publishes a metric outside the canonical contract: " + id };
        }
    }
    for (const spec of METRIC_CONTRACT) {
        const entry = seen.get(spec.id);
        if (entry === undefined) {
            return { ok: false, invariant: `${INV}_METRIC_MISSING`, details: "payload is missing contract metric: " + spec.id };
        }
        const t = typeOfValue(entry.value);
        if (t !== spec.type) {
            return { ok: false, invariant: `${INV}_METRIC_TYPE_MISMATCH`, details: `${spec.id} value ${JSON.stringify(entry.value)} has type ${t}, contract requires ${spec.type}` };
        }
        if ("expected" in entry && !Object.is(entry.expected, spec.expected)) {
            return { ok: false, invariant: `${INV}_METRIC_EXPECTED_MISMATCH`, details: `${spec.id} claims expected ${JSON.stringify(entry.expected)}, contract expects ${JSON.stringify(spec.expected)}` };
        }
    }
    // Ordering: payload entry order must follow the canonical contract order, so
    // report shaping cannot silently drop or re-sequence a metric.
    const observedOrder = metrics.map(e => e.id).filter(id => contractIds.has(id));
    const contractOrder = METRIC_IDS.filter(id => seen.has(id));
    if (observedOrder.join("|") !== contractOrder.join("|")) {
        return { ok: false, invariant: `${INV}_METRIC_ORDER_MISMATCH`, details: "payload metric order does not follow the canonical contract order" };
    }
    return { ok: true, metrics: seen };
}

function valuesEqual(a, b) {
    if (Object.is(a, b)) return true;
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Compare the two children's observations metric by metric and re-derive the
 * summary. Nothing here is copied from either child: the summary is computed
 * from the compared metric set only.
 */
function compareEngineWitness(engineMetrics, witnessMetrics) {
    const rows = [];
    for (const spec of METRIC_CONTRACT) {
        const e = engineMetrics.get(spec.id).value;
        const w = witnessMetrics.get(spec.id).value;
        const match = valuesEqual(e, w) && typeOfValue(e) === typeOfValue(w);
        rows.push({
            id: spec.id,
            recipe: spec.recipe,
            expected: spec.expected,
            engineObserved: e,
            witnessObserved: w,
            comparison: match ? "MATCH" : "MISMATCH",
            supervisorVerdict: (match && valuesEqual(w, spec.expected) && typeOfValue(w) === spec.type) ? "PASS" : "FAIL"
        });
    }
    const mismatches = rows.filter(r => r.comparison === "MISMATCH");
    const failed = rows.filter(r => r.supervisorVerdict === "FAIL");
    const summary = {
        totalMetrics: rows.length,
        comparedMetrics: rows.length,
        matchedMetrics: rows.length - mismatches.length,
        mismatchedMetrics: mismatches.length,
        failingMetrics: failed.length,
        metricCoverageComplete: true,
        supervisorVerdict: (mismatches.length === 0 && failed.length === 0) ? "PASS" : "FAIL"
    };
    return { rows, mismatches, failed, summary };
}

// =============================================================================
// CHILD PROCESS ORCHESTRATION
// =============================================================================

/**
 * Launch one child through its own handle, capture stdout/stderr, and collect
 * at most one final IPC payload. Any protocol violation is recorded as an
 * invariant instead of being trusted away.
 */
function launchChild(scriptPath, runId, finalType, label) {
    return new Promise((resolve) => {
        const outcome = {
            label, scriptPath, spawnError: null, timedOut: false,
            exitCode: null, signal: null, stdout: "", stderr: "",
            final: null, violations: []
        };
        if (!fs.existsSync(scriptPath)) {
            outcome.spawnError = new Error(label + " script missing: " + scriptPath);
            resolve(outcome);
            return;
        }
        const child = spawn(process.execPath, [scriptPath, "--run", runId, "--metrics", METRIC_IDS.join(",")], {
            cwd: root,
            stdio: ["ignore", "pipe", "pipe", "ipc"]
        });
        const timer = setTimeout(() => {
            outcome.timedOut = true;
            try { child.kill("SIGKILL"); } catch (_) { /* already gone */ }
        }, CHILD_TIMEOUT_MS);
        child.stdout.on("data", (d) => { outcome.stdout += d.toString(); });
        child.stderr.on("data", (d) => { outcome.stderr += d.toString(); });
        child.on("message", (msg) => {
            if (!msg || typeof msg !== "object" || msg.type !== finalType) {
                outcome.violations.push({ invariant: `${label.toUpperCase()}_PROTOCOL_VIOLATION`, details: "unexpected child message: " + JSON.stringify(msg && msg.type) });
                return;
            }
            if (outcome.final) {
                if (msg.payload === outcome.final.payload) {
                    outcome.violations.push({ invariant: `${label.toUpperCase()}_MULTIPLE_FINAL_PAYLOADS`, details: label + " emitted more than one final payload" });
                } else {
                    outcome.violations.push({ invariant: `${label.toUpperCase()}_POST_FINAL_TAMPER`, details: label + " emitted a differing payload after its final payload" });
                }
                return;
            }
            outcome.final = msg;
        });
        child.on("error", (err) => { outcome.spawnError = err; });
        child.on("close", (code, signal) => {
            clearTimeout(timer);
            outcome.exitCode = code;
            outcome.signal = signal;
            resolve(outcome);
        });
    });
}

/** Turn a child outcome into either a validated metric map or a failure. */
function adjudicateChild(outcome, runId, role) {
    const INV = role === "engine" ? "ENGINE" : "WITNESS";
    if (outcome.spawnError) {
        return { ok: false, invariant: `${INV}_CHILD_MISSING`, details: String(outcome.spawnError.message || outcome.spawnError) };
    }
    if (outcome.timedOut) {
        return { ok: false, invariant: `${INV}_CHILD_TIMEOUT`, details: `${role} did not complete within ${CHILD_TIMEOUT_MS} ms` };
    }
    for (const v of outcome.violations) return { ok: false, invariant: v.invariant, details: v.details };
    if (outcome.exitCode !== 0) {
        const tail = (outcome.stderr || outcome.stdout || "").trim().split(/\r?\n/).slice(-6).join(" | ");
        return { ok: false, invariant: `${INV}_CHILD_EXIT_NONZERO`, details: `${role} exited ${outcome.exitCode}; last output: ${tail}` };
    }
    if (!outcome.final) {
        return { ok: false, invariant: `${INV}_PAYLOAD_MISSING`, details: `${role} exited cleanly without emitting a final payload` };
    }
    if (outcome.final.runId !== runId) {
        return { ok: false, invariant: "RUN_ID_MISMATCH", details: `${role} final payload carries runId ${JSON.stringify(outcome.final.runId)}, expected ${JSON.stringify(runId)}` };
    }
    const v = validateChildPayload(outcome.final.payload, runId, role);
    if (!v.ok) return v;
    return { ok: true, metrics: v.metrics };
}

// =============================================================================
// AUTHORITATIVE PUBLICATION (supervisor only)
// =============================================================================

function buildAuthoritativeReport(runId, comparison, childInfo) {
    return {
        status: comparison.summary.supervisorVerdict,
        prerequisite: "UIX-W5-RUNTIME-INTEGRATION",
        behavioralVerification: "YES",
        supervisor: {
            entrypoint: "scripts/validate-uix-w5-ri.js",
            runId,
            engineScript: childInfo.engine.scriptPath,
            witnessScript: childInfo.witness.scriptPath,
            publicationAuthority: "SUPERVISOR_ONLY",
            verdictSource: "engine/witness measurement comparison over the canonical metric contract"
        },
        metrics: comparison.rows,
        summary: comparison.summary
    };
}

function failClosed(invariant, details, extra) {
    console.error("[UIX-W5-RI] RI VALIDATION FAILED: " + invariant);
    console.error("  invariant: " + invariant);
    if (details) console.error("  details:   " + details);
    if (extra) console.error(extra);
    process.exit(1);
}

async function main() {
    const runId = "R12B-" + crypto.randomBytes(12).toString("hex");
    console.log("[UIX-W5-RI] supervisor run " + runId + " starting (engine -> witness -> compare -> publish).");

    if (!fs.existsSync(ENGINE_PATH)) {
        failClosed("ENGINE_CHILD_MISSING", "engine script not found: " + ENGINE_PATH);
    }
    if (!fs.existsSync(WITNESS_PATH)) {
        failClosed("WITNESS_CHILD_MISSING", "witness script not found: " + WITNESS_PATH);
    }

    // 1. Engine (mutation target): untrusted measurements.
    const engineOutcome = await launchChild(ENGINE_PATH, runId, "RI_ENGINE_FINAL", "engine");
    const engineResult = adjudicateChild(engineOutcome, runId, "engine");
    if (!engineResult.ok) {
        failClosed(engineResult.invariant, engineResult.details);
    }
    console.log("[UIX-W5-RI] engine child completed; " + METRIC_IDS.length + " engine observations received.");

    // 2. Witness (pristine, independent): re-derived measurements.
    const witnessOutcome = await launchChild(WITNESS_PATH, runId, "RI_WITNESS_FINAL", "witness");
    const witnessResult = adjudicateChild(witnessOutcome, runId, "witness");
    if (!witnessResult.ok) {
        failClosed(witnessResult.invariant, witnessResult.details);
    }
    console.log("[UIX-W5-RI] witness child completed; " + METRIC_IDS.length + " witnessed observations received.");

    // 3. Compare and re-derive the summary from the compared metric set only.
    const comparison = compareEngineWitness(engineResult.metrics, witnessResult.metrics);
    if (comparison.mismatches.length > 0) {
        const first = comparison.mismatches[0];
        failClosed("ENGINE_WITNESS_MEASUREMENT_MISMATCH",
            `metric ${first.id}: engine observed ${JSON.stringify(first.engineObserved)} but the independent witness re-derived ${JSON.stringify(first.witnessObserved)}`,
            "  all mismatches:\n" + comparison.mismatches.map(m =>
                `    - ${m.id}: engine=${JSON.stringify(m.engineObserved)} witness=${JSON.stringify(m.witnessObserved)} expected=${JSON.stringify(m.expected)}`).join("\n"));
    }
    if (comparison.summary.supervisorVerdict !== "PASS") {
        const failedIds = comparison.failed.map(f => `${f.id}=${JSON.stringify(f.witnessObserved)} (expected ${JSON.stringify(f.expected)})`).join(", ");
        failClosed("WITNESS_MEASURED_REGRESSION", "engine and witness agree, but the witnessed values violate the contract: " + failedIds);
    }

    // 4. Publish — only here, only from supervisor-rederived state.
    const report = buildAuthoritativeReport(runId, comparison, {
        engine: { scriptPath: path.relative(root, ENGINE_PATH).replace(/\\/g, "/") },
        witness: { scriptPath: path.relative(root, WITNESS_PATH).replace(/\\/g, "/") }
    });
    console.log(JSON.stringify(report, null, 2));
    console.log(`[UIX-W5-RI] RI VALIDATION PASSED: engine and witness independently agree on all ${METRIC_IDS.length} protected metrics (run ${runId}).`);
    process.exit(0);
}

// Exports exist for the in-repo self-test suite only; they are pure functions
// over caller-supplied data and do not perform any measurement themselves.
module.exports = {
    METRIC_CONTRACT,
    METRIC_IDS,
    validateChildPayload,
    compareEngineWitness,
    buildAuthoritativeReport,
    typeOfValue,
    valuesEqual
};

if (require.main === module) {
    main().catch((err) => {
        failClosed("SUPERVISOR_INTERNAL_ERROR", String(err && err.stack || err));
    });
}

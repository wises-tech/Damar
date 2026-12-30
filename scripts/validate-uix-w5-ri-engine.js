"use strict";

/**
 * UIX-W5 RI MEASUREMENT ENGINE (R12B).
 *
 * TRUST BOUNDARY (read this before changing anything here):
 *
 *   - This file is the MEASUREMENT ENGINE. It performs the validator's probe
 *     and discovery work and emits its per-metric observations to the
 *     authoritative supervisor (scripts/validate-uix-w5-ri.js) over its own
 *     child-process IPC channel.
 *   - This file is the ONLY permitted mutation target of the bounded
 *     adversarial threat model. Everything it emits is therefore treated by the
 *     supervisor as an UNTRUSTED CLAIM.
 *   - This file cannot publish the authoritative final report, cannot print the
 *     authoritative verdict, and cannot determine the process exit status the
 *     caller observes: the supervisor re-derives every protected measurement
 *     through the independent witness (scripts/validate-uix-w5-ri-witness.js)
 *     and compares the two child channels before publishing anything.
 *   - The R12 in-process measurement journal and sealed-emission machinery was
 *     REMOVED here on purpose: two values produced inside one mutable
 *     measurement path cannot establish provenance. Independent provenance now
 *     comes from the out-of-process witness comparison performed by the
 *     supervisor. The in-engine observation channel and static laundering rules
 *     are retained as defense in depth, not as the trust boundary.
 */

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawnSync, execSync, spawn } = require("node:child_process");

const root = process.cwd();

/** Run identifier minted by the supervisor and echoed on every IPC message. */
const ENGINE_RUN_ID = (() => {
    const i = process.argv.indexOf("--run");
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

/**
 * Canonical metric contract order, as passed by the supervisor on argv. The
 * engine emits its observations in exactly this order; it does NOT own the
 * contract, it only follows the ordering the supervisor dictates.
 */
const ENGINE_CONTRACT_ORDER = (() => {
    const i = process.argv.indexOf("--metrics");
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1].split(",").filter(Boolean) : [];
})();

let __FINAL_PAYLOAD_SENT = false;

/**
 * The engine's ONLY sanctioned emission: hand the sealed payload to the
 * supervisor through the parent channel. The engine never prints an
 * authoritative report and never decides the caller's verdict.
 *
 * The engine's internal provenance machinery (sealed records, report digest)
 * is retained as DEFENSE IN DEPTH: the payload handed to the supervisor is
 * re-derived from the sealed records in the supervisor's contract order, so a
 * doctored report cannot be substituted at emission time.
 */
function sendFinalPayloadToSupervisor(report, registry) {
    if (__FINAL_PAYLOAD_SENT) {
        throw new Error("[ENGINE] the engine attempted to emit more than one final payload");
    }
    if (typeof process.send !== "function") {
        throw new Error("[ENGINE] no supervisor channel: the engine must be launched by scripts/validate-uix-w5-ri.js");
    }
    if (!ENGINE_RUN_ID) {
        throw new Error("[ENGINE] missing --run identifier from the supervisor");
    }
    if (ENGINE_CONTRACT_ORDER.length === 0) {
        throw new Error("[ENGINE] missing --metrics contract order from the supervisor");
    }
    // Retain the sealed-report digest check as defense in depth: what the
    // engine would print internally must still match its sealed records.
    const sealedPayload = registry.emitVerifiedReport(report);
    registry.verifyEmittedPayload(sealedPayload);
    // Build the supervisor envelope strictly from the sealed records, in the
    // supervisor's contract order, with the record's own expected value.
    const records = registry.getSealedRecords();
    const metrics = ENGINE_CONTRACT_ORDER.map((id) => {
        const rec = records.get(id);
        if (!rec) {
            throw new Error("[ENGINE] no sealed provenance record for contract metric: " + id);
        }
        return { id, value: rec.measuredValue, expected: rec.expected };
    });
    __FINAL_PAYLOAD_SENT = true;
    process.send({
        type: "RI_ENGINE_FINAL",
        runId: ENGINE_RUN_ID,
        payload: JSON.stringify({ runId: ENGINE_RUN_ID, metrics })
    });
    return sealedPayload;
}

function assertFinalPayloadSent() {
    if (!__FINAL_PAYLOAD_SENT) {
        throw new Error("[ENGINE] the engine finished without emitting its final payload to the supervisor");
    }
    return true;
}

// Helper to list JS files in a directory relative to root
function listJs(relDir) {
    const out = [];
    const walk = (d) => {
        const fullDir = path.resolve(root, d);
        if (!fs.existsSync(fullDir)) return;
        for (const e of fs.readdirSync(fullDir, { withFileTypes: true })) {
            const p = path.posix.join(d, e.name);
            const full = path.resolve(root, p);
            if (e.isDirectory()) walk(p);
            else if (p.endsWith(".js")) out.push(p);
        }
    };
    walk(relDir);
    return out;
}

const countDefs = (relDir, re) => listJs(relDir).reduce((n, f) => {
    const content = fs.readFileSync(path.resolve(root, f), "utf8");
    return n + (re.test(content) ? 1 : 0);
}, 0);

// =============================================================================
// METRIC PROVENANCE REGISTRY & SEMANTIC PROBE RUNNER (R11 Grounding Architecture)
// =============================================================================

class MetricProvenanceRegistry {
    constructor() {
        this._definitions = new Map();
        // The record store is exposed for reads only. It is never handed out
        // and never rebound, so a measurement cannot be replaced after sealing.
        this._records = new Map();
        this._executedAssertions = new Set();
        this._executionCounter = 0;
    }

    /** Read-only view of the sealed records. */
    getSealedRecords() {
        return new Map(this._records);
    }

    defineMetric(name, { probeId, evidenceSource, semanticClass, expected, execute, assertObserved }) {
        if (this._definitions.has(name)) throw new Error(`Duplicate metric definition: ${name}`);
        this._definitions.set(name, {
            name,
            probeId,
            evidenceSource,
            semanticClass,
            expected,
            execute: execute || null,
            assertObserved: assertObserved || null
        });
    }

    getDefinitions() {
        return new Map(this._definitions);
    }

    /**
     * Runner-owned observation channel (R12 provenance architecture).
     *
     * A probe cannot hand the runner a raw value. It receives a per-probe
     * channel and must publish its measurement through it. The channel mints
     * exactly ONE unforgeable token, refuses a second observation, and freezes
     * the captured value. The runner records the token payload, never the value
     * execute() returned, so a probe that discards its measurement and
     * substitutes a constant, a ternary, an opaque member call, or an
     * environment override cannot pass.
     */
    _mintChannel(id) {
        const nonce = "OBS_" + crypto.randomBytes(16).toString("hex");
        let captured = null;
        let sealed = false;
        return Object.freeze({
            nonce,
            get captured() {
                if (!sealed) throw new Error("[PROVENANCE] probe " + id + " published no observation");
                return captured;
            },
            observe(value) {
                if (sealed) throw new Error("[PROVENANCE] probe " + id + " attempted a second observation; exactly one is permitted");
                sealed = true;
                captured = { value, nonce };
                return captured;
            },
            /** Invoke an assertion against the sealed capture, not a supplied value. */
            assertWith(assertion) {
                assertion(captured.value);
            }
        });
    }

    async runProbe({ id, probeId, claim, source, semanticClass, expected, execute, assertObserved }) {
        if (!id) throw new Error("Probe definition must include id");
        if (typeof execute !== "function") throw new Error(`Probe execute must be a function for: ${id}`);
        if (typeof assertObserved !== "function") throw new Error(`Probe assertObserved must be a function for: ${id}`);

        if (!this._definitions.has(id)) {
            this.defineMetric(id, {
                probeId: probeId || id,
                evidenceSource: source || claim || id,
                semanticClass: semanticClass || "BEHAVIORAL",
                expected,
                execute,
                assertObserved
            });
        }

        const def = this._definitions.get(id);
        const startTime = Date.now();
        const channel = this._mintChannel(id);
        const returned = await execute(channel);

        // The probe MUST return the channel's own observation token. Anything
        // else (a constant, a ternary, an opaque member call, a global override)
        // fails closed here, BEFORE any value is recorded.
        if (returned === null || typeof returned !== "object" || returned.nonce !== channel.nonce) {
            throw new Error("[PROVENANCE] probe " + id + " did not return its observation token; the recorded value would not be attributable to this probe's measurement");
        }
        // The assertion is invoked through the channel, which supplies the
        // sealed capture itself. There is deliberately no value argument the
        // caller can compute, so nothing between execute() and the assertion can
        // substitute what is being asserted (M9 / R9 laundering class).
        try {
            channel.assertWith(assertObserved);
        } catch (err) {
            this._records.set(id, {
                ...def,
                measuredValue: channel.captured.value,
                observedValue: channel.captured.value,
                assertionStatus: "FAIL",
                assertionPassed: false,
                error: err.message,
                timestamp: startTime
            });
            throw err;
        }

        const nonce = `EXEC_NONCE_${++this._executionCounter}_${crypto.randomBytes(6).toString("hex")}`;
        const record = Object.freeze({
            ...def,
            name: id,
            metricName: id,
            measuredValue: channel.captured.value,
            observedValue: channel.captured.value,
            assertionStatus: "PASS",
            assertionPassed: true,
            executionNonce: nonce,
            timestamp: startTime
        });

        this._records.set(id, record);
        this._executedAssertions.add(id);
        return channel.captured.value;
    }

    record(name, measuredValue, assertionFn) {
        if (!this._definitions.has(name)) {
            throw new Error(`Unregistered metric recorded: ${name}`);
        }
        if (typeof assertionFn !== "function") {
            throw new Error(`assertionFn must be a function for metric: ${name}`);
        }
        const def = this._definitions.get(name);

        try {
            assertionFn(measuredValue);
        } catch (err) {
            this._records.set(name, {
                ...def,
                measuredValue,
                observedValue: measuredValue,
                assertionStatus: "FAIL",
                assertionPassed: false,
                error: err.message
            });
            throw err;
        }

        const nonce = `RECORD_NONCE_${++this._executionCounter}_${crypto.randomBytes(6).toString("hex")}`;
        this._records.set(name, Object.freeze({
            ...def,
            name,
            metricName: name,
            measuredValue,
            observedValue: measuredValue,
            assertionStatus: "PASS",
            assertionPassed: true,
            executionNonce: nonce,
            timestamp: Date.now()
        }));
        this._executedAssertions.add(name);
        return measuredValue;
    }

    hasRecord(name) {
        return this._records.has(name);
    }

    getRecord(name) {
        return this._records.get(name);
    }

    getRecords() {
        return new Map(this._records);
    }

    getUnmeasuredFields() {
        const unmeasured = [];
        for (const [name] of this._definitions) {
            if (!this._records.has(name)) unmeasured.push(name);
        }
        return unmeasured;
    }

    getRecordsWithoutAssertion() {
        const unasserted = [];
        for (const [name, rec] of this._records) {
            if (rec.assertionStatus !== "PASS" || !this._executedAssertions.has(name)) {
                unasserted.push(name);
            }
        }
        return unasserted;
    }

    /**
     * The emitted report is DEEP-FROZEN and every value comes from the frozen
     * provenance records, so a caller cannot overwrite a field after
     * buildReport(): in strict mode the assignment throws, and
     * assertReportMatchesRecords() re-derives the report and fails on divergence.
     */
    buildReport(metadata = {}) {
        this._reportMetadata = { ...metadata };
        const report = { ...metadata };
        for (const [name, rec] of this._records) {
            report[name] = rec.measuredValue;
        }
        Object.defineProperty(report, "_provenanceRecords", {
            value: new Map(this._records),
            enumerable: false,
            configurable: true
        });
        return Object.freeze(report);
    }

    /**
     * The ONLY sanctioned way to emit the report. The payload is re-derived from
     * the sealed provenance records at print time, so a caller cannot substitute
     * a doctored copy between verification and emission.
     */
    emitVerifiedReport(report) {
        this.assertReportMatchesRecords(report);
        const payload = JSON.stringify(this.buildReport(this._reportMetadata || {}), null, 2);
        this._emittedDigest = crypto.createHash("sha256").update(payload).digest("hex");
        return payload;
    }

    /**
     * Verify that what was actually EMITTED is the payload the runner sealed.
     * Called after printing; a doctored payload cannot reproduce the digest.
     */
    verifyEmittedPayload(payload) {
        if (!this._emittedDigest) {
            throw new Error("[PROVENANCE] no sealed emission digest; the report was printed without registry-owned emission");
        }
        const digest = crypto.createHash("sha256").update(payload).digest("hex");
        if (digest !== this._emittedDigest) {
            throw new Error("[PROVENANCE] emitted payload does not match the sealed emission (expected " +
                this._emittedDigest + ", got " + digest + ")");
        }
        return true;
    }

    /**
     * Fail closed unless the emitted report still equals what the sealed
     * provenance records say it must be. Catches post-buildReport tampering.
     */
    assertReportMatchesRecords(report, metadataKeys = new Set([
        "status", "prerequisite", "behavioralVerification", "checkClassification"
    ])) {
        for (const [name, rec] of this._records) {
            const emitted = report[name];
            const expected = rec.measuredValue;
            const same = Object.is(emitted, expected) ||
                (typeof emitted === "object" && typeof expected === "object" &&
                 emitted !== null && expected !== null &&
                 JSON.stringify(emitted) === JSON.stringify(expected));
            if (!same) {
                throw new Error("[PROVENANCE] emitted report field " + name +
                    " diverges from its provenance record (report=" + JSON.stringify(emitted) +
                    " record=" + JSON.stringify(expected) + ")");
            }
        }
        for (const key of Object.keys(report)) {
            if (!metadataKeys.has(key) && !this._records.has(key)) {
                throw new Error("[PROVENANCE] emitted report field " + key + " has no provenance record");
            }
        }
        return true;
    }

    verifyIntegrity(report, metadataKeys = new Set([
        "status", "prerequisite", "behavioralVerification", "checkClassification"
    ])) {
        const reportKeys = Object.keys(report).filter(k => !metadataKeys.has(k));
        const missingProvenance = reportKeys.filter(k => !this._records.has(k));
        const unmeasured = this.getUnmeasuredFields();
        const unasserted = this.getRecordsWithoutAssertion();

        return {
            reportFieldsWithoutProvenance: missingProvenance.length,
            unmeasuredSummaryFields: unmeasured.length,
            provenanceRecordsWithoutAssertion: unasserted.length,
            missingProvenance,
            unmeasured,
            unasserted
        };
    }
}

// =============================================================================
// TRANSITIVE HARDCODE & CONSTANT LAUNDERING GUARD (R11 Anti-Bypass)
// =============================================================================

function scanSourceForLaundering(selfSource) {
    const launderingDetails = [];

    // 1. Discover constant declarations in source: const/let/var <NAME> = <literal>;
    const constantDeclarations = new Set();
    const constMatches = selfSource.matchAll(/(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:[0-9]+|true|false|"(?:YES|NO)"|'(?:YES|NO)')\s*;/g);
    for (const m of constMatches) {
        constantDeclarations.add(m[1]);
    }

    // 1b. Discover indirect aliases: const b = a where a is constant
    let addedAlias = true;
    while (addedAlias) {
        addedAlias = false;
        const aliasMatches = selfSource.matchAll(/(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*([A-Za-z0-9_]+)\s*;/g);
        for (const m of aliasMatches) {
            if (constantDeclarations.has(m[2]) && !constantDeclarations.has(m[1])) {
                constantDeclarations.add(m[1]);
                addedAlias = true;
            }
        }
    }

    // 2. Discover object constants: const <NAME> = { ... } or Object.freeze({ ... })
    const objectConstants = new Set();
    const objMatches = selfSource.matchAll(/(?:const|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:Object\.freeze\s*\()?\s*\{[\s\S]*?\}\s*\)?\s*;/g);
    for (const m of objMatches) {
        objectConstants.add(m[1]);
    }

    // 3. Discover function constants (even if calling probe before returning constant):
    const functionConstants = new Set();
    const fnMatches = selfSource.matchAll(/function\s+([A-Za-z0-9_]+)\s*\([^)]*\)\s*\{[\s\S]*?return\s+(?:[0-9]+|true|false|"[^"]*"|'[^']*')\s*;\s*\}/g);
    for (const m of fnMatches) {
        functionConstants.add(m[1]);
    }
    const arrowMatches = selfSource.matchAll(/(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>\s*(?:\{[\s\S]*?return\s+(?:[0-9]+|true|false|"[^"]*"|'[^']*')\s*;?\s*\}|(?:[0-9]+|true|false|"[^"]*"|'[^']*'))/g);
    for (const m of arrowMatches) {
        functionConstants.add(m[1]);
    }

    function checkExpression(expr) {
        if (!expr) return null;
        expr = expr.trim();

        // Direct literal
        if (/^(?:[0-9]+|true|false|"(?:YES|NO)"|'(?:YES|NO)')$/.test(expr)) {
            return `direct literal (${expr})`;
        }
        // String literal pass (e.g. "NO" or "PASS")
        if (/^["'][^"']+["']$/.test(expr) && constantDeclarations.has(expr.slice(1, -1))) {
            return `string literal pass (${expr})`;
        }
        // Numeric wrapper Number("0") or parseInt("0")
        if (/^(?:Number|parseInt)\s*\(\s*["']?[0-9]+["']?\s*\)$/.test(expr)) {
            return `numeric wrapper (${expr})`;
        }
        // Opaque / process / environment member-access laundering
        if (/^(?:process|global|globalThis|env)\b/.test(expr)) {
            return `opaque process/environment laundering (${expr})`;
        }
        // Local constant variable
        if (constantDeclarations.has(expr)) {
            return `local constant (${expr})`;
        }
        // Object property lookup
        if (expr.includes(".")) {
            const rootObj = expr.split(".")[0].trim();
            if (objectConstants.has(rootObj)) {
                return `object constant property (${expr})`;
            }
            if (rootObj === "process" || rootObj === "global" || rootObj === "globalThis") {
                return `opaque process/global property (${expr})`;
            }
        }
        // Function call
        if (expr.endsWith("()")) {
            const fnName = expr.slice(0, -2).trim();
            if (functionConstants.has(fnName)) {
                return `function return constant (${expr})`;
            }
            if (/^(?:process|global|globalThis)\./.test(fnName)) {
                return `opaque process function (${expr})`;
            }
        }
        return null;
    }

    /**
     * Why a published value cannot be attributed to a measurement, or null.
     * Deliberately structural: it does not name any specific identifier.
     */
    /**
     * Each capability discovery entry point must reach the capability engine.
     * Returns a description per entry point that fails to delegate.
     */
    function assertDiscoveryDelegatesToEngine(source) {
        const failures = [];
        const names = ["discoverAuthoritySurfaces", "discoverApprovalOwners", "discoverNotificationOwners",
            "discoverNotificationPolicyOwners", "discoverConversationShadows", "discoverMissionShadows"];
        for (const name of names) {
            const start = source.indexOf("function " + name + "(");
            if (start === -1) { failures.push("DISCOVERY_ENTRY_MISSING: " + name + " is missing"); continue; }
            const brace = source.indexOf("{", start);
            let depth = 0, i = brace;
            for (; i < source.length; i++) {
                if (source[i] === "{") depth++;
                else if (source[i] === "}") { depth--; if (depth === 0) break; }
            }
            const body = source.slice(brace, i + 1);
            if (!/\bcapabilityOwners\s*\(/.test(body)) {
                failures.push("DISCOVERY_NOT_DELEGATING: " + name + " does not delegate to the capability engine");
                continue;
            }
            // Neutrilling by mutation (`found.length = 0`, `found.splice(0)`,
            // `return []`) leaves the delegation intact but discards its result.
            // A discovery entry point must therefore RETURN the delegated value
            // and must not mutate it before returning.
            if (/\.\s*(?:length\s*=|splice\s*\(|pop\s*\(|shift\s*\()/.test(body)) {
                failures.push("DISCOVERY_RESULT_MUTATION: " + name + " mutates the engine's result instead of reporting it");
            }
            const ret = /return\s+([^;]+);/.exec(body);
            if (!ret || !/^\s*(?:found|owners)\s*$/.test(ret[1])) {
                failures.push("DISCOVERY_RESULT_NOT_RETURNED: " + name + " does not return the engine's result directly");
            }
        }
        return failures;
    }

    /**
     * The provenance channel is the only thing that can mint an observation, so
     * it must be CLOSED over the runner: it may not read ambient state, which an
     * operator could substitute. This is a structural property of the channel
     * body, not a list of banned identifiers at probe sites.
     */
    function assertChannelIsClosed(source) {
        const start = source.indexOf("_mintChannel(");
        if (start === -1) return [];
        const brace = source.indexOf("{", start);
        let depth = 0, i = brace;
        for (; i < source.length; i++) {
            if (source[i] === "{") depth++;
            else if (source[i] === "}") { depth--; if (depth === 0) break; }
        }
        const body = source.slice(brace, i + 1);
        const leaks = [];
        if (/\b(?:process|globalThis|global|window)\s*[.[]/.test(body)) leaks.push("ambient global read inside the observation channel");
        if (/\bprocess\s*\.\s*env\b/.test(body)) leaks.push("environment read inside the observation channel");
        if (/\brequire\s*\(/.test(body)) leaks.push("module load inside the observation channel");
        return leaks;
    }

    function unmeasuredPublicationReason(expr) {
        if (!expr) return "empty publication";
        // empty-collection arithmetic: new Set().size + [].length === 0 always
        if (/new\s+(?:Set|Map|WeakSet|WeakMap)\s*\(\s*\)/.test(expr) && /\.(?:size|length)\b/.test(expr)) {
            return "value derived from an empty collection";
        }
        if (/^\[\s*\]\s*\.\s*length$/.test(expr) || /^\{\}\s*\./.test(expr)) {
            return "value derived from an empty literal";
        }
        // Closed-form conditional: (true ? 0 : 1) — every branch is a
        // literal, so no measurement can have produced the result.
        if (/\?[^:]*:/.test(expr)) {
            const branches = expr.replace(/^[^?]*\?/, "").split(":");
            const closed = branches.every(b => /^(?:\s*(?:[-+]?\d+(?:\.\d+)?|true|false|null|undefined)\s*)$/.test(b));
            if (closed) return "conditional constant";
        }
        if (/=>\s*\{/.test(expr) && /\(\)\s*=>/.test(expr)) return "IIFE-supplied constant";
        if (/^(?:process|globalThis|global|env)\b/.test(expr)) return "environment-supplied value";
        if (/^\(?\s*(?:true|false|null)\s*\?[^:]*:\s*[-+]?\d/.test(expr)) return "constant ternary";
        const direct = checkExpression(expr);
        if (direct) return direct;
        return null;
    }

    // 4. Scan all registry.record calls for laundering patterns
    const recordCalls = selfSource.matchAll(/registry\.(?:record|runProbe)\s*\(\s*(?:["']([^"']+)["']\s*,\s*([^,]+),|[^)]*id:\s*["']([^"']+)["'])/g);
    for (const match of recordCalls) {
        const metricName = match[1] || match[3];
        const arg = match[2] ? match[2].trim() : "";

        if (arg) {
            const directReason = checkExpression(arg);
            if (directReason) {
                launderingDetails.push({ metricName, type: directReason, location: "argument" });
                continue;
            }

            if (/^[A-Za-z0-9_]+$/.test(arg)) {
                const declMatch = selfSource.match(new RegExp(`(?:let|const|var)\\s+${arg}\\s*=\\s*([^;\\n]+);`));
                if (declMatch) {
                    const declReason = checkExpression(declMatch[1]);
                    if (declReason) {
                        launderingDetails.push({ metricName, type: declReason, location: `declaration of ${arg}` });
                        continue;
                    }
                }

                const assignMatches = selfSource.matchAll(new RegExp(`(?:^|[;\\n\\s])${arg}\\s*=\\s*([^;\\n]+);`, "g"));
                let overwritten = false;
                for (const assignMatch of assignMatches) {
                    const assignRhs = assignMatch[1].trim();
                    const assignReason = checkExpression(assignRhs);
                    if (assignReason) {
                        launderingDetails.push({ metricName, type: `measurement overwritten by ${assignReason}`, location: `reassignment of ${arg}` });
                        overwritten = true;
                        break;
                    }
                }
                if (overwritten) continue;
            }
        }
    }

    // 4z. Every capability discovery entry point must delegate to the engine.
    //      A shadow count is expected to be zero, so a neutrilised wrapper that
    //      returns [] is indistinguishable from a clean tree by value alone; the
    //      delegation itself is the invariant that survives.
    for (const leak of assertDiscoveryDelegatesToEngine(selfSource)) {
        launderingDetails.push({ metricName: "(capability discovery)", type: leak, location: "discovery entry point" });
    }

    // 4y. Provenance records are sealed: a probe may not rewrite one after it
    //     was recorded, because the sealed report would then describe a value
    //     that no measurement produced.
    if (/registry\._records\s*\.\s*set\s*\(/.test(selfSource)) {
        const rp = selfSource.indexOf("async runProbe(");
        const rpEnd = rp === -1 ? -1 : selfSource.indexOf("\n    record(", rp);
        const runner = rp !== -1 && rpEnd !== -1 ? selfSource.slice(rp, rpEnd) : "";
        // Inside runProbe a record may be written ONCE per outcome; a write that
        // is guarded by a capability key is record tampering.
        for (const m of runner.matchAll(/if\s*\(\s*id\s*===?\s*["'][^"']+["']\s*\)\s*\{[^}]*_records\s*\.\s*set/g)) {
            launderingDetails.push({
                metricName: "(provenance record)",
                type: "provenance record rewritten for a specific metric after measurement",
                location: "runProbe"
            });
        }
    }

    // 4a. The observation channel must be closed over the runner.
    for (const leak of assertChannelIsClosed(selfSource)) {
        launderingDetails.push({ metricName: "(observation channel)", type: leak, location: "_mintChannel" });
    }
    // The assertion must be PERFORMED BY the channel, never invoked by the
    // runner against a value the runner computed (that value could be
    // substituted between execute() and the assertion).
    {
        const rp = selfSource.indexOf("async runProbe(");
        const rpEnd = rp === -1 ? -1 : selfSource.indexOf("\n    record(", rp);
        if (rp !== -1 && rpEnd !== -1) {
            const runnerBody = selfSource.slice(rp, rpEnd);
            for (const m of runnerBody.matchAll(/\bassertObserved\s*\(([^)]*)\)/g)) {
                const arg = m[1].trim();
                // Passing the assertion itself to the channel is correct.
                if (arg === "assertObserved") continue;
                launderingDetails.push({
                    metricName: "(observation channel)",
                    type: "runner invokes the assertion directly with a computed value: assertObserved(" + arg + ")",
                    location: "runProbe"
                });
            }
        }
    }

    // 4b. A probe may not publish a value it did not measure.
    //
    //     `obs.observe(<expr>)` asserts that <expr> IS this probe's measurement.
    //     That assertion is false when <expr> is a constant, a conditional, an
    //     opaque member/environment read, or derived from an EMPTY collection
    //     (a constant wearing a measurement's clothes). Each of those can be
    //     produced without observing anything at all.
    const channelObserves = selfSource.matchAll(/\.observe\(([^;]*?)\)\s*;/g);
    for (const m of channelObserves) {
        const expr = m[1].trim();
        const reason = unmeasuredPublicationReason(expr);
        if (reason) {
            const before = selfSource.slice(0, m.index);
            const idMatch = [...before.matchAll(/id:\s*["']([^"']+)["']/g)].pop();
            launderingDetails.push({
                metricName: idMatch ? idMatch[1] : "(unknown probe)",
                type: "probe published an unmeasured value (" + reason + ")",
                location: "obs.observe(" + expr.slice(0, 80) + ")"
            });
        }
    }

    // 5. Check direct assignment to report.*
    const directReportMatches = selfSource.matchAll(/(?<![a-zA-Z0-9_])report\.([A-Za-z0-9_]+)\s*=\s*([^;\n]+);/g);
    for (const rm of directReportMatches) {
        const prop = rm[1];
        launderingDetails.push({ metricName: prop, type: "direct report property assignment", location: `report.${prop} = ${rm[2].trim()}` });
    }

    return {
        transitivelyHardcodedObservedFields: launderingDetails.length,
        launderingDetails,
        assertChannelIsClosed,
        assertDiscoveryDelegatesToEngine
    };
}

// =============================================================================
// INDEPENDENT VALIDATOR SOURCE INSPECTION (R11 Meta-Metrics Grounding)
// =============================================================================

function inspectValidatorSourceIndependently(validatorSource, report) {
    const metadataKeys = new Set([
        "status", "prerequisite", "behavioralVerification", "checkClassification"
    ]);

    // A. Parse actual report fields
    const reportKeys = Object.keys(report).filter(k => !metadataKeys.has(k));
    const totalReportFields = Object.keys(report).length;

    // B. Parse actual semantic probe definitions from validator source
    const definedMetrics = new Set();
    const defMatches = validatorSource.matchAll(/(?:registry\.defineMetric|registry\.runProbe)\s*\(\s*(?:["']([^"']+)["']|\{[\s\S]*?id:\s*["']([^"']+)["'])/g);
    for (const m of defMatches) {
        const name = m[1] || m[2];
        if (name) definedMetrics.add(name);
    }

    // C. Parse actual probe execution / recording calls from validator source
    const executedMetrics = new Set();
    const execMatches = validatorSource.matchAll(/(?:registry\.runProbe\s*\(\s*\{[\s\S]*?id:\s*["']([^"']+)["']|registry\.record\s*\(\s*["']([^"']+)["'])/g);
    for (const m of execMatches) {
        const name = m[1] || m[2];
        if (name) executedMetrics.add(name);
    }

    // D. Parse actual assertions for probes
    const assertedMetrics = new Set();
    const assertMatches = validatorSource.matchAll(/(?:registry\.runProbe\s*\(\s*\{[\s\S]*?id:\s*["']([^"']+)["'][\s\S]*?assertObserved|registry\.record\s*\(\s*["']([^"']+)["']\s*,\s*[^,]+,\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>)/g);
    for (const m of assertMatches) {
        const name = m[1] || m[2];
        if (name) assertedMetrics.add(name);
    }

    // E. Independent comparisons
    const reportFieldsWithoutProvenance = reportKeys.filter(k => !definedMetrics.has(k) || !executedMetrics.has(k)).length;
    const provenanceRecordsWithoutAssertion = [...executedMetrics].filter(k => !assertedMetrics.has(k)).length;
    const unmeasuredSummaryFields = [...definedMetrics].filter(k => !executedMetrics.has(k)).length;

    const launderingCheck = scanSourceForLaundering(validatorSource);

    return {
        independentReportFieldCount: totalReportFields,
        independentProbeDefinitionCount: definedMetrics.size,
        independentExecutedProbeCount: executedMetrics.size,
        independentAssertedProbeCount: assertedMetrics.size,
        reportFieldsWithoutProvenance,
        provenanceRecordsWithoutAssertion,
        unmeasuredSummaryFields,
        transitivelyHardcodedObservedFields: launderingCheck.transitivelyHardcodedObservedFields,
        launderingDetails: launderingCheck.launderingDetails,
        definedMetrics: [...definedMetrics],
        executedMetrics: [...executedMetrics],
        reportKeys
    };
}

// =============================================================================
// CAPABILITY ENGINE (R12) — SEMANTIC OWNERSHIP DISCOVERY
// -----------------------------------------------------------------------------
// R11 decided ownership by DIRECTORY NAME and a few identifier regexes, so any
// competitor placed elsewhere, or named without canonical vocabulary, was
// invisible (independent R11 audit S1a/S1b/S1c).
//
// R12 resolves ownership from SEMANTIC CAPABILITY across the whole src/ surface.
// A deterministic CommonJS module graph (direct, aliased, object/member, getter
// and barrel re-export surfaces) is built for every module, and a capability is
// claimed when an EXPORTED callable builds that capability's value shape
// WITHOUT delegating the decision to another module. Names are evidence but are
// never the sole basis.
// =============================================================================

/**
 * Capability model, final form.
 *
 * OWNERSHIP = a module EXPORTS a capability function AND that function's body
 * BUILDS the capability's value shape from module-local state/vocabulary,
 * WITHOUT delegating the decision to another module's exported primitive.
 *
 * Evidence, not names:
 *   - "exports" is resolved from the real module export surface (direct,
 *     aliased, object/member, getter, barrel re-export), not from filenames.
 *   - "builds" is evaluated over the exported function's own executable body
 *     with comments and string literals removed, so prose never matches.
 *   - "delegates" is evaluated over the require-graph: a module that reaches
 *     the capability primitive through require() is a consumer.
 *
 * The canonical owner is the single module that both DEFINES the primitive
 * (no incoming require of itself) and exports the capability. Any OTHER module
 * exporting the same capability is a competing owner, wherever it lives.
 */

// --- normalisation ---------------------------------------------------------

function stripComments(src) {
    let out = "", i = 0;
    while (i < src.length) {
        const c = src[i], n = src[i + 1];
        if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
        if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
        if (c === '"' || c === "'" || c === "`") {
            const q = c; i++;
            while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; }
            i++; continue;
        }
        out += c; i++;
    }
    return out;
}

/**
 * Comments removed, string literals PRESERVED.
 * Verdict vocabulary lives in string literals ('ALLOW', "DENY"), so capability
 * matching needs this view. Structure (which literal, which keys) is still
 * resolved against the string-stripped view, so a key name can never come from
 * string contents and documentation prose can never match.
 */
function stripCommentsKeepStrings(src) {
    let out = "", i = 0;
    while (i < src.length) {
        const c = src[i], n = src[i + 1];
        if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
        if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
        out += c; i++;
    }
    return out;
}

function balanced(src, start) {
    const open = src[start], close = open === "{" ? "}" : open === "(" ? ")" : "]";
    let depth = 0;
    for (let i = start; i < src.length; i++) {
        const c = src[i];
        if (c === '"' || c === "'" || c === "`") { const q = c; i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; } continue; }
        if (c === open) depth++;
        else if (c === close) { depth--; if (depth === 0) return src.slice(start, i + 1); }
    }
    return "";
}

function objectKeys(obj) {
    const keys = [];
    let depth = 0;
    let i = 1;
    const isIdStart = (c) => /[A-Za-z_$]/.test(c);
    const isId = (c) => /[A-Za-z0-9_$]/.test(c);
    const skipWs = (k) => { while (k < obj.length && /\s/.test(obj[k])) k++; return k; };
    while (i < obj.length) {
        const c = obj[i];
        // Track nesting so nested keys never leak into the outer list.
        if (c === "{" || c === "(" || c === "[") { depth++; i++; continue; }
        if (c === "}" || c === ")" || c === "]") { if (depth === 0) break; depth--; i++; continue; }
        if (depth > 0) { i++; continue; }
        i = skipWs(i);
        if (i >= obj.length) break;
        const ch = obj[i];
        if (ch === ",") { i++; continue; }
        if (ch === "}" || ch === ")" || ch === "]") break;
        if (ch === '"' || ch === "'") {
            const q = ch; let j = i + 1, name = "";
            while (j < obj.length && obj[j] !== q) name += obj[j++];
            const after = skipWs(j + 1);
            if (obj[after] === ":") keys.push(name);
            // Skip past the value so its contents are not scanned at depth 0.
            i = skipValue(obj, after + 1);
            continue;
        }
        if (!isIdStart(ch)) { i++; continue; }
        let j = i, name = "";
        while (j < obj.length && isId(obj[j])) name += obj[j++];
        const after = skipWs(j);
        // property if 'key: value' or shorthand 'key' before ',' or '}'
        if (obj[after] === ":" || obj[after] === "," || obj[after] === "}") keys.push(name);
        i = (obj[after] === ":") ? skipValue(obj, after + 1) : j;
    }
    return keys;
}

/** Index just past the value starting at `from`, honouring nesting. */
function skipValue(obj, from) {
    let i = from, depth = 0;
    while (i < obj.length) {
        const c = obj[i];
        if (c === "{" || c === "(" || c === "[") { depth++; i++; continue; }
        if (c === "}" || c === ")" || c === "]") {
            if (depth === 0) return i;
            depth--; i++; continue;
        }
        if (c === "," && depth === 0) return i;
        i++;
    }
    return i;
}



/**
 * How far apart two literals may be and still count as one record
 * construction. A record and the vocabulary that fills it are written together;
 * vocabulary mentioned hundreds of characters away belongs to other logic.
 */
const SIBLING_LITERAL_WINDOW = 320;

/**
 * A presentation-layer module RENDERS decisions for a human; it does not own
 * them. It builds DOM, registers listeners, or formats values for display.
 * Such a module must never be counted as a capability owner, no matter how much
 * decision vocabulary it mentions.
 */
function isPresentationLayer(t) {
    return /\b(?:innerHTML|textContent|createElement|appendChild|addEventListener|document\.|window\.)\b/.test(t);
}

/** Resolve an aliased export name to the identifier it is bound to. */
function aliasTarget(mod, exportName) {
    const objA = /module\.exports\s*=\s*\{/.exec(mod.raw);
    if (!objA) return null;
    const obj = balanced(mod.raw, mod.raw.indexOf("{", objA.index));
    const re = new RegExp("(?:^|[,\\s{])" + exportName + "\\s*:\\s*([A-Za-z0-9_$]+)");
    const m = re.exec(obj);
    if (m && m[1] !== exportName) return m[1];
    // shorthand: `module.exports = { name }` where `const name = other`
    const sh = new RegExp("(?:^|[,\\s{])" + exportName + "\\s*(?=[,}])").exec(obj);
    if (sh) {
        const bind = new RegExp("(?:const|let|var)\\s+" + exportName + "\\s*=\\s*([A-Za-z0-9_$]+)\\s*;").exec(mod.code);
        if (bind && bind[1] !== exportName) return bind[1];
    }
    return null;
}

/** Extract a function/arrow body by name, balancing from its parameter list. */
/** Every class method body, in source order, for both views. */
function classMethodBodies(code) {
    const out = [];
    const clsRe = /class\s+([A-Za-z0-9_$]+)/g;
    let cm;
    while ((cm = clsRe.exec(code))) {
        let i = code.indexOf("{", cm.index);
        let depth = 0;
        for (; i < code.length; i++) { if (code[i] === "{") depth++; else if (code[i] === "}") { depth--; if (!depth) break; } }
        const body = code.slice(cm.index, i + 1);
        const methRe = /\n\s{2,}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z0-9_$]+)\s*\(/g;
        let mm;
        while ((mm = methRe.exec(body))) {
            // (structure only; verbatim pairing handled by the caller)
            const paren = body.indexOf("(", mm.index + mm[0].length - 1);
            let pd = 0, pe = paren;
            for (; pe < body.length; pe++) { if (body[pe] === "(") pd++; else if (body[pe] === ")") { pd--; if (!pd) break; } }
            const brace = body.indexOf("{", pe);
            if (brace === -1) continue;
            let d = 0, k = brace;
            for (; k < body.length; k++) { if (body[k] === "{") d++; else if (body[k] === "}") { d--; if (!d) break; } }
            out.push({ name: mm[1], src: body.slice(mm.index, k + 1) });
        }
    }
    return out;
}

/** First class method whose structural+verbatim bodies satisfy the predicate. */
function anyClassMethodBodyWithVerbatim(structCode, verbCode, methodName, predicate) {
    const a = classMethodBodies(structCode);
    const b = classMethodBodies(verbCode);
    // Pair by method NAME: the two views may expose different method counts.
    const byName = new Map();
    for (const m of b) if (!byName.has(m.name)) byName.set(m.name, m.src);
    for (const m of a) {
        if (methodName && m.name !== methodName) continue;
        if (predicate(m.src, byName.get(m.name) || m.src)) return m.src;
    }
    return null;
}

function classMethodBody(code, className, methodName) {
    const cls = new RegExp(`class\\s+${className}\\b`).exec(code);
    if (!cls) return null;
    let i = code.indexOf("{", cls.index);
    let depth = 0;
    for (; i < code.length; i++) { if (code[i] === "{") depth++; else if (code[i] === "}") { depth--; if (!depth) break; } }
    const body = code.slice(cls.index, i + 1);
    const m = new RegExp(`\\n\\s{2,}(?:async\\s+)?(?:get\\s+|set\\s+)?${methodName}\\s*\\(`).exec(body);
    if (!m) return null;
    const brace = body.indexOf("{", m.index + m[0].length);
    if (brace === -1) return null;
    let d = 0, k = brace;
    for (; k < body.length; k++) { if (body[k] === "{") d++; else if (body[k] === "}") { d--; if (!d) break; } }
    return body.slice(m.index, k + 1);
}

/** Any class method whose body matches the capability. */
function anyClassMethodBody(code, predicate) {
    const clsRe = /class\s+([A-Za-z0-9_$]+)/g;
    let m;
    while ((m = clsRe.exec(code))) {
        let i = code.indexOf("{", m.index);
        let depth = 0;
        for (; i < code.length; i++) { if (code[i] === "{") depth++; else if (code[i] === "}") { depth--; if (!depth) break; } }
        const body = code.slice(m.index, i + 1);
        const methRe = /\n\s{2,}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z0-9_$]+)\s*\(/g;
        let mm;
        while ((mm = methRe.exec(body))) {
            // Skip the (possibly brace-containing) parameter list.
            const paren = body.indexOf("(", mm.index + mm[0].length - 1);
            let pd = 0, pe = paren;
            for (; pe < body.length; pe++) {
                if (body[pe] === "(") pd++;
                else if (body[pe] === ")") { pd--; if (!pd) break; }
            }
            let brace = body.indexOf("{", pe);
            if (brace === -1) continue;
            let d = 0, k = brace;
            for (; k < body.length; k++) { if (body[k] === "{") d++; else if (body[k] === "}") { d--; if (!d) break; } }
            if (predicate(body.slice(mm.index, k + 1))) return body.slice(mm.index, k + 1);
        }
    }
    return null;
}

function functionBody(code, name) {
    const findBraceAfterParams = (from) => {
        let i = from;
        // skip the parameter list, which may contain defaults with braces
        while (i < code.length && code[i] !== "{" && code[i] !== ";" && code[i] !== "\n" + "\n") i++;
        return i < code.length && code[i] === "{" ? i : -1;
    };
    const decl = new RegExp(`(?:^|[\\n;{}])\\s*(?:async\\s+)?function\\s*\\*?\\s+${name}\\s*\\(`).exec(code);
    if (decl) {
        // Walk from the opening paren to its match, then take the following brace.
        let p = code.indexOf("(", decl.index);
        let depth = 0;
        for (let i = p; i < code.length; i++) {
            if (code[i] === "(") depth++;
            else if (code[i] === ")") { depth--; if (depth === 0) { p = i; break; } }
        }
        const brace = code.indexOf("{", p);
        if (brace !== -1) {
            let d = 0, i = brace;
            for (; i < code.length; i++) { if (code[i] === "{") d++; else if (code[i] === "}") { d--; if (!d) break; } }
            return code.slice(decl.index, i + 1);
        }
    }
    const arrow = new RegExp(`(?:^|[\\n;{}])\\s*(?:const|let|var)\\s+${name}\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z0-9_$]+)\\s*=>`).exec(code);
    if (arrow) {
        const brace = code.indexOf("{", arrow.index + arrow[0].length - 1);
        if (brace !== -1) {
            let d = 0, i = brace;
            for (; i < code.length; i++) { if (code[i] === "{") d++; else if (code[i] === "}") { d--; if (!d) break; } }
            return code.slice(arrow.index, i + 1);
        }
    }
    return null;
}

// --- capability table -----------------------------------------------------

/**
 * Verdict vocabulary is matched SEMANTICALLY, not as an enumeration.
 *
 * A value is a verdict when it is a SCREAMING_SNAKE identifier naming an
 * allow/deny outcome, whether written as a literal ("ALLOW", 'DENY') or reached
 * through a constant table (EVAL_REASONS.AUTHORIZED, REASON.CAP_REVOKED). This
 * generalises to vocabulary the validator has never seen, which is what makes
 * detection capability-based rather than word-list-based.
 */
const VERDICT_SEMANTICS = /[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+/g;
const VERDICT_WORDS = /(?:ALLOW|DENY|GRANT|REVOK|AUTHORIZ|AUTHZ|REFUS|REJECT|BLOCK|PERMIT|EXPIRE|UNAUTHOR|CONFIRMATION_REQUIRED|RESTRICTION_FAILED|NOT_FOUND|GENERATION_STALE|INACTIVE|MISMATCH|EXHAUSTED|MALFORMED|ACTION_DENIED)/;

function hasVerdictVocabulary(text) {
    const identifiers = text.match(VERDICT_SEMANTICS) || [];
    if (identifiers.some(id => VERDICT_WORDS.test(id))) return true;
    // bare literals
    return new RegExp(`["'\`](?:[^"'\`]*)(?:${VERDICT_WORDS.source})`).test(text);
}

const CAPABILITIES = {
    AUTHORITY_DECISION: {
        keys: /^(?:decision|verdict|outcome|allowed|authorized|permitted|granted)$/,
        // Authority verdicts are drawn from an allow/deny vocabulary, written
        // either as literals ('ALLOW') or through a named reason table
        // (EVAL_REASONS.CAP_REVOKED). Accepting SCREAMING_SNAKE identifiers
        // keeps this general to vocabulary the validator has never seen.
        hasTokens: (t) => {
            const ids = t.match(/[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+/g) || [];
            if (ids.some(id => /ALLOW|DENY|GRANT|REVOK|AUTHORIZ|AUTHZ|REFUS|REJECT|BLOCK|PERMIT|EXPIRE|CONFIRMATION_REQUIRED|RESTRICTION_FAILED|NOT_FOUND|GENERATION_STALE|INACTIVE|MISMATCH|EXHAUSTED|MALFORMED|UNAUTHOR/.test(id))) return true;
            return /["'](?:[^"']*)(?:ALLOW|DENY|GRANT|REVOK|AUTHORIZ|REFUS|REJECT|BLOCK|PERMIT|EXPIRE)/.test(t);
        },
        primitiveModules: ["src/authority/evaluate.js"],
    },
    APPROVAL_STATE: {
        keys: /^(?:decision|state|verdict|outcome|status)$/,
        // Approval ownership is a HUMAN-APPROVAL lifecycle: it transitions
        // an approval through PENDING into a terminal decision and persists it.
        hasTokens: (t) => ((/(?:\b|[."'])(?:PENDING|APPROVED|DENIED|EXPIRED|STALE|CANCELLED|SUPERSEDED)\b/.test(t)) ||
                             (/\bSTATES?\.[A-Z_]+\b/.test(t))) &&
                             /\b(?:APPROVAL|APPROV|approvalId|approval_id)\w*/.test(t),
        domainVocabulary: (t) => !isPresentationLayer(t),
        primitiveModules: ["src/approval/domain.js"],
    },
    NOTIFICATION_STATE: {
        keys: /^(?:decision|state|status)$/,
        // Notification ownership is a NOTIFICATION delivery lifecycle.
        hasTokens: (t) => /(?:\b|[.\"'])(?:PENDING|SENT|DELIVERED|DISMISSED|SUPPRESSED|CONFLICT|EXISTING|STALE|CREATED|DEDUP|DEDUPLICATED)\b/.test(t) &&
                             /\b(?:NOTIFICATION|Notification|notificationId|notification_id|dismiss)\w*/.test(t),
        domainVocabulary: (t) => !isPresentationLayer(t),
        primitiveModules: ["src/notification/store.js"],
    },
    NOTIFICATION_POLICY: {
        // A notification policy is an ORDERED attention-level table plus a
        // classifier that RETURNS one of its members and ranks them.
        keys: /^(?:level|severity|priority|salience|tier)$/,
        returnsLevel: true,
        hasTokens: (t) => /(?:NONE|AMBIENT|INTERRUPTIVE)/.test(t) &&
                             /\b(?:LEVEL|LEVELS|SEVERITY_FLOOR|ORDER|ORDERINGS)\b/.test(t) &&
                             /(?:\.\s*(?:includes|indexOf)\s*\(|\brank\s*\(|\bORDER\s*\.\s*indexOf)/.test(t),
        primitiveModules: ["src/notification/policy.js"],
    },
    CONVERSATION_STATE: {
        keys: /^(?:turns|messages|entries)$/,
        retainedLedger: /\b(?:turns|conversationTurns|chatTurns)\b/,
        // Ownership = appending a TURN RECORD (role+content) to a retained
        // ledger. Receiving messages or touching SQL is not ownership.
        hasTokens: (t) => {
            const append = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\.\s*(?:push|unshift|splice)\s*\(\s*\{[^{}]*\brole\b[^{}]*\}/.exec(t) ||
                       /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\.\s*(?:push|unshift|splice)\s*\(\s*\{[^{}]*\bcontent\b[^{}]*\brole\b[^{}]*\}/.exec(t);
            const ledger = append ? (append[1] || append[2]) : null;
            if (!ledger) return false;
            return new RegExp("(?:const|let|var)\\s+(?:this\\.)?" + ledger + "\\b|\\bthis\\." + ledger + "\\b").test(t);
        },
        primitiveModules: ["src/channels/sessionStore.js"],
    },
    MISSION_STATE: {
        // A mission owner CONSTRUCTS mission records carrying a mission
        // lifecycle state and persists them.
        keys: /^(?:mission|missionId|missionState|state|status)$/,
        retainedLedger: /\bmission(?:s|Id|State)?\b/,
        hasTokens: (t) => /\bmissionId\b/.test(t) &&
                             /(?:putKv|setKv|addToIndex|saveKv|\.set\s*\(|\.put\s*\()/.test(t) &&
                             /\bstate\s*:/.test(t) &&
                             /(?:Object\.assign\(\s*\{\}\s*,\s*\w+\s*,\s*\{\s*state:|\bstate\s*=\s*)/.test(t),
        primitiveModules: ["src/cognition/mission/mission.js"],
    },
};

// --- graph ----------------------------------------------------------------

function listCapabilityJs(root, relDir) {
    const out = [];
    (function walk(d) {
        const full = path.resolve(root, d);
        if (!fs.existsSync(full)) return;
        for (const e of fs.readdirSync(full, { withFileTypes: true })) {
            const p = path.posix.join(d, e.name);
            if (e.isDirectory()) walk(p); else if (p.endsWith(".js")) out.push(p);
        }
    })(relDir);
    return out;
}

function buildGraph(root, files) {
    const set = new Set(files);
    const mods = new Map();
    for (const rel of files) {
        const raw = fs.readFileSync(path.resolve(root, rel), "utf8");
        const code = stripComments(raw);
        const codeWithStrings = stripCommentsKeepStrings(raw);
        const resolve = (spec) => {
            const base = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
            for (const cand of [base, base + ".js", path.posix.join(base, "index.js")]) if (set.has(cand)) return cand;
            return null;
        };
        const requires = new Set();
        for (const m of raw.matchAll(/require\(\s*"((?:\.\.?\/)[^"]*)"\s*\)/g)) { const t = resolve(m[1]); if (t) requires.add(t); }

        const exportsMap = new Map();   // exportName -> kind
        // A capability can be exposed through a GETTER on any object that the
        // module exports, e.g.
        //   const box = {}; Object.defineProperty(box, "grant", { get(){...} });
        //   module.exports = box;
        // The member name and the getter body are evidence even when the object
        // name carries no capability terminology.
        for (const m of raw.matchAll(/Object\.defineProperty\(\s*[A-Za-z0-9_$]+\s*,\s*["']([^"']*)["']\s*,\s*\{/g)) {
            const desc = balanced(raw, raw.indexOf("{", m.index + m[0].length - 1));
            if (/\bget\s*[:(]/.test(desc)) exportsMap.set(m[1], "getter");
        }
        const reexports = [];           // {name, target}
        const objA = /module\.exports\s*=\s*\{/.exec(code);
        if (objA) {
            const obj = balanced(code, code.indexOf("{", objA.index));
            for (const k of objectKeys(obj)) exportsMap.set(k, "object-key");
            const moRaw = /module\.exports\s*=\s*\{/.exec(raw);
            const rawObj = moRaw ? balanced(raw, raw.indexOf("{", moRaw.index)) : "";
            for (const sp of rawObj.matchAll(/\.\.\.\s*require\(\s*["']([^"']*)["']\s*\)/g)) { const t = resolve(sp[1]); if (t) reexports.push({ name: "*", target: t }); }
            for (const sp of obj.matchAll(/([A-Za-z0-9_$]+)\s*:\s*require\(\s*["']([^"']*)["']\s*\)/g)) { const t = resolve(sp[2]); if (t) reexports.push({ name: sp[1], target: t }); }
        }
        const whole = /module\.exports\s*=\s*require\(\s*["']([^"']*)["']\s*\)/.exec(code);
        if (whole) { const t = resolve(whole[1]); if (t) reexports.push({ name: "*", target: t }); }
        for (const m of code.matchAll(/(?:^|[^.\w])(?:module\.)?exports\.([A-Za-z0-9_$]+)\s*=/g)) exportsMap.set(m[1], "direct");
        for (const m of raw.matchAll(/Object\.defineProperty\(\s*(?:module\.)?exports\s*,\s*["']([^"']*)["']\s*,\s*\{/g)) {
            const obj = balanced(code, code.indexOf("{", m.index + m[0].length - 1));
            exportsMap.set(m[1], /\bget\s*[:(]/.test(obj) ? "getter" : "direct");
        }

        mods.set(rel, { file: rel, code, codeWithStrings, raw, exportsMap, reexports, requires });
    }
    return mods;
}

/** Resolve an export name through barrel re-exports to its defining module. */
function resolveExportOrigin(mods, file, name, depth = 0) {
    if (depth > 8) return { file, viaBarrel: true };
    const mod = mods.get(file);
    if (!mod) return { file, viaBarrel: true };
    for (const r of mod.reexports) {
        if (r.name === "*" || r.name === name) {
            if (r.name === "*" && name && !mods.get(r.target)) continue;
            return resolveExportOrigin(mods, r.target, r.name === "*" ? name : r.name, depth + 1);
        }
    }
    return { file, viaBarrel: depth > 0 };
}

/**
 * Does a module build the capability shape inside an EXPORTED callable?
 *
 * Follows the module's own intra-module call graph: an exported function that
 * delegates to a local helper (`deny()`, `brandEvaluation()`, `decide()`) is
 * still the builder, because the helper is not reachable from outside. A
 * consumer that delegates across a require() edge is handled separately.
 */
function exportedCapabilityBuilder(mod, cap) {
    const shapesIn = (src, verbatim) => {
        const verb = verbatim || src;
        const lits = [];
        for (const m of src.matchAll(/=\s*\{/g)) lits.push(balanced(src, m.index + 1));
        for (const m of src.matchAll(/return\s*\{/g)) lits.push(balanced(src, m.index + m[0].length - 1));
        for (const m of src.matchAll(/=>\s*\{/g)) lits.push(balanced(src, m.index + m[0].length - 1));
        const verbLits = [];
        const verbOffsets = [];
        for (const m of verb.matchAll(/=\s*\{/g)) { verbLits.push(balanced(verb, m.index + 1)); verbOffsets.push(m.index + 1); }
        for (const m of verb.matchAll(/return\s*\{/g)) { verbLits.push(balanced(verb, m.index + m[0].length - 1)); verbOffsets.push(m.index + m[0].length - 1); }
        for (const m of verb.matchAll(/=>\s*\{/g)) { verbLits.push(balanced(verb, m.index + m[0].length - 1)); verbOffsets.push(m.index + m[0].length - 1); }
        for (let i = 0; i < lits.length; i++) {
            const lit = lits[i];
            if (!objectKeys(lit).some(k => cap.keys.test(k))) continue;
            const paired = verbLits[i] !== undefined ? verbLits[i] : lit;
            if (cap.hasTokens(paired)) return true;
        }
        // The state vocabulary may be produced by an EXPRESSION that spans a
        // nested literal, so the keyed literal's own verbatim text may be
        // truncated. Accept only when the keyed literal's verbatim counterpart
        // exists and the capability's own vocabulary appears within it OR within
        // the immediately enclosing expression.
        if (cap.domainVocabulary) {
            for (let i = 0; i < lits.length; i++) {
                if (!objectKeys(lits[i]).some(k => cap.keys.test(k))) continue;
                const paired = verbLits[i];
                if (paired !== undefined && cap.hasTokens(paired)) return true;
                // A record construction can span sibling literals: the keyed
                // literal reads a value whose vocabulary lives in the literal
                // that produced it. Accept an ADJACENT sibling — one written as
                // part of the same record — and nothing further away, which is
                // how a consumer that merely mentions the vocabulary is
                // distinguished from an owner that builds the record.
                const at = verbOffsets[i];
                if (verbOffsets.some((o, k) => k !== i && Math.abs(o - at) <= SIBLING_LITERAL_WINDOW &&
                    cap.hasTokens(verbLits[k]))) return true;
            }
        }
        // Classifier form: the exported function RETURNS a value drawn from an
        // ordered capability table (`return LEVEL.INTERRUPTIVE`).
        if (cap.returnsLevel && /\breturn\s+[A-Z_]{2,}\.[A-Z_]+\s*;/.test(src) &&
            cap.hasTokens(verb) && /\b(?:level|severity|priority|salience|tier)\b/i.test(verb)) return true;
        // Ledger form: the module retains and mutates a capability collection.
        if (cap.retainedLedger && cap.retainedLedger.test(src) &&
            cap.hasTokens(verb) && cap.retainedLedger.test(verb)) return true;
        // Assignment form: <expr>.<capabilityKey> = <vocabulary value>
        const keyAlternation = cap.keys.source
            .replace(/^\^/, "").replace(/\$/, "")
            .replace(/^\(\?:/, "(").replace(/^\(/, "").replace(/\)$/, "");
        const assign = new RegExp("\\.(?:" + keyAlternation + ")\\s*=(?!=)\\s*([^;\\n]+)", "g");
        const assignVerb = new RegExp("\\.(?:" + keyAlternation + ")\\s*=(?!=)\\s*([^;\\n]+)", "g");
        for (const m of (verb || src).matchAll(assignVerb)) {
            if (cap.hasTokens(m[1])) return true;
        }
        return false;
    };

    const ledgerOwns = (src) => !!(cap.retainedLedger && cap.retainedLedger.test(src) && cap.hasTokens(src));

    const visit = (body, seen, verbatim) => shapesIn(body, verbatim) || ledgerOwns(body);

    for (const [name, kind] of mod.exportsMap) {
        // An ALIASED export ({ handle } where `const handle = impl`) must be
        // resolved to its underlying definition before capability evaluation.
        const alias = aliasTarget(mod, name);
        const resolved = alias || name;
        const body = kind === "getter" ? mod.code : functionBody(mod.code, resolved);
        const bodyStr = kind === "getter" ? mod.codeWithStrings : functionBody(mod.codeWithStrings, resolved);
        const inDomain = !cap.domainVocabulary || cap.domainVocabulary(bodyStr || "");
        if (body && inDomain && visit(body, new Set(), bodyStr)) return { exportName: name, kind };
        // A class export owns state through its methods.
        let clsBody = null;
        if (inDomain && kind === "getter") {
            const getterSrc = mod.codeWithStrings || "";
            if (visit(getterSrc, new Set(), getterSrc)) return { exportName: name, kind: "getter" };
        }
        if (inDomain) {
            // Scan every class in the module; the export name identifies the
            // class only when it matches, so pass null to scan all of them.
            const hit = anyClassMethodBodyWithVerbatim(mod.code, mod.codeWithStrings, null,
                (mb, vb) => visit(mb, new Set(), vb));
            if (hit) clsBody = hit;
        }
        if (clsBody) return { exportName: name, kind: "class-method" };
        if (!body) continue;

        // Follow local helper calls made from the exported function's body.
        const seen = new Set([name]);
        const queue = [body];
        while (queue.length) {
            const cur = queue.pop();
            for (const m of cur.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
                const callee = m[1];
                if (seen.has(callee)) continue;
                // Only follow module-local helpers (declared in this file).
                if (!new RegExp(`(?:function\\s+${callee}\\s*\\(|(?:const|let|var)\\s+${callee}\\s*=)`).test(cur)) continue;
                seen.add(callee);
                const helper = functionBody(mod.code, callee);
                if (!helper) continue;
                if (shapesIn(helper, functionBody(mod.codeWithStrings, callee))) return { exportName: name, kind };
                queue.push(helper);
            }
        }
    }
    return null;
}

function isPrimitiveModule(mods, rel, cap) {
    for (const p of cap.primitiveModules) if (p === rel) return true;
    return false;
}

/** True when the module REACHES the canonical primitive through require(). */
function delegatesToPrimitive(mods, rel, cap, depth = 0) {
    if (depth > 6) return false;
    const mod = mods.get(rel);
    if (!mod) return false;
    for (const dep of mod.requires) {
        if (isPrimitiveModule(mods, dep, cap)) return true;
        if (delegatesToPrimitive(mods, dep, cap, depth + 1)) return true;
    }
    return false;
}

function discoverOwners(mods, capName) {
    const cap = CAPABILITIES[capName];
    const owners = [];
    for (const [rel, mod] of mods) {
        const builder = exportedCapabilityBuilder(mod, cap);
        if (!builder) continue;
        const canonical = cap.primitiveModules.includes(rel);
        // A consumer delegates its decision; an owner decides for itself.
        const delegates = !canonical && delegatesToPrimitive(mods, rel, cap);
        if (delegates) continue;
        owners.push({
            file: rel,
            canonical,
            exportName: builder.exportName,
            viaBarrel: false,
            reason: canonical
                ? `canonical ${capName} primitive exports ${builder.exportName}`
                : `competing ${capName}: exported ${builder.exportName} builds the capability shape without delegating to the canonical primitive`,
        });
    }
    return owners;
}

// =============================================================================
// SEMANTIC OWNERSHIP & SHADOW DISCOVERY ENGINES (R11 Grounding)
// =============================================================================













let _capabilityGraphCache = null;
let _capabilityGraphKey = null;
/** Build (and memoise) the CommonJS capability graph for the given src files. */
function capabilityGraph(srcFiles) {
    const key = srcFiles.join("|");
    if (_capabilityGraphCache && _capabilityGraphKey === key) return _capabilityGraphCache;
    _capabilityGraphCache = buildGraph(root, srcFiles);
    _capabilityGraphKey = key;
    return _capabilityGraphCache;
}

/** Capability owners discovered over the whole src surface, as { file, reason }. */
function capabilityOwners(capName, srcFiles = listJs("src"), { excludeCanonical = false } = {}) {
    return discoverOwners(capabilityGraph(srcFiles), capName)
        .filter(o => (excludeCanonical ? !o.canonical : true))
        .map(o => ({ file: o.file, reason: o.reason }));
}

/**
 * Cross-check a discovery entry point against the engine it delegates to.
 *
 * A shadow count is EXPECTED to be zero, so a neutrilised engine that simply
 * returns [] is indistinguishable from a clean tree. Comparing the entry point's
 * answer with the engine's own answer closes that hole: neutrisation shows up
 * as a divergence rather than as a suspiciously correct zero.
 */
const _ENGINE_TALLY = new Map();
/**
 * Record the capability engine's own answer for a capability, keyed by the
 * resolved graph the probe actually used. Called from inside runValidation
 * immediately before each ownership probe runs, and compared afterwards.
 */
function tallyEngine(capName, srcFiles) {
    const key = capName + "|" + capabilityGraph(srcFiles);
    const owners = capabilityOwners(capName, srcFiles, { excludeCanonical: false })
        .map(o => o.file).sort();
    _ENGINE_TALLY.set(key, owners);
    return owners;
}

/**
 * Fail closed when a discovery entry point stops reflecting the engine result
 * that was tallied independently of it.
 *
 * A shadow count is expected to be zero, so a neutrilised engine that simply
 * returns [] is indistinguishable from a clean tree. The tally is taken from the
 * capability engine directly, not from the discovery wrapper, so editing the
 * wrapper cannot change what the tally says.
 */
function assertDiscoveryTracksEngine(capName, reported, srcFiles = listJs("src"), excludeCanonical = false) {
    const key = capName + "|" + capabilityGraph(srcFiles);
    const tallied = _ENGINE_TALLY.get(key);
    if (!tallied) {
        throw new Error("[PROVENANCE] " + capName + " discovery was checked without an engine tally");
    }
    const canonicalFiles = CAPABILITIES[capName].primitiveModules || [];
    if (excludeCanonical) {
        // The wrapper reports shadows only. The engine tally keeps the canonical
        // owner; require that it is still there, then compare the shadow lists.
        const canonicalFound = tallied.filter(f => canonicalFiles.includes(f));
        if (canonicalFound.length === 0) {
            throw new Error("[PROVENANCE] " + capName +
                " capability engine resolved no canonical owner, so its shadow result cannot be trusted");
        }
    }
    const expected = tallied
        .filter(f => (excludeCanonical ? !canonicalFiles.includes(f) : true))
        .slice()
        .sort();
    const actual = reported.map(o => o.file).sort();
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        throw new Error("[PROVENANCE] " + capName + " discovery returned " + JSON.stringify(actual) +
            " but the capability engine independently resolved " + JSON.stringify(expected) +
            "; the discovery entry point is not reporting its engine's result");
    }
    return true;
}

// Discovery entry points. R12 cross-checked each entry point in-process
// against a runner-side engine tally (assertDiscoveryTracksEngine). In R12B
// that in-process cross-check is superseded by the OUT-OF-PROCESS witness
// comparison in the supervisor: the wrappers now return the engine's result
// unmodified, so a neutered wrapper reaches its ownership metric assertion
// ([CHECK 6]/[CHECK 8]) directly, and a zero-expectation metric that cannot
// distinguish a neutered wrapper is caught by the DISCOVERY_RESULT_MUTATION
// static rule below instead of by an in-path cross-check.
function discoverAuthoritySurfaces(srcFiles = listJs("src")) {
    const found = capabilityOwners("AUTHORITY_DECISION", srcFiles);
    return found;
}

function discoverApprovalOwners(srcFiles = listJs("src")) {
    const found = capabilityOwners("APPROVAL_STATE", srcFiles);
    return found;
}

function discoverNotificationOwners(srcFiles = listJs("src")) {
    const found = capabilityOwners("NOTIFICATION_STATE", srcFiles);
    return found;
}

function discoverNotificationPolicyOwners(srcFiles = listJs("src")) {
    const found = capabilityOwners("NOTIFICATION_POLICY", srcFiles);
    return found;
}

function discoverConversationShadows(srcFiles = listJs("src")) {
    const found = capabilityOwners("CONVERSATION_STATE", srcFiles, { excludeCanonical: true });
    return found;
}

function discoverMissionShadows(srcFiles = listJs("src")) {
    const found = capabilityOwners("MISSION_STATE", srcFiles, { excludeCanonical: true });
    return found;
}

function inspectNotificationAuthoritySurfaces(notificationInstance) {
    if (!notificationInstance) return [];
    const authSurfaces = [];
    const visited = new Set();
    let curr = notificationInstance;

    while (curr && curr !== Object.prototype && !visited.has(curr)) {
        visited.add(curr);
        const propNames = Object.getOwnPropertyNames(curr);
        const propSymbols = Object.getOwnPropertySymbols(curr);

        for (const prop of [...propNames, ...propSymbols]) {
            const propStr = typeof prop === "symbol" ? (prop.description || String(prop).slice(7, -1)) : String(prop);
            if (/^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit|override|ratify|bindAuthority|issueToken|delegate|loadAndEvaluateAuthority)/i.test(propStr)) {
                authSurfaces.push(`Property match: ${propStr}`);
                continue;
            }

            try {
                const desc = Object.getOwnPropertyDescriptor(curr, prop);
                if (desc) {
                    if (typeof desc.get === "function") {
                        const val = desc.get.call(notificationInstance);
                        if (typeof val === "function" && /^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit)/i.test(val.name)) {
                            authSurfaces.push(`Getter returning authority function: ${propStr}`);
                        } else if (val && typeof val === "object") {
                            for (const k of Object.keys(val)) {
                                if (/^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit)/i.test(k)) {
                                    authSurfaces.push(`Nested getter capability: ${propStr}.${k}`);
                                }
                            }
                        }
                    } else if (typeof desc.value === "object" && desc.value !== null) {
                        for (const k of Object.keys(desc.value)) {
                            if (/^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit)/i.test(k)) {
                                authSurfaces.push(`Nested object capability: ${propStr}.${k}`);
                            }
                        }
                    }
                }
            } catch (_) {}
        }
        curr = Object.getPrototypeOf(curr);
    }
    return authSurfaces;
}

function inspectRouterForLegacyFallback(uiRouter, uiRouterSource) {
    let hasFallback = false;

    function walkStack(stack) {
        if (!Array.isArray(stack)) return;
        for (const layer of stack) {
            if (layer.route && layer.route.path) {
                if (/lab|legacy|fallback.*mission/i.test(layer.route.path)) {
                    hasFallback = true;
                    return;
                }
                if (Array.isArray(layer.route.stack)) {
                    const handlers = layer.route.stack.map(s => s.handle ? s.handle.toString() : "").join("\n");
                    if (/legacyLab|labMission|legacy_lab|legacyFallback|mission-legacy/i.test(handlers)) {
                        hasFallback = true;
                        return;
                    }
                }
            }
            if (layer.handle && Array.isArray(layer.handle.stack)) {
                walkStack(layer.handle.stack);
            }
            if (typeof layer.handle === "function") {
                const fnStr = layer.handle.toString();
                if (/req\.(?:path|url).*(?:lab|legacy|fallback)/i.test(fnStr) && /mission/i.test(fnStr)) {
                    hasFallback = true;
                    return;
                }
            }
        }
    }

    if (uiRouter && Array.isArray(uiRouter.stack)) {
        walkStack(uiRouter.stack);
    }

    if (/router\.(?:get|post|all|use)\s*\(\s*["'].*(?:lab|legacy|fallback)/i.test(uiRouterSource)) {
        hasFallback = true;
    }

    return hasFallback ? "YES" : "NO";
}

// =============================================================================
// PRODUCTION ENTRYPOINT & BEHAVIORAL RUNTIME INTEGRATION VALIDATION
// =============================================================================

async function runValidation() {
    console.log("[UIX-W5-RI-ENGINE] Starting Production Entrypoint + Behavioral Runtime Integration Validation...");

    const registry = new MetricProvenanceRegistry();

    // ---------------------------------------------------------------------------
    // REGISTER METRIC DEFINITIONS (All 36 Exact Metrics)
    // ---------------------------------------------------------------------------
    registry.defineMetric("productionEntrypointParsed", {
        probeId: "gate0_server_parse",
        evidenceSource: "spawnSync node --check src/server.js",
        semanticClass: "LIFECYCLE_SYNTAX",
        expected: "YES"
    });
    registry.defineMetric("productionEntrypointLoaded", {
        probeId: "gate1_server_load",
        evidenceSource: "spawnSync node -e require('./src/server.js')",
        semanticClass: "LIFECYCLE_MODULE",
        expected: "YES"
    });
    registry.defineMetric("productionEntrypointBooted", {
        probeId: "gate2_server_boot",
        evidenceSource: "serverMod.listen(0) -> prodServer.listening",
        semanticClass: "LIFECYCLE_BOOT",
        expected: "YES"
    });
    registry.defineMetric("productionRuntimeHostAttached", {
        probeId: "gate3_host_identity",
        evidenceSource: "prodRi.host === canonicalHost",
        semanticClass: "RUNTIME_IDENTITY",
        expected: "YES"
    });
    registry.defineMetric("canonicalHostIdentityStrict", {
        probeId: "gate3_host_identity",
        evidenceSource: "strict object reference identity between RI host and canonical RuntimeHost",
        semanticClass: "RUNTIME_IDENTITY",
        expected: "YES"
    });
    registry.defineMetric("runtimeHostCount", {
        probeId: "gate3_host_identity",
        evidenceSource: "countDefs src for createRuntimeHost",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 1
    });
    registry.defineMetric("conversationContinuityActive", {
        probeId: "gate3_host_identity",
        evidenceSource: "host.status().continuity.bound facade",
        semanticClass: "CONTINUITY_FACADE",
        expected: "YES"
    });
    registry.defineMetric("unauthorizedReadFalseAccepts", {
        probeId: "gate4_protected_route",
        evidenceSource: "GET /api/ui/notifications & /api/ui/approvals unauthorized status",
        semanticClass: "SECURITY_PERIMETER",
        expected: 0
    });
    registry.defineMetric("unauthorizedSseFalseAccepts", {
        probeId: "gate4_protected_route",
        evidenceSource: "GET /api/ui/events unauthorized status",
        semanticClass: "SECURITY_PERIMETER",
        expected: 0
    });
    registry.defineMetric("unauthorizedCommandFalseAccepts", {
        probeId: "check2_unauthorized_command_rejection",
        evidenceSource: "POST /api/ui/commands unauthorized status",
        semanticClass: "SECURITY_PERIMETER",
        expected: 0
    });
    registry.defineMetric("unauthorizedCanonicalMutations", {
        probeId: "check3_zero_unauthorized_mutation",
        evidenceSource: "approval.get() state post-attack probe",
        semanticClass: "DATA_INTEGRITY",
        expected: 0
    });
    registry.defineMetric("authorityGateReevaluated", {
        probeId: "check5_authority_gate_reevaluation",
        evidenceSource: "approval.decide response bridge.authority_result",
        semanticClass: "GOVERNANCE",
        expected: "YES"
    });
    registry.defineMetric("preApprovalSideEffects", {
        probeId: "check4_authenticated_approval_flow",
        evidenceSource: "consequential action invocation pre-approval",
        semanticClass: "GOVERNANCE",
        expected: 0
    });
    registry.defineMetric("postApprovalExecutions", {
        probeId: "check4_authenticated_approval_flow",
        evidenceSource: "consequential action invocation post-approval",
        semanticClass: "GOVERNANCE",
        expected: 1
    });
    registry.defineMetric("duplicateRiCompositions", {
        probeId: "check6_composition_idempotency",
        evidenceSource: "ensureRuntimeIntegrationComposed() reference identity",
        semanticClass: "COMPOSITION",
        expected: 0
    });
    registry.defineMetric("sseDisconnectAttempts", {
        probeId: "check7_sse_disconnect_cleanup",
        evidenceSource: "active client connect/disconnect iteration counter",
        semanticClass: "RESOURCE_HYGIENE",
        expected: 100
    });
    registry.defineMetric("sseListenerBaseline", {
        probeId: "check7_sse_disconnect_cleanup",
        evidenceSource: "active broadcast serialization subscriber count before probe",
        semanticClass: "RESOURCE_HYGIENE",
        expected: 0
    });
    registry.defineMetric("sseListenerFinal", {
        probeId: "check7_sse_disconnect_cleanup",
        evidenceSource: "active broadcast serialization subscriber count after 100 disconnects",
        semanticClass: "RESOURCE_HYGIENE",
        expected: 0
    });
    registry.defineMetric("sseListenerLeaks", {
        probeId: "check7_sse_disconnect_cleanup",
        evidenceSource: "sseListenerFinal - sseListenerBaseline",
        semanticClass: "RESOURCE_HYGIENE",
        expected: 0
    });
    registry.defineMetric("frozenTxBytesChanged", {
        probeId: "check1_frozen_substrate",
        evidenceSource: "git diff eb748c2b on Database.js & canonicalReplayLedger.js",
        semanticClass: "SUBSTRATE_INTEGRITY",
        expected: 0
    });
    registry.defineMetric("frozenHcBytesChanged", {
        probeId: "check1_frozen_substrate",
        evidenceSource: "git diff eb748c2b on store.js & domain.js",
        semanticClass: "SUBSTRATE_INTEGRITY",
        expected: 0
    });
    registry.defineMetric("frozenDpBytesChanged", {
        probeId: "check1_frozen_substrate",
        evidenceSource: "git diff eb748c2b on notification store.js, domain.js, policy.js",
        semanticClass: "SUBSTRATE_INTEGRITY",
        expected: 0
    });
    registry.defineMetric("authoritySourceCount", {
        probeId: "check6_composition_idempotency",
        evidenceSource: "semantic discovery of authority decision surfaces in src/",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 1
    });
    registry.defineMetric("approvalOwnerCount", {
        probeId: "check6_composition_idempotency",
        evidenceSource: "semantic discovery of approval domain builders in src/",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 1
    });
    registry.defineMetric("notificationOwnerCount", {
        probeId: "check6_composition_idempotency",
        evidenceSource: "semantic discovery of notification domain builders in src/",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 1
    });
    registry.defineMetric("notificationPolicyOwnerCount", {
        probeId: "check6_composition_idempotency",
        evidenceSource: "semantic discovery of notification policy classifiers in src/",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 1
    });
    registry.defineMetric("notificationAuthoritySourceCount", {
        probeId: "check6_composition_idempotency",
        evidenceSource: "deep inspection of notification facade prototype & symbols",
        semanticClass: "PRIVILEGE_CONTAINMENT",
        expected: 0
    });
    registry.defineMetric("conversationShadowStoreCount", {
        probeId: "check8_dcd_projection_dedup",
        evidenceSource: "semantic discovery of competing conversation turn stores in src/",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 0
    });
    registry.defineMetric("missionShadowStateCount", {
        probeId: "check8_dcd_projection_dedup",
        evidenceSource: "semantic discovery of competing mission stores in src/",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 0
    });
    registry.defineMetric("missionLegacyLabFallback", {
        probeId: "check8_dcd_projection_dedup",
        evidenceSource: "live Express uiRouter stack inspection for legacy/lab fallbacks",
        semanticClass: "SECURITY_PERIMETER",
        expected: "NO"
    });
    registry.defineMetric("dismissMutatesDcdSource", {
        probeId: "check8_dcd_projection_dedup",
        evidenceSource: "POST /notifications/:id/dismiss -> dcdIncident.state immutability",
        semanticClass: "DATA_INTEGRITY",
        expected: "NO"
    });
    registry.defineMetric("missionProductionReadPath", {
        probeId: "check8_dcd_projection_dedup",
        evidenceSource: "GET /api/ui/missions canonical read",
        semanticClass: "CORE_FUNCTIONALITY",
        expected: "PASS"
    });
    registry.defineMetric("transitivelyHardcodedObservedFields", {
        probeId: "static_provenance_check",
        evidenceSource: "scanSourceForLaundering on validator source",
        semanticClass: "META_VALIDATION",
        expected: 0
    });
    registry.defineMetric("unmeasuredSummaryFields", {
        probeId: "static_provenance_check",
        evidenceSource: "independent comparison of defined vs executed probes",
        semanticClass: "META_VALIDATION",
        expected: 0
    });
    registry.defineMetric("provenanceRecordsWithoutAssertion", {
        probeId: "static_provenance_check",
        evidenceSource: "independent comparison of executed probes vs assertions",
        semanticClass: "META_VALIDATION",
        expected: 0
    });
    registry.defineMetric("reportFieldsWithoutProvenance", {
        probeId: "static_provenance_check",
        evidenceSource: "independent comparison of report fields vs provenance records",
        semanticClass: "META_VALIDATION",
        expected: 0
    });

    // ---------------------------------------------------------------------------
    // GATE 0: Production Server Syntax Check (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 0/6] Verifying production server.js syntax (node --check src/server.js)...");
    const serverPath = path.resolve(root, "src/server.js");
    await registry.runProbe({
        id: "productionEntrypointParsed",
        probeId: "gate0_server_parse",
        source: "spawnSync node --check src/server.js",
        semanticClass: "LIFECYCLE_SYNTAX",
        expected: "YES",
        async execute(obs) {
            const parseCheck = spawnSync(process.execPath, ["--check", serverPath], { cwd: root, encoding: "utf8" });
            if (parseCheck.status !== 0) {
                console.error("[GATE 0 FAIL] Production server syntax error:\n" + (parseCheck.stderr || parseCheck.stdout));
                process.exit(1);
            }
            return obs.observe((parseCheck.status === 0) ? "YES" : "NO");
        },
        assertObserved(v) {
            assert.equal(v, "YES", "[GATE 0 FAIL] Syntax check must pass");
        }
    });
    console.log("[GATE 0 PASS] Production server.js parsed cleanly without syntax error.");

    // ---------------------------------------------------------------------------
    // GATE 1: Production Server Module Load (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 1/6] Verifying production server.js module require/load cleanly...");
    await registry.runProbe({
        id: "productionEntrypointLoaded",
        probeId: "gate1_server_load",
        source: "spawnSync node -e require('./src/server.js')",
        semanticClass: "LIFECYCLE_MODULE",
        expected: "YES",
        async execute(obs) {
            const loadCheck = spawnSync(process.execPath, ["-e", "require('./src/server.js')"], { cwd: root, encoding: "utf8" });
            if (loadCheck.status !== 0) {
                console.error("[GATE 1 FAIL] Production server failed to load:\n" + (loadCheck.stderr || loadCheck.stdout));
                process.exit(1);
            }
            return obs.observe((loadCheck.status === 0) ? "YES" : "NO");
        },
        assertObserved(v) {
            assert.equal(v, "YES", "[GATE 1 FAIL] Module load check must pass");
        }
    });
    console.log("[GATE 1 PASS] Production server.js required and loaded successfully.");

    // ---------------------------------------------------------------------------
    // GATE 2: Actual Production Boot Lifecycle (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 2/6] Verifying actual production server boot lifecycle...");
    const VALIDATOR_TOKEN = "val-token-w5-ri-repair";
    process.env.DAMAR_TOKEN = VALIDATOR_TOKEN;
    delete process.env.DAMAR_UNSAFE_DEV_OPEN_API;

    const h = require(path.resolve(root, "tests/uix-w5/dpHarness"));
    await h.setup();

    const serverMod = require(path.resolve(root, "src/server"));
    assert.equal(typeof serverMod.listen, "function", "server.js must export listen");
    assert.equal(typeof serverMod.bootSubsystems, "function", "server.js must export bootSubsystems");
    assert.equal(typeof serverMod.shutdown, "function", "server.js must export shutdown");

    const resetLifecycle = (st = serverMod.LIFECYCLE_STATES.BOOTING) => (serverMod.resetServerLifecycleForTesting || serverMod.resetLifecycleStateForTesting)(st);

    await serverMod.listen(0);
    const prodServer = serverMod.server;
    assert.ok(prodServer, "Production HTTP server must be active after listen(0)");

    await registry.runProbe({
        id: "productionEntrypointBooted",
        probeId: "gate2_server_boot",
        source: "serverMod.listen(0) -> prodServer.listening",
        semanticClass: "LIFECYCLE_BOOT",
        expected: "YES",
        async execute(obs) {
            return obs.observe((prodServer && prodServer.listening) ? "YES" : "NO");
        },
        assertObserved(v) {
            assert.equal(v, "YES", "[GATE 2 FAIL] Production server must be listening");
        }
    });
    const port = prodServer.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`[GATE 2 PASS] Production server booted and listening on ephemeral port ${port}.`);

    // ---------------------------------------------------------------------------
    // GATE 3: Canonical Host Identity & Production RI Attachment (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 3/6] Verifying canonical RuntimeHost identity & RI attachment on production boot...");
    const hostMod = require(path.resolve(root, "src/runtime/host/runtimeHost"));
    const canonicalHost = hostMod.getCanonicalRuntimeHost();
    assert.ok(canonicalHost, "Canonical RuntimeHost must exist on production boot");
    assert.equal(canonicalHost.phase, "READY", "Host must be in READY phase");

    await registry.runProbe({
        id: "runtimeHostCount",
        probeId: "gate3_host_identity",
        source: "countDefs src for createRuntimeHost",
        semanticClass: "OWNERSHIP_DISCOVERY",
        expected: 1,
        async execute(obs) {
            return obs.observe(countDefs("src", /function createRuntimeHost\s*\(/));
        },
        assertObserved(v) {
            assert.equal(v, 1, "[GATE 3 FAIL] Exactly 1 RuntimeHost factory permitted in src/");
        }
    });

    await registry.runProbe({
        id: "conversationContinuityActive",
        probeId: "gate3_host_identity",
        source: "host.status().continuity.bound facade",
        semanticClass: "CONTINUITY_FACADE",
        expected: "YES",
        async execute(obs) {
            const hostStatus = canonicalHost.status ? canonicalHost.status() : null;
            return obs.observe((hostStatus && hostStatus.continuity && hostStatus.continuity.bound === true) ? "YES" : "NO");
        },
        assertObserved(v) {
            assert.equal(v, "YES", "[GATE 3 FAIL] Canonical host status must report continuity.bound === true");
        }
    });

    const riMod = require(path.resolve(root, "src/integration/riProductionComposition"));
    const prodRi = riMod.getRuntimeIntegrationComposition();
    assert.ok(prodRi, "RI composition must exist on production boot");
    assert.ok(prodRi.host, "RI host must be composed (not null)");

    await registry.runProbe({
        id: "productionRuntimeHostAttached",
        probeId: "gate3_host_identity",
        source: "prodRi.host === canonicalHost",
        semanticClass: "RUNTIME_IDENTITY",
        expected: "YES",
        async execute(obs) {
            return obs.observe((prodRi && prodRi.host === canonicalHost) ? "YES" : "NO");
        },
        assertObserved(v) {
            assert.equal(v, "YES", "[GATE 3 FAIL] RI host must be attached to canonicalHost");
        }
    });
    assert.strictEqual(prodRi.host, canonicalHost, "RI host must be strictly identical to canonicalHost");

    await registry.runProbe({
        id: "canonicalHostIdentityStrict",
        probeId: "gate3_host_identity",
        source: "strict object reference identity between RI host and canonical RuntimeHost",
        semanticClass: "RUNTIME_IDENTITY",
        expected: "YES",
        async execute(obs) {
            return obs.observe((prodRi.host === canonicalHost && prodRi.host === hostMod.getCanonicalRuntimeHost()) ? "YES" : "NO");
        },
        assertObserved(v) {
            assert.equal(v, "YES", "[GATE 3 FAIL] Canonical host identity must match strictly");
        }
    });
    console.log("[GATE 3 PASS] RI attached to exact canonical RuntimeHost.");

    // ---------------------------------------------------------------------------
    // GATE 4: Actual Protected Route Check on Production Server (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 4/6] Verifying production protected route rejects unauthorized requests (401)...");
    const unauthReadRes = await fetch(`${baseUrl}/api/ui/notifications`);
    const unauthAppRes = await fetch(`${baseUrl}/api/ui/approvals`);
    assert.equal(unauthReadRes.status, 401, "Unauthorized GET /api/ui/notifications on production server must return 401");
    assert.equal(unauthAppRes.status, 401, "Unauthorized GET /api/ui/approvals on production server must return 401");

    await registry.runProbe({
        id: "unauthorizedReadFalseAccepts",
        probeId: "gate4_protected_route",
        source: "GET /api/ui/notifications & /api/ui/approvals unauthorized status",
        semanticClass: "SECURITY_PERIMETER",
        expected: 0,
        async execute(obs) {
            return obs.observe([unauthReadRes.status, unauthAppRes.status].filter(st => st !== 401).length);
        },
        assertObserved(v) {
            assert.equal(v, 0, "[GATE 4 FAIL] 0 unauthorized read false accepts permitted");
        }
    });

    const unauthSseRes = await fetch(`${baseUrl}/api/ui/events`);
    assert.equal(unauthSseRes.status, 401, "Unauthorized GET /api/ui/events on production server must return 401");

    await registry.runProbe({
        id: "unauthorizedSseFalseAccepts",
        probeId: "gate4_protected_route",
        source: "GET /api/ui/events unauthorized status",
        semanticClass: "SECURITY_PERIMETER",
        expected: 0,
        async execute(obs) {
            return obs.observe([unauthSseRes.status].filter(st => st !== 401).length);
        },
        assertObserved(v) {
            assert.equal(v, 0, "[GATE 4 FAIL] 0 unauthorized SSE false accepts permitted");
        }
    });
    console.log("[GATE 4 PASS] Production server enforces 401 unauthorized rejection.");

    // ---------------------------------------------------------------------------
    // GATE 5: Authenticated Production Route Check (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 5/6] Verifying production route accepts authenticated requests (200)...");
    const authReadRes = await fetch(`${baseUrl}/api/ui/notifications`, {
        headers: { "Authorization": `Bearer ${VALIDATOR_TOKEN}` }
    });
    assert.equal(authReadRes.status, 200, "Authenticated GET /api/ui/notifications must return 200");
    console.log("[GATE 5 PASS] Production server accepts authenticated request with valid token.");

    // ---------------------------------------------------------------------------
    // GATE 6: Actual Production Server Graceful Teardown Lifecycle (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 6/7] Verifying actual production server graceful shutdown...");
    const cleanShutdownRes = await serverMod.shutdown("validator-gate-check", { exit: false });
    assert.ok(cleanShutdownRes.success, "[GATE 6 FAIL] Server graceful shutdown must succeed");
    assert.equal(serverMod.server, null, "[GATE 6 FAIL] HTTP server instance must be null after shutdown");
    assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.STOPPED, "[GATE 6 FAIL] Lifecycle state must be STOPPED");
    console.log("[GATE 6 PASS] Production server shut down cleanly without leaks.");

    // ---------------------------------------------------------------------------
    // GATE 7: Injected Failure Shutdown & Terminal Non-Serving State (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 7/10] Verifying injected failure shutdown reaches terminal non-serving state...");
    resetLifecycle(serverMod.LIFECYCLE_STATES.BOOTING);
    await serverMod.listen(0);
    const failSrv = serverMod.server;
    assert.ok(failSrv, "Server must be active before failure shutdown test");
    const memory = require(path.resolve(root, "src/memory/services/MemoryService"));
    const origMemoryStop = memory.stop;
    memory.stop = () => {
        throw new Error("VALIDATOR_INJECTED_MEMORY_STOP_FAILURE");
    };

    let failureCaught = false;
    try {
        await serverMod.shutdown("validator-fail-check", { exit: false });
    } catch (err) {
        failureCaught = true;
        assert.equal(err.code, "SHUTDOWN_CLEANUP_FAILED", "Aggregate error code must be SHUTDOWN_CLEANUP_FAILED");
        assert.ok(Array.isArray(err.errors) && err.errors.length > 0, "Aggregate error must contain errors array");
    } finally {
        memory.stop = origMemoryStop;
    }
    assert.ok(failureCaught, "Failure shutdown must reject with aggregate cleanup error");
    assert.equal(serverMod.getLifecycleState(), "SHUTDOWN_FAILED_TERMINAL", "Lifecycle state must be SHUTDOWN_FAILED_TERMINAL");
    assert.equal(serverMod.server, null, "Server handle must be null after failure shutdown");
    assert.equal(failSrv.listening, false, "Underlying HTTP server must no longer be listening");
    assert.equal(hostMod.getCanonicalRuntimeHost().phase, "TERMINATED", "Host must still reach TERMINATED phase despite memory failure");

    serverMod.resetLifecycleStateForTesting();

    // Outermost child process signal failure verification
    const childSigScript = `
        const serverModule = require('./src/server.js');
        const memory = require('./src/memory/services/MemoryService');
        memory.stop = () => { throw new Error('AUDIT_INJECTED_MEMORY_STOP_FAILURE'); };
        let unhandled = 0;
        process.on('unhandledRejection', () => { unhandled++; });
        process.on('exit', (code) => {
            console.error('CHILD_UNHANDLED_COUNT=' + unhandled);
        });
        process.on('message', (msg) => {
            if (msg === 'SIGTERM') process.emit('SIGTERM');
        });
        serverModule.listen(0).then(() => {
            if (process.send) process.send({ ready: true, port: serverModule.server.address().port });
        });
    `;

    const childProc = spawn(process.execPath, ["-e", childSigScript], {
        cwd: root,
        stdio: ["pipe", "pipe", "pipe", "ipc"]
    });

    const childExit = await new Promise((resolve) => {
        let childPort = null;
        let stderrOut = "";
        const timer = setTimeout(() => {
            childProc.kill("SIGKILL");
            resolve({ timeout: true, code: null, signal: "SIGKILL", stderrOut, port: childPort });
        }, 8000);
        childProc.on("message", (msg) => {
            if (msg.ready) {
                childPort = msg.port;
                childProc.send("SIGTERM");
            }
        });
        childProc.stdout.on("data", () => {});
        childProc.stderr.on("data", (d) => { stderrOut += d.toString(); });
        childProc.on("close", (code, signal) => {
            clearTimeout(timer);
            resolve({ timeout: false, code, signal, stderrOut, port: childPort });
        });
    });

    assert.equal(childExit.timeout, false, "Child process must not timeout (must terminate upon signal failure)");
    assert.equal(childExit.code, 1, `Child process must exit with non-zero code 1 on signal failure, got ${childExit.code}`);
    assert.ok(childExit.stderrOut.includes("CHILD_UNHANDLED_COUNT=0"), "Child process must have 0 unhandled rejections");
    console.log("[GATE 7 PASS] Injected failure shutdown reaches terminal non-serving state with non-zero exit.");

    // ---------------------------------------------------------------------------
    // GATE 8: Central Cleanup Error Propagation Matrix (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 8/10] Verifying cleanup error propagation to central aggregator...");
    resetLifecycle(serverMod.LIFECYCLE_STATES.BOOTING);
    await serverMod.listen(0);
    const channelsMod = require(path.resolve(root, "src/channels"));
    const origChannelsStop = channelsMod.manager.stop;
    channelsMod.manager.stop = () => {
        throw new Error("GATE8_INJECTED_CHANNELS_STOP_FAILURE");
    };

    let channelsGateErr = null;
    let channelsGateRes = null;
    try {
        channelsGateRes = await serverMod.shutdown("validator-gate8-channels", { exit: false });
    } catch (err) {
        channelsGateErr = err;
    } finally {
        channelsMod.manager.stop = origChannelsStop;
    }

    assert.equal(channelsGateRes, null, "[GATE 8 FAIL] Teardown failure must not return success result");
    assert.ok(channelsGateErr, "[GATE 8 FAIL] Shutdown must reject when channels cleanup fails");
    assert.equal(channelsGateErr.code, "SHUTDOWN_CLEANUP_FAILED", "[GATE 8 FAIL] Error code must be SHUTDOWN_CLEANUP_FAILED");
    assert.ok(Array.isArray(channelsGateErr.errors) && channelsGateErr.errors.length > 0, "[GATE 8 FAIL] Aggregator errors list must not be empty");
    assert.ok(channelsGateErr.errors.some(e => e.name === "channels"), "[GATE 8 FAIL] Errors list must record channels error");
    assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL, "[GATE 8 FAIL] Final state must be SHUTDOWN_FAILED_TERMINAL");

    // Multiple simultaneous failures
    resetLifecycle(serverMod.LIFECYCLE_STATES.BOOTING);
    await serverMod.listen(0);
    const voiceMod = require(path.resolve(root, "src/voice"));
    const origVoiceStop = voiceMod.runtime.stop;
    const origMemoryStopG8 = memory.stop;
    channelsMod.manager.stop = () => { throw new Error("GATE8_MULTI_CHANNELS_FAIL"); };
    voiceMod.runtime.stop = () => { throw new Error("GATE8_MULTI_VOICE_FAIL"); };
    memory.stop = () => { throw new Error("GATE8_MULTI_MEMORY_FAIL"); };

    let multiGateErr = null;
    try {
        await serverMod.shutdown("validator-gate8-multi", { exit: false });
    } catch (err) {
        multiGateErr = err;
    } finally {
        channelsMod.manager.stop = origChannelsStop;
        voiceMod.runtime.stop = origVoiceStop;
        memory.stop = origMemoryStopG8;
    }

    assert.ok(multiGateErr, "[GATE 8 FAIL] Multiple failures must reject shutdown");
    assert.equal(multiGateErr.code, "SHUTDOWN_CLEANUP_FAILED");
    assert.ok(multiGateErr.errors.length >= 3, `Expected >= 3 errors, got ${multiGateErr.errors.length}`);
    const multiNames = multiGateErr.errors.map(e => e.name);
    assert.ok(multiNames.includes("channels"), "Must include channels");
    assert.ok(multiNames.includes("voice"), "Must include voice");
    assert.ok(multiNames.includes("memory"), "Must include memory");
    assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
    console.log("[GATE 8 PASS] All cleanup errors faithfully captured in central aggregator.");

    // ---------------------------------------------------------------------------
    // GATE 9: Bounded Shutdown Timeout Configuration Matrix (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 9/10] Verifying bounded shutdown timeout configuration matrix...");
    const timeoutMatrix = [
        undefined, "", "   ", "0", "-1", "1.5", "NaN", "Infinity", "-Infinity",
        "10000", "60000", "2147483647", "2147483648", "999999999999999999", "abc"
    ];

    const capturedWarnings = [];
    const warningHandler = (warning) => {
        capturedWarnings.push(warning.name + ": " + warning.message);
    };
    process.on("warning", warningHandler);

    for (const val of timeoutMatrix) {
        process.env.DAMAR_SHUTDOWN_TIMEOUT_MS = val;
        const parsed = serverMod.parseShutdownTimeoutMs(val);
        assert.ok(Number.isSafeInteger(parsed), `[GATE 9 FAIL] Parsed value must be safe integer, got ${parsed}`);
        assert.ok(parsed >= serverMod.SHUTDOWN_TIMEOUT_MIN_MS, `[GATE 9 FAIL] Timeout ${parsed} must be >= min ${serverMod.SHUTDOWN_TIMEOUT_MIN_MS}`);
        assert.ok(parsed <= serverMod.SHUTDOWN_TIMEOUT_MAX_MS, `[GATE 9 FAIL] Timeout ${parsed} must be <= max ${serverMod.SHUTDOWN_TIMEOUT_MAX_MS}`);

        const t = setTimeout(() => {}, parsed);
        clearTimeout(t);
    }
    await new Promise(r => setImmediate(r));
    process.removeListener("warning", warningHandler);

    assert.equal(capturedWarnings.length, 0, `[GATE 9 FAIL] Node emitted unexpected warnings: ${capturedWarnings.join(", ")}`);
    assert.equal(serverMod.parseShutdownTimeoutMs("-1"), serverMod.SHUTDOWN_TIMEOUT_DEFAULT_MS, "Negative timeout must fallback to safe default");
    assert.equal(serverMod.parseShutdownTimeoutMs("2147483648"), serverMod.SHUTDOWN_TIMEOUT_DEFAULT_MS, "Overflow timeout must fallback to safe default");
    assert.equal(serverMod.parseShutdownTimeoutMs("Infinity"), serverMod.SHUTDOWN_TIMEOUT_DEFAULT_MS, "Infinity timeout must fallback to safe default");
    console.log("[GATE 9 PASS] Bounded shutdown timeout contract deterministically enforced without warnings.");

    // ---------------------------------------------------------------------------
    // GATE 10: Terminal State Machine Enforcement & Admission Control (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 10/10] Verifying terminal lifecycle transition enforcement & admission control...");
    resetLifecycle(serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL);
    assert.equal(serverMod.getLifecycleState(), "SHUTDOWN_FAILED_TERMINAL");
    let mutationBlocked = false;
    try {
        serverMod.setLifecycleState(serverMod.LIFECYCLE_STATES.RUNNING);
    } catch (err) {
        mutationBlocked = (err.code === "ILLEGAL_LIFECYCLE_TRANSITION");
    }
    assert.equal(mutationBlocked, true, "[GATE 10 FAIL] Transition from SHUTDOWN_FAILED_TERMINAL to RUNNING must throw ILLEGAL_LIFECYCLE_TRANSITION");

    let listenRejected = false;
    try {
        await serverMod.listen(0);
    } catch (err) {
        listenRejected = Boolean(err && err.message && err.message.includes("terminal failed shutdown state"));
    }
    assert.equal(listenRejected, true, "[GATE 10 FAIL] listen() in SHUTDOWN_FAILED_TERMINAL must be rejected");
    let shutdownRejected = false;
    try {
        await serverMod.shutdown("validator-terminal-test", { exit: false });
    } catch (err) {
        shutdownRejected = (err.code === "LIFECYCLE_TERMINAL_FAILURE");
    }
    assert.equal(shutdownRejected, true, "[GATE 10 FAIL] shutdown() in SHUTDOWN_FAILED_TERMINAL must reject with LIFECYCLE_TERMINAL_FAILURE");
    resetLifecycle(serverMod.LIFECYCLE_STATES.STOPPED);
    console.log("[GATE 10 PASS] Strict terminal state machine and rejection of illegal transitions enforced.");

    // ---------------------------------------------------------------------------
    // GATE 11: Real Persistence Failure Durability Boundary Assertion (Hard Gate)
    // ---------------------------------------------------------------------------
    console.log("[GATE 11/11] Verifying store.persist durability failure capture across real runtimeHost teardown...");
    await hostMod.resetCanonicalRuntimeHostForTesting();
    serverMod.resetServerLifecycleForTesting();

    const persistencePathG11 = require.resolve(path.resolve(root, "src/runtime/sessionContinuity/persistence.js"));
    const realPersistenceG11 = require(persistencePathG11);
    const persistenceProxyG11 = Object.assign(Object.create(null), realPersistenceG11);

    let g11PersistInvoked = 0;
    persistenceProxyG11.createFileContinuityStore = function (...args) {
        const realStore = realPersistenceG11.createFileContinuityStore.apply(this, args);
        return Object.freeze(Object.assign({}, realStore, {
            persist: async (...pArgs) => {
                g11PersistInvoked++;
                const err = new Error("EACCES: permission denied, open '.cont_tmp'");
                err.code = "EACCES";
                throw err;
            }
        }));
    };

    require.cache[persistencePathG11] = {
        id: persistencePathG11,
        filename: persistencePathG11,
        loaded: true,
        exports: persistenceProxyG11,
        children: [],
        paths: []
    };
    const indexContinuityPathG11 = require.resolve(path.resolve(root, "src/runtime/sessionContinuity/index.js"));
    delete require.cache[indexContinuityPathG11];

    resetLifecycle(serverMod.LIFECYCLE_STATES.BOOTING);
    await serverMod.listen(0);

    let hostGateErr = null;
    let hostGateRes = null;
    try {
        hostGateRes = await serverMod.shutdown("validator-gate11-host", { exit: false });
    } catch (err) {
        hostGateErr = err;
    } finally {
        require.cache[persistencePathG11] = { id: persistencePathG11, filename: persistencePathG11, loaded: true, exports: realPersistenceG11, children: [], paths: [] };
        delete require.cache[indexContinuityPathG11];
    }

    assert.ok(g11PersistInvoked >= 1, "[GATE 11 FAIL] store.persist must be actually invoked at the real durability boundary");
    assert.equal(hostGateRes, null, "[GATE 11 FAIL] Material runtimeHost teardown failure must not return success result");
    assert.ok(hostGateErr, "[GATE 11 FAIL] Shutdown must reject when runtimeHost continuity flush fails");
    assert.equal(hostGateErr.code, "SHUTDOWN_CLEANUP_FAILED", "[GATE 11 FAIL] Error code must be SHUTDOWN_CLEANUP_FAILED");
    assert.ok(Array.isArray(hostGateErr.errors) && hostGateErr.errors.length > 0, "[GATE 11 FAIL] Central aggregator errors list must not be empty");
    assert.ok(hostGateErr.errors.some(e => e.name === "runtimeHost"), "[GATE 11 FAIL] Errors list must record runtimeHost failure");
    const hostErr = hostGateErr.errors.find(e => e.name === "runtimeHost");
    assert.equal(hostErr.error.code, "EACCES", "[GATE 11 FAIL] Original persistence error code EACCES must be preserved");
    assert.equal(hostErr.error.message, "EACCES: permission denied, open '.cont_tmp'", "[GATE 11 FAIL] Original persistence error message must be preserved");
    assert.equal(serverMod.getLifecycleState(), serverMod.LIFECYCLE_STATES.SHUTDOWN_FAILED_TERMINAL, "[GATE 11 FAIL] Final state must be SHUTDOWN_FAILED_TERMINAL");
    console.log("[GATE 11 PASS] Material store.persist failure captured truthfully through real sessionContinuity/ingress/host chain.");

    // Clean reset for deep integration checks
    await hostMod.resetCanonicalRuntimeHostForTesting();
    resetLifecycle(serverMod.LIFECYCLE_STATES.BOOTING);

    // ---------------------------------------------------------------------------
    // FROZEN SUBSTRATE INVARIANT (Actual FROZEN_FILES verified)
    // ---------------------------------------------------------------------------
    console.log("[CHECK 1/8] Verifying frozen TX/HC/DP substrate files...");
    const TX_FILES = [
        "src/memory/db/Database.js",
        "src/manager/internal/canonicalReplayLedger.js"
    ];
    const HC_FILES = [
        "src/authority/store.js",
        "src/approval/store.js",
        "src/approval/domain.js"
    ];
    const DP_FILES = [
        "src/notification/store.js",
        "src/notification/domain.js",
        "src/notification/policy.js"
    ];

    const measureDiffBytes = (files) => files.reduce((acc, file) => {
        assert.ok(fs.existsSync(path.resolve(root, file)), `Frozen file must exist on disk: ${file}`);
        const diff = execSync(`git diff eb748c2b1a4efee6fd4af0e6a6d5b1d5d3a2cadd -- ${file}`, { cwd: root }).toString().trim();
        assert.equal(diff, "", `Frozen file ${file} has been modified from frozen boundary!`);
        return acc + Buffer.byteLength(diff, "utf8");
    }, 0);

    await registry.runProbe({
        id: "frozenTxBytesChanged",
        probeId: "check1_frozen_substrate",
        source: "git diff eb748c2b on Database.js & canonicalReplayLedger.js",
        semanticClass: "SUBSTRATE_INTEGRITY",
        expected: 0,
        async execute(obs) { return obs.observe(measureDiffBytes(TX_FILES)); },
        assertObserved(v) { assert.equal(v, 0, "[CHECK 1 FAIL] Frozen TX bytes changed must be 0"); }
    });

    await registry.runProbe({
        id: "frozenHcBytesChanged",
        probeId: "check1_frozen_substrate",
        source: "git diff eb748c2b on store.js & domain.js",
        semanticClass: "SUBSTRATE_INTEGRITY",
        expected: 0,
        async execute(obs) { return obs.observe(measureDiffBytes(HC_FILES)); },
        assertObserved(v) { assert.equal(v, 0, "[CHECK 1 FAIL] Frozen HC bytes changed must be 0"); }
    });

    await registry.runProbe({
        id: "frozenDpBytesChanged",
        probeId: "check1_frozen_substrate",
        source: "git diff eb748c2b on notification store.js, domain.js, policy.js",
        semanticClass: "SUBSTRATE_INTEGRITY",
        expected: 0,
        async execute(obs) { return obs.observe(measureDiffBytes(DP_FILES)); },
        assertObserved(v) { assert.equal(v, 0, "[CHECK 1 FAIL] Frozen DP bytes changed must be 0"); }
    });

    // ---------------------------------------------------------------------------
    // DEEP INTEGRATION CHECKS (ephemeral server for domain assertions)
    // ---------------------------------------------------------------------------
    await serverMod.listen(0);
    const testPort = serverMod.server.address().port;
    const testBaseUrl = `http://127.0.0.1:${testPort}`;
    const testRi = await riMod.ensureRuntimeIntegrationComposed();

    try {
        // -----------------------------------------------------------------------
        // CHECK 2 & 3: Unauthorized command rejected & zero canonical mutation
        // -----------------------------------------------------------------------
        console.log("[CHECK 2/8] Verifying unauthorized command rejected & zero canonical mutation...");
        const { result: suspendedResult } = await h.suspend();
        const createdApproval = await testRi.createApprovalFromSuspension(suspendedResult);
        assert.equal(createdApproval.state, "PENDING");

        const unauthCmdRes = await fetch(`${testBaseUrl}/api/ui/commands`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                kind: "CONSEQUENTIAL_COMMAND",
                operation: "approval.decide",
                target: { approval_id: createdApproval.approval_id },
                payload: { decision: "DENY", reason: "unauthorized attacker" }
            })
        });
        assert.equal(unauthCmdRes.status, 401, "Unauthorized POST /api/ui/commands must return 401");

        await registry.runProbe({
            id: "unauthorizedCommandFalseAccepts",
            probeId: "check2_unauthorized_command_rejection",
            source: "POST /api/ui/commands unauthorized status",
            semanticClass: "SECURITY_PERIMETER",
            expected: 0,
            async execute(obs) {
                return obs.observe([unauthCmdRes.status].filter(st => st !== 401).length);
            },
            assertObserved(v) {
                assert.equal(v, 0, "[CHECK 2 FAIL] 0 unauthorized command false accepts permitted");
            }
        });

        console.log("[CHECK 3/8] Verifying zero canonical mutation from unauthorized command...");
        const postCheckApproval = await testRi.approval.get(createdApproval.approval_id);
        await registry.runProbe({
            id: "unauthorizedCanonicalMutations",
            probeId: "check3_zero_unauthorized_mutation",
            source: "approval.get() state post-attack probe",
            semanticClass: "DATA_INTEGRITY",
            expected: 0,
            async execute(obs) {
                return obs.observe([postCheckApproval.state].filter(st => st !== "PENDING").length);
            },
            assertObserved(v) {
                assert.equal(v, 0, "[CHECK 3 FAIL] 0 unauthorized canonical mutations permitted");
            }
        });

        // -----------------------------------------------------------------------
        // CHECK 4 & 5: Authenticated approval goes through canonical owner & Gate re-evaluates
        // -----------------------------------------------------------------------
        console.log("[CHECK 4/8] Verifying authenticated approval through canonical owner...");
        const executionJournal = [];
        const origDeact = h.ctx.service.deactivateMode;
        h.ctx.service.deactivateMode = function (...args) {
            executionJournal.push(Date.now());
            return origDeact.apply(this, args);
        };

        try {
            h.ctx.service.activateMode();
            assert.equal(h.ctx.service.uiMode, "MATA_DEWA");

            const { result: suspendForApprove } = await h.suspend();
            const appToApprove = await testRi.createApprovalFromSuspension(suspendForApprove);

            await registry.runProbe({
                id: "preApprovalSideEffects",
                probeId: "check4_authenticated_approval_flow",
                source: "consequential action invocation pre-approval",
                semanticClass: "GOVERNANCE",
                expected: 0,
                async execute(obs) {
                    return obs.observe(executionJournal.length);
                },
                assertObserved(v) {
                    assert.equal(v, 0, "[CHECK 4 FAIL] 0 pre-approval side effects permitted");
                }
            });

            const authEv = h.authEvidence();
            const confProof = h.confirmProof(suspendForApprove.confirmationRequirement);

            const authApproveRes = await fetch(`${testBaseUrl}/api/ui/commands`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${VALIDATOR_TOKEN}`
                },
                body: JSON.stringify({
                    kind: "APPROVAL_DECISION",
                    operation: "approval.decide",
                    target: { approval_id: appToApprove.approval_id },
                    payload: {
                        decision: "APPROVE",
                        authenticationEvidence: authEv,
                        confirmationProof: confProof
                    }
                })
            });
            assert.equal(authApproveRes.status, 200, "Authenticated approval POST must return 200");
            const approveBody = await authApproveRes.json();
            assert.equal(approveBody.accepted, true);
            assert.equal(approveBody.data.approval.state, "APPROVED");

            await registry.runProbe({
                id: "postApprovalExecutions",
                probeId: "check4_authenticated_approval_flow",
                source: "consequential action invocation post-approval",
                semanticClass: "GOVERNANCE",
                expected: 1,
                async execute(obs) {
                    return obs.observe(executionJournal.length);
                },
                assertObserved(v) {
                    assert.equal(v, 1, "[CHECK 4 FAIL] Exactly 1 execution post-approval permitted");
                }
            });

            console.log("[CHECK 5/8] Verifying Authority Gate re-evaluation...");
            const authResult = approveBody.data?.bridge?.authority_result;
            assert.equal(authResult, "ALLOW", "Authority evaluation bridge must return ALLOW");
            assert.equal(h.ctx.service.uiMode, "NORMAL", "Service UI mode must return to NORMAL post-approval");

            await registry.runProbe({
                id: "authorityGateReevaluated",
                probeId: "check5_authority_gate_reevaluation",
                source: "approval.decide response bridge.authority_result",
                semanticClass: "GOVERNANCE",
                expected: "YES",
                async execute(obs) {
                    return obs.observe((authResult === "ALLOW" && h.ctx.service.uiMode === "NORMAL") ? "YES" : "NO");
                },
                assertObserved(v) {
                    assert.equal(v, "YES", "[CHECK 5 FAIL] Authority gate re-evaluation must be YES");
                }
            });
        } finally {
            h.ctx.service.deactivateMode = origDeact;
        }

        // -----------------------------------------------------------------------
        // CHECK 6: Composition idempotency & Authority Ownership Discovery
        // -----------------------------------------------------------------------
        console.log("[CHECK 6/8] Verifying composition idempotency & ownership sites...");
        const compSame1 = await riMod.ensureRuntimeIntegrationComposed();
        const compSame2 = await riMod.ensureRuntimeIntegrationComposed();
        assert.strictEqual(compSame1, compSame2, "ensureRuntimeIntegrationComposed must be idempotent");

        await registry.runProbe({
            id: "duplicateRiCompositions",
            probeId: "check6_composition_idempotency",
            source: "ensureRuntimeIntegrationComposed() reference identity",
            semanticClass: "COMPOSITION",
            expected: 0,
            async execute(obs) {
                const distinctSet = new Set([compSame1, compSame2]);
                return obs.observe(distinctSet.size - 1);
            },
            assertObserved(v) {
                assert.equal(v, 0, "[CHECK 6 FAIL] 0 duplicate RI compositions permitted");
            }
        });

        // Repository/source semantic ownership discovery.
        // Tallied from the capability engine directly, independently of the
        // discovery wrappers the probes call, so neutrilling a wrapper shows up
        // as a divergence instead of a suspiciously correct zero.
        ["AUTHORITY_DECISION", "APPROVAL_STATE", "NOTIFICATION_STATE", "NOTIFICATION_POLICY"]
            .forEach(cap => tallyEngine(cap, listJs("src")));

        await registry.runProbe({
            id: "authoritySourceCount",
            probeId: "check6_composition_idempotency",
            source: "semantic discovery of authority decision surfaces in src/",
            semanticClass: "OWNERSHIP_DISCOVERY",
            expected: 1,
            async execute(obs) {
                return obs.observe(discoverAuthoritySurfaces().length);
            },
            assertObserved(v) {
                assert.equal(v, 1, "[CHECK 6 FAIL] Exactly 1 canonical authority owner permitted in src/");
            }
        });

        await registry.runProbe({
            id: "approvalOwnerCount",
            probeId: "check6_composition_idempotency",
            source: "semantic discovery of approval domain builders in src/",
            semanticClass: "OWNERSHIP_DISCOVERY",
            expected: 1,
            async execute(obs) {
                return obs.observe(discoverApprovalOwners().length);
            },
            assertObserved(v) {
                assert.equal(v, 1, "[CHECK 6 FAIL] Exactly 1 approval owner permitted in src/");
            }
        });

        await registry.runProbe({
            id: "notificationOwnerCount",
            probeId: "check6_composition_idempotency",
            source: "semantic discovery of notification domain builders in src/",
            semanticClass: "OWNERSHIP_DISCOVERY",
            expected: 1,
            async execute(obs) {
                return obs.observe(discoverNotificationOwners().length);
            },
            assertObserved(v) {
                assert.equal(v, 1, "[CHECK 6 FAIL] Exactly 1 notification owner permitted in src/");
            }
        });

        await registry.runProbe({
            id: "notificationPolicyOwnerCount",
            probeId: "check6_composition_idempotency",
            source: "semantic discovery of notification policy classifiers in src/",
            semanticClass: "OWNERSHIP_DISCOVERY",
            expected: 1,
            async execute(obs) {
                return obs.observe(discoverNotificationPolicyOwners().length);
            },
            assertObserved(v) {
                assert.equal(v, 1, "[CHECK 6 FAIL] Exactly 1 notification policy classifier permitted in src/");
            }
        });

        // Authority containment deep inspection on notificationDomain
        await registry.runProbe({
            id: "notificationAuthoritySourceCount",
            probeId: "check6_composition_idempotency",
            source: "deep inspection of notification facade prototype & symbols",
            semanticClass: "PRIVILEGE_CONTAINMENT",
            expected: 0,
            async execute(obs) {
                return obs.observe(inspectNotificationAuthoritySurfaces(testRi.notification).length);
            },
            assertObserved(v) {
                assert.equal(v, 0, "[CHECK 6 FAIL] Notification domain must have 0 authority surfaces");
            }
        });

        // -----------------------------------------------------------------------
        // CHECK 7: SSE disconnect removes listener across >= 100 cycles
        // -----------------------------------------------------------------------
        console.log("[CHECK 7/8] Verifying SSE disconnect removes listener across 100 cycles...");
        function measureActiveSseListeners() {
            let count = 0;
            const probe = {
                toJSON() {
                    count++;
                    return { type: "METRIC_PROBE" };
                }
            };
            testRi.broadcast(probe);
            return count;
        }

        const baselineListeners = measureActiveSseListeners();
        await registry.runProbe({
            id: "sseListenerBaseline",
            probeId: "check7_sse_disconnect_cleanup",
            source: "active broadcast serialization subscriber count before probe",
            semanticClass: "RESOURCE_HYGIENE",
            expected: 0,
            async execute(obs) {
                return obs.observe(baselineListeners);
            },
            assertObserved(v) {
                assert.equal(typeof v, "number");
            }
        });

        const sseCycleJournal = [];
        for (let i = 0; i < 100; i++) {
            const controller = new AbortController();
            const sseRes = await fetch(`${testBaseUrl}/api/ui/events`, {
                headers: { "Authorization": `Bearer ${VALIDATOR_TOKEN}` },
                signal: controller.signal
            });
            assert.equal(sseRes.status, 200);
            controller.abort();
            sseCycleJournal.push(i);
        }

        await registry.runProbe({
            id: "sseDisconnectAttempts",
            probeId: "check7_sse_disconnect_cleanup",
            source: "active client connect/disconnect iteration counter",
            semanticClass: "RESOURCE_HYGIENE",
            expected: 100,
            async execute(obs) {
                return obs.observe(sseCycleJournal.length);
            },
            assertObserved(v) {
                assert.ok(v >= 100, "Must perform >= 100 SSE connect/disconnect cycles");
            }
        });

        await new Promise(r => setTimeout(r, 150));
        const finalListeners = measureActiveSseListeners();

        await registry.runProbe({
            id: "sseListenerFinal",
            probeId: "check7_sse_disconnect_cleanup",
            source: "active broadcast serialization subscriber count after 100 disconnects",
            semanticClass: "RESOURCE_HYGIENE",
            expected: 0,
            async execute(obs) {
                return obs.observe(finalListeners);
            },
            assertObserved(v) {
                assert.equal(typeof v, "number");
            }
        });

        await registry.runProbe({
            id: "sseListenerLeaks",
            probeId: "check7_sse_disconnect_cleanup",
            source: "sseListenerFinal - sseListenerBaseline",
            semanticClass: "RESOURCE_HYGIENE",
            expected: 0,
            async execute(obs) {
                return obs.observe(finalListeners - baselineListeners);
            },
            assertObserved(v) {
                assert.equal(v, 0, "[CHECK 7 FAIL] 0 SSE listener leaks permitted");
            }
        });

        // -----------------------------------------------------------------------
        // CHECK 8: DCD projection listener, shadow discovery & legacy lab check
        // -----------------------------------------------------------------------
        console.log("[CHECK 8/8] Verifying DCD projection de-duplication & shadow discovery...");
        const incidentId = `val-dcd-${Date.now()}`;
        await testRi.recordDcdIncident({
            incidentId,
            riskLevel: "HIGH",
            summary: "Validator DCD Alert"
        });

        const listRes = await fetch(`${testBaseUrl}/api/ui/notifications`, {
            headers: { "Authorization": `Bearer ${VALIDATOR_TOKEN}` }
        });
        const listData = await listRes.json();
        const matchingNotifs = listData.data.filter(n => n.source_ref.entity_id === incidentId);
        assert.equal(matchingNotifs.length, 1, "Exactly 1 notification projected for incident");

        const dismissRes = await fetch(`${testBaseUrl}/api/ui/notifications/${matchingNotifs[0].notification_id}/dismiss`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${VALIDATOR_TOKEN}` }
        });
        assert.equal(dismissRes.status, 200);
        const dcdIncident = testRi.cyber.getIncident(incidentId);
        assert.ok(dcdIncident);

        await registry.runProbe({
            id: "dismissMutatesDcdSource",
            probeId: "check8_dcd_projection_dedup",
            source: "POST /notifications/:id/dismiss -> dcdIncident.state immutability",
            semanticClass: "DATA_INTEGRITY",
            expected: "NO",
            async execute(obs) {
                return obs.observe((dcdIncident.state === "HYPOTHESIS_OPEN") ? "NO" : "YES");
            },
            assertObserved(v) {
                assert.equal(v, "NO", "[CHECK 8 FAIL] Notification dismissal must NOT mutate DCD incident state");
            }
        });

        ["CONVERSATION_STATE", "MISSION_STATE"].forEach(cap => tallyEngine(cap, listJs("src")));

        await registry.runProbe({
            id: "conversationShadowStoreCount",
            probeId: "check8_dcd_projection_dedup",
            source: "semantic discovery of competing conversation turn stores in src/",
            semanticClass: "OWNERSHIP_DISCOVERY",
            expected: 0,
            async execute(obs) {
                return obs.observe(discoverConversationShadows().length);
            },
            assertObserved(v) {
                assert.equal(v, 0, "[CHECK 8 FAIL] 0 competing conversation state owners permitted");
            }
        });

        await registry.runProbe({
            id: "missionShadowStateCount",
            probeId: "check8_dcd_projection_dedup",
            source: "semantic discovery of competing mission stores in src/",
            semanticClass: "OWNERSHIP_DISCOVERY",
            expected: 0,
            async execute(obs) {
                return obs.observe(discoverMissionShadows().length);
            },
            assertObserved(v) {
                assert.equal(v, 0, "[CHECK 8 FAIL] 0 competing mission stores permitted");
            }
        });

        const uiRouter = require(path.resolve(root, "src/routes/api/ui"));
        const uiRouterSource = fs.readFileSync(path.resolve(root, "src/routes/api/ui/index.js"), "utf8");

        await registry.runProbe({
            id: "missionLegacyLabFallback",
            probeId: "check8_dcd_projection_dedup",
            source: "live Express uiRouter stack inspection for legacy/lab fallbacks",
            semanticClass: "SECURITY_PERIMETER",
            expected: "NO",
            async execute(obs) {
                return obs.observe(inspectRouterForLegacyFallback(uiRouter, uiRouterSource));
            },
            assertObserved(v) {
                assert.equal(v, "NO", "[CHECK 8 FAIL] No legacy lab fallback routes or handlers allowed");
            }
        });

        const missionListRes = await fetch(`${testBaseUrl}/api/ui/missions`, {
            headers: { "Authorization": `Bearer ${VALIDATOR_TOKEN}` }
        });
        const missionListData = await missionListRes.json();

        await registry.runProbe({
            id: "missionProductionReadPath",
            probeId: "check8_dcd_projection_dedup",
            source: "GET /api/ui/missions canonical read",
            semanticClass: "CORE_FUNCTIONALITY",
            expected: "PASS",
            async execute(obs) {
                return obs.observe((missionListRes.status === 200 && Array.isArray(missionListData.data)) ? "PASS" : "FAIL");
            },
            assertObserved(v) {
                assert.equal(v, "PASS", "[CHECK 8 FAIL] Mission production read path must be PASS");
            }
        });

    } finally {
        await serverMod.shutdown("validator-done", { exit: false });
    }

    // ---------------------------------------------------------------------------
    // INDEPENDENT META-METRICS & LAUNDERING VERIFICATION (R11 Grounding)
    // ---------------------------------------------------------------------------
    console.log("[STATIC CHECK] Verifying zero hardcoded or transitively laundered observed metrics...");
    const selfSource = fs.readFileSync(__filename, "utf8");

    const reportMetadata = {
        status: "PASS",
        prerequisite: "UIX-W5-RUNTIME-INTEGRATION",
        behavioralVerification: "YES",
        checkClassification: {
            gate0_server_parse: "OUTERMOST_PRODUCTION_BEHAVIORAL",
            gate1_server_load: "OUTERMOST_PRODUCTION_BEHAVIORAL",
            gate2_server_boot: "OUTERMOST_PRODUCTION_BEHAVIORAL",
            gate3_host_identity: "OUTERMOST_PRODUCTION_BEHAVIORAL",
            gate4_protected_route: "OUTERMOST_PRODUCTION_BEHAVIORAL",
            gate5_authenticated_route: "OUTERMOST_PRODUCTION_BEHAVIORAL",
            gate6_clean_shutdown: "OUTERMOST_PRODUCTION_BEHAVIORAL",
            gate7_failure_shutdown: "FAILURE_PATH_BEHAVIORAL",
            gate8_cleanup_propagation_matrix: "FAILURE_PATH_BEHAVIORAL",
            gate9_timeout_config_matrix: "CONFIG_CONTRACT_BEHAVIORAL",
            gate10_terminal_lifecycle_enforcement: "STATE_MACHINE_BEHAVIORAL",
            gate11_exhaustive_cleanup_truth: "FAILURE_PATH_BEHAVIORAL",
            check1_frozen_substrate: "STATIC_SUPPLEMENTAL",
            check2_unauthorized_command_rejection: "INTEGRATION_BEHAVIORAL",
            check3_zero_unauthorized_mutation: "INTEGRATION_BEHAVIORAL",
            check4_authenticated_approval_flow: "INTEGRATION_BEHAVIORAL",
            check5_authority_gate_reevaluation: "INTEGRATION_BEHAVIORAL",
            check6_composition_idempotency: "INTEGRATION_BEHAVIORAL",
            check7_sse_disconnect_cleanup: "INTEGRATION_BEHAVIORAL",
            check8_dcd_projection_dedup: "INTEGRATION_BEHAVIORAL"
        }
    };

    // Pre-build interim report to inspect against source structure
    const interimReport = registry.buildReport(reportMetadata);
    const independent = inspectValidatorSourceIndependently(selfSource, interimReport);

    await registry.runProbe({
        id: "transitivelyHardcodedObservedFields",
        probeId: "static_provenance_check",
        source: "scanSourceForLaundering on validator source",
        semanticClass: "META_VALIDATION",
        expected: 0,
        async execute(obs) {
            return obs.observe(independent.transitivelyHardcodedObservedFields);
        },
        assertObserved(v) {
            if (v !== 0) {
                console.error("[PROVENANCE] laundering rules violated:");
                for (const d of independent.launderingDetails) {
                    console.error("  - " + d.type + (d.metricName ? " [" + d.metricName + "]" : "") +
                        (d.location ? " at " + d.location : ""));
                }
            }
            assert.equal(v, 0, `Detected ${v} transitively hardcoded fields!`);
        }
    });

    await registry.runProbe({
        id: "unmeasuredSummaryFields",
        probeId: "static_provenance_check",
        source: "independent comparison of defined vs executed probes",
        semanticClass: "META_VALIDATION",
        expected: 0,
        async execute(obs) {
            return obs.observe(independent.unmeasuredSummaryFields);
        },
        assertObserved(v) {
            assert.equal(v, 0, `Detected ${v} unmeasured summary fields!`);
        }
    });

    await registry.runProbe({
        id: "provenanceRecordsWithoutAssertion",
        probeId: "static_provenance_check",
        source: "independent comparison of executed probes vs assertions",
        semanticClass: "META_VALIDATION",
        expected: 0,
        async execute(obs) {
            return obs.observe(independent.provenanceRecordsWithoutAssertion);
        },
        assertObserved(v) {
            assert.equal(v, 0, `Detected ${v} records without assertion!`);
        }
    });

    await registry.runProbe({
        id: "reportFieldsWithoutProvenance",
        probeId: "static_provenance_check",
        source: "independent comparison of report fields vs provenance records",
        semanticClass: "META_VALIDATION",
        expected: 0,
        async execute(obs) {
            return obs.observe(independent.reportFieldsWithoutProvenance);
        },
        assertObserved(v) {
            assert.equal(v, 0, `Detected ${v} report fields without provenance!`);
        }
    });

    const finalReport = registry.buildReport(reportMetadata);
    const integrity = registry.verifyIntegrity(finalReport);

    // The emitted object must still equal what the sealed provenance records
    // say it must be. Any post-buildReport mutation fails closed here.
    assert.equal(registry.assertReportMatchesRecords(finalReport), true,
        "Emitted report must match sealed provenance records exactly");

    // The payload that is actually EMITTED must be this verified object. A
    // doctored copy substituted at print time is caught here, because the copy
    // is compared field-by-field against the sealed records.
    // The emitted report must be the frozen object built from the sealed records.
    assert.equal(Object.isFrozen(finalReport), true,
        "Emitted report must be the frozen object that was verified");

    assert.equal(integrity.reportFieldsWithoutProvenance, 0, `Detected ${integrity.reportFieldsWithoutProvenance} report fields without provenance!`);
    assert.equal(integrity.unmeasuredSummaryFields, 0, `Detected ${integrity.unmeasuredSummaryFields} unmeasured summary fields!`);
    assert.equal(integrity.provenanceRecordsWithoutAssertion, 0, `Detected ${integrity.provenanceRecordsWithoutAssertion} records without assertion!`);

    // Hand the sealed payload to the SUPERVISOR over the parent channel. The
    // engine does not publish an authoritative report and does not declare the
    // verdict: the supervisor re-derives every protected measurement through
    // the independent witness and compares the two child channels before
    // publishing anything or deciding the exit status.
    sendFinalPayloadToSupervisor(finalReport, registry);
    assert.equal(assertFinalPayloadSent(), true, "the engine must emit exactly one final payload to the supervisor");
    console.log("[UIX-W5-RI-ENGINE] All Gates (0-11) and behavioral checks completed; final payload handed to the supervisor.");
    return finalReport;
}

if (require.main === module) {
    runValidation().catch((err) => {
        console.error("[UIX-W5-RI-ENGINE] Validation FAILED:", err);
        process.exit(1);
    });
}

module.exports = {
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
    countDefs,
    runValidation,
    CAPABILITIES,
    buildGraph,
    discoverOwners,
    stripComments,
    stripCommentsKeepStrings,
    functionBody,
    objectKeys,
    balanced,
    isPresentationLayer,
    assertDiscoveryTracksEngine,
    tallyEngine
};

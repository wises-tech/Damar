"use strict";

// DP canonical-domain validator (DP §69, repaired DP-R7). Fails closed on any
// forbidden shape. Two kinds of check:
//  - STRUCTURAL: owner counts, frozen barrels, identity separation, no parallel
//    command/entity/cache architecture, no legacy dependency, frozen HC diff.
//  - BEHAVIORAL: small deterministic probes that EXECUTE the domains over a
//    copy-on-read ACC store (same semantics as the SQLite backend). These catch
//    the defect classes a static grep cannot: sensitivity escalation/redaction,
//    terminal resurrection under race, shared-index lost updates across
//    independent instances, occurrence-aware dedup, bounded retention.
// Authority and bridge behavior need the HC fabric and are covered by
// tests/uix-w5; this script does not stand in for them. Exits non-zero on FAIL.

const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const os = require("node:os");

const ROOT = path.resolve(__dirname, "..");
const HC_FROZEN_SHA = "b27da64a35db8af5acbf37638e9cbdba1af90049";
const checks = [];
function check(name, ok, detail = "") { checks.push({ name, ok: Boolean(ok), detail: ok ? "" : String(detail) }); }
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), "utf8"); }
function listJs(rel) {
    const out = [];
    const walk = (d) => {
        for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
            const p = path.posix.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (p.endsWith(".js")) out.push(p);
        }
    };
    walk(rel);
    return out;
}
const countDefs = (rel, re) => listJs(rel).reduce((n, f) => n + (re.test(read(f)) ? 1 : 0), 0);

// ---- STRUCTURAL -------------------------------------------------------------

const approval = require(path.join(ROOT, "src/approval"));
const notification = require(path.join(ROOT, "src/notification"));
check("one_canonical_approval_owner", typeof approval.createApprovalDomain === "function" && Object.isFrozen(approval));
check("one_canonical_notification_owner", typeof notification.createNotificationDomain === "function" && Object.isFrozen(notification));
check("APPROVAL_OWNER_COUNT=1", countDefs("src", /function createApprovalDomain\s*\(/) === 1);
check("NOTIFICATION_OWNER_COUNT=1", countDefs("src", /function createNotificationDomain\s*\(/) === 1);
check("NOTIFICATION_POLICY_OWNER_COUNT=1", countDefs("src", /function classify\s*\(\s*{/) === 1);
check("AUTHORITY_SOURCE_COUNT=1", countDefs("src", /async function loadAndEvaluateAuthority\s*\(/) === 1);

const AUTH_METHODS = ["evaluate", "authorize", "allow", "execute", "actuate", "grant", "mint", "loadAndEvaluateAuthority"];
const acc0 = require(path.join(ROOT, "src/cognition")).createMemoryAccStore();
const ap0 = approval.createApprovalDomain({ acc: acc0 });
const nd0 = notification.createNotificationDomain({ acc: acc0 });
check("approval_not_authority_source", !AUTH_METHODS.some((m) => m in ap0), Object.keys(ap0).join(","));
check("notification_not_authority_source", !AUTH_METHODS.some((m) => m in nd0), Object.keys(nd0).join(","));

const apDomainSrc = read("src/approval/domain.js");
const ntDomainSrc = read("src/notification/domain.js");
const FORBIDDEN_EXEC = /require\((['"]).*(actuation\/dispatcher|executeAuthorizedAction|embodimentDrivers|action\/actuation)\1\)/;
check("approval_no_direct_actuator", !FORBIDDEN_EXEC.test(apDomainSrc));
check("notification_no_actuator", !FORBIDDEN_EXEC.test(ntDomainSrc));
check("approval_execution_only_via_manager_continuation", /manager\.resumeConfirmation/.test(apDomainSrc));
check("approval_identity_separate", /requirement_ref/.test(apDomainSrc) && !/approval_id\s*=\s*requirement/.test(apDomainSrc));
check("notification_identity_separate", /notification_id/.test(ntDomainSrc) && !/approval_id\s*=\s*notification_id/.test(ntDomainSrc));
check("no_parallel_command_bus", !/createCommandBus|COMMAND_KINDS\s*=|new\s+CommandBus/.test(apDomainSrc + ntDomainSrc));
check("no_parallel_query_cache", !/QueryCache/.test(apDomainSrc + ntDomainSrc));
check("both_stores_use_canonical_kv", /getKv|putKv/.test(read("src/approval/store.js")) && /getKv|putKv/.test(read("src/notification/store.js")));
check("no_legacy_dependency", !/(legacy\s*console|lab\s*mission|ollama|openclaw|hermes)/i.test(apDomainSrc + ntDomainSrc));
// purposeSensitivity is privacy/projection only: no authority, HC or Manager source reads it,
// and the approval domain reads it in exactly two places (surface redaction, record create).
const frozenAuthoritySrc = [...listJs("src/authority"), ...listJs("src/manager"), ...listJs("src/action")].map(read).join("\n");
check("purpose_sensitivity_authority_paths_zero", !/purpose_?[sS]ensitivity/.test(frozenAuthoritySrc));
check("purpose_sensitivity_surface_only_in_approval", (apDomainSrc.match(/purpose_sensitivity/g) || []).length === 2 && /rec\.purpose_sensitivity/.test(apDomainSrc));
// Caller hint is never stored as the canonical classification: the record stores the policy result only.
check("purpose_hint_not_stored_as_truth", !/purpose_sensitivity:\s*purposeSensitivity/.test(apDomainSrc) && /resolvePurposeSensitivity\(/.test(apDomainSrc));

// R2 structure: the atomic primitive lives in ACC, and DP never touches SQLite directly.
const accStoreSrc = read("src/cognition/persistence/AccStore.js");
check("acc_atomic_transact_primitive", /transact\(work\)/.test(accStoreSrc) && /BEGIN IMMEDIATE/.test(accStoreSrc));
check("dp_no_raw_sqlite_bypass", !/database\.(run|get|all|exec)\(|\bSELECT\b|\bINSERT INTO\b|node:sqlite|sqlite3/.test(apDomainSrc + ntDomainSrc + read("src/approval/store.js") + read("src/notification/store.js")));
check("dp_stores_mutate_only_via_transact", /acc\.transact/.test(read("src/approval/store.js")) && /acc\.transact/.test(read("src/notification/store.js")));
check("dp_surface_detached", /detach\(/.test(apDomainSrc) && /detach\(/.test(ntDomainSrc));
check("dp_purpose_redacted_on_surface", /surfaceText\(rec\.purpose/.test(apDomainSrc));
check("dp_paged_discovery_cursor", /nextCursor/.test(apDomainSrc) && /nextCursor/.test(ntDomainSrc) && /encodeCursor/.test(read("src/canonical/kvIndex.js")));

// Frozen HC (authority/manager/action) source unchanged since the frozen HC SHA,
// except for the authorized HC persistence paths migrated in Targeted Reopen #2.
try {
    const out = cp.execSync(`git diff --name-only ${HC_FROZEN_SHA} -- src/authority src/manager src/action`, { cwd: ROOT, encoding: "utf8" }).trim();
    const authorized = new Set(["src/authority/store.js", "src/manager/internal/canonicalReplayLedger.js"]);
    const unexpected = out ? out.split(/\r?\n/).filter(f => f && !authorized.has(f)) : [];
    check("hc_frozen_source_unchanged", unexpected.length === 0, unexpected.join("\n"));
} catch (e) {
    check("hc_frozen_source_unchanged", false, `git check failed: ${e.message}`);
}

// ---- BEHAVIORAL -------------------------------------------------------------

// Copy-on-read/write ACC KV (SQLite-equivalent JSON round trip).
function copyingAcc() {
    const base = require(path.join(ROOT, "src/cognition")).createMemoryAccStore();
    const copy = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
    return {
        ...base,
        putKv: (k, v) => base.putKv(k, copy(v)),
        getKv: async (k) => copy(await base.getKv(k)),
        transact: (work) => base.transact((tx) => work({
            getKv: async (k) => copy(await tx.getKv(k)),
            putKv: async (k, v) => tx.putKv(k, copy(v))
        }))
    };
}
const T0 = 1_800_000_000_000;
function clockAt(t) { const f = () => t; f.set = (v) => { t = v; }; return f; }
const note = (nd, over) => nd.emitSource({ sourceType: "approval", sourceId: "apr-v", sourceOccurrenceId: "occ-v", sourceOccurrenceSequence: 1, occurredAt: T0, event: "pending", ...over });

async function probe(name, fn) {
    try { check(name, await fn()); } catch (e) { check(name, false, e.message); }
}

(async () => {
    const watchdog = setTimeout(() => {
        console.log(JSON.stringify({ status: "FAIL", checks: checks.length, failed: [{ name: "validator_watchdog", detail: "validator did not finish; a probe hung" }] }));
        process.exit(1);
    }, 240000);
    await probe("behavior_sensitivity_escalation_redacted", async () => {
        const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock: clockAt(T0) });
        const n = await note(nd, { sourceType: "device", sourceId: "dev-v", event: "error", severity: "normal", summary: "temp ok" });
        const e = await note(nd, { sourceType: "device", sourceId: "dev-v", event: "error", severity: "high", privacySensitivity: "SECRET", summary: "token=sk-LIVE-SECRET-123" });
        const got = await nd.get(n.notification_id);
        const listed = (await nd.list()).find((x) => x.notification_id === n.notification_id);
        return e.notification_id === n.notification_id && got.privacy_sensitivity === "SECRET" &&
            got.summary === "[REDACTED]" && listed.summary === "[REDACTED]" && JSON.stringify(got).indexOf("sk-LIVE") < 0;
    });

    await probe("behavior_terminal_no_resurrection_under_race", async () => {
        let bad = 0;
        for (let i = 0; i < 50; i += 1) {
            const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock: clockAt(T0) });
            const n = await note(nd, { sourceId: `apr-r${i}` });
            await Promise.all([note(nd, { sourceId: `apr-r${i}` }), nd.dismiss(n.notification_id)]);
            if ((await nd.get(n.notification_id)).state !== "DISMISSED") bad += 1;
        }
        return bad === 0;
    });

    await probe("behavior_index_concurrent_create_no_lost_entries", async () => {
        const acc = copyingAcc();
        const doms = [0, 1, 2, 3].map(() => notification.createNotificationDomain({ acc, clock: clockAt(T0) }));
        const made = await Promise.all(Array.from({ length: 120 }, (_, i) => note(doms[i % 4], { sourceId: `apr-c${i}`, sourceOccurrenceId: `o${i}` })));
        const seen = new Set((await doms[0].list({ limit: 500 })).map((r) => r.notification_id));
        return made.every((r) => seen.has(r.notification_id));
    });

    await probe("behavior_occurrence_dedup_new_after_terminal", async () => {
        const clock = clockAt(T0);
        const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock });
        const old = await note(nd, { sourceType: "mission", sourceId: "m-v", sourceOccurrenceId: "run-1", sourceOccurrenceSequence: 1, event: "failed", severity: "high" });
        await nd.dismiss(old.notification_id);
        clock.set(T0 + 1000);
        const fresh = await note(nd, { sourceType: "mission", sourceId: "m-v", sourceOccurrenceId: "run-2", sourceOccurrenceSequence: 2, occurredAt: T0 + 1000, event: "failed", severity: "high" });
        // R3C: run-1 (sequence 1) is below the stream high-water (2): a stale replay is rejected outright.
        const replay = await note(nd, { sourceType: "mission", sourceId: "m-v", sourceOccurrenceId: "run-1", sourceOccurrenceSequence: 1, event: "failed", severity: "high" });
        return fresh.notification_id !== old.notification_id && fresh.state === "ACTIVE" && replay === null;
    });

    await probe("behavior_bounded_list_and_retention", async () => {
        const clock = clockAt(T0);
        const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock, retentionMs: 1000 });
        const live = await note(nd, { sourceId: "apr-live", sourceOccurrenceId: "live" });
        for (let i = 0; i < 30; i += 1) await nd.dismiss((await note(nd, { sourceId: `apr-d${i}`, sourceOccurrenceId: `d${i}` })).notification_id);
        clock.set(T0 + 10_000);
        const removed = await nd.compact();
        const rest = await nd.list({ limit: 5 });
        return removed === 30 && rest.length === 1 && rest[0].notification_id === live.notification_id;
    });

    // R2 behavioral probes (F10, discovery >500, purpose privacy, atomic create, 2 OS processes).
    const plainAcc = () => require(path.join(ROOT, "src/cognition")).createMemoryAccStore();
    const { makeApprovalStore } = require(path.join(ROOT, "src/approval/store"));

    await probe("behavior_detached_projection", async () => {
        const nd = notification.createNotificationDomain({ acc: plainAcc(), clock: clockAt(T0) });
        const n = await note(nd, { sourceId: "apr-d", sourceOccurrenceId: "occ-d", sourceOccurrenceSequence: 1, targetSurfaces: ["console"] });
        const view = await nd.get(n.notification_id);
        view.target_surfaces.push("evil");
        view.source_ref.entity_id = "TAMPERED";
        const again = await nd.get(n.notification_id);
        return again.target_surfaces.length === 1 && again.source_ref.entity_id === "apr-d";
    });

    await probe("behavior_complete_pagination_over_500", async () => {
        const nd = notification.createNotificationDomain({ acc: plainAcc(), clock: clockAt(T0) });
        for (let i = 0; i < 600; i += 1) await note(nd, { sourceId: `apr-pg${i}`, sourceOccurrenceId: `o${i}` });
        const seen = [];
        let cursor = null;
        do {
            const r = await nd.page({ limit: 17, cursor });
            seen.push(...r.items.map((x) => x.notification_id));
            cursor = r.nextCursor;
        } while (cursor);
        return seen.length === 600 && new Set(seen).size === 600;
    });

    await probe("behavior_purpose_redacted_on_surface", async () => {
        const acc = plainAcc();
        const store = makeApprovalStore(acc);
        const ap = approval.createApprovalDomain({ store });
        await store.createIfAbsent({ approval_id: "apr-pp", requirement_ref: "req-pp", purpose: "token=sk-LIVE-VALIDATOR",
            purpose_sensitivity: "SECRET", state: "PENDING", revision: 1, created_at: T0, expires_at: T0 + 1000, decision_at: null,
            authority_result: "PENDING", verification_result: "UNKNOWN", capability_id: "cap", source_ref: null, risk: null, effect: null, scope: null });
        const got = await ap.get("apr-pp");
        return got.purpose === "[REDACTED]" && JSON.stringify(got).indexOf("sk-LIVE") < 0;
    });

    await probe("behavior_atomic_create_rollback", async () => {
        const base = plainAcc();
        const failing = { ...base, transact: (work) => base.transact((tx) => work({
            getKv: (k) => tx.getKv(k),
            putKv: async (k, v) => { if (k.startsWith("approval:rec:")) throw new Error("injected"); return tx.putKv(k, v); }
        })) };
        const rec = { approval_id: "apr-ar", requirement_ref: "req-ar", state: "PENDING", revision: 1, created_at: T0, expires_at: T0 + 1000 };
        let threw = false;
        try { await makeApprovalStore(failing).createIfAbsent(rec); } catch { threw = true; }
        const page = await approval.createApprovalDomain({ store: makeApprovalStore(base) }).page({ limit: 500 });
        return threw && page.items.length === 0;
    });

    // Two independent OS processes over one SQLite file, then a third process reads back.
    await probe("behavior_cross_process_no_lost_index_entries", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-dp-validate-"));
        const file = path.join(dir, "acc.sqlite");
        try {
            const Database = require(path.join(ROOT, "src/memory/db/Database"));
            const migrate = require(path.join(ROOT, "src/memory/db/migrate"));
            const db = new Database(file);
            await db.open();
            await migrate(db);
            await db.close();
            const worker = path.join(ROOT, "tests/uix-w5/fixtures/dpProcessWorker.js");
            const run = (args) => new Promise((resolve) => {
                const c = cp.spawn(process.execPath, [worker, ...args], { stdio: ["ignore", "pipe", "pipe"] });
                let out = "";
                c.stdout.on("data", (d) => { out += d; });
                c.on("close", (code) => resolve({ code, out }));
            });
            const [a, b] = await Promise.all([run(["create", file, "approval", "va", "60"]), run(["create", file, "notification", "vb", "60"])]);
            if (a.code !== 0 || b.code !== 0) return false;
            const apprRead = JSON.parse((await run(["read", file, "approval", "17"])).out).ids;
            const noteRead = JSON.parse((await run(["read", file, "notification", "17"])).out).ids;
            const apprAcked = JSON.parse(a.out).ids;
            const noteAcked = JSON.parse(b.out).ids;
            const all = (acked, read) => { const s = new Set(read); return acked.length === 60 && read.length === 60 && acked.every((id) => s.has(id)); };
            return all(apprAcked, apprRead) && all(noteAcked, noteRead);
        }
        finally {
            try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* OS releases handles later */ }
        }
    });

    // P2-2 BEHAVIORAL bridge check: executes the production Approval->Manager/HC path
    // (tests/uix-w5/fixtures/dpBridgeProbe.js) in a child process with the test env
    // (audit dir isolated). A static regex cannot prove bridge truth; this does.
    let bridge = null;
    try {
        const out = cp.execFileSync(process.execPath, ["--require", "./tests/helpers/testEnv.js", "tests/uix-w5/fixtures/dpBridgeProbe.js"],
            { cwd: ROOT, encoding: "utf8", timeout: 300000, stdio: ["ignore", "pipe", "pipe"] });
        bridge = JSON.parse(out.trim().split("\n").pop()).cases;
        check("bridge_probe_executes", true);
    } catch (e) {
        check("bridge_probe_executes", false, String((e.stdout || e.message || "")).slice(0, 300));
    }
    const matches = (c, want) => Boolean(c) && Object.entries(want).every(([k, v]) => c[k] === v);
    const NOT_EVALUATED = { authority_result: "NOT_EVALUATED", verification_result: "BRIDGE_FAILED", manager_outcome: "BRIDGE_FAILED", execution_id: null };
    const trueDeny = { approval_state: "APPROVED", authority_result: "DENY", verification_result: "AUTHORITY_DENIED", manager_outcome: "AUTHORITY_DENIED", execution_id: null };
    check("bridge_true_gate_deny_verified", matches(bridge?.A_TRUE_GATE_DENY, trueDeny));
    check("bridge_failure_not_evaluated_verified", matches(bridge?.B_BRIDGE_THROWS_BEFORE_GATE, { ...NOT_EVALUATED, approval_state: "APPROVED" }));
    check("bridge_unknown_continuation_fail_closed", matches(bridge?.C_UNKNOWN_CONTINUATION, { ...NOT_EVALUATED, approval_state: "APPROVED" }));
    check("bridge_gate_fault_not_fabricated_deny", matches(bridge?.D_GATE_THROWS, { ...NOT_EVALUATED, approval_state: "APPROVED" }));
    const probeCases = ["A_TRUE_GATE_DENY", "B_BRIDGE_THROWS_BEFORE_GATE", "C_UNKNOWN_CONTINUATION", "D_GATE_THROWS"];
    const executions = bridge ? probeCases.filter((k) => bridge[k].execution_id !== null).length : null;
    check("bridge_probe_zero_executions", executions === 0, `executions=${executions}`);
    const purposeRows = bridge ? Object.values(bridge.E_PURPOSE_CLASSES) : [];
    const sameTruth = purposeRows.length === 5 && purposeRows.every((c) => JSON.stringify(c) === JSON.stringify(purposeRows[0]));
    check("purpose_class_cannot_change_authority_truth", sameTruth && matches(purposeRows[0], trueDeny));

    // R2C2 purpose privacy OWNERSHIP (behavioral). A caller NORMAL hint must not disclose a
    // secret purpose; missing and stricter-than-canonical classification stay redacted.
    // The probe mints a real canonical requirement (authority evaluator) and runs
    // createFromSuspension, so a regression that stores the caller hint as truth FAILS here.
    let purposeOwnership = null;
    try {
        const out = cp.execFileSync(process.execPath, ["--require", "./tests/helpers/testEnv.js", "tests/uix-w5/fixtures/dpPurposeProbe.js"],
            { cwd: ROOT, encoding: "utf8", timeout: 300000, stdio: ["ignore", "pipe", "pipe"] });
        purposeOwnership = JSON.parse(out.trim().split("\n").pop()).cases;
        check("purpose_ownership_probe_executes", true);
    } catch (e) {
        check("purpose_ownership_probe_executes", false, String((e.stdout || e.message || "")).slice(0, 300));
    }
    const redactedNoLeak = (c) => Boolean(c) && c.purpose === "[REDACTED]" && c.leaked === false;
    check("behavior_caller_normal_secret_purpose_redacted", redactedNoLeak(purposeOwnership?.A_CALLER_NORMAL_SECRET_PURPOSE));
    check("behavior_missing_classification_redacted", redactedNoLeak(purposeOwnership?.B_MISSING_CLASSIFICATION));
    check("behavior_canonical_secret_caller_normal_redacted", redactedNoLeak(purposeOwnership?.C_CANONICAL_SECRET_CALLER_NORMAL));
    const trustedNormal = purposeOwnership?.D_CANONICAL_NORMAL_CALLER_NORMAL;
    check("behavior_trusted_canonical_normal_surface_policy", Boolean(trustedNormal) && trustedNormal.purpose === "token=sk-r2c2-validator-mark" && trustedNormal.leaked === true);
    // R3 P2: a missing caller hint must not override canonical classification.
    check("r3_purpose_missing_hint_behavioral",
        purposeOwnership?.E_CANONICAL_NORMAL_HINT_ABSENT?.leaked === true
        && purposeOwnership?.E_CANONICAL_NORMAL_HINT_ABSENT?.purpose === "token=sk-r2c2-validator-mark"
        && redactedNoLeak(purposeOwnership?.F_CANONICAL_SENSITIVE_HINT_ABSENT));

    // R3 P1: an unrelated write on the same SQLite connection must not be rolled back by another
    // subsystem's transaction. Red on the start SHA: the journal row is acknowledged, then lost.
    await probe("r3_tx_isolation_behavioral", async () => {
        const fsx = require("node:fs");
        const os = require("node:os");
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        const migrateMod = require(path.join(ROOT, "src/memory/db/migrate"));
        const { createSqliteAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
        const dir = fsx.mkdtempSync(path.join(os.tmpdir(), "dp-validate-r3-"));
        const file = path.join(dir, "tx.sqlite");
        let db = new dbMod(file);
        try {
            await db.open();
            await migrateMod(db);
            const acc = createSqliteAccStore(db);
            let reached;
            const barrier = new Promise((resolve) => { reached = resolve; });
            const dp = acc.transact(async (tx) => {
                await tx.putKv("dp:validate", { staged: true });
                reached();
                await new Promise((resolve) => setTimeout(resolve, 20));
                throw new Error("DP_FAIL");
            }).catch(() => "rolled_back");
            await barrier;
            const row = { eventId: "validate-journal", type: "probe", occurredAt: T0, monotonic: 1, source: "v", provenance: "v",
                subject: "v", sessionId: "v", correlationId: "v", confidence: 1, payload: {}, prevHash: "0", hash: "h" };
            const ack = await acc.appendEvent(row);
            await dp;
            await db.close();
            db = new dbMod(file);
            await db.open();
            return ack.duplicate === false && (await createSqliteAccStore(db).lastJournalRow())?.eventId === "validate-journal";
        }
        finally {
            await db.close().catch(() => {});
            fsx.rmSync(dir, { recursive: true, force: true });
        }
    });

    // R3 P2: a compacted occurrence replayed with a different occurredAt must stay suppressed.
    // Red on the start SHA: the skewed replay resurrects an ACTIVE notification.
    await probe("r3_post_compaction_replay_behavioral", async () => {
        const DAY = 86_400_000;
        const clock = { now: T0 };
        const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock: () => clock.now, retentionMs: 7 * DAY });
        const first = await note(nd, { sourceOccurrenceId: "occ-r3", sourceOccurrenceSequence: 1, occurredAt: T0 });
        await nd.dismiss(first.notification_id);
        clock.now = T0 + 8 * DAY;
        await nd.compact();
        const exact = await note(nd, { sourceOccurrenceId: "occ-r3", sourceOccurrenceSequence: 1, occurredAt: T0 });
        const skewed = await note(nd, { sourceOccurrenceId: "occ-r3", sourceOccurrenceSequence: 1, occurredAt: T0 + 7.5 * DAY });
        return exact === null && skewed === null && (await nd.list({ state: "ACTIVE" })).length === 0;
    });

    // R3C P2 (red on d10d8d37): once the tombstone is pruned, the same occurrence replayed with a fresh
    // occurredAt must stay rejected. The sequence high-water is the fence, not the tombstone.
    await probe("r3c_post_retention_replay_behavioral", async () => {
        const DAY = 86_400_000;
        const clock = clockAt(T0);
        const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock, retentionMs: 7 * DAY });
        const first = await note(nd, { sourceOccurrenceId: "occ-r3c", sourceOccurrenceSequence: 1, occurredAt: T0 });
        await nd.dismiss(first.notification_id);
        clock.set(T0 + 8 * DAY);
        await nd.compact();
        clock.set(T0 + 16 * DAY + 1); // tombstone pruned
        await nd.compact();
        clock.set(T0 + 40 * DAY);
        const replay = await note(nd, { sourceOccurrenceId: "occ-r3c", sourceOccurrenceSequence: 1, occurredAt: T0 + 39 * DAY });
        return replay === null && (await nd.list({ state: "ACTIVE" })).length === 0;
    });

    // R3C P2: sequence is required; higher sequence + new id is accepted; id/sequence conflicts fail closed.
    await probe("r3c_sequence_contract_behavioral", async () => {
        const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock: clockAt(T0) });
        const base = { sourceType: "approval", sourceId: "apr-r3c-seq", event: "pending", severity: "high", occurredAt: T0 };
        const missing = await nd.emitSource({ ...base, sourceOccurrenceId: "occ-a" }).then(() => false, (e) => e.code === "SOURCE_OCCURRENCE_SEQUENCE_REQUIRED");
        const one = await note(nd, { sourceId: "apr-r3c-seq", sourceOccurrenceId: "occ-a", sourceOccurrenceSequence: 1 });
        const two = await note(nd, { sourceId: "apr-r3c-seq", sourceOccurrenceId: "occ-b", sourceOccurrenceSequence: 2 });
        const sameSeqOtherId = await note(nd, { sourceId: "apr-r3c-seq", sourceOccurrenceId: "occ-c", sourceOccurrenceSequence: 2 }).then(() => false, (e) => e.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT");
        const sameIdOtherSeq = await note(nd, { sourceId: "apr-r3c-seq", sourceOccurrenceId: "occ-a", sourceOccurrenceSequence: 3 }).then(() => false, (e) => e.code === "SOURCE_OCCURRENCE_IDENTITY_CONFLICT");
        const stale = await note(nd, { sourceId: "apr-r3c-seq", sourceOccurrenceId: "occ-z", sourceOccurrenceSequence: 1 });
        return missing && one && two && sameSeqOtherId && sameIdOtherSeq && stale === null && (await nd.list({ limit: 10 })).length === 2;
    });

    // R3C P2: the high-water survives a real SQLite close and reopen, so a stale replay stays rejected.
    await probe("r3c_high_water_reopen_behavioral", async () => {
        const fsx = require("node:fs");
        const os = require("node:os");
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        const migrateMod = require(path.join(ROOT, "src/memory/db/migrate"));
        const { createSqliteAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
        const DAY = 86_400_000;
        const dir = fsx.mkdtempSync(path.join(os.tmpdir(), "dp-validate-r3c-"));
        const file = path.join(dir, "hw.sqlite");
        const clock = clockAt(T0);
        let db = new dbMod(file);
        try {
            await db.open();
            await migrateMod(db);
            const nd = notification.createNotificationDomain({ acc: createSqliteAccStore(db), clock, retentionMs: 7 * DAY });
            const first = await note(nd, { sourceOccurrenceId: "occ-hw", sourceOccurrenceSequence: 1 });
            await nd.dismiss(first.notification_id);
            clock.set(T0 + 8 * DAY);
            await nd.compact();
            clock.set(T0 + 16 * DAY + 1);
            await nd.compact();
            await db.close();
            db = new dbMod(file);
            await db.open();
            const reopened = notification.createNotificationDomain({ acc: createSqliteAccStore(db), clock, retentionMs: 7 * DAY });
            const stale = await note(reopened, { sourceOccurrenceId: "occ-hw", sourceOccurrenceSequence: 1, occurredAt: T0 + 30 * DAY });
            const next = await note(reopened, { sourceOccurrenceId: "occ-hw-2", sourceOccurrenceSequence: 2 });
            return stale === null && next !== null && next.source_occurrence_id === "occ-hw-2";
        }
        finally {
            await db.close().catch(() => {});
            fsx.rmSync(dir, { recursive: true, force: true });
        }
    });

    // R4 P1: transaction membership is explicit. An unrelated write made inside an open span must be refused
    // before acknowledgement, an external write must survive, and a finished tx capability must fail closed.
    // Red on the start SHA: the in-span write is acknowledged and then rolled back.
    await probe("r4_tx_ownership_behavioral", async () => {
        const fsx = require("node:fs");
        const os = require("node:os");
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        const migrateMod = require(path.join(ROOT, "src/memory/db/migrate"));
        const { createSqliteAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
        const dir = fsx.mkdtempSync(path.join(os.tmpdir(), "dp-validate-r4-"));
        const file = path.join(dir, "own.sqlite");
        const journalRow = (id) => ({ eventId: id, type: "probe", occurredAt: T0, monotonic: 1, source: "v", provenance: "v",
            subject: "v", sessionId: "v", correlationId: "v", confidence: 1, payload: {}, prevHash: "0", hash: `h-${id}` });
        let db = new dbMod(file);
        try {
            await db.open();
            await migrateMod(db);
            const acc = createSqliteAccStore(db);
            let inSpan = null;
            await acc.transact(async (tx) => {
                await tx.putKv("dp:validate-r4", { staged: true });
                await new Promise((resolve) => setImmediate(resolve));
                inSpan = await acc.appendEvent(journalRow("validate-r4-inspan")).then(() => "acked", (e) => e.code);
                throw new Error("DP_FAIL");
            }).catch(() => "rolled_back");
            let captured;
            await db.transaction(async (tx) => { captured = tx; });
            const expired = await captured.run("SELECT 1").then(() => false, (e) => e.code === "TX_CAPABILITY_EXPIRED");
            const span = acc.transact(async (tx) => {
                await tx.putKv("dp:validate-r4-ext", { staged: true });
                await new Promise((resolve) => setTimeout(resolve, 20));
                throw new Error("DP_FAIL");
            }).catch(() => "rolled_back");
            const external = await acc.appendEvent(journalRow("validate-r4-external")).then(() => "acked", (e) => e.code);
            await span;
            await db.close();
            db = new dbMod(file);
            await db.open();
            const ids = (await createSqliteAccStore(db).eventsAfterSeq(0)).map((r) => r.eventId);
            return inSpan === "UNSCOPED_DB_CALL_DURING_ACTIVE_TRANSACTION" && expired && external === "acked"
                && ids.includes("validate-r4-external") && !ids.includes("validate-r4-inspan");
        }
        finally {
            await db.close().catch(() => {});
            fsx.rmSync(dir, { recursive: true, force: true });
        }
    });

    // R4 P2: a missing, null, malformed, or non-canonical privacy label is SECRET, never NORMAL. The raw
    // summary must not surface. An explicit NORMAL still means NORMAL. Red on the start SHA: omission leaks.
    await probe("r4_notification_privacy_default_behavioral", async () => {
        const RAW = "token=sk-R4-VALIDATOR-PROBE";
        const nd = notification.createNotificationDomain({ acc: copyingAcc(), clock: clockAt(T0) });
        let serial = 0;
        const emitWith = (extra) => { serial += 1; return note(nd, { sourceId: `apr-r4-v-${serial}`, sourceOccurrenceId: `occ-r4-v-${serial}`, summary: RAW, ...extra }); };
        const omitted = [{}, { privacySensitivity: undefined }, { privacySensitivity: null }, { privacySensitivity: 42 }, { privacySensitivity: "PUBLIC" }];
        const omittedOk = [];
        for (const extra of omitted) {
            const r = await emitWith(extra);
            omittedOk.push(r.privacy_sensitivity === "SECRET" && r.summary === "[REDACTED]" && !JSON.stringify(r).includes(RAW));
        }
        const normal = await emitWith({ privacySensitivity: "NORMAL", summary: "temp ok" });
        return omittedOk.every(Boolean) && normal.privacy_sensitivity === "NORMAL" && normal.summary === "temp ok";
    });

    // R5 helpers: every wait is bounded, so a wedged start-SHA run reports FAIL instead of hanging.
    const within = (promise, ms) => Promise.race([
        promise.then((v) => ({ ok: true, v }), (e) => ({ ok: false, code: e && e.code })),
        new Promise((resolve) => setTimeout(() => resolve("TIMEOUT"), ms))
    ]);
    const kvRow = (key) => ["INSERT INTO acc_kv (key, value) VALUES (?, ?)", [key, "1"]];
    const tmpDb = async (name, options) => {
        const fsx = require("node:fs");
        const os = require("node:os");
        const dir = fsx.mkdtempSync(path.join(os.tmpdir(), "dp-validate-r5-"));
        const db = new (require(path.join(ROOT, "src/memory/db/Database")))(path.join(dir, name), options);
        await require(path.join(ROOT, "src/memory/db/migrate"))(db);
        return { db, dir };
    };
    // Best effort: a hung span may still hold the file open on Windows; the probe result is already decided.
    const rmDir = (dir) => { try { require("node:fs").rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } };

    // R5 P1: a span exits with no transaction open. Transaction control through the capability is refused,
    // a transaction left open by another path is rolled back at span exit (never committed), and the next
    // acknowledged write survives reopen. Red on the start SHA: BEGIN is accepted and the later write is lost.
    await probe("r5_dangling_tx_behavioral", async () => {
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        const { db: first, dir } = await tmpDb("dangling.sqlite");
        const file = path.join(dir, "dangling.sqlite");
        let db = first;
        try {
            const beginRefused = await within(db.exclusive(async (tx) => { await tx.run("BEGIN IMMEDIATE"); }), 3000)
                .then((r) => r.ok === false && r.code === "TX_CONTROL_NOT_ALLOWED");
            const leftOpen = await within(db.exclusive(async (tx) => {
                await new Promise((resolve, reject) => db.db.run("BEGIN IMMEDIATE", (e) => (e ? reject(e) : resolve())));
                await tx.run(...kvRow("validate-r5-dangling"));
            }), 3000).then((r) => r.ok === false && r.code === "DB_TX_DANGLING_AT_SPAN_EXIT");
            await within(db.run(...kvRow("validate-r5-acked")), 3000);
            await db.close();
            db = new dbMod(file);
            await db.open();
            const keys = (await db.all("SELECT key FROM acc_kv")).map((r) => r.key);
            return beginRefused === true && leftOpen === true
                && keys.includes("validate-r5-acked") && !keys.includes("validate-r5-dangling");
        }
        finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // R5 P1: a ROLLBACK that fails is not swallowed. The span reports failure and the next acknowledged write
    // is not joined to the still-open transaction. Red on the start SHA: the write is acked and then lost.
    await probe("r5_rollback_failure_behavioral", async () => {
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        const { db: first, dir } = await tmpDb("rollback.sqlite");
        const file = path.join(dir, "rollback.sqlite");
        let db = first;
        try {
            const origRun = db.db.run;
            let failed = 0;
            db.db.run = function (sql, params, cb) {
                if (sql === "ROLLBACK" && failed < 1) { failed += 1; return cb.call({}, new Error("SQLITE_BUSY injected")); }
                return origRun.apply(this, arguments);
            };
            const span = await within(db.transaction(async (tx) => {
                await tx.run(...kvRow("validate-r5-rolled"));
                throw new Error("VALIDATE_WORK_FAILED");
            }), 3000);
            // R6 law: a failed ROLLBACK poisons the instance; the next write on it is refused, not acknowledged.
            const refused = await within(db.run(...kvRow("validate-r5-after-rollback")), 3000);
            await db.close();
            db = new dbMod(file);
            await db.open();
            const keys = (await db.all("SELECT key FROM acc_kv")).map((r) => r.key);
            return span.ok === false && span.code === "DB_TX_ROLLBACK_FAILED"
                && refused.ok === false && refused.code === "DB_CONNECTION_POISONED"
                && !keys.includes("validate-r5-after-rollback") && !keys.includes("validate-r5-rolled");
        }
        finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // R5 P2: a span that waits on a caller queued behind it is released at its deadline; later work progresses;
    // an unscoped call from inside the span fails fast. Red on the start SHA: the span and the queue wedge.
    await probe("r5_self_dependency_behavioral", async () => {
        const { db, dir } = await tmpDb("deadlock.sqlite", { spanDeadlineMs: 150 });
        try {
            let outside;
            const span = db.exclusive(async (tx) => { await tx.run(...kvRow("validate-r5-self")); await outside; });
            outside = db.run(...kvRow("validate-r5-outside"));
            const spanRes = await within(span, 3000);
            const outsideRes = await within(outside, 3000);
            const fastRes = await within(db.exclusive(async () => db.run(...kvRow("validate-r5-fast"))), 3000);
            const closed = await within(db.close(), 3000);
            return spanRes.ok === false && spanRes.code === "DB_SPAN_DEADLINE_EXCEEDED"
                && outsideRes.ok === true
                && fastRes.ok === false && fastRes.code === "UNSCOPED_DB_CALL_DURING_ACTIVE_TRANSACTION"
                && closed.ok === true;
        }
        finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // R5 parity: the same scenario yields the same outcome class on the memory and SQLite ACC backends.
    // Red on the start SHA: memory accepts an unscoped in-span write that SQLite refuses.
    await probe("r5_memory_sqlite_parity_behavioral", async () => {
        const cognition = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
        const scenario = async (acc) => {
            const inSpan = await within(acc.transact(async () => acc.putKv("validate-r5-p", 1)), 3000);
            let captured;
            await acc.transact(async (tx) => { captured = tx; });
            const stale = await within(captured.putKv("validate-r5-stale", 1), 3000);
            let outside;
            const span = acc.transact(async (tx) => { await tx.putKv("validate-r5-s", 1); await outside; });
            outside = acc.putKv("validate-r5-o", 1);
            const deadlock = await within(span, 3000);
            return [inSpan.ok === false ? inSpan.code : "accepted", stale.ok === false ? stale.code : "accepted",
                deadlock === "TIMEOUT" ? "TIMEOUT" : (deadlock.ok === false ? deadlock.code : "resolved")];
        };
        const memory = await scenario(cognition.createMemoryAccStore({ spanDeadlineMs: 150 }));
        const { db, dir } = await tmpDb("parity.sqlite", { spanDeadlineMs: 150 });
        try {
            const sqlite = await scenario(cognition.createSqliteAccStore(db));
            const expected = ["UNSCOPED_DB_CALL_DURING_ACTIVE_TRANSACTION", "TX_CAPABILITY_EXPIRED", "DB_SPAN_DEADLINE_EXCEEDED"];
            return JSON.stringify(memory) === JSON.stringify(sqlite) && JSON.stringify(sqlite) === JSON.stringify(expected);
        }
        finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // R5 P2: a transaction capability minted by Database A fails closed while a Database B span is live,
    // and its write lands in neither database. Red on the start SHA: the write is accepted and lands in A.
    await probe("r5_foreign_db_capability_behavioral", async () => {
        const { db: a, dir: dirA } = await tmpDb("foreign-a.sqlite");
        const { db: b, dir: dirB } = await tmpDb("foreign-b.sqlite");
        try {
            let outcome = null;
            await a.exclusive(async (capA) => {
                const res = await within(b.exclusive(async () => capA.run(...kvRow("validate-r5-foreign"))), 3000);
                outcome = res.ok === false ? res.code : "accepted";
            });
            const rowsA = await a.all("SELECT key FROM acc_kv WHERE key = ?", ["validate-r5-foreign"]);
            const rowsB = await b.all("SELECT key FROM acc_kv WHERE key = ?", ["validate-r5-foreign"]);
            return outcome === "FOREIGN_DB_TX_CAPABILITY" && rowsA.length === 0 && rowsB.length === 0;
        }
        finally {
            await within(a.close(), 2000);
            await within(b.close(), 2000);
            rmDir(dirA);
            rmDir(dirB);
        }
    });

    // R6 F1: a lifecycle statement hidden behind a string literal containing "--" or ";" is refused by the
    // capability, and the write made earlier in the span is not committed by it. Red on the R5 candidate:
    // the "--" inside the literal swallowed the "; COMMIT", the guard passed it, and the write became durable.
    await probe("r6_f1_lexical_smuggling_behavioral", async () => {
        const { db, dir } = await tmpDb("r6-lexical.sqlite");
        try {
            const smuggle = await within(db.transaction(async (tx) => {
                await tx.run(...kvRow("validate-r6-before-smuggle"));
                await tx.exec("SELECT '--'; COMMIT");
            }), 3000);
            const literal = await within(db.transaction(async (tx) => {
                await tx.run(...kvRow("validate-r6-literal"));
                await tx.exec("SELECT 'COMMIT; -- ok'");
            }), 3000);
            const rows = (await db.all("SELECT key FROM acc_kv WHERE key LIKE 'validate-r6-%'")).map((r) => r.key);
            return smuggle.ok === false && smuggle.code === "TX_CONTROL_NOT_ALLOWED"
                && literal.ok === true && rows.includes("validate-r6-literal") && !rows.includes("validate-r6-before-smuggle");
        }
        finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // R6 F2: an expired span's callback cannot mutate through plain Database calls or the capability, on SQLite
    // and on Memory. Red on the R5 candidate: plain db.run and putKv from the zombie were accepted after timeout.
    await probe("r6_f2_zombie_sqlite_behavioral", async () => {
        const { db, dir } = await tmpDb("r6-zombie.sqlite", { spanDeadlineMs: 80 });
        try {
            let captured;
            let zombie = null;
            const span = await within(db.exclusive(async (tx) => {
                captured = tx;
                await new Promise((resolve) => setTimeout(resolve, 200));
                zombie = await Promise.all([
                    within(db.run(...kvRow("validate-r6-zombie-run")), 2000),
                    within(db.exec("INSERT INTO acc_kv (key, value) VALUES ('validate-r6-zombie-exec', '1')"), 2000),
                    within(captured.run(...kvRow("validate-r6-zombie-cap")), 2000)
                ]);
            }), 3000);
            await within(db.run(...kvRow("validate-r6-external")), 2000);
            await new Promise((resolve) => setTimeout(resolve, 300));
            const rows = (await db.all("SELECT key FROM acc_kv WHERE key LIKE 'validate-r6-zombie%'")).map((r) => r.key);
            return span.ok === false && span.code === "DB_SPAN_DEADLINE_EXCEEDED"
                && zombie !== null && zombie.every((r) => r.ok === false) && rows.length === 0;
        }
        finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    await probe("r6_f2_zombie_memory_behavioral", async () => {
        const { createMemoryAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
        const acc = createMemoryAccStore({ spanDeadlineMs: 80 });
        let captured;
        let zombie = null;
        const span = await within(acc.transact(async (tx) => {
            captured = tx;
            await new Promise((resolve) => setTimeout(resolve, 200));
            zombie = await Promise.all([
                within(acc.putKv("validate-r6-zombie-put", 1), 2000),
                within(captured.putKv("validate-r6-zombie-cap", 1), 2000)
            ]);
        }), 3000);
        await within(acc.putKv("validate-r6-external", 1), 2000);
        await new Promise((resolve) => setTimeout(resolve, 300));
        return span.ok === false && span.code === "DB_SPAN_DEADLINE_EXCEEDED"
            && zombie !== null && zombie.every((r) => r.ok === false)
            && (await acc.getKv("validate-r6-zombie-put")) === null
            && (await acc.getKv("validate-r6-zombie-cap")) === null;
    });

    // R6 F3/F4: a ROLLBACK that does not complete is never success. The instance is poisoned, its handle is
    // released, later calls on it are refused, and a new instance on the same file takes the lock and works.
    // Red on the R5 candidate: the failed ROLLBACK was swallowed and the same instance kept accepting writes.
    await probe("r6_f3_f4_rollback_poison_behavioral", async () => {
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        const { db: first, dir } = await tmpDb("r6-poison.sqlite");
        const file = path.join(dir, "r6-poison.sqlite");
        let db = first;
        let next = null;
        try {
            const origRun = db.db.run;
            db.db.run = function (sql, params, cb) {
                if (sql === "ROLLBACK") return cb.call({}, new Error("SQLITE_BUSY injected"));
                return origRun.apply(this, arguments);
            };
            const span = await within(db.transaction(async (tx) => {
                await tx.run(...kvRow("validate-r6-uncommitted"));
                throw new Error("VALIDATE_WORK_FAILED");
            }), 3000);
            const later = await within(db.run(...kvRow("validate-r6-refused")), 2000);
            const handleReleased = db.db === null;
            await within(db.close(), 2000);
            next = new dbMod(file);
            await next.open();
            const acked = await within(next.run(...kvRow("validate-r6-new-instance")), 3000);
            const keys = (await next.all("SELECT key FROM acc_kv WHERE key LIKE 'validate-r6-%'")).map((r) => r.key);
            return span.ok === false && span.code === "DB_TX_ROLLBACK_FAILED"
                && later.ok === false && later.code === "DB_CONNECTION_POISONED"
                && handleReleased && acked.ok === true
                && keys.length === 1 && keys[0] === "validate-r6-new-instance";
        }
        finally {
            if (next) await within(next.close(), 2000);
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    await probe("r6_memory_poison_parity_behavioral", async () => {
        const { createMemoryAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
        const acc = createMemoryAccStore({ faults: { rollback: () => { throw new Error("ROLLBACK injected"); } } });
        const span = await within(acc.transact(async (tx) => {
            await tx.putKv("validate-r6-mem", 1);
            throw new Error("VALIDATE_WORK_FAILED");
        }), 3000);
        const later = await within(acc.putKv("validate-r6-mem-after", 1), 2000);
        return span.ok === false && span.code === "DB_TX_ROLLBACK_FAILED" && later.ok === false && later.code === "DB_CONNECTION_POISONED";
    });

    // ---- R3: Transaction Ownership Convergence Behavioral Probes (Section 28) ---

    // 1. public db.run("BEGIN IMMEDIATE") rejected
    await probe("r3_public_begin_rejected", async () => {
        const { db, dir } = await tmpDb("r3-begin.sqlite");
        try {
            const res = await within(db.run("BEGIN IMMEDIATE"), 2000);
            return res.ok === false && res.code === "TX_CONTROL_NOT_ALLOWED";
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // 2. public db.exec("ROLLBACK") rejected
    await probe("r3_public_rollback_rejected", async () => {
        const { db, dir } = await tmpDb("r3-rollback.sqlite");
        try {
            const res = await within(db.exec("ROLLBACK"), 2000);
            return res.ok === false && res.code === "TX_CONTROL_NOT_ALLOWED";
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // 3. SAVEPOINT / RELEASE rejected
    await probe("r3_savepoint_release_rejected", async () => {
        const { db, dir } = await tmpDb("r3-savepoint.sqlite");
        try {
            const sp = await within(db.run("SAVEPOINT sp1"), 2000);
            const rel = await within(db.exec("RELEASE sp1"), 2000);
            const rbTo = await within(db.run("ROLLBACK TO sp1"), 2000);
            return sp.ok === false && sp.code === "TX_CONTROL_NOT_ALLOWED"
                && rel.ok === false && rel.code === "TX_CONTROL_NOT_ALLOWED"
                && rbTo.ok === false && rbTo.code === "TX_CONTROL_NOT_ALLOWED";
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // 4. multi-statement lifecycle smuggling rejected pre-execution (0 partial execution)
    await probe("r3_multistatement_smuggling_rejected_pre_execution", async () => {
        const { db, dir } = await tmpDb("r3-smuggle.sqlite");
        try {
            await within(db.run("CREATE TABLE probe (val TEXT)"), 2000);
            const res = await within(db.exec("INSERT INTO probe VALUES ('before'); BEGIN IMMEDIATE; INSERT INTO probe VALUES ('after')"), 2000);
            const rows = await within(db.all("SELECT val FROM probe"), 2000);
            return res.ok === false && res.code === "TX_CONTROL_NOT_ALLOWED"
                && rows.ok === true && Array.isArray(rows.v) && rows.v.length === 0;
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // 5. harmless literal containing BEGIN/COMMIT allowed
    await probe("r3_harmless_literal_allowed", async () => {
        const { db, dir } = await tmpDb("r3-harmless.sqlite");
        try {
            const row = await within(db.get("SELECT 'BEGIN' AS b, 'COMMIT' AS c, '-- ROLLBACK' AS r"), 2000);
            return row.ok === true && row.v?.b === "BEGIN" && row.v?.c === "COMMIT";
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // 6. HC cannot be captured by foreign transaction
    await probe("r3_hc_foreign_capture_closed", async () => {
        const { db, dir } = await tmpDb("r3-hc-capture.sqlite");
        try {
            const migrate = require(path.join(ROOT, "src/memory/db/migrate"));
            const { createSqliteAuthorityStore } = require(path.join(ROOT, "src/authority/store"));
            await migrate(db, {});
            const store = createSqliteAuthorityStore(db);
            const foreignBegin = await within(db.run("BEGIN IMMEDIATE"), 2000);
            await store.upsertCapability("cap-val-1", "ACTIVE", 1, {
                subject: "sub-1", action: "act:1", resource: "res:1"
            });
            const foreignRollback = await within(db.run("ROLLBACK"), 2000);
            const cap = await store.getCapability("cap-val-1");
            return foreignBegin.ok === false && foreignRollback.ok === false
                && cap !== null && cap.status === "ACTIVE";
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    // 7. ordinary write cannot be rolled back by foreign lifecycle
    await probe("r3_ordinary_write_foreign_rollback_immune", async () => {
        const { db, dir } = await tmpDb("r3-ord-write.sqlite");
        const file = path.join(dir, "r3-ord-write.sqlite");
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        try {
            await within(db.run("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)"), 2000);
            const foreignBegin = await within(db.run("BEGIN IMMEDIATE"), 2000);
            const write = await within(db.run("INSERT INTO kv (k, v) VALUES (?, ?)", ["k1", "v1"]), 2000);
            const foreignRollback = await within(db.run("ROLLBACK"), 2000);
            await within(db.close(), 2000);
            const db2 = new dbMod(file);
            await db2.open();
            const persisted = await within(db2.get("SELECT v FROM kv WHERE k = ?", ["k1"]), 2000);
            await within(db2.close(), 2000);
            return foreignBegin.ok === false && write.ok === true
                && foreignRollback.ok === false
                && persisted.ok === true && persisted.v?.v === "v1";
        } finally {
            rmDir(dir);
        }
    });

    // 8. Database.transaction still works
    await probe("r3_canonical_transaction_works", async () => {
        const { db, dir } = await tmpDb("r3-canon-tx.sqlite");
        const file = path.join(dir, "r3-canon-tx.sqlite");
        const dbMod = require(path.join(ROOT, "src/memory/db/Database"));
        try {
            await within(db.run("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)"), 2000);
            await db.transaction(async (tx) => {
                await tx.run("INSERT INTO kv VALUES (?, ?)", ["tx-k", "tx-v"]);
            });
            await within(db.close(), 2000);
            const db2 = new dbMod(file);
            await db2.open();
            const row = await within(db2.get("SELECT v FROM kv WHERE k = ?", ["tx-k"]), 2000);
            await within(db2.close(), 2000);
            return row.ok === true && row.v?.v === "tx-v";
        } finally {
            rmDir(dir);
        }
    });

    // 9. Memory equivalent public lifecycle rejected / parity
    await probe("r3_memory_public_lifecycle_parity", async () => {
        const { createMemoryAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
        const acc = createMemoryAccStore();
        let capturedTx;
        await acc.transact(async (tx) => {
            capturedTx = tx;
            await tx.putKv("mem-k", "mem-v");
        });
        const val = await acc.getKv("mem-k");
        const zombie = await within(capturedTx.putKv("mem-zombie", "1"), 2000);
        return val === "mem-v" && zombie.ok === false && (zombie.code === "TX_CAPABILITY_EXPIRED" || zombie.code === "DB_SPAN_EXPIRED");
    });

    // ---- R4: SQLite trigger CASE precision behavioral probes -----------------

    await probe("r4_trigger_case_accepted", async () => {
        const { db, dir } = await tmpDb("r4-trigger-case.sqlite");
        try {
            await within(db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT)"), 2000);
            const ddl = "CREATE TRIGGER tr_r4 AFTER INSERT ON src BEGIN "
                + "INSERT INTO dst(v) SELECT CASE WHEN NEW.x=1 THEN 'one' ELSE 'other' END; END;";
            const created = await within(db.exec(ddl), 2000);
            return created.ok === true;
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    await probe("r4_trigger_case_executes", async () => {
        const { db, dir } = await tmpDb("r4-trigger-runtime.sqlite");
        try {
            await within(db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT)"), 2000);
            await within(db.exec("CREATE TRIGGER tr_r4 AFTER INSERT ON src BEGIN "
                + "INSERT INTO dst(v) SELECT CASE WHEN NEW.x=1 THEN 'one' ELSE 'other' END; END;"), 2000);
            await within(db.run("INSERT INTO src VALUES(1)"), 2000);
            const row = await within(db.get("SELECT v FROM dst"), 2000);
            return row.ok === true && row.v?.v === "one";
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    await probe("r4_public_end_rejected", async () => {
        const { db, dir } = await tmpDb("r4-end.sqlite");
        try {
            const res = await within(db.exec("END"), 2000);
            return res.ok === false && res.code === "TX_CONTROL_NOT_ALLOWED";
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    await probe("r4_trigger_rollback_suffix_rejected_pre_execution", async () => {
        const { db, dir } = await tmpDb("r4-trigger-suffix.sqlite");
        try {
            await within(db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT)"), 2000);
            const ddl = "CREATE TRIGGER tr_r4_suffix AFTER INSERT ON src BEGIN "
                + "INSERT INTO dst(v) SELECT CASE WHEN NEW.x=1 THEN 'one' ELSE 'other' END; END; ROLLBACK;";
            const rejected = await within(db.exec(ddl), 2000);
            const row = await within(db.get("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name='tr_r4_suffix'"), 2000);
            return rejected.ok === false && rejected.code === "TX_CONTROL_NOT_ALLOWED"
                && row.ok === true && row.v?.n === 0;
        } finally {
            await within(db.close(), 2000);
            rmDir(dir);
        }
    });

    const failed = checks.filter((c) => !c.ok);
    const result = { status: failed.length === 0 ? "PASS" : "FAIL", checks: checks.length, failed: failed.map((c) => ({ name: c.name, detail: c.detail })) };
    clearTimeout(watchdog);
    console.log(JSON.stringify(result));
    process.exit(failed.length === 0 ? 0 : 1);
})();

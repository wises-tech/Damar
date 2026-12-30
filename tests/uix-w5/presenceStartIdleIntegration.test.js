"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

/**
 * UIX-W5 PRESENCE / IDLE CONTINUATION.
 *
 * Melanjutkan dari R13 (SHA 30b0c3f8) — HOLD/RESUME/STATUS sudah kanon,
 * tapi belum ada jalur START kanon yang di-govern, dan belum ada read
 * model presentasi IDLE yang diturunkan dari runtime kanonik.
 *
 * Test ini adversarial terhadap KEPEMILIKAN, bukan cuma perilaku:
 *  - START != RESUME, dan START tidak pernah menjadi penyamaran RESUME;
 *  - hanya SATU owner Presence kanonik dan SATU host kanonik;
 *  - freeze RI R13 tidak bisa digerakkan oleh lifecycle;
 *  - presentasi UIX mengamati runtime kanonik, tidak pernah memiliki
 *    kebenaran runtime, dan tidak pernah mengarang state dari ketiadaan.
 */

const {
    createRuntimeHost,
    ensureCanonicalRuntimeHost,
    startCanonicalRuntimeHost,
    getCanonicalRuntimeHost,
    resetCanonicalRuntimeHostForTesting,
    START_CODES,
    HOST_COMMANDS,
    HOST_PHASE
} = require("../../src/runtime/host/runtimeHost");
const { normalizeHostCommand } = require("../../src/runtime/host/commands");
const {
    LIFECYCLE, READINESS, DECISION_CODES, CAUSE, ACTIVITY_MODE, DEGRADED_REASON
} = require("../../src/runtime/presence");
const {
    readPresenceReadModel, PRESENTATION, AVAILABILITY, FRESHNESS, DOMAIN_STATUS
} = require("../../src/presence-ui/runtimeReadModel");
const { SECURITY_CONSTRAINTS, AUTHORITY_POSTURE } = require("../../src/cyber/laws");
const riFreeze = require("../../src/runtime/release/riFreeze");
const { createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");

const IDLE_PRESENTATIONS = new Set([PRESENTATION.IDLE, PRESENTATION.DORMANT]);
const EXECUTING_PRESENTATIONS = new Set([
    PRESENTATION.LISTENING,
    PRESENTATION.THINKING,
    "ACTING",
    PRESENTATION.WAITING_FOR_AUTHORITY
]);

afterEach(async () => {
    await resetCanonicalRuntimeHostForTesting();
});

/** Prasyarat eksplisit: registry kanonik benar-benar kosong, lalu START. */
async function freshCanonicalStart() {
    await resetCanonicalRuntimeHostForTesting();
    assert.equal(getCanonicalRuntimeHost(), null, "prasyarat: belum ada instance kanonik");
    const started = await startCanonicalRuntimeHost();
    const host = getCanonicalRuntimeHost();
    assert.ok(host, "START harus menghasilkan owner kanonik");
    return { host, started };
}

function lifecycleOf(host) {
    return host.lifecycleStatus();
}

/**
 * Tunggu stream interaksi mencapai state terminal (berbatas, bukan polling liar).
 * Catatan: state stream memakai kosakata internalnya sendiri (huruf kecil:
 * idle/started/finalized/completed/failed), BUKAN state record bus
 * (QUEUED/DISPATCHED/STREAMING/COMPLETED).
 */
const STREAM_TERMINAL_STATES = new Set(["completed", "failed"]);
async function waitForStreamSettled(stream, budgetMs = 2000) {
    const deadline = Date.now() + budgetMs;
    let state = stream?.snapshot?.().state ?? "unknown";
    while (!STREAM_TERMINAL_STATES.has(state) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        state = stream?.snapshot?.().state ?? "unknown";
    }
    return state;
}

// ---------------------------------------------------------------------------
// START KANONIK: SATU OWNER, START != RESUME
// ---------------------------------------------------------------------------

describe("W5 START kanonik — satu owner, START != RESUME", () => {
    it("tidak ada instance -> START membangun TEPAT SATU owner kanonik", async () => {
        const { host, started } = await freshCanonicalStart();

        assert.equal(started.ok, true);
        assert.equal(started.code, START_CODES.OK_STARTED);
        assert.equal(started.started, true);
        assert.equal(started.previousInstanceId, null, "tidak ada owner sebelumnya");
        assert.equal(started.previousInstancePresent, false, "tidak ada owner sebelumnya");
        assert.equal(started.joinedInFlightStart, false);
        assert.equal(started.phase, HOST_PHASE.READY);

        const lifecycle = lifecycleOf(host);
        assert.equal(started.instanceId, lifecycle.instanceId);
        assert.equal(started.instanceId, host.core.presence.instanceId);
        assert.equal(lifecycle.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(lifecycle.readiness, READINESS.IDLE_READY);

        // Registry kanonik menunjuk host YANG ITU, bukan salinannya.
        assert.equal(getCanonicalRuntimeHost(), host);
    });

    it("START kedua tidak bisa membuat owner kedua: idempoten, owner sama persis", async () => {
        const { host } = await freshCanonicalStart();
        const presenceOwner = host.core.presence;
        const firstId = lifecycleOf(host).instanceId;

        const again = await startCanonicalRuntimeHost();
        assert.equal(again.ok, true);
        assert.equal(again.code, START_CODES.OK_ALREADY_STARTED);
        assert.equal(again.started, false, "START kedua tidak boleh mengklaim membangun");
        assert.equal(again.instanceId, firstId);
        assert.equal(getCanonicalRuntimeHost(), host, "tidak ada host kanonik kedua");
        assert.equal(getCanonicalRuntimeHost().core.presence, presenceOwner);
    });

    it("START bersamaan (double START) hanya membangun SATU host dan SATU owner", async () => {
        await resetCanonicalRuntimeHostForTesting();
        assert.equal(getCanonicalRuntimeHost(), null);

        const results = await Promise.all([
            startCanonicalRuntimeHost(),
            startCanonicalRuntimeHost(),
            startCanonicalRuntimeHost(),
            startCanonicalRuntimeHost()
        ]);

        assert.equal(results.filter(r => r.started === true).length, 1,
            "tepat satu pemanggil yang benar-benar membangun");
        assert.equal(results.filter(r => r.started === false).length, 3);
        for (const r of results.filter(r => r.started === false)) {
            assert.equal(r.code, START_CODES.OK_ALREADY_STARTED);
        }

        const ids = new Set(results.map(r => r.instanceId));
        assert.equal(ids.size, 1, "semua pemanggil melihat identitas instance yang SAMA");
        assert.equal(getCanonicalRuntimeHost().core.presence.instanceId, results[0].instanceId);
    });

    it("RESUME pada instance hidup yang TIDAK di-tahan DITOLAK, tanpa membuat apa pun", async () => {
        const { host } = await freshCanonicalStart();
        const before = lifecycleOf(host);
        const presenceOwner = host.core.presence;
        const countersBefore = presenceOwner.getCounters();

        const result = host.resume({ source: "test" });
        assert.equal(result.ok, false);
        assert.equal(result.code, DECISION_CODES.REJECTED_NO_HELD_INSTANCE);

        const after = lifecycleOf(host);
        assert.equal(after.instanceId, before.instanceId);
        assert.equal(after.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(after.held, false);
        assert.equal(host.core.presence, presenceOwner, "RESUME tidak pernah mengganti owner");
        assert.equal(presenceOwner.getCounters().resumesCommitted, countersBefore.resumesCommitted);
    });

    it("RESUME tanpa instance kanonik TIDAK membangun instance", async () => {
        await resetCanonicalRuntimeHostForTesting();
        assert.equal(getCanonicalRuntimeHost(), null);

        // Host biasa dari factory publik: hidup, READY, tapi BUKAN owner kanonik.
        const host = await createRuntimeHost({ coreOptions: {} });
        try {
            assert.equal(getCanonicalRuntimeHost(), null, "factory publik tidak menjadi owner kanonik");
            const result = host.resume({ source: "test" });
            assert.equal(result.ok, false);
            assert.equal(result.code, DECISION_CODES.REJECTED_NO_HELD_INSTANCE);
            assert.equal(getCanonicalRuntimeHost(), null,
                "RESUME tidak boleh membuat owner kanonik — itu pekerjaan START");
        } finally {
            await host.shutdown("test-end");
        }
    });

    it("START -> HOLD -> STATUS -> RESUME mempertahankan instance ID yang SAMA", async () => {
        const { host } = await freshCanonicalStart();
        const id = lifecycleOf(host).instanceId;

        assert.equal(host.hold({ source: "test" }).ok, true);
        const held = lifecycleOf(host);
        assert.equal(held.instanceId, id);
        assert.equal(held.lifecycleState, LIFECYCLE.ON_HOLD);
        assert.equal(held.held, true);
        assert.equal(held.readiness, READINESS.ON_HOLD);
        assert.equal(held.lastLifecycleTransition.to, LIFECYCLE.ON_HOLD);
        assert.equal(held.lastLifecycleTransition.cause, CAUSE.LIFECYCLE_HOLD);

        const statusSnapshot = JSON.stringify(lifecycleOf(host));
        lifecycleOf(host);
        assert.equal(JSON.stringify(lifecycleOf(host)), statusSnapshot, "STATUS adalah baca murni");

        assert.equal(host.resume({ source: "test" }).ok, true);
        const resumed = lifecycleOf(host);
        assert.equal(resumed.instanceId, id, "RESUME memakai instance yang SAMA");
        assert.equal(resumed.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(resumed.held, false);
        assert.equal(resumed.readiness, READINESS.IDLE_READY);
        assert.equal(host.core.presence.getCounters().resumesCommitted, 1);
    });

    it("batas restart jujur: host TERMINATED -> START berikutnya = owner BARU", async () => {
        const { host } = await freshCanonicalStart();
        const oldId = lifecycleOf(host).instanceId;
        assert.equal(host.hold({ source: "test" }).ok, true);
        assert.equal(lifecycleOf(host).held, true);

        await host.shutdown("restart-simulation");
        assert.equal(host.phase, HOST_PHASE.TERMINATED);

        const restarted = await startCanonicalRuntimeHost();
        assert.equal(restarted.ok, true);
        assert.equal(restarted.started, true, "TERMINATED bukan instance hidup");
        assert.equal(restarted.previousInstancePresent, true,
            "keberadaan owner lama dilaporkan, bukan disembunyikan");
        // Identitas owner lama dibaca best-effort: owner yang sudah
        // dimusnahkan TIDAK dikarang identitasnya. Yang tidak boleh terjadi
        // adalah mengklaim kontinuitas atau mewarisi HOLD.
        if (restarted.previousInstanceId !== null) {
            assert.equal(restarted.previousInstanceId, oldId);
        }
        assert.equal(restarted.restartContinuity, false, "tidak ada kontinuitas yang diklaim");
        assert.notEqual(restarted.instanceId, oldId, "restart = identitas owner baru");

        const host2 = getCanonicalRuntimeHost();
        assert.notEqual(host2, host, "host kanonik kedua adalah komposisi baru, bukan yang mati");
        const status2 = lifecycleOf(host2);
        assert.equal(status2.instanceId, restarted.instanceId);
        assert.equal(status2.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(status2.held, false, "HOLD lama tidak diwarisi lintas restart");

        // RESUME tidak bisa menghidupkan kembali owner yang sudah mati.
        const staleResume = host2.resume({ source: "stale" });
        assert.equal(staleResume.ok, false);
        assert.equal(staleResume.code, DECISION_CODES.REJECTED_NO_HELD_INSTANCE);
    });

    it("identitas instance yang basi tidak dihormati oleh STATUS maupun read model", async () => {
        const { host } = await freshCanonicalStart();
        const oldId = lifecycleOf(host).instanceId;
        const oldModel = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(oldModel.instanceId, oldId);

        await resetCanonicalRuntimeHostForTesting();
        const restarted = await startCanonicalRuntimeHost();
        const host2 = getCanonicalRuntimeHost();
        const newId = lifecycleOf(host2).instanceId;

        assert.notEqual(newId, oldId);
        assert.equal(restarted.instanceId, newId);
        assert.equal(readPresenceReadModel({ nowMs: 1_700_000_000_001 }).instanceId, newId);
        assert.equal(host2.core.presence.instanceId, newId);
    });
});

// ---------------------------------------------------------------------------
// KONTROL ADVERSARIAL
// ---------------------------------------------------------------------------

describe("W5 lifecycle — kontrol adversarial", () => {
    it("HOLD vs RESUME bersamaan: tetap satu owner, state akhir selalu sah", async () => {
        const { host } = await freshCanonicalStart();
        const id = lifecycleOf(host).instanceId;
        const presenceOwner = host.core.presence;

        const [holdResult, resumeResult] = await Promise.all([
            Promise.resolve(host.hold({ source: "race-hold" })),
            Promise.resolve(host.resume({ source: "race-resume" }))
        ]);

        assert.equal(holdResult.ok, true);
        assert.ok([LIFECYCLE.ON_HOLD, LIFECYCLE.DORMANT].includes(lifecycleOf(host).lifecycleState));
        assert.ok(
            (resumeResult.ok === false && resumeResult.code === DECISION_CODES.REJECTED_NO_HELD_INSTANCE) ||
            (resumeResult.ok === true),
            "RESUME hanya boleh berhasil bila memang ada instance yang di-tahan"
        );
        assert.equal(lifecycleOf(host).instanceId, id, "tidak ada owner baru dari perlombaan");
        assert.equal(host.core.presence, presenceOwner);
    });

    it("START vs RESUME bersamaan: START tidak pernah menjadi RESUME", async () => {
        const { host } = await freshCanonicalStart();
        const id = lifecycleOf(host).instanceId;

        const [startResult, resumeResult] = await Promise.all([
            host.start({ source: "race-start" }),
            Promise.resolve(host.resume({ source: "race-resume" }))
        ]);

        assert.equal(startResult.ok, true);
        assert.equal(startResult.started, false, "instance sudah hidup: START tidak membangun ulang");
        assert.equal(startResult.code, START_CODES.OK_ALREADY_STARTED);
        assert.equal(resumeResult.ok, false);
        assert.equal(resumeResult.code, DECISION_CODES.REJECTED_NO_HELD_INSTANCE,
            "START tidak boleh memuaskan RESUME");
        assert.equal(lifecycleOf(host).instanceId, id);
        assert.equal(lifecycleOf(host).lifecycleState, LIFECYCLE.DORMANT);
    });

    it("percobaan konstruksi owner duplikat lewat bus COMMAND start ditolak secara struktural", async () => {
        const { host } = await freshCanonicalStart();
        const presenceOwner = host.core.presence;
        const id = lifecycleOf(host).instanceId;

        const submitted = host.submitLocal({
            kind: "COMMAND",
            payload: {
                command: HOST_COMMANDS.START,
                namedArguments: { source: "bus-test" }
            }
        });
        assert.equal(submitted.accepted, true, "perintah kanon diterima bus");
        assert.ok(["QUEUED", "DISPATCHED", "STREAMING", "COMPLETED"].includes(submitted.state));

        // Handler START itu async (ia menunggu pemilik kanonik), jadi
        // interaksi diselesaikan setelah handler selesai — bukan langsung.
        const settled = await waitForStreamSettled(submitted.stream);
        assert.equal(settled, "completed", "START lewat bus harus selesai, bukan menggantung");

        assert.equal(getCanonicalRuntimeHost(), host, "bus tidak boleh membuat host kanonik kedua");
        assert.equal(getCanonicalRuntimeHost().core.presence, presenceOwner);
        assert.equal(lifecycleOf(host).instanceId, id);
    });

    it("host NON-kanonik tidak bisa memakai START untuk membuat owner kanonik kedua", async () => {
        await resetCanonicalRuntimeHostForTesting();
        const host = await createRuntimeHost({ coreOptions: {} });
        try {
            assert.equal(host.phase, HOST_PHASE.READY);
            const result = await host.start({ source: "not-canonical" });
            assert.equal(result.ok, false);
            assert.equal(result.code, "HOST_NOT_CANONICAL");
            assert.equal(getCanonicalRuntimeHost(), null,
                "START harus gagal tertutup, bukan diam-diam mengangkat owner non-kanonik");
        } finally {
            await host.shutdown("test-end");
        }
    });

    it("state rusak / tidak dikenal ditutup fail-closed, bukan diterka", async () => {
        const throwing = { phase: HOST_PHASE.READY, status() { throw new Error("corrupt"); } };
        const broken = readPresenceReadModel({ host: throwing, nowMs: 1_700_000_000_000 });
        assert.equal(broken.freshness, FRESHNESS.UNREADABLE);
        assert.equal(broken.presentationState, PRESENTATION.UNKNOWN);
        assert.equal(broken.available, false);
        assert.equal(broken.lifecycleState, null);

        const malformed = readPresenceReadModel({
            host: { effect: () => ({ presence: {}, presenceLifecycle: {} }) },
            nowMs: 1_700_000_000_000
        });
        assert.equal(malformed.freshness, FRESHNESS.UNREADABLE);
        assert.equal(malformed.presentationState, PRESENTATION.UNKNOWN);

        const halfBaked = readPresenceReadModel({
            host: {
                phase: HOST_PHASE.READY,
                status: () => ({ presence: { lifecycleState: LIFECYCLE.DORMANT }, presenceLifecycle: {} })
            },
            nowMs: 1_700_000_000_000
        });
        assert.equal(halfBaked.freshness, FRESHNESS.UNREADABLE,
            "snapshot tanpa identitas instance bukan snapshot yang bisa dipercaya");
        assert.equal(halfBaked.presentationState, PRESENTATION.UNKNOWN);
    });
});

// ---------------------------------------------------------------------------
// READ MODEL PRESENTASI UIX
// ---------------------------------------------------------------------------

describe("W5 read model — presentasi mengamati runtime kanonik", () => {
    it("runtime kanonik yang tidak ada TIDAK PERNAH dirender siap", async () => {
        await resetCanonicalRuntimeHostForTesting();
        assert.equal(getCanonicalRuntimeHost(), null);

        const model = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(model.freshness, FRESHNESS.UNAVAILABLE);
        assert.equal(model.presentationState, PRESENTATION.UNKNOWN);
        assert.equal(model.availability, AVAILABILITY.UNKNOWN);
        assert.equal(model.available, false);
        assert.equal(model.runtimePhase, null);
        assert.equal(model.instanceId, null);
        assert.notEqual(model.presentationState, "READY");
        assert.equal(IDLE_PRESENTATIONS.has(model.presentationState), false,
            "ketiadaan runtime bukan idle");
        assert.equal(model.unavailableDomains.find(d => d.domain === "presenceLifecycle").status,
            DOMAIN_STATUS.UNAVAILABLE);
    });

    it("DORMANT awal jujur: hadir dan tersedia, tapi tidak mengeksekusi apa pun", async () => {
        const { host } = await freshCanonicalStart();
        const model = readPresenceReadModel({ nowMs: 1_700_000_000_000 });

        assert.equal(model.freshness, FRESHNESS.LIVE);
        assert.equal(model.source, "canonical_runtime_presence");
        assert.equal(model.isCanonical, true);
        assert.equal(model.presentationState, PRESENTATION.DORMANT);
        assert.equal(model.availability, AVAILABILITY.AVAILABLE);
        assert.equal(model.available, true);
        assert.equal(model.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(model.activeActivityCount, 0);
        assert.equal(model.waitingOwnerCount, 0);
        assert.equal(model.instanceId, lifecycleOf(host).instanceId);
        assert.equal(model.runtimePhase, HOST_PHASE.READY);
        assert.equal(EXECUTING_PRESENTATIONS.has(model.presentationState), false,
            "state awal tidak boleh tampak mengeksekusi");
    });

    it("IDLE diturunkan dari state Presence kanonik, bukan dikarang", async () => {
        const { host } = await freshCanonicalStart();

        assert.equal(host.summon({ source: "w5" }).ok, true);
        const awake = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(awake.lifecycleState, LIFECYCLE.AWAKE);
        assert.equal(awake.presentationState, PRESENTATION.IDLE);
        assert.equal(awake.availability, AVAILABILITY.AVAILABLE);

        const activity = host.beginActivity(ACTIVITY_MODE.LISTENING, { reason: "w5" });
        assert.equal(activity.ok, true);
        const listening = readPresenceReadModel({ nowMs: 1_700_000_000_001 });
        assert.equal(listening.lifecycleState, LIFECYCLE.ACTIVE);
        assert.equal(listening.activityPresentation, ACTIVITY_MODE.LISTENING);
        assert.equal(listening.presentationState, PRESENTATION.LISTENING);

        assert.equal(host.endActivity(activity.token).ok, true);
        assert.equal(host.dismiss({ source: "w5" }).ok, true);
        const back = readPresenceReadModel({ nowMs: 1_700_000_000_002 });
        assert.equal(back.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(back.presentationState, PRESENTATION.DORMANT);
    });

    it("ON_HOLD tidak pernah dirender sebagai eksekusi aktif, dan tidak mengklaim tersedia", async () => {
        const { host } = await freshCanonicalStart();
        assert.equal(host.hold({ source: "ops" }).ok, true);

        const model = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(model.lifecycleState, LIFECYCLE.ON_HOLD);
        assert.equal(model.held, true);
        assert.equal(model.readiness, READINESS.ON_HOLD);
        assert.equal(model.availability, AVAILABILITY.ON_HOLD);
        assert.equal(model.available, false, "ON_HOLD bukan tersedia");
        assert.equal(EXECUTING_PRESENTATIONS.has(model.presentationState), false);
        assert.equal(model.presentationState, PRESENTATION.DORMANT);
        assert.equal(model.activeActivityCount, 0, "ON_HOLD tidak memegang kerja hidup");
    });

    it("degraded dan error direpresentasikan jujur; pemulihan kembali ke state faktual", async () => {
        const { host } = await freshCanonicalStart();
        const reported = host.reportDegradation({
            kind: DEGRADED_REASON.MODEL_UNAVAILABLE,
            detail: "provider-down"
        });
        assert.equal(reported.ok, true);

        const degraded = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(degraded.lifecycleState, LIFECYCLE.DEGRADED);
        assert.equal(degraded.health, "DEGRADED");
        assert.equal(degraded.presentationState, PRESENTATION.DEGRADED);
        assert.equal(degraded.degradedReasons.length, 1);
        assert.equal(degraded.degradedReasons[0].kind, DEGRADED_REASON.MODEL_UNAVAILABLE);

        assert.equal(host.clearDegradation({
            kind: DEGRADED_REASON.MODEL_UNAVAILABLE,
            detail: "provider-down"
        }).ok, true);

        const recovered = readPresenceReadModel({ nowMs: 1_700_000_000_001 });
        assert.equal(recovered.presentationState, PRESENTATION.DORMANT);
        assert.equal(recovered.degradedReasons.length, 0);
    });

    it("lapisan baca UIX tidak bisa memutasi owner lifecycle", async () => {
        const { host } = await freshCanonicalStart();
        const presenceOwner = host.core.presence;
        const lifecycleBefore = JSON.stringify(presenceOwner.getLifecycleStatus());
        const journalBefore = JSON.stringify(presenceOwner.getJournal());
        const countersBefore = JSON.stringify(presenceOwner.getCounters());

        const model = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(Object.isFrozen(model), true);

        for (const forbidden of [
            "hold", "resume", "start", "summon", "dismiss", "shutdown",
            "putKv", "getKv", "store", "transact", "authorize", "approve", "execute"
        ]) {
            assert.equal(forbidden in model, false, `read model tidak boleh mengekspos ${forbidden}`);
        }

        const again = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(again.instanceId, model.instanceId);
        assert.equal(again.lifecycleState, model.lifecycleState);
        assert.equal(again.presentationState, model.presentationState);
        assert.equal(again.readiness, model.readiness);
        assert.equal(again.uptimeMs >= model.uptimeMs, true,
            "uptime maju karena waktu berjalan, bukan karena mutasi");

        assert.equal(JSON.stringify(presenceOwner.getLifecycleStatus()), lifecycleBefore,
            "membaca tidak boleh mengubah lifecycle owner");
        assert.equal(JSON.stringify(presenceOwner.getJournal()), journalBefore);
        assert.equal(JSON.stringify(presenceOwner.getCounters()), countersBefore);
        assert.equal(host.core.presence, presenceOwner);
    });

    it("domain tanpa jalur baca kanonik dilaporkan NOT_IMPLEMENTED, bukan dikarang", async () => {
        await freshCanonicalStart();
        const model = readPresenceReadModel({ nowMs: 1_700_000_000_000 });

        const notImplemented = model.unavailableDomains.filter(
            d => d.status === DOMAIN_STATUS.NOT_IMPLEMENTED
        );
        assert.deepEqual(notImplemented.map(d => d.domain).sort(), ["missionActivity", "sensorium"]);
        for (const entry of notImplemented) {
            assert.equal(typeof entry.reason, "string");
            assert.notEqual(entry.reason.length, 0);
        }
        assert.equal(Object.isFrozen(model.unavailableDomains), true);
    });
});

// ---------------------------------------------------------------------------
// KEPEMILIKAN & STORE
// ---------------------------------------------------------------------------

describe("W5 kepemilikan — satu host, satu owner, tanpa store paralel", () => {
    it("hanya ada SATU owner Presence kanonik dan SATU host kanonik", async () => {
        const { host } = await freshCanonicalStart();
        const again = await ensureCanonicalRuntimeHost();
        assert.equal(again, host);
        assert.equal(again.core.presence, host.core.presence);
        assert.equal(lifecycleOf(again).instanceId, lifecycleOf(host).instanceId);

        const model = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
        assert.equal(model.instanceId, host.core.presence.instanceId);
        assert.equal(model.runtimePhase, host.phase);
    });

    it("lifecycle tidak menulis ke store kanonik dan tidak membuat store paralel", async () => {
        const { host } = await freshCanonicalStart();

        const {
            ensureRuntimeIntegrationComposed,
            resetRuntimeIntegrationCompositionForTesting
        } = require("../../src/integration/riProductionComposition");

        resetRuntimeIntegrationCompositionForTesting();
        const acc = createMemoryAccStore();
        const ri = await ensureRuntimeIntegrationComposed({
            acc,
            clock: () => 1_700_000_000_000
        });

        try {
            assert.equal(ri.acc, acc, "satu-satunya store kanonik adalah ACC komposisi");
            const eventsBefore = (await acc.allEvents()).length;

            assert.equal(host.hold({ source: "ops" }).ok, true);
            assert.equal(host.resume({ source: "ops" }).ok, true);
            const restarted = await host.start({ source: "ops" });
            assert.equal(restarted.ok, true);
            assert.equal(lifecycleOf(host).instanceId, restarted.instanceId);

            assert.equal((await acc.allEvents()).length, eventsBefore,
                "lifecycle dan START tidak boleh menulis ke store kanonik");

            const model = readPresenceReadModel({ nowMs: 1_700_000_000_000 });
            assert.equal(Object.isFrozen(model), true);
            for (const surface of ["store", "acc", "putKv", "getKv"]) {
                assert.equal(surface in model, false, `read model bukan store: ${surface}`);
            }
        } finally {
            resetRuntimeIntegrationCompositionForTesting();
        }
    });
});

// ---------------------------------------------------------------------------
// FREEZE R13 TETAP UTUH
// ---------------------------------------------------------------------------

describe("W5 freeze — invariant R13 tidak bisa digerakkan lifecycle", () => {
    const SHA = "30b0c3f8501354f5c18a5b75d4199be65d80604b";
    const TREE = "af97fd7c93ddfcd6681f008fee5098b10a53ae58";
    const OTHER_SHA = "1ee01a26e8c1f6c4a8b5aedd309a8b40c3f575fc";
    const OTHER_TREE = "0123456789abcdef0123456789abcdef01234567";

    function candidate(overrides = {}) {
        return {
            schemaVersion: riFreeze.RI_FREEZE_SCHEMA_VERSION,
            mechanism: riFreeze.RI_FREEZE_MECHANISM,
            sha: SHA,
            tree: TREE,
            createdAtMs: 1_700_000_000_000,
            ...overrides
        };
    }

    async function withRi(acc, fn) {
        const {
            ensureRuntimeIntegrationComposed,
            resetRuntimeIntegrationCompositionForTesting
        } = require("../../src/integration/riProductionComposition");
        resetRuntimeIntegrationCompositionForTesting();
        const ri = await ensureRuntimeIntegrationComposed({
            acc,
            clock: () => 1_700_000_000_000
        });
        try {
            return await fn(ri);
        } finally {
            resetRuntimeIntegrationCompositionForTesting();
        }
    }

    it("komposisi tetap tidak bisa menerapkan freeze; kuncinya tetap satu", async () => {
        const { host } = await freshCanonicalStart();
        await withRi(createMemoryAccStore(), async (ri) => {
            assert.equal(typeof ri.applyFreeze, "undefined");
            assert.equal((await ri.freezeStatus()).status, riFreeze.FREEZE_STATUS.NOT_FROZEN);

            host.hold({ source: "ops" });
            host.resume({ source: "ops" });
            await host.start({ source: "ops" });

            assert.equal((await ri.freezeStatus()).status, riFreeze.FREEZE_STATUS.NOT_FROZEN,
                "lifecycle tidak boleh menghasilkan record freeze");
        });
    });

    it("lifecycle tidak bisa memutasi record freeze yang sudah ada", async () => {
        const { host } = await freshCanonicalStart();
        const acc = createMemoryAccStore();
        await withRi(acc, async (ri) => {
            const applied = await riFreeze.applyFreeze({ store: acc, candidate: candidate() });
            assert.equal(applied.ok, true);
            assert.equal(applied.applied, true);

            host.hold({ source: "ops" });
            host.resume({ source: "ops" });
            await host.start({ source: "ops" });
            assert.equal(host.hold({ source: "ops" }).ok, true);

            const after = await ri.freezeStatus();
            assert.equal(after.status, riFreeze.FREEZE_STATUS.FROZEN);
            assert.equal(after.record.sha, SHA);
            assert.equal(after.record.tree, TREE);
            assert.equal(after.record.schemaVersion, riFreeze.RI_FREEZE_SCHEMA_VERSION);
            assert.equal(after.record.mechanism, riFreeze.RI_FREEZE_MECHANISM);
            assert.notEqual(riFreeze.RI_FREEZE_KEY, undefined);
        });
    });

    it("identitas freeze/kandidat yang salah tetap ditolak", async () => {
        const { host } = await freshCanonicalStart();
        const acc = createMemoryAccStore();
        await withRi(acc, async (ri) => {
            await riFreeze.applyFreeze({ store: acc, candidate: candidate() });

            const exact = await ri.verifyReleaseIdentity({ sha: SHA, tree: TREE });
            assert.equal(exact.ok, true);

            const wrong = await ri.verifyReleaseIdentity({ sha: OTHER_SHA, tree: TREE });
            assert.equal(wrong.ok, false);
            assert.equal(wrong.code, riFreeze.FREEZE_CODES.REJECTED_RELEASE_MISMATCH);

            const conflict = await riFreeze.applyFreeze({
                store: acc,
                candidate: candidate({ sha: OTHER_SHA, tree: OTHER_TREE })
            });
            assert.equal(conflict.ok, false);
            assert.equal(conflict.code, riFreeze.FREEZE_CODES.REJECTED_IDENTITY_CONFLICT);

            host.hold({ source: "ops" });
            host.resume({ source: "ops" });
            assert.equal((await ri.freezeStatus()).record.sha, SHA,
                "lifecycle tidak boleh menggeser identitas rilis");
        });
    });

    it("START tidak membuka permukaan otoritas apa pun", async () => {
        const before = {
            deny: SECURITY_CONSTRAINTS.OWNER_POLICY_DENY_UNTIL_RATIFIED,
            tool: SECURITY_CONSTRAINTS.TOOL_NEQ_AUTHORITY,
            model: SECURITY_CONSTRAINTS.MODEL_OUTPUT_NEQ_AUTHORITY,
            audit: SECURITY_CONSTRAINTS.AUDIT_RECORD_NEQ_AUTHORITY,
            dcd: AUTHORITY_POSTURE.DCD_RECOMMENDS_NEVER_AUTHORIZES
        };

        const { host, started } = await freshCanonicalStart();
        for (const forbidden of ["authorize", "approve", "grant", "execute", "actuate", "mint"]) {
            assert.equal(forbidden in started, false, `START tidak boleh membuka ${forbidden}`);
            assert.equal(typeof host[forbidden], "undefined");
        }
        host.hold({ source: "ops" });
        host.resume({ source: "ops" });

        assert.deepEqual({
            deny: SECURITY_CONSTRAINTS.OWNER_POLICY_DENY_UNTIL_RATIFIED,
            tool: SECURITY_CONSTRAINTS.TOOL_NEQ_AUTHORITY,
            model: SECURITY_CONSTRAINTS.MODEL_OUTPUT_NEQ_AUTHORITY,
            audit: SECURITY_CONSTRAINTS.AUDIT_RECORD_NEQ_AUTHORITY,
            dcd: AUTHORITY_POSTURE.DCD_RECOMMENDS_NEVER_AUTHORIZES
        }, before);
        assert.equal(Object.isFrozen(SECURITY_CONSTRAINTS), true);
        assert.equal(Object.isFrozen(AUTHORITY_POSTURE), true);
    });

    it("kosakata host kanon menambahkan start tanpa melebarkan permukaan", () => {
        assert.equal(HOST_COMMANDS.START, "start");
        assert.equal(normalizeHostCommand("start").ok, true);
        assert.equal(normalizeHostCommand("start").command, "start");
        assert.equal(normalizeHostCommand("authorize").ok, false);
        assert.equal(normalizeHostCommand("unfreeze").ok, false);
        assert.equal(normalizeHostCommand("start").source, "unknown",
            "start tidak menerima identitas dari payload mentah");
    });
});

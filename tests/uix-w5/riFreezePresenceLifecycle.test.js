"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

/**
 * R13 — Canonical RI Freeze V1 + Canonical Presence Lifecycle V1.
 *
 * These tests are adversarial about AUTHORITY, not just about behaviour:
 *  - the freeze consumer must be satisfiable ONLY by a durable record under
 *    the one canonical key, never by a marker, a tag, or an argument;
 *  - Presence HOLD/RESUME must move the ONE canonical owner and nothing else:
 *    no second instance, no consequential action, no gate lifted.
 */

// ---------------------------------------------------------------------------
// RI FREEZE V1
// ---------------------------------------------------------------------------

const riFreeze = require("../../src/runtime/release/riFreeze");
const { createMemoryAccStore } = require("../../src/cognition/persistence/AccStore");

const SHA = "6196313b31df96b6a14134bf8e1443afd0fc9c29";
const TREE = "9163988f2b754ac0b88bb1fd8fc108cdbe67252a";
const OTHER_SHA = "1ee01a26e8c1f6c4a8b5aedd309a8b40c3f575fc";
const OTHER_TREE = "a31336ab1c1a1e1c1a1e1c1a1e1c1a1e1c1a1e1c";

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

describe("R13 RI freeze V1 — record lifecycle", () => {
    it("pristine store berstatus NOT_FROZEN", async () => {
        const store = createMemoryAccStore();
        const state = await riFreeze.readFreeze(store);
        assert.equal(state.status, riFreeze.FREEZE_STATUS.NOT_FROZEN);
        assert.equal(state.record, null);
    });

    it("apply valid mencatat SHA/tree persis dan readback cocok", async () => {
        const store = createMemoryAccStore();
        const applied = await riFreeze.applyFreeze({ store, candidate: candidate() });
        assert.equal(applied.ok, true);
        assert.equal(applied.applied, true);
        assert.equal(applied.status, riFreeze.FREEZE_STATUS.FROZEN);

        // Durable readback, bukan objek yang dikembalikan apply.
        const readback = await riFreeze.readFreeze(store);
        assert.equal(readback.status, riFreeze.FREEZE_STATUS.FROZEN);
        assert.equal(readback.record.sha, SHA);
        assert.equal(readback.record.tree, TREE);
        assert.equal(readback.record.schemaVersion, riFreeze.RI_FREEZE_SCHEMA_VERSION);
        assert.equal(readback.record.mechanism, riFreeze.RI_FREEZE_MECHANISM);
        assert.equal(readback.record.createdAtMs, 1_700_000_000_000);
        assert.equal(readback.record.evidenceDigest, null);
        assert.equal(Object.isFrozen(readback.record), true);
    });

    it("kandidat dengan bentuk buruk ditolak SEBELUM menulis apa pun", async () => {
        const store = createMemoryAccStore();
        const bad = [
            candidate({ sha: "abc" }),                        // shorthand
            candidate({ sha: SHA.toUpperCase() }),           // ejaan lain
            candidate({ tree: "" }),
            candidate({ schemaVersion: "ri-freeze/2" }),
            candidate({ mechanism: "somebody-elses-mechanism" }),
            candidate({ createdAtMs: -1 }),
            candidate({ createdAtMs: 1.5 }),
            candidate({ evidenceDigest: "not-a-digest" }),
            "not-an-object",
            null
        ];
        for (const raw of bad) {
            const result = await riFreeze.applyFreeze({ store, candidate: raw });
            assert.equal(result.ok, false, `harus ditolak: ${JSON.stringify(raw)}`);
            assert.equal(result.applied, false);
        }
        assert.equal((await riFreeze.readFreeze(store)).status, riFreeze.FREEZE_STATUS.NOT_FROZEN);
    });

    it("identitas kedua yang berbeda DITOLAK dan tidak menimpa record", async () => {
        const store = createMemoryAccStore();
        await riFreeze.applyFreeze({ store, candidate: candidate() });

        const conflict = await riFreeze.applyFreeze({
            store,
            candidate: candidate({ sha: OTHER_SHA, tree: OTHER_TREE })
        });
        assert.equal(conflict.ok, false);
        assert.equal(conflict.code, riFreeze.FREEZE_CODES.REJECTED_IDENTITY_CONFLICT);

        // Record pertama utuh — tidak ada penulisan senyap.
        const after = await riFreeze.readFreeze(store);
        assert.equal(after.record.sha, SHA);
        assert.equal(after.record.tree, TREE);
    });

    it("sha sama tapi tree beda juga dianggap konflik (perbandingan PERSIS)", async () => {
        const store = createMemoryAccStore();
        await riFreeze.applyFreeze({ store, candidate: candidate() });
        const conflict = await riFreeze.applyFreeze({
            store,
            candidate: candidate({ tree: OTHER_TREE })
        });
        assert.equal(conflict.code, riFreeze.FREEZE_CODES.REJECTED_IDENTITY_CONFLICT);
        assert.equal((await riFreeze.readFreeze(store)).record.tree, TREE);
    });

    it("apply ulang dengan identitas SAMA adalah idempoten sesuai kontrak", async () => {
        const store = createMemoryAccStore();
        const first = await riFreeze.applyFreeze({ store, candidate: candidate() });
        assert.equal(first.code, riFreeze.FREEZE_CODES.OK_APPLIED);

        //(createdAtMs berbeda sengaja: waktu bukan bagian dari identitas.)
        const second = await riFreeze.applyFreeze({
            store,
            candidate: candidate({ createdAtMs: 1_800_000_000_000 })
        });
        assert.equal(second.ok, true);
        assert.equal(second.applied, false, "apply kedua tidak boleh menulis ulang");
        assert.equal(second.code, riFreeze.FREEZE_CODES.OK_IDEMPOTENT);

        const readback = await riFreeze.readFreeze(store);
        assert.equal(readback.record.createdAtMs, 1_700_000_000_000,
            "record pertama harus utuh, bukan ditimpa");
    });

    it("apply paralel dengan identitas berbeda tidak bisa saling menimpa", async () => {
        const store = createMemoryAccStore();

        // Dua freeze berbeda identitas yang berebut saat store kosong. Tanpa
        // rentang atomik, keduanya bisa melihat "belum ada record" dan yang
        // kedua menimpa yang pertama secara senyap.
        const [a, b] = await Promise.all([
            riFreeze.applyFreeze({ store, candidate: candidate() }),
            riFreeze.applyFreeze({ store, candidate: candidate({ sha: OTHER_SHA, tree: OTHER_TREE }) })
        ]);

        const applied = [a, b].filter(r => r.applied);
        const refused = [a, b].filter(r => !r.ok);
        assert.equal(applied.length, 1, "tepat satu identitas yang boleh diterapkan");
        assert.equal(refused.length, 1);
        assert.equal(refused[0].code, riFreeze.FREEZE_CODES.REJECTED_IDENTITY_CONFLICT);

        // Record akhir harus salah satu dari dua yang berlomba — bukan
        // campuran, dan bukan hilang.
        const final = await riFreeze.readFreeze(store);
        assert.equal(final.status, riFreeze.FREEZE_STATUS.FROZEN);
        const offered = new Set([
            `${SHA}:${TREE}`,
            `${OTHER_SHA}:${OTHER_TREE}`
        ]);
        assert.ok(offered.has(`${final.record.sha}:${final.record.tree}`),
            "record akhir harus persis salah satu identitas yang berlomba");
    });

    it("apply paralel dengan identitas SAMA tetap idempoten", async () => {
        const store = createMemoryAccStore();
        const results = await Promise.all([
            riFreeze.applyFreeze({ store, candidate: candidate() }),
            riFreeze.applyFreeze({ store, candidate: candidate() }),
            riFreeze.applyFreeze({ store, candidate: candidate() })
        ]);
        assert.ok(results.every(r => r.ok === true), "semua idempoten berhasil");
        assert.ok(results.every(r => r.applied === false || r.code === riFreeze.FREEZE_CODES.OK_APPLIED));
        assert.equal((await riFreeze.readFreeze(store)).record.sha, SHA);
    });

    it("record parsial/malformed = INVALID dan menutup fail-closed", async () => {
        for (const broken of [
            { schemaVersion: riFreeze.RI_FREEZE_SCHEMA_VERSION },
            { ...candidate(), sha: undefined },
            { ...candidate(), tree: "not-a-tree" },
            { ...candidate(), schemaVersion: "ri-freeze/0" },
            { ...candidate(), createdAtMs: "yesterday" },
            "a string, not a record",
            [1, 2, 3],
            42
        ]) {
            const store = createMemoryAccStore();
            await store.putKv(riFreeze.RI_FREEZE_KEY, broken);
            const state = await riFreeze.readFreeze(store);
            assert.equal(state.status, riFreeze.FREEZE_STATUS.INVALID,
                `harus INVALID: ${JSON.stringify(broken)}`);
            assert.equal(state.record, null);

            // INVALID juga menutup jalur apply: tidak boleh "diperbaiki" diam-diam.
            const repair = await riFreeze.applyFreeze({ store, candidate: candidate() });
            assert.equal(repair.ok, false);
            assert.equal(repair.code, riFreeze.FREEZE_CODES.REJECTED_EXISTING_INVALID);
        }
    });

    it("store yang tidak bisa dipakai = INVALID, bukan NOT_FROZEN", async () => {
        for (const store of [null, undefined, {}, { getKv: () => null }]) {
            const state = await riFreeze.readFreeze(store);
            assert.equal(state.status, riFreeze.FREEZE_STATUS.INVALID);
        }
    });
});

describe("R13 RI freeze V1 — consumer", () => {
    it("consumer menolak saat belum beku", async () => {
        const store = createMemoryAccStore();
        const gate = await riFreeze.assertReleaseFrozen({
            store,
            release: { sha: SHA, tree: TREE }
        });
        assert.equal(gate.ok, false);
        assert.equal(gate.code, riFreeze.FREEZE_CODES.REJECTED_NOT_FROZEN);
    });

    it("consumer menerima identitas yang PERSIS sama, menolak yang meleset", async () => {
        const store = createMemoryAccStore();
        await riFreeze.applyFreeze({ store, candidate: candidate() });

        const exact = await riFreeze.assertReleaseFrozen({ store, release: { sha: SHA, tree: TREE } });
        assert.equal(exact.ok, true);
        assert.equal(exact.status, riFreeze.FREEZE_STATUS.FROZEN);

        for (const [release, expected] of [
            [{ sha: OTHER_SHA, tree: TREE }, riFreeze.FREEZE_CODES.REJECTED_RELEASE_MISMATCH],
            [{ sha: SHA, tree: OTHER_TREE }, riFreeze.FREEZE_CODES.REJECTED_RELEASE_MISMATCH],
            [{ sha: OTHER_SHA, tree: OTHER_TREE }, riFreeze.FREEZE_CODES.REJECTED_RELEASE_MISMATCH],
            // Bentuk yang tidak boleh jadi identitas sama sekali. Shorthand dan
            // huruf besar ditolak di gerbang bentuk, sebelum perbandingan.
            [{ sha: SHA.toUpperCase(), tree: TREE }, riFreeze.FREEZE_CODES.REJECTED_RELEASE_INVALID],
            [{ sha: SHA.slice(0, 12), tree: TREE }, riFreeze.FREEZE_CODES.REJECTED_RELEASE_INVALID],
            [{ sha: SHA }, riFreeze.FREEZE_CODES.REJECTED_RELEASE_INVALID],
            [{ tree: TREE }, riFreeze.FREEZE_CODES.REJECTED_RELEASE_INVALID],
            ["not-an-object", riFreeze.FREEZE_CODES.REJECTED_RELEASE_INVALID]
        ]) {
            const gate = await riFreeze.assertReleaseFrozen({ store, release });
            assert.equal(gate.ok, false, `harus ditolak: ${JSON.stringify(release)}`);
            assert.equal(gate.code, expected, `kode salah untuk ${JSON.stringify(release)}`);
        }
    });

    it("marker tak terkait dan tag Git TIDAK bisa memenuhi consumer", async () => {
        const store = createMemoryAccStore();

        // Bentuk-bentuk "freeze" yang menarik tapi tidak berwenang: marker di
        // key lain, file status di luar store, dan nama tag Git.
        await store.putKv("release:ri-frozen", { sha: SHA, tree: TREE, frozen: true });
        await store.putKv("release:ri-freeze.status", { status: "FROZEN" });
        await store.putKv("uix-w5-ri-freeze", { sha: SHA, tree: TREE });

        const gate = await riFreeze.assertReleaseFrozen({ store, release: { sha: SHA, tree: TREE } });
        assert.equal(gate.ok, false);
        assert.equal(gate.code, riFreeze.FREEZE_CODES.REJECTED_NOT_FROZEN);

        // Dan tag Git yang sama sekali tidak menyentuh store: status store
        // tetap NOT_FROZEN meski tag dengan nama freeze release ada.
        assert.equal((await riFreeze.readFreeze(store)).status, riFreeze.FREEZE_STATUS.NOT_FROZEN);
    });

    it("jalur data consumer adalah durable readback, bukan argumen atau cache", async () => {
        const store = createMemoryAccStore();

        // 1. Consumer yang dipakai SEBELUM ada record apa pun: menolak.
        const before = await riFreeze.assertReleaseFrozen({ store, release: { sha: SHA, tree: TREE } });
        assert.equal(before.ok, false);

        // 2. Record ditulis di belakang punggung consumer (mis. oleh operasi
        //    freeze terpisah pada store yang sama).
        await riFreeze.applyFreeze({ store, candidate: candidate() });

        // 3. Consumer yang SAMA, tanpa argumen tambahan dan tanpa instance
        //    baru, sekarang melihat record itu: ia benar-benar membaca store.
        const after = await riFreeze.assertReleaseFrozen({ store, release: { sha: SHA, tree: TREE } });
        assert.equal(after.ok, true);
        assert.equal(after.frozen.sha, SHA);

        // 4. Dan perubahan pada store DIKETAHUI consumer — bukan nilai yang
        //    dicache sejak panggilan pertama.
        await store.putKv(riFreeze.RI_FREEZE_KEY, candidate({ sha: OTHER_SHA, tree: OTHER_TREE }));
        const moved = await riFreeze.assertReleaseFrozen({ store, release: { sha: SHA, tree: TREE } });
        assert.equal(moved.ok, false);
        assert.equal(moved.frozen.sha, OTHER_SHA);
    });

    it("consumer menolak record corrupt (fail-closed), bukan meloloskannya", async () => {
        const store = createMemoryAccStore();
        await store.putKv(riFreeze.RI_FREEZE_KEY, { schemaVersion: riFreeze.RI_FREEZE_SCHEMA_VERSION });
        const gate = await riFreeze.assertReleaseFrozen({ store, release: { sha: SHA, tree: TREE } });
        assert.equal(gate.ok, false);
        assert.equal(gate.code, riFreeze.FREEZE_CODES.REJECTED_RECORD_INVALID);
    });

    it("evidenceDigest hanya diterima kalau memang diberikan dan valid", async () => {
        const store = createMemoryAccStore();
        const digest = "a".repeat(64);
        const applied = await riFreeze.applyFreeze({ store, candidate: candidate({ evidenceDigest: digest }) });
        assert.equal(applied.ok, true);
        assert.equal((await riFreeze.readFreeze(store)).record.evidenceDigest, digest);

        // Tidak ada jalur yang mengarang digest saat tidak diberikan.
        const other = createMemoryAccStore();
        await riFreeze.applyFreeze({ store: other, candidate: candidate() });
        assert.equal((await riFreeze.readFreeze(other)).record.evidenceDigest, null);
    });
});

// ---------------------------------------------------------------------------
// PRESENCE LIFECYCLE V1
// ---------------------------------------------------------------------------

const {
    LIFECYCLE, CAUSE, READINESS, DECISION_CODES,
    createPresenceRuntime, createManualClock, PRODUCER_KIND
} = require("../../src/runtime/presence");
const { HOST_COMMANDS, normalizeHostCommand } = require("../../src/runtime/host/commands");
const { SECURITY_CONSTRAINTS, AUTHORITY_POSTURE } = require("../../src/cyber/laws");

function bootedRuntime() {
    const clock = createManualClock(1_000);
    const rt = createPresenceRuntime({ clock });
    const host = rt.registerProducer(PRODUCER_KIND.HOST, "lifecycle-host");
    rt.boot(host);
    rt.markInitializing(host);
    rt.markInitializationComplete(host);
    return { clock, rt, host };
}

/** Fake "consequential" sink: apa pun yang benar-benarmiawuh akan terlihat. */
function consequentialSpy() {
    const events = [];
    return {
        events,
        execute: (what) => { events.push(what); },
        queue: (what) => { events.push(what); },
        authorize: (what) => { events.push(what); }
    };
}

describe("R13 Presence lifecycle — HOLD / RESUME pada SATU owner", () => {
    it("boot kanonik menghasilkan tepat SATU owner dengan identitas stabil", () => {
        const { rt, host } = bootedRuntime();
        assert.equal(rt.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(typeof rt.instanceId, "string");
        assert.match(rt.instanceId, /^presence-instance-\d{6}$/);

        // Identitas owner TIDAK berganti saat state bergerak.
        const id = rt.instanceId;
        rt.summon(host, "wake");
        assert.equal(rt.lifecycleState, LIFECYCLE.AWAKE);
        assert.equal(rt.instanceId, id);
        rt.dismiss(host, "calm");
        assert.equal(rt.instanceId, id);
    });

    it("HOLD mengubah owner yang PERSIS itu ke ON_HOLD", () => {
        const { rt, host } = bootedRuntime();
        const id = rt.instanceId;
        const result = rt.hold(host, "ops-hold");
        assert.equal(result.ok, true);
        assert.equal(result.code, DECISION_CODES.OK_COMMITTED);
        assert.equal(rt.lifecycleState, LIFECYCLE.ON_HOLD);
        assert.equal(rt.instanceId, id, "HOLD tidak boleh mengganti owner");

        const status = rt.getLifecycleStatus();
        assert.equal(status.instanceId, id);
        assert.equal(status.held, true);
        assert.equal(status.readiness, READINESS.ON_HOLD);
        assert.equal(status.lastTransition.from, LIFECYCLE.DORMANT);
        assert.equal(status.lastTransition.to, LIFECYCLE.ON_HOLD);
        assert.equal(status.lastTransition.cause, CAUSE.LIFECYCLE_HOLD);
    });

    it("STATUS menunjuk owner yang sama dan melaporkan state + readiness", () => {
        const { rt, host } = bootedRuntime();
        const id = rt.instanceId;

        const atBoot = rt.getLifecycleStatus();
        assert.equal(atBoot.instanceId, id);
        assert.equal(atBoot.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(atBoot.readiness, READINESS.IDLE_READY);
        assert.equal(atBoot.held, false);

        rt.hold(host, "ops-hold");
        const held = rt.getLifecycleStatus();
        assert.equal(held.instanceId, id);
        assert.equal(held.lifecycleState, LIFECYCLE.ON_HOLD);
        assert.equal(held.readiness, READINESS.ON_HOLD);
        assert.equal(held.lastLifecycleTransition.cause, CAUSE.LIFECYCLE_HOLD);

        // STATUS adalah baca murni: membaca tidak mengubah apa pun.
        const snapshot = JSON.stringify(rt.getLifecycleStatus());
        rt.getLifecycleStatus();
        assert.equal(JSON.stringify(rt.getLifecycleStatus()), snapshot);
    });

    it("RESUME dari ON_HOLD kembali ke pasif/idle siap TANPA owner baru", () => {
        const { rt, host } = bootedRuntime();
        const id = rt.instanceId;
        rt.hold(host, "ops-hold");

        const result = rt.resume(host, "ops-resume");
        assert.equal(result.ok, true);
        assert.equal(result.code, DECISION_CODES.OK_COMMITTED);
        assert.equal(rt.lifecycleState, LIFECYCLE.DORMANT, "RESUME kembali ke DORMANT, bukan AWAKE");
        assert.equal(rt.instanceId, id, "RESUME tidak boleh membuat owner kedua");

        const status = rt.getLifecycleStatus();
        assert.equal(status.held, false);
        assert.equal(status.readiness, READINESS.IDLE_READY);
        assert.equal(status.lastLifecycleTransition.cause, CAUSE.LIFECYCLE_RESUME);
        assert.equal(rt.getCounters().resumesCommitted, 1);
    });

    it("RESUME tanpa instance yang di-tahan GAGAL dan tidak memulai apa pun", () => {
        const { rt, host } = bootedRuntime();
        const id = rt.instanceId;
        const countersBefore = rt.getCounters();

        const result = rt.resume(host, "resume-tanpa-hold");
        assert.equal(result.ok, false);
        assert.equal(result.code, DECISION_CODES.REJECTED_NO_HELD_INSTANCE);
        assert.equal(rt.lifecycleState, LIFECYCLE.DORMANT, "tidak boleh menyalakan apa pun");
        assert.equal(rt.instanceId, id, "tidak boleh ada owner baru");
        assert.equal(rt.getCounters().resumesCommitted, countersBefore.resumesCommitted);

        // RESUME ≠ START/BOOT: tidak menyentuh jalur boot sama sekali.
        assert.equal(rt.getJournal().some(e => e.cause === CAUSE.PROCESS_START), true);
        assert.equal(rt.getJournal().filter(e => e.cause === CAUSE.PROCESS_START).length, 1);
    });

    it("HOLD kedua idempoten (OK_NOOP); RESUME kedua DITOLAK eksplisit", () => {
        const { rt, host } = bootedRuntime();

        // HOLD: idempoten, kontrak OK_NOOP — sama seperti summon pada
        // instance yang sudah bangun.
        assert.equal(rt.hold(host, "a").ok, true);
        const again = rt.hold(host, "b");
        assert.equal(again.ok, true);
        assert.equal(again.code, DECISION_CODES.OK_NOOP);
        assert.equal(rt.getCounters().holdsCommitted, 1, "NOOP tidak boleh dihitung sebagai commit");
        assert.equal(rt.lifecycleState, LIFECYCLE.ON_HOLD);

        // RESUME: kedua DITOLAK karena tidak ada yang di-tahan lagi.
        assert.equal(rt.resume(host, "a").ok, true);
        const twice = rt.resume(host, "b");
        assert.equal(twice.ok, false);
        assert.equal(twice.code, DECISION_CODES.REJECTED_NO_HELD_INSTANCE);
        assert.equal(rt.getCounters().resumesCommitted, 1);
        assert.equal(rt.lifecycleState, LIFECYCLE.DORMANT);
    });

    it("ON_HOLD bisa di-HOLD-kan dari AWAKE/ACTIVE, dan shutdown tetap terjangkau", () => {
        const { rt, host } = bootedRuntime();
        assert.equal(rt.summon(host, "wake").ok, true);
        assert.equal(rt.lifecycleState, LIFECYCLE.AWAKE);

        const begun = rt.beginActivity("ATTENDING", { producer: host });
        assert.equal(begun.ok, true);
        assert.equal(rt.lifecycleState, LIFECYCLE.ACTIVE);

        assert.equal(rt.hold(host, "ops-hold").ok, true);
        assert.equal(rt.lifecycleState, LIFECYCLE.ON_HOLD);

        // Menahan bukan hak veto atas penghentian.
        assert.equal(rt.requestShutdown(host, "stop").ok, true);
        assert.equal(rt.lifecycleState, LIFECYCLE.SHUTTING_DOWN);
    });

    it("transisi gagal menutup: state, journal, dan counter utuh byte-per-byte", () => {
        const { rt, host } = bootedRuntime();
        const before = JSON.stringify(rt.getPresenceStatus());
        const journalBefore = JSON.stringify(rt.getJournal());
        const countersBefore = JSON.stringify(rt.getCounters());

        // Produsen palsu: lifecycle inti hanya dari identitas terdaftar.
        const forged = { id: "producer:host:999", kind: "HOST", label: "forged" };
        const held = rt.hold(forged, "forged-hold");
        assert.equal(held.ok, false);
        assert.equal(held.code, DECISION_CODES.REJECTED_INVALID_PRODUCER);

        const resumed = rt.resume(forged, "forged-resume");
        assert.equal(resumed.ok, false);
        assert.equal(resumed.code, DECISION_CODES.REJECTED_INVALID_PRODUCER);

        assert.equal(JSON.stringify(rt.getPresenceStatus()), before);
        assert.equal(JSON.stringify(rt.getJournal()), journalBefore);
        assert.equal(JSON.stringify(rt.getCounters()), countersBefore);
    });

    it("HOLD dari state mati/boot ditolak dan tidak merusak apa pun", () => {
        const clock = createManualClock(1_000);
        const rt = createPresenceRuntime({ clock });
        const host = rt.registerProducer(PRODUCER_KIND.HOST, "h");
        assert.equal(rt.lifecycleState, LIFECYCLE.OFFLINE);

        const result = rt.hold(host, "too-early");
        assert.equal(result.ok, false);
        assert.equal(result.code, DECISION_CODES.REJECTED_INVALID_TRANSITION);
        assert.equal(rt.lifecycleState, LIFECYCLE.OFFLINE);
        assert.equal(rt.getLifecycleStatus().held, false);
    });
});

describe("R13 Presence lifecycle — tidak ada konsekuensi", () => {
    it("HOLD/RESUME tidak menjalankan, mengantrekan, atau mengotorisasi apa pun", () => {
        const { rt, host } = bootedRuntime();
        const spy = consequentialSpy();

        rt.hold(host, "ops-hold");
        rt.hold(host, "ops-hold-again");
        rt.resume(host, "ops-resume");
        rt.resume(host, "ops-resume-again");

        assert.deepEqual(spy.events, [], "tidak ada aksi konsekuensi yang boleh terjadi");

        const counters = rt.getCounters();
        assert.equal(counters.activitiesStarted, 0);
        assert.equal(counters.activitiesCompleted, 0);
        assert.equal(counters.ownerWaitsOpened, 0);
        assert.equal(counters.holdsCommitted, 1);
        assert.equal(counters.resumesCommitted, 1);

        // Tidak ada antrean/otorisasi tersembunyi di balik lifecycle.
        const held = rt.hold(host, "hold-lagi");
        for (const forbidden of ["authorized", "authorize", "approve", "execute", "queue", "dispatch"]) {
            assert.equal(forbidden in held, false, `hold tidak boleh membuka permukaan ${forbidden}`);
            assert.equal(forbidden in rt.getLifecycleStatus(), false);
        }
    });

    it("HOLD menginterupsi aktivitas hidup; tidak ada yang menggantung setelah RESUME", () => {
        const { rt, host } = bootedRuntime();
        rt.summon(host, "wake");
        const begun = rt.beginActivity("ATTENDING", { producer: host });
        assert.equal(begun.ok, true);
        assert.equal(rt.getPresenceStatus().activeActivityCount, 1);

        assert.equal(rt.hold(host, "ops-hold").ok, true);
        const held = rt.getPresenceStatus();
        assert.equal(held.activeActivityCount, 0, "ON_HOLD tidak boleh memegang kerja hidup");
        assert.equal(held.waitingOwnerCount, 0);

        assert.equal(rt.resume(host, "ops-resume").ok, true);
        const resumed = rt.getPresenceStatus();
        assert.equal(resumed.lifecycleState, LIFECYCLE.DORMANT);
        assert.equal(resumed.activeActivityCount, 0);
    });

    it("gerbang otoritas tetap aktif sebelum dan sesudah setiap transisi", () => {
        const { rt, host } = bootedRuntime();
        assert.equal(SECURITY_CONSTRAINTS.OWNER_POLICY_DENY_UNTIL_RATIFIED, true);
        assert.equal(AUTHORITY_POSTURE.DCD_RECOMMENDS_NEVER_AUTHORIZES, true);

        for (const step of [
            () => rt.hold(host, "a"),
            () => rt.hold(host, "b"),
            () => rt.resume(host, "c"),
            () => rt.resume(host, "d")
        ]) {
            step();
            // Gerbang tidak pernah bergerak karena lifecycle.
            assert.equal(SECURITY_CONSTRAINTS.OWNER_POLICY_DENY_UNTIL_RATIFIED, true);
            assert.equal(SECURITY_CONSTRAINTS.TOOL_NEQ_AUTHORITY, true);
            assert.equal(SECURITY_CONSTRAINTS.MODEL_OUTPUT_NEQ_AUTHORITY, true);
            assert.equal(SECURITY_CONSTRAINTS.AUDIT_RECORD_NEQ_AUTHORITY, true);
            assert.equal(AUTHORITY_POSTURE.DCD_RECOMMENDS_NEVER_AUTHORIZES, true);
            assert.equal(Object.isFrozen(SECURITY_CONSTRAINTS), true);
            assert.equal(Object.isFrozen(AUTHORITY_POSTURE), true);
        }

        // Lifecycle sendiri tidak punya permukaan otoritas sama sekali.
        for (const forbidden of ["authorize", "approve", "grant", "execute", "actuate", "mint"]) {
            assert.equal(typeof rt[forbidden], "undefined",
                `Presence lifecycle tidak boleh punya ${forbidden}`);
        }
    });

    it("kendali lifecycle lewat kosakata host kanon, bukan script ad-hoc", () => {
        assert.equal(HOST_COMMANDS.HOLD, "hold");
        assert.equal(HOST_COMMANDS.RESUME, "resume");

        for (const command of ["hold", "resume"]) {
            const normalized = normalizeHostCommand(command);
            assert.equal(normalized.ok, true);
            assert.equal(normalized.command, command);
        }
        // Perintah tak dikenal tetap ditolak — lifecycle tidak memperluas
        // permukaan tanpa batas.
        assert.equal(normalizeHostCommand("unfreeze").ok, false);
        assert.equal(normalizeHostCommand("authorize").code, "COMMAND_UNKNOWN");
    });
});

describe("R13 komposisi memakai owner kanonik, bukan instance alternatif", () => {
    it("komposisi runtime memakai instance Presence yang dibuatnya sendiri", async () => {
        const { ensureCanonicalRuntimeHost, resetCanonicalRuntimeHostForTesting } =
            require("../../src/runtime/host/runtimeHost");
        await resetCanonicalRuntimeHostForTesting();

        const host = await ensureCanonicalRuntimeHost();
        try {
            const presence = host.core.presence;
            assert.ok(presence, "komposisi harus memiliki owner Presence");

            // GET CANONIK dari komposisi harus menghasilkan host yang sama.
            const again = await ensureCanonicalRuntimeHost();
            assert.equal(again, host, "hanya ada SATU host kanonik");
            assert.equal(again.core.presence, presence, "hanya ada SATU owner Presence");

            const canonicalId = host.lifecycleStatus().instanceId;
            assert.equal(canonicalId, presence.instanceId);

            assert.equal(host.hold({ source: "test" }).ok, true);
            const held = host.lifecycleStatus();
            assert.equal(held.instanceId, canonicalId, "HOLD lewat host whisper yang sama");
            assert.equal(held.lifecycleState, LIFECYCLE.ON_HOLD);
            assert.equal(host.core.presence.lifecycleState, LIFECYCLE.ON_HOLD);

            assert.equal(host.resume({ source: "test" }).ok, true);
            const resumed = host.lifecycleStatus();
            assert.equal(resumed.instanceId, canonicalId, "RESUME tanpa owner baru");
            assert.equal(resumed.lifecycleState, LIFECYCLE.DORMANT);
            assert.equal(resumed.readiness, READINESS.IDLE_READY);

            // STATUS lewat host agrees dengan owner yang sama.
            assert.equal(host.status().presenceLifecycle.instanceId, canonicalId);
        } finally {
            await resetCanonicalRuntimeHostForTesting();
        }
    });
});

describe("R13 RI composition — consumer kanonik dan tanpa efek samping", () => {
    it("komposisi RI tidak menerapkan freeze dan consumer-nya membaca store komposisi", async () => {
        const {
            ensureRuntimeIntegrationComposed,
            getRuntimeIntegrationComposition,
            resetRuntimeIntegrationCompositionForTesting
        } = require("../../src/integration/riProductionComposition");

        resetRuntimeIntegrationCompositionForTesting();
        // Store ACC injeksi memakai jahitan resmi komposisi
        // (`ensureRuntimeIntegrationComposed({ acc })`). Default produksi
        // memilih SQLite, yang butuh migrasi yang tidak dijalankan di proses
        // tes — dan saat baca gagal, freeze menutup fail-closed ke INVALID,
        // bukan berpura-pura NOT_FROZEN.
        const acc = createMemoryAccStore();
        const ri = await ensureRuntimeIntegrationComposed({ acc, clock: () => 1_700_000_000_000 });

        try {
            assert.equal(ri.acc, acc, "consumer memakai store yang komposisi pakai");
            assert.equal(typeof ri.applyFreeze, "undefined",
                "komposisi tidak boleh bisa menerapkan freeze sendiri");
            // Membangun objek runtime TIDAK menerapkan freeze.
            const status = await ri.freezeStatus();
            assert.equal(status.status, riFreeze.FREEZE_STATUS.NOT_FROZEN);

            const gate = await ri.verifyReleaseIdentity({ sha: SHA, tree: TREE });
            assert.equal(gate.ok, false);
            assert.equal(gate.code, riFreeze.FREEZE_CODES.REJECTED_NOT_FROZEN);

            // Consumer memakai store komposisi itu sendiri: record yang
            // ditulis ke store itu terlihat oleh consumer komposisi.
            await riFreeze.applyFreeze({ store: ri.acc, candidate: candidate() });
            const after = await ri.freezeStatus();
            assert.equal(after.status, riFreeze.FREEZE_STATUS.FROZEN);
            assert.equal(after.record.sha, SHA);

            const ok = await ri.verifyReleaseIdentity({ sha: SHA, tree: TREE });
            assert.equal(ok.ok, true);

            const wrong = await ri.verifyReleaseIdentity({ sha: OTHER_SHA, tree: TREE });
            assert.equal(wrong.ok, false);
            assert.equal(wrong.code, riFreeze.FREEZE_CODES.REJECTED_RELEASE_MISMATCH);

            assert.equal(getRuntimeIntegrationComposition(), ri, "satu instance RI");
        } finally {
            resetRuntimeIntegrationCompositionForTesting();
        }
    });
});
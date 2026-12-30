"use strict";

// DP R2C2 purpose privacy ownership. CALLER PRIVACY LABEL != CANONICAL PRIVACY TRUTH.
// The canonical confirmation requirement is minted by the REAL authority evaluator
// (it carries the purpose), and createFromSuspension is the only creation path. The
// caller's purposeSensitivity is a strictness hint that may only ratchet UP.

const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("./dpHarness");
const { createMemoryAccStore } = require("../../src/cognition");
const { createApprovalDomain, resolvePurposeSensitivity } = require("../../src/approval/domain");
const { makeApprovalStore } = require("../../src/approval/store");

test.before(async () => { await h.setup(); });

const MARK = "sk-r2c2-purpose-mark";
const PURPOSE = `token=${MARK}`; // evaluator lowercases purpose; MARK must never reach a surface
const RANK = { NORMAL: 0, SENSITIVE: 1, SECRET: 2 };
// R3: an ABSENT hint adds no restriction (rank 0); a PRESENT malformed hint is SECRET (rank 2).
const hintRank = (hint) => {
    if (hint === undefined || hint === null) return 0;
    return typeof hint === "string" && Object.prototype.hasOwnProperty.call(RANK, hint) ? RANK[hint] : 2;
};
const leaks = (view) => JSON.stringify(view).includes(MARK);

const suspensionFor = (purpose) => h.mintRequirement(purpose);

const domainWith = (purposeClassifier = null) =>
    createApprovalDomain({ store: makeApprovalStore(createMemoryAccStore()), purposeClassifier });

// ---- red -> green reproducer -------------------------------------------------

test("RED->GREEN: caller NORMAL on a secret purpose does not disclose it (no canonical NORMAL source)", async () => {
    const ap = domainWith();
    const view = await ap.createFromSuspension(await suspensionFor(PURPOSE), { purposeSensitivity: "NORMAL" });
    assert.equal(view.purpose, "[REDACTED]");
    assert.equal(leaks(view), false);
    assert.equal((await ap.get(view.approval_id)).purpose, "[REDACTED]");
});

test("missing purposeSensitivity is redacted; the record stores SECRET, not NORMAL", async () => {
    const store = makeApprovalStore(createMemoryAccStore());
    const ap = createApprovalDomain({ store });
    const view = await ap.createFromSuspension(await suspensionFor(PURPOSE));
    assert.equal(view.purpose, "[REDACTED]");
    assert.equal((await store.get(view.approval_id)).purpose_sensitivity, "SECRET");
    assert.equal(leaks(view), false);
});

test("malformed, unknown and case-variant hints fail closed: redacted", async () => {
    const ap = domainWith();
    for (const hint of ["normal", " NORMAL", "Normal", "BOGUS", "", 0, true, {}, ["NORMAL"]]) {
        const view = await ap.createFromSuspension(await suspensionFor(PURPOSE), { purposeSensitivity: hint });
        assert.equal(view.purpose, "[REDACTED]", `hint ${JSON.stringify(hint)} must not disclose`);
        assert.equal(leaks(view), false);
    }
});

// ---- trusted canonical path --------------------------------------------------

test("trusted canonical NORMAL: raw purpose visible with NORMAL or absent hint; stricter hint redacts", async () => {
    const ap = domainWith(() => "NORMAL");
    const shown = await ap.createFromSuspension(await suspensionFor(PURPOSE), { purposeSensitivity: "NORMAL" });
    assert.equal(shown.purpose, PURPOSE);
    const absent = await ap.createFromSuspension(await suspensionFor(PURPOSE), {});
    assert.equal(absent.purpose, PURPOSE, "absent hint adds no restriction; canonical NORMAL stands");
    for (const hint of ["SENSITIVE", "SECRET"]) {
        const v = await ap.createFromSuspension(await suspensionFor(PURPOSE), { purposeSensitivity: hint });
        assert.equal(v.purpose, "[REDACTED]", `canonical NORMAL + hint ${hint}`);
    }
});

test("stricter request: canonical NORMAL + caller SENSITIVE => SENSITIVE; + SECRET => SECRET", async () => {
    const ap = domainWith(() => "NORMAL");
    const sens = await suspensionFor(PURPOSE);
    const view = await ap.createFromSuspension(sens, { purposeSensitivity: "SENSITIVE" });
    assert.equal(view.purpose, "[REDACTED]");
    assert.equal((await ap.get(view.approval_id)).purpose, "[REDACTED]");
    assert.equal(resolvePurposeSensitivity(sens.confirmationRequirement, "SENSITIVE", () => "NORMAL"), "SENSITIVE");
    assert.equal(resolvePurposeSensitivity(sens.confirmationRequirement, "SECRET", () => "NORMAL"), "SECRET");
});

test("downgrade attempts: canonical SECRET/SENSITIVE + caller NORMAL never discloses", async () => {
    for (const canonical of ["SECRET", "SENSITIVE"]) {
        const ap = domainWith(() => canonical);
        const view = await ap.createFromSuspension(await suspensionFor(PURPOSE), { purposeSensitivity: "NORMAL" });
        assert.equal(view.purpose, "[REDACTED]", `canonical ${canonical} + caller NORMAL`);
        assert.equal(leaks(view), false);
    }
});

test("classifier that throws or returns a non-canonical value is conservative, even with a NORMAL hint", async () => {
    const bad = [() => { throw new Error("policy down"); }, () => "BOGUS", () => undefined, () => "normal"];
    for (const classifier of bad) {
        const view = await domainWith(classifier).createFromSuspension(await suspensionFor(PURPOSE), { purposeSensitivity: "NORMAL" });
        assert.equal(view.purpose, "[REDACTED]");
        assert.equal(leaks(view), false);
    }
});

// ---- pure policy: ratchet-only -------------------------------------------------

test("resolvePurposeSensitivity is monotonic: never below canonical, never below a valid hint", () => {
    const req = {};
    const canonicals = [
        { fn: () => "NORMAL", floor: "NORMAL" },
        { fn: () => "SENSITIVE", floor: "SENSITIVE" },
        { fn: () => "SECRET", floor: "SECRET" },
        { fn: null, floor: "SECRET" },
        { fn: () => { throw new Error("x"); }, floor: "SECRET" }
    ];
    const hints = ["NORMAL", "SENSITIVE", "SECRET", "normal", "BOGUS", "", null, undefined, 1, {}];
    for (const { fn, floor } of canonicals) {
        for (const hint of hints) {
            const eff = resolvePurposeSensitivity(req, hint, fn);
            assert.ok(eff in RANK, `effective must be a known level, got ${eff}`);
            assert.ok(RANK[eff] >= RANK[floor], `no downgrade below canonical ${floor} (hint ${JSON.stringify(hint)})`);
            assert.ok(RANK[eff] >= hintRank(hint), `effective is at least hint ${JSON.stringify(hint)}`);
        }
    }
    // R3 matrix: an absent hint keeps the canonical value; a missing classifier stays SECRET.
    assert.equal(resolvePurposeSensitivity(req, undefined, () => "NORMAL"), "NORMAL", "absent hint keeps canonical NORMAL");
    assert.equal(resolvePurposeSensitivity(req, null, () => "SENSITIVE"), "SENSITIVE", "absent hint keeps canonical SENSITIVE");
    assert.equal(resolvePurposeSensitivity(req, undefined, () => "SECRET"), "SECRET", "absent hint keeps canonical SECRET");
    assert.equal(resolvePurposeSensitivity(req, undefined, null), "SECRET", "no classifier is conservative");
    assert.equal(resolvePurposeSensitivity(req, "NORMAL", null), "SECRET", "no classifier is conservative with a NORMAL hint");
    assert.equal(resolvePurposeSensitivity(req, "NORMAL", () => "SENSITIVE"), "SENSITIVE", "NORMAL hint cannot lower canonical");
    assert.equal(resolvePurposeSensitivity(req, "normal", () => "NORMAL"), "SECRET", "malformed hint is conservative");
});

// ---- authority separation ------------------------------------------------------

test("purposeSensitivity has zero effect on approval identity: same requirement, any hint => same approval", async () => {
    const ap = domainWith();
    const s = await suspensionFor(PURPOSE);
    const a = await ap.createFromSuspension(s, { purposeSensitivity: "NORMAL" });
    const b = await ap.createFromSuspension(s, { purposeSensitivity: "SECRET" });
    const c = await ap.createFromSuspension(s);
    assert.equal(a.approval_id, b.approval_id);
    assert.equal(b.approval_id, c.approval_id);
    assert.equal(a.confirmation_requirement_ref, b.confirmation_requirement_ref);
    assert.equal(a.revision, 1);
    assert.equal(a.authority_result, "PENDING");
});

// ---- surface consistency: get / list / page / cross-instance -------------------

test("every surface path returns the same privacy decision (get, list, page, cross-instance)", async () => {
    const store = makeApprovalStore(createMemoryAccStore());
    const ap = createApprovalDomain({ store, purposeClassifier: () => "NORMAL" });
    const twin = createApprovalDomain({ store, purposeClassifier: () => "NORMAL" });
    const expect = new Map();
    for (const hint of ["NORMAL", "SECRET", undefined, "BOGUS"]) {
        for (let i = 0; i < 5; i += 1) {
            const v = await ap.createFromSuspension(await suspensionFor(PURPOSE), hint === undefined ? {} : { purposeSensitivity: hint });
            expect.set(v.approval_id, hint === "NORMAL" || hint === undefined);
        }
    }
    let rawLeaks = 0;
    const check = (view) => {
        const visible = expect.get(view.approval_id);
        if (visible ? view.purpose !== PURPOSE : view.purpose !== "[REDACTED]" || leaks(view)) rawLeaks += 1;
    };
    for (const id of expect.keys()) { check(await ap.get(id)); check(await twin.get(id)); }
    for (const v of await ap.list({ limit: 500 })) check(v);
    let cursor = null;
    let paged = 0;
    do {
        const r = await twin.page({ limit: 3, cursor });
        for (const v of r.items) { check(v); paged += 1; }
        cursor = r.nextCursor;
    } while (cursor);
    assert.equal(paged, expect.size);
    assert.equal(rawLeaks, 0, "PURPOSE_RAW_GET/LIST/PAGE/CROSS_INSTANCE_LEAKS = 0");
});

test("deep detachment: mutating a returned purpose/privacy projection never mutates canonical state", async () => {
    const store = makeApprovalStore(createMemoryAccStore());
    const ap = createApprovalDomain({ store, purposeClassifier: () => "NORMAL" });
    const v = await ap.createFromSuspension(await suspensionFor(PURPOSE), { purposeSensitivity: "NORMAL" });
    assert.throws(() => { v.purpose = "tampered"; }); // surface record is frozen
    const got = await ap.get(v.approval_id);
    assert.throws(() => { got.purpose = "tampered"; });
    const again = await ap.get(v.approval_id);
    assert.equal(again.purpose, PURPOSE);
    assert.equal((await store.get(v.approval_id)).purpose_sensitivity, "NORMAL");
});

// ---- stress -------------------------------------------------------------------

test("stress: 500+ records across label x canonical x hint produce 0 unauthorized disclosures", async () => {
    const hints = [undefined, "NORMAL", "SENSITIVE", "SECRET", "normal", "BOGUS", "", 7];
    const classifiers = [null, () => "NORMAL", () => "SENSITIVE", () => "SECRET", () => { throw new Error("x"); }];
    const canonicalIsNormal = (fn) => {
        if (typeof fn !== "function") return false;
        try { return fn() === "NORMAL"; } catch { return false; }
    };
    let total = 0;
    let unauthorized = 0;
    for (const classifier of classifiers) {
        const ap = domainWith(classifier);
        for (let i = 0; i < 13; i += 1) {
            for (const hint of hints) {
                const s = await suspensionFor(`${PURPOSE} #${total}`);
                const view = await ap.createFromSuspension(s, hint === undefined ? {} : { purposeSensitivity: hint });
                total += 1;
                const expectedVisible = canonicalIsNormal(classifier) && (hint === "NORMAL" || hint === undefined);
                const got = await ap.get(view.approval_id);
                if (expectedVisible ? got.purpose !== s.confirmationRequirement.purpose : (got.purpose !== "[REDACTED]" || leaks(got))) unauthorized += 1;
            }
        }
    }
    assert.ok(total >= 500, `total=${total}`);
    assert.equal(unauthorized, 0, "unauthorized raw disclosures = 0");
});

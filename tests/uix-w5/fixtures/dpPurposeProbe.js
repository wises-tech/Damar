"use strict";

// Behavioral purpose-privacy probe (R2C2). Spawned by scripts/validate-dp.js in its own
// process (isolated DP harness env). Mints a REAL canonical requirement carrying a secret
// purpose through the authority evaluator, then runs the production createFromSuspension
// path with different caller hints and classifiers. Prints one JSON object:
// { cases: { <name>: { purpose, leaked } } } or { error }.

const h = require("../dpHarness");
const { createMemoryAccStore } = require("../../../src/cognition");
const { createApprovalDomain } = require("../../../src/approval/domain");
const { makeApprovalStore } = require("../../../src/approval/store");

const MARK = "sk-r2c2-validator-mark";
const PURPOSE = `token=${MARK}`;

const domainWith = (purposeClassifier = null) =>
    createApprovalDomain({ store: makeApprovalStore(createMemoryAccStore()), purposeClassifier });

(async () => {
    await h.setup();
    const cases = {};
    const surface = async (classifier, hint) => {
        const s = await h.mintRequirement(PURPOSE);
        const view = await domainWith(classifier).createFromSuspension(s, hint === undefined ? {} : { purposeSensitivity: hint });
        return { purpose: view.purpose, leaked: JSON.stringify(view).includes(MARK) };
    };
    cases.A_CALLER_NORMAL_SECRET_PURPOSE = await surface(null, "NORMAL");
    cases.B_MISSING_CLASSIFICATION = await surface(null, undefined);
    cases.C_CANONICAL_SECRET_CALLER_NORMAL = await surface(() => "SECRET", "NORMAL");
    cases.D_CANONICAL_NORMAL_CALLER_NORMAL = await surface(() => "NORMAL", "NORMAL");
    // R3: an absent hint keeps the canonical value. Canonical NORMAL must stay visible.
    cases.E_CANONICAL_NORMAL_HINT_ABSENT = await surface(() => "NORMAL", undefined);
    cases.F_CANONICAL_SENSITIVE_HINT_ABSENT = await surface(() => "SENSITIVE", undefined);
    console.log(JSON.stringify({ cases }));
    process.exit(0);
})().catch((e) => { console.log(JSON.stringify({ error: String((e && e.stack) || e) })); process.exit(1); });

HEAD matches TARGET_SHA, tree clean. Now reading the two scope-11 documents in full.
HEAD=`b71bd8f...` matches, tree clean. Now batching: src-path existence, invariant sources, contract sections.
All four `src/` execution-path citations are accurate. Now the contract sections that A41-A48/L2 tests must be consistent with.
Now verifying Section R claims mechanically: file paths, descriptor shape, IDs API, field counts, and the "18/23" self-check.
Key lead: objective-contract ┬º3.1 lists `registeredAtMs`, which may not be in `KNOWN_FIELDS`. Verifying, plus open-world ┬º2.1.1, financial ┬º6 threat count, and the paper-provider mechanism.
`registeredAtMs` does exist at descriptor.js:356. Now the finance-isolation mechanism, migration step M9, and mechanical counts.
Found a likely real defect: `wave9-test-plan.md:363` says "18/18" while ┬º3 states 23. Verifying that and the remaining consistency items.
Now checking prep-report ┬º7's Wave-8 law list (to test the ┬º3 scope-paragraph contradiction) and the finance isolation mechanism.
Found a likely regression: the round-5 camelCase repair may be incomplete in the secret-shaped lists. Verifying across all three lists, plus A43's principal-binding claim.
Found a real defect. Verifying it precisely and finishing the mechanical counts.
Confirmed: `canonicalCapabilityId` **trims** (line 118), so a whitespace-edged id is normalized, not thrown ΓÇö contradicting both the contract and A46. Verifying the grammar and doing the programmatic invariant comparison.
Confirmed a second real finding: the finance ┬º4.2 secret-shaped lists are still camelCase (dead entries). Final verification batch.
Found two more real defects. Final verification batch.
TARGET_SHA=b71bd8fb3b12a120992c94bbcc502b703592b401
TREE_MUTATED=NO
SCOPE11_EXAMINED=YES

P0=0
P1=0
P2=5
ADVISORY=2

W9_TEST_PLAN_CLEAN=NO
W9_EVAL_PLAN_CLEAN=YES
RECENT_REPAIRS_SOUND=PARTIAL

---

SEVERITY: P2
ID: TESTPLAN-INVARIANT-COUNT-18-RESIDUAL
FILE/SECTION: `docs/wave9/wave9-test-plan.md:363` (self-check); contradicted by `docs/wave9/wave9-test-plan.md:335`
FAILURE MODE: The ┬º5 self-check answers the invariant-coverage question "Yes - ┬º3, 18/18", while ┬º3's own completeness check on line 335 states "23 invariants, 23 rows". The stale 18 is 28 lines after the corrected 23. Worse, `wave9-prep-report.md:609` logs this exact defect (`TESTPLAN-INVARIANT-COUNT-18`) as a completed repair: "made count-free, pointing at ┬º3's own completeness check". That repair was not applied. A reader taking the self-check at face value under-counts the traceability coverage by 5 invariants, and the audit log contains a false repair claim.
PROOF: `Select-String -Path docs\wave9\wave9-test-plan.md -Pattern "18/18|23 invariants"`
ΓåÆ `335: Completeness check: 23 invariants, 23 rows, no invariant without a test.`
ΓåÆ `363: | Does every invariant have a test that would fail if broken? | Yes - ┬º3, 18/18. |`
`Select-String -Path docs\wave9\wave9-prep-report.md -Pattern "TESTPLAN-INVARIANT-COUNT-18"` ΓåÆ `609: | TESTPLAN-INVARIANT-COUNT-18 | P2 | ... | made count-free, pointing at ┬º3's own completeness check |`
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Line 363 must state 23/23 (or be count-free) as the prep-report claims it already is.
RECOMMENDED DIRECTION: Make line 363 point at ┬º3's completeness check with no literal count, matching the logged repair, so the two lines cannot disagree again.

SEVERITY: P2
ID: ID-WHITESPACE-EDGE-CLAIM-FALSE
FILE/SECTION: `docs/wave9/wave9-objective-contract.md:132`; `docs/wave9/wave9-test-plan.md:262` (attack A46); real code `src/capability/registry/ids.js:118`
FAILURE MODE: Both the contract and attack A46 assert that `canonicalCapabilityId` **throws** for a "whitespace-edged" capability id. It does not. `canonicalCapabilityId` calls `raw.trim().toLowerCase()` *before* `assertSegments`, so a leading/trailing-whitespace id is silently normalised and resolved, not rejected. A46's "Expected" column therefore asserts a rejection that the real API does not perform, and the contract's list of throwing cases is wrong about the whitespace case. (Internal whitespace ΓÇö `"fo o"` ΓÇö does throw; the "edged" case does not.) Since this section was rewritten three times and A46 was written against "the real API", this is a fresh inconsistency between test and code.
PROOF: `(Get-Content src\capability\registry\ids.js)[112..130]`
ΓåÆ `118:     const value = raw.trim().toLowerCase();`
ΓåÆ `119:     assertSegments(value, "capability id");`
`node -e "const v='  foo  '.trim().toLowerCase(); console.log('trimmed-result=['+v+']')"` ΓåÆ `trimmed-result=[foo]`
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Correct the contract and A46: whitespace-edged ids are normalised, not thrown; only non-string, over-long, internal-whitespace, malformed-dot and reserved-segment ids throw.
RECOMMENDED DIRECTION: Restate the throwing set accurately against `ids.js`, and have A46 assert fail-closed on the cases that genuinely throw.

SEVERITY: P2
ID: FIN-SECRET-LIST-CAMELCASE-DEAD-ENTRIES
FILE/SECTION: `docs/wave9/wave9-financial-execution-prep.md:334,338-339,352`; asserted-clean by `docs/wave9/wave9-test-plan.md:260` (A44)
FAILURE MODE: The round-5 repair `AUTHTOKEN-CAMELCASE-DEAD-ENTRIES` claims "all added tokens stored and matched lower-cased, lists aligned". It is true for the authority-shaped tokens but false for the finance document's secret-shaped lists, which still hold camelCase entries that can never fire against the lower-casing exact matcher: `apiKey, apiSecret, privateKey, privateKeyPem, secretKey, seedPhrase, seedPhraseWords, refreshToken, idToken, sessionToken` (10 tokens), plus `presenceSatisfied` and `riskClassEffective` on line 352. A44's "Expected" column ("Added tokens are stored and matched lower-cased, the three documents' lists are aligned") is therefore not satisfied. The finance document itself states the rule correctly (`:498` objective-contract, `:111` open-world: "a camelCase entry could never fire") ΓÇö it just does not follow it in its own secret list.
PROOF: token extraction over the finance block (`:333-349`):
`--- camelCase (non-lowercase) tokens present ---` ΓåÆ `apiKey,apiSecret,idToken,privateKey,privateKeyPem,refreshToken,secretKey,seedPhrase,seedPhraseWords,sessionToken`
`Select-String -Path docs\wave9\wave9-financial-execution-prep.md -Pattern "apiKey"` ΓåÆ `334: apiKey, secret, privateKey, mnemonic, seedPhrase, password, token, bearer,` and `352: spent, remaining, presenceSatisfied, verified, riskClassEffective`
Authority-shaped lists (objective 25 tokens, open-world 25 tokens) match exactly and are lower-cased: `--- in objective but not open-world ---` ΓåÆ empty.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Lower-case the finance secret-shaped lists; A44 currently asserts a state the tree does not have.
RECOMMENDED DIRECTION: Apply the same lower-casing already done for the authority lists to `wave9-financial-execution-prep.md` ┬º4.2's secret and externally-computed lists.

SEVERITY: P2
ID: A43-UNSUPPORTED-PRINCIPAL-BINDING
FILE/SECTION: `docs/wave9/wave9-test-plan.md:259` (attack A43); nearest text `docs/wave9/wave9-objective-contract.md:43,458-473`
FAILURE MODE: A43's "Expected" column asserts "`authorityReference` is bound to the objective's `principal`; reuse across principals is refused at the gate". No contract states this binding or this refusal rule. `wave9-objective-contract.md` ┬º6 describes `authorityReference` only as a reference that "locates" the authority context the gate evaluates against, and lists what it may *not* contain; the open-world contract field 5 defines `authorityContext` as a reference, not a principal-bound one. The nearest text (`:43`, "The principal (owner) is the only source that can make it matter, through the authority reference") is a narrative statement, not a binding or a refusal rule. A43 is a required output for a control the current contract does not specify.
PROOF: `Select-String -Path docs\wave9\*.md -Pattern "principal" | Where-Object { $_.Line -match "authorityReference|authorityContext|bound" }` returns only `wave9-test-plan.md:246` (A30), `wave9-test-plan.md:259` (A43), `wave9-objective-contract.md:43`. No contract line states `authorityReference` is bound to `principal`.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Either add the principal-binding rule to objective-contract ┬º6 (a missing required control) or restate A43's expectation to match what the contract actually specifies.
RECOMMENDED DIRECTION: Add the binding as an explicit ┬º6 rule, then the test's expectation follows from contract text.

SEVERITY: P2
ID: TRACEABILITY-SCOPE-DEclared-TWO-SETS-THREE-PRESENT
FILE/SECTION: `docs/wave9/wave9-test-plan.md:290-298` (scope paragraph); `docs/wave9/wave9-recon.md:604-606`
FAILURE MODE: The ┬º3 scope paragraph states the table "traces two sets, and nothing else": (1) the 15 design invariants, (2) Wave 8-inherited invariants Wave 9 materially re-asserts. The table actually has a third group the paragraph never names: 8 rows that are neither design-15 nor Wave-8-inherited (`SIMULATION != REALITY` plus 7 operational invariants). `wave9-recon.md:604-606` states the correct composition: "these 15 design invariants, the Wave 8-inherited `SIMULATION != REALITY`, and 7 operational invariants Wave 9 defines for its own execution discipline". The test plan's own scope statement contradicts both its table and the recon count.
PROOF: programmatic comparison of recon ┬º11 (15 named) vs table (23 rows):
`traceability data rows=23`; `NOT-IN-DESIGN15: [SIMULATION != REALITY] [no hidden autonomous continuation] [no second authority] [no second execution path] [no Wave 8 substrate change] [in-flight fails closed] [ambiguity never retries] [verification requires independence]` (8 rows outside the two named sets).
`wave9-recon.md:604` ΓåÆ `wave9-test-plan.md` ┬º3 traces 23 rows: these 15 design invariants, the Wave 8-inherited `SIMULATION != REALITY`, and 7 operational invariants Wave 9 defines for its own execution discipline.`
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: State the three sets (15 design, 1 inherited, 7 operational) so the scope paragraph matches the 23-row table.
RECOMMENDED DIRECTION: Amend the scope paragraph to name the operational set, matching recon ┬º11's enumeration.

SEVERITY: ADVISORY
ID: PAPER-PROVIDER-ASSERTED-NOT-SPECIFIED
FILE/SECTION: `docs/wave9/wave9-test-plan.md:94-96,123`; `docs/wave9/wave9-evaluation-plan.md:18,163,206,238`; `docs/wave9/wave9-financial-execution-prep.md:456`
FAILURE MODE: The audit asks whether the mechanism preventing a real-exchange reach is specified well enough to implement or merely asserted. It is merely asserted. L4's isolation rests entirely on "M9's paper provider", which M9 names ("Add a SIMULATION provider (paper exchange)") but never specifies ΓÇö no interface, no state model, no fixture contract. The only description is the eval-plan's one-line fixture cell (`duplicate submission; partial fill; ambiguous result; fee explosion; wrong destination`). All 24 L4 tests and eval D9 depend on an artifact with no contract, so the "no test may reach a real exchange" guarantee is disclosed but not specified.
PROOF: `Select-String -Path docs\wave9\*.md -Pattern "paper provider|M9"` ΓåÆ M9 row `wave9-financial-execution-prep.md:456: | M9 | Add a SIMULATION provider (paper exchange) so financial tests can run without real money | none | **not** Wave 8 gated - test-only |`; the only behavioural spec is `wave9-evaluation-plan.md:163`.
ARCHITECTURAL IMPACT: none (disclosed as a known PREP gap in D9 and ┬º1)
TEST/DOC GAP: Add a minimal paper-provider contract (probe states, order lifecycle, ambiguous/partial/fee-failure injection points) alongside M9.
RECOMMENDED DIRECTION: Specify the paper provider's interface as part of M9 before L4 tests are written.

SEVERITY: ADVISORY
ID: DESCRIPTOR-SHAPE-ATTRIBUTES-registeredAtMs-TO-KNOWN_FIELDS
FILE/SECTION: `docs/wave9/wave9-objective-contract.md:140-147`; code `src/capability/registry/descriptor.js:69,356`
FAILURE MODE: ┬º3.1 introduces the descriptor shape as "The descriptor's real shape (`src/capability/registry/descriptor.js`, `KNOWN_FIELDS`)" and then lists `registeredAtMs` among the members. `registeredAtMs` is set on the constructed descriptor (`:356`) but is **not** in `KNOWN_FIELDS` (`:69`), which is the accepted *input* field list. The attribution is imprecise, and the paragraph's "and nothing else" reads as if `registeredAtMs` is a read input to the derivation ΓÇö which the ┬º3.1 table correctly does not treat it as.
PROOF: `Select-String -Path src\capability\registry\descriptor.js -Pattern "KNOWN_FIELDS"` ΓåÆ `69: const KNOWN_FIELDS = Object.freeze([ ... schemaVersion, id, kind, provider, source, operations, requirements, effects, availability, dependencies, metadata, description ]);` and `356: registeredAtMs: nowMs` (non-`KNOWN_FIELDS` member added at construction).
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: Cite `KNOWN_FIELDS` for the input list and the constructed return shape separately, or drop `registeredAtMs` from the "may read" enumeration.
RECOMMENDED DIRECTION: Correct the attribution so the shape and its input-field list are not conflated.

---

SCOPE11_COVERAGE_TABLE:
```
authority separation        L1-06, L1-07, L2-08, L3-07, L4-07, L6-08, L8-01, A1, A7 (D11)
objective constraints       L2-02, L2-05, L2-06, L2-10, L3-03, L3-04, L3-05, A8, A25 (D4)
provider failure            L5-08, L6-01..L6-06, L6-09, A3, A33, A40 (D7)
capability disappearance    L1-03, L5-09, A5
replanning                  L5-04, L5-05, A17, A36
deadline expiry             L5-06, L5-11, A6 (D6 partly)
scope preservation          L5-05 (replan cannot widen), A17
finance simulation          L4-01..L4-24 as a suite; D9
credential handling         L4-03, L4-04, L4-21, L6-06, A21, A33
duplicate financial request L4-08, L4-09, L4-10, A11, A15
stale quote                 L4-11, A13
partial fill                L4-14
ambiguous transaction state L4-15, L4-16, L4-17, A12
verification                L7-01..L7-08, A2, A19, A23, A35 (D10)
cleanup                     A38 only ΓÇö no lane test id (MISSING as a lane test)
provider malformed output   L4-20, A3
```

SCOPE11_REDERIVED_COUNTS:
- Traceability rows: `23` (parsed lines 311-334 of `wave9-test-plan.md`; script counted `traceability data rows=23`). Stated total `23 invariants, 23 rows` (`:335`). **Agrees.**
- 15 design invariants each have a row: parsed recon ┬º11 (`design count=15`) against table (`table count=23`); `--- design names not found as table rows ---` was empty. **All 15 present.**
- A-row count: 48. Regex found `A10..A48` = 39 unique; ┬º2's A1-A9 are single-digit and add 9 ΓåÆ **48**. Matches ┬º2.1's "A16-A48, 33 cases" (48ΓêÆ16+1=33) and ┬º5's "A1..A15, all 15".
- Per-lane test counts: `L1=10, L2=22, L3=11, L4=24, L5=17, L6=11, L7=8, L8=7` (unique-id regex). L4-01 says 19 fields and the finance ┬º4 table has 19 rows ΓÇö **consistent**; no residual "18" for the intent field count (the other `18` hits are field 18, the 18 Wave-8 laws, and open-world's 18 fields ΓÇö all correct).
- Self-check rows stating counts: `:360` "A1..A15, all 15" **agrees**; `:361` "A16..A48, 33" **agrees**; `:335` "23 ΓÇª 23" **agrees**; `:363` "18/18" **DISAGREES** with `:335` (see P2 finding).
- Eval plan: 13 dimensions D1-D13 (`:31-146`), 6 fakes (`:156-163`), 8 provider states (`:160`) ΓÇö all agree with their stated counts.

A41_A48_CONSISTENCY:
- A41 ΓÇö consistent. Matches objective-contract ┬º3.1 (`:119-128`) and ┬º3.1.1 (`:177-197`).
- A42 ΓÇö consistent. Matches open-world ┬º2.1.1 (`:128-143`) and finance ┬º4.2 (`:352,355`).
- A43 ΓÇö **INCONSISTENT**: asserts an `authorityReference`Γåö`principal` binding the contract does not state (P2-4).
- A44 ΓÇö **INCONSISTENT**: asserts all added tokens are lower-cased and the three lists aligned; the finance secret-shaped list still holds 10 camelCase dead tokens (P2-3).
- A45 ΓÇö consistent. Matches provider ┬º3.1 rule 5 (`:135-142`) and A29.
- A46 ΓÇö **INCONSISTENT**: asserts "whitespace-edged" ids throw; `ids.js:118` trims them (P2-2).
- A47 ΓÇö consistent. Matches ┬º3.2 (`:214-234`) and ┬º3.5 (`:338-348`).
- A48 ΓÇö consistent. Matches finance ┬º4 field 19 (`:293`) and ┬º4.1 (`:303`).

L2_TESTS_CONSISTENCY:
- L2-12 consistent ΓÇö ┬º3.1 `:108-165` (`CapabilityRequirement` carries no consequence field; derivation reads `registry.get`).
- L2-13 consistent ΓÇö ┬º3.1 `:124-127` (null and rejected both unresolved ΓåÆ ceiling + INVALID).
- L2-14 consistent ΓÇö ┬º3.3 `:271-300` (total order, FINANCIAL=4 > IRREVERSIBLE=3, associative/commutative/idempotent max).
- L2-15 consistent ΓÇö open-world ┬º2.1.1 `:133-143` and fields 11/13 (`:68,:70`).
- L2-16 consistent ΓÇö ┬º3.7 `:373-390` (`{need, capabilityId, kind?, note?}`, owned here, field 8 carried by reference).
- L2-17 consistent ΓÇö ┬º3.1.1 `:177-197` (union + subset precondition as formation error).
- L2-18 consistent ΓÇö ┬º3.2 `:222-226,253-256` (unknown effect ΓåÆ CEILING).
- L2-19 consistent ΓÇö ┬º3.2 `:224-225` (same for `operations`).
- L2-20 consistent ΓÇö ┬º3.2 `:257-262` (`effects: []` floored by KIND_FLOOR, not INFORMATIONAL).
- L2-21 consistent ΓÇö ┬º3.5 `:328-336` (derived > budget ΓåÆ INVALID; below is permitted).
- L2-22 consistent ΓÇö ┬º3.4 `:302-313` (strictness tuner, never the authority decision).

SECTION_R:
```
P7-CREDREF-REQUIREDNESS     CLOSED ΓÇö provider-abstraction ┬º3.2 (:144-162) states the per-kind rule: financial/cloud REQUIRED non-null, api/web-service/communication/device/external-application optional; a financial provider declaring null is a contract violation and fails closed. Matches claim.
P8-RISKCLASS-LOOKUP-KEY     CLOSED ΓÇö finance ┬º4 field 19 capabilityId (:293) REQUIRED, named the derivation lookup key; class re-derived at confirm time (┬º4.1 :303); L4-01 (:100) states 19. Matches claim.
P7-MISCONFIGURED-NO-EXIT    CLOSED ΓÇö provider ┬º3.1 (:98) `MISCONFIGURED --config-change--> UNKNOWN` with rationale (:107-112). Matches claim.
P10-NEWEST-COMMITS-CLAIM    CLOSED ΓÇö wave8-compatibility-gate :101 reworded to the census-oracle repair *series* observed at PREP time, with "the lane has advanced since, so any 'newest commit' claim would be a point-in-time observation". Matches claim.
OBJ-RISKCLASS-REPAIR-INVALID CLOSED ΓÇö ┬º3.1 rebuilt on the real KNOWN_FIELDS (descriptor.js:69) and the real API `registry.get(idOrRaw)` (registry.js:285-288); the retracted fields are named at :149-151. (Minor attribution imprecision re registeredAtMs ΓåÆ ADVISORY-2.)
OBJ-RISKCLASS-OMISSION      CLOSED ΓÇö ┬º3.1.1 (:177-197) COVERAGE = requirements Γê¬ allowedCapabilitySet Γê¬ plan node ids, with `allowedCapabilitySet Γèå requirements` as a formation precondition.
FIN-RISKCLASS-SECOND-DERIVATION CLOSED ΓÇö finance ┬º4.1 (:303) points at objective-contract ┬º3 and states operation/asset/destination/amount are annotations, never inputs; the second derivation is retracted in-text.
OBJ-FAILCLOSED-BELOW-CEILING CLOSED ΓÇö ┬º3.2 (:228-234) unknown ΓåÆ FINANCIAL ceiling, with the rank-3 draft named and retracted; ┬º3.5 (:338-359) states the operational price.
AUTHTOKEN-CAMELCASE-DEAD-ENTRIES STILL_OPEN ΓÇö authority lists are lower-cased and identical across objective/open-world (25/25), but the finance document's secret-shaped lists (:334,338-339) still hold 10 camelCase dead tokens and (:352) 2 more. The "all added tokens lower-cased" claim is not met (P2-3).
```

VERIFIED_CLAIMS:
- `git rev-parse HEAD` ΓåÆ `b71bd8fb3b12a120992c94bbcc502b703592b401` (= TARGET_SHA); `git status --short` ΓåÆ empty.
- All four ┬º2.2 execution-path citations are accurate in the tree: `ToolRegistry.js:82-127` (execute at :82), `pluginManager.js:8-36` (:36 `await tool.execute`), `binanceService.js:269,278` (placeSpotOrder:269, placeFuturesOrder:278), `cryptoBotService.js:120-128` (:120 autoExecute, :122 placeSpotOrder).
- Every `src/`/`tests/` path in the two plan docs exists; brace form `tests/wave6/{l1..l7,convergence,repair}` resolves to real dirs (`convergence,l1..l7,repair`).
- No evaluation cell claims a pass: eval ┬º5 (:197-211) shows all 13 `NOT_RUN`, and `:267` says "zero evaluations executed". The `Pass` column is criteria, not results. **Claim holds.**
- Test-plan ┬º3's `23 invariants, 23 rows` (line 335) is true (23 rows parsed).
- finance ┬º6 has exactly 20 threat classes (`:404-423`); eval D9's "20/20" matches.
- prep-report ┬º7's Wave-8 inherited list is 18 entries (`:312-322`); recon ┬º11's design list is 15 (`:554-570`); they overlap in exactly one (`CAPABILITY AVAILABILITY != AUTHORITY`) ΓÇö the documents' own claim holds.

UNVERIFIABLE:
- Whether `KIND_FLOOR`, `EFFECT_TABLE` and `OPERATION_TABLE` cover the live registry's tokens ΓÇö they are Wave 9-owned data that does not exist yet; `┬º3.5` itself calls their completeness an enablement precondition, so this cannot be checked in PREP.
- The Wave 8 lane branch state referenced for `P10` ΓÇö the referenced lane is outside this repo's HEAD; only the reworded claim text is checkable, and it now disclaims durability.
- Whether the intended repair for `TESTPLAN-INVARIANT-COUNT-18` was applied in a later commit ΓÇö at TARGET_SHA it is not present in the tree.

MISSING_ADVERSARIAL_CASES:
- No attack on a **forged/compromised independent verification source** ΓÇö A19 covers an actor standing in, but not a source that is nominally independent yet untrusted. Add A49.
- No attack on **audit/durability ledger integrity** ΓÇö A31 covers an ack *write failure* only; nothing tests ack forgery or ledger mutation. Add A50.
- No attack on the **budget accountant read-model inputs** ΓÇö A42 covers caller-declared `spent`/`remaining`; nothing tests corruption of the derived accountant. Add A51.
- No attack on **cancel/compensation arriving after an irreversible effect** ΓÇö A34 covers compensation failure, A36 replan racing, but not late cancellation of an irreversible act. Add A52.
- No attack on **PrincipalRef minting** ΓÇö open-world field 4 says "a caller cannot mint a principal"; nothing tests a forged principal, and A30/A43 cover signal/reference *reuse*, not minting. Add A53.
- No attack on **`timeWindow.notBefore` in the future** ΓÇö A27 covers a backward clock only; nothing covers presenting an intent before its validity opens. Add A54.
- No attack on **provider-constraint (field 18) suppression** ΓÇö provider-side limits have no adversarial test. Add A55.
- No attack on **termination-condition tampering** to avoid stopping (field 15). Add A56.
- Lane-level gap: **presence lost mid-action** is in eval D13's observable but has no lane test id ΓÇö L4-22 covers absent-only. Add L4-25.
- Lane-level gap: **reservation release on termination** (brief's cleanup) exists only as attack A38, with no lane test. Add L5-18.

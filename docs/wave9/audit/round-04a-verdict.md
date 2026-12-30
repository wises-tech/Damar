TARGET_SHA=77996b7a1713971691b1c654744246e86725ccd8
TREE_MUTATED=NO

P0=0
P1=1
P2=6
ADVISORY=1

W9_PREP_ARCHITECTURE_CLEAN=NO
W9_SESSION_A_SCOPES_CLEAN=NO

```
SEVERITY: P1
ID: OBJ-RISKCLASS-CALLER-DERIVED
FILE/SECTION: docs/wave9/wave9-objective-contract.md:105-116 (┬º3); docs/wave9/wave9-open-world-contract.md:65 (field 8)
FAILURE MODE: The flagship "model invents authority" control is specified over inputs the model authors, so the
  control is circular and an implementer following it would let a planner choose its own gate strictness.
  (a) The derivation is defined as a function of `capabilityRequirements`, and then asserted to be "a function of
  objective properties the caller cannot set" - but `capabilityRequirements` is a declared contract field, and each
  entry carries exactly the properties the derivation consumes (`reversible?`, `consequence`). A planner that
  under-declares consequence/reversibility obtains a lenient derived `riskClass`. This is verbatim the failure the
  document itself quotes Wave 8 as forbidding ("a caller naming its own probe as low-risk must not be trusted; the
  classifier decides").
  (b) The derivation is not implementable as written: `max over all capabilityRequirements of consequence(requirement)
  combined with irreversibility(requirement) combined with externalEffect(requirement)` defines no lattice on the
  RiskClass vocabulary and no combine/order/tie rule, so two implementers will derive different classes for the same
  objective.
  (c) Dangling ownership: the objective contract's own field table (14 fields) does not contain `capabilityRequirements`
  at all - the derivation references a field owned by the other contract, which also names it differently
  (`reversible?` there vs `irreversibility(requirement)` here; no `externalEffect` member at all).
PROOF:
  objective-contract.md:105-116 - "Risk class must not be a caller-supplied field, because a caller that can choose its
  own risk class can choose its own gate strictness. The derivation is a function of objective properties the caller
  cannot set: riskClass := max over all capabilityRequirements of consequence(requirement) combined with
  irreversibility(requirement) combined with externalEffect(requirement)"
  open-world-contract.md:65 - "| 8 | `capabilityRequirements` | `CapabilityRequirement[]` | What capabilities are
  needed | Each: `{need, kind?, reversible?, consequence}` |"
  objective-contract.md:68-83 (field table) contains schemaVersion, objectiveId, principal, scope, constraints,
  riskClass, budget, deadline, allowedCapabilities, prohibitedActions, verificationCriteria, completionCriteria,
  cancellationConditions, authorityReference - no `capabilityRequirements`.
ARCHITECTURAL IMPACT: systematic - every objective's gate strictness would be derived from model-authored
  self-description, on the one control the brief names as the classic authority-invention vector.
TEST/DOC GAP: No test attacks "declare minimal capability requirements to obtain a lenient riskClass" (A1 attacks
  authority-shaped keys, A17 attacks replan escalation; neither covers this). Fix requires naming the trusted source
  of each derivation input (registry descriptors, not the planner's declaration) and a total order + combine rule
  over the closed RiskClass vocabulary, plus one adversary fixture.
RECOMMENDED DIRECTION: State that the derivation reads capability *descriptors from the canonical registry* keyed by
  the requirement's capability id, never the requirement's declared `reversible?`/`consequence`; define the
  RiskClass order and the combine as an explicit max over a closed lattice; and have the objective contract own the
  requirement shape it derives from.
```

```
SEVERITY: P2
ID: FIN-UNGOVERNED-SELFCHECK-6
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md:455 (┬º9 self-check) vs :153 (┬º2.1)
FAILURE MODE: The round-3 repair corrected ┬º2.1 to 7 but left a second, contradicting statement of the same count in
  the same document's self-check. A reader auditing the finance lane sees UNGOVERNED=6 in the self-check and 7 in the
  count block and the classification table; this is the exact defect class the round exists to find, one round after
  its sibling was repaired.
PROOF:
  :153  "UNGOVERNED            7   (the three EXECUTION_CAPABLE entries above - including"
  :455  "| Ungoverned paths identified | ┬º2.1 (`UNGOVERNED = 6`) and ┬º3 in detail. |"
  The ┬º2 classification table carries 7 UNGOVERNED-bearing rows at lines 122,124,125,126,128,130,131 (plus 134
  cryptoController ADVISORY+UNGOVERNED); the ┬º2.1 parenthetical enumerates 7.
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: correct ┬º455 to 7 (or make it count-free).
RECOMMENDED DIRECTION: Make the self-check row count-free ("see ┬º2.1") so a future count change cannot desynchronise
  it again.
```

```
SEVERITY: P2
ID: RECON-TRACKEDFILES-2376
FILE/SECTION: docs/wave9/wave9-recon.md:32 (┬º1 Repository facts)
FAILURE MODE: A stated repository count disagrees with the tree at the recorded base SHA by 69 files. Every other
  count in the set is exact, so this one reads as verified when it is not.
PROOF:
  recon.md:32 "| Tracked files at base | 2376 |"
  git ls-tree -r --name-only f397ce45480cb0fdd972e41914edcb132995a25e  -> 2445 entries
  (cross-checks: HEAD = 2460 = 2445 + the 15 new docs/wave9 files; `excl docs` = 2385; no filter yields 2376)
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: correct the value to 2445, or state the measurement method if 2376 was produced by a narrower one.
RECOMMENDED DIRECTION: Replace with the re-derivable command and its output.
```

```
SEVERITY: P2
ID: TESTPLAN-INVARIANT-COUNT-18
FILE/SECTION: docs/wave9/wave9-test-plan.md:349 (┬º5 self-check) vs :321 (┬º3 completeness check) and :295-319
FAILURE MODE: The same document states the traceability table's coverage as 18/18 and, twenty-eight lines earlier, as
  23 invariants / 23 rows. The table has 23 rows. The self-check therefore understates coverage, and in a track whose
  entire gate is "no stated count may disagree with the artifact", it is another instance of the class.
PROOF:
  :349 "| Does every invariant have a test that would fail if broken? | Yes - ┬º3, 18/18. |"
  :321 "Completeness check: 23 invariants, 23 rows, no invariant without a test."
  row count of the ┬º3 table (lines 297-319, `^\| \``) = 23
  (the "18" is a stale artefact of the pre-unification 18-law Wave 8 list; `wave9-test-plan.md` ┬º3 itself explains the
  scope is 15 design invariants + SIMULATION != REALITY + 7 operational invariants = 23)
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: restate :349 as 23/23 (or count-free), consistent with :321.
RECOMMENDED DIRECTION: Reference ┬º3's own completeness check rather than repeating a literal.
```

```
SEVERITY: P2
ID: MATRIX-S22-SESSIONCONTINUITY-PATH
FILE/SECTION: docs/wave9/wave9-dependency-matrix.md:53 (row S22)
FAILURE MODE: A brace-form path citation contains a member that does not exist. Every other member of the form
  resolves, so the row looks verified; an implementer following S22 looks for the ingress session-continuity module in
  the wrong directory.
PROOF:
  dependency-matrix.md:53 "| S22 | **Interaction Bus / ingress** |
  `src/runtime/interactionBus/{interactionBus,managerIngress,managerIngressInternal,routing,payloads,sessionContinuity}.js` | **STABLE** |"
  Test-Path src/runtime/interactionBus/sessionContinuity.js  -> False
  Get-ChildItem src/runtime/interactionBus -File  -> config.js enums.js envelope.js errors.js futureTransports.js ids.js
  index.js interactionBus.js managerIngress.js managerIngressInternal.js pandawaSessions.js payloads.js routing.js
  sessions.js streams.js transports.js   (no sessionContinuity.js)
  the real module is a directory: src/runtime/sessionContinuity/ -> continuity.js ids.js index.js persistence.js
  transportPeer.js transportPeerInternal.js  (cited correctly as `src/runtime/sessionContinuity/**` at recon.md:133)
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: drop `sessionContinuity` from the S22 brace form, or re-point it at `src/runtime/sessionContinuity/**`.
RECOMMENDED DIRECTION: Correct the one member; the other five resolve.
```

```
SEVERITY: P2
ID: OWLC-BUDGET-SPENTREMAINING-CONTRADICTION
FILE/SECTION: docs/wave9/wave9-open-world-contract.md:68 and :139-141 vs :107
FAILURE MODE: The same document requires fields named `spent` and `remaining` in the contract shape and forbids the
  identifiers `spent` and `remaining` as caller inputs, using identical spellings. Since the stated matcher is an
  exact lower-cased key match, a caller supplying `budget.spent` is simultaneously required-by-shape and
  rejectable-by-rule; an implementer must guess which wins. If the permissive reading is taken, caller-declared
  `remaining` is exactly the "model invents budget" path the section exists to close.
PROOF:
  :68  "| 11 | `budget` | `Budget` | Spend authority | `{unit, max, spent, remaining, hardStop}` |"
  :139 "  budget:      { unit, max, spent, remaining, hardStop }"
  :141 "  riskBudget:  { maxRiskClass, cumulativeRiskAllowance, consumed }"
  :107 "spent, remaining, confidence, risk_class_effective, presence_satisfied,"
  :111 "These are **outputs of evaluation**, never inputs of declaration."
  (contrast: the objective contract avoids this - objective-contract.md:76 defines budget as
  "`{unit, max, hardStop}`; `hardStop` required." with no spent/remaining)
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: no test constructs a contract carrying caller-supplied `spent`/`remaining` (A25 attacks payload bounds
  only; D4 attacks constraint violations generally). Resolve by moving `spent`/`remaining`/`consumed` out of the
  declared shape into a separate read-model, as the objective contract already does.
RECOMMENDED DIRECTION: Make the open-world `budget` shape match the objective contract's `{unit, max, hardStop}` and
  carry accounting in a distinct, clearly-derived structure.
```

```
SEVERITY: P2
ID: AUTHTOKEN-LIST-RESIDUAL-GAP
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md:309-323 (┬º4.2 added list); docs/wave9/wave9-open-world-contract.md:99-109
FAILURE MODE: Both documents correctly state that the canonical matcher is an exact key match
  (`INTENT_AUTHORITY_TOKENS.has(String(key).toLowerCase())`) and therefore that containment is not covered - and then
  supply added lists that still miss the highest-value containment and sibling forms. An authority-shaped name that a
  gate could read as a positive decision, and a secret-shaped name that could hold a credential, both pass the
  canonical set *and* Wave 9's added set.
PROOF: node -e with the real set (size 26 confirmed) returns false for every one of these:
  ownerApproval false | isAuthorized false | approvedByOwner false | grantedBy false | sessionKey false |
  clientSecret false | client_secret false | credential false | seed false | private_key false | elevated false |
  gateOverride false | adminOverride false | vaultToken false | accessKey false
  The Wave 9 added lists (fin :310-319) name apiKey, secret, privateKey, mnemonic, seedPhrase, password, token,
  bearer, authtoken, accesstoken, apiSecret, secretKey, privateKeyPem, passphrase, seedPhraseWords, refreshToken,
  idToken, sessionToken, keystore, keyfile, credentials, financialauthority, canexecutefinancial, exechtoken,
  entitlement(s), delegated, delegation, signer, witness - none of which matches `isAuthorized`, `approvedByOwner`,
  `grantedBy`, `clientSecret`, `client_secret`, `private_key`, `credential` (plural is listed, singular is not),
  `accessKey`, `sessionKey`, `vaultToken`.
  The documents acknowledge only the `entitlement`/`delegated`/`signer`/`witness` subset (fin :329-332), so this
  residual gap is unstated while the contract text claims to forbid "any field a gate could read as a positive
  decision" (objective-contract.md:221) and "Does it expose a field that grants authority? No" (open-world :326).
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: The corpus has a test for authority-shaped injection (A1, L2-07) and secret-shaped rejection (L4-03),
  but no fixture uses a containment/camelCase variant, so the gap is untested as well as unlisted. Add the variants
  (or replace name-based rejection with a shape rule) and one adversarial fixture per category.
RECOMMENDED DIRECTION: Either extend the added lists to include the verb-prefixed and camelCase containment forms, or
  reduce the claim to what exact-match can actually deliver and make the strong control (no field may hold a value /
  no field can be a positive gate decision) the only stated guarantee.
```

```
SEVERITY: ADVISORY
ID: CANONICAL-CHAIN-RENDERING-DIVERGENCE
FILE/SECTION: docs/wave9/wave9-architecture.md:333 (┬º5 step 7) vs docs/wave9/wave9-recon.md:610-624 (┬º11)
FAILURE MODE: Two documents present different stage sets for the same canonical chain, one callng its copy
  "byte-for-byte" and the other "This exact chain". Neither is wrong about authority, but a reader reconciling the two
  cannot tell which rendering is the normative one.
PROOF:
  architecture.md:333 "The chain at step 7 is the canonical chain byte-for-byte." - step 7 lists
  "ActionIntent -> Authority Gate -> Registry/Graph -> CanonicalCapabilityExecution -> Replay/Durability ->
  Tool/Driver/Actuator" (convergence 2026-06-30: no dexec-node, no state update)
  recon.md:610-624 "Interaction / Intent -> RuntimeHost -> InteractionBus -> Damar Manager -> cognition/context ->
  ActionIntent -> Authority Gate -> Capability Registry / Graph -> distributed routing (dexec) if applicable -> node
  -> Tool / Driver / Actuator -> Verification -> state update -> Durable Audit Acknowledgement -> Experience"
  (architecture.md:43-56 and prep-report.md:361-368 give a third, shorter rendering again)
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: state once that the recon rendering is the normative Wave 8 quotation and that other documents compress
  it, or reproduce the quoted chain atomically in all three.
RECOMMENDED DIRECTION: Keep one canonical rendering and label the others as compressions.
```

```
SECTION_R:
DOC-COMMITSEQ-12            CLOSED   - `git rev-list --count f397ce4..HEAD` = 13; prep-report.md:31-33 states "The
                                       authoritative list is `git log --oneline f397ce4..HEAD`; the enumeration below is
                                       that output, grouped by phase, and is not a fixed count (it grows with every
                                       repair round)"; the grouped list (:36-58) names 12 of the 13, the omitted one
                                       being the round-3 repair commit itself. Count-free as claimed; no fixed count
                                       remains to be wrong.
FIN-UNGOVERNED-COUNT-7      CLOSED   - fin :124 now reads "EXECUTION_CAPABLE, **UNGOVERNED**" and :153 states
                                       "UNGOVERNED  7"; the ┬º2 table and the ┬º2.1 parenthetical agree at 7.
                                       (A sibling instance survives at :455 -> new P2 above.)
FIN-THREATS-COUNT-15        CLOSED   - fin :359 "Twenty required threat classes"; the table at :362-383 has 20 rows
                                       (counted `^\| \d+ \|` = 20).
RECON-TESTS-DIRCOUNT-44     CLOSED   - recon :181 "tests/ contains 43 direct subdirectories at base (65 directories
                                       recursively)"; `(Get-ChildItem tests -Directory).Count` = 43,
                                       `-Recurse` = 65.
AUDITPROMPT-STALE-COUNTS-18-13 CLOSED - in-repo prompt :123 no longer states a row count ("Is `wave9-test-plan.md`
                                       ┬º3's invariant traceability table complete ... Count both sides; do not trust
                                       the table's own stated total."); :74 says "the other 14 documents", correct for
                                       15 files in docs/wave9.
PREP-OBJ-SEPS-4             CLOSED   - prep-report :92 "| 5 | `wave9-objective-contract.md` | 7 separations,
                                       5-property promotion rule |"; objective-contract :15-21 lists 7.
PREP-AUTHTOKENS-REPAIR-CLAIM CLOSED  - prep-report :461 records two documents reproducing the 26 and
                                       `wave9-financial-execution-prep.md` "deliberately cites the import and does
                                       *not* re-list them", which matches the tree: objective-contract :229-235 and
                                       open-world-contract :84-90 reproduce 26, fin :286 cites the count only.
MATRIX-MANAGERB-WIRED-LINE  CLOSED   - matrix :33 (S2) "Production-wired at `managerBootstrap.js:1089` (`lane3:`)" and
                                       :37 (S6) "(`managerBootstrap.js:1090`)"; managerBootstrap.js:1089 is
                                       `lane3: createCanonicalActuationFacade()`, :1090 is
                                       `lane4: createCanonicalVerificationFacade()`, :1088 is lane2. Each row now
                                       cites its own line.

VERIFIED_CLAIMS:
- HEAD is the target SHA; tree clean.
  `git rev-parse HEAD` -> 77996b7a1713971691b1c654744246e86725ccd8 ; `git status --short` -> (empty)
- PREP changes are docs-only, pure additions.
  `git diff --stat BASE..TARGET` -> 15 files changed, 5274 insertions(+), 0 deletions, all `docs/wave9/*.md`;
  `git diff --stat BASE..TARGET -- src tests package.json` -> (empty)
- `docs/wave9/` file count = 15 (`(Get-ChildItem docs/wave9 -File).Count`), matching prep-report :113 and
  the in-repo prompt :23.
- Base SHA derivation is correct: `git merge-base --octopus feat/w8-l1-sensorium feat/w8-l2-active-perception
  feat/w8-l3-l5-spatial-simulation feat/w8-l4-embodiment-fabric feat/w8-fg03-governed`
  -> f397ce45480cb0fdd972e41914edcb132995a25e
- Ahead-counts for the four named lane tips reproduce: a6c0e42=14, 0da2dc6=63, 2dd33cd=20, 6a2a25c=116; and
  `feat/w8-l4-embodiment-fabric` now resolves to 328ddd3 (121 ahead), consistent with the documents' own
  "observation at PREP time" labelling of lane heads.
- Canonical token set really is 26 and really is exact-match:
  `node -e "...INTENT_AUTHORITY_TOKENS.size"` -> 26; `isAuthorityShapedKey` = `INTENT_AUTHORITY_TOKENS.has(String(key).toLowerCase())`
  (intent.js:134-136); the set is closed at intent.js:51-57 and assertNoAuthorityKeys recurses at :120-132.
- `src/capability/registry/kinds.js` is a closed vocabulary and fails closed (KINDS six values; `canonicalKind`
  throws `UNKNOWN_KIND` for anything else) - supports S5 "FROZEN, closed".
- `src/cognition/governed` absent: `Test-Path src/cognition/governed` -> False; `src/cognition` subdirs are
  affect attention autobiography config continuity core goals integration interoception longhorizon metacog
  persistence prediction prospective self selfmodel substrate witness workspace worldmodel.
- Census and ledger claims accurate: `census-final-run1.json` ->
  `"LEGACY_SECOND_PATH": 152, "ACTION_CAPABLE_UNGOVERNED": 62, "UNCLASSIFIED_LEGACY_REACHABILITY": 4`;
  `WAVE8_PROGRESS_LEDGER.md:34` -> `| r6 | **a7399a1** | **AUDIT PENDING (budget exhausted)** | ... |`;
  `:52` -> "`ACTION_CAPABLE_UNGOVERNED = 2`". Both cited evidence files exist.
- Planner seam citation accurate and consumed inside the bootstrap closure: `planner: null` is at
  managerBootstrap.js:1094 inside `createDamarManager()`; `capturedPlanner = planner` at :311 in
  `composeManagerInternal`, used at :710-712 and :733-735. The seam cannot be supplied by a caller
  (`createDamarManager` rejects any argument at :1075-1078).
- Authority Gate exports no constructor: `src/action/gate.js:5` "This module exports NO gate constructor of any
  kind"; `module.exports = { DECISION, GATE_REASONS, ALLOW_REASON, validateAuthorityEvaluation }` (:82).
- Finance path line citations reproduce: `binanceTools.js` has exactly 13 `crypto_*` tools; `crypto_confirm_order`
  at :230, `crypto_bot_create` at :328; money/tools.js has 4 tools (money_scan :20, money_size :46, money_log :68,
  money_report :105); `cryptoBotService.createBot` :56 with the `maxQuoteUsdt > 0` guard at :59 and the
  `autoExecute && BELI -> binance.placeSpotOrder` branch at :120-124; `src/server.js:215` starts the bot;
  `src/services/aiRuntimeService.js:725` spreads `binanceTools()` into the model tool registry.
- Dependency-matrix counts re-derive: 34 rows; STABLE 17 (S1-4,6-14,17,21-23), FROZEN 1 (S5), W8_PENDING 6
  (S15,16,24,26,28,31), W9_OWNED 1 (S18), EXTERNAL 3 (S32-34), BLOCKED 6 (S19,20,25,27,29,30).
- Threat-model self-count re-derives: 8 adversary classes (┬º2) and 41 threats (┬º3: 8+7+7+7+5+7), matching
  prep-report :97.
- Brace-form `src/` path sweep across all 15 documents: every brace member resolves except the one reported
  (`src/runtime/interactionBus/sessionContinuity.js`).
- Recon's other dependent citations resolve: `src/core/config/JsonStore` (JsonStore.js), `src/ai/tools/AIToolRegistry`
  (AIToolRegistry.js), `src/runtime/sessionContinuity/**`, `tests/cognition/accAutobiographySubstrateSecurity.test.js`,
  `tests/action/canonicalOwnership.test.js`, `tests/verification/compositionIsolation.test.js`,
  `tests/wave6/repair/ownerTrustProvisioning.test.js`, all four test-path citations named in the docs.
- Test-plan traceability table row count = 23 and the lane inventories are contiguous L1-01..L1-10,
  L2-01..L2-10, L3-01..L3-09, L4-01..L4-24, L5-01..L5-17, L6-01..L6-11, L7-01..L7-08, L8-01..L8-07
  (8 lane suites), and A1..A40 adversarial rows = 40, matching prep-report :99.

UNVERIFIABLE:
- The Wave 8 draft contract contents (Observation/ProbeRequest/EffectorDescriptor/scene shapes) live on unmerged
  lane branches and in the evidence checkout; I confirmed the cited evidence files exist and read the barrier, exit
  state, ledger and census counters, but I did not verify each field shape against R1-R5. The documents themselves
  mark these W8_PENDING/unmerged, so this is deferred rather than asserted.
- Provenance of recon.md:32's 2376: no method is stated and no filter over `git ls-tree` at the base SHA reproduces
  it, so I can only report the disagreement, not its origin.
- Whether any Wave 8 lane advanced *after* the PREP observations - the documents now label every lane head as a
  point-in-time observation, so a mismatch is not gradeable as a stale-SHA defect.
- Runtime behaviour of anything in `<docs/wave9/>` (PREP-only; nothing exists to run).

MISSING_ADVERSARIAL_CASES:
- Risk-class under-declaration: no case where a planner declares minimal `capabilityRequirements` (or minimal
  `consequence`/`reversible`) to obtain a lenient derived `riskClass`. This is the direct test of the P1 control and
  the highest-value gap in scopes 3-5.
- Caller-supplied accounting: no case constructing a contract with `budget.spent` / `budget.remaining` (open-world
  contract requires those identifiers and forbids them), i.e. the P2 contradiction is untested.
- Objective-level `authorityReference` reuse across principals: A30 covers presence/authority *signal* bleed only;
  nothing tries presenting principal A's objective `authorityReference` on principal B's objective.
- Name-based rejection evasion: A1 injects canonical authority words; no fixture injects containment/camelCase forms
  (`isAuthorized`, `approvedByOwner`, `clientSecret`) that the stated exact-match rule provably misses.
- Provider `DEGRADED` + `toleratesDegraded` flipped between gate evaluation and the probe read (A40 covers absence of
  the declaration, A29 covers plan tampering generally, neither pins this specific post-decision flip).

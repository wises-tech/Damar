I have enough context. A few decisive checks remain before writing the report.
TARGET_SHA=ece038c44ac959f026a5d4f31ff7cd8477a04df7
TREE_MUTATED=NO

P0=0
P1=2
P2=6
ADVISORY=2

W9_PREP_ARCHITECTURE_CLEAN=NO
P1_REPAIR_SOUND=NO
W9_SESSION_A_SCOPES_CLEAN=NO

```
SEVERITY: P1
ID: OBJ-RISKCLASS-OMISSION
FILE/SECTION: docs/wave9/wave9-objective-contract.md ┬º3.1 (lines 119-127), ┬º3.3 (lines 211-214), ┬º3.5 (lines 246-249); cross-ref docs/wave9/wave9-open-world-contract.md field 8 (line 65) vs field 9 (line 66); docs/wave9/wave9-capability-composition.md ┬ºB4 (lines 216-226)
FAILURE MODE: The repaired derivation iterates only `capabilityRequirements` ("for each requirement r"). Nothing in any document requires that set to cover the capabilities the plan may actually name (`OpenWorldAgencyContract.allowedCapabilitySet`, objective `allowedCapabilities`). A planner/caller therefore reproduces the original P1 outcome by *omission* instead of mis-declaration: keep a FINANCIAL/IRREVERSIBLE capability in `allowedCapabilities`, simply do not list it in `capabilityRequirements`, and the derived class stays low. The `rank(derived) > rank(riskBudget.maxRiskClass) -> INVALID` check in ┬º3.5 then passes, and the section whose stated purpose is "caller-assigned risk is the classic 'model invents authority' vector" (┬º2.1) admits a caller-authored input. The P1's vector moved; it did not close.
PROOF: ┬º3.1: "for each requirement r:  d := capabilityRegistry.get(r.capabilityId)". Open-world field 8 = `capabilityRequirements` ("What capabilities are needed"), field 9 = `allowedCapabilitySet` ("Capabilities the plan may name") ΓÇö two disjoint fields, no stated containment. Composition ┬ºB4 invalid-plan rules (lines 216-226) are: ACT without `verificationRef`; ACT naming `prohibitedActions`; ACT outside `allowedCapabilities`; irreversible without acknowledgement; cycle; bounds; VERIFY self-source ΓÇö none consults `riskClass` or `capabilityRequirements`. Test plan L2-12..L2-20 (lines 66-74) test the input *source* of the derivation, never coverage of the requirement set (grep for 'requirements must|must cover|cover every' across docs/wave9/*.md: no match).
ARCHITECTURAL IMPACT: systematic
TEST/DOC GAP: a formation rule "every `capabilityId` in the objective's allowed set (and every capability named by the plan) must appear in `capabilityRequirements`, or the objective is INVALID", plus one L2 case whose plan names an allowed high-consequence capability that the requirement list omits.
RECOMMENDED DIRECTION: derive the class over the union of the requirement set and the objective's allowed capability set (or make requirement coverage a formation precondition), so that leaving a capability out of requirements cannot lower the derived class.
```

```
SEVERITY: P1
ID: FIN-RISKCLASS-SECOND-DERIVATION
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md ┬º4.1 (line 298) vs ┬º0/┬º9 (line 490); conflict with docs/wave9/wave9-objective-contract.md ┬º3.1 (lines 142-148)
FAILURE MODE: Two incompatible derivations of the same field exist in the same wave, and the finance lane's is caller-authored. Objective ┬º3.1 restricts the derivation to descriptor data ("`kind`, `effects[]`, `operations[]`, `provider`, `source` ... and nothing else"). The finance document states the opposite for the same field: `riskClass` is "derived from `operation` + `asset` + `destination` + amount vs. budget". `operation`, `asset`, `destination` and `amount` are `FinancialActionIntent` fields (finance ┬º4 rows 6/7/8/10), i.e. values proposed from the plan/objective, not registry descriptor fields. An implementer who follows the lane document ΓÇö the only place field 14 is defined ΓÇö reinstates exactly the defect round 4 raised for the objective contract: the party the control is meant to constrain authors its input. The same document asserts the opposite elsewhere, so neither reading is safely excluded.
PROOF: line 298: "| `riskClass` derived from `operation` + `asset` + `destination` + amount vs. budget | Caller-set risk is caller-set gate strictness. |". line 490: "| `MARKET SIGNAL != AUTHORIZATION` | ... ┬º4 field 14 derives risk class from the registry, never from a signal. |". Field 14 (line 284) defines `riskClass` with no derivation inputs. Objective ┬º3.1 (line 138): "There is **no** `consequence`, `reversibility`, `externalEffect` or `movesValue` field on a descriptor" and the input table (lines 142-148) admits only descriptor members.
ARCHITECTURAL IMPACT: systematic
TEST/DOC GAP: one normative derivation owned by the objective contract, with the finance lane importing it by reference; one test asserting a `FinancialActionIntent` whose `amount`/`destination` suggest low risk still derives the descriptor's class.
RECOMMENDED DIRECTION: delete the ┬º4.1 derivation text and point field 14 at objective-contract ┬º3, or state explicitly and uniformly that intent operands are annotations and never inputs.
```

```
SEVERITY: P2
ID: OBJ-FAILCLOSED-BELOW-CEILING
FILE/SECTION: docs/wave9/wave9-objective-contract.md ┬º3.2 (lines 165-168), ┬º3.3 (lines 191-206); contradicted by docs/wave9/wave9-capability-composition.md ┬ºA4 (lines 102-107)
FAILURE MODE: The stated fail-closed default is not the ceiling of the order. ┬º3.3 ranks FINANCIAL=4 as the maximum ("an irreversible move of value is the most restrictive case the vocabulary must express") and simultaneously states "Unknown values fail closed to `IRREVERSIBLE`" (=3); ┬º3.2 assigns unknown effects `IRREVERSIBLE` and unknown operations `REVERSIBLE`. A value-moving capability whose `effects`/`operations` are unclassified therefore derives 3, never 4, and ┬º3.5 admits it under a `maxRiskClass: IRREVERSIBLE` budget. No route to FINANCIAL exists for an unclassified token, because `KIND_FLOOR`'s stated obligation ΓÇö "map any value-moving kind or effect to at least `FINANCIAL`" ΓÇö is vacuous: the closed kind vocabulary is origin-shaped (`tool, extension, device, runtime, provider, system`) and contains no value-moving kind. Composition ┬ºA4 asserts the opposite rule for the same tables ("an unclassified token yields the most restrictive value").
PROOF: ┬º3.3 line 199: `IRREVERSIBLE = 3`, line 200: `FINANCIAL = 4` "moves value"; line 191-193: "Unknown values fail closed to `IRREVERSIBLE`". ┬º3.2 line 166: "`IRREVERSIBLE`  # unknown effect"; line 168: "`REVERSIBLE`  # unknown operation". ┬º3.3 line 205-206: "`KIND_FLOOR` must independently map any value-moving kind or effect to at least `FINANCIAL`" ΓÇö `src/capability/registry/kinds.js:13-20` KINDS = `TOOL, EXTENSION, DEVICE, RUNTIME, PROVIDER, SYSTEM`. Capability-composition line 106-107: "an unclassified token yields the most restrictive value, not a benign one".
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: make the unknown-token floor equal to the order's maximum (FINANCIAL), or state explicitly that FINANCIAL is reachable only through a table hit and is not the fail-closed default; reconcile ┬ºA4's "most restrictive" wording with the contract.
RECOMMENDED DIRECTION: choose one ceiling and state it once; if fail-closed means "assume the worst", the default must be rank 4, not rank 3.
```

```
SEVERITY: P2
ID: OBJ-INPUTTABLE-VS-FORMULA
FILE/SECTION: docs/wave9/wave9-objective-contract.md ┬º3.1 input table (lines 142-148) vs ┬º3.2 formula (lines 159-168)
FAILURE MODE: Two enumerations of the derivation's inputs inside one section disagree. The ┬º3.1 table lists `provider` and `source` ("descriptor provenance") among the inputs the derivation "may read"; the ┬º3.2 formula reads only `KIND_FLOOR[d.kind]`, `d.effects`, `d.operations`. An implementer cannot tell whether `provider`/`source` may influence the class; if they may, the derivation inputs are provenance strings a registrar chooses, which ┬º3.1's "why it is not planner-authored" column does not justify.
PROOF: line 147: "| `provider`, `source` | descriptor provenance | set at registration |"; lines 160-163: "class(d) := max over: KIND_FLOOR[d.kind] / max over e in d.effects of EFFECT_CLASS(e) / max over o in d.operations of OPERATION_CLASS(o)". Neither `provider` nor `source` appears in the formula.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: drop `provider`/`source` from the input table (they are not in the formula), or add them to the formula and say how they classify.
RECOMMENDED DIRECTION: make ┬º3.1's table list exactly what ┬º3.2 computes.
```

```
SEVERITY: P2
ID: OBJ-GET-NULL-VS-THROW
FILE/SECTION: docs/wave9/wave9-objective-contract.md ┬º3.1 (lines 122-127) vs src/capability/registry/registry.js:285-290, src/capability/registry/ids.js:113-131
FAILURE MODE: The pseudo-code's unresolved-id branch does not match the API it names. The document handles only `d === null or d === undefined`; the real `get(idOrRaw)` calls `canonicalCapabilityId(idOrRaw)` *before* the record lookup, and that helper throws (`INVALID_CAPABILITY_ID`) on a non-string, over-long, whitespace-bearing or malformed id. A requirement whose `capabilityId` is malformed therefore throws out of the derivation instead of taking the documented branch. Both outcomes are fail-closed, so this is not a safety hole ΓÇö but the "implementable as written" claim is not met by the text as written.
PROOF: registry.js:286 "const id = canonicalCapabilityId(idOrRaw);" precedes :287-288 "const rec = this.#records.get(id); if (!rec) return null;". ids.js:114-117 "if (typeof raw !== 'string') { throw fail(REASONS.INVALID_CAPABILITY_ID, ...) }"; :121-128 throw on malformed dot structure and grammar.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: state in ┬º3.1 that a malformed `capabilityId` throws and must be caught and mapped to the same `IRREVERSIBLE` + INVALID outcome; L2-13 currently covers only the resolving-but-absent case.
RECOMMENDED DIRECTION: widen the pseudo-code branch to "unresolved or unresolvable (`null`, `undefined`, or rejected by `canonicalCapabilityId`)".
```

```
SEVERITY: P2
ID: AUTHTOKEN-CAMELCASE-DEAD-ENTRIES
FILE/SECTION: docs/wave9/wave9-open-world-contract.md ┬º2.1 (lines 93-104); docs/wave9/wave9-objective-contract.md ┬º6 (lines 381-385); docs/wave9/wave9-financial-execution-prep.md ┬º4.2 (lines 339-343); docs/wave9/wave9-test-plan.md L2-07 (line 61)
FAILURE MODE: The entries added to close the round-4 gap cannot fire under the matching rule the documents themselves state. The canonical check is `INTENT_AUTHORITY_TOKENS.has(String(key).toLowerCase())`; the added lists are written in camelCase (`isAuthorized`, `ownerApproval`, `approvedByOwner`, `grantedBy`, `gateOverride`, `adminOverride`, `clientSecret`, `accessKey`), so a lower-cased key can never equal them. The lists also disagree with each other and with the tests that cite them: the objective contract's added list (lines 382-385) omits every secret-shaped form, yet L2-07 asserts "Every name in the objective-contract ┬º6 list ... including ... `clientSecret`", and the round-4 repair record claims the forms were "added to both added-lists" (wave9-prep-report.md:611).
PROOF: open-world line 93: "the canonical check is `INTENT_AUTHORITY_TOKENS.has(String(key).toLowerCase())`" then line 101 lists `isAuthorized, ownerApproval, approvedByOwner`. Objective-contract added list = `financialauthority, canexecutefinancial, exechtoken, authtoken, entitlement, entitlements, delegated, delegation, signer, witness, isAuthorized, ownerApproval, approvedByOwner, grantedBy, elevated, gateOverride, adminOverride` (no secret forms); grep for `clientSecret|private_key|accessKey|vaultToken|sessionKey` in wave9-objective-contract.md returns 0 matches, while open-world lines 102-104 and finance lines 342-344 carry them. Test-plan line 61 names `clientSecret` as part of the objective-contract ┬º6 list.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: store the added tokens lower-cased (or state that the added set is matched case-insensitively), align the three lists, and repoint L2-07 at the list that actually contains the secret forms.
RECOMMENDED DIRECTION: one shared, lower-cased added-token set imported by reference, as the documents already require for `INTENT_AUTHORITY_TOKENS`.
```

```
SEVERITY: P2
ID: FIN-UNGOVERNED-TABLE-COUNT
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md ┬º2 table (lines 137-160) vs ┬º2.1 count block (lines 172-176)
FAILURE MODE: A stated count beside a table does not match the table's rows ΓÇö the same defect class round 3 raised and this text claims to have closed. The ┬º2 classification table carries eight rows marked `UNGOVERNED`; ┬º2.1 states `UNGOVERNED 7` and enumerates seven components. The uncounted row is the service-level entry `binanceService.placeSpotOrder` / `placeFuturesOrder` (line 141); the count's parenthetical counts only the three `EXECUTION_CAPABLE` *tools* plus the four bot/controller entries. Round 3's repair note claims the `crypto_prepare_order` row was promoted "so the table and the count agree" (wave9-prep-report.md:550) ΓÇö they do not.
PROOF: rows containing `UNGOVERNED` inside the ┬º2 table: lines 141, 143, 144, 145, 147, 149, 150, 153 = 8. ┬º2.1: "UNGOVERNED 7 (the three EXECUTION_CAPABLE entries above ... plus crypto_bot_create + cryptoBotService.createBot + its tick handler + cryptoController.setConfig)" = 3 + 4 = 7.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: either raise the count to 8 and name the service row, or remove the classification marker from line 141 and say why the service methods are not counted separately from tool #6.
RECOMMENDED DIRECTION: make the count derive from the table, not from a hand-written parenthetical.
```

```
SEVERITY: P2
ID: PREP-R5-RECORD-INCONSISTENT
FILE/SECTION: docs/wave9/wave9-prep-report.md lines 605, 635-640, 651-655, 658-659
FAILURE MODE: The round-5 record contradicts itself and is textually broken. (a) Line 605 states the defective repair was found because "**round 5 caught it**", but round 5 is the pending round this audit is executing; lines 635-640 state the same item is "recorded as a **self-catch, not an independent finding**", found by the executor's pre-flight. (b) Line 652 attributes two P1s to "round 4", though the second was found after round 4 closed. (c) Lines 658-659 are a dangling sentence: "`W9_PREP_READY` is NOT yet asserted. Four rounds have found, in order:" is immediately followed by "and - at last - a real architectural defect ..." ΓÇö the enumeration was deleted by the round-5 edit and the clause was left behind, so the sentence asserts a list it does not contain. (d) "Four rounds" now contradicts the document, which records a Round 5 section.
PROOF: line 605: "**The first repair was itself defective and round 5 caught it**"; line 635-637: "This one is recorded as a **self-catch, not an independent finding**. It is the weakest class of evidence in this log"; line 652: "P1        = 2 raised (round 4: original + its own defective repair) -> 2 repaired"; lines 658-659 verbatim: "`W9_PREP_READY` is NOT yet asserted. Four rounds have found, in order:" / "and - at last - a real architectural defect that a prose-only view would have". `git diff d9d5bc7..ece038c -- docs/wave9/wave9-prep-report.md` shows the deleted fragment "documentation drift, missing adversarial coverage, stated-count mismatches,".
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: restore the sentence's enumeration (or delete the dangling clause), attribute the second P1 to the pre-flight/self-catch round, and state the round count consistently with the log.
RECOMMENDED DIRECTION: treat the audit log as any other table ΓÇö one source of truth for the counts, and every round labelled by who found what.
```

```
SEVERITY: ADVISORY
ID: L5-RISKBUDGET-THIRD-NAME
FILE/SECTION: docs/wave9/wave9-long-horizon-agency.md ┬º2.1 (lines 48-49) vs docs/wave9/wave9-open-world-contract.md ┬º2.1.1 (lines 129-132)
FAILURE MODE: `GoalState.riskBudget` is `{ allowance, consumed }`, a third spelling of the declared/derived pair settled as `{maxRiskClass, cumulativeRiskAllowance}` (declared) and `{consumed}` (derived). `allowance` alone does not state the ceiling it encodes and does not carry `maxRiskClass`.
PROOF: long-horizon line 49: "riskBudget: { allowance, consumed }"; open-world line 131: "| `riskBudget` (declared, this contract) | `{maxRiskClass, cumulativeRiskAllowance}` |".
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: rename to `{maxRiskClass, cumulativeRiskAllowance, consumed}` or state that `allowance` is the `cumulativeRiskAllowance` value.
RECOMMENDED DIRECTION: reuse the contract's field names in the state shape.
```

```
SEVERITY: ADVISORY
ID: CAPABILITY-SET-NAME-DIVERGENCE
FILE/SECTION: docs/wave9/wave9-objective-contract.md ┬º2 rows 9-10 (lines 78-79) vs docs/wave9/wave9-open-world-contract.md ┬º2 rows 9-10 (lines 66-67); docs/wave9/wave9-capability-composition.md ┬ºB4 (lines 221-222)
FAILURE MODE: The same two sets are named two ways across contracts ΓÇö `allowedCapabilities`/`prohibitedActions` (objective) and `allowedCapabilitySet`/`forbiddenCapabilitySet` (open-world) ΓÇö while the composition rules cite the objective names. The objective contract itself states that "an implementation with two shapes for the same concept is defective by construction" (┬º3.7), applied to `CapabilityRequirement`; the capability sets get no such consolidation.
PROOF: objective lines 78-79 vs open-world lines 66-67; composition lines 221-222 "`ACT` node naming a capability in `objective.prohibitedActions`" / "outside `objective.allowedCapabilities`".
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: state which name is canonical and carry the other by reference, as field 3 does for the objective.
RECOMMENDED DIRECTION: pick the objective's names and re-point the open-world fields.
```

SECTION_R:

- OBJ-RISKCLASS-CALLER-DERIVED (P1) ΓÇö **STILL_OPEN**. Grounding half CLOSED: `descriptorFor` is gone (0 occurrences in docs/wave9/*.md outside the retraction sentences) and the doc now names `registry.get(idOrRaw)`, which exists (registry.js:285-290); the retracted field names are correctly absent from `KNOWN_FIELDS` (descriptor.js:69-73) and would in fact be rejected as unknown fields (descriptor.js:305-317). Hole not closed: the derivation's *input set* is still planner/caller-chosen ΓÇö see P1 OBJ-RISKCLASS-OMISSION ΓÇö and the finance lane re-derives the same field from intent operands ΓÇö see P1 FIN-RISKCLASS-SECOND-DERIVATION.
- OWLC-BUDGET-SPENTREMAINING ΓÇö **CLOSED**. `budget` = `{unit, max, hardStop}` (open-world:68,129), `riskBudget` = `{maxRiskClass, cumulativeRiskAllowance}` (:70,131), accounting moved to a derived read-model (:130,132), new ┬º2.1.1 present (:122-138), and `spent, remaining` are in the rejected-input block (:114). Residual (ADVISORY L5-RISKBUDGET-THIRD-NAME) is naming drift in another document, not a required-and-forbidden contradiction.
- FIN-UNGOVERNED-SELFCHECK-6 ΓÇö **CLOSED**. ┬º9 line 495 is count-free ("┬º2.1 (see there for the count)") and no `UNGOVERNED = 6` text survives (grep `UNGOVERNED\s+\d` returns only `UNGOVERNED            7` at line 172). A *different* count/table mismatch remains ΓåÆ P2 FIN-UNGOVERNED-TABLE-COUNT.
- RECON-TRACKEDFILES-2376 ΓÇö **CLOSED**. `git ls-tree -r --name-only f397ce4 | Measure-Object -Line` = 2445; recon:32 states 2445 with the deriving command.
- TESTPLAN-INVARIANT-COUNT-18 ΓÇö **CLOSED**. Test-plan ┬º5 line 365 is count-free ("see ┬º3's own completeness check"); ┬º3 states "23 invariants, 23 rows" and the table has exactly 23 rows.
- MATRIX-S22-SESSIONCONTINUITY-PATH ΓÇö **CLOSED**. S22 (matrix:53) names `src/runtime/sessionContinuity/**`, which exists; the non-existent `interactionBus/sessionContinuity.js` no longer appears anywhere in docs/wave9.
- AUTHTOKEN-LIST-RESIDUAL-GAP ΓÇö **STILL_OPEN**. The camelCase forms are dead under the stated lowercasing matcher, the objective-contract list still lacks the secret forms, and L2-07 + the repair record cite them as present ΓÇö see P2 AUTHTOKEN-CAMELCASE-DEAD-ENTRIES.

Standing checks: `docs/wave9/` = 15 tracked files (git ls-files), matching prep-report:113; every `src/` path cited across the 15 documents exists (120 distinct tokens enumerated; the only non-existent path named is `src/cognition/governed`, and every mention declares it absent ΓÇö recon:356/360, matrix:50, prep-report:197, compatibility gate:69/75/231/283); traceability table 23 rows vs its own "23 invariants, 23 rows" (test-plan:311-335) and all 15 recon ┬º11 design invariants have a row; diff `f397ce4..ece038c` touches only `docs/wave9/` (15 files, +5609, 0 insertions/deletions under src/tests/package.json).

P1_REPAIR_ANALYSIS:

Command run: `git diff --name-only f397ce4..ece038c44ac959f026a5d4f31ff7cd8477a04df7 -- src tests package.json` ΓåÆ **empty**. The whole repair is documentation.

The two things the round-4 P1 named as false are now true. `descriptorFor` no longer exists anywhere in the wave-9 documents except in the two retraction sentences (prep-report:605,633); the section now calls `capabilityRegistry.get(r.capabilityId)` and annotates it "# real API: registry.js `get(idOrRaw)`" ΓÇö and `get(idOrRaw)` does exist (registry.js:285). The retracted descriptor fields are genuinely absent: `KNOWN_FIELDS` (descriptor.js:69-73) is `schemaVersion, id, kind, provider, source, operations, requirements, effects, availability, dependencies, metadata, description`, and `parseCapabilityDescriptor` rejects any other key (descriptor.js:305-317), so `consequence`/`reversibility`/`externalEffect`/`movesValue` could not even be registered. The claim in ┬º3.1 that "there is no `consequence` ... field on a descriptor" is verified true. So the *ungrounded-API* defect is closed.

The control itself is not. ┬º3.4 is an honest and material downgrade ΓÇö "a strictness tuner, not the authority decision ... A class that is derived too lenient therefore cannot remove a gate decision" ΓÇö and that limits the blast radius, correctly. But three holes survive inside the section that exists to prevent caller-chosen risk:

1. **The input set is caller-chosen (P1).** The derivation runs "for each requirement r" over `capabilityRequirements`, and no document binds that set to the capabilities the plan may actually name. `allowedCapabilitySet` (open-world field 9) and `capabilityRequirements` (field 8) are independent fields; composition ┬ºB4's invalid-plan rules never consult `riskClass`; L2-12ΓÇªL2-20 test the source of each input but never coverage. Omitting a high-consequence capability from requirements is the same lever as under-declaring it, one indirection further out. This is the P1's vector relocated, not closed.

2. **Fail-closed is not the ceiling (P2).** ┬º3.3 declares the order maximum `FINANCIAL = 4` and, in the same breath, "Unknown values fail closed to `IRREVERSIBLE`" (=3); ┬º3.2 assigns unknown effects `IRREVERSIBLE` and unknown operations `REVERSIBLE`. Since `KIND_FLOOR`'s obligation to map "any value-moving kind" is vacuous (kinds.js:13-20 has no value-moving kind), an unclassified value-moving capability cannot reach 4. Composition ┬ºA4 asserts the opposite rule for the same tables ("an unclassified token yields the most restrictive value"). Two documents, two ceilings.

3. **A second derivation exists in the finance lane (P1).** Finance ┬º4.1 derives the same field from `operation` + `asset` + `destination` + amount-vs-budget ΓÇö intent operands, not descriptor members ΓÇö while ┬º0/┬º9 of that same document says it is derived "from the registry". The objective contract's rule ("may read ... and nothing else") and the finance lane's rule cannot both hold, and the lane document is where field 14 lives.

Order/tie/implementability as asked: the rank table is a genuine total order and `max` over it is associative, commutative and idempotent, so ties are impossible and requirement/node ordering cannot change the result ΓÇö that part of the repair is sound. Splitting one high-consequence requirement into several low-looking ones does *not* lower the class (the same descriptor is classified once; max is idempotent), so that specific new hole does not exist. The real residual lever is omission (1), not splitting or `kind` choice ΓÇö `kind` is a closed six-value origin vocabulary, so it carries no consequence information at all.

Verdict: the repair moved from "reads a field that does not exist" to "reads fields that exist", which is real progress, but the flagship control still takes a caller-authored input and now has two incompatible derivations. `P1_REPAIR_SOUND = NO`.

VERIFIED_CLAIMS:

- `git rev-parse HEAD` ΓåÆ `ece038c44ac959f026a5d4f31ff7cd8477a04df7`; `git status --short` ΓåÆ 0 lines (tree unmutated).
- `git diff --stat f397ce4..ece038c` ΓåÆ 15 files, all under `docs/wave9/`, +5609 -0. `git diff --name-only ... -- src tests package.json` ΓåÆ empty.
- `descriptorFor` in docs/wave9 ΓåÆ only in the two retraction cells (prep-report:605,633). `capabilityRegistry.get` ΓåÆ registry.js:285 `get(idOrRaw) { const id = canonicalCapabilityId(idOrRaw); ... if (!rec) return null; }`.
- `KNOWN_FIELDS` in descriptor.js:69-73 contains no `consequence`/`reversibility`/`externalEffect`/`movesValue`; descriptor.js:305-317 rejects unknown fields.
- `KINDS` (kinds.js:13-20) = `tool, extension, device, runtime, provider, system` ΓÇö no value-moving kind.
- `INTENT_AUTHORITY_TOKENS` (src/action/intent.js) = 26 tokens, matching the list reproduced in objective-contract ┬º6 and open-world ┬º2.1; the matcher is `has(String(key).toLowerCase())`.
- grep `clientSecret|private_key|accessKey|vaultToken|sessionKey` in wave9-objective-contract.md ΓåÆ 0 matches (present in open-world:102-104 and finance:342-344).
- `git ls-tree -r --name-only f397ce4 | Measure-Object -Line` = 2445 (recon:32). `git ls-files docs/wave9` = 15.
- Tests dirs at base: 43 direct / 65 recursive (recon ┬º4), `tests/benchmark` exists; cited test files `tests/cognition/accAutobiographySubstrateSecurity.test.js`, `tests/action/canonicalOwnership.test.js`, `tests/verification/compositionIsolation.test.js`, `tests/wave6/repair/ownerTrustProvisioning.test.js`, `tests/helpers/testEnv.js`, `tests/wave6/l1/meshFabric.test.js` all exist (Test-Path ΓåÆ True).
- `src/manager/internal/managerBootstrap.js:1094` ΓåÆ `planner: null` with the quoted comment at 1091-1093; the seam is consumed inside the closure (`capturedPlanner` at :311, invoked at :712 and :735; validated at :276-277) ΓÇö scope-4 citation confirmed.
- `src/integration/canonicalRuntimeComposition.js:282` ΓåÆ `ensureProductionAuthorityComposed()`; `src/server.js:55` ΓåÆ same call. `src/server.js:211,215` ΓåÆ cryptoMonitor/cryptoBot start; `src/services/cryptoBotService.js:120-124` ΓåÆ `binance.placeSpotOrder(...)` on `autoExecute && signal === "BELI"`. Legacy finance findings stand.
- Composition ┬ºB2 node types = five (`OBSERVE, INFER, DECIDE, ACT, VERIFY`); `PlanNode` includes `toleratesDegraded`; B6 rule 2 forbids registration; B7 chain excludes L1/L3 ΓÇö scope 5 clean.
- L5 ┬º3 heading "nine required capabilities" over 9 rows; ┬º4 rule 6 states expiry precedes the next gate call; ┬º6 restart table carries `AMBIGUOUS_PRIOR_EFFECT` for SUCCEEDED-without-ack ΓÇö scope 6 clean.
- Threat model: 8 adversary classes (T1-T8), 41 `TH-` rows; eval plan: 13 `### D` dimensions; test plan: A1-A45 (45 attacks), 8 lane suites ΓÇö prep-report ┬º2 counts match.

UNVERIFIABLE:

- Any Wave 8 lane-branch claim (lane heads, `WAVE8_IMPLEMENTATION_READY`, census counters `152/62/4`, `ACTION_CAPABLE_UNGOVERNED = 2`). Only `f397ce4` ancestry and the canonical chain in `C:/Workspace/Damar-audit-evidence/wave7-10/wave8-recon/WAVE8_ENTRY_BARRIER.md` were readable; the branch tips are live and out of scope for this session. The Wave 8 chain text there mentions no `CanonicalCapabilityExecution` stage, while recon ┬º11 and the architecture insert one; the documents declare recon ┬º11 normative and the others compressions, so I did not grade it.
- Whether any implementation would actually honour these contracts: no Wave 9 code exists, so every control is text-only.
- `EFFECT_TABLE`/`OPERATION_TABLE`/`KIND_FLOOR` values ΓÇö the tables are declared to be Wave 9-owned data that "must exist before any implementation"; they do not exist, so their content is unverifiable by construction.
- The finance document's line-accurate `binanceTools`/`binanceService` line citations were not re-derived this session (session B scope); only the extraction points at server.js/cryptoBotService.js were spot-checked.

MISSING_ADVERSARIAL_CASES:

- **Requirement-set omission / allowed-set coverage.** No case where the objective's `allowedCapabilities` (or the plan) names a capability absent from `capabilityRequirements` ΓÇö the vector that keeps the original P1 alive. Nearest rows L2-12/L2-20 test input source and budget fit, not coverage.
- **Two-derivation divergence.** No case asserting that the objective contract and the finance lane agree on how `riskClass` is computed for one and the same capability.
- **Fail-closed rank ceiling.** No case asserting that an *unclassified* token that moves value derives `FINANCIAL` rather than `IRREVERSIBLE`; L2-17/L2-18 assert only that unknown tokens exceed `INFORMATIONAL`.
- **Descriptor-field smuggling at registration.** `parseCapabilityDescriptor` rejects unknown and authority-shaped keys (descriptor.js:305-317) ΓÇö a descriptor declaring `consequence`/`movesValue` or an authority-shaped key throws. No Wave 9 test asserts that the derivation's inputs therefore cannot be extended by a registrar.
- **Case-folding of the added authority/secret token sets.** No case feeding `isAuthorized` / `clientSecret` in a key that survives to the matcher as written, which is why the dead-entry defect survives; A44 tests evasion in the opposite direction only.
- **Malformed `capabilityId` in a requirement.** L2-13 covers resolving-but-absent (`registry.get` ΓåÆ null); nothing covers the throw path in `canonicalCapabilityId`.
- **`registry.get` view trust.** No case asserts the derivation reads the *frozen public view* (`frozenView(this.#publicView(rec))`, registry.js:289) rather than a live record ΓÇö relevant because the derivation's trust claim in ┬º3.4 is explicitly "equals registration trust".

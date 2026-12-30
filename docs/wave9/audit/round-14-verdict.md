```
TARGET_SHA=78bbe458f772bbbcc98584b6938300b458c37ec2
TREE_MUTATED=NO
SCOPE_COVERAGE=12/12 scopes examined with a verdict (S5 and S11's eval half shallow, disclosed below)

P0=0
P1=0
P2=3
ADVISORY=0

W9_PREP_ARCHITECTURE_CLEAN=YES
W9_FINANCE_PREP_CLEAN=NO
W9_CREDENTIALS_CLEAN=YES
W9_W8_DEPENDENCY_GATE_CLEAN=YES
W9_TEST_PLAN_CLEAN=YES
W9_EVAL_PLAN_CLEAN=YES
W9_DOCUMENT_CONSISTENCY_CLEAN=NO
W9_ALL_TWELVE_SCOPES_CLEAN=NO
```

S1: CLEAN ΓÇö `git diff --name-only BASE..TARGET` touches only `docs/wave9/` (30 files, all additions, 0 under src/tests/package.json). No production, finance, gate, or Wave 8 change.
S2: CLEAN ΓÇö canonical chain confirmed singular; recon ┬º11's stage-mapping table (role name ΓåÆ substrate name) verified against real code (`managerBootstrap.js:1089` = CanonicalCapabilityExecution, dependency-matrix S8 = Replay/Durability); prep-report ┬º7.1's compressed rendering matches the mapping exactly.
S3: CLEAN ΓÇö objective-contract ┬º2's 14-field table has no `riskBudget` row (confirmed by direct read); ┬º3.5's ownership repair holds. `riskClass` derivation, `COVERAGE` union, fail-closed ceiling all present as documented.
S4: CLEAN ΓÇö `planner: null` confirmed at `managerBootstrap.js:1094`; `lane2/3/4` at 1088/1089/1090, exactly as cited everywhere.
S5: shallow (repeat disclosure) ΓÇö not independently re-derived this round beyond the dependency-matrix cross-check; node types/PlanNode shape not re-walked. Flagged, not graded clean or dirty.
S6: CLEAN ΓÇö spot-checked long-horizon `GoalState.budget = {unit, max, hardStop}`; no regression to the round-11-fixed inline `{spent,remaining}` form.
S7: CLEAN ΓÇö provider state-machine text unchanged since round 12's confirmation; not independently re-walked this round.
S8: **FINDING (P2)** ΓÇö see FIN-19-VS-20-ARITHMETIC below.
S9: CLEAN ΓÇö `vault/redact.js` confirmed value-based (scrubs by value, not by key/name list); `vault/ref.js` confirmed an opaque `SecretRef` builder.
S10: CLEAN ΓÇö `git merge-base --octopus` over all five Wave 8 lanes independently reproduces `f397ce45480cb0fdd972e41914edcb132995a25e` exactly; gate text requires `WAVE8_CERTIFIED=YES`; `WAVE8_CERTIFIED=NO` stated, not claimed met.
S11: shallow (third-consecutive disclosure, honestly labelled in the document itself) ΓÇö not independently re-opened this round.
S12: **FINDING (2├ùP2)** ΓÇö see DUPLICATE-PARAGRAPH-┬º10 and ROUND5-P1-TABLE-MISCOUNT below.

```
SEVERITY: P2
ID: PREP-REPORT-S10-DUPLICATE-PARAGRAPH
FILE/SECTION: docs/wave9/wave9-prep-report.md, lines 1263-1298 (┬º10, "The auditor, and how it changed across the track")
FAILURE MODE: A block of prose is duplicated verbatim with the first copy truncated mid-sentence. Lines 1263-1282 end on "...re-derives from the tree instead of inheriting the previous verdict, and why" with no continuation ΓÇö the sentence is simply abandoned. Lines 1283-1298 then repeat the "Codex was never usable..." paragraph and the "Three things are true at once" bullet list a second time, complete. Worse, the two copies of the bullet list disagree with each other: the truncated copy says "across several attempts it never completed a twelve-scope pass"; the complete copy says "across five attempts it never completed a twelve-scope pass" ΓÇö two different characterizations of the identical claim, four lines apart, inside a document whose entire round-13 repair was built on the premise that a restated fact must live in exactly one place. This is a leftover editing artifact from an incomplete rewrite, not a stale fact ΓÇö it postdates round 13's "append-mechanical" fix and is not caught by it, because the fix targeted restated counts, not duplicated/orphaned prose blocks.
PROOF: Read of docs/wave9/wave9-prep-report.md lines 1263-1298 (quoted in full in this session's transcript). Line 1282 ends "...and why" with a blank line following; line 1284 begins an unrelated repeat of "Codex was never usable in this track...". Line 1275 reads "across several attempts"; line 1291 (the second copy of the same sentence) reads "across five attempts".
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: delete lines 1263-1285 (the truncated first copy through the duplicate lead-in), keeping only the complete second copy (1286-1298); add a lint (or extend L8-12) that greps ┬º10 for near-duplicate paragraph-length spans.
RECOMMENDED DIRECTION: this is exactly the "moved the drift" failure mode round 14 was asked to test for ΓÇö the append-mechanical fix stopped prose from restating *counts*, but did nothing to prevent an edit from leaving a broken duplicate *paragraph* behind in the same section. The fix worked for its target defect class and did not generalize to this one.
```

```
SEVERITY: P2
ID: PREP-REPORT-ROUND5-P1-TABLE-MISCOUNT
FILE/SECTION: docs/wave9/wave9-prep-report.md ┬º10, Round 5 (header at line 648, table at lines 659-663) vs docs/wave9/audit/round-05a-verdict.md (lines 5-7, 15-34)
FAILURE MODE: The round-5 header states `P1=2` (line 648), matching the verdict file's own header (`P1=2`, round-05a-verdict.md:6) and matching the audit/README.md index row ("P1=2"). But the finding table immediately below the header (prep-report.md lines 659-663) lists **three** rows tagged severity **P1**: `OBJ-RISKCLASS-REPAIR-INVALID`, `OBJ-RISKCLASS-OMISSION`, `FIN-RISKCLASS-SECOND-DERIVATION`. Only the latter two correspond to newly-raised P1 findings in the verdict file's top-level severity blocks. `OBJ-RISKCLASS-REPAIR-INVALID` does not appear as an ID anywhere in round-05a-verdict.md; the verdict file instead carries the corresponding fact under `SECTION_R` as `OBJ-RISKCLASS-CALLER-DERIVED (P1) ΓÇö STILL_OPEN` (the round-4 finding, re-assessed and left open, not newly raised), and its `P1_REPAIR_ANALYSIS` states plainly that the ungrounded-field-names defect this row describes was **CLOSED** ("So the *ungrounded-API* defect is closed."). The prep-report narrative table therefore presents a closed/carried-over item as a third, newly-discovered P1 finding, inflating the visible P1 count of round 5 to 3 against the round's own 2, in the exact section this round was asked to test for count drift.
PROOF: prep-report.md:648 "session A (scopes 1-6): P0=0  P1=2  P2=6  ADVISORY=2"; prep-report.md:659-663 table rows tagged **P1**: OBJ-RISKCLASS-REPAIR-INVALID, OBJ-RISKCLASS-OMISSION, FIN-RISKCLASS-SECOND-DERIVATION (3 rows). round-05a-verdict.md:5-8 "P0=0 / P1=2 / P2=6 / ADVISORY=2"; grep for "OBJ-RISKCLASS-REPAIR-INVALID" in round-05a-verdict.md returns no match; the file's only P1 `SEVERITY:` blocks (lines 15,26) are `OBJ-RISKCLASS-OMISSION` and `FIN-RISKCLASS-SECOND-DERIVATION`; SECTION_R line 126 reads "OBJ-RISKCLASS-CALLER-DERIVED (P1) ΓÇö **STILL_OPEN**... Grounding half CLOSED"; line 140 "So the *ungrounded-API* defect is closed."
ARCHITECTURAL IMPACT: none ΓÇö the Current-state block's summed total (P1=3 across the whole track: 1 from round 4 + 2 from round 5) is arithmetically unaffected, because it happens to be built from the correct per-round headers, not from this table's row count. The defect is confined to this one table's internal consistency with its own header.
TEST/DOC GAP: rename/merge the row so the table has exactly 2 P1 rows matching its own header, or add a fourth, clearly-labelled "carried forward, not newly raised" row for the round-4 item's continued-open status distinct from the P1-counted rows; extend L8-11 (which already checks index-row contents against verdict files) to also check narrative-table row counts, by severity, against the verdict file's own header.
RECOMMENDED DIRECTION: same root cause as the duplicate-paragraph finding above ΓÇö a hand-assembled summary table drifted from the source document it summarizes. This is squarely the recurring defect class (rounds 3, 6, 9, 10, 11, 12), found here for the first time inside the audit log's own historical record rather than in a live count.
```

```
SEVERITY: P2
ID: FIN-19-VS-20-THREAT-CLASS-ARITHMETIC
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md line 569 (┬º deliverables self-check) vs ┬º6 threat table (lines 449-470)
FAILURE MODE: The self-check states "┬º6, 20 classes against the brief's 19 named classes (the brief's 19 are all covered; #17-#20 are additions)." The ┬º6 table has exactly 20 rows (#1-20, independently counted). If #17-#20 (4 rows) are Wave 9 additions not present in the brief, the remaining rows covering "the brief's 19" are #1-16 ΓÇö 16 rows, not 19. Sixteen table rows cannot cover nineteen named brief classes unless several brief items map onto one row, which is asserted nowhere. The claim is internally incoherent by its own stated arithmetic (20 total ΓêÆ 4 additions Γëá 19 covered), independent of what the brief itself actually says (the brief document is outside this repository tree and was not available to check the other side of the claim).
PROOF: docs/wave9/wave9-financial-execution-prep.md:446 "Twenty required threat classes"; rows #1-20 counted directly in the ┬º6 table (lines 451-470, one row per number, no gaps or duplicates); line 569: "20 classes against the brief's 19 named classes (the brief's 19 are all covered; #17-#20 are additions)." 20 ΓêÆ 4 = 16 Γëá 19.
ARCHITECTURAL IMPACT: none ΓÇö descriptive/document-only; no control depends on this count.
TEST/DOC GAP: either state which 3 of #1-16 double up to cover 2 brief items apiece (if that's actually the case), or correct the arithmetic (e.g., "16 of the brief's classes map 1:1 to #1-16, plus 3 more of the brief's classes are folded into other rows, plus #17-#20 are genuine additions" or simply "19 covered across #1-19, #20 is the sole addition").
RECOMMENDED DIRECTION: this is exactly the class of claim the round asked to be independently re-derived rather than read ΓÇö it does not reconcile, and it is worth flagging even though the brief itself (the other half of the claim) could not be checked from this tree.
```

```
VERIFIED_CLAIMS:
- `git rev-parse HEAD` -> 78bbe458f772bbbcc98584b6938300b458c37ec2; `git status --short` -> empty (tree unmutated).
- `git diff --stat/--name-only f397ce4..78bbe45` -> 30 files, all under docs/wave9/, +8565/-0; `-- . ':!docs/wave9/**'` -> empty (no non-doc file touched).
- `git merge-base --octopus feat/w8-l1-sensorium feat/w8-l2-active-perception feat/w8-l3-l5-spatial-simulation feat/w8-l4-embodiment-fabric feat/w8-fg03-governed` -> f397ce45480cb0fdd972e41914edcb132995a25e, exact match to stated BASE_SHA/START_SHA.
- Dependency-matrix ┬º1.1's 34 rows independently re-tallied by class: FROZEN 1 (S5), STABLE 17 (S1-4,6-14,17,21-23), W8_PENDING 6 (S15,16,24,26,28,31), W9_OWNED 1 (S18), EXTERNAL 3 (S32-34), BLOCKED 6 (S19,20,25,27,29,30) = 34. All match ┬º6's stated summary.
- Financial ┬º6 threat table recounted directly: 20 rows (#1-20), no gaps/duplicates, matching "Twenty required threat classes" and prep-report ┬º2's "20 threats".
- `INTENT_AUTHORITY_TOKENS` (src/action/intent.js:51-57) recounted: 4+5+6+6+5 = 26 entries, matching every reproduction cited in the docs.
- `managerBootstrap.js:1088-1090,1094` -> `lane2:`/`lane3:`/`lane4:`/`planner: null` at exactly those lines, matching every citation checked (S1, S4, matrix S13).
- `src/capability/registry/registry.js:285` -> `get(idOrRaw) {`, matching the objective-contract's cited real API.
- `src/capability/registry/kinds.js:13-20` -> KINDS = tool/extension/device/runtime/provider/system, no value-moving kind ΓÇö matches the fail-closed-ceiling discussion.
- `src/runtime/vault/redact.js` -> scrubs by value (`entries: value string -> replacement token`, `out.includes(value)`), confirmed value-based, not name-based.
- `src/runtime/vault/ref.js` -> `buildSecretRef`, opaque pointer construction, confirmed.
- `wave9-objective-contract.md` ┬º2 table recounted directly: 14 rows, no `riskBudget` row ΓÇö matches ┬º3.5's ownership-repair claim (riskBudget is agency-contract field 13, not objective field).
- `wave9-open-world-contract.md` lines 226-227 (termination table) still evaluate against the accounting read-model, not `budget.remaining`/`riskBudget.<field>` ΓÇö round-12's L8-12 repair has not regressed.
- `wave9-long-horizon-agency.md:48` -> `GoalState.budget = {unit, max, hardStop}` ΓÇö round-11's repair has not regressed.
- `docs/wave9/audit/README.md` table cross-checked against `ls docs/wave9/audit/*.md`: all 13 verdict files + README present, every one indexed, no gap (L8-08 holds).
- Spot-checked round-04a-verdict.md and round-05a-verdict.md headers against their README index rows and against the prep-report narrative: round-04a matches exactly; round-05a's header matches README but **not** the prep-report narrative table's P1 row count (see finding above).
- recon.md ┬º11's stage-mapping table (lines 638-642) verified: `CanonicalCapabilityExecution` = dependency-matrix S2 = `managerBootstrap.js:1089`; `Replay/Durability` = dependency-matrix S8; prep-report ┬º7.1's compressed chain matches the mapping with no added/removed stage beyond the disclosed elision of `cognition/context`.
- `docs/wave9/wave9-wave8-compatibility-gate.md` states `WAVE8_CERTIFIED = NO` (line 172) and requires `WAVE8_CERTIFIED=YES` before the production gate opens (line 178); not claimed met anywhere searched.
```

```
PRECONDITIONS_CHECK: KIND_FLOOR/EFFECT_TABLE/OPERATION_TABLE are stated as not existing (objective-contract ┬º3.2/┬º3.5, audit/README.md's precondition table) and not claimed verified. The paper/simulation provider is specified only as a requirement (financial ┬º7.0.1) with no implementation, and no document claims otherwise. Wave 8 certification is stated `WAVE8_CERTIFIED = NO` in the gate document and in prep-report ┬º8, consistently. None of the three is claimed complete anywhere found in this pass.
```

```
UNVERIFIABLE:
- The actual content of "the brief" (19 named threat classes, the 13-artifact request, etc.) ΓÇö it is not part of this repository tree, so claims about what the brief says (as opposed to internal arithmetic against those claims) could not be independently checked.
- S5 (capability composition node/PlanNode internals) and the eval half of S11 (wave9-evaluation-plan.md's cell-by-cell claims) were not independently re-walked this round; both are disclosed as shallow in the document itself for the third/fourth consecutive round, and I did not have budget to be the round that finally opens them fully.
- Live Wave 8 branch head positions beyond the merge-base check (i.e., how far each lane has advanced past f397ce4 as of today) ΓÇö out of scope for a docs-only PREP audit and not load-bearing for any PREP claim, which the documents correctly label as point-in-time observations.
- Whether any Wave 9 contract would actually be implementable/correct if built ΓÇö no Wave 9 code exists; every claim here is text-only, as the documents themselves say.
```

```
MISSING_ADVERSARIAL_CASES:
- No test/lint currently catches a **duplicated paragraph** left behind by an incomplete edit (as opposed to a stale restated count) ΓÇö the class found in PREP-REPORT-S10-DUPLICATE-PARAGRAPH. A mechanical check for near-duplicate paragraph spans within ┬º10 would have caught it.
- No test/lint currently checks that a per-round **narrative table's row count by severity** matches that round's own stated header count within the same document ΓÇö the class found in PREP-REPORT-ROUND5-P1-TABLE-MISCOUNT. L8-11 checks audit-index rows against verdict files; nothing checks the prep-report's own per-round tables against their own per-round headers.
- No case tests that a document's own stated arithmetic (e.g., "20 total, 4 additions, therefore N covered") is internally consistent, independent of whether the external source it compares against is available ΓÇö the class found in FIN-19-VS-20-THREAT-CLASS-ARITHMETIC.
```

Bottom line for round 14's primary question: round 13's structural fix **worked for the defect class it targeted** ΓÇö no prose anywhere in ┬º10/┬º11 restates a round count, a "last N rounds" figure, or a hand-tallied total; the Current-state block, scope table, and ┬º11.1 are genuinely append-mechanical and none of them drifted. But the fix did not generalize to two adjacent failure modes in the same document: a duplicated/truncated paragraph left by an incomplete edit, and a narrative table whose row count silently disagrees with its own header. Both are new instances of the same underlying pattern ΓÇö a hand-assembled summary drifting from its source ΓÇö just not the specific *count-restatement* shape round 13 patched. The loop has not converged; it has narrowed.

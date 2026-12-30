I'll run the audit read-only. Starting with tree state and the scope of the diff.
HEAD confirmed, tree clean. Now testing the round-14 repairs (newest text).
TARGET_SHA=f6d82e9cd3fe4c77e5a494f0e38d60c950d4b9de
TREE_MUTATED=NO
SCOPE_COVERAGE=12/12 scopes examined with a verdict

P0=0
P1=0
P2=3
ADVISORY=0

W9_PREP_ARCHITECTURE_CLEAN=YES
W9_FINANCE_PREP_CLEAN=YES
W9_CREDENTIALS_CLEAN=YES
W9_W8_DEPENDENCY_GATE_CLEAN=YES
W9_TEST_PLAN_CLEAN=YES
W9_EVAL_PLAN_CLEAN=YES
W9_DOCUMENT_CONSISTENCY_CLEAN=NO
W9_ALL_TWELVE_SCOPES_CLEAN=NO

S1: CLEAN ΓÇö `git diff --name-status f397ce4..f6d82e9` = 31 files, all `A` under `docs/wave9/`, nothing under `src/`, `tests/`, `package.json`. No production, finance, gate, replay or Wave 8 change.
S2: CLEAN ΓÇö canonical chain singular; `managerBootstrap.js:1088-1090` = lane2/lane3/lane4 facades; recon ┬º11's roleΓåÆsubstrate mapping table verified against it; four renderings consistent with the disclosed two renames + one elision.
S3: **FINDING (P2)** ΓÇö objective-contract ┬º6 states the finance ┬º4.2 token list is "49 tokens total"; the list is 52 entries / 51 unique today. See FIN-TOKENLIST-COUNT-DRIFT.
S4: CLEAN ΓÇö `planner: null` confirmed at `managerBootstrap.js:1094` (lane2/3/4 at 1088/1089/1090). No document designs a planner that calls tools or bypasses the Manager/Gate.
S5: **opened properly this round** ΓÇö CLEAN. Composition produces a plan graph (B1/B2: 5 node types, only `ACT` touches the world, gated per node); B6 rule 2 forbids registration; B7 puts L1/L3 nowhere in the canonical chain; B4 fail-closed rules (verificationRef, prohibited/allowed, cycle) all present; no capability-minting path.
S6: CLEAN ΓÇö `wave9-long-horizon-agency.md` ┬º2 has 8 state types; `GoalState.budget = {unit, max, hardStop}` (no inline accounting); ┬º129-153 pause/resume/window rules do not renew authority.
S7: CLEAN ΓÇö provider machine is 8 states; every non-`AVAILABLE` state is non-usable; `UNKNOWN` never usable (`┬º3.1` rule 1); `UNAUTHORIZED`/`GONE` not retryable; ┬º3.2 per-kind `credentialRef` rule consistent with the state table, rule list and `PlanNode` (optional kinds only).
S8: CLEAN ΓÇö ┬º2.1's seven totals independently recomputed from ┬º2's 21 rows under the stated rule and all match; ┬º6 = 20 rows (no gaps/dupes); all finance `file:line` citations verified exact (see VERIFIED_CLAIMS).
S9: CLEAN ΓÇö `vault/ref.js` is an opaque pointer (`buildSecretRef`); `vault/redact.js` is value-based (`entries: valueΓåÆtoken`, `out.includes(value)`); no plaintext secret in any field/example.
S10: CLEAN ΓÇö `git merge-base --octopus` over all five Wave 8 lanes = `f397ce45480cb0fdd972e41914edcb132995a25e`; gate requires `WAVE8_CERTIFIED=YES`, states `= NO`; 152/62/4 and `ACTION_CAPABLE_UNGOVERNED = 2` (@`c83b762`) reported as two separate measurements, not conflated.
S11: **opened properly this round** ΓÇö CLEAN. Traceability = 23 rows (15+1+7) recomputed; A rows = 65; eval dims D1-D13 = 13, ┬º5 all `NOT_RUN` (no green cell); fakes = 6; no finance test can reach a real exchange (┬º7.0.1 discloses the paper provider as unmet).
S12: **FINDING (2├ùP2)** ΓÇö see PREP-REPORT-TESTCOUNT-STALE and PREP-REPORT-AUDITOR-POSTURE-DRIFT.

---

```
SEVERITY: P2
ID: FIN-TOKENLIST-COUNT-DRIFT
FILE/SECTION: docs/wave9/wave9-objective-contract.md:541-543 (┬º6) vs docs/wave9/wave9-financial-execution-prep.md ┬º4.2 (lines 365-388)
FAILURE MODE: ┬º6 states the finance ┬º4.2 list "carries this same 25 as a subset and adds the primary secret spellings ... (49 tokens total)". The ┬º4.2 list actually holds 52 comma-separated entries / 51 unique tokens ("credentials" appears twice). The number was correct when written: at the round-11 SHA the list was 50 entries / 49 unique, and the round-11 verifier recorded exactly that. The round-12 repair (commit 1b9f397) added the underscore look-alike spellings (`presence_satisfied`, `risk_class_effective`) to ┬º4.2, growing the list, and ┬º6's "49" was never updated. The claim is therefore false against the artifact, by 2 (unique) / 3 (raw). This is the exact class the report names as its recurring defect - a hand-maintained copy of a mechanically derivable count, drifted by a repair.
PROOF:
  $lines = Get-Content docs/wave9/wave9-financial-execution-prep.md; ($tokens from lines 366-387, split on ',') -> raw count: 52 ; unique count: 51 ; dupes: credentials x2
  foreach sha in 90650cf,24f7906,78bbe45,HEAD -> 90650cf: raw=50 unique=49 ; 24f7906: raw=50 unique=49 ; 78bbe45: raw=52 unique=51 ; HEAD: raw=52 unique=51
  git log --oneline -S"presence_satisfied" -- docs/wave9/wave9-financial-execution-prep.md -> 1b9f397 docs(w9-prep): repair round 12 ...
  git log --oneline -S"49 tokens total" -- docs/wave9/wave9-objective-contract.md -> 8400162 (never updated since)
  docs/wave9/wave9-prep-report.md:1051 (round-11 record) reads "finance ┬º4.2 = 50 entries / 49 unique ... matching ┬º6's stated 49" - true then, false now.
ARCHITECTURAL IMPACT: none ΓÇö prose count only; A61's set relations (25 = 25 set-equal; finance a superset) still hold, verified by parsing.
TEST/DOC GAP: update ┬º6's total, or make it count-free ("the finance list is a superset; see ┬º4.2 for its membership"). Extend A61/L8-11 to check the *stated token count* against the parsed list, not only the set relations and casing.
RECOMMENDED DIRECTION: re-derive the number from ┬º4.2; the artifact is authoritative.
```

```
SEVERITY: P2
ID: PREP-REPORT-TESTCOUNT-STALE
FILE/SECTION: docs/wave9/wave9-prep-report.md:110 (┬º2 Deliverables, row 12) vs docs/wave9/wave9-test-plan.md ┬º2/┬º2.1/┬º5
FAILURE MODE: ┬º2's self-check row for `wave9-test-plan.md` states "63 adversarial attacks". The test plan's adversarial tables contain 65 A rows (A1-A65), and its own self-check states "A1..A15, all 15" and "A16..A65, 50 additional cases" (65). The same report's ┬º10 round-12 entry (line 1128) records "Attacks 63 -> 65", i.e. the change was made and logged but ┬º2 was never updated. ┬º2 is the deliverables table a reader checks first; it now understates the artifact by two rows.
PROOF:
  (rg -n '^\| A[0-9]+ ' docs/wave9/wave9-test-plan.md).Count -> 65
  wave9-test-plan.md:416 "A1..A15, all 15"; :417 "A16..A65, 50 additional cases"
  wave9-prep-report.md:110 "| 12 | `wave9-test-plan.md` | 63 adversarial attacks, 8 lane suites |"
  wave9-prep-report.md:1128 "Attacks 63 -> 65."
  (The test-plan itself is internally consistent; only the report's copy is stale.)
ARCHITECTURAL IMPACT: none ΓÇö contained document-layer count.
TEST/DOC GAP: correct ┬º2 row 12 to 65 (or make ┬º2 count-free, as the state block already is). This is the class no lint currently covers: a count restated in ┬º2 rather than derived.
RECOMMENDED DIRECTION: derive ┬º2's per-artifact counts from the artifacts, or drop the numbers.
```

```
SEVERITY: P2
ID: PREP-REPORT-AUDITOR-POSTURE-DRIFT
FILE/SECTION: docs/wave9/wave9-prep-report.md:1346-1351 (┬º10) and docs/wave9/audit/README.md:49-55
FAILURE MODE: The paragraph immediately above declares "The auditor for each round is in the `Round`/`Auditor` column of the full-pass table above, and is not repeated here." The next paragraph then repeats it in prose and is now wrong: "rounds 1 and 8-9 and 12-13 used the requested primary (Claude Code)" omits round 14, which the table 20 lines above records as "primary (Claude Code)" (line 1273) and whose own entry states `AUDITOR_USED = Claude Code` (line ~1190). Appending round 14 invalidated the enumeration; the same drift affects `audit/README.md`'s auditor table, which stops at round 11 ("8-9 | the requested primary"), leaving rounds 12-14 unrepresented. This is the report's own stated recurring defect class, in the text adjacent to the newest repair.
PROOF:
  wave9-prep-report.md:1340-1344 "The auditor for each round is in the ... table above, and is not repeated here."
  wave9-prep-report.md:1346 "The posture in prose: rounds 1 and 8-9 and 12-13 used the requested primary (Claude Code)."
  wave9-prep-report.md:1273 "| 14 | primary (Claude Code) | 12/12 | 0 | 0 | 3 | 0 |"
  wave9-prep-report.md:1189-1195 (round 14 block) "AUDITOR_REQUESTED = Claude Code / AUDITOR_USED = Claude Code"
  docs/wave9/audit/README.md:49-55 auditor table rows: 1, 2-7, 8-9, 10, 11 (no 12/13/14); its per-round SHA/count rows (README:27-41) do all match their verdict files exactly (verified).
  git show 78bbe45:docs/wave9/wave9-prep-report.md -> the same sentence already said "12-13" (round 14's edit appended a round without updating it).
ARCHITECTURAL IMPACT: none ΓÇö contained reporting-layer drift.
TEST/DOC GAP: delete the prose enumeration (its own preceding sentence says it shouldn't exist), or make it append-mechanical; extend the README auditor table through round 14. A lint that checks "a prose claim of the form 'rounds X used Y' against the Round/Auditor column" would have caught it (the recommendation round 14 recorded but did not implement).
RECOMMENDED DIRECTION: the table is the authority for this fact; stop restating it in prose.
```

```
VERIFIED_CLAIMS: (batched; command -> result)
- `git rev-parse HEAD` -> f6d82e9cd3fe4c77e5a494f0e38d60c950d4b9de (= TARGET_SHA); `git status --short` -> empty.
- `git diff --name-status f397ce4..f6d82e9` -> 31 files, all `A` under docs/wave9/; `--stat` = 8742 insertions, 0 deletions.
- Dependency-matrix ┬º4 vs ┬º1.1's 34 rows, re-tallied by class -> FROZEN 1 (S5), STABLE 17 (S1-4,6-14,17,21-23), W8_PENDING 6 (S15,16,24,26,28,31), W9_OWNED 1 (S18), EXTERNAL 3 (S32-34), BLOCKED 6 (S19,20,25,27,29,30) = 34. Matches ┬º4 exactly.
- Finance ┬º2.1's seven totals recomputed from ┬º2's rows: READ_ONLY 6, ADVISORY 8, SIMULATION 0, EXECUTION_CAPABLE 4, UNGOVERNED 8, LEGACY 0, DISABLED 3. All match the stated numbers.
- Finance `file:line` citations: `binanceService.js` 132/149/191/208/217/238/269/278 exact; `binanceTools.js` 13 tool names at 63/85/98/112/161/230/265/283/308/315/328/355/362 exact; `money/tools.js` 20/46/68/105 exact; `src/server.js` 211/215/424/425 exact.
- Finance ┬º6 self-check (line 569) now states the brief mapping as brief-dependent, not as arithmetic ΓÇö internally coherent (20 rows, #17-#20 declared additions, no "20ΓêÆ4=19" assertion).
- Open-world ┬º2 = 18 field rows; ┬º4 = 14 condition rows. matches ┬º2's "18 required fields, 14 termination classes".
- Threat model: T1-T8 = 8 adversary classes; TH-A/V/N/P/C/D = 8/7/7/7/5/7 = 41 threats. Matches ┬º2's "8 adversary classes, 41 threats".
- `INTENT_AUTHORITY_TOKENS` (src/action/intent.js:51-57) = 4+5+6+6+5 = 26 tokens, matching every restatement.
- The two 25-token lists (objective ┬º6:528-534, open-world ┬º2.1:100-107) parsed: 25 each, set-equal, all lower-case. A61's relation holds. Finance ┬º4.2 is a superset of both (all 25 present).
- Test-plan traceability = 23 rows (15+1+7), matching ┬º3's stated 23; eval dims D1-D13 = 13, ┬º5 all NOT_RUN, ┬º3 lists 6 fakes matching ┬º7's "six fakes".
- Objective ┬º2 = 14 fields, no `riskBudget` row; ┬º346-347 states `riskBudget` is field 13 of the agency contract. ┬º3.5 ownership repair holds.
- Open-world ┬º2.1.1 = declared/derived split (`budget {unit,max,hardStop}` / accounting `{spent,remaining}`; `riskBudget {maxRiskClass,cumulativeRiskAllowance}` / accounting `{consumed}`) ΓÇö consistent with ┬º11 field rules and ┬º4 termination rows.
- recon ┬º11: 18 Wave-8-inherited + 15 Wave-9-added = the enumeration prep-report ┬º7 reproduces (18 + 15, overlapping in exactly one). Counts agree.
- `src/manager/internal/managerBootstrap.js:1088-1094` -> lane2/lane3/lane4/`planner: null`, matching every citation.
- `src/runtime/vault/ref.js` -> `buildSecretRef`, opaque `SecretRef`; `src/runtime/vault/redact.js` -> value-keyed `entries` + `out.includes(value)` (value-based, not name-based).
- `git merge-base --octopus <five Wave 8 lanes>` -> f397ce45480cb0fdd972e41914edcb132995a25e, exact.
- audit/README.md per-round rows: every SHA prefix matches its `round-NN-verdict.md` `TARGET_SHA=`, and every P0/P1/P2/ADVISORY cell matches the file (rounds 1,3,4a,4b,5a,6,7,8,9,10,11,12,13,14).
- Round-14 repairs tested: (a) only ONE copy of the auditor paragraph remains (lines 1353-1365); nothing was lost ΓÇö the "Codex ΓÇª OAuth token" paragraph (1349-1351) and all three bullets survive; the deleted duplicate's "five attempts" wording was dropped and the surviving text reads "several attempts" (unfalsifiable from the tree, noted, not graded). (b) Round-5 P1 table: header `P1=2` (prep-report:648) now matches two plain `**P1**` rows + one `**P1** (carried from round 4)` row + the note (lines ~674-688); `round-05a-verdict.md` has exactly two `SEVERITY: P1` blocks (lines 15, 26) and records the third item under `SECTION_R` as `OBJ-RISKCLASS-CALLER-DERIVED (P1) ΓÇö STILL_OPEN` (line 126). Consistent. (c) Finance threat claim (line 569) asserts only the mechanically-counted row number and explicitly refuses the brief reconciliation. Sound.
- Six lints assessed (specified checks, no executable checker in this tree): L4-26 derivation is well-defined (row-count rule stated) and passes today; it would fail on READ_ONLY=9 or a dropped ┬º2.1 member. L5-19 passes on `GoalState.budget={unit,max,hardStop}`. L8-08 passes (15 verdict files, all indexed). L8-09 passes ΓÇö ┬º1 already carries no literal `END_SHA` (line 17: "resolve with: git rev-parse ΓÇª"). L8-10 passes ΓÇö ┬º11.1 points at ┬º10 rather than hand-tallying. L8-11 passes (all index rows match the files).
```

```
PRECONDITIONS_CHECK: `KIND_FLOOR`/`EFFECT_TABLE`/`OPERATION_TABLE` are stated as non-existent and are *not* claimed verified (objective-contract ┬º3.2/┬º3.5, "fails closed to the FINANCIAL ceiling"); audit/README.md's precondition table lists them as an enablement gate. The paper/simulation provider is specified only as a requirement (financial ┬º7.0.1, "today only the name exists"); ┬º2.1 `SIMULATION = 0`; no document claims it implemented. Wave 8 certification: gate states `WAVE8_CERTIFIED = NO` and requires `= YES` before production; `FINAL_CENSUS = 0/0/0` is stated as unmet (prep-report ┬º5.4/┬º8, gate ┬º2.2). None of the three is claimed complete anywhere I searched.
```

```
UNVERIFIABLE:
- The content of "the brief" (the 13 artifacts, 19 named threat classes, the gate wording) ΓÇö not in this repository, so claims about what the brief says cannot be checked from the tree; the finance doc now correctly labels its row-to-brief mapping as brief-dependent.
- The "several attempts" vs "five attempts" figures for the failover auditor ΓÇö no artifact in the tree records the number, so neither can be falsified; I report the wording discrepancy without grading it.
- Live Wave 8 lane head positions past f397ce4 ΓÇö point-in-time observations, out of scope for a docs-only audit.
- Whether any Wave 9 contract would be correctly implementable ΓÇö no Wave 9 code exists.
```

```
MISSING_ADVERSARIAL_CASES:
- No lint ties a cross-document *token count* claim (objective ┬º6's "ΓÇª tokens total") to the parsed list it describes ΓÇö A61 checks set relations and casing only. This is what let FIN-TOKENLIST-COUNT-DRIFT survive rounds 13-14.
- No lint ties a prose auditor/round enumeration (┬º10's "rounds 1 and 8-9 and 12-13 used the requested primary", README's auditor table) to the Round/Auditor column ΓÇö the exact check round 14 recorded as "the next lint to add" but did not add.
- No lint ties `wave9-prep-report.md` ┬º2's per-artifact counts to the artifacts (the test-plan A-row count) ΓÇö the ┬º2 table is hand-maintained while ┬º10's state block is append-mechanical.
```

Round-14 repair test: the count-drift fix held (no restated count drifted), but the round-14 edit again wrote text that is now stale in two adjacent, mechanically checkable places, and one earlier repair (round 12's token-list fix) left a count it did not update. The recurring class is not closed; three live instances remain, all in the reporting layer, none in a contract's normative content, gate or execution path.

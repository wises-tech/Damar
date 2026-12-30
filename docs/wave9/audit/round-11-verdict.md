TARGET_SHA=90650cf6fc98891e91123141145dbca86d15ef27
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

S1: CLEAN
S2: CLEAN
S3: CLEAN
S4: CLEAN
S5: CLEAN (shallow - headings and cited paths only)
S6: 1 P2 (GoalState budget shape)
S7: CLEAN (shallow - not substantively re-derived)
S8: CLEAN
S9: CLEAN
S10: CLEAN
S11: CLEAN
S12: 2 P2

---

SEVERITY: P2
ID: AUDIT-README-ROUND1-COORDINATE
FILE/SECTION: `docs/wave9/audit/README.md:27` (Rounds table, round 1 row) and `docs/wave9/audit/README.md:47` (auditor table)
FAILURE MODE: The README declares itself the index into an authoritative directory, then states two facts about round 1 that the directory's own file contradicts. (a) The round-1 row's Target SHA cell reads "pre-`f397ce4` range", but `round-01-verdict.md` begins with the genuine CLI warning line followed by `TARGET_SHA=8699488090eeb5b9b3656a909d06d6b792f625a1` - a *descendant* of `f397ce4`, not pre-base. `wave9-prep-report.md:453` agrees with the verdict file. (b) The auditor table attributes rounds 1-7 to "failover model via OpenCode's read-only `plan` agent ... Claude Code was unavailable", while `wave9-prep-report.md:449-450` records round 1 as `AUDITOR_REQUESTED = Claude Code`, `AUDITOR_USED = Claude Code`, `FAILOVER_REASON = none`, and `wave9-prep-report.md:1113` gives the range as **2-7**, not 1-7 - so the two documents also disagree with each other. Both cells were introduced by the commit under audit.
PROOF: `git log --oneline -S"1-7 | failover model" -- docs/wave9/audit/README.md` -> single hit `90650cf docs(w9-prep): repair round 10 ...` (the target commit). `Get-Content docs/wave9/audit/round-01-verdict.md -TotalCount 6` -> `claude : Permission deny rule "MultiEdit" matches no known tool ... ` / `TARGET_SHA=8699488090eeb5b9b3656a909d06d6b792f625a1` / `TREE_MUTATED=NO`. `git log --oneline --reverse f397ce4..HEAD` contains `8699488` (so it is not "pre-`f397ce4`"). Text: README:27 `| \`round-01-verdict.md\` | 1 | pre-\`f397ce4\` range | P0=0 P1=0 P2=4 | first pass |`; README:47 `| 1-7 | failover model via OpenCode's read-only \`plan\` agent | Claude Code was unavailable ...`; prep-report:1113 `| 2-7 | failover model, read-only \`plan\` agent |`.
ARCHITECTURAL IMPACT: none (contained - reporting layer)
TEST/DOC GAP: `L8-08` checks only that each verdict file has a row and each row names a file that exists. It does not compare a row's *contents* (Target SHA, verdict counts, auditor) to the file it indexes, so round 1's wrong SHA would pass L8-08. Closing it needs L8-08 extended - or a sibling row - that re-derives each row's SHA/verdict/auditor from the verdict file itself.
RECOMMENDED DIRECTION: Repair the two cells to what the directory shows (round 1 target `8699488`, auditor Claude Code), and widen the index lint to compare row contents, not just row presence.

---

SEVERITY: P2
ID: PREP-REPORT-S11-STALE-READINESS
FILE/SECTION: `docs/wave9/wave9-prep-report.md` ┬º11.1, lines 1197-1211 (and the ┬º11 declaration block at 1175)
FAILURE MODE: ┬º11.1 is the live rationale for `W9_PREP_READY = PENDING_INDEPENDENT_AUDIT`, written in the present tense with no frozen-snapshot label, and it is stale by six rounds. Its readiness checklist cites only "rounds 1, 3, 4", marks the confirming round as `[ ] ... <-- round 5 pending`, and line 1209 asserts "the round-4 repairs in particular are unreviewed". ┬º10 of the same document records rounds 5-10 as having run, records that round 5 **reviewed** the round-4 repair and found it invalid, and records rounds 8-10 as three full 12/12 passes. Second, line 1209 states "Nineteen P2/P1 items are repaired" - a hand-tallied total, in a document whose own ┬º10 (line 1008) says of exactly that: "Deliberately not summed here - a hand-tallied total is exactly the defect class this log exists to catch, and it has been wrong twice". The ┬º10 per-round tables sum to 3 P1 + 38 P2, so "Nineteen" matches no reading.
PROOF: `Select-String -Path docs/wave9/wave9-prep-report.md -Pattern 'round 5 pending'` -> line 1198 `[ ]  a fresh round confirms the repairs with P0=0, P1=0, P2=0  <-- round 5 pending`. Lines 1197 `[x]  independent read-only audit ran (rounds 1, 3, 4); round 4's P1 repaired`; 1209 `Nineteen P2/P1 items are repaired but the round-4 repairs in particular are unreviewed`. ┬º10 line 1008: `Deliberately not summed here - a hand-tallied total is exactly the defect class this log exists to catch, and it has been wrong twice.` ┬º10 line 933 heading `### Round 10 (convergence pass, third full 12-scope pass)`; line 1003 `P0 = 0 (rounds 1, 3, 4, 5, 6, 7, 8, 9, 10)`.
ARCHITECTURAL IMPACT: none (contained - reporting layer)
TEST/DOC GAP: `L8-09` covers "commit count, SHA, or file count a document states as *derived*". It does not cover round-status prose or a stated repair-item total, so this block is invisible to every lint added in rounds 9-10. A row is needed that re-derives the readiness rationale (which rounds ran, what the newest round's verdict was) against the audit log.
RECOMMENDED DIRECTION: Rewrite ┬º11.1 against the ┬º10 log and drop the hand-tally, as ┬º10 line 1008 already requires of itself.

---

SEVERITY: P2
ID: L5-GOALSTATE-BUDGET-SHAPE-DIVERGENCE
FILE/SECTION: `docs/wave9/wave9-long-horizon-agency.md:48` (`GoalState` shape sketch, ┬º2.1)
FAILURE MODE: `GoalState.budget` is defined as `{ unit, max, spent, remaining }` - a member set that matches neither of the two contract definitions of `budget` (`{unit, max, hardStop}`) and omits `hardStop`, which `wave9-open-world-contract.md` ┬º2.1.1 marks "required". The adjacent line defines `riskBudget` as `{ maxRiskClass, cumulativeRiskAllowance, consumed }` **with** the annotation "declared + derived, per open-world ┬º2.1.1" - so the document applies the declared/derived discipline to one of the two structures and not the other. The result is two shapes for one concept across the document set, which `wave9-objective-contract.md` ┬º3.7 states is "defective by construction", and it is unannotated, so a reader cannot tell which half is declared and which is computed.
PROOF: long-horizon:48 `budget:   { unit, max, spent, remaining }`; long-horizon:49 `riskBudget: { maxRiskClass, cumulativeRiskAllowance, consumed }  # declared + derived, per open-world ┬º2.1.1`. open-world ┬º2.1.1 line 135 `| \`budget\` (declared, this contract) | \`{unit, max, hardStop}\` | What the principal permits. \`hardStop\` required. |`; line 136 `| budget accounting (derived, a read-model) | \`{spent, remaining}\` | ... Never a contract field. |`. objective-contract ┬º2 (`budget` `{unit, max, hardStop}` per test-plan `L2-15`). test-plan `L2-15`: "a contract carrying `spent`, `remaining` or `consumed` is rejected, and no accounting field is required-shaped" - a rule stated over *contracts*, so `GoalState` is not caught by it.
ARCHITECTURAL IMPACT: contained (L5's state shape; `GoalState` is a state type, not a contract, so the alternative reading is that it legitimately holds the derived read-model - but then it should say so, and it should not be the third spelling of `budget`)
TEST/DOC GAP: `A42` and `L2-15` pin the *contracts*. Nothing pins the L5 state shapes to the same declared/derived split, which is why the round-5 advisory that fixed `GoalState.riskBudget`'s "third spelling" left `budget` carrying the accounting members inline.
RECOMMENDED DIRECTION: State `GoalState.budget` against the contract's declared shape plus the derived read-model, with the same annotation line 49 already carries for `riskBudget`.

---

VERIFIED_CLAIMS:

- **Target/tree.** `git rev-parse HEAD` -> `90650cf6fc98891e91123141145dbca86d15ef27`; `git status --short` -> empty.
- **S1 boundary.** `git diff --name-only f397ce4..HEAD` -> 27 files, all under `docs/wave9/` (15 docs + 12 under `docs/wave9/audit/`). `git diff --stat f397ce4..HEAD -- src tests package.json` -> empty output. No production, Gate, CanonicalCapabilityExecution, replay or registration change.
- **Dependency-matrix ┬º4 summary ΓÇö recomputed from ┬º1.1, all seven totals match.** FROZEN 1 (S5); STABLE 17 (S1,S2,S3,S4,S6,S7,S8,S9,S10,S11,S12,S13,S14,S17,S21,S22,S23); W8_PENDING 6 (S15,S16,S24,S26,S28,S31); W9_OWNED 1 (S18); EXTERNAL 3 (S32,S33,S34); BLOCKED 6 (S19,S20,S25,S27,S29,S30); total 34. Qualifier-bearing rows (S11, S12, S13, S15, S33) counted by primary class, as ┬º4 states. `wave9-prep-report.md` ┬º6 reproduces the same six numbers with the same membership.
- **Finance ┬º2.1 ΓÇö all seven totals independently recomputed from ┬º2's table under the stated row rule.** READ_ONLY 6 (rows: price/pub; spotBalances/futuresAccount/portfolio; binanceTools #1-#4,#9,#12; cryptoMonitorService; money/ProfitEngine; money/tools.js); ADVISORY 8; SIMULATION 0; EXECUTION_CAPABLE 4; UNGOVERNED 8; LEGACY 0; DISABLED 3. Every stated figure matches, including the "3 rows / 4 files" DISABLED distinction and the READ_ONLY line naming `crypto_bot_list`.
- **Finance `file:line` citations ΓÇö all exact.** ┬º1.3: `binanceService.js` 132/149/191/208/217/238/269/278 all match. ┬º1.4: `binanceTools.js` 63/85/98/112/161/230/265/283/308/315/328/355/362 all match, 13 tools. ┬º1.5: `money/tools.js` 20/46/68/105 match, 4 tools. ┬º1.1: `src/server.js` 211/215/424/425 and `aiRuntimeService.js:725` match. ┬º3 path: `cryptoBotService.js` 56/59/81/120/122/128 match. ┬º3.2: `binanceTools.js:164` contains "Setelah ini, WAJIB".
- **Three forbidden-token lists ΓÇö set relations re-derived by parsing.** objective-contract ┬º6 added list = 25 unique tokens; open-world ┬º2.1 added list = 25; **set-equal**, confirming ┬º6's "identical (25 tokens, verified by set comparison)". All 25 appear in finance ┬º4.2 = subset confirmed. finance ┬º4.2 raw list = 50 entries, 49 unique (`credentials` appears twice) - matching ┬º6's "49 tokens total". A61's stated relations hold.
- **`INTENT_AUTHORITY_TOKENS` = 26.** `src/action/intent.js:51-57` counted: 4+5+6+6+5 = 26, identical to the list reproduced at objective-contract ┬º6:517-522 and open-world ┬º2.1:85-90.
- **Test-plan counts.** A-rows `^\| A\d+` = 63; A16-A63 = 48 ("48 cases" heading correct); L-rows = 116 across 8 lanes (L1 10, L2 23, L3 11, L4 26, L5 18, L6 11, L7 8, L8 9). Traceability table = 23 rows = 15 design + 1 inherited + 7 operational, exactly as ┬º3's paragraph and `wave9-recon.md` ┬º11 state.
- **Invariant lists ΓÇö three-way consistent.** recon ┬º11 design list = 15; prep-report ┬º7 list = 15, same order (verbatim); test-plan ┬º3 table = the same 15 members. Wave 8-inherited list = 18 in both recon ┬º11 and prep-report ┬º7, and the stated "overlap in exactly one entry (`CAPABILITY AVAILABILITY != AUTHORITY`)" holds.
- **Threat model counts.** ┬º7 self-check "eight / seven / seven / seven / five / seven threats" vs ┬º3.1-┬º3.6 rows: 8/7/7/7/5/7 = 41, matching prep-report ┬º2's "8 adversary classes, 41 threats".
- **Deliverables table (prep-report ┬º2) counts.** 18 open-world fields verified (┬º2 rows 1-18); 14 termination classes verified (┬º4 rows); 8 long-horizon state types verified (┬º2 rows 1-8); 8 provider states verified (test-plan L6-01); 13 eval dimensions verified (D1-D13); 34 substrates verified.
- **Audit log vs git ΓÇö counts and SHAs agree.** Every round TARGET_SHA in ┬º10 (8699488, fb04ec0, d6dbea5, 77996b7, ece038c, 1b10e0a, b71bd8f, 8400162, 7d3774e, a4330db) exists in `git log --oneline --reverse f397ce4..HEAD` and sits in the right sequence. README's per-round P2/ADVISORY figures match ┬º10's blocks for rounds 1, 3, 4a, 4b, 5a, 6, 7, 8, 9, 10. (The *coordinator* and *target-SHA* cells are where it drifts - finding 1.)
- **S4.** `managerBootstrap.js:1094` = `planner: null` with the quoted comment; 1088/1089/1090 = `lane2:`/`lane3:`/`lane4:`. `wave9-prep-report.md` ┬º5.1 and dependency-matrix S13 both cite 1094 correctly.
- **S9.** `src/runtime/vault/ref.js` is an opaque pointer (`secretId` + `scope`, "Raw values are structurally impossible here"). `src/runtime/vault/redact.js` is **value**-based: `createRedactionRegistry`, `track(rawValue, label)`, `entries.set(rawValue, ...)`, `scrubText`/`scrubDeep` over values - not a name-based reject list. The three documents resting an argument on this are correct.
- **S10 / branch topology.** `git merge-base --octopus <five w8 branches>` -> `f397ce45480cb0fdd972e41914edcb132995a25e`. No `integration/wave8*` branch exists in `git branch -a`. `wave9-wave8-compatibility-gate.md` reports `WAVE8_CERTIFIED=NO` and `FINAL_CENSUS = NOT 0/0/0`; nothing claims otherwise.
- **Lint soundness.** `L4-26`: the stated derivation is well-defined, and the current numbers satisfy it - so it passes today, and it necessarily fails if `READ_ONLY` is set back to 9 or if a ┬º2-tagged member is dropped from ┬º2.1 (the recomputation yields 6 against a stated 9). `L8-08`: disk holds 11 `round-*-verdict.md` and README's table holds 11 rows, all matching - it passes now and would have failed pre-round-10 when round 9's verdict was unlisted. `L8-09`: ┬º1's snapshot **is** labelled "frozen as of `8699488`" (line 67) and `END_SHA` **is** literal-free (lines 16-18) - it passes now and would have failed against the pre-round-10 ┬º1 text (literal `3ffff04` + "is that output"). All three are *specified checks in a PREP document*; no executable checker exists in this tree, so "would fire" is assessed as "the specified derivation is sound and yields the stated result", not as a run.
- **┬º7.5 worked example, finance ┬º9 count-free row, ┬º2.1.1 split.** README's re-derivation of round-4B `FIN-UNGOVERNED-SELFCHECK-6` is correct: finance ┬º9's row reads `┬º2.1 (see there for the count)` (line 557) and ┬º2.1 states 8 - count-free, cannot drift.
- **Brief's "19 named classes" claim is internally coherent.** finance ┬º9 line 559 reads "20 classes against the brief's 19 named classes (the brief's 19 are all covered; #17-#20 are additions)". This is arithmetically consistent if rows #1-#16 carry the brief's 19 (some rows covering more than one) and #17-#20 are the four additions: 16 + 4 = 20. No row-count contradiction found. (The brief itself is not in this repository - see UNVERIFIABLE.)

PRECONDITIONS_CHECK: PASS. All three open preconditions are marked open and none is claimed verified anywhere.
- `KIND_FLOOR` / `EFFECT_TABLE` / `OPERATION_TABLE`: objective-contract ┬º3.5 lines 388-393 state their completeness is "an enablement precondition ... not something this contract can assert today, because PREP defines no implementation"; `docs/wave9/audit/README.md:84` lists them as "not findings and not verified-complete".
- Paper (simulation) provider: finance ┬º7.0.1 is titled "The paper provider must be a specified artifact, not an assertion" and states "today only the name exists"; `README.md:85` lists it; eval D9 is `NOT_RUN  blocked: no simulation provider exists (M9)`.
- Wave 8 certification: `wave9-wave8-compatibility-gate.md` reports `WAVE8_CERTIFIED=NO`; prep-report ┬º8 line 389 `WAVE8_CERTIFIED = NO`, line 390 `FINAL_CENSUS = NOT 0/0/0`; `W9_PRODUCTION_ENABLED = NO` stands. `README.md:88-90` states readiness never implies any precondition is satisfied and never enables production.

UNVERIFIABLE:
- The brief itself (Phases 9/13, the "19 named threat classes", "13 dimensions", "15 named attacks") is not present in this repository, so "the brief's 19 are all covered" could only be checked for internal consistency, not against the source.
- The census source artifacts: my attempt to read `C:/Workspace/Damar-audit-evidence/wave7-10/wave8-audit/census-final-run1.json` was denied, so 152/62/4 and `ACTION_CAPABLE_UNGOVERNED = 2` were checked only for internal agreement across the four documents that state them (they agree: matrix S20 = 2, recon ┬º5.2 = 2, capability-composition ┬º295 = 2, gate ┬º98 = 62, prep-report ┬º5.4 = 62, gate ┬º108 = 2 - the two numbers measure different things and the docs say so).
- `wave9-recon.md:32`'s "2445 tracked files" was not re-measured (command not run).
- Stage-for-stage equivalence of the four compressed chain renderings (`wave9-architecture.md` ┬º5, `wave9-capability-composition.md` ┬ºB7, `wave9-objective-contract.md` ┬º7.4, `wave9-prep-report.md` ┬º7.1) against `wave9-recon.md` ┬º11's mapping table: I verified the mapping's two substrate names and the `managerBootstrap.js:1089` citation, not the four rendering bodies.
- `wave9-provider-abstraction.md` ┬º3.2's per-kind `credentialRef` rule, the state machine's edges and the `PlanNode` shape (S7), and `wave9-capability-composition.md` ┬ºB2/┬ºB4 node types (S5) were not substantively re-derived.
- `src/runtime/vault/redact.js` was checked for value-vs-name semantics, not for correctness of scrubbing behaviour.

MISSING_ADVERSARIAL_CASES:
- **Audit-index row *contents*, not just row existence.** `L8-08` asserts fileΓåörow presence only; nothing compares a row's Target SHA, verdict counts or auditor to the verdict file. Round 1's row states the wrong SHA and would pass as written.
- **Document readiness/status prose vs the audit log.** `L8-09` covers commit counts, SHAs and file counts; nothing covers "which round is pending", "which rounds ran", or a stated total of repaired items. This is the exact gap ┬º11.1's stale block falls through.
- **L5 state shapes vs the declared/derived split.** `A42`/`L2-15` pin the contracts; nothing pins `GoalState` (or any L5 state) to the same rule, which is how `GoalState.budget` kept its third spelling after the round-5 advisory fixed `riskBudget`.
- **Ordering of a phase-grouped snapshot vs git.** `L8-09` checks counts/SHAs; nothing checks that a narrative enumerating commits does not present them out of order (`bb78a0b` is listed before `3b61c90`; the real order is the reverse).
- **Set relations for the *second* pair of forbidden lists.** A61 covers the three authority-shaped lists. open-world ┬º2.1's agency-shaped list (6 entries: `spent, remaining, confidence, risk_class_effective, presence_satisfied, authority_reference_verified`) and finance ┬º4.2's externally-computed list (5 entries: `spent, remaining, presencesatisfied, verified, riskclasseeffective`) express the same concept with different membership *and* different spelling; no test asserts any relation between them - and each document is self-consistent, so neither is individually defective, but the pair is unpinned.
- **Token *cardinalities*.** A61 asserts relations; nothing asserts the stated totals ("25 tokens", "49 tokens total", "26 tokens"), so a list edit that changed a total without breaking a subset relation would pass.

**On the recurring defect class:** I found **three** instances, not zero. Two (README round-1 coordinates, prep-report ┬º11.1 readiness/tally) are squarely the class - a hand-maintained prose copy that asserts it reproduces something mechanical and has drifted from it - and both sit in text the immediately preceding repair rounds wrote or should have touched. The third (`GoalState.budget`) is the same drift shape one level down: a shape copy that diverged from the contract it derives from. The class is **not** confined to the finance counts any more, and it has now moved into the reporting layer and into a lane contract that no full pass has re-derived at shape level. The architecture (S1-S5, S7-S11) is clean under this pass; the residual stream is real and still open.

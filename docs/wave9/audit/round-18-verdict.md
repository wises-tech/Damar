TARGET_SHA=b799ec73e537a521f8d37fc60e14602d13d45a44
TREE_MUTATED=YES (side effect only: `graphify-out/cache/last_query_stamp` was touched by the environment's automatic graphify PreToolUse hook firing on my Read/Grep/Bash calls ΓÇö I never ran `graphify`, never ran a mutating git command, never wrote/edited any file, and no file under `docs/wave9/` changed. `git status --short` shows only that one cache-stamp line.)
SCOPE_COVERAGE=12/12 scopes examined with a verdict

P0=0
P1=1
P2=1
ADVISORY=0

W9_PREP_ARCHITECTURE_CLEAN=NO
W9_FINANCE_PREP_CLEAN=YES
W9_CREDENTIALS_CLEAN=YES
W9_W8_DEPENDENCY_GATE_CLEAN=YES
W9_TEST_PLAN_CLEAN=YES
W9_EVAL_PLAN_CLEAN=YES
W9_DOCUMENT_CONSISTENCY_CLEAN=NO
W9_ALL_TWELVE_SCOPES_CLEAN=NO

S1: CLEAN ΓÇö `git diff --stat f397ce4..HEAD` touches only `docs/wave9/**` (28 doc files, 9387 insertions, 0 deletions). No `src/` change, no production behaviour change.
S2: **NOT CLEAN** ΓÇö see CHAIN-ORDER-MISMATCH (P1). The "normative rendering" claim is internally *inconsistent*, not merely unverified.
S3: **NOT CLEAN** ΓÇö see COVERAGE-FIELD-GHOST (P2).
S4: CLEAN ΓÇö `managerBootstrap.js:1094` = `planner: null`, confirmed by direct read and independently by subagent.
S5: **NOT CLEAN** ΓÇö same root cause as S2 (capability-composition.md ┬ºB7 is one of the four inconsistent renderings).
S6: CLEAN ΓÇö pause/resume/replan/provider-failure/deadline/capability-disappearance all present; authority-window rule (┬º4) is concretely enforceable; no continuation renews authority.
S7: CLEAN ΓÇö 8-state machine (matches self-check's own "eight-state machine" claim), no state readable as usable-when-not, no retry on non-retryable state, `credentialRef` per-kind table is coherent with ┬º3, the state table, and `PlanNode.toleratesDegraded`.
S8: CLEAN ΓÇö independently re-derived; see VERIFIED_CLAIMS.
S9: CLEAN ΓÇö `vault/ref.js` confirmed opaque (rejects `value/cleartext/plaintext/secret/token/apikey/password` fields); `vault/redact.js` confirmed value-keyed (`Map` keyed by raw secret value, substring-scrub), not a name-based reject list.
S10: CLEAN ΓÇö `WAVE8_CERTIFIED=NO` stated plainly with evidence; independently reran `git merge-base --octopus` across all five W8 lane heads and got the doc's exact claimed SHA (`f397ce4...`).
S11: CLEAN (defects) ΓÇö row counts, A41-A57/L2-12..L2-22 vs current ┬º3, no false "run" claims, finance tests provably simulation-only. Five missing adversarial cases identified ΓÇö see MISSING_ADVERSARIAL_CASES, not graded as defects.
S12: **NOT CLEAN** ΓÇö same finding as S2 (four documents disagree with the fifth on stage order while all being cited as consistent). Audit-log metadata itself: no drift found, see VERIFIED_CLAIMS.

---

SEVERITY: P1
ID: CHAIN-ORDER-MISMATCH
FILE/SECTION: `wave9-recon.md` ┬º11 (lines 610-624, 638-648) vs `wave9-architecture.md` ┬º5 (lines 44-56), `wave9-capability-composition.md` ┬ºB7 (lines 269-278), `wave9-objective-contract.md` ┬º7.4 (lines 643-654), `wave9-prep-report.md` ┬º7.1 (lines 381-388)
FAILURE MODE: `wave9-recon.md` ┬º11 declares its chain "the normative one" and gives it this order: `... node -> Tool/Driver/Actuator -> Verification -> state update -> Durable Audit Acknowledgement -> Experience`. Its own stage-mapping table (added by round 7/9's repair) states as an identity: `state update` = `Replay / Durability`. So in the normative chain, `Replay/Durability` sits strictly *after* `Verification`, immediately before the durable audit ack. All four documents recon calls "compressed renderings of the same chain" instead render: `CanonicalCapabilityExecution -> Replay/Durability -> Tool/Driver/Actuator -> Verification -> Durable Audit Acknowledgement` ΓÇö i.e. `Replay/Durability` sits *before* `Tool/Driver/Actuator` and `Verification`, not after. This is not a stage that's missing or renamed (which is what the stage-mapping table checks) ΓÇö it's the same named stage in a different relative position in 4 of 5 renderings versus the one declared authoritative. Recon's own claim ("the four compressed renderings are the per-node segment of this chain... every stage in them has a counterpart here") asserts correspondence but the sequencing is not the same relation, and nothing in any of the five documents discloses or reconciles the difference. This matters beyond prose: `wave9-wave8-compatibility-gate.md` ┬º4 R8 calls replay/durability-vs-verification sequencing "the most consequential" open dependency for the `AMBIGUOUS_PRIOR_EFFECT` discipline, and `wave9-long-horizon-agency.md` ┬º6's restart table keys its entire fail-closed logic ("SUCCEEDED without durable acknowledgement -> AMBIGUOUS_PRIOR_EFFECT") on durability being recorded *after* an effect is known, which only recon's chain represents; four of five renderings would lead an implementer toward writing the durability record *before* the tool ever runs.
PROOF: recon.md:610-624 quoted chain, plus the mapping table row at recon.md:641 (`| \`state update\` | \`Replay / Durability\` | dependency-matrix S8... |`). architecture.md:44-56 quoted chain (`CanonicalCapabilityExecution\n  -> Replay / Durability\n  -> Tool / Driver / Actuator\n  -> Verification`). capability-composition.md:273-276 (`-> CanonicalCapabilityExecution\n  -> Replay/Durability\n  -> Tool/Driver/Actuator\n  -> Verification`). objective-contract.md:648-651 (`-> CanonicalCapabilityExecution\n  -> Replay / Durability\n  -> exchange driver...\n  -> Verification`). prep-report.md:385-386 (`-> CanonicalCapabilityExecution -> Replay / Durability\n  -> Tool / Driver / Actuator -> Verification`). Cross-checked all 17 prior verdict files (`grep -rn "chain\|stage" round-09/16/17-verdict.md`) ΓÇö every prior pass confirms only that the *stage set* is identical across renderings ("all four 'compressed' renderings match the stage-mapping table", "carry the identical per-node stage set"); none checked or asserted matching *order*.
ARCHITECTURAL IMPACT: systematic ΓÇö this is the canonical execution chain itself, cited by name in 5 of 15 documents as the thing Wave 9 must build against unchanged, and it is the exact seam (`durability vs. verification ordering`) the design already flags as safety-critical for duplicate-effect prevention.
TEST/DOC GAP: no test row in `wave9-test-plan.md` asserts stage *order* for the canonical chain (only stage presence/absence is tested via existing invariant rows); the L8-07 lint that once asserted a stage count was deliberately made "count-free," but nothing replaced it with an order check.
RECOMMENDED DIRECTION: reconcile which rendering is correct against the real chain (recon's position, matching the R8-sensitive verify-then-persist discipline, looks more consistent with the rest of the document set's safety claims, but that determination is for the repair round, not this one), then either fix the four renderings or fix recon, and add a lint/self-check that the *sequence*, not just the *set*, matches.

SEVERITY: P2
ID: COVERAGE-FIELD-GHOST
FILE/SECTION: `wave9-objective-contract.md` ┬º3.1.1 (lines 198-207), cf. its own ┬º2 (line 78) and `wave9-open-world-contract.md` ┬º2 (lines 65-66)
FAILURE MODE: The risk-derivation's `COVERAGE(objective)` formula reads `objective.capabilityRequirements` and `objective.allowedCapabilitySet`. Neither field exists on `ObjectiveContract` as this same document defines it 120-130 lines earlier: ┬º2's 14-field table (line 78) names the analogous list `allowedCapabilities` (no `Set` suffix ΓÇö a name divergence already known and dispositioned ADVISORY elsewhere, per `wave9-prep-report.md:680`), and has **no** `capabilityRequirements` field under any name at all ΓÇö that array field exists only as field 8 of `OpenWorldAgencyContract` (`wave9-open-world-contract.md:65`); ┬º3.7 of this very document is explicit that `ObjectiveContract` owns only the *element shape* (`CapabilityRequirement`), not an array field of that name. So `COVERAGE`'s declared subject, "objective," cannot literally supply two of the three sets the formula unions over. This is the same class of layer-confusion ┬º3.5 (a few lines later in the same document) explicitly diagnoses and fixes for `riskBudget` ("an implementer either to duplicate the field... or run the check at the wrong layer" ΓÇö corrected there by renaming the subject to `agencyContract`); no equivalent correction was made for `COVERAGE`'s subject.
PROOF: objective-contract.md:78 `| 9 | \`allowedCapabilities\` | string[] |...`; objective-contract.md:198-207 (`COVERAGE(objective) := { r.capabilityId for r in objective.capabilityRequirements } Γê¬ objective.allowedCapabilitySet Γê¬ {...}` and `objective.allowedCapabilitySet Γèå {...}`); open-world-contract.md:65 (`capabilityRequirements` = field 8 of `OpenWorldAgencyContract`); objective-contract.md ┬º2 table (lines 70-83) enumerated ΓÇö 14 rows, no `capabilityRequirements` row.
ARCHITECTURAL IMPACT: contained ΓÇö an implementer reading the full document set (open-world-contract's explicit cross-references, ┬º3.5's nearby precedent) would very likely still supply the right data from the agency contract; the derivation's *intent* is coherent even though its stated *subject type* is not the one it needs.
TEST/DOC GAP: no test row asserts the literal type `COVERAGE` operates over; L2-12..L2-20 (per round-05a's own citation) test the derivation's input source but not which contract instance supplies it.
RECOMMENDED DIRECTION: rename `COVERAGE`'s parameter from `objective` to `agencyContract` (matching ┬º3.5's fix for the identical problem with `riskBudget`), or explicitly state that `objective` in ┬º3.1.1 denotes the bound `OpenWorldAgencyContract`, not `ObjectiveContract`.

---

VERIFIED_CLAIMS:
- `git rev-parse HEAD` = `b799ec73e537a521f8d37fc60e14602d13d45a44`; `git diff --stat f397ce4..HEAD` = docs/wave9/** only, 34 files, +9387/-0.
- ┬º2's 18 required fields (open-world-contract.md:58-75) and ┬º4's 14 termination classes (lines 223-236) ΓÇö hand-counted, both match.
- Threat model's 41 threats (8+7+7+7+5+7 across ┬º3.1-3.6) ΓÇö hand-counted, matches.
- Provider state machine's "eight-state machine" self-check claim ΓÇö 8 states (UNKNOWN/AVAILABLE/DEGRADED/UNAVAILABLE/UNAUTHORIZED/POLICY_BLOCKED/GONE/MISCONFIGURED) ΓÇö matches.
- Long-horizon-agency's "eight" state types (┬º2) and "nine" required capabilities (┬º3) ΓÇö both hand-counted, match.
- `INTENT_AUTHORITY_TOKENS` in `src/action/intent.js` = 26 tokens; the two 25-token Wave 9-added lists in open-world-contract.md ┬º2.1 and objective-contract.md ┬º6 are identical sets ΓÇö verified by direct count.
- `wave9-dependency-matrix.md` 34-row classification (1 FROZEN/17 STABLE/6 W8_PENDING/1 W9_OWNED/3 EXTERNAL/6 BLOCKED) independently re-tallied by subagent ΓÇö matches stated `SUBSTRATES_CLASSIFIED = 34`.
- `wave9-financial-execution-prep.md` ┬º2.1's seven totals independently recomputed from ┬º2's table by subagent ΓÇö all seven match; ┬º6's 20-row threat table matches its stated count, and the "19 vs 20" gap is explicitly disclosed, not a silent contradiction.
- 34 real-code `file:line` citations spot-checked across two subagents (managerBootstrap.js:1094, vault/ref.js, vault/redact.js, server.js, binanceService.js, binanceTools.js, cryptoBotService.js, money/tools.js, intent.js, etc.) ΓÇö all PASS.
- `docs/wave9/audit/README.md`'s 18 rows independently checked against all 18 verdict files on disk (SHA + P0/P1/P2/ADVISORY) ΓÇö all PASS, no orphans either direction.
- No new instance of the "hand-maintained restatement drifts from its mechanical source" defect class found in `wave9-prep-report.md` or `README.md`; round 17's repair already converted the previously-flagged restatements into pointers, confirmed still in that form.
- `wave9-test-plan.md`/`wave9-evaluation-plan.md` row-count claims (15+50=65 A-rows, 23-row ┬º3 traceability table, D1-D13) ΓÇö independently recounted by subagent, all match; A41-A57/L2-12..L2-22 checked against current objective-contract.md ┬º3 text, no drift.
- No evaluation cell in `wave9-evaluation-plan.md` claims a result was run (explicit self-check "Is any eval executed? | No.").
- Finance test rows cannot reach a real exchange ΓÇö confirmed via grep (`FINANCE_EXECUTION_ENABLED = NO`, paper-provider-only language, no live endpoint reference except a field-name-rejection test).
- `git merge-base --octopus` across all five Wave 8 lane heads independently rerun ΓÇö result matches `f397ce45480cb0fdd972e41914edcb132995a25e` exactly as the gate document claims.
- `WAVE8_CERTIFIED=NO` stated plainly in `wave9-wave8-compatibility-gate.md`; `FINAL_CENSUS = NOT 0/0/0` (152/62/4) stated honestly.
- No line derives `riskClass` from intent operands (amount/price/quantity); `grep -r "riskClass" src/` returns zero implementation hits, consistent with PREP-only status.

PRECONDITIONS_CHECK: `KIND_FLOOR`/`EFFECT_TABLE`/`OPERATION_TABLE` are explicitly stated as not existing yet and as a production-enablement precondition, not a PREP deliverable (objective-contract.md ┬º3.2, ┬º3.5). The paper/simulation provider is specified only as a requirement (financial-execution-prep.md, `SIMULATION = 0` confirmed by dependency-matrix agent). Wave 8 certification is explicitly `NOT_MET` with `W9_PRODUCTION_GATE: WAITING_FOR_WAVE8_CERTIFIED = YES`. None of the three is claimed verified/complete anywhere I read or that either subagent surfaced.

UNVERIFIABLE: `WAVE8_ENTRY_BARRIER.md`, cited by both `wave9-recon.md` and `wave9-architecture.md` as the authority for "this chain is confirmed singular across all seven Wave 8 lanes," does not exist in this worktree (`Glob **/WAVE8_ENTRY_BARRIER.md` ΓåÆ no hits) ΓÇö it presumably lives only in the unmerged Wave 8 lanes or the external evidence checkout (`C:/Workspace/Damar-audit-evidence/...`, itself outside this repo and not inspected). I could not independently confirm which of the two conflicting orderings (if either) actually matches that source; I can only confirm the two renderings within this tree disagree with each other.

MISSING_ADVERSARIAL_CASES (from S11, not graded as defects):
- No test row exercises `OBJECTIVE_UNREACHABLE` (open-world-contract.md ┬º4).
- No test row exercises the `OBJECTIVE_MET` happy-path stop (phase -> TERMINATED on completion-criteria satisfaction) ΓÇö all L2/L5 rows are failure/adversarial paths only.
- TH-N7 "attention flooding" / deviation-severity-grading suppression (threat-model.md:88) has no corresponding test row.
- The provider `AVAILABLE/DEGRADED --freshness-expiry--> UNKNOWN` transition (provider-abstraction.md:92-93) has no dedicated test row (A58 covers state *flapping*, not freshness lapse specifically).
- No test row attempts a `resume` on an already-`TERMINATED` contract, i.e. no row exercises the explicitly-forbidden `TERMINATED -> ACTIVE` transition (open-world-contract.md:322).

---

**Question 2.** The bar as stated conflates two structurally different problems and should not be a single number.

The audit-log-metadata component is very likely unreachable by construction *unless* the discipline round 17 already introduced ΓÇö pointer-only references to the README/git, zero restated numbers ΓÇö is held as a hard rule going forward. Any prose that restates a specific fact about the log (a count, a SHA, a per-round tally) is itself a new checkable claim, so a round that "fixes" a metadata finding by correcting the number rather than deleting it manufactures the next round's finding; this is round 17's own conclusion and this round's independent re-check found no counter-example and no new drift, consistent with the pointer-only fix holding. So: reachable, but only if the bar for this component is "zero restated facts about the audit log outside the README/round-verdict files themselves," not "zero findings" ΓÇö those are different targets and the current phrasing doesn't distinguish them.

The substantive-content component is a different animal, and this round is evidence it is *not* yet exhausted, not evidence it never can be: ten "clean" full passes on S2 all verified stage *identity* (the same set of named stages appears in every rendering) and none verified stage *order* ΓÇö and the order, once actually checked, does not match. That is a real defect that survived ten rounds not because the content is inexhaustibly buggy, but because every round asked the same question. The brief for this round explicitly pointed rounds at *new* angles (┬º3.1.1's computability, the 41 threat controls' enforceability, order vs. identity) precisely because that is where defects still hide after the easy ones are gone ΓÇö and it worked. That suggests the substantive bar *is* reachable, but only by treating "clean" as scoped to the specific angles actually tested, not as a blanket verdict that licenses future rounds to skip re-deriving from scratch.

Recommended bar: split it. (1) Audit-log metadata: zero net-new restated facts, enforced by a lint that flags any numeric/SHA/count claim in `wave9-prep-report.md` or `README.md` not written as a pointer ΓÇö this is close to already met. (2) Substantive contracts/threat-model/tests: zero P0/P1/P2, sustained across two consecutive full passes that are required to each attack a documented, non-overlapping set of adversarial angles (so "clean" cannot mean "re-ran the same eleven checks and found nothing new") ΓÇö track which angles have been tried in a simple append-only list (not prose subject to drift) so the next round knows what hasn't been tried yet. A single-round P0=P1=P2=0 across both axes at once is achievable in principle but is the wrong instrument: it rewards a round that gets lucky on angle selection as much as one that is actually thorough, and it cannot distinguish "nothing left to find" from "we didn't look there yet" ΓÇö which is exactly what happened here with stage order.

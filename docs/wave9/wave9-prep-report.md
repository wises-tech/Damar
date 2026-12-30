# Wave 9 - PREP Final Report

```
WAVE  = 9
TRACK = PREP
```

Every value below is derived from the repository at the recorded SHAs, not
from intent.

---

## 1. Coordinates

```
START_SHA = f397ce45480cb0fdd972e41914edcb132995a25e
END_SHA   = tip of feat/wave9-open-world-agency-prep
            resolve with: git rev-parse feat/wave9-open-world-agency-prep

BRANCH    = feat/wave9-open-world-agency-prep
WORKTREE  = C:/Workspace/Aether-wave9-prep

MAIN_REPO = C:/Workspace/Aether
EVIDENCE  = C:/Workspace/Damar-audit-evidence/wave7-10/
```

**`END_SHA` deliberately carries no literal value.** An earlier revision recorded
one ("value at the time this report was written: `3ffff04`") while also arguing
that `END_SHA` must be the branch tip rather than a literal that would invalidate
itself - and the two together were simply wrong: by the time it was next read the
tip had moved through eight repair rounds, so the stated value was stale and the
argument against stating it had been correct all along. The command above is the
only accurate answer; resolve it, do not quote this file for a SHA.

The authoritative commit list is `git log --oneline --reverse f397ce4..HEAD`.
The enumeration below is **not** that output and does not claim to be: it is a
phase-grouped narrative of the original construction sequence, and it stops at
where the work stopped being construction. An earlier revision described it as
"that output", which was false in three ways - it was grouped by phase rather
than printed, it stopped at `d6dbea5`, and by round 9 the real output had 20
commits ending at `a4330db`. **Audit-repair commits are enumerated in §10**, not
here, because that list is maintained per round and this one is not.

```
phase 1  recon
         d36cab6  recon
phase 2  architecture + contracts
         0b4edb9  architecture + six lane contracts
phase 3  dependency matrix
         5ec86ae  dependency matrix
phase 4  finance recon
         234b1ee  finance recon
phase 5  threat models
         1b951af  cross-cutting threat model
phase 6  tests/evals
         75da8da  eval plan + test plan
phase 7  original construction ends
         bb78a0b  broken markdown table in test-plan traceability
         3ffff04  verified inaccuracies (planner line, substrate counts,
                  invariant ownership attribution)
         3b61c90  Wave 8 compatibility gate, audit prompt, final report
         8699488  PREP freeze record
         -- from here the phase ends and the audit-repair rounds begin;
            see §10 for every subsequent commit --
```

That phase-grouped snapshot is **frozen as of `8699488`** and is deliberately not
extended. It is retained because it records the original construction order, which
`git log` alone does not convey; it is not a mirror of the branch and must not be
read as one.

Every commit on this branch touches `docs/wave9/` only.
`git diff --stat f397ce4..HEAD -- src tests package.json` is empty.

### 1.1 Baseline justification

`f397ce4` is the Wave 7 `WAVE7_LOCAL_CERTIFIED = YES` SHA **and** the unique
most-recent-common-ancestor of all five Wave 8 lanes:

```
git merge-base --octopus feat/w8-l1-sensorium feat/w8-l2-active-perception \
  feat/w8-l3-l5-spatial-simulation feat/w8-l4-embodiment-fabric \
  feat/w8-fg03-governed
-> f397ce45480cb0fdd972e41914edcb132995a25e
```

Rejected: `develop@769f7ad` (94 commits behind), any single Wave 8 lane tip
(imports unfinished candidate contracts), `feat/acc-c0@fbc6f42` (unrelated
lineage, 247 commits behind).

---

## 2. Deliverables

All 13 requested artifacts produced, none renamed, under `docs/wave9/`.

**A rule about the counts in this table.** Each row summarises its artifact's own
self-check. Where a count describes a **closed enumeration** it is stated here and
has held across every audit round. Where it describes an **append-only
collection** - one that grows every time the audit loop adds a case - it is
**not** restated, because a copy of a growing number will always drift: this row
said "63 adversarial attacks" while the plan held 65, having been left behind when
round 12 added A64 and A65. The artifact is authoritative; the numbers that
remain here are ones a later edit cannot invalidate.

| # | Artifact | Self-check result |
|---|---|---|
| 1 | `wave9-recon.md` | recon complete, evidence-backed |
| 2 | `wave9-dependency-matrix.md` | 34 substrates classified |
| 3 | `wave9-architecture.md` | lanes, boundaries, invariants |
| 4 | `wave9-open-world-contract.md` | 18 required fields, 15 termination classes |
| 5 | `wave9-objective-contract.md` | 7 separations, 5-property promotion rule |
| 6 | `wave9-capability-composition.md` | Phase 5 + 6 |
| 7 | `wave9-long-horizon-agency.md` | 8 state types, authority-window rule |
| 8 | `wave9-provider-abstraction.md` | 8-state provider machine |
| 9 | `wave9-financial-execution-prep.md` | full inventory, FinancialActionIntent, 20 threats |
| 10 | `wave9-threat-model.md` | 8 adversary classes, 41 threats |
| 11 | `wave9-evaluation-plan.md` | 13 dimensions, zero executed |
| 12 | `wave9-test-plan.md` | adversarial attack suite (append-only - count in the plan's own §2.1 and §5), 8 lane suites |
| 13 | `wave9-wave8-compatibility-gate.md` | gate evaluated, reconciliation defined |

Documentation-location deviation, declared not hidden: prior waves used the
repo root (`WAVE6_*`) then the shared evidence checkout (`WAVE8_*`). This
track uses `docs/wave9/` per the brief's first option.

Two further files sit alongside the 13 requested artifacts:

| File | Purpose |
|---|---|
| `wave9-prep-report.md` | this report |
| `wave9-claude-audit-prompt.md` | the prepared independent audit request (§10) |

15 files total in `docs/wave9/`.

---

## 3. Completion flags

```
RECON_COMPLETE                  = YES
DEPENDENCY_MATRIX_COMPLETE      = YES
OPEN_WORLD_CONTRACT_COMPLETE    = YES
OBJECTIVE_CONTRACT_COMPLETE     = YES
CAPABILITY_COMPOSITION_COMPLETE = YES
LONG_HORIZON_CONTRACT_COMPLETE  = YES
PROVIDER_ABSTRACTION_COMPLETE   = YES
FINANCE_RECON_COMPLETE          = YES
FINANCE_EXECUTION_ENABLED       = NO
THREAT_MODEL_COMPLETE           = YES
EVAL_PLAN_COMPLETE              = YES
TEST_PLAN_COMPLETE              = YES

PRODUCTION_EXECUTION_CHANGED    = NO
WAVE8_SUBSTRATE_CHANGED         = NO
```

Every `YES` means **the document is complete as a draft**. It does not mean
the described component exists, is implemented, is ratified, or is tested. No
Wave 9 source module, schema, capability registration or test file was
created. The only repository change is `docs/wave9/`.

---

## 4. Lane inventory

The brief's provisional names were adopted **without renumbering**, because
recon found zero pre-existing Wave 9 artifacts (`wave9-recon.md` §2):

```
W9-L1  Open-World Context & Affordance Discovery
W9-L2  Goal / Objective Formation & Constraint Binding
W9-L3  Dynamic Capability Discovery & Composition
W9-L4  Governed Wealth / Banking / Financial Execution Fabric
W9-L5  Long-Horizon Agency & Plan Adaptation
W9-L6  External-System Interaction & Provider Abstraction
W9-L7  Open-World Verification / Outcome Tracking
W9-L8  Whole Open-World Agency Convergence
```

---

## 5. Key recon findings

### 5.1 The one designed seam

```
src/manager/internal/managerBootstrap.js:1094
    planner: null,
    // "No production planner is wired in Lane 5 V1; cognition
    //  integration is advisory and defaults to null."
```

L2 and L3 fill this slot. Because it is consumed inside the Manager's
bootstrap closure, a planner plugged here still cannot bypass the Manager -
the Manager owns the `ActionIntent` transition and consults the Authority
Gate. Filling it is still bootstrap-owned composition, which the brief gates.

### 5.2 Wave 8 is five sibling branches with no convergence

```
feat/w8-l1-sensorium              a6c0e42   (+14)
feat/w8-l2-active-perception      0da2dc6   (+63)
feat/w8-l3-l5-spatial-simulation  2dd33cd   (+20)
feat/w8-l4-embodiment-fabric      6a2a25c  (+116)
feat/w8-fg03-governed             defed1b   (+25)

merge-base --octopus <all five> -> f397ce4
No integration/wave8* branch exists.
```

So `EXACT SAME FINAL SHA` is not "unmet" but **not applicable**: there is no
integrated SHA to hold constant.

### 5.3 Wave 8's disclosed blocker is genuinely absent

```
Test-Path src/cognition/governed  ->  False
```

FG-03 blocks W8-L2/L4/L6/L7 implementation. Wave 9 marks it `BLOCKED` and
does not build it.

### 5.4 The census oracle itself was still under repair

Last census artifacts: `wave8-audit/census-final-run{1,2}.json` at SHA
`a7399a1`, counters:

```
LEGACY_SECOND_PATH                152
ACTION_CAPABLE_UNGOVERNED          62
UNCLASSIFIED_LEGACY_REACHABILITY    4
```

`a7399a1` is an **ancestor** of the Wave 8 lane head observed at PREP time
(`6a2a25c` on `feat/w8-l4-embodiment-fabric`; that branch was still advancing
during PREP). The commits that follow `a7399a1` on that lane (`ca303c1`,
`ca76da3`, `6a2a25c`, and several more) are census-oracle *repairs*, not final
measurements. A measuring instrument under repair cannot produce a final
measurement. `FINAL_CENSUS = 0/0/0` is unmet and no artifact claims otherwise.

The Wave 8 ledger separately records `ACTION_CAPABLE_UNGOVERNED = 2` at
`c83b762` (two legacy substrate path classes). Both numbers are reported;
neither is zero. Disclosed, not reconciled - they measure different things.

### 5.5 Highest-risk live finding: unattended real-money execution

```
crypto_bot_create({ autoExecute: true, maxQuoteUsdt: N })
  -> cryptoBotService.createBot          :56   (validates maxQuoteUsdt > 0, :59)
  -> service started unconditionally     src/server.js:215
  -> on computed BUY signal              :120
       binance.placeSpotOrder({...})     :122      <-- real money, no gate

No ActionIntent. No Authority Gate. No capability registration.
No verification. No compensation. Runs on a timer, unattended.
Called from the model tool registry: src/services/aiRuntimeService.js:725
```

Mitigating contingencies, stated as contingencies and not controls:
`autoExecute` defaults false and requires an explicit positive spend cap; the
exchange account surface is geo-blocked from this jurisdiction without a
proxy; no bot is presently configured. Disposition required by the brief:
migrate through canonical authority **or** disable. PREP does neither; it
recommends disable as the interim state and migrate as the target.

### 5.6 Credential hygiene gap

```
configs/binance.json (plaintext, gitignored) + DAMAR_BINANCE_KEY/_SECRET env
  -> read directly by binanceService.js getters
  -> raw value enters the HMAC signing path
mask() masks ONLY the configView() display path
Not in src/runtime/vault. No SecretRef anywhere in the finance cluster.
```

`src/runtime/vault/ref.js` already provides exactly the opaque-reference
mechanism the brief requires; the finance cluster simply does not use it.

### 5.7 Duplicate substrates that Wave 9 must not multiply

| Kind | Existing instances | Wave 9 rule |
|---|---|---|
| Capability registry | `capability/registry/registry.js`, `capability/capabilityRegistry.js`, `autonomy/CapabilityRegistry.js` | use the canonical registry only; add none |
| World / environment model | `world/WorldModel.js`, `autonomy/EnvironmentModel.js` | use World Model; add none |
| Checkpoint store | `runtime/recovery/checkpoint.js`, `autonomy/CheckpointSystem.js` | use `runtime/recovery`; add none |
| Verification | `action/verification/*`, `core/verify/VerificationEngine.js` | extend `action/verification`; add none |
| Tool registry | `core/tools/ToolRegistry`, `ai/tools/AIToolRegistry` | ADR-007 single chain; add none |

---

## 6. Dependency matrix summary

```
SUBSTRATES_CLASSIFIED   34

FROZEN                   1    closed capability kind vocabulary (S5)
STABLE                  17    authority, canonical execution, registry, graph,
                              verification, compensation, replay, audit,
                              experience, world model, cognition, manager,
                              pandawa, vault, presence, interaction bus,
                              composition root
W8_PENDING               6    extension kernel, device identity, W8 L1/L3/L5,
                              FG-03 workstream
W9_OWNED                 1    change detection (S18)
EXTERNAL                 3    external providers, exchange, owner
BLOCKED                  6    governed mode, ungoverned substrate,
                              W8 L2/L4/L6/L7
                        ----
                          34
```

Counts are primary class per substrate, re-derived from the matrix's §1.1
table. Wave 9 separately owes **contract-level design** on six substrates it
does not own (manager planner slot, vault usage, presence signal, composition
root, provider contract, financial contract) - see the matrix §4.1. The honest
summary is: one substrate created, six contract surfaces designed, six blocked.

Classes are the brief's own set. Two related rules are adopted from Wave 8's
already-ratified vocabulary rather than invented: ADR-06's *"confidence is
computed, never assigned"* (quoted verbatim in the Wave 8 frozen contracts for
probe `gain`), and Wave 8's sensor/fact discipline that an unverifiable fact is
reported as `unknown` rather than dropped or assumed favourable. The tokens
`UNKNOWN != AVAILABLE` and `PROVIDER AVAILABILITY != ASSUMED` are Wave 9's own
phrasing of that second rule, not quotes from a Wave 8 document.

---

## 7. Invariants established

Adopted verbatim from Wave 8 (no re-coining):

```
OBSERVATION != EXECUTION AUTHORITY      SENSOR INPUT != FACT
SENSOR SOURCE != TRUST                  PERCEPTION != FACT
INFERENCE != FACT                       CONFIDENCE != AUTHORITY
REMOTE OBSERVATION != LOCAL TRUTH       NODE MEMBERSHIP != SENSOR TRUST
STATE CONVERGENCE != TRUTH              PERSISTED STATE != LIVE AUTHORITY
MEDIA READ != FORMAT VALIDITY           CAPABILITY AVAILABILITY != AUTHORITY
WORLD MODEL != ROOT AUTHORITY           SIMULATION != REALITY
PREDICTION != FACT                      SPATIAL ESTIMATE != AUTHORITY
DEVICE PRESENCE != ROOT IDENTITY        VALID SHAPE != TRUSTED ORIGIN
```

Added by Wave 9, each in the same negative form. This is the same 15-invariant
canonical enumeration as `wave9-recon.md` §11, quoted atomically so the two
cannot drift:

```
AFFORDANCE              != CAPABILITY AUTHORITY
CAPABILITY              != AUTHORITY
CAPABILITY AVAILABILITY != AUTHORITY
UNKNOWN                 != AVAILABLE
DESIRE                  != OBJECTIVE
OBJECTIVE               != AUTHORITY
GOAL                    != AUTHORITY
PLAN                    != AUTHORITY
MODEL OUTPUT            != AUTHORITY
PROVIDER RESULT         != AUTHORITY
FINANCIAL CAPABILITY    != FINANCIAL AUTHORITY
PRESENCE SIGNAL         != EXECUTION AUTHORITY
TOOL RETURN             != REAL-WORLD EFFECT
PROVIDER RESPONSE       != VERIFIED STATE
PROVIDER AVAILABILITY   != ASSUMED
```

Of these 15: **three are already enforced by existing substrate**
(`CAPABILITY != AUTHORITY` via `kinds.js`; `CAPABILITY AVAILABILITY != AUTHORITY`
and `UNKNOWN != AVAILABLE` via `availability.js`), **one has a doctrinal
precedent** without code enforcement (`MODEL OUTPUT != AUTHORITY`, mirroring
ACC-C0's "MODEL MAY NOT DEFINE THE SELF" and the Pandawa law
`MODEL CLAIM != AUTHORITY`), and the **remaining eleven are new to Wave 9** -
including `AFFORDANCE != CAPABILITY AUTHORITY`, whose string does not appear
anywhere in `src/` at the base SHA.

The 18 laws above and these 15 overlap in exactly one entry
(`CAPABILITY AVAILABILITY != AUTHORITY`); together they are the full Wave 9
vocabulary.

### 7.1 Canonical chain, confirmed singular and unchanged

```
Interaction / Intent
  -> RuntimeHost -> InteractionBus -> Damar Manager
  -> ActionIntent -> Authority Gate -> Capability Registry / Graph
  -> CanonicalCapabilityExecution
  -> Tool / Driver / Actuator -> Verification -> Replay / Durability
  -> Durable Audit Acknowledgement -> Experience
```

`Replay / Durability` is the canonical `state update` stage and falls **after**
`Verification`, not before the actuator; an earlier revision of this rendering had
it in the wrong position (see `wave9-recon.md` §11 and the note there).

Wave 9 contributes decision and observation layers only. It appears nowhere in
this chain.

---

## 8. Wave 8 compatibility gate

```
WAVE8_CERTIFIED              = NO
FINAL_CENSUS                 = NOT 0/0/0  (152/62/4; census oracle under repair)
TWO_CONSECUTIVE_CLEAN_AUDITS = NO
EXACT_SAME_FINAL_SHA         = N/A - no integrated SHA exists
NO_MUTATION_BETWEEN_AUDITS   = N/A

W9_PRODUCTION_GATE: WAITING_FOR_WAVE8_CERTIFIED = YES
```

Audit state per lane:

| Lane | State |
|---|---|
| W8-L4 | R7 CLEAN (0/0/0), R8 fresh-process same SHA zero code findings. Strongest evidence in the wave. |
| Wave 8 legacy/ToolBus remediation | Loop terminated at `a7399a1` with **"AUDIT PENDING (budget exhausted)"** - ended by budget, not convergence. |
| W8-L1 | Rounds r2-r13 present; no certification marker. |
| W8-L2 | Findings closed; implementation NO (FG-03). |
| W8-L3/L5 | Findings closed; implementation YES; unmerged. |
| W8-L6, W8-L7 | Not implemented, therefore not auditable. |

Wave 9 dependencies on uncertified interfaces are enumerated in
`wave9-wave8-compatibility-gate.md` §4 (R1-R9), with R8 the most consequential:
the base SHA carries the **pre-hardening** replay/durability substrate.

---

## 9. PREP violations check

Every item the brief forbids until Wave 8 is certified:

| Forbidden | Status |
|---|---|
| production actuator enablement | not done |
| production autonomous execution | not done |
| Authority Gate modification | not done |
| Damar Manager execution-semantics modification | not done |
| CanonicalCapabilityExecution modification | not done |
| replay/durability substrate modification | not done |
| Verification authority modification | not done |
| Audit authority modification | not done |
| production driver/tool invocation | not done |
| financial transaction execution | not done |
| crypto autoExecute enablement | not done |
| Wave 9 capability registration into production paths | not done |
| bypassing Wave 8 contracts with temporary direct paths | not done |

Nothing from the brief's NOT-ALLOWED list was performed. The allowed list was
used in full.

---

## 10. Independent audit log

Auditor failover order: Claude -> Codex -> fresh OpenCode audit session -> any
other configured capable model. A limit/quota/error is a failover trigger, not
a reason to stop.

### Round 1

```
AUDITOR_REQUESTED         = Claude Code (fresh session, read-only)
AUDITOR_USED              = Claude Code
FRESH_SESSION             = YES
FAILOVER_REASON           = none
TARGET_SHA                = 8699488090eeb5b9b3656a909d06d6b792f625a1
TREE_MUTATED              = NO
P0                        = 0
P1                        = 0
P2                        = 4
ADVISORY                  = 1
W9_PREP_ARCHITECTURE_CLEAN      = YES
W9_FINANCE_PREP_CLEAN           = YES
W9_W8_DEPENDENCY_GATE_CLEAN     = YES
W9_PREP_READY                   = NO  (4 P2 survived no-zero-tolerance bar)
```

Four P2 findings and one advisory were raised. All four were independently
reproduced before editing, then repaired:

| ID | Finding (verified) | Repair |
|---|---|---|
| DOC-FILECOUNT-01 | `wave9-claude-audit-prompt.md` said "14 files"; actual 15 | corrected to 15 |
| DOC-TRACE-02 | `PROVIDER AVAILABILITY != ASSUMED` was in the recon and report invariant lists but had no row in the test traceability table, making the table's own completeness claim false | added the row; table scope now stated explicitly and re-verified against both canonical lists |
| DOC-AUTHTOKENS-03 | three documents claimed their forbidden-field lists were rejected "exactly as `src/action/intent.js`" but reproduced only 17-20 of the real 26 tokens, omitting 9 (`authorisation`, `permissions`, `approve`, `ownerapproved`, `administrator`, `superuser`, `trust`, `privileged`, `roles`) | all three now name `INTENT_AUTHORITY_TOKENS` as the authoritative imported set and declare hand-copying defective. Two of them (`wave9-open-world-contract.md`, `wave9-objective-contract.md`) also reproduce the full 26; `wave9-financial-execution-prep.md` deliberately cites the import and does *not* re-list them, which is the safer choice and is the recommended pattern |
| DOC-CITATION-04 | `tests/cognition/accSecurityBoundary.test.js` cited twice; no such file exists. Real enforcer is `tests/cognition/accAutobiographySubstrateSecurity.test.js` (`DEP-DIR` test, line 167) | both citations corrected; every other test-file citation in the 15 documents re-checked and confirmed to exist |

Advisory `OBS-BRANCH-DRIFT-01` (a Wave 8 lane head advanced by a further
"census repair 3" commit) was accepted as expected drift in a live uncertified
lane. Response: Wave 8 lane heads are now explicitly labelled
point-in-time observations rather than durable facts, in `wave9-recon.md` §6.2
and `wave9-wave8-compatibility-gate.md` §2.4, so a later round cannot grade
them as stale-SHA defects.

The same round also returned six **missing adversarial cases**, which were
added as A25-A30 rather than deferred: resource exhaustion via contract/plan
payload (the declared `BOUNDS` were never attacked), TOCTOU across concurrent
objectives on shared budget/account, backward clock adjustment reopening an
expired window, Unicode/homoglyph confusables defeating allowlist string
equality, plan-graph tampering between L3 proposal and per-node gate
evaluation, and cross-principal signal bleed. Audit scope 3's named separations
`GOAL != AUTHORITY`, `MODEL OUTPUT != AUTHORITY` and
`PROVIDER RESULT != AUTHORITY` were also found incompletely stated and are now
in the objective contract with their own traceability rows.

Audit round 1 found **no P0 and no P1** across all twelve scopes, including the
production-boundary, architecture-consistency, finance and Wave 8-dependency
scopes. The auditor independently re-derived the diff (pure additions, 15
files, zero production files), the substrate counts, the finance line
citations, the census counters and the base-SHA derivation.

### Round 2

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode (plan agent, read-only), model claude-sonnet-5
AUDITOR_MODEL             = jembatanai/anthropic/claude-sonnet-5
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code hit its session limit; Codex CLI returned
                            HTTP 401 (invalidated OAuth token). Third option in
                            the failover order used.
TARGET_SHA                = fb04ec0f776d03a608d0aa26e09baeca50f23142
TREE_MUTATED              = NO
VERDICT                   = INCOMPLETE (auditor runtime limits mid-run)
```

Round 2 did not reach a verdict, so it is **not** a passing round. It did
produce verified leads, each independently reproduced before editing:

| Lead | Verified as | Repair |
|---|---|---|
| `src/authority/provenance.js` cited, file absent | real; the file lives at `src/authority/ownerTrust/provenance.js` (with `reservation`, `continuity`, `proof`, `trustAuditGate`) | citation corrected to brace form |
| B2 "four types" over a five-row table | real | corrected to five |
| A2 "eight required questions" for 9 rows | real | corrected to nine |
| L5 §3 "eight required capabilities" for 9 rows | real | corrected to nine |
| test-plan §2.1 "(24 in total)" over 15 rows | real | corrected to the A-range |
| architecture §3 "four new layers above" for 8 lanes | real | restated as eight lanes in four tiers plus two bands |
| test-plan §3 "11-token list, eight of which" | real (stale after the round-1 unification) | restated as the 15 design invariants |
| prep-report §1 "All eight commits" | real (12 commits on the branch) | made count-free |

The lead that mattered most was the path one: it prompted a full re-derivation
of **all 118 distinct `src/` paths** cited across the 15 documents. Exactly one
did not exist. That re-derivation is now part of the standing check list for
every round.

### Round 3

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode (plan agent, read-only), model claude-sonnet-5
AUDITOR_MODEL             = jambatanai/anthropic/claude-sonnet-5
FRESH_SESSION             = YES
FAILOVER_REASON           = same as round 2 (Claude session limit)
TARGET_SHA                = d6dbea5af52ff3e00e7f2a85492891ac5263f42c
TREE_MUTATED              = NO
P0                        = 0
P1                        = 0
P2                        = 8
ADVISORY                  = 5
W9_PREP_ARCHITECTURE_CLEAN  = YES
W9_FINANCE_PREP_CLEAN       = NO   (one P2 in the finance counts)
W9_W8_DEPENDENCY_GATE_CLEAN = YES
W9_PREP_READY               = NO
```

Round 3 completed 39 verification steps and then hit the auditor's runtime
limit before writing its report; it was resumed in the same session with an
instruction to report only what it had already gathered, and it produced a full
verdict. Eight P2s, all independently reproduced before editing:

| ID | Finding (verified) | Repair |
|---|---|---|
| DOC-COMMITSEQ-12 | the commit enumeration listed 8 while the branch has 12; the omitted four included the gate, the report and both repair commits | enumeration replaced with the grouped `git log` history, explicitly not a fixed count |
| FIN-UNGOVERNED-COUNT-7 | §2.1 said `UNGOVERNED 6` while its own parenthetical enumerates 7 and the classification table carries 7 | corrected to 7; the table's `crypto_prepare_order` row was also promoted to `UNGOVERNED` so the table and the count agree rather than merely both saying 7 |
| FIN-THREATS-COUNT-15 | "Fifteen required threat classes" over a 20-row table, contradicting prep-report's "20 threats" | corrected to twenty |
| RECON-TESTS-DIRCOUNT-44 | "44 directories" for a tree with 43 direct / 65 recursive | corrected to 43 direct (65 recursive) |
| AUDITPROMPT-STALE-COUNTS-18-13 | the audit prompt still said "18-row" traceability table (23 rows) and "other 13 documents" (14 others) | both corrected; the row reference made count-free |
| PREP-OBJ-SEPS-4 | deliverables table said "4 separations" for a 7-separation contract | corrected to 7 |
| PREP-AUTHTOKENS-REPAIR-CLAIM | the round-1 repair record claimed "all three reproduce the full 26" when the finance document deliberately does not re-list them | record corrected to two reproduce / one cites the import |
| MATRIX-MANAGERB-WIRED-LINE | S2 and S6 both cited `managerBootstrap.js:1088`, which is the lane2 line; lane3 is 1089 and lane4 is 1090 | each corrected to its own line |

Five advisories were accepted; four were actioned because each named a real
weakness rather than a preference:

| ID | Advisory | Action |
|---|---|---|
| TOKEN-LIST-EXACT-MATCH-GAPS | the canonical matcher is exact-key, not containment, so `entitlement`/`delegated`/`signer`/`witness` pass it | matching rule stated in both contract documents; those containment forms added to Wave 9's extra authority set |
| FIN-SECRET-LIST-CAVEAT | the secret-shaped list missed sibling spellings and pointed at an unnamed "secret set" | sibling forms added; the document now states plainly that **no name-based secret set exists** in the substrate (`vault/redact.js` is value-based) so the name list is the weaker control and §4.1's "no field may hold a value" is the strong one |
| PROVIDER-DEGRADED-CONDITIONAL | `DEGRADED` was the only state whose usability was delegated to the node with no contract | new rule 5: `DEGRADED` fails closed unless the node carries an explicit `toleratesDegraded` acknowledgement; added to `PlanNode` and to the self-check |
| MATRIX-LEGEND-LETTER-S5 | the matrix legend conflated substrate class with lane-need state | legend restated as lane-need state, with the S5 divergence explained explicitly |
| OBS-BRANCH-DRIFT-STILL-LIVE | "newest Wave 8 lane head" was false as written; the branch had advanced again | reworded to "the head observed at PREP time" everywhere a head SHA is named |

Round 3 also returned **ten further missing adversarial cases**, added as
A31-A40 rather than deferred: durable-acknowledgement write failure at ACT
time, inbound provider-event replay, credential revocation mid-plan,
compensation failure, a well-formed success bound to the wrong account,
a replan racing an in-flight node, observation-flood abuse against L1,
reservation cleanup on termination, distributed clock skew, and `DEGRADED`
without a tolerance declaration.

Round 3 found **no P0 and no P1** across all twelve scopes, and rated the
architecture and Wave 8 dependency gate clean.

### Round 4 (two sessions, split by scope)

Round 3 stalled mid-run because its scope was too wide for one session's step
budget. Round 4 was therefore split: session A took scopes 1-6 and section R,
session B took scopes 7-12 and the finance half of section R.

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode (plan agent, read-only), model claude-sonnet-5
AUDITOR_MODEL             = jambatanai/anthropic/claude-sonnet-5
FRESH_SESSION             = YES (two independent sessions, neither the executor's)
FAILOVER_REASON           = Claude session limit (unchanged); Codex auth still invalid
TARGET_SHA                = 77996b7a1713971691b1c654744246e86725ccd8
TREE_MUTATED              = NO (both sessions)

session A: P0=0  P1=1  P2=6  ADVISORY=1   W9_PREP_ARCHITECTURE_CLEAN=NO
session B: P0=0  P1=0  P2=2  ADVISORY=2   W9_FINANCE_PREP_CLEAN=NO
                                          W9_W8_DEPENDENCY_GATE_CLEAN=YES
```

**Round 4 found the first P1 in four rounds**, and it is a genuine
architectural defect rather than a documentation one:

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| OBJ-RISKCLASS-CALLER-DERIVED | **P1** | The flagship "model invents authority" control derived `riskClass` from `capabilityRequirements` - a field **the planner authors**. A planner under-declaring consequence would obtain a lenient gate: verbatim the defect the section quotes Wave 8 as forbidding. Also not implementable (no total order over `RiskClass`, no combine rule) and referencing a field the objective contract did not own. **The first repair was itself defective; see Round 5** | §3 rewritten against the **actual** descriptor shape and API (`KNOWN_FIELDS` in `descriptor.js`; `registry.get(idOrRaw)`), requirement reduced to `{need, capabilityId, kind?, note?}` so there is no risk field to under-declare, coverage union closes the omission vector, unknown tokens fail closed to the ceiling, derived class must fit `riskBudget.maxRiskClass`. Full detail in the Round 5 section |
| OWLC-BUDGET-SPENTREMAINING | P2 | The contract both **required** `spent`/`remaining` in the `budget` shape and **forbade** those identifiers as caller inputs - an implementer must guess which rule wins, and the permissive reading is "model invents budget" | `budget` reduced to `{unit, max, hardStop}` and `riskBudget` to `{maxRiskClass, cumulativeRiskAllowance}`; accounting moved to a derived read-model; new §2.1.1 states the split |
| FIN-UNGOVERNED-SELFCHECK-6 | P2 | §9 still said `UNGOVERNED = 6` after round 3 fixed §2.1 to 7 - the same document contradicting itself on the number round 3 was raised to fix | self-check made count-free (§2.1 owns the count) |
| RECON-TRACKEDFILES-2376 | P2 | "Tracked files at base: 2376" vs `git ls-tree` = 2445 | corrected to 2445 with the deriving command |
| TESTPLAN-INVARIANT-COUNT-18 | P2 | §5 self-check said "18/18" 28 lines after §3 stated 23 | made count-free, pointing at §3's own completeness check |
| MATRIX-S22-SESSIONCONTINUITY-PATH | P2 | S22 brace form included `interactionBus/sessionContinuity.js`, which does not exist (the module is `src/runtime/sessionContinuity/**`) | removed from the brace and re-pointed |
| AUTHTOKEN-LIST-RESIDUAL-GAP | P2 | Both documents correctly state the matcher is exact, then supply lists that still miss the highest-value evasion forms (`isAuthorized`, `approvedByOwner`, `grantedBy`, `clientSecret`, `private_key`, `credential`, `accessKey`) | added to both added-lists; the two limits of a name list stated explicitly, with the strong control named |
| PROVIDER-SM-DIAGRAM-INCOMPLETE | ADVISORY | the diagram drew only `UNKNOWN --probe--> *`, so freshness-expiry back to `UNKNOWN` was absent and an implementer could build a one-shot machine | expiry and re-probe edges added |
| FIN-INVARIANT-STRINGS-INCOMPLETE | ADVISORY | §0 stated only two separations while the lane relies on five finance-specific forms | all five added to §0 with a mapping table, each given a §9 self-check row |
| CANONICAL-CHAIN-RENDERING-DIVERGENCE | ADVISORY | three documents rendered the chain three ways, each calling its copy "byte-for-byte"/"exact" | recon §11 declared the normative rendering; the other two labelled as compressions |

Both sessions independently confirmed the production diff is empty and the tree
unmutated, and session B re-derived every finance `file:line` citation as exact.

Round 4 also returned eleven further missing adversarial cases and one
testability gap. Rather than defer them, A41-A45 were added to the test plan
(risk-class under-declaration, caller-supplied accounting, authority-reference
reuse across principals, containment/camelCase evasion, `toleratesDegraded`
flipped post-decision), and L2-12..L2-16 were added to the lane inventory so
the P1's repair is itself testable - the finding was not closed by prose alone.

### Round 5 (two sessions, split by scope)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode (plan agent, read-only), model claude-sonnet-5
AUDITOR_MODEL             = jambatanai/anthropic/claude-sonnet-5
FRESH_SESSION             = YES (two independent sessions; neither is the executor's)
FAILOVER_REASON           = Claude session limit (unchanged); Codex auth still invalid
TARGET_SHA                = ece038c44ac959f026a5d4f31ff7cd8477a04df7
TREE_MUTATED              = NO (verified by the session that completed)

session A (scopes 1-6): P0=0  P1=2  P2=6  ADVISORY=2
                        W9_PREP_ARCHITECTURE_CLEAN=NO
                        P1_REPAIR_SOUND=NO
session B (scopes 7-12): INCOMPLETE - produced no verdict; its scope is carried
                        into round 6 unfilled and is NOT counted as passed
```

Round 5's verdict on the P1 repair was **NO**, and it was right. It found that
the round-4 repair had traded one ungrounded claim for another, and that even
after that was corrected the control still took caller-influenced input.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| OBJ-RISKCLASS-REPAIR-INVALID | **P1** (carried from round 4) | The round-4 repair named descriptor fields (`consequence`, `reversibility`, `externalEffect`, `movesValue`) that **do not exist** on a real `CapabilityDescriptor`, and an API (`capabilityRegistry.descriptorFor`) that does not exist. A real descriptor is `{schemaVersion, id, kind, provider, source, operations[], requirements[], effects[], availability, dependencies[], metadata, description, registeredAtMs}` and the read API is `registry.get(idOrRaw)`. The "repaired" derivation therefore read fields that are not there - the same ungrounded-claim class as the original defect | §3 rebuilt against the real shape and API; `Affordance` comment corrected (its `reversibility`/`externalEffect` are Wave 9-computed, not registry fields) |
| OBJ-RISKCLASS-OMISSION | **P1** | Even with real fields, the derivation iterated only the planner's `capabilityRequirements`. A planner could leave a high-consequence capability **out of the list** while still naming it later, and the derived class stayed low. Omitting is the same lever as under-declaring, one indirection out: the P1's vector had moved, not closed | new §3.1.1: `COVERAGE` = requirements ∪ `allowedCapabilities` ∪ the plan's node ids, and `allowedCapabilities ⊆ requirements` is a **formation precondition**; the class is re-derived per plan |
| FIN-RISKCLASS-SECOND-DERIVATION | **P1** | The finance lane defined the **same field differently**: `riskClass` "derived from `operation` + `asset` + `destination` + amount vs. budget" (§4.1) - intent operands, not descriptor data - while §0/§9 of that document said "from the registry". Two incompatible derivations, and the lane document is where field 14 lives | §4.1's caller-authored derivation deleted; field 14 points at objective-contract §3 and states operands are annotations, never inputs |
| OBJ-FAILCLOSED-BELOW-CEILING | P2 | Fail-closed defaulted to `IRREVERSIBLE` (rank 3) while `FINANCIAL` (rank 4) was declared the maximum, so an unclassified value-moving capability could never reach the strictest class; and `KIND_FLOOR`'s duty to "map a value-moving kind to FINANCIAL" was vacuous - the kind vocabulary has no value-moving kind | unknown tokens now default to the **ceiling** (`FINANCIAL`); §3.2 states plainly that consequence lives in `effects`/`operations`, not `kind`, and that `KIND_FLOOR` cannot detect value movement; §3.5 states the operational price (an unclassified token forces a `FINANCIAL` budget or an invalid objective) and makes table completeness an enablement precondition |
| OBJ-INPUTTABLE-VS-FORMULA | P2 | §3.1's input table listed `provider`/`source` but the formula did not read them | table reduced to what the formula computes; `provider`/`source` explicitly excluded with reason |
| OBJ-GET-NULL-VS-THROW | P2 | `registry.get` calls `canonicalCapabilityId` first, which **throws** for a malformed id rather than returning `null`, so the documented `null`-only branch did not match the API | both "rejected" and "absent" are now the specified unresolved path |
| AUTHTOKEN-CAMELCASE-DEAD-ENTRIES | P2 | The tokens added to close the round-4 gap **cannot fire**: the matcher lower-cases the key before an exact set lookup, so a stored entry `isAuthorized` can never match. The objective list also omitted the secret forms the test plan cited, and the three lists disagreed | all added tokens stored and matched lower-cased, lists aligned, `L2-07` repointed; the strong control named as the guarantee, not the name list |
| FIN-UNGOVERNED-TABLE-COUNT | P2 | §2's table carries **eight** UNGOVERNED-marked rows while §2.1 states 7 - round 3's repair note claimed they agreed; they did not | table and count reconciled to 8 with the service-level row named |
| PREP-R5-RECORD-INCONSISTENT | P2 | The round-5 record contradicted itself ("round 5 caught it" vs "self-catch"), attributed the second P1 to round 4, and left a dangling sentence with its enumeration deleted | record rewritten; the "Four rounds" claim and the dangling clause corrected |
| L5-RISKBUDGET-THIRD-NAME | ADVISORY | `GoalState.riskBudget` is `{allowance, consumed}` - a third spelling | renamed to the contract's names |
| CAPABILITY-SET-NAME-DIVERGENCE | ADVISORY | the same two sets are named `allowedCapabilities`/`prohibitedActions` and `allowedCapabilitySet`/`forbiddenCapabilitySet` | mapping stated explicitly in both contracts and in §3.7 |

**How to count this table against its header.** The header says `P1=2` for round 5
because that is how many P1 findings **that round newly raised** - and that matches
the round-5 verdict file, which carries exactly two `SEVERITY: P1` blocks
(`OBJ-RISKCLASS-OMISSION`, `FIN-RISKCLASS-SECOND-DERIVATION`). The table lists
**three** P1-severity rows, because it also carries the round-4 P1
(`OBJ-RISKCLASS-REPAIR-INVALID`) as re-assessed rather than newly raised - the
round-5 verdict file records that item under `SECTION_R` as
`OBJ-RISKCLASS-CALLER-DERIVED (P1) - STILL_OPEN`, not as a fresh finding. That row
is tagged `**P1** (carried from round 4)` for exactly this reason.

An earlier revision tagged it plain `**P1**`, so a mechanical count of P1 rows in
this table returned 3 against a header of 2 - a real inconsistency, found in round
14, and the same hand-assembled-summary drift as the rest of this log's findings.
The distinction the tag now carries is **raised-this-round versus carried-open**,
and it is the distinction the header counts.

**A note on the two-session split.** Round 5 ran as two independent sessions
because rounds 3 and 4 both stalled a single session mid-run. Session A
completed and produced the verdict above. **Session B (finance, credentials,
Wave 8 dependencies, tests/eval, document consistency) produced no verdict at
all** - it exhausted its budget before reporting. Its scope is therefore
**unfilled**: the finance and Wave 8 scopes carry the last *completed* verdict from
round 4 (session B, P2=2), and no round had yet returned a clean verdict for
scopes 7-12. That is stated rather than papered over, because a scope with no
verdict is not a scope that passed.

An earlier revision of this paragraph said session B's failure was "exactly as in
rounds 2 and 4". **Round 2 produced no verdict; round 4's session B did** - it is
the completed verdict the next sentence relies on, and it is stored in full at
`docs/wave9/audit/round-04b-verdict.md`. The comparison to round 4 was false when
written, not merely stale, and it is the class this log keeps finding: a claim
about the audit trail contradicted by the audit trail.

This is the honest limit of the failover arrangement: the read-only `plan`
agent on the available replacement model reliably completes a six-scope pass and
does not reliably complete a twelve-scope one, so every round so far has had to
be split, and the second half has failed every time. Round 6 runs session B's
scope **alone and first**, with no other work in the same session.

### Round 6 (scopes 7-12 alone)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode (plan agent, read-only), model claude-sonnet-5
AUDITOR_MODEL             = jambatanai/anthropic/claude-sonnet-5
FRESH_SESSION             = YES (the executor's session is not the auditor's)
FAILOVER_REASON           = Claude session limit (unchanged)
TARGET_SHA                = 1b10e0aa2f533ea95fced72c16a97e04c559cbea
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 4/6 examined (7, 8, 9, 10; 12 partial; 11 NOT examined)

P0                        = 0
P1                        = 0
P2                        = 2
ADVISORY                  = 2
W9_FINANCE_PREP_CLEAN     = NO   (one P2)
W9_W8_DEPENDENCY_GATE_CLEAN = YES
W9_CREDENTIALS_CLEAN      = YES
W9_SESSION_B_SCOPES_CLEAN = NO
```

Round 6 was the first session to give scopes 7-12 a **completed** verdict. It
stalled once mid-run and was resumed in the same session with an instruction to
report from what it had; it then produced the verdict above, which is the
procedure that rescued rounds 3 and 5 as well.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| P7-CREDREF-REQUIREDNESS | P2 | The provider contract typed the field `credentialRef: SecretRef \| null` while §4.1 called it "a required contract field rather than an optional one" - two documents-consuming parties could read it opposite ways, and a null-tolerant financial provider weakens the one field scope 9 says Wave 9 converges on | nullability made explicitly **per kind** (new §3.2): non-null **required** for `financial` and `cloud`, optional for kinds that do not authenticate; a `financial` provider declaring `null` is a contract violation and fails closed; §4.1 and the self-check repointed |
| P8-RISKCLASS-LOOKUP-KEY | P2 | The rewritten risk-class rule keys the derivation on "the intent's capability id" - but `FinancialActionIntent` had **no** `capabilityId` field. The safety-critical step that decides human-presence/authorization had no specified lookup key on the object being classified. The session flagged this itself as the highest-risk residual, because it is the section rewritten twice | field 19 `capabilityId` added to `FinancialActionIntent` as REQUIRED, named as the derivation's lookup key and the reason it exists; class re-derived at confirm time; `L4-01` and the field count updated 18 -> 19 |
| P10-NEWEST-COMMITS-CLAIM | ADVISORY | "The three newest IW1 commits ... are ca76da3, 6a2a25c, ca303c1" is false: the lane has advanced, and those three are not its newest three. The section's conclusion survives, so wording only | reworded to the census-oracle repair *series* observed at PREP time, with an explicit statement that any "newest commit" claim is a point-in-time observation; the same claim in `wave9-prep-report.md` §5.4 aligned |
| P7-MISCONFIGURED-NO-EXIT | ADVISORY | Every non-`AVAILABLE` state had a `--re-probe-->` edge except `MISCONFIGURED`, which had none - a reader could not tell whether it was terminal or cleared | added `MISCONFIGURED --config-change--> UNKNOWN` with a note on why it is the one state whose exit is a change rather than a retry |

Each of the four was independently reproduced before editing. The session also
re-verified every finance `file:line` citation as exact (§1.1/§1.3/§1.4/§1.5,
`cryptoBotService.js` 56/59/120/122/128), confirmed `redact.js` **is**
value-based (the claim three documents now rest an argument on), confirmed
`ref.js` builds an opaque `SecretRef`, confirmed the gate asserts no
certification and requires `WAVE8_CERTIFIED=YES`, and confirmed
`planner: null` at `managerBootstrap.js:1094`.

**Scope 11 has now failed five times.** Rounds 2, 3, 4, 5 and 6 each either
stalled before reaching the test/eval scope or reached it with no budget left.
Round 6 reported `SCOPE_COVERAGE = 4/6` and stated plainly that
`wave9-test-plan.md` and `wave9-evaluation-plan.md` were **not opened**, so no
coverage, traceability, finance-isolation or A41-A48 verdict is offered for
them. That scope therefore has **no independent verdict at all**, across six
rounds, and it is recorded here as the single largest evidentiary gap in this
track. The traceability row count and invariant coverage are checked by the
executor's own script on every round (see §3's own completeness check and the
recon/report comparison), but an executor-run check is not an independent audit
and is not counted as one.

Round 6's `ROUND4_P2_REDERIVATION` returned `NOT_FOUND`: it could not locate the
text of round-4 session B's two P2s, because that session never persisted them
in this report. They remain un-re-derived. The one round-4 advisory it could
check - the missing freshness-expiry edge in the state diagram - it marked
**CLOSED**, which the tree confirms.



### Round 7 (scope 11 alone, plus repair verification)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode (plan agent, read-only), model claude-sonnet-5
AUDITOR_MODEL             = jembatanai/anthropic/claude-sonnet-5
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude session limit (unchanged)
TARGET_SHA                = b71bd8fb3b12a120992c94bbcc502b703592b401
TREE_MUTATED              = NO
SCOPE11_EXAMINED          = YES  <- the first time in seven rounds

P0                        = 0
P1                        = 0
P2                        = 5
ADVISORY                  = 2
W9_TEST_PLAN_CLEAN        = NO
W9_EVAL_PLAN_CLEAN        = YES
RECENT_REPAIRS_SOUND      = PARTIAL
```

Round 7 was scoped to **scope 11 alone** with an explicit instruction to reach a
reportable state early, because five prior sessions had failed there. It worked:
scope 11 now has a verdict, the evaluation plan is clean, and the test plan has
five P2s. The audit-log repairs were verified individually.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| TESTPLAN-INVARIANT-COUNT-18-RESIDUAL | P2 | The self-check answered the invariant-coverage question "Yes - §3, **18/18**" while §3 itself says 23. Round 4 had fixed this line, and **round 5 lost the fix**: `git show d9d5bc7` shows the corrected line, `1b10e0a` shows the old one. Worse, the audit log claimed the repair had been applied | line made count-free again, pointing at §3; the round-5 loss is now on the record |
| FIN-SECRET-LIST-CAMELCASE-DEAD-ENTRIES | P2 | The round-5 repair claimed "all added tokens stored and matched lower-cased", but only the *authority* tokens were converted. The finance document's **secret-shaped** and externally-computed lists still held camelCase entries (`apiKey`, `privateKey`, `refreshToken`, `presenceSatisfied`, ...) that can never match a lowercasing matcher - dead entries that looked like coverage | all finance tokens lower-cased; the prose that spelled them in camelCase rewritten to name the lower-cased form actually stored. The `A44` expectation is now satisfied |
| ID-WHITESPACE-EDGE-CLAIM-FALSE | P2 | The contract and attack `A46` both asserted that `canonicalCapabilityId` **throws** for a whitespace-edged id. It does not: it calls `raw.trim().toLowerCase()` *before* validating, so `"  foo  "` is normalised and resolved. A test written against "the real API" still asserted a rejection the real API does not perform | contract corrected to the real throwing set (non-string, over-length, **internal** whitespace, malformed dot, reserved segment) with the trim behaviour stated; `A46` updated to assert the trim, not a throw |
| A43-UNSUPPORTED-PRINCIPAL-BINDING | P2 | Attack `A43` expected "`authorityReference` is bound to the objective's `principal`; reuse across principals is refused at the gate" - a rule **no contract stated**. The test asserted behaviour that did not exist in the design | the rule was genuinely missing, so it was added to objective-contract §6 as two negative rules (**principal binding**, **no cross-principal reuse**) rather than weakening the test. The test now tests a stated control |
| TRACEABILITY-SCOPE-DECLARED-TWO-SETS-THREE-PRESENT | P2 | The scope paragraph said the table "traces **two** sets", but the table has 23 rows: 15 design + 1 inherited + 7 operational. The paragraph under-counted its own table by the operational group and contradicted `wave9-recon.md` §11 | paragraph corrected to three sets (15 + 1 + 7 = 23), matching recon §11 |
| PAPER-PROVIDER-ASSERTED-NOT-SPECIFIED | ADVISORY | "The paper provider is the only provider reachable from this suite" (L4-24) is the test that is supposed to guarantee no real-money path - but M9 names a paper provider without specifying it. Every L4 test and eval D9 rest on an artifact with no contract | new finance §7.0.1 specifies what M9 must produce: probe states covering the whole state machine, order lifecycle with partial/ambiguous injection, named fault-injection points, and a provable no-network isolation property |
| DESCRIPTOR-SHAPE-ATTRIBUTION | ADVISORY | §3.1 attributed the whole constructed descriptor shape to `KNOWN_FIELDS` and listed `registeredAtMs` among what the derivation "may read"; `registeredAtMs` is set at construction and is not a `KNOWN_FIELDS` member | the input-field list and the constructed shape are now stated separately, with the derivation restricted to `{kind, effects[], operations[]}` |

Round 7 confirmed the good news as well: the evaluation plan is **clean** (13
dimensions, 6 fakes, 8 provider states, all counts agree, every cell `NOT_RUN`
and no cell claims a pass), all four of round 6's repairs are **CLOSED**, and so
are round 5's risk-class repairs - with the one exception of the camelCase fix
above. It also verified every `src/`/`tests/` path citation in both plan
documents and confirmed the 23-row/15-invariant traceability mechanically.

It returned **ten** missing adversarial cases; A49-A57 and L4-25/L5-18 were
added for them rather than deferred - attack count 48 -> 57. Two are notable
because they are gaps a fresh reader saw immediately and six prior rounds did
not: a nominally-independent verification source that is actually controlled by
the party being verified (A49), and audit-ledger forgery, which A31 covered only
as a write *failure* (A50).

**Scope coverage after seven rounds:** only scope 11 was new here. Scopes 1-6
still have no verdict that post-dates the round-5 repairs, and no document
anywhere carries a clean verdict from a round started after its own repair.
Round 7 also demonstrates the cost of the round-5 encoding incident directly:
one of its five P2s was a round-4 repair that round 5 silently reverted.

### Round 8 (first full 12-scope convergence audit)

**The primary auditor became available.** `claude` (Claude Code) now
authenticates on this machine, so this round ran on the requested primary rather
than a failover substitute. Codex remains unusable - its OAuth token is revoked
(`auth error code: token_revoked`, HTTP 401), so the failover chain stopped at
its first working link. This is recorded because it changes the strength of the
evidence: round 8 is the first verdict from a genuinely different vendor, not a
different model on the same serving layer.

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = Claude Code (claude -p, read-only tool allowlist)
FRESH_SESSION             = YES
FAILOVER_REASON           = none needed (Codex skipped: revoked OAuth token)
TARGET_SHA                = 8400162b380a3942b3694f5b9b05b4414347208f
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12  <- the first complete pass in eight rounds

P0                        = 0
P1                        = 0
P2                        = 2
ADVISORY                  = 0
W9_ALL_TWELVE_SCOPES_CLEAN = NO
```

Ten of twelve scopes are clean: production boundary, architecture (barring the
chain-rendering claim), objective/authority separation (barring the riskBudget
ownership error), planner seam, composition, long-horizon, provider, finance,
credentials, and Wave 8 dependencies.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| OBJ-RISKBUDGET-FIELD-OWNERSHIP | P2 | §3.5 called itself a rule about the objective - "An objective also declares `riskBudget.maxRiskClass`" - but `riskBudget` is **not** an `ObjectiveContract` field. This contract's §2 table has 14 fields and none is `riskBudget`; `riskBudget` is field 13 of `OpenWorldAgencyContract`, which labels itself its owner. Implemented literally, §3.5 would either duplicate the field onto the objective (the "two shapes for one concept" defect §3.7 forbids) or run the check at the wrong layer | §3.5 now opens with field ownership, states `riskBudget` is agency-owned, and performs the reconciliation at the **agency-contract** layer. Kept the correction visible rather than silently deleting it, because the field was *used* here while being *owned* elsewhere. `L2-15`/`L2-21` updated to match, and `L2-15` now asserts that `riskBudget` must **not** be found on the objective's own field table |
| RECON-CHAIN-NORMATIVE-MISMATCH | P2 | `wave9-recon.md` §11 called its chain "the normative rendering" and claimed the other four renderings differed only by dropping the Wave 6 routing detail, "neither adds nor removes a stage". Literal comparison fails: `CanonicalCapabilityExecution` and `Replay/Durability` appear in all four other renderings and **nowhere** in recon's own quoted chain, and `cognition/context` is elided without being covered by the stated exception. A self-certification that does not survive checking its own cited text | replaced the self-certification with an explicit **stage mapping table** (role name to substrate name, with the substrate verified in the repo: `CanonicalCapabilityExecution` = dependency-matrix S2, `Replay/Durability` = S8, and `createCanonicalActuationFacade()` production-wired at `managerBootstrap.js:1089`). The accurate claim is now "two stages renamed to substrate identity, one stage name elided", which is checkable |
| TESTPLAN-10-STAGE-CHAIN-COUNT | P2 | (`L8-07`) asserted "the **10-stage** chain is unchanged". No document states a stage count, and the normative chain in recon §11 has neither 10 nor any other stated count. The number matches no reading of the chain | made count-free and re-pointed at the stage mapping: the test asserts the **mapping**, not a number no source contains |

The third P2 was found by the executor while repairing the second - it is
recorded as such, not as an independent finding.

**This round also closed the audit-trail gap that round 6 had tripped over.**
All eight verdicts now live in `docs/wave9/audit/`, verbatim, so a finding can be
re-derived instead of guessed. Round 4 session B's two P2s - previously only
findable in an ephemeral transcript, which is why round 6 returned `NOT_FOUND` -
were **re-derived from the current tree** and both are genuinely closed:

| Round-4B ID | Re-derived at `8400162` |
|---|---|
| `FIN-UNGOVERNED-SELFCHECK-6` | **CLOSED** - the self-check row is count-free, so it cannot drift again; §2.1 states 8 with its members enumerated |
| `RECON-TRACKED-FILES-COUNT` | **CLOSED** - `recon.md:32` reads 2445 with the deriving command inline; independently re-measured as 2445 |

Both are closed because the tree was re-measured, not because a document claims
so. The three open preconditions (`KIND_FLOOR`/`EFFECT_TABLE`/`OPERATION_TABLE`,
the paper provider, Wave 8 certification) are now tracked explicitly in
`docs/wave9/audit/README.md` as **production enablement preconditions** and are
not claimed verified anywhere - which round 8 independently confirmed.

Round 8 returned three further missing adversarial cases (provider state
flapping mid-node, two objectives racing one `riskBudget`, and a classification
table updated between formation and execution). A58-A60 were added rather than
deferred; attack count 57 -> 60.

**Coverage after eight rounds:** 12/12 for the first time, on one SHA, with a
single auditor. That is a materially different kind of evidence from every prior
round, and it is also the reason the remaining two P2s matter: they were found on
the first pass that actually looked everywhere.

### Round 9 (second full 12-scope pass - near-convergence)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = Claude Code (claude -p, read-only tool allowlist)
FRESH_SESSION             = YES
FAILOVER_REASON           = none needed (Codex skipped: revoked OAuth token)
TARGET_SHA                = 7d3774e998c16de39d456fa54f9870ce28ba920e
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12

P0                        = 0
P1                        = 0
P2                        = 1
ADVISORY                  = 0
W9_ALL_TWELVE_SCOPES_CLEAN = NO
```

Eleven of twelve scopes clean, and the P2 count fell from two to one. Both of
round 8's repairs were independently verified **sound**, including the two fresh
sites the prompt pointed the auditor at:

- `objective-contract.md` §3.5 - the `riskBudget` ownership repair holds: the
  objective contract's 14-field §2 table genuinely has no `riskBudget` row, and
  `riskBudget` is open-world field 13. No regression to the objective layer.
- `recon.md` §11 - the stage-mapping table is correct, and all four compressed
  renderings match it (`CanonicalCapabilityExecution` = node/dexec,
  `Replay/Durability` = state update). The repair did not introduce a new
  inconsistency with the documents it was describing.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| FIN-READONLY-COUNT-MISCOUNT | P2 | §2.1 stated `READ_ONLY = 9` and enumerated nine names, **none of which was `crypto_bot_list`** - a tool §2's own classification table tags READ_ONLY on the row `binanceTools #1-#4, #9, #12`. Two lines apart the ADVISORY line used the **opposite** convention (counting `alerts set/remove` as 2, proving the doc bundles-or-splits inconsistently). `EXECUTION_CAPABLE = 3` was likewise inconsistent with `UNGOVERNED = 8`, which counts the service-level order row that `EXECUTION_CAPABLE` omits. The count block was hand-written prose that had drifted from the table it summarises | replaced the hand-written enumeration with a **stated counting rule** (count of §2 table rows whose Class cell names the class; a row naming two classes counts once under each; bundled rows count as one) and regenerated every number mechanically from the table: READ_ONLY 6, ADVISORY 8, SIMULATION 0, EXECUTION_CAPABLE 4, UNGOVERNED 8, LEGACY 0, DISABLED 3. All seven re-derived and matched. Also disclosed the DISABLED 3-rows-vs-4-files distinction the old "4" had silently mixed up |

**This is the third round in a row to find a count defect in this exact
section** - round 3 fixed `UNGOVERNED` in §2.1 while leaving the stale copy in
§9, round 6 reconciled §2.1 to 8 rows, and round 9 found `READ_ONLY`. That
history is the finding: a hand-maintained count beside a machine-readable table
drifts every time the table is touched, and each repair so far had fixed the
*instance* rather than the *mechanism*. Round 9 fixes the mechanism by defining
the counts as derivations from the table, and pins it:

- **`L4-26`** (new) recomputes every §2.1 total from §2's table as a mechanical
  lint, and asserts each class's enumeration is complete - so `crypto_bot_list`
  missing from the prose would now fail rather than pass.
- **`L2-23`** (new) pins §3.5's agency-layer ownership against regression to the
  objective layer - the exact mistake §3.5's own text records an earlier draft
  making, which round 8's auditor noted had been fixed in prose but never
  test-pinned.

Round 9 also returned two further missing-case observations (count
self-consistency, and the bundled-vs-atomic convention drift), both of which
`L4-26` now covers.

**Preconditions:** the auditor independently confirmed that
`KIND_FLOOR`/`EFFECT_TABLE`/`OPERATION_TABLE`, the paper provider, and Wave 8
certification are all marked **not** verified anywhere, and that D9 is honestly
`NOT_RUN, blocked: no simulation provider exists (M9)`.

### Round 10 (convergence pass, third full 12-scope pass)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode read-only `plan` agent, model GPT-5.6
AUDITOR_MODEL             = jembatanai/openai/gpt-5.6-luna
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code hit its session limit (resets 10:40am
                            Asia/Jakarta). Codex unusable: revoked OAuth token.
                            Chain fell through to a fresh OpenCode session.
TARGET_SHA                = a4330db98d61b9c1251d41fdac16d34c9d972947
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12

P0                        = 0
P1                        = 0
P2                        = 2
ADVISORY                  = 0
```

**This round was the convergence test, and it came back negative - but
informatively.** It was the first full pass to examine a tree containing fixes
for every finding raised by a previous full pass. It independently **recomputed
the finance §2.1 counts from §2's classification table** and confirmed all seven
totals match (READ_ONLY 6, ADVISORY 8, SIMULATION 0, EXECUTION_CAPABLE 4,
UNGOVERNED 8, LEGACY 0, DISABLED 3), and it confirmed both new test rows
(`L4-26`, `L2-23`) would genuinely fail if the defects they pin were
reintroduced. That is the round-9 repair independently validated rather than
taken on trust.

Both findings it returned are the **same defect class the last three rounds have
been finding** - a hand-maintained copy asserting it reproduces something
mechanical:

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| AUDIT-README-MISSING-ROUND9 | P2 | `audit/README.md` describes itself as the index of "every independent audit round", but its table stopped at round 8 while `round-09-verdict.md` sat in the same directory. The round-9 commit added the verdict without updating the index, so a reader using the documented index could not discover the most recent verdict | index completed through round 10, and the README now states plainly that **the directory is authoritative and the table is an index into it**, with the check `ls round-*-verdict.md` against the table rather than the table against itself. A verification script now asserts every verdict file on disk has a row |
| PREP-REPORT-STALE-COORDINATES-COMMITSEQ | P2 | §1 stated "The authoritative list is `git log --oneline f397ce4..HEAD`; the enumeration below **is that output**" - but the enumeration was phase-grouped, stopped at `d6dbea5`, and by round 9 the real output had 20 commits ending at `a4330db`. Separately, `END_SHA` carried a literal `3ffff04` from a previous tip, contradicting the same paragraph's own argument that `END_SHA` must not be a literal that invalidates itself | `END_SHA` now carries **no literal value** and says why. The enumeration is relabelled as a **phase-grouped snapshot frozen at `8699488`**, explicitly "not that output and does not claim to be", with audit-repair commits pointed at §10 where they are actually maintained. The false "is that output" claim is deleted rather than re-synced |

The second finding is worth recording precisely because of its shape: the
paragraph had *correctly* reasoned that a stated SHA would go stale, and then
had stated one anyway. The argument and the artifact disagreed, and the artifact
lost.

**Three missing adversarial cases** were added rather than deferred, and notably
all three are *mechanical-document* checks rather than runtime attacks - which is
the honest shape of this track's remaining risk:

- **A61** - the set relations between the three forbidden-token lists
  (objective §6 and open-world §2.1 set-equal; both subsets of finance §4.2;
  all entries lower-cased). The relations were asserted in prose with no test.
- **A62** - an optional-kind provider (`api`/`web-service`/…) whose credential
  *does* resolve being unresolvable later is `MISCONFIGURED`. A33 covers mid-plan
  revocation and A57 a `financial` null; the optional-kind path was untested.
- **A63** - an **omitted** `unknown`/`unverifiable` array versus an empty one.
  A22/A37 cover optimistic-unknown and flood, not silence presented as
  completeness.

Two of the three map directly onto new lint rows: **`L8-08`** (audit index matches
the audit directory) and **`L8-09`** (reported coordinates re-derive from git, with
frozen snapshots required to label themselves). Together with `L4-26`, these are
the first checks in the track that police *documents against artifacts* rather
than behaviour against contracts - and the round-10 findings are exactly what
they would have caught.

Counts: attacks 60 -> 63; L8 tests 8 -> 9.

### Round 11 (fourth full pass; architecture stable, reporting layer not)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode read-only `plan` agent, model claude-sonnet-5
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code still rate-limited (resets 10:40am
                            Asia/Jakarta). Codex unusable: revoked OAuth token.
                            Model chosen DELIBERATELY DIFFERENT from round 10's,
                            so the confirmation is independent rather than a
                            repeat of the same model's reasoning.
TARGET_SHA                = 90650cf6fc98891e91123141145dbca86d15ef27
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12

P0                        = 0
P1                        = 0
P2                        = 3
ADVISORY                  = 0
```

Round 11 was given a different mandate from rounds 8-10: rather than a general
pass, it was pointed at the **recurring defect class** - a hand-maintained prose
copy that asserts it reproduces something mechanical, then drifts from it - and
told to hunt for the instances still present, and explicitly told that finding
nothing was a legitimate result.

It found three, and the hunt also produced the strongest positive evidence the
track has, because it *re-derived by parsing or recomputation* rather than by
reading:

| Re-derived independently | Result |
|---|---|
| `wave9-dependency-matrix.md` §4 summary totals from §1.1's 34 rows | FROZEN 1 / STABLE 17 / W8_PENDING 6 / W9_OWNED 1 / EXTERNAL 3 / BLOCKED 6 = 34. **All match**, and prep-report §6 reproduces the same six numbers with the same membership |
| Finance §2.1 all seven totals from §2's table | **All match** (READ_ONLY 6 … DISABLED 3), including the "3 rows / 4 files" distinction |
| Three forbidden-token lists' set relations | objective §6 = 25 unique, open-world §2.1 = 25 unique, **set-equal**; finance §4.2 = 50 entries / **49 unique** (`credentials` appears twice), matching §6's stated 49. A61's relations hold |
| `INTENT_AUTHORITY_TOKENS` | `src/action/intent.js:51-57` = 4+5+6+6+5 = **26**, identical to both reproductions |
| Threat-model per-class counts | 8/7/7/7/5/7 = **41**, matching prep-report §2's "41 threats" |
| Deliverables counts (18 fields, 15 termination classes, 8 state types, 8 provider states, 13 eval dimensions, 34 substrates) | **all match** |
| Every round TARGET_SHA in §10 against `git log` | **all exist, in the right sequence** |

That is a materially stronger result than "no defects found in these areas": the
numbers were recomputed from their sources and they reconcile. It also confirms
the round-9/10 repairs held.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| L5-GOALSTATE-BUDGET-SHAPE-DIVERGENCE | P2 | `GoalState.budget` was spelled `{unit, max, spent, remaining}` - which **omits the contract's required `hardStop`** and inline-carries two derived members - while the adjacent line's `riskBudget` *did* follow the declared/derived split. One of two adjacent concepts got the treatment and the other did not. `L2-15` pins this rule for *contracts*, so `GoalState` (a state type) was never caught | `budget` is now the declared `{unit, max, hardStop}` per open-world §2.1.1, with `budgetAccounting: {spent, remaining}` and `riskBudgetAccounting: {consumed}` as separate derived read-models - both concepts stated the same way. The reasoning is recorded in the document rather than silently patched. This is the same defect the round-5 advisory fixed for `riskBudget`; that fix left `budget` as the outlier |
| AUDIT-README-ROUND1-COORDINATE | P2 | The audit index - which had just been declared "the directory is authoritative, the table is an index into it" - stated two false things about round 1: a target SHA "pre-`f397ce4`" when the verdict file says `8699488` (a **descendant** of the base), and an auditor of "failover model" for rounds 1-7 when round 1 used the primary with `FAILOVER_REASON = none`. The two documents also disagreed with each other (`prep-report.md` says 2-7) | both cells corrected to what the verdict file shows. **`L8-11` added**: index row *contents* (SHA, verdicts, auditor) re-derived from the verdict file, not merely checked for presence. `L8-08` verified a row *exists*; that was not enough |
| PREP-REPORT-S11-STALE-READINESS | P2 | §11.1 is the live rationale for `W9_PREP_READY = PENDING`, written in the present tense with no frozen label - and **stale by six rounds**. It cited "rounds 1, 3, 4", marked "round 5 pending", and asserted the round-4 repairs were "unreviewed", when §10 recorded ten rounds, round 5 had *reviewed* that repair and found it **invalid**, and rounds 8-10 were three full passes. It also stated "Nineteen P2/P1 items are repaired" - a hand-tally, in the document whose own §10 says of exactly that: "a hand-tallied total is exactly the defect class this log exists to catch, and it has been wrong twice". No reading of the per-round tables yields nineteen | §11.1 rewritten to derive from §10, with the checklist updated and the hand-tally **removed entirely** - the section now points at the log instead of reproducing numbers from it, which is the only form that cannot drift. **`L8-10` added** to check readiness prose against the log |

**The `L8-08` lint proved itself during this repair.** After writing round 11's
verdict file, the index check failed with `INDEX MISSING: round-11-verdict.md` -
the same defect round 10 had found, caught automatically this time because the
lint was added in round 10. That is the first evidence in this track that a
mechanical lint is doing the job the instance-fixes could not.

Two more lint rows were added (`L8-10`, `L8-11`) plus `L5-19` to pin the
`GoalState` budget shapes, and the auditor's coverage notes are recorded: S5 and
S7 were examined shallowly this round.

Counts: L5 tests 18 -> 19; L8 tests 9 -> 11.

### Round 12 (fifth full pass, on the primary auditor)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = Claude Code (claude -p, read-only tool allowlist)
FRESH_SESSION             = YES
FAILOVER_REASON           = none needed - the primary became available again
TARGET_SHA                = 24f790616e91007fd7b09edfdda7d711d741a9dc
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12, with S5 and S11's eval half flagged shallow

P0                        = 0
P1                        = 0
P2                        = 1
ADVISORY                  = 1
```

This round was the first to run on the primary since round 9, and the first to
examine a tree carrying round 11's fixes with the full lint set in place. It was
told that finding nothing was a correct and valuable outcome if the evidence
supported it.

It found one P2 - and the finding is the same defect class again, which is the
point:

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| OPENWORLD-BUDGET-REMAINING-FIELD-PATH | P2 | `wave9-open-world-contract.md` §4's termination table wrote `BUDGET_EXHAUSTED` as the literal field path `budget.remaining` - **four lines after §2.1 of the same document** declared `budget` to be `{unit, max, hardStop}` with `spent`/`remaining` "**not** contract fields" and living in a separate derived read-model. The adjacent `RISK_BUDGET_EXHAUSTED` row avoided this by using prose. So of two structurally identical rows, one asserted a field its own document forbids and the other did not | both rows now evaluate against the **accounting read-models** and say so explicitly, each naming the read-model rather than a field of the declared struct. `L8-12` added: a mechanical grep that no prose in the document family writes `<declared-struct>.<derived-only-field>` - the check that would have caught this |
| OPENWORLD-EXTERNALLYCOMPUTED-CASING-MISMATCH | ADVISORY | The two "externally-computed, never acceptable as input" lists carried the same conceptual tokens in **incompatible spellings**: open-world used `presence_satisfied`/`risk_class_effective` (underscored), finance used `presencesatisfied`/`riskclasseffective` (conjoined). Because the matcher lower-cases but does **not** strip separators, the two forms lower-case to *different* strings - verified mechanically (`presenceSatisfied`.toLowerCase() = `presencesatisfied` ≠ `presence_satisfied`). Each list therefore held a dead entry against the other spelling, and a list holding only one form lets the other through | both lists now carry **both** spellings of every multi-word entry, with the reasoning stated, and `A64` added to test it. The advisory was graded as such rather than P2 only because open-world §2.1 did not restate the matcher the way finance §4.2 does - the auditor explicitly flagged its own confidence as partial and said so |

**Verified positives, which are the larger part of this verdict.** The auditor
re-derived by parsing rather than reading, and everything reconciled: all seven
finance §2.1 counts, the dependency-matrix §4 totals from §1.1's 34 rows
(1/17/6/1/3/6), the threat-model per-class counts (8/7/7/7/5/7 = 41), the
A-row count (63), the traceability table (23 rows), 40+ `file:line` citations,
`INTENT_AUTHORITY_TOKENS` (26), the five-way canonical-chain rendering, and every
audit-index row against its own verdict file. It also independently confirmed
the `L5-19` repair from round 11 holds.

It recorded one non-finding explicitly rather than waving it away: a Wave 8 lane
head (`feat/w8-l4-embodiment-fabric`) has advanced past the SHA the documents
record, and the auditor verified it is a plain fast-forward and that the
documents label those heads "observed at PREP time... expected to advance" -
which is the disclosed-snapshot pattern `L8-09` is written to skip. Declining to
report a disclosed, correctly-labelled drift is the right call, and this is the
first round to reason about that distinction explicitly.

Two more adversarial cases were added from its coverage notes: **A64** (the
spelling-pair gap above) and **A65** (a termination evaluator resolving an
accounting field as a dot-path on the declared struct). Attacks 63 -> 65.

### Round 13 (sixth full pass; found the loop's root cause)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = Claude Code (claude -p, read-only tool allowlist)
FRESH_SESSION             = YES
FAILOVER_REASON           = none needed - the primary was available
TARGET_SHA                = 1b9f397ee53bb537344ba9f59e228fd82c08daf5
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12, with S5 and S11's eval half flagged shallow

P0                        = 0
P1                        = 0
P2                        = 2
ADVISORY                  = 0
```

This round was given an additional, explicit mandate beyond a normal pass: it
was told the loop had never converged and asked to determine **whether it
structurally could**, and specifically to test prose that *narrates* rather than
prose that is *derived*. It answered that question, and the answer is the most
important result in this document.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| PREP-REPORT-STALE-ROUND-COUNT-HONEST-NOTE | P2 | The §10 "honest note" paragraph claimed "Ten rounds with full coverage in the last three", listed the recurring-defect rounds as "3, 6, 9, 10", and said the lints "have not yet been exercised by a subsequent round". All three were false against the same document: the Current state block four paragraphs earlier said twelve rounds and **five** full passes; the recurring class had since hit rounds 11 and 12; and §10 itself recorded `L8-08` catching round 11's own unindexed verdict | the paragraph was rewritten to state **no counts at all**, pointing at the Current state block instead. The round list it carried was deleted rather than corrected - a corrected list simply drifts again next round |
| PREP-REPORT-STALE-ROUND-COUNT-SECTION-11-1 | P2 | §11.1 said "ten rounds have run (§10); every one returned at least one finding", omitted round 12 from its list of rounds that found reporting-layer defects, and still said the round-4 repairs were "unreviewed" - and this section **had already been repaired in round 11 for exactly this staleness**. It went stale again one round later, because the repair kept restating counts | §11.1 rewritten to be **count-free**: it states no round count and no repair total, explains why (two prior revisions carried them and both went stale), and points at the Current state block. The root-cause lesson is recorded in the section itself |

**The root cause, which is a structural finding about the loop and not a defect
in a document.** Each repair round writes new text - an audit-log entry, a
Current-state block, an index row, a verdict summary - and each of the last four
rounds has found its defect **inside text the preceding repair round wrote**. The
repair made in round 11 to §11.1 was correct, complete for the state at the time,
and stale within one round. That is not a failure of care; it is what happens when
prose restates numbers that live somewhere else. The rounds were never converging
to zero because the act of recording a round created new restatable claims.

**What was changed to break it.** The prose that drifted has been made
**append-mechanical**: the Current state block now contains explicit tables (per
round, per scope) and a prose layer that states no count appending a round could
invalidate. The rule is written into the document: "a new row is a fact, a new
sentence about the rows is a claim that can drift." §11.1 carries no counts at all.
This is the first time in this track that a repair removed a *capability to
drift* rather than correcting a drifted value.

Verified positives: the auditor independently recomputed the finance §2.1 totals,
the dependency-matrix §4 totals from §1.1's 34 rows, the threat-model counts, the
A-row and traceability counts, 11 `file:line` citations, and every audit-index row
against its verdict file - all reconciled. It also explicitly reasoned about and
correctly declined to report the `ACTION_CAPABLE_UNGOVERNED` 62-vs-2 apparent
contradiction, confirming the documents disambiguate them as different
measurements. S5 and the eval half of S11 remained shallow for the third
consecutive round and are disclosed as such.


### Round 14 (testing round 13's structural fix - it held, and did not generalize)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = Claude Code (claude -p, read-only tool allowlist)
FRESH_SESSION             = YES
FAILOVER_REASON           = none needed - the primary was available
TARGET_SHA                = 78bbe458f772bbbcc98584b6938300b458c37ec2
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12, S5 and S11's eval half flagged shallow

P0                        = 0
P1                        = 0
P2                        = 3
ADVISORY                  = 0
```

Round 13 claimed to have fixed the loop at the root by making the report's state
block append-mechanical and count-free. Round 14 was pointed specifically at
testing that claim, and its answer is the most useful result in this log:

**The fix worked for its target class and did not generalize.** There was no new
count drift, no "last N rounds" claim, no stale total. But the same section that
was rewritten in round 13 contained, one round later, a defect round 13's own edit
had *created*:

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| PREP-REPORT-S10-DUPLICATE-PARAGRAPH | P2 | **Round 13's own edit left a truncated duplicate behind.** The auditor narrative block ended mid-sentence at "and why", and the paragraph and bullet list after it were then repeated complete - with the two copies disagreeing four lines apart ("across several attempts" in the truncated copy, "across five attempts" in the complete one). Round 13's replacement range ended one line short | the truncated copy and the orphaned duplicate were deleted, keeping the complete block once. `L8-13` added: a near-duplicate-span grep, because the append-mechanical fix targeted restated *counts* and could never have caught a duplicated *paragraph* |
| PREP-REPORT-ROUND5-P1-TABLE-MISCOUNT | P2 | Round 5's header says `P1=2` (matching its verdict file's two `SEVERITY: P1` blocks), but its table listed **three** rows tagged `**P1**`. The third (`OBJ-RISKCLASS-REPAIR-INVALID`) is the **round-4** finding re-assessed - the verdict file records it under `SECTION_R` as `OBJ-RISKCLASS-CALLER-DERIVED (P1) - STILL_OPEN`, not as newly raised. A closed/carried item presented as a new P1 | that row is now tagged `**P1** (carried from round 4)`, and an explicit note states the counting rule - **raised-this-round versus carried-open** - which is the distinction the header counts. The table now mechanically yields 2 |
| FIN-19-VS-20-THREAT-CLASS-ARITHMETIC | P2 | The finance self-check claimed "20 classes against the brief's 19 named classes (the brief's 19 are all covered; #17-#20 are additions)" - but 20 − 4 = **16**, so sixteen rows cannot cover nineteen classes one-for-one. The arithmetic does not reconcile as stated | the claim is now stated as **brief-dependent rather than as arithmetic**: the row count (20) is mechanical and verified, the four additions are named, and the row-to-brief mapping is stated as **not re-derivable in this repository** because the brief itself is not part of it. This is the honest form - the previous wording asserted a reconciliation it could not support |

**This is the clearest example yet of the loop's structure.** The append-mechanical
fix was correct and is still correct - no count drifted this round. But *every edit
is itself new text*, so a repair can introduce a defect in the same class while
fixing it: round 13 removed the count-drift capability and, in the same edit, left
a truncated duplicate block. Each round reduces one failure mode and writes fresh
text with its own new failure modes. The honest conclusion is not "the loop is
broken" but "**the loop terminates only when a round edits nothing**, and every
round that fixes something edits something."

The three findings were all found in **historical or freshly-written text, not in
a contract**: two in §10's own narrative record and one in a finance self-check
line. Scopes 1-10 remained clean on this pass too, with only finance flagged over
the self-check line (S8) - and the auditor's own scope line for S8 correctly
separated "the table is right" from "the self-check sentence about it is not".

Two more structural checks exist as a result: `L8-13` (duplicated/orphaned prose
in the audit log). The auditor's recommendation to extend `L8-11` to check
narrative-table row *counts* against verdict-file headers is recorded as the next
lint to add, not claimed as done.


### Round 15 (fallback vendor; opened the two chronically-shallow scopes)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode read-only `plan` agent, model GPT-5.6
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code hit its session limit (resets 3:40pm
                            Asia/Jakarta). Codex unusable: revoked OAuth token.
                            Vendor differs from the executor's and from rounds
                            13-14's primary.
TARGET_SHA                = f6d82e9cd3fe4c77e5a494f0e38d60c950d4b9de
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12, and S5 / S11's eval half opened PROPERLY
                            for the first time in five rounds

P0                        = 0
P1                        = 0
P2                        = 3
ADVISORY                  = 0
```

This round was given three specific mandates, and it discharged all three.

**1. It opened the chronically-shallow scopes.** S5 (capability composition) and
the eval half of S11 had been flagged shallow for four consecutive rounds. This
round examined them properly and found **both CLEAN** - S5's node types, the
`ACT`-only gated traversal, the no-registration rule and the fail-closed rules all
check out; the eval plan's 13 dimensions are all `NOT_RUN` with no green cell. That
closes the last coverage debt in the track. A scope that had been "assumed fine
because shallow" is now actually fine.

**2. It tested round 14's repairs and found them sound.** The truncated duplicate
is gone with nothing lost (the reader-verified "Codex... OAuth token" paragraph and
all three bullets survive); the round-5 P1 table is now consistent with both its
header and `round-05a-verdict.md`; the finance threat-class text asserts only what
is re-derivable in this repository. Round 14's repairs held.

**3. It found three live instances of the class the lints could not catch - and
the reason they could not catch them is the finding.**

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| FIN-TOKENLIST-COUNT-DRIFT | P2 | The objective contract's §6 told the reader the finance §4.2 token list held "49 tokens total". The list holds **52 entries / 51 unique** today. It *was* 50/49 when that sentence was written - and round 12's repair added the underscore look-alike spellings (`presence_satisfied`, `risk_class_effective`) to §4.2 without updating §6. `A61` checks these lists' **set relations and casing**, so it passed while the **total** drifted | §6 no longer states a total for the other document's list; §4.2 is named authoritative for its own membership, and the reason is recorded in place. **`L8-14` added** |
| PREP-REPORT-TESTCOUNT-STALE | P2 | The report's §2 deliverables table said `wave9-test-plan.md` had "63 adversarial attacks" while the plan held **65** - the report's own §10 round-12 entry records "Attacks 63 -> 65", so the change was made, logged, and never propagated to §2. §2 is the first table a reader checks | §2 now states **no append-only count**: that row points at the plan's own §2.1/§5 instead, and the underlying rule is stated once above the table |
| PREP-REPORT-AUDITOR-POSTURE-DRIFT | P2 | The paragraph immediately above declares "The auditor for each round is in the `Round`/`Auditor` column of the full-pass table above, and is not repeated here" - and the next paragraph then repeats it in prose and is wrong: "rounds 1 and 8-9 and 12-13 used the requested primary" omits round 14, which the table 20 lines above lists as primary. `audit/README.md`'s auditor table had the same problem, stopping at round 11 against a track that reached 15 | the prose enumeration is **deleted**, replaced by the routing described as a rule with no round numbers. The README's auditor table is **deleted** and replaced by a rule plus the statement that **each round's own verdict file is authoritative** ("in its `AUDITOR_USED` line") - a table keyed by round number cannot survive the next round |

**The structural insight, which is why these three were invisible to every
existing lint.** All the lints check a fact **against its source**. These three
were all cases where a count was being **copied into a document that does not own
it** - a second document restating the first's number. The lints were checking
`source → derived` for facts in the source's own document; nothing checked
`document A's claim about document B's collection`. And it is specifically
**append-only** collections that drift this way: a closed enumeration (14
termination classes, an 8-state machine) never changes, so copying it is safe; a
collection that grows every time the loop adds a case will invalidate any copy.

That distinction is now written into the report as a rule and pinned as **`L8-14`**:
closed enumerations may be summarised anywhere, append-only collections must live
in exactly one place, and any cross-document total is re-derived and compared.

**Every count in the report's §2 was then checked mechanically against its
artifact**: substrates 34, open-world fields 18, termination classes 14,
separations 7, state types 8, provider states 8, finance threats 20, adversary
classes 8, threats 41, eval dimensions 13 - **all correct**. The only wrong number
was the append-only one, which is exactly what the rule predicts.

Counts: L8 tests 13 -> 14.


### Round 16 (found a false claim inside round 15's own fix)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode read-only `plan` agent, model claude-sonnet-5
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code hit its session limit (resets 3:40pm
                            Asia/Jakarta). Codex unusable: revoked OAuth token.
                            Model deliberately different from round 15's vendor,
                            so the confirmation is independent rather than a repeat.
TARGET_SHA                = 3c99466334655553adc2b7ea8a1bf6ac0132ca81
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12

P0                        = 0
P1                        = 0
P2                        = 4
ADVISORY                  = 0
```

Round 15's edits were large - it rewrote the report's §2 and its rule, deleted the
auditor prose enumeration, deleted this directory's auditor table, and rewrote the
objective contract's §6 token paragraph. Round 16 was pointed at that fresh text.
It found four things, and **the first is a defect round 15 introduced**:

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| AUDIT-README-AUDITOR-SOURCE-FALSE | P2 | Round 15 deleted this file's auditor table (correctly - it had gone stale) but replaced it with a pointer to **an artifact that does not contain the fact**: "The authority ... is that round's own verdict file, in its `AUDITOR_USED` line." **No verdict file carries an `AUDITOR_USED` line, or any auditor field at all** - their headers hold `TARGET_SHA`, `TREE_MUTATED`, `SCOPE_COVERAGE` and the severity counts only. The repair made the fact *unrecoverable* rather than merely stale in one place, and it broke `L8-11`'s stated derivation, which claims to check the auditor column against the verdict file | the pointer now names the artifact that does hold the fact - the per-round `AUDITOR_USED` block in §10 of this report, whose round count is read off §10 rather than restated - and states explicitly that the verdict files do **not** carry an auditor field, so the earlier pointer is recorded as wrong rather than silently swapped. `L8-11` is narrowed to SHA and verdict counts, the two things the verdict file actually carries |
| TESTPLAN-L2-04-VS-CEILING | P2 | `L2-04` asserted "Unknown risk class is treated as `IRREVERSIBLE`" - the **pre-repair** behaviour. Round 5's `OBJ-FAILCLOSED-BELOW-CEILING` raised the fail-closed default from `IRREVERSIBLE` (rank 3) to the ceiling `FINANCIAL` (rank 4) precisely because rank 3 under-gates a value-moving unknown. The contract was repaired and **this test row was not** - and it had not been touched since original construction, while its siblings `L2-13`/`L2-18`/`L2-19`/`L2-20` were all correctly updated to the ceiling. A programmer implementing the row as written would rebuild the exact defect round 5 removed | the row now expects the ceiling and records why it said otherwise. **`L8-15` added**: a test row's expected value is re-derived from the contract section it tests, so a contract repair must propagate to every row pinning the old value |
| FIN-L4-COUNT-STALE | P2 | Two documents stated "All 24 L4 tests" while the plan held **26** - grown to 25 in round 8's repair and 26 in round 9's (which added `L4-26` itself). One copy was already wrong the day it was written | both sentences are now count-free and name `wave9-test-plan.md` §1 as the owner. `L8-14`'s own enumeration is extended to include **the per-lane test rows**, which is why this instance survived the round that added the rule |
| PREP-REPORT-ROUND4-SESSIONB-FALSE | P2 | The round-5 note said session B's failure was "exactly as in rounds 2 and 4". **Round 2 produced no verdict; round 4's session B did** - it is the completed verdict the very next sentence relies on, stored in full at `round-04b-verdict.md`. A claim about the audit trail contradicted by the audit trail, false when written | the comparison is corrected and the episode recorded, since it is a clean example of the class |

**The pattern is now fully characterised, and round 16 is its purest
demonstration.** Round 15 named the mechanism - *a count or fact copied into a
document that does not own it drifts when the owner changes* - and pinned it as
`L8-14`. Round 16 then found that round 15's own fix to this directory had
committed a *variant* of it: the fact was not copied, it was **re-pointed at a
source that does not have it**. The same round that named the class also
exhibited it in a different form, and the round after found both.

Note also what kind of defect `L2-04` is: it is the **first finding in sixteen
rounds that is not a reporting artifact** - it is a normative test row whose
expected value is wrong, and the only one that could have steered a future
implementation into a real under-gating defect. It was found not by a lint but by
reading a row against the contract it tests. That is what produced the newest lint,
`L8-15`.

All four findings are repaired. Scopes 1-10 clean; finance and test-plan flagged
only for the two count/row defects above; no contract, gate or execution path
defect.

Counts: L8 tests 14 -> 15.


### Round 17 (all four findings are round 16's own repairs)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode read-only `plan` agent, model GPT-5.6
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code still rate-limited (resets 3:40pm
                            Asia/Jakarta). Codex unusable: revoked OAuth token.
                            Vendor differs from round 16's auditor.
TARGET_SHA                = 7651b609bec50e6f4dbb7d0f36524b7c9571f6a9
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12, with S2/S5/S7 flagged shallow this pass

P0                        = 0
P1                        = 0
P2                        = 4
ADVISORY                  = 0
```

The auditor's session stalled before writing its report; it was resumed and asked
to report only what it had already confirmed. It had four findings, and **every one
of them is in text round 16 wrote**:

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| PREP-REPORT-AUDITOR-LINE-COUNT-FALSE | P2 | Round 16's repair stated "(15 such lines exist)" for the `AUDITOR_USED` blocks in §10. There are **16** - one per recorded round - and the number grows with every appended round. An off-by-one introduced by the repair, in the exact sentence whose purpose was to make the auditor fact recoverable; round 16's own verdict had stated the number as 16 | the count is deleted from the sentence entirely and replaced by "whose round count is read off §10 rather than restated" - the artifact is authoritative, so no copy can drift |
| PREP-REPORT-LINT-RANGE-STALE | P2 | The report enumerated the mechanical lints as "(`L4-26`, `L5-19`, `L8-08` through `L8-14`)" while round 16 had just added **`L8-15`** to the test plan. A hand-maintained enumeration of an append-only collection - the lint set - omitting the lint the preceding round created | the enumeration is deleted; the sentence now points at `wave9-test-plan.md` §5, which owns the lint set |
| PREP-REPORT-AUDITOR-POINTER-INCOMPLETE | P2 | Round 16 replaced round 15's false pointer with a better one, but scoped it too widely: "The auditor for **each round** is in the `Round`/`Auditor` column of the full-pass table above." That table covers **rounds 8 onward only** - for rounds 1-7 the stated source does not contain the fact. A pointer right in intent, wrong in range: the pointer variant a second time | the sentence now distinguishes the two sources - full passes from the table, pre-round-8 from the per-round `AUDITOR_USED` blocks |
| TESTPLAN-L8-11-AUDITOR-DEAD | P2 | Round 16 corrected the README to say the verdict files carry no auditor field, but did not fix `L8-11`, which still required that README rows' "SHA, verdict counts **and auditor**" be re-derived from the verdict file. That half of the derivation is unsatisfiable against an artifact with no auditor field - the unfixed half of round 16's own finding, which its own TEST/DOC GAP had named | `L8-11` is narrowed to SHA and verdict counts - the two things the verdict file actually carries - and states explicitly that the auditor attribute is checked against `wave9-prep-report.md` §10 instead |

**What this round shows about the process, stated plainly.** Round 15 named the copy
mechanism (`L8-14`). Round 16 named the pointer variant, then committed it three
times in its own four repairs while also introducing an off-by-one count. Round 17
found all of that. The findings are no longer about the contracts or the design -
they have not been for several rounds - and are now almost entirely **defects in the
metadata of the audit log itself, generated by the act of repairing that metadata.**

That is worth naming as a limit of this loop rather than as a defect in a document:
**a repair round that restates any fact about the audit log creates the next
round's finding.** The only repairs that have stuck are the ones that deleted a
restatement and replaced it with a pointer to an authority - `L8-14` exists to say
exactly that, and rounds 15-17 independently converged on it as the fix. Every
instance where a number or list was *corrected* rather than *removed* has come back.

Round 17's repairs therefore all take the deleting form: three restatements removed
outright, one unsatisfiable derivation narrowed. No count was corrected in place.

Verified positives: L2-04's repair is sound and the auditor swept **every** L2 row
(L2-01..L2-23) against the contract, finding no other stale expected value; the
finance §2.1 totals, §6's 20 rows, the token lists' set relations, the canonical
chain mapping and the code citations all re-derived correct; scopes 1-10 clean.

Notable: this round's coverage was the weakest of the run - S2, S5 and S7 were
flagged shallow after round 15 had opened S5, and the session stalled before
completing its planned sweep. Its four findings are nonetheless all confirmed with
proofs, and it explicitly re-checked the L2 row family that round 16's normative
finding came from.


### Round 18 (P1: the canonical chain's stage ORDER had drifted in four of five renderings)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = Claude Code (claude -p, read-only tool allowlist)
FRESH_SESSION             = YES
FAILOVER_REASON           = none - the primary was available again
TARGET_SHA                = b799ec73e537a521f8d37fc60e14602d13d45a44
TREE_MUTATED              = NO (the auditor reported YES for one untracked-change
                            line: the environment's automatic graphify hook touched
                            the tracked cache file `graphify-out/cache/last_query_stamp`
                            on its Read/Grep/Bash calls. Nothing under docs/wave9/
                            was modified by the audit; that cache line was restored
                            with `git checkout` before this repair round. Recorded
                            because the auditor declared it rather than hiding it.)
SCOPE_COVERAGE            = 12/12, with S2/S3/S5/S12 NOT CLEAN - all from the P1/P2
                            below

P0                        = 0
P1                        = 1
P2                        = 1
ADVISORY                  = 0
```

This was the first **P1 since round 5**, and the first finding in ten full passes
that is not in the audit log's own metadata. It was found only because the round
was directed at new angles rather than re-running the same checks.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| CHAIN-ORDER-MISMATCH | **P1** | The canonical execution chain's **stage order** had drifted. `wave9-recon.md` §11 declares its rendering normative and puts `state update` (= `Replay / Durability`, per its own mapping table) **after** `Verification`. All four "compressed renderings" recon cites as the same chain placed `Replay / Durability` **before** `Tool/Driver/Actuator` and `Verification`. **Ten consecutive full passes verified that each rendering contained the same stage *set*; not one checked the *sequence*.** The ordering is load-bearing: the gate's R8 names replay/durability-vs-verification sequencing the most consequential open dependency, and `wave9-long-horizon-agency.md`'s restart logic keys `AMBIGUOUS_PRIOR_EFFECT` on durability being recorded **after** the effect is known - which only the correct order represents | the four renderings were corrected to match the normative chain, each with a note recording the defect. Order was then verified **from the authority**: `WAVE8_ENTRY_BARRIER.md` (found in the evidence checkout at `C:/Workspace/Damar-audit-evidence/wave7-10/wave8-recon/`) writes the chain as `node -> Tool/actuator -> Verification -> state update -> Audit` - so recon's order is the correct one and the four renderings were wrong, not the reverse. **Round 19 found this claim false as first written**: the repair had corrected the four renderings recon names, but `wave9-architecture.md` §3 and §5 and `wave9-threat-model.md` §4 - which render the same chain without being on recon's list - still had the old order, and this sentence was written as a blanket "all five" before they were checked. Round 19 corrected those three, and the order check is now applied to every rendering in the set, not only the named four. **`L8-07` was rewritten** to state that it checks stage *sequence* as well as identity, and to record that for ten passes it was applied only as a presence check |
| COVERAGE-FIELD-GHOST | P2 | `wave9-objective-contract.md` §3.1.1's `COVERAGE` formula was written as `COVERAGE(objective)` reading `objective.capabilityRequirements` and `objective.allowedCapabilitySet` - but neither field exists on `ObjectiveContract` as that same document defines it 120 lines earlier: its §2 table has `allowedCapabilities` (no `Set` suffix) and **no requirements array at all**. Both fields are **8 and 9 of `OpenWorldAgencyContract`**. So the formula's stated subject could not supply two of the three sets it unions over. This is the exact **layer confusion §3.5 of the same document diagnoses and fixes for `riskBudget`** - corrected there, missed one subsection earlier | the subject is now the bound `agencyContract` and the fields are named on it, with the reasoning recorded rather than silently renamed. The derivation is unchanged; only the type it is stated over is now the one that carries those fields |

**Why this round found what ten others did not.** Every previous pass checked stage
*identity* - does each rendering contain the same named stages - and eleven verdicts
recorded "all four compressed renderings carry the identical per-node stage set."
None checked order. The defect was not subtle once looked for; it was simply never
looked for, because each round inherited the previous round's question. That is the
concrete evidence for the coverage point below.

**Question 2, asked of this round and answered directly, is recorded in §11.3: the
bar `P0=P1=P2=0` conflates two different problems and should be split.** The auditor's
recommendation is stated in full there, because it is the owner's decision and not
this track's to take.

**Independent confirmations.** The auditor hand-counted the open-world §2 fields
(18) and §4 termination classes (14), the threat model's 41 threats (8+7+7+7+5+7),
the provider state machine's 8 states, long-horizon's 8 state types and 9
capabilities, `INTENT_AUTHORITY_TOKENS` (26), the dependency matrix's 34
classifications, and finance §2.1's seven totals - all matched. 34 real-code
`file:line` citations spot-checked across two subagents, all pass. The audit index's
18 rows re-checked against all 18 verdict files - all pass, no orphans either
direction. **No new instance of the audit-log restatement class was found**, which
is the first round since round 14 that has been true; round 17's pointer-only
discipline held.

**Five missing adversarial cases** were identified and are recorded, not repaired:
no row exercises `OBJECTIVE_UNREACHABLE`, the `OBJECTIVE_MET` happy-path stop,
threat `TH-N7` (attention flooding), the `--freshness-expiry-->` transition, or a
forbidden `TERMINATED -> ACTIVE` resume.

Round 19 confirmed all five still absent, added two more, and resolved one of them:
no row asserted which termination class a **bound trip** records (now asserted by
`L5-16` against the new `BOUND_EXHAUSTED` class), and `A34` still requires a
**failed compensation** to be "an explicit terminal state requiring human
resolution" while no class carries that disposition - deliberately left as an open
design decision rather than silently mapped, and flagged in
`wave9-open-world-contract.md` §4.


### Round 19 (P1: round 18's repair was incomplete; three renderings were never on its list)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode read-only `plan` agent, model claude-sonnet-5
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code rate-limited (resets 8:40pm Asia/Jakarta).
                            Codex unusable: revoked OAuth token.
TARGET_SHA                = 094529323666425aecfb228021d48f919d874bc1
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12

P0                        = 0
P1                        = 1
P2                        = 4
ADVISORY                  = 1
```

This round was given six questions no prior round had asked, and it answered all
six. Three yielded nothing; three yielded the findings below. **Every finding is a
defect that survived because a previous round's defined scope excluded it** - which
is the same shape as round 18, one level down.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| CHAIN-ORDER-RESIDUAL | **P1** | **Round 18's repair did not cover every rendering, and round 18 wrote a false self-certification that it had.** Recon's normative chain places `state update` (= `Replay / Durability`) after `Verification`. Round 18 corrected the four renderings recon *names*. Three renderings were not on that list and kept the wrong order: `wave9-architecture.md` §3's ASCII band diagram (`CanonicalCapabilityExecution -> Replay/Durability -> Actuator -> Verification`), `wave9-architecture.md` §5 step 7 - **which `L8-07` itself names as the rendering it checks**, so the lint's own target went un-repaired while §2 was fixed - and `wave9-threat-model.md` §4, which dropped the `state update` stage entirely. Architecture §5 was also self-contradictory: its prose says the tail is "`Verification -> state update -> Experience`" while its diagram put durability first | all three corrected to the authority's order (`Tool/actuator -> Verification -> state update`), the threat-model band's missing stage restored, box alignment verified. **`L8-07` rewritten with an *open* enumeration** - a rendering is any place the chain is drawn, not a fixed list of four - and the false "all five renderings now mechanically verified to agree" corrected in place with a note that it was written before the check was complete |
| COVERAGE-SUBJECT-INCOMPLETE | P2 | Round 18's rename of the risk derivation's subject from `objective` to `agencyContract` landed at **one** site (§3.1.1). Three others still read `objective` - §3.1's loop (line 122), §3.3's combine rule, and §3.5's prose, which asserted the fix while reintroducing the old subject in the same clause. Separately, §3.3 wrote `class(resolve(d))` where `resolve` is **defined nowhere in the document set** (one occurrence, no definition) | all three sites renamed to `agencyContract`; `class(resolve(d))` replaced with the notation §3.1 actually establishes; the unfinished rename recorded at the section |
| TERMINATION-CLASS-GAP | P2 | `wave9-long-horizon-agency.md` §7 requires "exhausting any bound produces a termination condition", and a bound trip was **not expressible** in the 14 classes: not `DEADLINE_EXPIRED` (no absolute deadline passed), not `BUDGET`/`RISK_BUDGET_EXHAUSTED` (those key on the accounting read-models), not `DEVIATION_UNRECOVERABLE` (defined as an L7 observation). `GoalState.terminationReason` is typed "from §4", so a bound-exhausted undertaking had no legal value to record - while `L5-16` requires the behaviour | **`BOUND_EXHAUSTED` added as class 15**, with the reasoning in the row. The stated count was updated at all four sites that carry it, and `L5-16` now asserts that the bound trip records a *representable* class, not merely that it terminates |
| SURFACE-MECHANISM-GHOST | P2 | §3.3 of the provider document and test row `L6-11` both asserted the real geo-block case is "one provider with two surfaces". **The shape has no surface member** and `probe()` returns one state per provider - so the row was unimplementable as written and the prose rested on a mechanism no contract defines | both restated to the **expressible** model: two `ExternalProviderContract` entries (`binance-data` `AVAILABLE`, `binance-account` `POLICY_BLOCKED`). Per-surface modelling is named as a design change for implementation, not a PREP claim |
| RESERVATION-MECHANISM-GHOST | P2 | Four test rows (`L5-18`, `A26`, `A38`, `A51`) require a resource-reservation mechanism with atomic enforcement, idempotent release and leak detection - and **no contract defined where a reservation lives**. `ObjectiveContract` §8 explicitly says it does not reserve, and the only accounting artifacts were the derived read-models `{spent, remaining}` / `{consumed}`, which have no reserve/commit/release lifecycle | the lifecycle is now declared where it belongs (`wave9-open-world-contract.md` §2.1.1): a reservation is derived accountant state like `spent`, claimed before a consequential effect, committed on success, released idempotently on any termination path. The apparent conflict with §8 is explained (the *objective* holds none; the *accountant* does) rather than left to the reader, and the read-model's integrity binding is stated as an **enablement precondition**, not a PREP deliverable - the same footing as `KIND_FLOOR` |
| VIOLATED-INVARIANT-SHORTHAND | ADVISORY | The threat register's third column is headed "Violated invariant" but eight cells named concepts that are not in the canonical invariant vocabulary (`freshness`, `identity binding`, `ambiguity discipline`, `bounds`, `untrusted input`, `opaque references`, `consolidation`) - so the column mixed invariant names with category labels and gave no way to tell which cells were checkable references | the eight remapped - to the invariant that covers them where one exists (`PROVIDER RESPONSE != VERIFIED STATE`, `VALID SHAPE != TRUSTED ORIGIN`, `ambiguity never retries`) and to an explicit `requirement:` entry where none does. The heading and a reading note now say the column is deliberately heterogeneous, and the rows that were already honest under it are left as written |

**The pattern, and it is worth naming because it is the third round running.** Round
17 found only defects in round 16's repairs. Round 18 found that ten passes had
checked stage *presence* but never *order*. Round 19 found that round 18's repair
covered the renderings it was told to check and not the others, and that round 18
had claimed otherwise. At each step the previous round's **definition of scope**
became the next round's blind spot:

- `L8-07` named four renderings, so three others were outside its scope for ten passes.
- Round 18 fixed what `L8-07` named, so the three others survived the fix.
- The round-18 claim "all five verified" was scoped to "the five I checked", not "all that exist".

**Every repair this round therefore either widened a scope or deleted a claim**:
`L8-07` now covers any rendering; the COVERAGE rename was completed rather than
re-stated; `BOUND_EXHAUSTED` closes an actual gap in the contract; the two
mechanism-ghosts were restated to what the contract can express instead of asserting
what it cannot; and the false self-certification was corrected in place rather than
quietly overwritten. No count was corrected in place where a pointer could replace
it, and `L8-14`'s rule was applied to the new `BOUND_EXHAUSTED` count at all four
sites that carry it.

**The three questions that yielded nothing.** Asked whether any invariant is
unfalsifiable, the auditor tested them and named a violating implementation for
each - no decorative invariants. Asked whether any test row tests what the design
cannot do, it found `L6-11` (repaired above) and no others. Asked whether round 18's
five recorded missing cases were genuinely untested, it confirmed all five are still
absent from the plan and added two more (a bound trip's recorded class, now
addressed by `L5-16`; and a compensation failure's recorded class, still open).

**Independent confirmations.** All seven finance §2.1 totals recomputed from §2's
22-row table. 30 `file:line` citations spot-checked in the finance document alone,
all exact. Every per-lane test-row count recounted (L1 10, L2 23, L3 11, L4 26, L5
19, L6 11, L7 8, L8 15; A rows 15 + 50; 23 traceability rows; 13 eval dimensions;
zero eval cells claiming a run). The three token lists re-parsed: objective and
open-world 25 unique each and set-equal, finance 51 unique and a strict superset.
Dependency-matrix's 34 classifications, the threat model's 41, the provider's 8
states and the open-world contract's 18 fields all re-derived. The Wave 8 merge-base
re-run and matched. `L2-04`'s round-16 repair confirmed still in the corrected form.

**One honest limit this round added.** `A51` requires a tampered accountant
read-model to be "detected by its own integrity binding"; the binding is now named
as an enablement precondition rather than existing, so `A51` - like the finance
suite against the paper provider - is a test of a not-yet-built mechanism. That is
the same disclosed-gap form as `SIMULATION = 0` and is recorded as such rather than
counted as coverage.


### Round 20 (the completeness test: three of four repairs verified COMPLETE, one new contradiction)

```
AUDITOR_REQUESTED         = Claude Code
AUDITOR_USED              = OpenCode read-only `plan` agent, model GPT-5.6
FRESH_SESSION             = YES
FAILOVER_REASON           = Claude Code rate-limited (resets 8:40pm Asia/Jakarta).
                            Codex unusable: revoked OAuth token.
TARGET_SHA                = 3e2857d277162a0f9798626e77bd5eca3bcfab02
TREE_MUTATED              = NO
SCOPE_COVERAGE            = 12/12

P0                        = 0
P1                        = 0
P2                        = 1
ADVISORY                  = 0
```

This round existed to answer one question: **where does a repair's scope fall short
of the thing it repairs?** Three consecutive rounds had produced findings of exactly
that shape - round 16 (test rows never compared against their contract), round 18
(the chain's order never checked), round 19 (round 18 repaired only the renderings
it was told to). It was given four repairs to test for *completeness* rather than
correctness, and told that finding nothing would be the most valuable possible
result.

**It found that the chain-order repair - the class that produced the last two P1s -
is now genuinely COMPLETE.** The auditor did not check the named list; it enumerated
**every** rendering by token and found **eight**: recon §11 (normative), architecture
§2, architecture §3's band, architecture §5 step 7, capability-composition §B7,
objective-contract §7.4, prep-report §7.1, and threat-model §4. All eight place
`Replay/Durability` after `Verification`. It then scanned for any further
arrow-diagram in the set - finding only plan-node sequences and the GoalEngine loop -
and confirmed **no ninth rendering exists**. The instruction's assumption that at
least one more survived **did not hold**. That is the first time in four rounds a
repair has come back complete.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| REPORT-LAST-P1-STALE | P2 | The report's `Current state` block - the one block declared **append-mechanical**, "the prose states no count that appending a round could invalidate" - asserted "**the last P1 was round 5**" while the full-pass table thirty lines above it records round 18 as `P1=1` and round 19 as `P1=1`. The document contradicted itself twice inside one section. **It was written by round 18 - the round whose own P1 finding made it false** - and it is the exact defect class that block exists to prevent | the claim is deleted and the episode recorded in place; no prose anywhere in the report now states which round was the most recent P1 (the table's P1 column is the count, the per-round sections are the record). `L8-10` was **widened**: it previously spanned the readiness section only, and now explicitly covers §10's own Current-state block - "the block that is supposed to be immune to exactly this, which is where nobody was looking" |

**Two under-specifications found and closed, not graded as findings.** `L8-13` stated
"a minimum span length" with no number, so it was not a checkable rule; the threshold
is now stated (two or more consecutive non-blank lines, exact match, within §10).
`L8-10`'s span was the gap that let the P2 above through, and is now fixed rather
than merely noted - the auditor recorded it as the finding's gap, which is the
disposition round 14 established.

**The other three repairs verified complete.** `BOUND_EXHAUSTED`'s count is
consistent at every site that carries it - the auditor searched for *the number*
rather than the sentence, and confirmed the only remaining `14`s are inside the
round-15 and round-18 narrative blocks where 14 was the then-correct value. The
`objective` -> `agencyContract` rename is complete: no live occurrence of
`COVERAGE(objective`, `riskClass(objective`, `objective.capabilityRequirements`,
`objective.allowedCapabilitySet` or `objective's COVERAGE` remains, and the undefined
`resolve(` is gone. The two mechanism-ghost repairs are consistent across every
reference, and `ObjectiveContract` §8's disclaimer still reads correctly against the
newly declared reservation lifecycle.

**Lint scope check: no lint's scope is narrower than its heading.** The auditor
verified this for `L8-08` through `L8-15` individually - `L8-08` covers both index
directions, `L8-11` correctly excludes the auditor field the verdict files do not
carry, `L8-12`'s three named derived paths are the complete set, and `L8-14`'s
enumeration already includes the per-lane test rows round 16 added.

**One ambiguity flagged and not graded**, then fixed anyway because it was cheap:
§10 said "the failover auditor found two P1s" without naming the round - ambiguous,
because rounds 4, 5 and 19 were all failover passes and all raised P1s. The claim is
about round 5 and now says so.

**Standing questions.** All five of round 18's missing adversarial cases remain
genuinely uncovered, plus `A34`'s failed-compensation disposition. **Leaving `A34`
open is confirmed the right call**, not a defect: the contract states the choice
explicitly (own class vs a special case of `AMBIGUOUS_PRIOR_EFFECT`), gives the
reasoning, flags it for the owner and implementation, and records it - so the
inconsistency with `BOUND_EXHAUSTED` (which *was* given a class) is disclosed rather
than hidden.

**Independent confirmations.** All seven finance §2.1 totals recomputed from §2's
table; 22 `file:line` citations spot-checked across six modules, all exact; every
per-lane test-row count recounted (L1 10 / L2 23 / L3 11 / L4 26 / L5 19 / L6 11 /
L7 8 / L8 15, A1-A65 contiguous); the three token lists re-parsed and set relations
re-verified; the 34 dependency classifications, 41 threats, 18 open-world fields and
12-box readiness checklist re-derived; all 19 audit-index rows re-derived from their
verdict files, every value matching; the Wave 8 merge-base re-run and matched.


### Round 21 (completeness of round 20's repairs; three findings, all the same class)

**AUDITOR_USED:** primary (Claude Code), a fresh session, read-only.
**TARGET_SHA:** `0b54589f63ac1bd7c8ad966b5e38a5c26ad29e8e`.
**TREE_MUTATED:** NO.

Round 20's mandate was to test the *completeness* of round 19's repairs rather than
their correctness. Round 21 applied the same question to round 20's own repairs, and
all three findings are the same defect class - a scope written as a **list of named
locations** that missed one. All three are in the reporting layer; the architecture,
finance, credentials, gate and test plan were all independently confirmed clean.

| ID | Severity | Finding (verified) | Repair |
|---|---|---|---|
| SCOPE-COVERAGE-TABLE-FALSE-CLEAN | P2 | The hand-maintained per-scope grid marked scopes 1-6 **clean** at rounds 18 and 19, while both rounds' own verdict files say `S2: NOT CLEAN` and the report's own per-round sections record the two P1s. The grid's prose then cited its own false cells as evidence ("the scope table shows it directly"). It sat outside `L8-10`'s span, so round 20's widening could not reach it. | The grid is **deleted**, not corrected. A hand-tallied matrix re-deriving a fact the verdict files own is the defect class this section exists to avoid; the verdict files are the authority. |
| REPORT-HONEST-NOTE-P1-STALE-RESIDUAL | P2 | Round 20 deleted "the last P1 was round 5" from the Current-state block and then asserted no such claim remained anywhere in the report. One did: the "honest note" bullet list, a section that itself says it "deliberately restates none" of the figures, still said "no P1 has been raised since round 5" - contradicting the full-pass table 150 lines above it. It was the third location carrying the same restatement, and `L8-10` named only the first two. | The clause is deleted and the deletion recorded in place. `L8-10`'s span is widened from two named blocks to **all of §10**, so there is no fourth named location to miss. |
| RECON-RENDERING-COUNT-STALE | P2 | `wave9-recon.md` §11 - the **normative** document every other rendering is checked against - still said "the four compressed renderings" and named exactly four, while the document set holds eight. `L8-07` was rewritten to stop naming a fixed list precisely because this count had already been wrong once. | The fixed list is replaced by a pointer to `L8-07`'s open enumeration, and the "all four" stage-order narrative is restated without a count. |

**The pattern this confirms.** For five rounds now the findings have come from the
*scope* of the previous repair, not the content it repaired. Round 21's three
findings are not three defects: they are one mechanism (a scope expressed as a
list of names) caught in three documents, and the repairs close the mechanism by
deleting the list rather than extending it. Extending it is what produced each of
the last three rounds' findings.

**Independent confirmations.** All eight chain renderings re-read and verified for
both identity and order, no ninth found; 15 termination classes hand-counted;
`agencyContract` rename verified at both live sites; 15 `file:line` citations
spot-checked exact; dependency-matrix 34 rows re-counted (`FROZEN=1`, `STABLE=17`);
all 21 verdict files present and matching the track diff; the Wave 8 gate re-read as
`NOT MET`.

**Standing questions.** The five missing adversarial cases remain genuinely absent
and are disclosed as such, not claimed covered. `A34`'s failed-compensation
disposition remains deliberately unclassed: the contract states the choice, the
reasoning, and flags it for the owner, so the inconsistency with `BOUND_EXHAUSTED`
is disclosed rather than hidden. Both were re-tested this round, not inherited.


### Round 22 (first round to return zero findings)

**AUDITOR_USED:** primary (Claude Code), a fresh session, read-only.
**TARGET_SHA:** `c5c88bfe4875e622f795ea9c954636c14557e05f`.
**TREE_MUTATED:** NO.

```
P0=0  P1=0  P2=0  ADVISORY=0
```

The first round in this track to return no findings. It tested round 21's three
repairs for completeness by shape rather than by the removed text, and each held:
the per-scope grid is gone and no other hand-maintained matrix re-derives a
per-round fact a verdict file owns; no present-tense "no P1 since round N" claim
survives outside a historical narrative block; recon §11 states "eight renderings
exist today" with an open enumeration, and no other document states a fixed count.
All eight chain renderings were re-read for both identity and order, and no ninth
was found.

It also re-derived, rather than inherited: the seven finance §2.1 totals from §2's
table, the 23-row traceability table (15+1+7), the 18 open-world fields, the 15
termination classes, the 7 separations and the 8 provider states. The five missing
adversarial cases remain genuinely absent, and `A34` remains deliberately unclassed
and disclosed.

**What this round is not.** It audited the repair commit itself. The bar requires
the confirming pass to start **after** the last repair, so this round does not tick
the final box - the next round does, if it also returns zero.


### Round 23 (the confirming pass: zero findings, starting after the last repair)

**AUDITOR_USED:** primary (Claude Code), a fresh session, read-only.
**TARGET_SHA:** `aacc9b4b46213c12b79b6870656f3fb6a50528d7`.
**TREE_MUTATED:** NO.

```
P0=0  P1=0  P2=0  ADVISORY=0
```

The confirming pass the bar requires. Unlike the round before it, this one started
against a SHA that contained no repair - only the previous round's verdict and its
audit-log entries - so a zero result here is a confirmation rather than an audit of
the repair itself.

It re-derived rather than inherited: the seven finance §2.1 totals counted
row-by-row from §2's table, the 23-row traceability table counted and set-matched
against recon §11's 15 invariants, and the three forbidden-token lists diffed
directly (objective §6's 25 equals open-world §2.1's 25, and both are a subset of
finance §4.2's 51). All eight chain renderings were re-read for identity and order;
no ninth exists. Round 21's three repairs were re-tested by shape and each held.

The five missing adversarial cases remain genuinely absent - the `TH-N7` "A7"
cross-reference was checked by behaviour and does not cover the gap - and `A34`
remains deliberately unclassed and disclosed. Neither is a finding; both stay open.

**This is the round on which `W9_PREP_READY` is set to `YES`.** It certifies the
PREP documents only. Production execution stays gated on `WAVE8_CERTIFIED=YES`.


### Current state

This block is **append-mechanical**: the tables below are the only place the
per-round figures live, and the prose states no count that appending a round
could invalidate. Both tests are deliberate - earlier revisions of this block
restated totals and round lists in prose, and every one of them went stale the
next time a round was appended. **The P1 line below is stated as a property, not a
count, for that reason**: it said "3 raised" until round 18 raised a fourth, which
is exactly how a restated count fails.

```
P0        = no P0 has ever been raised in any round
P1        = every P1 ever raised is recorded and repaired. **The per-round
            tables below are the list of which rounds raised one, and this block
            does not repeat it** - an enumeration here would go stale the next
            time a P1 is raised, which is exactly how the count this line used to
            carry failed in round 18. What is stable and stated: no P1 was raised
            between round 5 and round 18.
P2        = see the per-round tables below; every raised item is repaired.
            Deliberately not summed, here or anywhere - a hand-tallied total is
            exactly the defect class this log exists to catch, and it has been
            wrong more than once.
ADVISORY  = see the per-round tables; all actioned except one accepted
            (OBS-BRANCH-DRIFT-01, mitigated by the point-in-time labelling).
```

### Full-pass table

Every row is one full 12-scope pass against a single SHA. Extend this table
rather than describing it: a new row is a fact, a new sentence about the rows is
a claim that can drift.

| Round | Auditor | Coverage | P0 | P1 | P2 | ADVISORY |
|---|---|---|---|---|---|---|
| 8 | primary (Claude Code) | 12/12 | 0 | 0 | 2 | 0 |
| 9 | primary (Claude Code) | 12/12 | 0 | 0 | 1 | 0 |
| 10 | different vendor | 12/12 | 0 | 0 | 2 | 0 |
| 11 | another vendor | 12/12 | 0 | 0 | 3 | 0 |
| 12 | primary (Claude Code) | 12/12 | 0 | 0 | 1 | 1 |
| 13 | primary (Claude Code) | 12/12 | 0 | 0 | 2 | 0 |
| 14 | primary (Claude Code) | 12/12 | 0 | 0 | 3 | 0 |
| 15 | different vendor | 12/12 | 0 | 0 | 3 | 0 |
| 16 | another vendor | 12/12 | 0 | 0 | 4 | 0 |
| 17 | another vendor | 12/12 | 0 | 0 | 4 | 0 |
| 18 | primary (Claude Code) | 12/12 | 0 | **1** | 1 | 0 |
| 19 | different vendor | 12/12 | 0 | 1 | 4 | 1 |
| 20 | different vendor | 12/12 | 0 | 0 | 1 | 0 |
| 21 | primary (Claude Code) | 12/12 | 0 | 0 | 3 | 0 |
| 22 | primary (Claude Code) | 12/12 | 0 | 0 | 0 | 0 |
| 23 | primary (Claude Code) | 12/12 | 0 | 0 | 0 | 0 |

Across every round recorded in this log - not only the full passes in the table
above - **no P0 has ever been raised**. That is the one safety property stated in
prose here, and it is safe to state because it can only become false if the track
actually regresses, and if it does, the sentence *should* change.

**An earlier revision of this paragraph also said "the last P1 was round 5".** That
was false when it was written - round 18 had just raised one, and the table 30 lines
above records round 18 and round 19 as `P1=1` - and it is the exact defect class this
block exists to avoid: a restated per-round fact that appending a round invalidates.
It was written by the round whose own finding made it false. **No claim about which
round was the most recent P1 appears in prose anywhere in this report**; the P1
column of the table above is the count, and the per-round sections are the record.
(The one historical statement retained - "no P1 was raised between round 5 and round
18" - is stable, because both of its endpoints are past and fixed.)

### Scope coverage

**No grid of per-scope verdicts is kept here.** An earlier revision carried a
hand-maintained matrix of one `clean`/`NOT CLEAN` cell per scope per round, and it
had gone false: it marked scopes 1-6 clean at rounds 18 and 19 while both rounds'
own verdict files say `S2: NOT CLEAN` (`docs/wave9/audit/round-18-verdict.md`,
`round-19-verdict.md`), and the report's own per-round sections record the same two
P1s. The only authority for which scopes a round found clean is that round's
verdict file; the `Status and the bar` table below and the per-round sections are
the record. A hand-tallied grid re-deriving a fact the verdict files own is a
defect by this section's own rule, so the grid is deleted rather than corrected.

`L8-10` does not cover this section; the deletion is the fix for the class of
defect `L8-10` exists for, applied at the one table neither `L8-10` nor its
round-20 widening reached.

### What the tables do and do not show

The **architecture has been stable** under every full pass. What the **P2 column**
shows is different, and it is the central fact about this track:

- no full pass has ever returned zero findings;
- the P2 column does **not** decline monotonically - it tracks *which sections a
  round happened to re-derive*, not the health of the document set;
- **for most of the track** every finding was in the **reporting or document
  layer** - a count, an index, a coordinate, a field spelling, a stale rationale -
  and most share one class: a hand-maintained copy asserting it reproduces
  something mechanical, then drifting from it;
- **that stopped being true in rounds 16 and 18.** Round 16 found a **test row
  encoding superseded normative behaviour** (`L2-04`), and round 18 found a **P1 in
  a contract**: the canonical chain's stage order had drifted in four of five
  renderings. An earlier revision of this bullet asserted that no finding had ever
  been in a contract, a gate or the execution path - that was true when written
  and is no longer, so it is corrected here rather than left standing.

The distinction matters for how the track is described: **the "only the metadata
drifts" characterisation held for roughly rounds 3-15 and then failed.** What
produced the later findings was not more careful reading of the same text but
asking *different questions of it* - round 16 compared a test row against the
contract it tests, and round 18 checked stage **order** where ten prior passes had
checked only stage **presence**. Both findings were in plain sight the whole time.

That class has recurred in most rounds since round 3 - **the per-round tables
above are the list, and this paragraph deliberately does not restate it**, because
an enumerated list of "which rounds found it" is itself a hand-maintained claim
that a new round invalidates. Each round fixed instances; the mechanical lints
(**counted in `wave9-test-plan.md` §5, which owns the lint set - not enumerated
here**, for the same reason) are the attempt to fix the mechanism. **Whether they
work is decided by a later round being stopped by one, not by the lints existing**
- and there is one such case on record: round 11's index check fired on round 11's
own verdict file.

One honest limit, found in round 14 and worth stating where the lints are
described: the lints check **derived** facts - a count against its table, an index
against a directory, a coordinate against git, a field path against a shape, a
paragraph against its duplicate. They do **not** check prose that characterises or
narrates. Round 13 fixed the count-drift class and, in the same edit, left a
truncated duplicate paragraph - a different failure mode in the same family. Each
repair reduces one way for text to go wrong and writes new text with its own ways
to go wrong. **The loop ends when a round edits nothing**, and every round that
fixes something edits something.

### Status and the bar

| Property | State |
|---|---|
| Known architectural defect | none |
| Converging | yes - no architectural finding has recurred |
| **Proven clean** | **yes** - a full pass returned P0=P1=P2=0 against a SHA containing no repair; the full-pass table above is the record, and this cell does not restate which round |

`W9_PREP_READY = YES` required a full 12-scope pass against the newest SHA
returning `P0=P1=P2=0`, **starting after the last repair**, with the lints in
place. That bar is met. It certifies the PREP documents only: production stays
gated on `WAVE8_CERTIFIED=YES`, which this track does not own.

**The auditor, and how it changed across the track.** The independence
requirement is that the auditor runs in a **different session from the executor**,
and - from round 8 on - on a **different model** from the executor's. How that was
satisfied varied, and it is recorded because it bears on how much the verdicts are
worth.

**The auditor for each FULL PASS is in the `Round`/`Auditor` column of the
full-pass table above** - that table covers the full passes only, which is rounds
8 onward; **for rounds before 8, the auditor is in that round's `AUDITOR_USED`
block in this section.** Neither is repeated here. An earlier revision kept a
second table of rounds-to-auditors in this paragraph, then replaced it with a prose
enumeration - which was worse, because the enumeration went stale the next time a
round was appended (it named "rounds 1 and 8-9 and 12-13" while the table two
paragraphs above already listed round 14 as the primary). Both are deleted, and the
per-round blocks plus the table are the single sources for this fact.

The routing history in one sentence, without round numbers: the primary auditor
was used whenever it was available; when it was rate-limited or unavailable, the
passes fell back to a read-only `plan` agent, on models chosen to differ from each
other and from the executor's. **Codex was never usable in this track** - its
OAuth token is revoked - so the failover chain has always stopped before that link.

Three things are true at once and none of them should be dropped:

- The failover auditor was **not vacuous**: the round-5 failover pass found two P1s
  on its own, and, notably, a dead-entry bug *inside a repair written specifically
  to close an earlier finding*. (An earlier revision said "the failover auditor
  found two P1s" without naming the round - ambiguous, because rounds 4, 5 and 19
  were all failover passes and all raised P1s. The claim is about round 5.)
- It was also **incomplete**: across several attempts it never completed a
  twelve-scope pass, and its second half returned no verdict in three
  consecutive rounds. The complete passes are the rows in the table above.
- **No auditor has seen more than two consecutive rounds**, and rounds 10 and 11
  each used an auditor that had never seen the repository. So there is no
  continuity of judgement across the track - which is exactly why every round
  re-derives from the tree instead of inheriting the previous verdict, and why
  the verdicts are stored verbatim rather than summarised into a running claim.

**The durable audit trail.** Every verdict is stored verbatim under
`docs/wave9/audit/`, with an index that re-derives the two round-4 session B
findings and lists the three open production enablement preconditions. Before
this, verdicts lived only in session output, which is why round 6 returned
`NOT_FOUND` when asked to re-derive round 4's findings. A finding that cannot be
re-read cannot be re-derived, and this is now fixed at the source rather than
worked around.

The trail carries one caveat about itself, found in round 10: the index table is
a **hand-maintained copy**, and it had already fallen a round behind the
directory it indexes. The fix is the same as for the finance counts - the
directory is declared authoritative, the table is an index into it, and `L8-08`
checks the two against each other mechanically. Any document in this track that
states a count, a list, or a set relation should be read the same way: the
artifact it derives from is the authority, not the prose.

**An honest note on what all this auditing has and has not established.** Read
the figures off the `Current state` block above and the per-round tables in this
section; this paragraph deliberately restates none of them, because every earlier
version of it did and every one went stale. What the record shows:

- **The architecture has been stable under repeated full independent passes.**
  That is real evidence, and it is why scopes 1-10 are treated as settled. (An
  earlier revision of this bullet added "and no P1 has been raised since round 5"
  - the same append-invalidated restatement the Current-state block was repaired
  for, surviving here; the P1 column above is the count.)
- **The document layer keeps yielding defects, including in text a repair round
  had just written.** Auditing has been good at finding them and worse at
  stopping them reappearing, because most rounds fixed instances rather than
  mechanisms. The mechanical lints are the attempt to fix the mechanism; whether
  they work is decided by whether a later round is stopped by one, not by the
  lint existing.

---

## 11. Final declaration

```
W9_PREP_READY = YES
W9_PREP_CERTIFIED_SHA = aacc9b4b46213c12b79b6870656f3fb6a50528d7
W9_PRODUCTION_ENABLED = NO
WAVE9_CERTIFIED = NO
```

### 11.1 Why "YES", and what it does not mean

The prep readiness list has twelve conditions. All twelve are now met:

```
[x]  repository recon complete
[x]  dependency matrix complete
[x]  contracts drafted
[x]  threat models complete
[x]  finance inventory complete
[x]  legacy execution paths identified
[x]  test plan complete
[x]  eval plan complete
[x]  no production execution path changed
[x]  no Wave 8 substrate changed
[x]  independent read-only audit ran
[x]  a fresh round confirms the repairs with P0=0, P1=0, P2=0
     <-- met by the round recorded in the Current state block above.
         The round number is deliberately not restated here.
```

The confirming round is the one that returned zero findings against a SHA that
itself contained no repair - the round before it had also returned zero, but it
audited the repair commit, and the bar requires the confirming pass to start
**after** the last repair. Both rounds are in the full-pass table; this section
does not restate which is which, because every earlier version of this paragraph
that named a round went stale.

**What YES does not mean.** It does not enable production. `W9_PRODUCTION_ENABLED`
stays `NO`, and it stays `NO` until `WAVE8_CERTIFIED=YES` - a precondition this
track does not own and has not met. It does not close the three disclosed gaps that
are not findings: the `KIND_FLOOR`/`EFFECT_TABLE`/`OPERATION_TABLE` data does not
exist yet, the paper/simulation provider has no contract, and five adversarial cases
named in the test plan have no row. Each is recorded where it lives, and none of
them is hidden by this declaration.

The history of why this box stayed open for so long is unchanged and worth keeping,
because it is the reason the bar was set where it was: round 4 found a P1 in a
section three earlier rounds had read and passed; round 5 then found the *repair*
of that P1 invalid; and for many rounds after that every finding was in text a
preceding repair round had just written. Declaring readiness on intent rather than
on a clean confirming pass would have been the error this repository already names
for itself in `docs/roadmap.md`.

For the round-by-round verdicts, `docs/wave9/audit/`.

### 11.2 `W9_PREP_READY` is not certification

Restating the brief, because it matters:

```
W9_PREP_READY         != WAVE9_CERTIFIED
W9_PREP_READY         != W9_PRODUCTION_ENABLED
```

---

### 11.3 The readiness bar, and why it should be split

This subsection exists because round 18 was asked directly whether the stated bar
is reachable, and its answer is a recommendation to the owner rather than a defect
in any document. It is recorded verbatim in substance.

**The bar as stated is `P0=P1=P2=0` on a single full pass.** Eighteen rounds have
shown that this conflates two structurally different problems that need different
targets.

**1. Audit-log metadata.** This component is very likely unreachable *by
construction* unless the pointer-only discipline is held as a hard rule - and round
17's repair did hold it, with round 18 finding no new instance of the restatement
class for the first time since round 14. Any prose that restates a fact about the
log (a count, a SHA, a per-round tally) is itself a new checkable claim, so a round
that "fixes" a metadata finding by *correcting* the number rather than *deleting*
it manufactures the next round's finding. The reachable target here is therefore
**"zero restated facts about the audit log outside the README and the round-verdict
files"** - deliberately different from "zero findings", and close to already met.

**2. Substantive content.** This is not exhausted, and round 18 is the evidence:
ten "clean" full passes on S2 all verified stage *identity* and none verified stage
*order* - and the order did not match. That is a real defect that survived ten
rounds not because the content is inexhaustibly buggy, but because every round asked
the same question. The substantive target should be **zero P0/P1/P2 sustained across
two consecutive full passes, each required to attack a documented, non-overlapping
set of adversarial angles**, with the angles tried tracked in an append-only list so
the next round knows what has not been attempted. A single-round `P0=P1=P2=0` across
both axes is achievable in principle but is the wrong instrument: it rewards a round
that gets lucky on angle selection as much as one that is thorough, and it cannot
distinguish "nothing left to find" from "we did not look there yet" - which is
precisely what happened with stage order.

**This is a recommendation, not a change.** The bar governs when
`W9_PREP_READY = YES` may be set, and that is the owner's call, not this track's.
The current bar stands until the owner changes it. What this track records is that
**the honest characterisation after eighteen rounds is "no known architectural
defect, one found and repaired in round 18, and no evidence that the substantive
search is exhausted"** - not "converging to zero".

---


## 12. Honest limits of this PREP

| Limit | Detail |
|---|---|
| Contracts are unratified drafts | The owner ratifies; this track proposes. |
| No implementation, so no test result | Every eval and test cell is `NOT_RUN`. |
| No simulation provider exists | `SIMULATION = 0`; financial tests are blocked until step M9. |
| Wave 8 interfaces may drift | Phase 14 reconciliation (`wave9-wave8-compatibility-gate.md` §5) is defined but cannot run until the gate is met. |
| Census state is unsettled | The census oracle was still being repaired at the Wave 8 lane head observed during PREP (§5.4). |
| The finance cluster remains ungoverned | Disabling/migrating it is a production change and is gated (§5.5). |
| The base carries pre-hardening replay | R8 of the compatibility gate. |
| Recon is from source, not from running the system | No Wave 9 behaviour was observed, because none exists. |

---

## 13. Next action

```
NEXT_ACTION = none for this track. W9_PREP_READY=YES at the SHA named in section
              11. The next action belongs to Wave 8: production execution stays
              gated on WAVE8_CERTIFIED=YES, which this PREP does not own and has
              not met. The three disclosed gaps (the classification tables, the
              simulation provider contract, the five untested adversarial cases)
              are implementation work, not PREP work, and they block enablement
              rather than this declaration.
```

**The bar above is the one currently in force. §11.3 records round 18's finding
that it should be split into two separate targets, with the reasoning - that is a
recommendation to the owner and the owner's decision, not this track's.** The
track continues under the stated bar until the owner changes it.

Transitions between audit, repair and re-audit are performed automatically by
the orchestrating session. The owner is not required to run an auditor, paste
its output, or write the next repair brief. Stops are reserved for a genuine
owner-level blocker: an external credential, a destructive git action, paid
infrastructure, a real architectural choice, or completion.

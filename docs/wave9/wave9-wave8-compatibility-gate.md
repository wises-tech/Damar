# Wave 9 - Wave 8 Compatibility Gate

Status: **PREP - gate DEFINED and EVALUATED. Gate is NOT MET.**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Covers brief Phase 14.

---

## 1. What this gate is for

The brief states that before any Wave 9 production implementation starts:

```
WAVE8_CERTIFIED=YES
FINAL_CENSUS=0/0/0
TWO CONSECUTIVE CLEAN AUDITS
EXACT SAME FINAL SHA
NO MUTATION BETWEEN AUDITS
```

and that Wave 9 PREP contracts must then be **reconciled against the exact
certified Wave 8 interfaces**, because draft Wave 8 APIs may not have survived
unchanged.

This document (a) evaluates the gate honestly at the time of writing, and
(b) defines the reconciliation procedure that must run once it is met.

---

## 2. Gate evaluation

### 2.1 `WAVE8_CERTIFIED=YES`

**NOT MET.**

Evidence:

```
Repo-wide content search for WAVE8_CERTIFIED / WAVE_8_CERTIFIED / W8_CERTIFIED
  -> zero hits.

Wave 8 contract freeze state (evidence checkout):
  C:/Workspace/Damar-audit-evidence/wave7-10/wave8-recon/WAVE8_CONTRACTS_FROZEN.md
  W8-L1 CONTRACT = FROZEN
  W8-L2 CONTRACT = FROZEN
  W8-L3 CONTRACT = FROZEN
  W8-L4 CONTRACT = FROZEN
  W8-L5 CONTRACT = FROZEN
  W8-L6 CONTRACT = FROZEN
  W8-L7 CONTRACT = FROZEN
```

Frozen **contracts** are not certification. `WAVE8_EXIT_STATE.md` states
`WAVE8_IMPLEMENTATION_READY = PARTIAL`, with:

```
W8-L1: YES             SENSORIUM
W8-L2: NO              active perception   (needs governed mode, FG-03)
W8-L3: YES             spatial / scene model
W8-L4: NO              embodiment fabric   (needs governed mode + L3 impl)
W8-L5: YES (initial)   simulation sandbox
W8-L6: NO              closed-loop         (strict serial on L1-L5)
W8-L7: NO              embodied convergence certification
```

and names one disclosed blocker:

```
FG-03: src/cognition/governed/** does not exist.
```

Confirmed by direct filesystem check in the PREP worktree:

```
Test-Path src/cognition/governed   -> False
```

### 2.2 `FINAL_CENSUS=0/0/0`

**NOT MET. Additionally, no final census artifact exists.**

The census is produced by Wave 8's IW1 canonical-ownership migration
workstream. The counters of interest, in the order the brief names them, are:

```
LEGACY_SECOND_PATH
ACTION_CAPABLE_UNGOVERNED
UNCLASSIFIED_LEGACY_REACHABILITY
```

Findings:

| Finding | Detail |
|---|---|
| Last census artifacts on disk | `C:/Workspace/Damar-audit-evidence/wave7-10/wave8-audit/census-final-run1.json` and `census-final-run2.json` |
| SHA those artifacts were produced at | `a7399a1a9482e760af3de778da3a1cb2b72dab14` (`a7399a1`) |
| SHA relationship | `a7399a1` **is an ancestor** of the Wave 8 lane head observed at PREP time (`6a2a25c` on `feat/w8-l4-embodiment-fabric`; that branch was still advancing during PREP). The census artifacts are therefore **stale** relative to that lane's current head. |
| Counters in those artifacts | `LEGACY_SECOND_PATH: 152`, `ACTION_CAPABLE_UNGOVERNED: 62`, `UNCLASSIFIED_LEGACY_REACHABILITY: 4` |
| Census runs agreeing | `census-final-run1.json` and `census-final-run2.json` report identical counters at the identical SHA - so the *reproducibility* property holds, but for a non-zero census. |
| Ancestor censuses | `wave8-audit/iw1/census-before-*.json` (`901f507`), `census-cli-*.json` (`43cab28`), `census-coding-*.json` + `census-phase3a-*.json` (`75fb5d5`), `census-after-*.json` (`ec58cb8`) all report the same 152/62/4 counters. |
| Critical additional finding | The census-oracle repair series on the Wave 8 lane observed at PREP time includes, in order, `ca303c1` ("census oracle C0 ..."), `ca76da3` ("census repair 1 - restore the conservative UNCLASSIFIED net, model optional/explicit invocation and regex literals, measure ingress per entrypoint, unique manifest row ids"), `6a2a25c` ("census repair 2 - depth-independent member-chain net, literal and facade-extracted root identities, regex-text exclusion in every scanner, generator_head_sha") and several further repairs (see the lane). **The census oracle itself was still under repair at that observed head.** A measurement instrument under repair cannot produce a final measurement. The ordering here is the repair *series*, not the three newest commits: the lane has advanced since, so any "newest commit" claim would be a point-in-time observation rather than a durable fact. |

Separately, the Wave 8 executor ledger
(`C:/Workspace/Damar-audit-evidence/wave7-10/wave8-audit/WAVE8_PROGRESS_LEDGER.md`)
records a **different** measurement at `c83b762`:

```
ACTION_CAPABLE_UNGOVERNED = 2
  1. src/plugins/pluginManager.js:8-36
  2. src/core/tools/ToolRegistry.js:82-127
```

Both numbers are reported here without reconciliation, because they are
measurements of different things:

- `62` is the census script's mechanical count of action-capable sink sites
  reachable from the entrypoints.
- `2` is the executor's judgement of remaining ungoverned **path classes**
  (the legacy execution substrate).

Neither is `0`. The brief's gate is `0/0/0`. **The gate is not met on either
measurement.**

### 2.3 `TWO CONSECUTIVE CLEAN AUDITS`

**NOT MET for Wave 8 as a whole.**

Evidence:

| Lane | Audit state |
|---|---|
| W8-L4 | `W8_L4_CODE_INDEPENDENTLY_CLEAN = YES`; R7 CLEAN (0/0/0) and R8 (fresh process, same SHA) zero code findings, zero P0/P1. This is the strongest evidence in the wave. |
| Wave 8 ToolBus / legacy remediation | Ledger table ends at `r6 = a7399a1` with verdict **"AUDIT PENDING (budget exhausted)"**. The legacy remediation is therefore **not** closed by two clean audits. |
| W8-L1 | `w8l1_daybreak_audit_fresh.md` plus rounds r2..r13 present; no certification marker. |
| W8-L2 | `0da2dc6 fix(wave8): close active perception audit findings` - findings were closed, but implementation is `NO` (FG-03). |
| W8-L3/L5 | `w8l3_l5_daybreak_audit_r5.md` latest; findings closed; implementation YES. |
| W8-L6, W8-L7 | Not implemented, therefore not auditable. |
| W8 FG-03 | `defed1b Validate canonical serializer options safely` - workstream in progress; the artifact it is meant to produce is absent at base. |

An audit is only "clean" for a lane whose implementation exists **and** whose
audit loop terminated. For L6 and L7 that is structurally impossible today.
For the legacy remediation the loop terminated by budget exhaustion, not by
convergence.

### 2.4 `EXACT SAME FINAL SHA` / `NO MUTATION BETWEEN AUDITS`

**CANNOT BE EVALUATED - no final SHA exists.**

There is no integrated Wave 8 SHA. The five lanes are siblings with no
convergence branch. Heads below are **observations at PREP time** and are
expected to advance; the load-bearing fact is the merge-base, which does not
change when a lane advances.

| Wave 8 branch | Head (observed at PREP time) | Commits ahead of `f397ce4` |
|---|---|---|
| `feat/w8-l1-sensorium` | `a6c0e423132bf6c72443e068dd0eab60389281c1` | 14 |
| `feat/w8-l2-active-perception` | `0da2dc686924293f70105a2218027775c3292a1b` | 63 |
| `feat/w8-l3-l5-spatial-simulation` | `2dd33cd24e4f3cc58b1f45c4953149d7f155d7c1` | 20 |
| `feat/w8-l4-embodiment-fabric` | `6a2a25c63d7555ad0bfb24c62482e4c6bcd4c56d` | 116 |
| `feat/w8-fg03-governed` | `defed1bacf1bb9a3c9d65656b184f889dcebd068` | 25 |

```
git merge-base --octopus <all five>  ->  f397ce45480cb0fdd972e41914edcb132995a25e
No integration/wave8* branch exists.
```

"Exact same final SHA" presupposes one SHA. There are five, and no merge.

### 2.5 Gate verdict

```
WAVE8_CERTIFIED                 = NO
FINAL_CENSUS                    = NOT 0/0/0  (152 / 62 / 4 at last artifact; census oracle still under repair)
TWO_CONSECUTIVE_CLEAN_AUDITS    = NO
EXACT_SAME_FINAL_SHA            = N/A - no integrated SHA
NO_MUTATION_BETWEEN_AUDITS      = N/A
----------------------------------------------
W9_PRODUCTION_GATE              = WAITING_FOR_WAVE8_CERTIFIED = YES
```

Wave 9 PREP proceeds. Wave 9 production execution does not.

---

## 3. What was done despite the unmet gate (and why that is allowed)

The brief explicitly authorizes PREP work to advance in parallel:

> "Begin immediately. Do not wait for Wave 8 to finish before completing PREP.
> Do not cross the production implementation gate until Wave 8 is fully
> certified."

Everything delivered by this track is drawn from the allowed list:
reconnaissance, architecture, dependency mapping, contracts (drafts), threat
model, capability inventory, migration plan, test definitions, eval
definitions, and documentation. Nothing comes from the forbidden list.

Verification of that claim:

| Forbidden item | Status |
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
| crypto autoExecute enablement | not done (and never enabled at any point) |
| Wave 9 capability registration into active production execution paths | not done |
| bypassing Wave 8 contracts with temporary direct paths | not done |

---

## 4. Draft-vs-final interface risk register

The brief warns: *"Do not assume draft Wave 8 APIs survived unchanged."* This
is the concrete list of Wave 9 dependencies on Wave 8 interfaces that are
**not certified**, and therefore may change.

| # | Wave 9 need | Wave 8 source | State | Reconciliation action when certified |
|---|---|---|---|---|
| R1 | Observation type for affordance/verification input | W8-L1 Sensorium `Observation` (tier T4, `sensor.sensorId`, `frame`, `quality`) | contract FROZEN; implementation YES; branch unmerged | Re-read `W8_L1_CONTRACT.md` at the certified SHA; align field names exactly. |
| R2 | Probe/perception input for L1 | W8-L2 `ProbeRequest` -> `Observation` | contract FROZEN; implementation NO (FG-03) | Wave 9 declares the perception feed as an unimplemented port; nothing to reconcile until L2 exists. |
| R3 | Scene / frame / transform references for device-facing affordances | W8-L3 `scene/frame/transform` | contract FROZEN; implementation YES; unmerged | Re-read at certified SHA; confirm `frame {kind, ref, transformRef}` shape unchanged. |
| R4 | Effector descriptor / hazard / verification vocabulary for L4 | W8-L4 `EffectorDescriptor` per `W8_EMBODIMENT_CONTRACT.md` §4 | contract FROZEN; implementation NO | L4 financial work must NOT assume the effector vocabulary; re-derive after certification. |
| R5 | Simulation snapshot references for L5 planning | W8-L5 snapshot inputs | contract FROZEN; implementation YES (initial) | Confirm the `SIMULATION != REALITY` T10 rule survived; Wave 9 L5 planning remains pure/simulation-only either way. |
| R6 | Governed mode for any production execution of world-changing nodes | FG-03 `src/cognition/governed/**` | **ABSENT** | Wave 9 production execution stays blocked until this exists and is certified. |
| R7 | Manager-owned canonical request ingress | Wave 8 IW1 structural conclusion (needs canonical capability/actuator registrations + Manager-owned ingress) | **NOT IMPLEMENTED** (`ACTION_CAPABLE_UNGOVERNED` non-zero) | L3 composition cannot be production-enabled before this; re-verify at certified SHA. |
| R8 | Replay/durability hardening (dual-witness acknowledgement, anchor ordering, unwitnessed-append compensation) | W8 IW1 commits `b7738ef`..`6a2a25c` | implemented on a Wave 8 lane; **unmerged**; base is the pre-hardening implementation | Re-read `src/runtime/recovery/*` and `auditLedger/*` at the certified SHA; Wave 9's replay-safety contract (test A10) must be re-pointed at the hardened substrate. |
| R9 | Capability kind vocabulary extension for financial | W8 did not add a kind; vocabulary is closed at `tool, extension, device, runtime, provider, system` | FROZEN, closed | Decision deferred (dependency matrix §2.3); must be reconsidered against the certified registry. |

R8 is the most consequential: Wave 9 depends on replay/durability for the
`AMBIGUOUS_PRIOR_EFFECT` discipline, and the base SHA carries the
**pre-hardening** implementation.

---

## 5. Reconciliation procedure (to run when the gate is met)

Named steps so the reconciliation is not improvised later.

| Step | Action |
|---|---|
| G1 | Record the certified SHA. Require all five gate conditions literally met, with artifacts. |
| G2 | Record the Wave 8 interface set: the certified SHA's actual file contents, not the frozen contract documents. |
| G3 | Diff each Wave 9 contract field against the real certified interface. Field-by-field for R1-R9. |
| G4 | For every drift, decide: adopt the certified shape, or record a `FOUNDATION_CHANGE_REQUIRED {file, reason, adapter alternative, consequence}` following the ACC-C0 precedent. |
| G5 | Re-run `git merge-base --octopus` across the certified wave to confirm a single integrated SHA. |
| G6 | Re-verify every `BLOCKED` row of the dependency matrix against the certified SHA; promote only what is genuinely unblocked. |
| G7 | Re-run the census at the certified SHA. Require 0/0/0 before any Wave 9 registration. |
| G8 | Commit the reconciled contracts as a labelled revision (not an in-place silent edit), so the pre- and post-certification shapes are both auditable. |
| G9 | Only then: `W9_PRODUCTION_ENABLED` may be considered. |

Nothing in G1-G9 is performed by this document.

---

## 6. What Wave 9 must NOT do while the gate is unmet

Stated plainly, because these are the tempting shortcuts:

| Temptation | Why it is forbidden |
|---|---|
| Merge a Wave 8 lane into the PREP branch "just for the contracts" | The brief forbids it; it would also make the PREP base uncertifiable and destroy lineage. |
| Implement against the frozen contract documents instead of waiting | The documents are frozen **drafts**; the brief explicitly warns they may not have survived. |
| Fill the `planner: null` slot "inertly" | It is bootstrap-owned composition; the brief lists Damar Manager execution-semantics changes as forbidden. |
| Add the `financial` kind to `kinds.js` now | Owned by another lane; a decision to be ratified (dependency matrix §2.3). |
| Disable `cryptoBotService` autoExecute now | A production-execution change; gated. Recommended, not performed. |
| Build the test harness `tests/wave9/**` now | Creating a harness implies define-then-run; the brief allows test **definitions**, which the test plan provides. |
| Declare `W9_PREP_READY=YES` as if it meant certified | The brief is explicit: `W9_PREP_READY` is not `WAVE9_CERTIFIED` and not `W9_PRODUCTION_ENABLED`. |

---

## 7. PREP self-check

| Question | Answer |
|---|---|
| Is the gate evaluated against real evidence rather than asserted? | Yes - §2, each condition with paths and SHAs. |
| Is `WAVE8_CERTIFIED` verified absent? | Yes - zero content hits, plus `src/cognition/governed` absent on disk. |
| Is the census reported honestly? | Yes - §2.2 reports 152/62/4, both measurements, and the stale-scanner finding. |
| Is "no integrated SHA" reported honestly? | Yes - §2.4, including that the condition is not applicable rather than met. |
| Are Wave 9 dependencies on uncertified interfaces enumerated? | Yes - §4, R1-R9. |
| Is the reconciliation procedure defined? | Yes - §5, G1-G9. |
| Is the R8 pre-hardening replay finding disclosed? | Yes - §4 R8. |
| Does PREP cross the production gate anywhere? | No - §3 verification table. |
| Is `W9_PRODUCTION_ENABLED` left off? | Yes. |

`W8_COMPATIBILITY_GATE = NOT_MET`
`W9_PRODUCTION_GATE: WAITING_FOR_WAVE8_CERTIFIED = YES`

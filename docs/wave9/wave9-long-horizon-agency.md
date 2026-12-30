# Wave 9 - Long-Horizon Agency & Plan Adaptation

Status: **PREP - design DRAFT, not implemented**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Lane: W9-L5 (brief Phase 7)

---

## 1. Purpose

Wave 9 must support undertakings that outlive a single interaction:
multi-step, provider-spanning, environment-sensitive, interrupted and resumed.
The design constraint that makes this safe:

```
No hidden autonomous continuation beyond granted authority window.
```

Long-horizon is a *duration* requirement, not an authority expansion. Nothing
in this document adds permission; everything in it adds bookkeeping.

---

## 2. Required state types

The brief names eight. Each is defined below with the property that makes it
non-redundant - if a type could be derived from another, it would be omitted.

| # | Type | Blunt definition | Why it is not redundant |
|---|---|---|---|
| 1 | `GoalState` | The principal-facing state of the undertaking: what it is, on whose behalf, at what stage. | The objective is a *contract* (immutable bounds); `GoalState` is the *live status* of pursuing it. |
| 2 | `PlanState` | Which plan is current, its graph, and its progress. | A plan can be replaced while the objective survives; `PlanState` is per-plan, `GoalState` spans plans. |
| 3 | `TaskState` | Per-node execution state. | A plan is a static graph; task state is which nodes are pending/running/done/failed, which changes constantly. |
| 4 | `Checkpoint` | A durable, resumable snapshot of the above. | The other three are live state; the checkpoint is the one that survives restart. |
| 5 | `Expectation` | What the plan predicted would be true after a node. | Without it, a deviation cannot be *detected* - only a crash can. |
| 6 | `Observation` | What was actually observed afterwards, from an independent source. | The comparison operand for expectation. |
| 7 | `Deviation` | The computed difference between expectation and observation. | A first-class artifact: deviations are what trigger replanning, and they must be auditable. |
| 8 | `ReplanDecision` | The decision taken in response to a deviation or condition. | Not implied by deviation: the same deviation may lead to continue, replan, pause, cancel or escalate. |

### 2.1 Shapes

```
GoalState {
  goalId, objectiveRef, principalRef
  phase: "FORMING" | "PLANNING" | "EXECUTING" | "PAUSED" | "REPLANNING" | "TERMINATED"
  currentPlanRef?, planGeneration: int
  startedAt, deadline
  budget:   { unit, max, hardStop }                              # declared, per open-world 2.1.1
  budgetAccounting: { spent, remaining }                          # derived read-model, never a contract field
  riskBudget: { maxRiskClass, cumulativeRiskAllowance }            # declared, per open-world 2.1.1
  riskBudgetAccounting: { consumed }                               # derived read-model
  authorityWindow: { openedAt, expiresAt }      # closing this STOPS the undertaking
  terminationReason?                            # from wave9-open-world-contract.md §4
}

PlanState {
  planId, planGeneration, parentPlanId?         # replan lineage
  graph: PlanGraph
  nodeStates: { [nodeId]: TaskState }
  validity: { preconditionsSatisfiedAt, environmentRef, staleAt? }
}

TaskState {
  nodeId, status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED"
                 | "BLOCKED" | "SKIPPED" | "CANCELLED"
  attempts: int, maxAttempts: int
  startedAt?, finishedAt?
  intentRef?          # the ActionIntent produced, if any
  authorityRef?       # the gate decision reference, if any (REFERENCE, not a grant)
  observationRef?     # independent observation, if any
}

Checkpoint {
  checkpointId, at, goalStateRef, planStateRef
  durableRef          # src/runtime/recovery/checkpoint.js artifact
  resumableConditions: [ preconditions that must hold to resume ]
}

Expectation {
  nodeId, expectedEffect, expectedPostcondition
  independenceRequired, freshness: { maxAgeMs }
  predictedAt
}

Observation {
  nodeId, source, independence, observedAt, freshness
  identityBinding, value | unknown
}

Deviation {
  deviationId, nodeId, expectationRef, observationRef
  kind: "NONE" | "PARTIAL" | "CONTRARY" | "UNVERIFIABLE" | "AMBIGUOUS"
  magnitude?, detectedAt
  consequence: "benign" | "recoverable" | "unrecoverable" | "unknown"
}

ReplanDecision {
  decisionId, triggeredBy: { deviationRef? | condition }
  action: "CONTINUE" | "REPLAN" | "PAUSE" | "CANCEL" | "ESCALATE"
  rationale                                 # bounded string, required
  newPlanRef?                               # only for REPLAN
  decidedAt
}
```

**On `budget` / `riskBudget` in the shapes above.** `GoalState` is a *state* type,
not a contract, so it legitimately carries live values that a contract may not
hold. But the declared/derived split still applies, and the fields are named so
that which is which is never in doubt: `budget` and `riskBudget` are the
**declared** shapes, exactly as `wave9-open-world-contract.md` §2.1.1 defines
them (`{unit, max, hardStop}` and `{maxRiskClass, cumulativeRiskAllowance}`), and
the accounting members live in separate `*Accounting` read-models.

An earlier revision spelled `budget` as `{unit, max, spent, remaining}` - which
omitted the contract's required `hardStop` and inline-carried two derived
members - while the adjacent `riskBudget` *did* follow the split. One of the two
concepts got the treatment and the other did not, in consecutive lines. That is
the same "two shapes for one concept" defect `wave9-objective-contract.md` §3.7
names as defective by construction, and the round-5 advisory that fixed
`riskBudget`'s third spelling left `budget` as the outlier. Both are now stated
the same way.

---

## 3. The nine required capabilities

| Capability | Mechanism | Authority implication |
|---|---|---|
| **pause** | `GoalState.phase -> PAUSED`; running `TaskState` nodes are allowed to finish or are cancelled per their compensation requirements | Pausing removes no authority; resuming does not restore it |
| **resume** | Requires the authority window to still be open **and** every `Checkpoint.resumableConditions` to hold | A resume is not a grant; each subsequent `ACT` is still gated |
| **cancel** | `phase -> TERMINATED`, `terminationReason = HUMAN_CANCELLED` | Runs compensation where required |
| **replan** | New `PlanGraph` with `parentPlanId` set; new node-level gate decisions | A replan mints no authority and cannot widen the objective |
| **deadline expiry** | Absolute `deadline` reached | Terminal; the undertaking cannot extend itself |
| **partial completion** | Completion criteria evaluated against what is verified | Reports honestly; an unverified remainder is not "done" |
| **provider failure** | Explicit provider-failure state from L6 | Replan or stop; **never** silently substitute a provider |
| **capability disappearance** | `CAPABILITY_DISAPPEARED` from L1 change detection | Replan if substitutable within the allowed set, else stop |
| **environment change** | `ENVIRONMENT_CHANGED` from L1 `ChangeRecord` | Replan |

---

## 4. The authority-window rule (the core safety property)

```
A PLAN MAY OUTLIVE ITS AUTHORITY WINDOW ONLY BY STOPPING.
```

Concretely enforceable rules:

| # | Rule | Rationale |
|---|---|---|
| 1 | Authority is obtained **per `ACT` node, at execution time**, through the canonical gate. | No cached decisions. |
| 2 | The plan never carries a reusable authority object. | Prevents replay and escalation. |
| 3 | `GoalState.authorityWindow.expiresAt` closing is a **terminal** condition. | No self-renewal. |
| 4 | A replan produces a **new plan**; it does not re-enter the old window. | Replanning cannot resurrect expired authority. |
| 5 | `resume` after a restart requires `authorityWindow` still open. | Restart is not a grant. |
| 6 | Wall-clock advances are checked at every transition, and expiry wins over progress. | A long step cannot outrun its window. |

Rule 6 matters because of this failure mode: a node that hangs for longer than
the remaining window, finishes, and reports success, then triggers the next
node which reads a window that expired during the previous node's execution.
The rule requires the expiry check to precede the next node's gate call.

---

## 5. Adaptation loop

```
     +-------------------------------------------------+
     |                                                 |
  node executes -> Observation (independent)           |
     |                                                 |
     +-> Deviation = compare(Expectation, Observation)  |
              |                                        |
              +-- NONE -------------------------------> next node
              +-- BENIGN -----------------------------> next node (recorded)
              +-- RECOVERABLE --> ReplanDecision(REPLAN) --+
              +-- UNRECOVERABLE -> ReplanDecision(CANCEL | ESCALATE)
              +-- UNVERIFIABLE --> treat as UNRECOVERABLE (fail closed)
              +-- AMBIGUOUS -----> AMBIGUOUS_PRIOR_EFFECT: stop, human resolution

  external trigger (capability disappeared, environment changed,
                    provider failed, deadline near/expired)
     -> ReplanDecision(action)
```

Two deliberate choices:

1. **`UNVERIFIABLE` is treated as `UNRECOVERABLE`, not as success.** Absence
   of an observation is not a successful observation.
2. **`AMBIGUOUS` never retries.** This is the state that produces duplicate
   transfers in real financial systems. It stops and requires a human.

---

## 6. Restart and durability

Reuse, do not reinvent:

| Need | Existing substrate |
|---|---|
| Durable checkpoint artifact | `src/runtime/recovery/checkpoint.js` |
| Restore | `src/runtime/recovery/restore.js`, `validation.js` |
| Lineage / generations | `src/runtime/recovery/lineage.js`, `generation.js`, `manifest.js` |
| Integrity | `src/runtime/recovery/digest.js`, `src/runtime/auditLedger/integrity.js` |
| Durable acknowledgement | `src/runtime/auditLedger/snapshot.js` |

Explicit prohibition: Wave 9 must **not** use
`src/autonomy/CheckpointSystem.js`. That is the older, competing checkpoint
concept, reachable only from the legacy `npm start` autonomy path, and Wave 8
already classified it as pre-existing debt with an adapter-first disposition.
Adding a third checkpoint store would be a defect, not a design choice.

Restart semantics:

| State at crash | Correct behaviour on restart |
|---|---|
| Node `RUNNING` | **Fail closed.** In-flight work is never silently resumed as if still running. |
| Node `SUCCEEDED` with durable acknowledgement | Resume from there. |
| Node `SUCCEEDED` without durable acknowledgement | Treat as `AMBIGUOUS_PRIOR_EFFECT`. Stop; human resolution. |
| Node `PENDING` | Resume normally, subject to authority-window rule 5. |
| Planned-but-unexecuted `ACT` | Re-gate. Never assume a prior decision still holds. |

The third row is the one that prevents duplicate financial effects. Wave 8's
frozen contract states the same discipline for probes: *"Restart: in-flight
probes fail closed (never silently resumed as if still running)"*. Wave 9
adopts it verbatim.

---

## 7. Bounds

| Bound | Why |
|---|---|
| Max plan generation depth | Replanning loops must terminate. |
| Max replans per objective | Same. |
| Max attempts per node | Retry storms are a real failure mode. |
| Max plan nodes / depth / fanout | `PlanGraph.bounds`. |
| Max concurrent undertakings | Resource bound, matching `resourceGovernor`'s existing role. |
| Max wall-clock per node | Prevents the §4 rule-6 failure mode. |

Exhausting any bound produces a termination condition, never a silent
extension.

---

## 8. Interaction with presence and human decision

| Situation | Behaviour |
|---|---|
| Objective requires presence at a node | That node cannot execute without an observed presence signal; the signal is an input to the gate, not a grant. |
| Presence lost mid-node | `PRESENCE_LOST`; stop or park per objective. |
| Replan changes an irreversible node | Objective-level acknowledgement required; the plan cannot self-approve. |
| Deviation is `UNRECOVERABLE` | `ReplanDecision(ESCALATE)`; the principal decides. |

```
PRESENCE SIGNAL != EXECUTION AUTHORITY
```

---

## 9. PREP self-check

| Invariant | Status |
|---|---|
| Support pause | Yes - §3. |
| Support resume | Yes - §3, with checkpoint + window conditions. |
| Support cancel | Yes - §3, with compensation. |
| Support replan | Yes - §5, new plan lineage, no authority. |
| Support deadline expiry | Yes - absolute, terminal. |
| Support partial completion | Yes - §3, verified-completion rule. |
| Support provider failure | Yes - explicit state, no silent substitution. |
| Support capability disappearance | Yes - via L1 change detection. |
| Support environment change | Yes - via L1 change detection. |
| No hidden autonomous continuation | Yes - §4 authority-window rule. |
| No third checkpoint store | Yes - §6 reuses `runtime/recovery`. |
| In-flight work never silently resumed | Yes - §6, matching Wave 8's frozen rule. |
| Ambiguity never retries | Yes - §5. |
| Unverified is not success | Yes - §5 rule 1. |

`LONG_HORIZON_CONTRACT_COMPLETE = YES` (draft complete; not implemented).

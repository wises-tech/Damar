# Wave 9 - Open-World Agency Architecture

Status: **PREP - architecture defined, nothing implemented**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Wave: 9 - Open-World Agency
Track: PREP

---

## 1. Mission

Wave 9 makes Damar capable of **operating against changing real-world
conditions** while authority and execution stay exactly where Wave 8 left
them.

The capability set the track must eventually reach:

- operate against changing real-world conditions
- discover actionable affordances
- form bounded objectives
- select capabilities dynamically
- plan across uncertainty
- interact with external systems
- adapt plans when reality changes
- operate across multiple tools and providers
- maintain continuity across longer tasks
- execute only under explicit canonical authority
- verify outcomes against the real world

**Open-world does NOT mean unrestricted authority.** Every item above is
added to the *decision* layer. Not one of them is added to the *authority* or
*execution* layer.

---

## 2. The architectural invariant (non-negotiable)

Wave 9 builds **on top of** Wave 8. It does not create a parallel execution
system.

Canonical execution remains, unchanged:

```
Interaction / Intent
  -> RuntimeHost -> InteractionBus
  -> Damar Manager
  -> ActionIntent
  -> Authority Gate
  -> Capability Registry / Graph
  -> CanonicalCapabilityExecution
  -> Tool / Driver / Actuator
  -> Verification
  -> Replay / Durability
  -> Durable Audit Acknowledgement
  -> Experience
```

**Stage order matters here and an earlier revision had it wrong.** `Replay /
Durability` is the canonical `state update` stage, which in the Wave 8 chain
(`WAVE8_ENTRY_BARRIER.md`, "Canonical execution path") falls **after**
`Verification`, not before the actuator - i.e. the durable record is written once
the effect is known and verified. An earlier revision of this rendering placed it
immediately after `CanonicalCapabilityExecution`, which would have implied
write-ahead durability and is inconsistent with the `AMBIGUOUS_PRIOR_EFFECT`
discipline the gate's R8 depends on. The order above matches the normative
rendering in `wave9-recon.md` §11.

This chain is confirmed singular across all seven Wave 8 lanes
(`WAVE8_ENTRY_BARRIER.md`, "Canonical execution path").

Wave 9 extends **decision scope**. It may not replace authority or execution
infrastructure.

### 2.1 The one insertion point, and why it is safe

`src/manager/internal/managerBootstrap.js:1094` composes the canonical
Manager with:

```js
planner: null,
// "No production planner is wired in Lane 5 V1; cognition
//  integration is advisory and defaults to null (non-action
//  requests complete without it)."
```

Wave 9's L2 (objective formation) and L3 (capability composition) fill this
slot. That is the *designed* seam - the Manager already expects a planner
dependency and already tolerates its absence.

Two consequences worth stating plainly:

1. Because the slot is consumed by the Manager **inside** the bootstrap
   closure, a Wave 9 planner plugged in here cannot bypass the Manager: the
   Manager still owns the transition to `ActionIntent` and still consults the
   Authority Gate. The planner proposes; the gate decides.
2. The insertion is a **bootstrap-owned composition change**, which the brief
   lists as NOT ALLOWED until Wave 8 is certified. So even though the seam is
   designed, *wiring it* is production work and is gated.

### 2.2 What Wave 9 must never do

| Forbidden | Why |
|---|---|
| New gate, new evaluator, new authority store | `src/action/gate.js` exports no gate constructor **by design**; a second gate is a second authority. |
| New actuator dispatch path | Wave 8 edge `Actuation Fabric --HARD--> W8-L4` states "no second dispatch path". |
| Register Wave 9 capabilities directly into `ToolRegistry` / `pluginManager` / `AIToolRegistry` | Those are the measured ungoverned substrate (S20). |
| A third capability registry | Two already exist (`capability/registry/registry.js`, `capability/capabilityRegistry.js`, plus `autonomy/CapabilityRegistry.js`). |
| A second world model | `src/world/WorldModel.js` owns it; `autonomy/EnvironmentModel.js` is the older sibling to be retired, not duplicated. |
| A third checkpoint store | `runtime/recovery/checkpoint.js` and `autonomy/CheckpointSystem.js` already compete. Wave 9 uses `runtime/recovery`. |
| Provider-specific authority semantics | Providers are untrusted. They supply facts and accept commands; they never grant permission. |
| Executing from a plan node directly | Only the canonical chain executes. |

---

## 3. Layering

Wave 9 adds **eight lanes, arranged as four tiers above the canonical chain,
plus two full-width cross-cutting bands (L4 finance, L6 providers) between
those tiers and the chain.** Nothing is inserted *into* the chain.

```
+===========================================================================+
| L8  WHOLE OPEN-WORLD AGENCY CONVERGENCE                                    |
|     certification that L1..L7 compose without creating parallel authority  |
+===========================================================================+
| L5  LONG-HORIZON AGENCY            | L7  OPEN-WORLD VERIFICATION            |
|     PlanState / TaskState /        |     expected effect vs independent     |
|     GoalState / Expectation /      |     observation; freshness, identity   |
|     Deviation / ReplanDecision     |     binding, postcondition             |
+------------------------------------+----------------------------------------+
| L2  OBJECTIVE FORMATION            | L3  DYNAMIC CAPABILITY DISCOVERY       |
|     ObjectiveContract; DESIRE !=   |     + COMPOSITION                      |
|     OBJECTIVE != AUTHORITY         |     plan graph; nodes are proposals    |
+------------------------------------+----------------------------------------+
| L1  OPEN-WORLD CONTEXT & AFFORDANCE DISCOVERY                              |
|     read-only view: what exists, what changed, what requires authority     |
+===========================================================================+
| L4  GOVERNED FINANCIAL EXECUTION FABRIC                                    |
|     financial capability expressed through the canonical chain, never bypass|
+===========================================================================+
| L6  EXTERNAL-SYSTEM INTERACTION & PROVIDER ABSTRACTION                     |
|     provider-neutral ports; availability never assumed; failure is explicit|
+===========================================================================+
|                    CANONICAL CHAIN (unchanged, Wave 1-8)                   |
|  Interaction -> Manager -> ActionIntent -> Gate -> Registry/Graph ->       |
|  CanonicalCapabilityExecution -> Actuator -> Verification ->               |
|  Replay/Durability -> Durable Audit -> Experience                          |
+===========================================================================+
|                    FROZEN SUBSTRATES (consumed read-only)                  |
|  Authority  Capability Registry/Graph  Actuation  Verification  Recovery   |
|  AuditLedger  Vault  Presence  WorldModel  Cognition  InteractionBus       |
+===========================================================================+
```

### 3.1 Why L4 and L6 are drawn as full-width

They are not peers of L1/L2/L3. L4 is a **cross-cutting governance concern**
(finance is the highest-risk instance of "capability that must never equal
authority"), and L6 is a **cross-cutting boundary** (every lane that touches
the outside world goes through it). Drawing them as bands prevents the common
mistake of implementing a finance lane that "just calls the exchange".

---

## 4. Lane responsibilities and boundaries

### W9-L1 - Open-World Context & Affordance Discovery

**Produces:** an advisory, read-only `AffordanceView`.

**Consumes:** `src/world/WorldModel.js` (facts with `checkedAt` + `source`),
`src/capability/registry/{registry,descriptor,availability,graph}.js`.

**Answers:**

- What can Damar do here?
- What resources exist?
- What interfaces exist?
- What capabilities are currently available / unavailable?
- What changed?
- What requires authority?
- What requires human presence?
- What cannot be verified?

**Boundary:** Affordance discovery is **advisory**. It never executes, never
gates, never registers.

```
AFFORDANCE != CAPABILITY AUTHORITY
```

`availability.js` already answers "usable or not"; it does **not** answer
"what can be done here". L1 is the new question, not a new registry.

**Change detection (W9_OWNED, S18):** Wave 9 must define freshness and
change semantics that World Model's TTL does not cover. The design rule is
inherited from World Model's own discipline: a fact that could not be checked
is reported as `unknown`, never silently dropped.

### W9-L2 - Goal / Objective Formation & Constraint Binding

**Produces:** `ObjectiveContract` (see `wave9-objective-contract.md`).

**Consumes:** L1's `AffordanceView`; `src/authority/*` for what authority
context exists; `src/runtime/presence/*` for whether human presence is
available (as a fact, not a permission).

**Boundary:** no model-generated objective gains execution authority.

```
DESIRE != OBJECTIVE
OBJECTIVE != AUTHORITY
```

**Insertion:** the canonical Manager's `planner` slot (section 2.1).

### W9-L3 - Dynamic Capability Discovery & Composition

**Produces:** a plan graph whose nodes are **capability proposals**.

**Consumes:** registry + graph + L1's affordance view + L2's objective.

**Boundary:** composition produces a plan. It does not execute tools.

```
PLAN != AUTHORITY
CAPABILITY != AUTHORITY
```

Every consequential node must still pass canonical authority and canonical
execution. A composition that names a forbidden capability is a planning
error, not an execution path.

**Hard dependency:** the Manager-owned ingress that mints canonical requests
(S20). Until Wave 8's structural conclusion is implemented, L3 can be
designed and simulated but not production-enabled.

### W9-L4 - Governed Wealth / Banking / Financial Execution Fabric

**Produces:** `FinancialActionIntent` + financial verification policy.

**Boundary:**

```
FINANCIAL CAPABILITY != FINANCIAL AUTHORITY
```

PREP scope is **inventory + contract + threat model only** - see
`wave9-financial-execution-prep.md`. No real-money execution is enabled in
PREP, and the eventual shape is: the financial capability is expressed as an
ordinary canonical capability (kind decision recorded in the dependency
matrix §2.3), executed through the canonical chain, with credentials
referenced through `SecretRef` and never in model-visible context.

### W9-L5 - Long-Horizon Agency & Plan Adaptation

**Produces:** `PlanState`, `TaskState`, `GoalState`, `Checkpoint`,
`Expectation`, `Observation`, `Deviation`, `ReplanDecision`.

**Supports:** pause, resume, cancel, replan, deadline expiry, partial
completion, provider failure, capability disappearance, environment change.

**Boundary:** no hidden autonomous continuation beyond the granted authority
window.

**Reuse:** planning checkpoints reuse `src/runtime/recovery/checkpoint.js`.
Wave 9 does not add a third checkpoint notion.

### W9-L6 - External-System Interaction & Provider Abstraction

**Produces:** provider-neutral interfaces for web services, APIs, external
applications, financial providers, communication platforms, devices, cloud
services.

**Boundary:**

```
PROVIDER RESPONSE != VERIFIED STATE
PROVIDER AVAILABILITY != ASSUMED
```

Provider failure produces explicit state. No provider-specific authority
semantics exist.

### W9-L7 - Open-World Verification / Outcome Tracking

**Produces:** verification contracts binding expected effect to an
**independent** observation.

```
TOOL RETURN != REAL-WORLD EFFECT
```

**Reuse:** the mechanism is `src/action/verification/*`. Wave 9 adds the
*source vocabulary* (who observed it, how fresh, how confident, bound to
which identity) - not a parallel verifier.

### W9-L8 - Whole Open-World Agency Convergence

**Produces:** a certification that L1..L7 compose without creating parallel
authority or a parallel execution path.

**Critical:** L8 is a **certification** lane, like Wave 8's L7. It is
strict-serial on all other lanes and cannot begin until they are green.

---

## 5. Control flow of one open-world task (design, not implementation)

```
1.  Interaction arrives (InteractionBus / any channel)
2.  Manager receives it
3.  L1  AffordanceView assembled (read-only)
        - what exists, what changed, what is unavailable, what needs authority
4.  L2  ObjectiveContract formed
        - principal, scope, constraints, risk class, budget, deadline
        - allowed / forbidden capability sets
        - verification criteria, completion criteria, cancellation conditions
        - authority reference   <-- a REFERENCE, never a grant
5.  [DESIRE/OBJECTIVE ends here. Nothing above has executed or authorized.]
6.  L3  Plan proposed against the objective
        - nodes are capability proposals
        - forbidden capabilities named by the plan are a planning error
        - plan is a PLAN, not an AUTHORITY
7.  Per consequential node:
        ActionIntent  ->  Authority Gate  ->  Registry/Graph
           ->  CanonicalCapabilityExecution
           ->  Tool/Driver/Actuator  ->  Verification  ->  Replay/Durability
        (UNCHANGED canonical chain, once per node)
8.  L7  Verify the effect against an independent observation
        - expected effect, observation, source, freshness, confidence,
          identity binding, postcondition
9.  Durable Audit Acknowledgement
10. Experience
11. L5  Expectation vs Observation -> Deviation?
        - none        -> continue
        - deviation   -> ReplanDecision (replan | pause | cancel | escalate)
        - deadline    -> terminate per objective's cancellation conditions
        - capability gone -> replan or escalate
12. Repeat from 6 within the objective's authority window and budget
```

Step 7 is the canonical chain's **per-node execution segment**, reproduced
without change: the front of the chain (`Interaction / Intent -> RuntimeHost ->
InteractionBus -> Damar Manager -> cognition/context`) has already happened at
steps 1-2, and the tail (`Verification -> state update -> Experience`) is steps
8-10, so this rendering is the middle of one chain rather than a different one.
The **normative full quotation** of the chain is
`wave9-recon.md` §11 "Canonical execution path". The renderings here,
in `wave9-capability-composition.md` §B7, in `wave9-objective-contract.md` §7.4
and in `wave9-prep-report.md` §7.1 name the same stages with **substrate names**:
`CanonicalCapabilityExecution` is the `node` / `distributed routing (dexec)`
dispatch (dependency-matrix S2), and `Replay / Durability` is the `state update`
(dependency-matrix S8). `cognition/context` appears in the normative rendering
only. The stage-for-stage mapping is tabulated in `wave9-recon.md` §11 and is
what makes the equivalence checkable - this paragraph deliberately does not
assert "no stage added or removed" on its own, because that claim is only
verifiable against that table. Wave 9 contributes steps 3, 4, 6, 8, 11 - all
decision and observation, none execution.

---

## 6. Authority-window discipline (L5's hardest rule)

An objective binds an authority reference and a time horizon. Long-horizon
agency must not grow into unbounded autonomy. The rule:

```
A PLAN MAY OUTLIVE ITS AUTHORITY WINDOW ONLY BY STOPPING.
```

Concretely:

- Each consequential node consumes authority through the canonical gate at
  execution time. Authority is never cached and re-applied by the planner.
- The objective's window expiring mid-plan **stops** the plan; the plan
  cannot renew its own window.
- A replan produces a **new** plan with its own node-level authority checks.
  A replan still does not mint authority.
- Human presence, where required, is a *signal input to the gate*. It is not
  the authority itself.

```
PRESENCE SIGNAL != EXECUTION AUTHORITY
```

---

## 7. Uncertainty handling

Planning across uncertainty is a Wave 9 requirement, so uncertainty must be a
first-class, **declared** field rather than prose:

| Concept | Meaning | Rule |
|---|---|---|
| `knownness` per fact | checked / stale / unknown | Unknown is reported, never assumed favourable. |
| `confidence` | 0..1 scoring | Advisory only. |
| `freshness` | age of observation | Consumed by L7 before trusting. |
| `reversibility` | reversible / compensable / irreversible | Irreversible nodes need the strictest authority. |
| `risk_class` | objective and node level | Drives gate strictness. |

Existing precedent: Wave 8 already ratified **`CONFIDENCE != AUTHORITY`**
(ADR-06 "confidence is computed, never assigned"). Wave 9 adopts it: a
confidence value is never a permission check.

---

## 8. What PREP deliberately did not do

| Not done | Reason |
|---|---|
| No `src/wave9/**`, `src/agency/**`, or any production module | Production implementation is gated on `WAVE8_CERTIFIED=YES`. |
| No capability registered anywhere | Registration is gated; also S20. |
| No change to `kinds.js` | Owned by another lane; a decision to be ratified (§2.3 of the matrix). |
| No change to the Manager's `planner: null` slot | Bootstrap-owned composition; gated. |
| No change to any Wave 8 substrate | Hard requirement of the brief. |
| No credential moved or read | PREP is inventory only. |
| No live provider call | All provider design is offline. |

---

## 9. Wave 9 PREP self-check

| Invariant | PREP status |
|---|---|
| Wave 9 builds on top of Wave 8, not beside it | Architecture has zero new execution paths; the only seam is the existing empty `planner` slot. |
| Canonical execution singular | Inherited unchanged; §2.2 forbids all four fork vectors. |
| No production execution enabled | No production file changed. |
| No authority infrastructure replaced | `src/action/*`, `src/authority/*` untouched. |
| Financial execution not enabled | Inventory + contract only. |
| Credentials opaque | `SecretRef` adopted as the only credential shape. |
| Affordance advisory | `AFFORDANCE != CAPABILITY AUTHORITY` stated and enforced by design. |
| Objective does not grant authority | `DESIRE != OBJECTIVE != AUTHORITY` stated and enforced by design. |
| Plan does not grant authority | `PLAN != AUTHORITY` stated and enforced by design. |
| Verification independent of the actor | `TOOL RETURN != REAL-WORLD EFFECT` stated and enforced by design. |

`OPEN_WORLD_CONTRACT_COMPLETE`, `OBJECTIVE_CONTRACT_COMPLETE`,
`CAPABILITY_COMPOSITION_COMPLETE`, `LONG_HORIZON_CONTRACT_COMPLETE`,
`PROVIDER_ABSTRACTION_COMPLETE`: see the respective PREP documents; all are
drafted, none implemented.

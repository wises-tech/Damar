# Wave 9 - Affordance Discovery & Dynamic Capability Composition

Status: **PREP - design DRAFT, not implemented**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Covers brief Phases 5 (affordance discovery) and 6 (dynamic capability composition), lanes W9-L1 and W9-L3.

---

## Part A - Affordance discovery (W9-L1, Phase 5)

### A1. What an affordance is, and what it is not

An **affordance** is an advisory answer to "what could be done here, right
now, by this system, and what would it cost in authority?"

```
AFFORDANCE != CAPABILITY AUTHORITY
```

An affordance is not:

| Not | Why |
|---|---|
| A permission | Permission is a gate decision, per action, at execution time. |
| A capability registration | The registry is the source of truth for *what exists*. L1 never registers. |
| A plan | An affordance view is not ordered toward an objective. |
| A prediction of success | It states possibility, not outcome. |
| A provider advertisement | Providers are untrusted; a provider's claim of capability is a *fact to check*. |

### A2. The nine required questions

L1 must be able to answer each, and must be able to answer **"unknown"** for
each. An inability to answer is a reported result, never a silent omission.

| # | Question | Primary source | Unknown-reporting rule |
|---|---|---|---|
| 1 | What can Damar do here? | `src/capability/registry/registry.js`, `descriptor.js` | A descriptor whose availability cannot be resolved is `unknown`, not `available`. |
| 2 | What resources exist? | `src/world/WorldModel.js` facts (`value`, `source`, `checkedAt`, `unknown`) | Existing discipline: `tidakDiketahui()` reports `unknown: true` with a reason rather than dropping the fact. |
| 3 | What interfaces exist? | registry kinds (`provider`, `device`, `extension`, `runtime`), `src/integrations/*`, `src/providers/*` | An interface not probed is `unknown`. |
| 4 | What capabilities are currently available? | `src/capability/registry/availability.js` | Availability is already first-class; L1 reads it. |
| 5 | What capabilities are unavailable? | same | Unavailability is reported explicitly, **never** as absence. |
| 6 | What changed? | **W9_OWNED** (see A3) | If no prior observation exists, the answer is "no baseline", not "nothing changed". |
| 7 | What requires authority? | registry descriptors + `src/action/gate.js` vocabulary | L1 can say *"this would require a gate decision"*; it can never say *"this is authorized"*. |
| 8 | What requires human presence? | `PresenceRequirement` from the objective + `src/runtime/presence/*` | Presence unobserved = unsatisfied. |
| 9 | What cannot be verified? | absence of a `VerificationRequirement` with `independence >= independent` | Explicitly listing the unverifiable is required; this is what stops a plan from being built on unchecked steps. |

### A3. Change detection (the genuinely new part)

World Model's existing model is `TTL_MS = 60_000` plus `checkedAt`. That
answers "is this fact stale". It does **not** answer "what changed", and
"what changed" is the core of open-world operation.

Design:

```
ChangeRecord {
  subject:    string          # fact path or capability id
  prior:      { value, checkedAt, source } | "no-baseline"
  current:    { value, checkedAt, source } | "unknown"
  kind:       "APPEARED" | "DISAPPEARED" | "VALUE_CHANGED" | "BECAME_UNKNOWN" | "BECAME_STALE"
  observedAt: timestamp
}
```

Rules:

1. `BECAME_UNKNOWN` is a first-class change. A fact that stops being checkable
   is a change in the world's knowability, and a plan built on it must be
   revisited. Today it would be invisible.
2. `no-baseline` is not `VALUE_CHANGED`. Claiming change without a prior
   observation is fabrication.
3. Change records are **evidence**, not authority. A change may trigger L5
   replanning; it may never trigger execution.

### A4. Affordance view shape

```
AffordanceView {
  schemaVersion: 1
  capturedAt:    timestamp
  subject:       { principalRef, scope, environmentRef }

  available:     [ Affordance ]        # what could be done
  unavailable:   [ Affordance ]        # explicitly not available, with reason
  unknown:       [ AffordanceNeeded ]  # asked-but-unresolvable, with reason
  changed:       [ ChangeRecord ]      # since a supplied prior view, if any
  requiresAuthority: [ AffordanceRef ] # would need a gate decision
  requiresPresence:  [ AffordanceRef ] # would need a human present
  unverifiable:      [ AffordanceRef ] # no independent observation available
  bounds:        { ... }
}

Affordance {
  capabilityId:      string     # canonical id, or a need description if unregistered
  kind:              string     # from the closed kind vocabulary
  reversibility:     "reversible" | "compensable" | "irreversible"
  externalEffect:    boolean
  freshness:         { checkedAt, maxAgeMs }
  confidence:        number     # COMPUTED, never caller-supplied (ADR-06)
  evidence:          [ {source, checkedAt} ]
  authorityRequirement: "gate-decision"   # NOT a boolean, NOT a grant

  # `reversibility` and `externalEffect` above are WAVE 9-COMPUTED fields, not
  # registry fields: a `CapabilityDescriptor` carries no such members (see
  # wave9-objective-contract.md §3.1). They are produced by the Wave 9
  # classification (EFFECT_TABLE / OPERATION_TABLE / KIND_FLOOR) applied to the
  # descriptor's `kind`, `effects[]` and `operations[]`, and an unclassified
  # token yields the ceiling class (`FINANCIAL`), not a benign one.
}
```

Note `authorityRequirement: "gate-decision"` - the affordance states that a
decision will be needed. It has no vocabulary for stating the decision's
result. That is deliberate: it makes "affordance says approved" unrepresentable.

### A5. L1 boundaries

| L1 may | L1 may not |
|---|---|
| read registry, World Model, presence signals | register a capability |
| report availability, unavailability, unknown | gate anything |
| compute confidence | author a `confidence` field from caller input |
| produce a `ChangeRecord` | execute anything |
| state that authority would be required | state that authority exists |

---

## Part B - Dynamic capability composition (W9-L3, Phase 6)

### B1. The composition law

```
Composition produces a PLAN / execution graph.
Composition NEVER directly executes tools.
Every consequential node must still pass canonical authority/execution.
```

A composed plan is data. It has exactly one way to affect the world: by
becoming a sequence of `ActionIntent`s that the gate evaluates one at a time.

### B2. Composition primitives

The brief's examples map to a small, closed set. Composed nodes are of five
types, and only one of them can touch the world:

| Node type | Touches the world | Needs a gate decision |
|---|---|---|
| `OBSERVE` | no (read-only) | no, but is still recorded |
| `INFER` | no (pure) | no |
| `DECIDE` | no (pure) | no |
| `ACT` | **yes** | **yes, always, per node** |
| `VERIFY` | observes, does not change | no |

This is the whole safety property of composition: a plan graph can be
arbitrarily large, and the number of nodes that can change reality is exactly
the number of `ACT` nodes, each of which is individually gated.

### B3. The brief's two example chains, formalized

```
search  -> inspect -> decide -> act -> verify
```

```
OBSERVE(search)   # read
OBSERVE(inspect)  # read
DECIDE(choose)    # pure
ACT(consequential)  <-- canonical chain, gate decision required
VERIFY(independent observation)  <-- L7 requirement
```

```
observe -> navigate -> manipulate -> verify
```

```
OBSERVE(observe)     # read (sensors / world model)
ACT(navigate)        # CONSEQUENTIAL - changes physical/positional state
ACT(manipulate)      # CONSEQUENTIAL - changes physical state
VERIFY(independent)  # L7
```

Note the second example: `navigate` is an `ACT`, not a step in a pipeline.
The example's own shape tempts an implementer to treat "navigate" as part of
"reaching the manipulation step" rather than as a separately-gated
consequential action. The contract names that explicitly so it cannot happen
by accident.

### B4. Plan graph shape

```
PlanGraph {
  schemaVersion: 1
  planId:        string
  objectiveRef:  ObjectiveRef        # the plan is always bound to one objective
  nodes: [ PlanNode ]
  edges: [ { from, to, kind: "data" | "precondition" | "ordering" } ]
  bounds: { MAX_NODES, MAX_DEPTH, MAX_FANOUT }
}

PlanNode {
  nodeId:          string
  type:            "OBSERVE" | "INFER" | "DECIDE" | "ACT" | "VERIFY"
  capabilityId?:   string          # required for OBSERVE and ACT
  inputs:          [ nodeId ]      # must be acyclic
  preconditions:   [ Condition ]
  postconditions:  [ Condition ]
  reversibility:   "reversible" | "compensable" | "irreversible"
  compensationRef?: string         # required when compensable
  verificationRef?: string         # required when ACT
  toleratesDegraded?: boolean      # default false; see provider §3.1 rule 5
  uncertainty:     { knownness, confidence, freshness }
}
```

Structural rules that make a plan **invalid** (fail closed):

| Rule | Reason |
|---|---|
| `ACT` node without `verificationRef` | An unverifiable action is not plannable. |
| `ACT` node naming a capability in `objective.prohibitedActions` | Planning error; never a runtime surprise. |
| `ACT` node naming a capability outside `objective.allowedCapabilities` | Same. |
| `ACT` node whose `reversibility` is `irreversible` without an objective-level acknowledgement | Irreversibility requires explicit authority, not plan discretion. |
| cycle in `edges` | The registry's own graph already has `wouldCreateCycle` / `collectAllCycles`; the plan graph must be acyclic the same way. |
| node count or depth over `bounds` | Unbounded plans are unbounded undertakings. |
| `VERIFY` node whose only source is the acting node | Violates `TOOL RETURN != REAL-WORLD EFFECT`. |

### B5. Reuse: the graph already exists as a capability

`src/capability/registry/graph.js` provides `wouldCreateCycle`,
`collectAllCycles`, `resolveDependencyStatus`, `transitiveDependencies`.
Wave 9's plan graph validity check is the same class of check applied to a
plan rather than to the registry. It should reuse the existing module's
semantics - a plan graph and a capability dependency graph are both DAGs and
both need cycle refusal. Reimplementing cycle detection would be the exact
"re-implementing what's a few files over" defect.

### B6. Discovery (dynamic capability discovery)

Discovery answers: *between planning and execution, the set of capabilities
may have changed. What now?*

```
DiscoveryResult {
  requested:  [ capabilityId | CapabilityNeed ]
  resolved:   [ { need, capabilityId, descriptor, availability, freshness } ]
  missing:    [ { need, reason: "unregistered" | "unavailable" | "unknown" } ]
  changed:    [ ChangeRecord ]      # from L1
  discoveredAt: timestamp
}
```

Rules:

1. A capability that **disappears mid-plan** is not a failure of the plan; it
   is a `CAPABILITY_DISAPPEARED` termination condition (L5 replans or stops).
2. Discovery never registers. If a needed capability is unregistered, L3
   reports the gap. It does **not** synthesise a capability.
3. This is the direct answer to the legacy hazard in
   `src/autonomy/SkillFactory.js`, which mints new capabilities from model
   output at runtime. Wave 9 discovery is read-only by design; the
   capability-minting path is precisely what must not be revived.

### B7. Authority interaction, stated once

For every `ACT` node the plan produces, the sequence is:

```
plan node (proposal, no power)
  -> ActionIntent            src/action/intent.js
  -> Authority Gate          canonical, bootstrap-composed
  -> Capability Registry     canonical
  -> CanonicalCapabilityExecution
  -> Tool/Driver/Actuator
  -> Verification
  -> Replay/Durability
  -> Durable Audit Acknowledgement
```

Nothing in L1 or L3 appears in that list. That is the acceptance criterion for
this lane.

**`Replay/Durability` sits after `Verification`**, because it is the canonical
`state update` stage and the durable record is written once the effect is known and
verified (see `wave9-recon.md` §11's normative chain and `WAVE8_ENTRY_BARRIER.md`).
An earlier revision of this rendering placed it before `Tool/Driver/Actuator`, which
inverted a sequencing the gate's R8 treats as consequential.

### B8. Where this plugs in

`src/manager/internal/managerBootstrap.js:1094` already composes the Manager
with `planner: null` and the comment *"No production planner is wired in Lane 5
V1; cognition integration is advisory and defaults to null"*. L3's planner is
what fills that slot.

Wiring it changes bootstrap-owned composition, which the brief gates behind
`WAVE8_CERTIFIED=YES`. PREP defines the contract only.

### B9. Hard dependency: the Manager-owned ingress

Wave 8 measured `ACTION_CAPABLE_UNGOVERNED = 2`
(`src/plugins/pluginManager.js:8-36`, `src/core/tools/ToolRegistry.js:82-127`)
and recorded that closing them requires canonical capability/actuator
registrations **plus a Manager-owned ingress that can mint a canonical request
for an authenticated principal**.

L3 composes plans that become canonical requests. If L3 were wired before
that ingress exists, composed plans would have no governed path to execution
and would be pushed toward the ungoverned substrate. L3 production enablement
is therefore conditioned on S20, not merely on Wave 8 certification.

---

## C. PREP self-check

| Invariant | Status |
|---|---|
| `AFFORDANCE != CAPABILITY AUTHORITY` | Enforced: A4 has no vocabulary for an authorization result. |
| Composition never executes | Enforced: B1, B2 (only `ACT` touches the world, each individually gated). |
| Every consequential node passes the canonical chain | Enforced: B7; L1/L3 are absent from the chain. |
| Forbidden capability in a plan = planning error | Enforced: B4 structural rules. |
| Unverifiable action is unplannable | Enforced: B4 requires `verificationRef` on every `ACT`. |
| Discovery is read-only | Enforced: B6 rule 2. |
| No third registry, no third graph implementation | Enforced: B5 reuses `capability/registry/graph.js`. |
| No hidden autonomous continuation | Enforced by objective deadline/budget + L5 authority-window rule. |
| Provider availability never assumed | Enforced: A2 #3 (not probed = unknown). |

`CAPABILITY_COMPOSITION_COMPLETE = YES` (draft complete; not implemented).

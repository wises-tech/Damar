# Wave 9 - OpenWorldAgencyContract

Status: **PREP - contract DRAFT, not implemented, not ratified**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`

---

## 1. Purpose and ownership law

`OpenWorldAgencyContract` is the provider-agnostic description of **one
bounded open-world undertaking**. It says what is being attempted, under
whose authority, inside which limits, and how it will be judged - and it says
nothing about how any particular provider, tool or exchange works.

Ownership law:

```
No provider implementation owns this contract.
This contract does not own authority.
This contract does not execute.
```

The contract is referenced by the L2 objective, consumed by L3 composition,
inspected by L5 for adaptation and by L7 for verification. Owning it in any
one of those lanes would let that lane define the others. It is therefore a
shared, inert vocabulary - the same pattern as `src/action/gate.js`
(inert decision vocabulary) and `src/capability/registry/kinds.js`
(closed kind vocabulary).

### 1.1 Conventions inherited from existing contracts

Wave 9's contract style is copied from contracts already in the repository,
not invented:

| Convention | Source of the convention |
|---|---|
| `"use strict"`, CommonJS, explicit `SCHEMA_VERSION` | `src/action/intent.js` (`INTENT_SCHEMA_VERSION`) |
| Bounded everything, with an explicit `BOUNDS` frozen object | `src/action/intent.js` `BOUNDS` |
| String-only serialized input, single-pass detach | `src/action/intent.js` `detach()` |
| Authority-shaped keys rejected recursively | `src/action/intent.js` `INTENT_AUTHORITY_TOKENS` |
| Unknown/malformed input fails **closed** | `src/capability/registry/kinds.js` `canonicalKind` |
| Credentials are opaque references | `src/runtime/vault/ref.js` `SecretRef` |
| Timestamps absolute, never relative durations | Wave 8 frozen contracts ("`deadline` is absolute (ISO/ms), not a relative duration") |
| Computed values are computed, never caller-assigned | Wave 8 `gain`/`confidence` rule; ADR-06 |

The last two matter specifically: a caller-supplied `gain`, `confidence` or
`risk_class` is not trusted. Risk class is derived; confidence is computed.

---

## 2. Required fields

Every field below is **required** unless marked optional. "Authority-shaped"
marks a field the contract deliberately forbids as an input.

| # | Field | Type | Meaning | Notes |
|---|---|---|---|---|
| 1 | `schemaVersion` | int | Contract version | `1` |
| 2 | `agencyId` | string | Identity of this undertaking | Bounded; opaque; not an authority token |
| 3 | `objective` | `ObjectiveRef` | Reference to the bound objective | See `wave9-objective-contract.md`. A **reference**, never an inline grant |
| 4 | `principal` | `PrincipalRef` | On whose behalf | Must resolve through the canonical trusted identity path; a caller cannot mint a principal |
| 5 | `authorityContext` | `AuthorityContextRef` | The context the gate will evaluate against | **A reference to authority, never authority itself** |
| 6 | `environmentState` | `EnvironmentSnapshotRef` | World state at formation time | Points at L1's view; carries freshness |
| 7 | `knownUncertainties` | `Uncertainty[]` | Declared unknowns | Each: `{what, why, confidence, howResolved}` |
| 8 | `capabilityRequirements` | `CapabilityRequirement[]` | What capabilities are needed | Shape **owned by `wave9-objective-contract.md` §3.7** and carried by reference; do not redefine. A requirement is `{need, capabilityId, kind?, note?}` and carries **no** consequence/risk field - the risk derivation reads the canonical registry descriptor via `registry.get(capabilityId)`, never the requirement |
| 9 | `allowedCapabilitySet` | string[] | Capabilities the plan may name | Canonical capability ids. **Same set as the objective contract's `allowedCapabilities`** - the two names refer to one concept; the objective contract owns it, this contract references it. Do not treat the pair as two sets |
| 10 | `forbiddenCapabilitySet` | string[] | Capabilities the plan must never name | Canonical capability ids; **takes precedence over allowed**. **Same set as the objective contract's `prohibitedActions`** - one concept, two names |
| 11 | `budget` | `Budget` | **Declared** spend authority; accounting is derived | `{unit, max, hardStop}` - see §2.1 note. `spent`/`remaining` are **not** contract fields |
| 12 | `timeHorizon` | `TimeHorizon` | Absolute window | `{startsAt, endsAt}` absolute; expansion is a new contract |
| 13 | `riskBudget` | `RiskBudget` | **Declared** risk allowance; consumption is derived | `{maxRiskClass, cumulativeRiskAllowance}`. `consumed` is **not** a contract field |
| 14 | `verificationRequirements` | `VerificationRequirement[]` | How success is established | Each: `{node?, expectedEffect, observationSource, freshness, independence}` |
| 15 | `terminationConditions` | `TerminationCondition[]` | When the undertaking stops | See §4 |
| 16 | `rollbackRequirements` | `CompensationRequirement[]` | What must be reversible | Each: `{node, compensable, compensationPlanRef?, irreversible?}` |
| 17 | `humanPresenceRequirement` | `PresenceRequirement` | When a human must be present | `{required, scope, satisfactionPolicy}` |
| 18 | `externalProviderConstraints` | `ProviderConstraint[]` | Provider-side limits | Each: `{provider, constraint, evidence}` |

### 2.1 Fields that must NOT be accepted from the caller

Rejected recursively. The authoritative authority-token set is **not**
reproduced here: it is `INTENT_AUTHORITY_TOKENS` in `src/action/intent.js`,
and an implementation must **import** it rather than hand-copy a subset. As of
the PREP base SHA that canonical set is 26 tokens:

```
authority, authorized, authorization, authorisation,
permission, permissions, approved, approval, approve,
ownerapproved, owner, admin, administrator, root, superuser,
grant, granted, trusted, trust, privilege, privileged,
role, roles, canexecute, allowed, allow
```

**Matching is exact, not containment:** the canonical check is
`INTENT_AUTHORITY_TOKENS.has(String(key).toLowerCase())`, so `entitlement`,
`delegated`, `signer` and `witness` are *not* matched by it. Wave 9 adds the
agency/financial-shaped authority names the canonical set does not contain,
including those containment forms. **All entries below are stored
lower-cased**, because the canonical check lower-cases the key before an exact
set lookup - a camelCase entry could never fire:

```
financialauthority, canexecutefinancial, exechtoken, authtoken,
entitlement, entitlements, delegated, delegation, signer, witness,
isauthorized, ownerapproval, approvedbyowner, grantedby, elevated,
gateoverride, adminoverride,
clientsecret, client_secret, credential, credentials, accesskey,
private_key, sessionkey, vaulttoken
```

The containment entries are present because exact matching does not catch them,
and they are stored lower-cased because the matcher lower-cases the key first.
An entry written `isAuthorized` in this list would never match an input key:
the key is lower-cased to `isauthorized` and the set would be holding
`isAuthorized`. Storing and comparing lower-cased on both sides is the only
form that works, and it is the form this list uses.

Agency-shaped inputs that a *planner* may propose but that must be resolved
elsewhere, not accepted here:

```
spent, remaining, confidence,
riskclasseffective, risk_class_effective,
presencesatisfied, presence_satisfied,
authorityreferenceverified, authority_reference_verified
```

These are **outputs of evaluation**, never inputs of declaration. Accepting
any of them would be the contract-level form of the exact defect the brief
names as "model invents authority".

**Both spellings of each multi-word entry are listed deliberately, and the
mechanism is the same one §2.1 uses for its authority-token list: an exact match
against the key lower-cased.** That matcher lower-cases but does **not** strip
separators, so `riskClassEffective` and `risk_class_effective` lower-case to two
different strings - `riskclasseffective` and `risk_class_effective` - and a list
holding only one of them would let the other through. Listing one form and not
the other is the "a missing token is an accepted token" failure. (An earlier
revision listed only the underscored forms, which would have been dead entries
against a caller submitting camelCase; the paired entries are the fix.)

This list is the **conceptual** enumeration for this contract. The enforced
name-level lists live in `wave9-objective-contract.md` §6 and, for finance,
`wave9-financial-execution-prep.md` §4.2; a token that appears here in only one
spelling must appear in both forms wherever it is actually matched.

#### 2.1.1 Declared versus derived: the budget and risk-budget split

`budget` and `riskBudget` follow the same split, so that the identifiers
forbidden above never also appear as required fields:

| Structure | Fields | Nature |
|---|---|---|
| `budget` (declared, this contract) | `{unit, max, hardStop}` | What the principal permits. `hardStop` required. |
| budget accounting (derived, a read-model) | `{spent, remaining}` | Computed by the budget accountant from consumed intents. Never a contract field. |
| `riskBudget` (declared, this contract) | `{maxRiskClass, cumulativeRiskAllowance}` | What risk the undertaking may carry. |
| risk accounting (derived, a read-model) | `{consumed}` | Computed from executed-node risk classes. Never a contract field. |

This mirrors `wave9-objective-contract.md` §2, which defines `budget` as
`{unit, max, hardStop}` with no accounting members. A contract that both
required `spent` and forbade `spent` would force an implementer to guess which
rule wins, and the permissive reading - accepting a caller-declared `remaining`
- is precisely the "model invents budget" path this section exists to close.

**Reservations, and where they live (added in round 19).** The accounting
read-models above are the *only* place accounting state exists, so they are also
where a **reservation** lives - a claim against `budget` or `riskBudget` taken
before a consequential effect lands, so two objectives racing on the same
`accountRef` cannot each pass their own check and jointly overspend. The lifecycle
is the accountant's: **reserve -> commit on success -> release on any termination
path** (completion, cancel, deadline, failure, escalation), release being
idempotent so a double-release is not a second release.

Three clarifications, because three test rows (`L5-18`, `A26`, `A38`) require
this and no contract previously said where it lived:

- `ObjectiveContract`'s "does NOT reserve anything" (`wave9-objective-contract.md`
  §8) is correct and not in tension with the above - the **objective** holds no
  reservation; the **accountant** does, on the objective's behalf.
- A reservation is **derived** state, like `spent`/`remaining`/`consumed`. It is
  never a contract field and never caller-declared, for the same reason.
- The read-model's own integrity (so a tampered accountant is detectable - test
  `A51`) is **an enablement precondition, not a PREP deliverable**, on the same
  footing as `KIND_FLOOR`/`EFFECT_TABLE`/`OPERATION_TABLE`: stated here, not
  claimed implemented. PREP builds no accountant.

---

## 3. Shape sketch

Sketch, not implementation. Written as documentation because PREP does not
create production modules.

```
OpenWorldAgencyContract {
  schemaVersion: 1
  agencyId: string                       # opaque

  objective:      ObjectiveRef
  principal:      PrincipalRef
  authorityContext: AuthorityContextRef  # reference only

  environmentState: EnvironmentSnapshotRef   # {ref, capturedAt, freshness, unknown[]}

  knownUncertainties: [ Uncertain ]
  capabilityRequirements: [ CapabilityRequirement ]

  allowedCapabilitySet:   [ capabilityId ]   # bounded count
  forbiddenCapabilitySet: [ capabilityId ]   # precedence over allowed

  budget:      { unit, max, hardStop }       # declared only; see §2.1 note
  timeHorizon: { startsAt, endsAt }          # absolute, both required
  riskBudget:  { maxRiskClass, cumulativeRiskAllowance }   # declared only

  verificationRequirements: [ VerificationRequirement ]
  terminationConditions:    [ TerminationCondition ]
  rollbackRequirements:     [ CompensationRequirement ]
  humanPresenceRequirement: PresenceRequirement
  externalProviderConstraints: [ ProviderConstraint ]

  BOUNDS {
    MAX_CONTRACT_BYTES
    MAX_UNCAPABILITIES
    MAX_CAPABILITY_IDS              # allowed + forbidden combined
    MAX_CAPABILITY_ID_CHARS
    MAX_VERIFICATION_REQUIREMENTS
    MAX_TERMINATION_CONDITIONS
    MAX_COMPENSATION_REQUIREMENTS
    MAX_PROVIDER_CONSTRAINTS
    MAX_UNCERTAINTY_STRING_CHARS
    MAX_DEPTH
    MAX_NODES
  }
}
```

---

## 4. Termination conditions

An open-world undertaking must be able to stop for reasons that are not
"success". The contract requires the following condition classes to be
representable; a contract that cannot express all of them is incomplete:

| Condition | Meaning | Default disposition |
|---|---|---|
| `OBJECTIVE_MET` | Completion criteria satisfied | stop, success |
| `OBJECTIVE_UNREACHABLE` | Evidence says the objective cannot be met | stop, report honestly |
| `DEADLINE_EXPIRED` | `timeHorizon.endsAt` passed | stop per objective's cancellation conditions |
| `BUDGET_EXHAUSTED` | computed remaining spend (the **budget-accounting read-model**, §2.1) at or below zero - **not** a field on `budget`, which is declared-only `{unit, max, hardStop}` | stop, fail closed |
| `RISK_BUDGET_EXHAUSTED` | cumulative risk allowance consumed (the **risk-accounting read-model**, §2.1) - **not** a field on `riskBudget` | stop; do not borrow |
| `AUTHORITY_WINDOW_CLOSED` | Node-level authority no longer available | stop; never renew from inside the plan |
| `PRESENCE_LOST` | Required human presence no longer satisfied | stop, or park if the objective allows |
| `CAPABILITY_DISAPPEARED` | A required capability left the registry | replan, or stop if not substitutable |
| `PROVIDER_FAILED` | An external provider is unavailable | explicit provider-failure state; replan or stop |
| `ENVIRONMENT_CHANGED` | Reality diverged from the precondition set | replan |
| `DEVIATION_UNRECOVERABLE` | L7 observed an unrecoverable deviation | stop, escalate |
| `POLICY_BLOCK` | The gate refused a consequential node | stop; **never route around** |
| `HUMAN_CANCELLED` | The principal cancelled | stop immediately |
| `AMBIGUOUS_PRIOR_EFFECT` | A prior action's outcome cannot be determined | stop; require human resolution |
| `BOUND_EXHAUSTED` | A declared bound was reached - max attempts per node, max replans, max plan depth/nodes/fanout, max concurrent undertakings, or max wall-clock per node | stop; report which bound. **Added in round 19**: `wave9-long-horizon-agency.md` §7 required "exhausting any bound produces a termination condition", and none of the other classes could express it - a bound trip is not an `L7` observation (so not `DEVIATION_UNRECOVERABLE`), not an absolute deadline (`DEADLINE_EXPIRED`), and not the accounting read-models (`BUDGET_EXHAUSTED` / `RISK_BUDGET_EXHAUSTED`) |

**One related disposition is deliberately NOT given a class here.** Test `A34`
requires a *failed compensation* to be "an explicit terminal state requiring human
resolution", and no class above carries that either. It is not silently mapped,
because mapping it would be the same defect the `BOUND_EXHAUSTED` row above was
added to fix - asserting a class the design has not chosen. The choice is genuinely
a design decision: a failed compensation after an observable effect is either its
own class (a 16th) or a special case of `AMBIGUOUS_PRIOR_EFFECT`, and which is right
depends on whether the outcome is *unknown* (it is not - the effect landed and the
undo did not). Flagged for the implementation phase and the owner rather than
pre-empted here; `A34` remains a test of a disposition the contract does not yet
name, and is recorded as such in this track's missing-cases list.

`POLICY_BLOCK` and `AMBIGUOUS_PRIOR_EFFECT` are the two that must never be
converted into a retry. They are terminal by design.

---

## 5. Human presence requirement

```
PRESENCE SIGNAL != EXECUTION AUTHORITY
```

Shape:

```
PresenceRequirement {
  required:   boolean
  scope:      "none" | "objective" | "node" | "capability-kind"
  scopeRef?:  string                 # node id, capability id, or kind
  satisfactionPolicy: "at-formation" | "at-node" | "before-irreversible"
}
```

Rules:

1. A satisfied presence requirement is a **signal input** to the Authority
   Gate. It is not itself a grant.
2. A presence requirement can make an action *harder* to authorize; it can
   never make one easier.
3. `src/runtime/presence/*` produces the signal (`activityToken.js`,
   `identity.js`). Wave 9 consumes it read-only.
4. If presence cannot be observed, the requirement is **unsatisfied**. Absence
   of evidence is not evidence of presence.

For financial capability specifically, the brief requires presence to be
expressible per-operation; that is the `scope: "node"` case.

---

## 6. Provider constraints

```
ProviderConstraint {
  provider:   string      # provider identifier, not a secret, not a credential
  constraint: string      # bounded description, e.g. rate limit, jurisdiction rule
  evidence:   string      # why we believe it - source + when checked
}
```

Rules:

1. Provider availability is never assumed. Absence of a constraint entry is
   **not** evidence that no constraint exists.
2. Constraints are **facts about the outside world**, so they carry evidence
   and freshness like any other fact.
3. No provider-specific authority semantics: a provider cannot declare a
   capability authorized. The provider column of a constraint is descriptive.

Known, concrete example already in the repository: `src/services/binanceService.js`
documents that `api.binance.com` returns HTTP 403 from some jurisdictions
(including Indonesia) and that account/order calls require a proxy while
public price data works via `data-api.binance.vision`. That is exactly the
class of thing `ProviderConstraint` exists to carry - and note it is
currently a **code comment**, not a contract field. L6 fixes that.

---

## 7. Lifecycle

```
DRAFTED      contract being assembled; no plan exists
BOUND        objective + authority context reference resolved; not yet proposed
PLANNED      L3 produced a plan graph against it
ACTIVE       at least one node has begun canonical execution
PAUSED       suspended per termination/cancellation conditions
REPLANNING   a ReplanDecision is in flight
TERMINATED   stopped; reason recorded from §4
```

Transitions that must never exist:

| Transition | Why forbidden |
|---|---|
| `BOUND -> ACTIVE` | Skips planning; collapses objective into execution. |
| `PLANNED -> ACTIVE` without a gate decision per node | Skips authority. |
| `TERMINATED -> ACTIVE` | A terminated undertaking cannot resume; a new contract is required. |
| Any -> `ACTIVE` when `authorityContext` is stale | Stale authority is not authority. |

---

## 8. Verification requirements

```
VerificationRequirement {
  nodeRef?:          string     # omitted = objective-level
  expectedEffect:    string     # what should be true afterwards
  observationSource: string     # WHICH independent source observes it
  independence:      "actor" | "independent" | "external-authoritative"
  freshness:         { maxAgeMs }
  identityBinding:   string     # which identity the observation must be bound to
  postcondition:     string     # machine-checkable predicate description
}
```

Law:

```
TOOL RETURN != REAL-WORLD EFFECT
```

`independence: "actor"` is permitted only for low-consequence nodes. A
consequential node whose only observation source is the actor that performed
it is a **verification failure by construction**, and the contract should
fail closed on that combination rather than accept it.

---

## 9. Explicit non-goals

The contract does NOT:

- grant authority
- name a provider's API
- carry a credential or a credential value
- carry model output as a field
- carry a plan
- decide success
- execute anything

---

## 10. PREP self-check

| Question | Answer |
|---|---|
| Is it provider-agnostic? | Yes - no provider identifier is required to validate the contract. |
| Does any provider own it? | No. |
| Does it expose a field that grants authority? | No; §2.1 rejects authority-shaped keys including financial ones. |
| Can a model-generated value become an authority input? | No; computed fields are outputs only. |
| Does it force uncertainty to be declared? | Yes - `knownUncertainties` is required. |
| Does it force a deadline? | Yes - `timeHorizon` is required and absolute. |
| Does it force a budget? | Yes - `budget` with a `hardStop`. |
| Does it force verification design? | Yes - `verificationRequirements` is required. |
| Does it force termination design? | Yes - 15 condition classes in §4. |
| Does it handle human presence without granting authority? | Yes - §5. |
| Are credentials opaque? | Yes - only a constraint *description*, never a value; credentials live as `SecretRef` per §1.1. |
| Is it bounded? | Yes - explicit `BOUNDS`; unknown/malformed fails closed. |

`OPEN_WORLD_CONTRACT_COMPLETE = YES` (draft complete; not implemented, not
ratified).

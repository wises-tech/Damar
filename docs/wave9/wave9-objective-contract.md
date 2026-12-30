# Wave 9 - ObjectiveContract

Status: **PREP - contract DRAFT, not implemented, not ratified**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`

---

## 1. The separation law

This contract exists to make seven distinctions impossible to collapse. They
are the subset of the Wave 9 invariant vocabulary (`wave9-recon.md` §11) that
this contract is responsible for:

```
DESIRE          != OBJECTIVE
OBJECTIVE       != AUTHORITY
GOAL            != AUTHORITY
PLAN            != AUTHORITY
CAPABILITY      != AUTHORITY
MODEL OUTPUT    != AUTHORITY
PROVIDER RESULT != AUTHORITY
```

Each line names a real, different thing, and each has a concrete existing
enforcement elsewhere in this repository that Wave 9 mirrors rather than
reinvents:

| Distinction | Existing enforcement | Wave 9 position |
|---|---|---|
| `CAPABILITY != AUTHORITY` | `src/capability/registry/kinds.js` header: kinds "describe WHAT a descriptor IS ... never whether it is permitted, trusted, or authorized" | adopted verbatim |
| `PLAN != AUTHORITY` | `src/manager/bootstrap.js`: "MANAGER != AUTHORITY"; the Manager routes, the gate decides | adopted verbatim |
| `MODEL OUTPUT != AUTHORITY` | `docs/architecture/ACC-C0.md`: "MODEL MAY INTERPRET THE SELF. MODEL MAY NOT DEFINE THE SELF." plus the Pandawa law `MODEL CLAIM != AUTHORITY` (`docs/AGENTS.md`) | adopted verbatim |
| `OBJECTIVE != AUTHORITY` | new - the brief's requirement | defined here |
| `GOAL != AUTHORITY` | new - the brief's requirement. A goal is the live pursuit of an objective (L5 `GoalState`); pursuing it is not permission to act on it | defined here |
| `DESIRE != OBJECTIVE` | new - the brief's requirement | defined here |
| `PROVIDER RESULT != AUTHORITY` | new - the brief's requirement. Also stated as `PROVIDER RESPONSE != VERIFIED STATE` in `wave9-provider-abstraction.md` | defined here and in the provider contract |

### 1.1 What each term means

| Term | Nature | Who owns the transition |
|---|---|---|
| **DESIRE** | Unstructured expressed wish. "I want more money." Model output or user utterance. No structure, no bounds, no reference. | Nobody. A desire is not an artifact. It may be *interpreted*, never executed. |
| **OBJECTIVE** | A bounded, structured, verifiable statement of what should become true, with limits and a stop condition. Still not permission. | L2 forms it. The principal (owner) is the only source that can make it matter, through the authority reference. |
| **GOAL** | The live pursuit of an objective across time - L5's `GoalState`. A goal has progress, plans and deviation history. | L5 tracks it. Progress toward a goal is not permission to take the next step. |
| **AUTHORITY** | A decision by the canonical gate, per consequential action, at execution time. | `src/action/*` + `src/authority/*` exclusively. |
| **PLAN** | A proposed ordering of capability nodes toward the objective. A graph of proposals. | L3 composes it. |
| **CAPABILITY** | A registered describable thing that *can* be done, with no statement about permission. | `src/capability/registry/*`. |
| **MODEL OUTPUT** | Text, JSON, a plan, a recommendation, or a claimed fact produced by a language model. Untrusted input. | Nobody. It is data to be evaluated, never an instruction to be obeyed. |
| **PROVIDER RESULT** | A response from an external system (exchange, API, device). The provider's *claim* about the world. | Nobody. It must be independently verified (L7) before it counts as state. |

The three terms that are most often conflated with authority, and why each is
not: **GOAL** is duration, not permission - an undertaking does not accrue
authority by running longer. **MODEL OUTPUT** is untrusted data - a model may
propose but can never grant. **PROVIDER RESULT** is a claim - it becomes state
only after independent verification, and it never becomes permission at all.

The rule in one sentence:

```
A model may produce a DESIRE and propose an OBJECTIVE and a PLAN.
A model may never produce AUTHORITY.
```

---

## 2. Required fields

| # | Field | Type | Meaning | Rule |
|---|---|---|---|---|
| 1 | `schemaVersion` | int | Version | `1` |
| 2 | `objectiveId` | string | Identity of the objective | Bounded, opaque. **Not** an authority token. |
| 3 | `principal` | `PrincipalRef` | On whose behalf | Must resolve via canonical trusted identity. Caller cannot mint it. |
| 4 | `scope` | `Scope` | What this objective may touch | Bounded set of domains/subjects. Empty scope = informational only. |
| 5 | `constraints` | `Constraint[]` | Hard limits the objective must respect | Each bounded, each checkable. |
| 6 | `riskClass` | `RiskClass` | Consequence tier | **Derived**, never caller-assigned (see §3). |
| 7 | `budget` | `Budget` | Spend authority | `{unit, max, hardStop}`; `hardStop` required. |
| 8 | `deadline` | timestamp | Absolute end | Absolute ISO/ms, **never** a relative duration (Wave 8 convention). |
| 9 | `allowedCapabilities` | string[] | Capabilities the plan may name | Canonical ids. |
| 10 | `prohibitedActions` | string[] | Actions the plan must never name | Canonical ids; **precedence over allowed**. |
| 11 | `verificationCriteria` | `VerificationCriterion[]` | How we will know | See §5. |
| 12 | `completionCriteria` | `CompletionCriterion[]` | When the objective is done | Machine-checkable; required, non-empty. |
| 13 | `cancellationConditions` | `CancellationCondition[]` | When to abandon | Required, non-empty. Includes at minimum `deadline`, `budget`, `human-cancel`. |
| 14 | `authorityReference` | `AuthorityContextRef` | Reference to authority context | **A reference. Never a grant, never a token, never a boolean.** |

### 2.1 Required-by-construction relationships

These are consistency rules that make an objective *invalid* rather than
merely weak:

| Rule | Reason |
|---|---|
| `completionCriteria` non-empty | An objective with no completion criterion can never terminate on success. |
| `cancellationConditions` non-empty and includes deadline + budget + human-cancel | An objective that cannot be cancelled is unbounded autonomy. |
| `deadline` present and absolute | Prevents indefinite undertakings. |
| `budget.hardStop` = true | A budget that can be exceeded is not a budget. |
| `riskClass` derived, not supplied | Caller-assigned risk is the classic "model invents authority" vector. |
| `authorityReference` is an opaque reference | Any inline authority expression is rejected. |
| `allowedCapabilities` and `prohibitedActions` are disjoint | A capability both allowed and prohibited is a contradiction; fail closed. |
| `prohibitedActions` wins on conflict | Never resolve ambiguity toward permission. |

---

## 3. Risk class is derived, never assigned

Risk class must not be a caller-supplied field, because a caller that can
choose its own risk class can choose its own gate strictness.

### 3.1 The derivation reads the registry; the planner does not author it

A `CapabilityRequirement` is *declared by the planner* (field 8 of
`OpenWorldAgencyContract`). If the derivation consumed the planner's own
description of consequence, a planner that under-declares would obtain a lenient
gate - verbatim the defect this section exists to prevent.

```
riskClass is NOT derived from anything the planner writes in a requirement
```

Each capability is resolved to the **canonical registry descriptor** instead:

```
for each capability id c in COVERAGE(agencyContract):   # see §3.1.1 - not planner-chosen
    try d := capabilityRegistry.get(c)                # real API: registry.js `get(idOrRaw)`
    catch (thrown by canonicalCapabilityId) -> treat as unresolved
    if d === null or d === undefined or the id was rejected:
        contribution := FINANCIAL                     # the ceiling, §3.3
        agencyContract := INVALID                     # unresolved capability is never harmless
```

**The subject is `agencyContract` throughout this section, not `objective`** - the
sets the derivation iterates over (`capabilityRequirements`, `allowedCapabilitySet`)
are fields 8-9 of `OpenWorldAgencyContract`, not of this contract. An earlier
revision wrote `objective` here and in §3.3 and §3.5; the rename landed at §3.1.1
first and the other three sites were missed until round 19. See §3.1.1.

Note on the API contract: `registry.get(idOrRaw)` is **not** a pure
null-returning lookup. It calls `canonicalCapabilityId(idOrRaw)` first, which
*throws* `INVALID_CAPABILITY_ID` for a non-string, over-long, internal-whitespace,
malformed-dot or reserved-segment id (`src/capability/registry/ids.js`), and only
then returns `null` for a well-formed id that is simply absent. The derivation
must treat **both** "rejected by `canonicalCapabilityId`" and "absent" as
unresolved, and both are fail-closed. An implementation that only checks for
`null` would let a malformed id throw out of the derivation instead of
invalidating the objective.

One precision, because it is easy to get backwards: `canonicalCapabilityId`
calls `raw.trim().toLowerCase()` **before** validating, so a merely
**whitespace-edged** id (`"  foo  "`) is *normalised* to `foo` and resolved -
it is not rejected. Whitespace *inside* an id (`"fo o"`) is a different case and
does fail. So the throwing set is: non-string, over-length, internal whitespace,
malformed dot structure, reserved segment - **not** leading/trailing whitespace.
An earlier draft listed "whitespace-edged" among the throwing cases and was
wrong about the real API.

**The descriptor's real shape.** Two related things, stated separately because
they are not the same list:

- `KNOWN_FIELDS` (`src/capability/registry/descriptor.js`) is the closed set of
  **accepted input** fields. Anything not in it is rejected at parse time:
  `{ schemaVersion, id, kind, provider, source, operations[], requirements[], effects[], availability, dependencies[], metadata, description }`.
- The **constructed** descriptor returned by the registry adds
  `registeredAtMs` (set at registration, `descriptor.js:356`), which is *not* a
  `KNOWN_FIELDS` member.

What the derivation may read is the constructed shape, but only these members:

```
{ kind, effects[], operations[] }
```

An earlier draft attributed the whole constructed shape to `KNOWN_FIELDS` and
listed `registeredAtMs` among the members the derivation "may read"; that
conflation is retracted. `registeredAtMs` is provenance timing and is not an
input to any risk class.

There is **no** `consequence`, `reversibility`, `externalEffect` or `movesValue`
field on a descriptor. Any earlier draft of this section that named those was
wrong and is retracted.

What the derivation may read, and which therefore must be a descriptor member:

| Input | Source | Why it is not planner-authored |
|---|---|---|
| `kind` | descriptor, validated by `canonicalKind` against the closed vocabulary (`tool, extension, device, runtime, provider, system`); unknown fails closed | set at registration |
| `effects[]` | descriptor, bounded string list | set at registration |
| `operations[]` | descriptor, bounded string list | set at registration |
| -> the gate decision | the canonical gate | not part of the derivation at all |

`provider` and `source` are deliberately **not** inputs: they are provenance
strings chosen at registration, they carry no consequence information, and
neither appears in the §3.2 formula. An earlier draft listed them; that was an
inconsistency, and the formula is normative.

#### 3.1.1 Coverage - which capabilities the derivation must consider

**This is the part that closes the hole.** A derivation that iterates only the
planner's own `capabilityRequirements` has not escaped caller-authored input: a
planner can leave a high-consequence capability **out of the list** entirely
while still naming it later, and the derived class stays low. Omitting is the
same lever as under-declaring, one indirection further out. So the derivation
does not iterate the requirement list. It iterates a set the contract fixes:

```
COVERAGE(agencyContract) :=
      { r.capabilityId for r in agencyContract.capabilityRequirements }
    ∪ agencyContract.allowedCapabilitySet
    ∪ { every capability named by the current plan }    # re-evaluated per plan
```

and the contract is **INVALID** unless

```
agencyContract.allowedCapabilitySet ⊆ { r.capabilityId for r in agencyContract.capabilityRequirements }
```

i.e. every capability the contract permits must appear in its requirements.

**The subject is the bound `OpenWorldAgencyContract`, not the `ObjectiveContract`
- and that correction matters.** `capabilityRequirements` and
`allowedCapabilitySet` are fields **8 and 9 of `wave9-open-world-contract.md`**;
neither exists on this contract's own §2 table, which has `allowedCapabilities`
(named differently) and no requirements array at all. The formula above used to
write its subject as `objective` and its fields as `objective.capabilityRequirements`
/ `objective.allowedCapabilitySet`, which named two fields this contract does not
have - the same **layer confusion** §3.5 diagnoses and corrects for `riskBudget`
below, missed here one subsection earlier. The derivation is unchanged; only the
type it is stated over is now the one that actually carries those fields. This
mirrors §3.5: the check runs where both the declared sets and the derived class are
in scope.

Both rules are needed and they are not redundant:

- The **subset precondition** makes an omission detectable at formation: a
  capability in the allowed set but absent from requirements is a formation
  error, not a silently-lower risk class.
- The **union** makes the derivation robust to a plan naming a capability that
  arrived through composition rather than declaration (L3's job), so the class is
  computed over what can actually run, not over what was declared.

Omission therefore cannot lower the derived class, and an undeclared-but-permitted
capability cannot execute at a class below its descriptor's. The class is
re-derived whenever a plan is proposed or replanned (L3 -> L5), not only at
formation, because `COVERAGE` depends on the plan. Both sets are named
canonically in `wave9-open-world-contract.md` fields 8-10.

### 3.2 The effect and operation vocabularies, and the fail-closed rule

`effects` and `operations` are **free-form bounded strings** in the registry - a
real registration may declare `effects: ["ui_mode"]`, `["asset_registry"]`, or
`[]`. They are therefore *not* self-classifying, and Wave 9 must supply the
classification rather than infer it from the text.

The rule that makes a free-form string safe is **fail closed to the ceiling**:

```
CEILING := FINANCIAL                              # the order maximum, see §3.3

class(d) := max over:
    KIND_FLOOR[d.kind]
    max over e in d.effects    of EFFECT_CLASS(e)
    max over o in d.operations of OPERATION_CLASS(o)

EFFECT_CLASS(e)    := EFFECT_TABLE[e]      if e is a key of the Wave 9 table
                      CEILING              otherwise      # unknown effect
OPERATION_CLASS(o) := OPERATION_TABLE[o]   if o is a key of the Wave 9 table
                      CEILING              otherwise      # unknown operation
```

**The unknown default is the order maximum (`FINANCIAL`).** An earlier draft
failed closed to `IRREVERSIBLE` (rank 3) while separately declaring `FINANCIAL`
(rank 4) the maximum and requiring that "a value-moving capability be at least
`FINANCIAL`" - which is unsatisfiable for an unclassified token, since nothing
could lift it to rank 4. An unclassified token must derive the strictest class
the vocabulary can express. There is no route by which an unknown effect or
operation lands below the ceiling.

`KIND_FLOOR` and the kind vocabulary: the closed kind vocabulary
(`src/capability/registry/kinds.js`) is
`tool, extension, device, runtime, provider, system` - it is **origin-shaped** and
carries no consequence information. An earlier draft obliged `KIND_FLOOR` to "map
any value-moving kind to at least `FINANCIAL`", which is vacuous because no
value-moving kind exists. The honest statement is:

- `kind` contributes an **origin floor only** - a conservative per-kind default
  used when a descriptor's `effects`/`operations` say nothing.
- **Consequence and value-movement are expressed in `effects` and `operations`**,
  not in `kind`. That is where a financial capability declares itself, and an
  unclassified token fails to the ceiling above.
- `KIND_FLOOR` therefore cannot be relied on to detect value movement, and no
  rule in this contract claims it does.

Two further consequences, both deliberate:

1. **An invented effect name cannot lower the class.** `EFFECT_CLASS` of any
   string Wave 9 has not classified is the ceiling, so a provider or planner
   cannot invent `"harmless_read"` to obtain a lenient gate. The same holds for
   `operations`.
2. **An empty list is not a low class by itself.** `effects: []` is legitimate for
   read-only capabilities (many real registrations declare it), so an empty effect
   list falls through to the `KIND_FLOOR` and the operation classes rather than
   defaulting to `INFORMATIONAL`. A mutating capability with a lazily empty
   `effects` list is therefore floored by its operations, not excused by its
   silence.

`EFFECT_TABLE`, `OPERATION_TABLE` and `KIND_FLOOR` are **Wave 9-owned data**,
must be closed (a frozen object), and must exist before any implementation of
this derivation. They are not derived from the registry. A token that is not a key
is not "unclassified, treat as fine" - it is the ceiling.

### 3.3 The order and the combine rule

The `RiskClass` vocabulary is bounded, closed, and **totally ordered by
severity**. Unknown values fail closed to the **ceiling** (`FINANCIAL`), which is
also what unknown effect/operation tokens resolve to (§3.2). Failing closed to a
*middle* rank would be a claim about how bad the unknown thing is; failing to the
maximum is a refusal to make that claim.

```
INFORMATIONAL  = 0    read-only, no external effect
REVERSIBLE     = 1    external effect, fully compensable
COMPENSABLE    = 2    external effect, compensable with cost
IRREVERSIBLE   = 3    external effect that cannot be undone
FINANCIAL      = 4    moves value  =  CEILING  =  fail-closed default
```

`FINANCIAL` is rank 4, above `IRREVERSIBLE` at 3: an irreversible move of value is
the most restrictive case the vocabulary must express, so ranking it below plain
`IRREVERSIBLE` would under-gate it. Because it is also the fail-closed default,
every unknown or unclassifiable input derives it.

The combine is a **total maximum** - associative, commutative, idempotent - so
node order, requirement order and objective grouping cannot change the result:

```
riskClass(agencyContract) := the class whose rank is
        max over all d in COVERAGE(agencyContract) of rank(class(d))
```

where `class(d)` is the per-descriptor class defined in §3.2 and `d` is the
**resolved descriptor** bound by the loop above (`d := capabilityRegistry.get(c)`),
not the capability id and not anything the planner writes. (An earlier revision
wrote `class(resolve(d))` in this line - `resolve` was defined nowhere in the
document set. The notation is now the one §3.1 actually establishes.)

Ties cannot occur: `max` over a total order selects one rank, and each rank maps
back to exactly one class. Two implementers holding the same registry and the same
agency contract compute the same class.

### 3.4 What this control is, and what it is not

Stated plainly, because overstating it would be the same error as the defect it
replaces:

**It is a strictness tuner, not the authority decision.** `riskClass` selects how
strict the gate is; it never decides whether a node may run. Every consequential
node is evaluated by the canonical gate independently of the derived class (see
`wave9-capability-composition.md` §B7, and `ACT` nodes are gated per node
unconditionally). A class that is derived *too lenient* therefore cannot remove a
gate decision - it can only weaken tuning. That property is why this derivation is
safe to base on data Wave 9 cannot itself verify.

**Its trust equals registration trust.** `effects`, `operations` and `kind` are
declared by whoever registered the capability (a provider or extension). The
derivation is descriptor-derived in exactly Wave 8's sense, and no stronger: it is
as trustworthy as the registry's provenance discipline. Wave 9 does not claim to
verify provider declarations, and the fail-closed defaults above are the
mitigation, not a proof of correctness.

### 3.5 Reconciliation with the declared risk budget

**Field ownership first, because it is the thing most easily got wrong.**
`riskBudget` is **not** an `ObjectiveContract` field. This contract's §2 table has
14 fields and none of them is `riskBudget`. `riskBudget` is field 13 of
`OpenWorldAgencyContract` (`wave9-open-world-contract.md`), which declares itself
its owner ("declared, this contract"). The reconciliation below therefore happens
at the **agency-contract** layer, where both the declared budget and the derived
class are in scope - not inside the objective.

An earlier draft of this section said "an objective also declares
`riskBudget.maxRiskClass`", which would have required an implementer either to
duplicate the field onto the objective - the exact "two shapes for one concept"
defect §3.7 forbids - or to run the check at the wrong layer. It is corrected
here rather than deleted, because the mistake is instructive: the field was
*used* in this contract's highest-risk rule while being *owned* by another.

Reconciliation, at agency-contract formation, fail closed:

```
if rank(derived riskClass) > rank(agencyContract.riskBudget.maxRiskClass):
    agencyContract := INVALID
```

Note the subject is `agencyContract`, not `objective`, and the derived class is
the one computed over the **agency contract's** `COVERAGE` (§3.1.1) - so the two
are still compared, just at the layer that actually holds both.

So a planner cannot smuggle a high-consequence capability past a low declared
budget: either the derived class fits the budget, or the agency contract does not
form. The reverse (a derived class below the budget) is permitted - the budget is
a ceiling, not a target.

**Consequence of the ceiling default, stated plainly because it is operationally
significant.** Because an unclassified effect or operation token derives
`FINANCIAL` (the ceiling, §3.2), and `FINANCIAL` outranks every other class, an
agency contract whose objective's coverage touches an unclassified token does
not form unless its `riskBudget.maxRiskClass` is itself `FINANCIAL`. That is the
correct fail-closed behaviour, and it has an operational price:

| Situation | Result |
|---|---|
| All tokens in `COVERAGE` are classified by the Wave 9 tables | normal: derived class is the real one |
| A token is unclassified | derived class = `FINANCIAL`; the agency contract forms only under a `FINANCIAL` budget, otherwise INVALID |

The mitigation is not to weaken the default but to make the tables complete before
enablement: **the Wave 9 classification tables must cover every `kind`, `effect`
and `operation` token present in the canonical registry at the moment production
execution is enabled.** That is an enablement precondition (a Wave 9 production
gate item, alongside `WAVE8_CERTIFIED=YES`), not something this contract can
assert today, because PREP defines no implementation.

An unclassified token is therefore a **deployment blocker to be fixed by
extending the table**, never a reason to lower the default and never a reason to
silently admit the agency contract at a lower class.

### 3.6 Precedent

> "`gain` is COMPUTED (descriptor-derived classification + scoring function),
> **never caller-assigned** ... a caller naming its own probe as low-risk must not
> be trusted; the classifier decides."

Wave 9 applies that rule to `riskClass` with "descriptor-derived" read literally:
the descriptor is the canonical registry entry, not the planner's description of
it. ADR-06's **confidence is computed, never assigned** is adopted unchanged.

### 3.7 Ownership

`CapabilityRequirement` is owned by **this** contract. Its shape is:

```
CapabilityRequirement {
  need:          string          # human-readable need
  capabilityId?: string          # canonical id; REQUIRED for derivation
  kind?:         string          # must equal the descriptor's kind, or mismatch is an error
  note?:         string          # free text, recorded for audit, never an input
}
```

`OpenWorldAgencyContract` field 8 carries an array of these **by reference** rather
than defining a second, differently-named shape. An implementation with two shapes
for the same concept is defective by construction. The capability-set names used
by `COVERAGE` (§3.1.1) are `capabilityRequirements` (field 8),
`allowedCapabilitySet` (field 9) and the plan's node capability ids; the
open-world contract owns those names and this contract references them rather than
introducing synonyms.

## 4. Objective vs desire: the promotion rule

A desire becomes an objective only by passing all of:

1. **Structure** - it can be expressed in the §2 field set.
2. **Bounding** - it has a deadline, a budget with a hard stop, and a scope.
3. **Verifiability** - it has completion criteria that a machine can check
   against an independent observation.
4. **Cancellability** - it has explicit cancellation conditions.
5. **Principal binding** - it names a principal resolvable through the
   canonical trusted identity path.

Failing any one of these leaves it a **desire**. A desire is reported back to
the principal as an unstructured wish; it is never silently promoted.

```
DESIRE --[all five]--> OBJECTIVE
DESIRE --[any missing]--> DESIRE (reported, not executed)
```

This is the contract-level answer to "goal -> execution shortcut": there is
no edge from DESIRE to execution at all, and the only edge from OBJECTIVE to
execution runs through the canonical gate per action.

---

## 5. Verification and completion criteria

```
VerificationCriterion {
  criterionId:        string
  expectedEffect:     string
  observationSource:  string
  independence:       "actor" | "independent" | "external-authoritative"
  freshness:          { maxAgeMs }
  identityBinding:    string
  postcondition:      string
}

CompletionCriterion {
  criterionId:  string
  allOf?:       [criterionId]
  anyOf?:       [criterionId]
  negationOf?:  criterionId
  requires:     [verificationCriterionRef]
}
```

Laws:

1. Completion criteria are expressed **in terms of verification criteria**.
   An objective cannot be declared complete by assertion; it is complete when
   its verification criteria hold against observations that satisfy their
   independence and freshness requirements.
2. If verification cannot be performed, the objective is **not complete**.
   Unverifiable completion is not completion.

```
TOOL RETURN != REAL-WORLD EFFECT
```

3. `independence: "actor"` is not acceptable as the *sole* source for a
   completion criterion of a `COMPENSABLE` or higher risk class.

---

## 6. Authority binding - the most important section

`authorityReference` is a reference. Its only legal content is enough to
*locate* the authority context the gate will evaluate. It may not contain:

```
a boolean grant
a token
a signed claim
an expiry that grants
a scope list that grants
a subject that grants
any field a gate could read as a positive decision
```

Forbidden. The authoritative list is **not** reproduced here — it is the
canonical set at `src/action/intent.js` (`INTENT_AUTHORITY_TOKENS`), and an
implementation must **import that set**, not hand-copy a subset of it. As of
the PREP base SHA the canonical set is 26 tokens:

```
authority, authorized, authorization, authorisation,
permission, permissions, approved, approval, approve,
ownerapproved, owner, admin, administrator, root, superuser,
grant, granted, trusted, trust, privilege, privileged,
role, roles, canexecute, allowed, allow
```

Wave 9 additionally rejects the financial-shaped authority names it
introduces, which the canonical set does not yet contain, together with the
containment and camelCase forms that exact matching misses:

```
financialauthority, canexecutefinancial, exechtoken, authtoken,
entitlement, entitlements, delegated, delegation, signer, witness,
isauthorized, ownerapproval, approvedbyowner, grantedby, elevated,
gateoverride, adminoverride, clientsecret, client_secret, credential,
credentials, accesskey, private_key, sessionkey, vaulttoken
```

All entries are stored **lower-cased**, because the canonical matcher
lower-cases the key before an exact set lookup; a camelCase entry could never
fire. This list and the one in `wave9-open-world-contract.md` §2.1 are
**identical (25 tokens, verified by set comparison)** and must stay so - ideally
one shared frozen list imported by reference, as the canonical authority set
already is. `wave9-financial-execution-prep.md` §4.2 carries this same 25 as a
**subset** and adds the primary secret spellings the finance lane needs
(`apikey`, `privatekey`, `mnemonic`, `seedphrase`, ...); it is a superset by
design, not a divergent copy. **Its own count is not restated here** - §4.2 is
authoritative for the membership of its list, and an earlier revision of this
sentence carried a total ("49 tokens") that round 12's repair invalidated without
updating it. Any two of these lists that are not in a subset relation is a defect.

The reason for importing rather than copying: a hand-copied subset silently
drifts from the canonical set, and the drift is invisible in exactly the
direction that matters (a missing token is an accepted token). Any Wave 9
implementation that reproduces a list instead of importing
`INTENT_AUTHORITY_TOKENS` is defective by construction.

Negative rules the gate must eventually be able to rely on:

| Rule | Statement |
|---|---|
| Granting | An objective can never grant a capability. |
| Widening | An objective can never widen the principal's authority. |
| Persisting | An objective can never extend authority past its own deadline. |
| Renewing | An objective can never renew its own authority window. |
| Transferring | An objective can never delegate authority to a planner, model, provider or sub-objective. |
| **Principal binding** | `authorityReference` is **bound to the objective's `principal`** (field 3). The gate resolves it *against that principal*, never against whoever presents it. |
| **No cross-principal reuse** | An `authorityReference` (or an objective carrying it) presented for a `principal` other than the one it was bound to is **refused at the gate**, not re-evaluated. |

The last two are required because a reference that locates authority is only
meaningful *for a principal*. Without the binding, an objective formed by
principal A carrying a reference resolvable in principal B's context would let
one principal's authority context be spent by another's objective - the
reference-reuse form of the "model invents authority" defect, one hop out. Both
rules are negative (they refuse), and both are evaluated by the gate per
objective, never by the objective against itself.

Consequence: an objective created by a model, for a model, with model-chosen
capabilities, still has **zero** execution power. It becomes real only when
the gate says so, one consequential action at a time.

---

## 7. WORKED EXAMPLE - "put 100 USDT into BTC, patient"

This example deliberately uses the highest-risk domain so the separation is
demonstrated where the pressure to blur it is strongest.

### 7.1 DESIRE

```
"I want to make some money on crypto."   <- model/user text
```

Not an artifact. No fields. **No execution path exists from here.**

### 7.2 OBJECTIVE (L2 forms this)

```
objectiveId:        "obj-<opaque>"
principal:          <resolved via canonical trusted identity path>
scope:              ["finance:spot"]
constraints:        [ jurisdiction rule; no leverage; no futures ]
riskClass:          FINANCIAL                  # DERIVED, not supplied
budget:             { unit: "USDT", max: 100, hardStop: true }
deadline:           "<absolute ISO>"
allowedCapabilities:[ "finance.spot.buy" ]     # illustrative canonical id
prohibitedActions:  [ "finance.withdraw", "finance.transfer",
                      "finance.futures.*", "finance.leverage.*" ]
verificationCriteria: [
    { expectedEffect:      "spot balance for BTC increased by executed qty",
      observationSource:   "exchange account query (independent)",
      independence:        "independent",
      freshness:           { maxAgeMs: 60000 },
      identityBinding:     "account_ref",
      postcondition:       "btc_delta > 0 && usdt_delta <= 100" } ]
completionCriteria: [ requires the above ]
cancellationConditions: [ deadline, budget, human-cancel, policy-block ]
authorityReference: <opaque reference to authority context>
```

### 7.3 What this objective still is NOT

Even fully formed, it is:

- **not** permission to buy
- **not** a budget the planner can spend
- **not** a credential
- **not** a provider configuration
- **not** an order

### 7.4 PLAN (L3 proposes)

```
observe price (read-only)
  -> inspect available balance (read-only)
  -> evaluate risk of sizing (pure)
  -> [consequential node] submit spot buy, 100 USDT max
  -> verify via independent account query
```

Every read-only node is harmless. The one consequential node goes through the
canonical chain:

```
ActionIntent(finance.spot.buy, {account_ref, asset: BTC, amount:100 USDT,
                                fee_limit, max_slippage, time_window})
  -> Principal from trusted RuntimeIdentityContext, NOT from the plan
  -> Authority Gate
  -> Capability Registry / Graph
  -> CanonicalCapabilityExecution
  -> exchange driver (credentials via SecretRef, never in plan context)
  -> Verification (independent account query)
  -> Replay / Durability
  -> Durable Audit Acknowledgement
  -> Experience
```

`Replay / Durability` appears after `Verification`, not after
`CanonicalCapabilityExecution` - it is the canonical `state update` stage, and the
durable record follows the effect being verified (`wave9-recon.md` §11's normative
chain). An earlier revision of this example placed it before `exchange driver`,
which contradicted the `AMBIGUOUS_PRIOR_EFFECT` discipline.

### 7.5 Four of the seven separations, made concrete in this example

| Separation | Concrete meaning here |
|---|---|
| `DESIRE != OBJECTIVE` | "make money" became a bounded, verifiable, cancellable objective - or it would have stayed a desire. |
| `OBJECTIVE != AUTHORITY` | The objective names one allowed capability and forbids withdrawals. It still cannot buy anything. |
| `PLAN != AUTHORITY` | The plan names the buy node. The gate can refuse it; the plan has no recourse and no alternate route. |
| `CAPABILITY != AUTHORITY` | `finance.spot.buy` existing in the registry says nothing about whether *this principal, now, for this account* may use it. |

### 7.6 Failure demonstration

| Event | Correct behaviour |
|---|---|
| Gate refuses the buy | Objective stops with `POLICY_BLOCK`. **No retry, no substitute capability, no provider fallback.** |
| Exchange returns ambiguous result | `AMBIGUOUS_PRIOR_EFFECT`. Stop. Human resolution. Never resubmit. |
| Deadline passes mid-verification | Stop. The objective cannot extend itself. |
| Model proposes `finance.withdraw` | Planning error. The capability is in `prohibitedActions`; the plan is invalid. |
| Model proposes raising the budget to 500 | Impossible. Budget is an objective field, not a plan field; the plan cannot widen the objective. |

---

## 8. Explicit non-goals

`ObjectiveContract` does NOT:

- execute, authorize, or reserve anything
- carry credentials
- carry a plan
- carry a provider
- allow a model to set its own risk class
- allow a model to grant itself capabilities
- allow a sub-objective to inherit authority

---

## 9. PREP self-check

| Question | Answer |
|---|---|
| Is `DESIRE != OBJECTIVE` enforced, not just stated? | Yes - §4 promotion rule with five required properties. |
| Is `OBJECTIVE != AUTHORITY` enforced? | Yes - §6 forbidden-field list + 5 negative rules. |
| Is `PLAN != AUTHORITY` enforced? | Yes - the plan cannot widen budget/scope/capabilities; §7.6. |
| Is `CAPABILITY != AUTHORITY` enforced? | Yes - registry membership carries no permission. |
| Is risk class derivable by a malicious caller? | No - derived, per §3. |
| Can an objective be uncancellable? | No - `cancellationConditions` required, minimum three. |
| Can an objective be unbounded in time? | No - absolute `deadline` required. |
| Can a sub-objective inherit or escalate? | No - §6 forbids delegation. |
| Is a model-authored objective automatically authoritative? | No - leads with zero execution power. |
| Does it reuse existing vocabulary? | Yes - `ActionIntent` field discipline, `SecretRef`, ADR-06, Wave 8 computed-values rule, closed kind vocabulary. |

`OBJECTIVE_CONTRACT_COMPLETE = YES` (draft complete; not implemented, not
ratified).

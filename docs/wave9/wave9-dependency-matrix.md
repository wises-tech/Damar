# Wave 9 PREP - Dependency Matrix

Status: **PREP - complete**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Companion documents: `wave9-recon.md`, `wave9-architecture.md`

Classification vocabulary (exactly the brief's set):

| Class | Meaning |
|---|---|
| `FROZEN` | Contract ratified and implemented at the base SHA; Wave 9 may depend on it and must not modify it. |
| `STABLE` | Implemented, production-wired, tests green; interface may still evolve under its owning lane's authority. |
| `W8_PENDING` | Wave 8 owns it; contract frozen but implementation incomplete or unmerged at base. |
| `W9_OWNED` | Wave 9 creates and owns it. Does not exist at base. |
| `EXTERNAL` | Outside this repository; availability never assumed. |
| `BLOCKED` | Cannot be relied on for production; a named gate must clear first. |

Every classification below was read out of the repository at the base SHA.
Paths are clickable references, not summaries.

---

## 1. W9_DEPENDENCY_MATRIX

Rows are the substrates the brief names. Columns are the eight planned lanes.
Cell = class + what the lane needs from that substrate.

### 1.1 Dependency classes by substrate

| # | Substrate | Path at base | Class | Justification |
|---|---|---|---|---|
| S1 | **Authority Gate** | `src/action/gate.js`, `src/action/runtime.js`, `src/action/bootstrap.js`, `src/authority/*` | **STABLE** | Production-wired and booted. `src/server.js:55` calls `ensureProductionAuthorityComposed()`; `src/integration/canonicalRuntimeComposition.js:282` calls it again on the canonical host path (idempotent/single-flight). `src/manager/internal/managerBootstrap.js:1082-1094` composes `lane2: createCanonicalActionFacade()`, `lane3: createCanonicalActuationFacade()`, `lane4: createCanonicalVerificationFacade()` from `src/action/bootstrap.js`. **Note:** the status line in `docs/architecture/ACTION-INTENT-AUTHORITY-GATE-V1.md` still reads "candidate (post SEVENTH repair, production-unwired)" - that text predates the Wave 6 DB-02 repairs and is now stale. The code is the evidence. |
| S2 | **CanonicalCapabilityExecution** | `src/action/actuation/{dispatcher,executionRequest,lifecycle,actuatorRegistry,result,index}.js` via `createCanonicalActuationFacade()` | **STABLE** | Reached only through the bootstrap facade; `actuatorRegistry.js` and `executionRequest.js` headers state a direct import yields no capability. Production-wired at `managerBootstrap.js:1089` (`lane3:`). |
| S3 | **Capability Registry** | `src/capability/registry/registry.js`, `descriptor.js`, `registrar.js`, `ids.js` | **STABLE** | Implemented, consumed by `src/action/intent.js` via `canonicalCapabilityId`. |
| S4 | **Capability Graph** | `src/capability/registry/graph.js` | **STABLE** | `wouldCreateCycle`, `collectAllCycles`, `resolveDependencyStatus`, `transitiveDependencies` all implemented. |
| S5 | **Capability kind vocabulary** | `src/capability/registry/kinds.js` | **FROZEN, closed** | `tool, extension, device, runtime, provider, system`; unknown kind **fails closed**. Wave 9 needs a `financial` distinction - see R4 below. |
| S6 | **Verification** | `src/action/verification/{index,schema,postcondition,verifierRegistry}.js`, `src/action/internal/verificationBootstrap.js` | **STABLE** | `lane4: createCanonicalVerificationFacade()` production-wired (`managerBootstrap.js:1090`). |
| S7 | **Compensation** | `src/action/verification/schema.js` (`COMPENSATION_PLAN_SCHEMA_VERSION`, `COMPENSATION_RESULT_SCHEMA_VERSION`) | **STABLE** | Compensation plan/result schema exists in the same schema module. |
| S8 | **Replay / Durability** | `src/runtime/recovery/{checkpoint,restore,lineage,manifest,generation,digest,selector,validation,provider,status}.js` | **STABLE** | Implemented; checkpoint + restore + lineage present. Wave 8 IW1 (replay substrate security, commits `b7738ef`..`6a2a25c`) hardened it on a Wave 8 lane, **unmerged** - so the hardening is W8_PENDING while the base implementation is STABLE. |
| S9 | **Audit (durable acknowledgement)** | `src/runtime/auditLedger/{ledger,snapshot,integrity,redact,fileSink,canonicalJson,ports}.js` | **STABLE** | Implemented; `snapshot.js` + `integrity.js` provide the durable acknowledgement surface. |
| S10 | **Experience** | `src/cognition/autobiography/ExperienceEncoder.js`, `src/cognition/continuity/*` | **STABLE** | ACC is delivered at C0 (`docs/architecture/ACC-C0.md`), with `tests/cognition/accAutobiographySubstrateSecurity.test.js` enforcing the dependency direction. |
| S11 | **World Model** | `src/world/WorldModel.js` | **STABLE, local-scope only** | Carries `checkedAt` + `source` per fact and reports `unknown` on failure. Scope is the local host. Also present: `src/autonomy/EnvironmentModel.js` (older sibling - do not extend). |
| S12 | **Cognition** | `src/cognition/**` | **STABLE except governed mode** | ACC C0 delivered. `src/cognition/governed/**` **does not exist** (`Test-Path` = False) - see S17. |
| S13 | **Manager (Damar Manager)** | `src/manager/bootstrap.js`, `src/manager/internal/managerBootstrap.js` | **STABLE, with a known empty slot** | `createDamarManager()` takes no options; facade is exactly `{handle, cancel, isCanonicalManagerRequest, isCanonicalManagerResult}`. **`planner: null`** is wired at `managerBootstrap.js:1094` with the comment "No production planner is wired in Lane 5 V1; cognition integration is advisory and defaults to null". This null slot is the canonical insertion point for Wave 9 objective formation and capability composition. |
| S14 | **Pandawa** | `src/runtime/interactionBus/pandawaSessions.js`; branch `feat/wave5-lane6-pandawa` (merged into `develop`, ancestor of base) | **STABLE** | Session handling for the interaction bus. |
| S15 | **Extension Kernel** | `docs/architecture/EXTENSION-KERNEL-V1.md`; branch `feat/extension-kernel-v1` (NOT merged into base) | **W8_PENDING / unmerged** | Documented contract exists; the branch is not an ancestor of the base SHA. Wave 9 must not assume its API. |
| S16 | **Device Identity** | `docs/architecture/TRUST-FOUNDATION-V1.md`; `feat/device-identity-pairing-v1` (not an ancestor of base); Wave 8 places device identity/trust in `src/embodiment/identity/**` | **W8_PENDING** | Wave 8's own invariant: `DEVICE PRESENCE != ROOT IDENTITY`. Wave 9 inherits it. |
| S17 | **Secret Vault** | `src/runtime/vault/**`, `src/runtime/vaultProviders/**`, `SecretRef` in `src/runtime/vault/ref.js` | **STABLE** | Implemented with opaque references, scoping (`vault/scope.js`), redaction (`vault/redact.js`), bounds, digest, diagnostics. |
| S18 | **World Model / registry *change detection*** | - | **W9_OWNED** | Nothing detects "what changed" beyond World Model's TTL. |
| S19 | **Governed mode** | `src/cognition/governed/**` | **BLOCKED** | Does not exist. Wave 8's single disclosed blocker (FG-03), recorded in `WAVE8_ENTRY_BARRIER.md` and `WAVE8_EXIT_STATE.md`. Blocks Wave 8 L2/L4/L6/L7 implementation. Wave 9 must not depend on it for production. |
| S20 | **Ungoverned legacy execution substrate** | `src/plugins/pluginManager.js:8-36`, `src/core/tools/ToolRegistry.js:82-127` | **BLOCKED** | Wave 8 IW1 measured `ACTION_CAPABLE_UNGOVERNED = 2`. Closing them requires canonical registrations + a Manager-owned ingress that can mint a canonical request for an authenticated principal - Wave 8's own recorded structural conclusion. Wave 9 L3 must land on that ingress. |
| S21 | **Presence** | `src/runtime/presence/{presenceRuntime,activityToken,identity,facts,journal,states}.js` | **STABLE** | Implemented presence runtime with activity tokens. It is a *signal* source, not an authority - the gate that would consume it for financial execution does not exist. |
| S22 | **Interaction Bus / ingress** | `src/runtime/interactionBus/{interactionBus,managerIngress,managerIngressInternal,routing,payloads}.js`, `src/runtime/sessionContinuity/**` | **STABLE** | The front of the canonical chain. |
| S23 | **Canonical composition root** | `src/integration/canonicalRuntimeComposition.js`, `src/integration/wave6Production.js` | **STABLE** | Boots authority composition (L282) and manager ingress (L284). |
| S24 | **Wave 8 L1 Sensorium** | branch `feat/w8-l1-sensorium` | **W8_PENDING** | Contract FROZEN; `WAVE8_IMPLEMENTATION_READY: YES`; branch unmerged (14 commits ahead of base). |
| S25 | **Wave 8 L2 Active Perception** | branch `feat/w8-l2-active-perception` | **BLOCKED** | Contract FROZEN; implementation **NO** - needs governed mode (FG-03). |
| S26 | **Wave 8 L3 Spatial / Scene** | branch `feat/w8-l3-l5-spatial-simulation` | **W8_PENDING** | Contract FROZEN; implementation YES; unmerged (20 commits ahead). |
| S27 | **Wave 8 L4 Embodiment Fabric (effectors)** | branch `feat/w8-l4-embodiment-fabric` | **BLOCKED** | Contract FROZEN; implementation **NO** - needs governed mode + L3 implementation. |
| S28 | **Wave 8 L5 Simulation** | branch `feat/w8-l3-l5-spatial-simulation` | **W8_PENDING** | Contract FROZEN; implementation YES for initial scope; unmerged. |
| S29 | **Wave 8 L6 Closed-loop Perception-Action** | - | **BLOCKED** | Contract FROZEN; strict serial on L1-L5; implementation **NO**. |
| S30 | **Wave 8 L7 Embodied Convergence Certification** | - | **BLOCKED** | Contract FROZEN; depends on L6; implementation **NO**. **This is the wave whose certification the brief's gate waits on.** |
| S31 | **Wave 8 FG-03 governed mode workstream** | branch `feat/w8-fg03-governed` | **W8_PENDING** | 25 commits ahead of base; unmerged; the artifact itself (`src/cognition/governed/**`) is absent at base. |
| S32 | **External providers** (web/API/finance/device/cloud) | `src/providers/*` (AI only), `src/integrations/*` (AI/app connectors) | **EXTERNAL** | No provider-neutral contract exists. Availability must never be assumed; failure must produce explicit state. |
| S33 | **Binance / exchange** | `src/services/binanceService.js` and the cluster in `wave9-recon.md` §5.1 | **EXTERNAL, currently UNGOVERNED** | Reachable from `src/server.js:211,215` and the model tool registry (`aiRuntimeService.js:725`). No canonical authority anywhere in the path. Credentials sit in plaintext config/env, not the vault. |
| S34 | **Owner** | - | **EXTERNAL** | The only source of ratification. `src/authority/ownerTrustComposition.js` requires a genuine one-use proof-of-possession; a raw `ownerIdentity` string is never authority. |

### 1.2 Lane x substrate matrix

**Read the grid as lane-need state, not substrate class.** A cell says, for
*that lane's* dependency on that substrate: **F** FROZEN, **S** STABLE,
**P** W8_PENDING, **O** W9_OWNED, **E** EXTERNAL, **B** BLOCKED,
`-` = not needed. It is therefore normal and correct for one substrate to show
different letters in different lanes: the substrate's own global class is what
§1.1 states. `S5` (closed kind vocabulary) is the one case where the two
diverge - globally `FROZEN, closed`, but `B` for L4 because Wave 9's finance
work needs a vocabulary change that is gated (see §2.3), so L4's *need* is
blocked even though the substrate itself is frozen.

| Substrate \ Lane | L1 Context | L2 Objective | L3 Composition | L4 Finance | L5 Long-Horizon | L6 Providers | L7 Verification | L8 Convergence |
|---|---|---|---|---|---|---|---|---|
| S1 Authority Gate | S | S | S | S | S | S | S | S |
| S2 CanonicalCapabilityExecution | - | - | S | S | S | S | S | S |
| S3 Capability Registry | S | - | S | S | S | S | - | S |
| S4 Capability Graph | - | - | S | - | S | - | - | S |
| S5 Kind vocabulary (closed) | - | - | S | **B** | - | S | - | S |
| S6 Verification | - | - | S | S | S | - | S | S |
| S7 Compensation | - | - | - | S | S | - | S | S |
| S8 Replay / Durability | - | - | - | S | S | - | S | S |
| S9 Audit | - | - | S | S | S | S | S | S |
| S10 Experience | S | S | - | S | S | - | S | S |
| S11 World Model | S | S | S | S | S | - | S | S |
| S12 Cognition | S | S | S | S | S | - | S | S |
| S13 Manager (`planner: null`) | S | **O** | **O** | S | **O** | - | - | S |
| S14 Pandawa | S | - | - | - | S | S | - | S |
| S15 Extension Kernel | - | - | P | - | - | P | - | P |
| S16 Device Identity | - | - | - | S | - | P | S | P |
| S17 Secret Vault | - | - | - | **O** | - | S | - | S |
| S18 Change detection | **O** | **O** | - | - | **O** | - | **O** | **O** |
| S19 Governed mode (FG-03) | B | B | B | B | B | B | B | B |
| S20 Ungoverned substrate | - | - | **B** | **B** | - | **B** | **B** | **B** |
| S21 Presence | S | S | - | **O** | S | - | - | S |
| S22 Interaction Bus | S | S | S | S | S | S | - | S |
| S23 Composition root | - | **O** | **O** | - | - | - | - | S |
| S24 W8 L1 Sensorium | P | - | - | - | - | P | P | P |
| S25 W8 L2 Perception | B | - | - | - | - | B | B | B |
| S26 W8 L3 Spatial | P | - | - | - | P | - | - | P |
| S27 W8 L4 Embodiment | - | - | B | - | - | B | B | B |
| S28 W8 L5 Simulation | - | - | - | - | P | - | - | P |
| S29 W8 L6 Closed-loop | - | - | - | - | - | B | B | B |
| S30 W8 L7 Convergence cert | - | - | - | - | - | - | **B** | **B** |
| S31 FG-03 workstream | B | B | B | B | B | B | B | B |
| S32 External providers | **O** | - | - | **O** | - | **O** | **O** | O |
| S33 Binance / exchange | - | - | - | **O** | - | O | **O** | O |
| S34 Owner | - | S | - | S | - | - | - | S |

---

## 2. Critical-path readings

### 2.1 The single hard blocker for Wave 9 production

```
S19 governed mode + S20 ungoverned substrate + S30 W8-L7 certification
        |
        v
WAVE8_CERTIFIED = YES  ---- the brief's gate ----
        |
        v
W9_PRODUCTION_ENABLED
```

Every `B` in the matrix above traces to one of those three. No Wave 9 lane can
clear them; they are Wave 8's. This is why PREP can complete but production
cannot start.

### 2.2 What Wave 9 can genuinely complete now

All of `O` (W9_OWNED) is definition work and is where PREP deliverables live:

- S13 Manager `planner` slot - contract only (the slot exists, empty)
- S18 change detection - contract only
- S32 external provider contract - contract only
- S33 financial capability contract + inventory - recon done, contract defined
- S17 vault-backed credential reference for L4 - design only
- S21 presence as signal, never authority - design only
- S23 composition-root registration path - design only

### 2.3 The one registry change Wave 9 needs, and why it is gated

`S5` is a **closed** vocabulary (`kinds.js`), unknown kind fails closed.
Wave 9 financial work needs capability descriptors distinguishable as
financial. Options, with the honest trade-off:

| Option | Change | Risk |
|---|---|---|
| (a) add a `financial` kind | edit `kinds.js` | Reopens a fail-closed vocabulary owned by the capability registry lane. Requires that lane's authority. **Not PREP-authorized.** |
| (b) express financial as metadata on `tool` descriptors | no vocabulary change | Needs a metadata field whose shape must be as rigorously bounded as intent metadata. |
| (c) express financial as a **risk class** carried by the objective/authority layer | no registry change at all | Financial-ness becomes an authority-layer concept, which matches the brief's own `FINANCIAL CAPABILITY != FINANCIAL AUTHORITY`. |

PREP recommendation: **(c)**, with (b) as the descriptor-side detail. It is
the only option that does not modify a substrate owned by another lane, and it
puts the financial distinction where the brief says it belongs - in the
authority layer, not in the capability vocabulary. Recorded as a decision to
be ratified, not taken.

### 2.4 Stale documentation found (must not mislead Wave 9)

| Document | Stale statement | Reality at base |
|---|---|---|
| `docs/architecture/ACTION-INTENT-AUTHORITY-GATE-V1.md` | status "candidate (post SEVENTH repair, production-unwired)" | Production-wired: `src/server.js:55`, `canonicalRuntimeComposition.js:282`, `managerBootstrap.js:1082-1094`. |
| `docs/roadmap.md` | Milestone table partially unchecked | Not Wave 9's concern; noted as an accuracy hazard, not corrected here (no production/docs change in PREP beyond `docs/wave9/`). |

---

## 3. Dependency-direction laws (enforced, inherited)

| Law | Enforced by | Evidence |
|---|---|---|
| ACC/cognition never grants authority | `docs/architecture/ACC-C0.md` "COGNITION NEVER GRANTS AUTHORITY" | `tests/cognition/accAutobiographySubstrateSecurity.test.js` (`DEP-DIR` test) |
| No foundation module imports `src/cognition/**` | same test | dependency-direction assertion |
| Privileged composition is bootstrap-private | `src/action/bootstrap.js`, `src/manager/internal/managerBootstrap.js` | `tests/action/canonicalOwnership.test.js` (R7-4: facade accepts NO options) |
| A direct import of a Lane 3/4 module yields no capability | module headers in `src/action/actuation/*`, `src/action/verification/*` | `tests/verification/compositionIsolation.test.js` |
| Owner ratification needs one-use proof-of-possession | `src/authority/ownerTrustComposition.js` | `tests/wave6/repair/ownerTrustProvisioning.test.js` |
| Kinds fail closed | `src/capability/registry/kinds.js` | `canonicalKind` throws `UNKNOWN_KIND` |

Wave 9 inherits these unchanged and adds no table row that weakens one.

---

## 4. Summary counts

```
SUBSTRATES_CLASSIFIED        34

FROZEN                        1   S5
STABLE                       17   S1,S2,S3,S4,S6,S7,S8,S9,S10,S11,S12,
                                 S13,S14,S17,S21,S22,S23
W8_PENDING                    6   S15,S16,S24,S26,S28,S31
W9_OWNED                      1   S18
EXTERNAL                      3   S32,S33,S34
BLOCKED                       6   S19,S20,S25,S27,S29,S30
                                 ----
                                   34
```

Counts are primary class per substrate, re-derived from the §1.1 table
(`34` rows, no substrate counted twice). Where a substrate's class carries a
qualifier in §1.1 (`STABLE except governed mode` for S12, `STABLE, local-scope
only` for S11, `STABLE, with a known empty slot` for S13, `W8_PENDING /
unmerged` for S15, `EXTERNAL, currently UNGOVERNED` for S33), the primary class
is the one counted, and the qualifier is the caveat carried into the lane
matrix.

### 4.1 Wave 9 contract work, stated separately

`W9_OWNED = 1` counts only the substrate Wave 9 creates outright (S18, change
detection). It deliberately does **not** inflate the count by treating existing
substrates as Wave 9's. Wave 9 nevertheless owes contract-level design work on
substrates classified otherwise:

| Substrate | Primary class | Wave 9 work owed |
|---|---|---|
| S13 Manager (`planner` slot) | STABLE | L2/L3 contract for the insertion point |
| S17 Secret Vault | STABLE | L4 credential-reference usage |
| S21 Presence | STABLE | L4 presence-as-signal contract |
| S23 Composition root | STABLE | registration-path contract |
| S32 External providers | EXTERNAL | L6 provider-neutral contract |
| S33 Binance / exchange | EXTERNAL | L4 financial contract + inventory |

So the honest reading is: **one substrate created, six contract surfaces
designed, six blocked.**

`W9_DEPENDENCY_MATRIX_COMPLETE = YES`

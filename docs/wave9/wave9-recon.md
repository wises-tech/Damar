# Wave 9 PREP - Repository Reconnaissance

Status: **PREP (read-only recon complete)**
Wave: 9 - Open-World Agency
Track: PREP
Executor: DeepSeek V4 Pro 0813
Orchestrator: Buffy / OpenCode
Owner: User

PREP coordinates:

```
W9_PREP_BASE_SHA = f397ce45480cb0fdd972e41914edcb132995a25e
W9_PREP_BRANCH   = feat/wave9-open-world-agency-prep
W9_PREP_WORKTREE = C:/Workspace/Aether-wave9-prep
```

Baseline selection is justified in section 6. Nothing in this document was
produced by changing production code or by changing any Wave 8 substrate.
Every claim carries a repository path; `git log --oneline -1` in the PREP
worktree prints `f397ce4`.

---

## 1. Repository facts

| Fact | Value |
|---|---|
| Repo root | `C:/Workspace/Aether` |
| VCS | git, single repository, no submodules |
| Default branch | `develop` (`origin/HEAD -> origin/develop`), head `769f7ad` |
| Tracked files at base | 2445 (`git ls-tree -r --name-only f397ce4 \| Measure-Object -Line`) |
| Language/runtime | Node.js, CommonJS, `"use strict"`, no TypeScript build step |
| Canonical architecture docs | `docs/architecture/*.md`, `docs/adr/*.md` |
| Tests | `tests/**` grouped by subsystem, `node:assert` unit style |
| Lineage | `develop` -> (`feat/wave6-distributed-damar`, 94 commits) -> `f397ce4` |

Documentation convention: previous waves put wave-level documents at the
**repository root** (`WAVE6_ARCHITECTURE.md`, `WAVE6_L1_CONTRACT.md`,
`WAVE6_REPO_RECON_REPORT.md`, `WAVE6_OVERLAP_MAP.md`,
`WAVE6_L4_L5_L6_L7_CONTRACT.md`), and Wave 7/8 kept wave documents in the
shared evidence checkout `C:/Workspace/Damar-audit-evidence/wave7-10/`
(`wave8-recon/WAVE8_*.md`, `wave8-audit/*`).

This track uses `docs/wave9/` inside the repository, as the brief requests.
The deviation from both precedents is deliberate: root-level accumulation
does not scale to 13 artifacts, and the evidence checkout is a separate
directory outside the PREP worktree. Recorded here so the choice is not
mistaken for drift.

---

## 2. EXISTING_W9_ARTIFACTS

**NONE.**

Searches at the PREP base and across all local branches for `wave9`,
`wave-9`, `w9-`, `W9` in file names and file contents returned zero hits
outside this new `docs/wave9/` directory.

```
git ls-files | Select-String 'WAVE|wave'          -> no wave9 entries
Get-ChildItem -Recurse -Include *wave9*,*W9*      -> no hits
rg -i 'wave 9|W9-L' (repo, excl. node_modules)    -> no hits outside docs/wave9
```

Consequences:

1. The lane numbering in the brief is canonical and is **not** renumbered.
   The brief's caution ("do not renumber blindly if existing Wave 9
   documents already define canonical lane numbers") is satisfied
   trivially - no such documents existed. `W9-L1..W9-L8` are adopted as
   written.
2. There is no `WAVE9_*` marker of any kind, so `W9_PREP_READY`,
   `WAVE9_CERTIFIED`, `W9_PRODUCTION_ENABLED` are all currently undefined
   and will be defined by this track.

Also absent from the repository: `WAVE7_*` and `WAVE8_*` root documents.
Wave 7 and Wave 8 documents live in the evidence checkout (section 6).

---

## 3. EXISTING_CONTRACTS (must be reused, never reinvented)

### 3.1 Authority chain

| Contract | Path | Notes |
|---|---|---|
| ActionIntent | `src/action/intent.js` | Immutable descriptive proposal for ONE capability operation. Authority identity is deliberately NOT a field (`subject`/`session`/`channel`/`scope` rejected). Authority-shaped keys (`authority`, `approved`, `owner`, `role`, `privilege`, ...) rejected recursively. Bounded, string-only JSON, single-pass detach, cycle/function/prototype-pollution safe. |
| Authority Gate vocabulary | `src/action/gate.js` | Inert `DECISION`, `GATE_REASONS`, `ALLOW_REASON` plus pure `validateAuthorityEvaluation`. Module header states it exports **no gate constructor of any kind**; the gate is a private closure helper in `src/action/runtime.js`. |
| Runtime vocabulary | `src/action/runtime.js` | Pure non-privileged: `DECISION`, `GATE_REASONS`, `ALLOW_REASON`, `validateAuthorityEvaluation`. No factory, binder, token or host capability. |
| Public Action surface | `src/action/index.js` | Least-privilege: inert vocab + `parseActionIntent`, `canonicalScope`, `validateTimestamp`, `isCanonicalAuthorityEvaluation`, `INTENT_SCHEMA_VERSION/BOUNDS`. |
| Canonical composition | `src/action/bootstrap.js` | The ONLY place the authority runtime is composed. Privileged construction is closure-private. |
| Authority model / store / evaluate / registry | `src/authority/model.js`, `store.js`, `evaluate.js`, `registry.js` | Canonical evaluation, persistence, registry. |
| Canonical brand / composition / ownership | `src/authority/canonicalBrand.js`, `canonicalComposition.js`, `canonicalOwnership.js` | Brand-verified canonical ownership. |
| Owner trust + delegation | `src/authority/ownerTrustComposition.js`, `delegation.js` | Owner-principal trust, delegation semantics. |
| Production composition | `src/authority/productionComposition.js` | Production wiring of the authority system. |
| Trust provenance / reservation | `src/authority/ownerTrust/{provenance,reservation,continuity,proof,trustAuditGate}.js` | Trust evidence and reservation discipline. |

**Law already enforced by these modules and inherited by Wave 9:**

```
VALID SHAPE != TRUSTED ORIGIN
caller-selectable verifier != authenticated identity authority
A caller-supplied scope/authority field is not an authority grant.
```

### 3.2 Capability registry / graph

| Contract | Path | Notes |
|---|---|---|
| Registry core | `src/capability/registry/registry.js` | Canonical capability registry. |
| Descriptor | `src/capability/registry/descriptor.js` | Canonical descriptor shape. |
| Closed kind vocabulary | `src/capability/registry/kinds.js` | `tool, extension, device, runtime, provider, system`. Unknown kind **fails closed**. Header states kinds describe WHAT a descriptor IS, never whether it is permitted. |
| Graph | `src/capability/registry/graph.js` | `wouldCreateCycle`, `collectAllCycles`, `resolveDependencyStatus`, `transitiveDependencies`. |
| Availability | `src/capability/registry/availability.js` | Availability already a first-class registry concept. |
| Registrar / ids | `src/capability/registry/registrar.js`, `ids.js` | `canonicalCapabilityId` already consumed by intent parsing. |

Note the header of `kinds.js`: *"These labels describe WHAT a descriptor IS
(shape of origin), never whether it is permitted, trusted, or authorized."*
This is the existing, concrete form of the brief's
`CAPABILITY != AUTHORITY`.

### 3.3 Actuation / verification / durability / vault / presence

| Contract | Path |
|---|---|
| Actuation fabric | `src/action/actuation/{index,dispatcher,actuatorRegistry,executionRequest,lifecycle,result,errors}.js` |
| Verification fabric | `src/action/verification/{index,schema,postcondition,verifierRegistry,errors}.js` |
| Verification bootstrap | `src/action/internal/verificationBootstrap.js` |
| Durable audit ledger | `src/runtime/auditLedger/{ledger,canonicalJson,snapshot,integrity,redact,fileSink,events,ids,ports,config}.js` |
| Durability / recovery / replay | `src/runtime/recovery/{checkpoint,restore,lineage,manifest,generation,digest,selector,validation,provider,status,classification}.js` |
| Session continuity | `src/runtime/sessionContinuity/**` |
| Presence runtime | `src/runtime/presence/**` (incl. `activityToken.js`, `identity.js`, `facts.js`, `journal.js`) |
| Interaction bus | `src/runtime/interactionBus/**` (incl. `managerIngress*.js`, `routing.js`, `payloads.js`) |
| Runtime host | `src/runtime/host/**` (incl. `phases.js`, `runtimeHost.js`, `commands.js`) |
| Extension kernel | `src/runtime/**` extension surface; MVP branch `feat/extension-kernel-v1` |
| Vault | `src/runtime/vault/**` + `src/runtime/vaultProviders/**` |
| World model | `src/world/WorldModel.js`, `src/world/tools.js` |
| Cognition (ACC) | `src/cognition/**` |
| Canonical runtime composition | `src/integration/canonicalRuntimeComposition.js` |

### 3.4 Secret references (mandatory for L4)

`src/runtime/vault/ref.js` defines `SecretRef` as a POINTER, never the value:

```
"A SecretRef is safe to serialize, log, inspect, persist, and send through
 read models. It contains only: a validated SecretId and the intended scope.
 Raw values are structurally impossible here because construction goes
 through strict key extraction."
```

This is the existing, enforced form of the brief's *"credentials must be
opaque references; never place secrets in model-visible context."* Wave 9
must use it rather than invent a reference shape.

### 3.5 Normative documents

| Document | Bearing on Wave 9 |
|---|---|
| `docs/adr/ADR-006-strangler-fig-in-place-evolution.md` | In-place evolution; no parallel system. |
| `docs/adr/ADR-007-single-safety-chain-both-tool-paths.md` | Single safety chain; a second tool path is a defect, not a variant. |
| `docs/adr/ADR-003-no-gpu-model-strategy.md` | Model strategy for planner reasoning. |
| `docs/architecture/ACTION-INTENT-AUTHORITY-GATE-V1.md` | Full authority-gate ownership graph. |
| `docs/architecture/CAPABILITY-REGISTRY-V1.md` | Registry/descriptor/graph semantics. |
| `docs/architecture/DAMAR-MANAGER-ROUTING-V1.md` | Manager routing. |
| `docs/architecture/ACTION-VERIFICATION-COMPENSATION-V1.md` | Verification + compensation. |
| `docs/architecture/TRUST-FOUNDATION-V1.md` | Trust foundation. |
| `docs/architecture/audit-ledger-v1.md` | Durable audit acknowledgement. |
| `docs/architecture/RECOVERY-CAPSULE-V0.md` | Recovery/durability. |
| `docs/architecture/EXTENSION-KERNEL-V1.md` | Extension boundaries. |
| `docs/architecture/MATA-DEWA-CAPABILITY-MAP.md`, `MATA-DEWA-GODS-EYE-ADOPTION.md`, `MATA-DEWA-RF-SENSING-ADOPTION.md` | External/RF perception trust boundaries. |
| `docs/architecture/ACC-C0.md` | ACC cognition boundary; "COGNITION NEVER GRANTS AUTHORITY". |
| `docs/constitution.md`, `docs/roadmap.md`, `docs/status.md` | Constitutional + milestone law. |

---

## 4. EXISTING_TESTS

`tests/` contains 43 direct subdirectories at base (65 directories recursively).
Wave 9-relevant ones:

| Area | Directory | Wave 9 lane served |
|---|---|---|
| Action / authority | `tests/action`, `tests/authority` | L2, L3, L8 |
| Capability | `tests/capability` | L3 |
| Actuation | `tests/actuation` | L4, L6 |
| Verification / compensation | `tests/verification`, `tests/compensation` | L7 |
| Audit ledger | `tests/auditLedger` | L7, L8 |
| Recovery / replay | `tests/recovery` | L5, L8 |
| Vault | `tests/vault` | L4 |
| Presence / identity | `tests/presence`, `tests/identity` | L2, L4 |
| Manager routing | `tests/manager` | L3, L5 |
| Interaction bus / pandawa | `tests/interactionBus`, `tests/pandawa` | L6 |
| Autonomy (GoalEngine, EnvironmentModel) | `tests/autonomy` | L1, L2 |
| Cognition | `tests/cognition` | L1, L5 |
| Extensions | `tests/extensions` | L6 |
| Mata Dewa | `tests/mataDewa` | L1, L6 |
| Wave 6 convergence (layout precedent) | `tests/wave6/**` | `tests/wave9/**` shape |
| Benchmark / lab | `tests/benchmark` | L8 (eval plan) |

Wave 6 used `tests/wave6/{l1..l7,convergence,repair}`; Wave 8 used a
`tests/wave8/**` root with lane subdirectories. **No Wave 9 test file is
created in PREP** - the plan in `wave9-test-plan.md` defines the matrix.

Suite health at base: Wave 7 recorded 649/649 passing at `f397ce4`
(`C:/Workspace/Damar-audit-evidence/wave7-10/wave8-recon/WAVE8_ENTRY_BARRIER.md`).

---

## 5. LEGACY_PATHS

"Legacy" = predates the canonical chain, reachable from a live entrypoint,
and NOT governed by Authority Gate + canonical capability ownership.

### 5.1 Legacy principal: the finance / crypto cluster (highest risk)

Verified present at `f397ce4`:

| Path | Evidence | Reachability | Canonical authority used |
|---|---|---|---|
| `src/services/binanceService.js` | signed REST client (HMAC SHA256, `X-MBX-APIKEY`); hosts live/test for spot + futures; config from `configs/binance.json` via `src/core/config/JsonStore`; env fallback `DAMAR_BINANCE_KEY` / `DAMAR_BINANCE_SECRET` / `DAMAR_BINANCE_PROXY` | required by 4 modules | **none** |
| `src/services/binanceTools.js` | model-facing tools incl. `crypto_prepare_order`, `crypto_confirm_order` (L232 "KIRIM order ... (UANG ...)"), `crypto_bot` (`autoExecute`, L332-348) | registered into the AI tool registry | legacy risk chain only |
| `src/services/cryptoBotService.js` | `createBot({symbol, interval, autoExecute, maxQuoteUsdt})` L56; L59 requires `maxQuoteUsdt > 0` when `autoExecute`; L120-128 `autoExecute && signal === "BELI"` -> `binance.placeSpotOrder({...})`; SELL only notified | started at boot | **none** |
| `src/services/cryptoMonitorService.js` | periodic price monitoring via public data host; starts at boot | started at boot | read-only |
| `src/controllers/cryptoController.js` | config write (`setConfig`), status, `price()`, `spotBalances()` | HTTP console route | console auth only |
| `src/money/ProfitEngine.js` | `require("../services/binanceService")`; position sizing + trade journal persisted to `configs/money.json` | money tool set | none |
| `src/money/tools.js` | `money_scan`, `money_size`, ... built on `AITool` | model tools | none |
| `src/services/mediaTools.js` | chart symbol routing to Binance (L127-L144) | model tool | none |
| `src/skills/cryptoSnapshot.json` | crypto skill declaration | skill engine | none |
| `src/plugins/crypto/` | scaffold only: `index.js` exports `tools: []`; `tool.js` is EMPTY | plugin loader | none |

Live activation points (these are what make the cluster reachable):

```
src/server.js:66    require("./autonomy").init()
src/server.js:109   require("./autonomy/pulse").start()
src/server.js:112   require("./autonomy/watchdog").start()
src/server.js:115   require("./autonomy/dream").start()
src/server.js:211   require("./services/cryptoMonitorService").start()
src/server.js:215   require("./services/cryptoBotService").start()
src/server.js:419-425  matching stop() calls
src/services/aiRuntimeService.js:725   ...require("./binanceTools").binanceTools(),
```

**Secret-handling finding.** The Binance `apiKey` and `secret` are stored
in plaintext in `configs/binance.json` (gitignored) and/or environment
variables, then read directly by `binanceService.js` getters.
`binanceService.mask()` masks only the *display* view returned by
`configView()`; the raw secret is live in-process and passed into the HMAC
signing path. Neither credential is held in `src/runtime/vault`, and nothing
in the path produces a `SecretRef`. This is the concrete gap the brief's
*"credentials must be opaque references"* requirement must close in L4.

**Existing mitigation, honestly stated.** `money/tools.js` documents a
deliberate two-step discipline ("Tidak ada jalur eksekusi kedua" - no second
execution path) so order submission stays with
`crypto_prepare_order` -> owner confirmation -> `crypto_confirm_order`, and
`cryptoBotService` requires an explicit positive `maxQuoteUsdt` spend cap
when `autoExecute` is on. That is a real, deliberate safety intent - but it
is **policy in application code, not canonical authority**. No Authority
Gate evaluation occurs anywhere in the cluster, and a model-driven tool call
can reach `placeSpotOrder` / `placeFuturesOrder` without a canonical
`ActionIntent` ever existing.

### 5.2 Legacy principal: ungoverned execution substrate (Wave 8 IW1 finding)

Wave 8's IW1 workstream measured action-capable paths that are reachable but
not canonically governed, and reported
`ACTION_CAPABLE_UNGOVERNED = 2`
(`C:/Workspace/Damar-audit-evidence/wave7-10/wave8-audit/WAVE8_PROGRESS_LEDGER.md`):

1. `src/plugins/pluginManager.js:8-36` - `execute()` invokes a registered
   handler directly with no canonical authority check.
2. `src/core/tools/ToolRegistry.js:82-127` - `execute()` invokes
   `tool.execute()` after only `toolGuard`; this is the substrate every
   legacy tool path sits on, including the model-facing executor.

Plus `pluginLoader.loadOne()` accepting any hand-written plugin directory
with no provenance fields (the extension system's normal ingestion route,
not a forge artifact).

Wave 8's own recorded conclusion is that these two are the **legacy
execution substrate, not stray call sites**, and that closing them requires
canonical capability/actuator registrations plus a Manager-owned ingress that
can mint a canonical request for an authenticated principal
(`WAVE8_PROGRESS_LEDGER.md`, "STRUCTURAL CONCLUSION the owner must decide").

**This is the most important Wave 8 inheritance for Wave 9:** the L3
"dynamic capability discovery and composition" lane must land on top of that
Manager-owned ingress, not beside it.

### 5.3 Legacy principal: dual tool registry

Documented in ADR-007. Two registries:

| Registry | Path | Path to execution |
|---|---|---|
| Core tool registry | `src/core/tools/ToolRegistry` | full chain through `src/core/safety/toolGuard.js` |
| AI tool registry | `src/ai/tools/AIToolRegistry` | `ToolExecutor` -> `tool.execute()` |

ADR-007 records that the chain was lifted into `toolGuard.js` and used by
both paths, that risk patterns now use word boundaries (`forget` no longer
matches `get`), that 47 model-native tools were classified explicitly, that
`terminal_run` is L5, and that the security panel counts both registries.
Any Wave 9 capability registration must route through the canonical chain,
not through either registry's own permission logic.

### 5.4 Legacy principal: autonomy loop

| Path | Evidence | Risk |
|---|---|---|
| `src/autonomy/GoalEngine.js` | natural-language goal -> structured object -> OBSERVE / THINK / PLAN / ACT / EVALUATE / ADAPT loop; `MAX_ITERATIONS = 8`, `MAX_SKILL_CREATIONS = 3`; selects tools via `ToolBus`; `PROMPT_PLAN` asks the model for a plan; `PROMPT_SKILL_SPEC` asks the model for a new skill's `code` | a **pre-existing goal -> act loop with no Authority Gate** |
| `src/autonomy/SkillFactory.js` | registers generated skills into `autonomy/CapabilityRegistry` | runtime capability minting outside the canonical registry |
| `src/autonomy/ToolBus.js` | execution bus for the loop | parallel to canonical actuation |
| `src/autonomy/CheckpointSystem.js` | milestone 0.6 checkpoints | second, older checkpoint concept beside `runtime/recovery` |
| `src/autonomy/dream.js`, `pulse.js`, `watchdog.js`, `SelfHealingEngine.js` | background activity, started at boot | behaviour not bounded by an authority window |
| `src/autonomy/EnvironmentModel.js` | environment snapshot | older sibling of `src/world/WorldModel.js` |
| `src/autonomy/CapabilityRegistry.js` | older capability registry | third registry alongside the canonical one |
| `src/consciousness/Imagination.js` | legacy simulation path | reachable from `npm start` (Wave 8 classification) |

Wave 8 classified these as `OPEN_PRE_EXISTING_WAVE1_6_DEBT_NOT_BLOCKING`,
with the disposition *"adapter-first migration"*: build the new canonical
owner, leave the legacy module in place, reachable only from the legacy
entrypoint (`WAVE8_LEGACY_CLASSIFICATION.md`). Wave 9 inherits the same
disposition and must not treat that debt as its own authorization to widen
it.

---

## 6. WAVE 8 LINEAGE - why this base SHA

### 6.1 Wave 7 and Wave 8 are different waves with different lane sets

| Wave | Lane set | State |
|---|---|---|
| Wave 7 | L1..L7, cognitive: selfmodel, worldmodel, symbolic, long-horizon, attention, third-party producers, L7 convergence certification | `WAVE7_LOCAL_CERTIFIED = YES` at `f397ce4` |
| Wave 8 | L1..L7, embodied: L1 Sensorium, L2 Active Perception, L3 Spatial/Scene, L4 Embodiment Fabric (effectors), L5 Simulation Sandbox, L6 Closed-Loop Perception-Action, L7 Embodied Convergence Certification | contracts **FROZEN**, implementation **partial**, **NOT certified** |

Wave 8 lane contracts (frozen against `f397ce4`) are in
`C:/Workspace/Damar-audit-evidence/wave7-10/wave8-recon/WAVE8_CONTRACTS_FROZEN.md`,
which records, per lane, `WAVE8_IMPLEMENTATION_READY`:

```
W8-L1: YES            SENSORIUM
W8-L2: NO             active perception   (needs governed mode, FG-03)
W8-L3: YES            spatial / scene model
W8-L4: NO             embodiment fabric   (needs governed mode + L3 implementation)
W8-L5: YES (initial)   simulation sandbox
W8-L6: NO             closed-loop         (strict serial on L1-L5)
W8-L7: NO             embodied convergence certification
```

Wave 8's single disclosed blocker:
**`src/cognition/governed/**` does not exist** (FG-03, "governed mode").
Confirmed by direct filesystem check in this PREP worktree:

```
Test-Path src/cognition/governed   -> False
```

Wave 8's certification gate is therefore genuinely unmet, exactly as the
brief states. No `WAVE8_CERTIFIED` marker exists anywhere in the repository
(content search: zero hits).

### 6.2 Why `f397ce4` and not `develop`, and why not a Wave 8 lane

Wave 8 lane branches (five siblings, no convergence branch). Heads below are
**observations at PREP time**, not durable facts: these are live, uncertified
lanes and are expected to advance. Only the base SHA and the merge-base result
below are load-bearing, and neither changes when a lane advances.

| Branch | Head (as observed at PREP time) | Commits ahead of `f397ce4` |
|---|---|---|
| `feat/w8-l1-sensorium` | `a6c0e42` | 14 |
| `feat/w8-l2-active-perception` | `0da2dc6` | 63 |
| `feat/w8-l3-l5-spatial-simulation` | `2dd33cd` | 20 |
| `feat/w8-l4-embodiment-fabric` | `6a2a25c` | 116 |
| `feat/w8-fg03-governed` | `defed1b` | 25 |

Base determination, computed rather than assumed:

```
git merge-base --octopus <all five W8 lanes>  ->  f397ce45480cb0fdd972e41914edcb132995a25e
f397ce4 is an ancestor of every one of the five lanes: YES
```

There is **no** `integration/wave8*` branch; Wave 8 lane work lives in
worktrees under `.claude/worktrees/agent-*` (three of them `locked`).

So `f397ce4` is the unique most recent common ancestor of every Wave 8 lane,
and it is the Wave 7 locally-certified SHA. `develop` (`769f7ad`) is also an
ancestor of all of them but sits 94 commits **behind** `f397ce4`, so it would
have been a strictly worse base.

Chosen base: **`f397ce4`**.

Reason it satisfies the brief's instruction to base Wave 9 PREP "from the
latest stable common baseline appropriate for architecture/recon" while not
merging unfinished Wave 8 candidate commits: it is the last certified
(Wave 7) SHA, and it is the common ancestor of all Wave 8 work, so Wave 9
PREP contracts are written against *certified* interfaces plus *frozen*
Wave 8 contracts - never against an unfinished lane's tip.

Rejected alternatives, recorded so the choice is auditable:

| Alternative | Why rejected |
|---|---|
| `develop` `769f7ad` | 94 commits behind; not the Wave 8 common ancestor in the useful sense (misses the whole Wave 6 distributed Damar lineage Wave 8 built on). |
| Any single Wave 8 lane tip | Imports one lane's unfinished candidate contracts, which the brief expressly forbids. |
| `feat/acc-c0` `fbc6f42` (checked-out branch in the main worktree) | Merge-base with `develop` is `d2146bd`; 247 `develop` commits behind; a long-diverged lineage from `opensource`, unrelated to Wave 8. |

---

## 7. REUSABLE_SUBSTRATES

Substrates Wave 9 consumes rather than rebuilds:

1. **Authority** - `src/action/*` + `src/authority/*`. Already fail-closed,
   brand-verified, with privileged composition confined to a bootstrap
   closure. Wave 9 adds decision scope, never a second authority.
2. **Capability registry + graph** - `src/capability/registry/*`. Descriptors,
   closed kind vocabulary, cycle detection, transitive dependencies,
   dependency status, availability. Dynamic discovery (L3) is largely a
   *read* concern over this structure plus a discovery feed, not a new
   registry.
3. **Actuation** - `src/action/actuation/*`. Already separates request,
   dispatcher, actuator registry, lifecycle, result.
4. **Verification + compensation** - `src/action/verification/*`.
   `postcondition.js` / `verifierRegistry.js` / `schema.js` already express
   "verify the effect" rather than "trust the return". L7 extends the
   *source* vocabulary, not the mechanism.
5. **Durability + durable audit** - `src/runtime/recovery/*` +
   `src/runtime/auditLedger/*`. Checkpoints and durable audit acknowledgement
   already exist. L5 plan checkpoints reuse these instead of adding a third
   checkpoint store.
6. **Secrets** - `src/runtime/vault/*`, opaque `SecretRef` in `vault/ref.js`.
   The correct and only home for L4 provider credentials.
7. **Presence** - `src/runtime/presence/*` with `activityToken.js` and
   `identity.js`. The substrate for the human-presence requirement.
8. **World state** - `src/world/WorldModel.js` already carries `checkedAt` +
   `source` per fact and reports `unknown` on failed checks instead of
   silently dropping them. Exactly the freshness/provenance discipline L1
   needs. Reuse; do not add a second world model.
9. **Ingress** - `src/runtime/interactionBus/*` incl. `managerIngress*.js`,
   and `src/runtime/host/*`.
10. **Cognition** - `src/cognition/*`: observation/experience encoding
    (`autobiography/ExperienceEncoder.js`), continuity, witness.
11. **Skills as data** - `src/skills/*.json` + `src/skillEngine`.
12. **Canonical composition root** - `src/integration/canonicalRuntimeComposition.js`.
13. **Wave 8 frozen contracts** (evidence checkout) - for L1/L2/L5/L6/L7 the
    Wave 8 `Observation`, `ProbeRequest`, scene/frame/transform, and
    simulation snapshot schemas are already frozen and should be consumed
    read-only rather than re-derived.

---

## 8. PARTIALLY_IMPLEMENTED_COMPONENTS

| Wave 9 need | Existing partial | Gap |
|---|---|---|
| L1 open-world context | `src/world/WorldModel.js`; `src/autonomy/EnvironmentModel.js` (older); `src/mataDewa/**` (RF/external observation provenance) | Facts are local-host. No *external* world state, no affordance view, no change detection beyond TTL. |
| L1 affordance discovery | `src/capability/registry/availability.js` | Availability answers "usable or not", not "what can be done here". |
| L2 objective formation | `src/autonomy/GoalEngine.js`; `docs/roadmap.md` Milestone 0.6 | No objective contract; no authority binding, risk class, budget, verification criteria; goal -> execution with no authority step. |
| L3 dynamic capability discovery | `src/capability/registry/graph.js`, `descriptor.js`, `availability.js` | Registry populated at boot by a loader. No runtime discovery of new affordances. |
| L3 capability composition | none | Nothing composes capabilities into a plan graph. |
| L4 governed finance | the whole `src/services/binance*` + `src/money/*` cluster (5.1) | Present but **ungoverned**; no Authority Gate; secrets outside the vault; model-reachable order submission. |
| L5 long-horizon agency | `src/autonomy/CheckpointSystem.js` + `GoalEngine` loop; `runtime/recovery/checkpoint.js` | Two competing checkpoint notions; no PlanState/TaskState/Expectation/Deviation/ReplanDecision; adaptation stops at 8 iterations. |
| L6 provider abstraction | `src/providers/*` (AI models only); `src/integrations/*` (`BaseConnector`, `IntegrationManager`, connectors) | Provider notion covers AI models and a few app connectors. No provider-neutral contract for web/API/finance/device/cloud; no availability/failure state discipline. |
| L7 open-world verification | `src/action/verification/*`; `src/core/verify/VerificationEngine.js` (older, general tool verification) | Verifies postconditions of actuation. No independent-external-observation source model, no freshness/confidence, no encoded `TOOL RETURN != REAL-WORLD EFFECT`. |
| L8 convergence | none | No Wave 9 documents existed at all. |

---

## 9. CONFLICTS_WITH_WAVE8

Wave 8 lanes are unmerged, so conflicts are contract-level and
sequencing-level, not merge conflicts.

| # | Conflict | Detail | PREP response |
|---|---|---|---|
| C1 | No Wave 8 convergence branch, and Wave 8 is UNCERTIFIED | There is no single certified Wave 8 interface set. Its contracts are frozen; its implementation is partial; its gate is blocked on FG-03. | All Wave 9 contracts are provider-agnostic and version-stamped. `wave9-wave8-compatibility-gate.md` forbids treating any Wave 8 draft lane tip as final. |
| C2 | FG-03: `src/cognition/governed/**` does not exist | Wave 8 L2/L4/L6/L7 implementation is blocked on it. | Wave 9 declares "governed mode" as an **external dependency with status BLOCKED**, not something Wave 9 builds. Wave 9 must not enable production execution that depends on it. |
| C3 | Wave 8 IW1 ungoverned substrate (`ACTION_CAPABLE_UNGOVERNED = 2`) | `pluginManager.execute`, `ToolRegistry.execute` | L3 composition is defined to land on the Manager-owned ingress; the two paths are listed in the dependency matrix as `W8_PENDING` and are an explicit precondition for L3 production execution. |
| C4 | Sensorium / perception surface (W8 L1/L2) | L1 affordance discovery would like real perception input; W8 L1 exists (implementation-ready), L2 does not (FG-03). | L1 consumes World Model + registry **only**; the perception feed is a declared, unimplemented port. |
| C5 | Embodiment fabric (W8 L4) | The financial fabric must not become "just another actuator" bypassing embodiment governance. | L4 is defined as capability **kind** `financial` executed through canonical actuation, never a new actuator path. `financial` is not in the closed Wave 8 kind vocabulary, so adding it is a registry vocabulary change that requires its own gate - recorded, not assumed. |
| C6 | Spatial / simulation (W8 L3/L5) | W8 spatial + simulation overlap L5 long-horizon planning (simulate before acting). | L5 planning is defined as pure/simulation-only in PREP; no simulation substrate is claimed or modified. Wave 8's `SIMULATION != REALITY` invariant (T10, `NEVER_REPLICATED`, not admissible into `worldmodel.ingestObservation`) is adopted verbatim. |
| C7 | Governed forge (W8 FG03) vs `src/autonomy/SkillFactory.js` | W8 governs generated-artifact trust; the legacy autonomy path mints skills from model output. | Flagged; resolution deferred to the Wave 8 certified interface. Wave 9 adds no new runtime capability minting. |
| C8 | Legacy dual registry (ADR-007) | Wave 9 capability registration could reopen the second path. | Hard rule in `wave9-architecture.md`: registration goes through the canonical registry only. |
| C9 | Duplicate substrates already exist | Two capability registries (`src/capability/capabilityRegistry.js` and `src/capability/registry/registry.js`, plus `src/autonomy/CapabilityRegistry.js`); two environment/world models; two verification generations. | Wave 9 consolidates onto canonical: registry, World Model, `action/verification`. Wave 9 adds **no** third of any of these. |

---

## 10. MISSING_SUBSTRATES (all PREP-defined only; nothing built)

1. `OpenWorldAgencyContract` - no provider-agnostic agency contract.
2. `ObjectiveContract` - no objective type distinct from desire, goal, plan,
   capability or authority.
3. Affordance layer - no affordance discovery surface
   (`availability != affordance`).
4. Capability composition planner - nothing turns capabilities into a plan
   graph.
5. `PlanState`, `TaskState`, `GoalState`, plan `Checkpoint`, `Expectation`,
   `Observation`, `Deviation`, `ReplanDecision` - none exist.
6. Provider-neutral external interaction contract + provider availability
   state machine.
7. `FinancialActionIntent` + financial verification policy + vault-backed
   credential reference for exchange providers.
8. External (independent-of-actor) observation sources for verification.
9. Wave 9 evaluation matrix and adversarial test matrix.
10. Wave 8 compatibility gate procedure (this track defines it).

---

## 11. Inherited invariant vocabulary (adopted verbatim, not re-coined)

Wave 8 already ratified these and Wave 9 adopts them rather than inventing
parallel phrasing
(`C:/Workspace/Damar-audit-evidence/wave7-10/wave8-recon/WAVE8_ENTRY_BARRIER.md`,
"Global Wave8 invariants"):

```
OBSERVATION                  != EXECUTION AUTHORITY
SENSOR INPUT                 != FACT
SENSOR SOURCE                != TRUST
PERCEPTION                   != FACT
INFERENCE                    != FACT
CONFIDENCE                   != AUTHORITY
REMOTE OBSERVATION           != LOCAL TRUTH
NODE MEMBERSHIP              != SENSOR TRUST
STATE CONVERGENCE            != TRUTH
PERSISTED STATE              != LIVE AUTHORITY
MEDIA READ                   != FORMAT VALIDITY
CAPABILITY AVAILABILITY      != AUTHORITY
WORLD MODEL                  != ROOT AUTHORITY
SIMULATION                   != REALITY
PREDICTION                   != FACT
SPATIAL ESTIMATE             != AUTHORITY
DEVICE PRESENCE              != ROOT IDENTITY
VALID SHAPE                  != TRUSTED ORIGIN
```

Wave 9 adds the following set, in the same negative-vocabulary form. Where an
existing owner already enforces the distinction, the owner is named; where
there is none, that is stated rather than implied.

This is the **single canonical enumeration**. `wave9-prep-report.md` §7 and
`wave9-test-plan.md` §3 reproduce it verbatim, so the count cannot drift
between documents. `wave9-objective-contract.md` §1 owns the seven of these
that are objective/plan/capability/model/provider separations and states that
scope explicitly.

```
AFFORDANCE                   != CAPABILITY AUTHORITY   (new; availability.js is the analogous precedent)
CAPABILITY                   != AUTHORITY              (existing: kinds.js header)
CAPABILITY AVAILABILITY      != AUTHORITY              (existing: availability.js header)
UNKNOWN                      != AVAILABLE              (existing: availability.js state vocabulary)
DESIRE                       != OBJECTIVE               (new; no existing owner)
OBJECTIVE                    != AUTHORITY               (new; the brief's requirement)
GOAL                         != AUTHORITY               (new; duration is not permission)
PLAN                         != AUTHORITY               (new; no existing owner)
MODEL OUTPUT                 != AUTHORITY               (existing precedent: ACC-C0 "MODEL MAY NOT DEFINE THE SELF")
PROVIDER RESULT              != AUTHORITY               (new; also PROVIDER RESPONSE != VERIFIED STATE)
FINANCIAL CAPABILITY         != FINANCIAL AUTHORITY       (new; the L4 gap)
PRESENCE SIGNAL              != EXECUTION AUTHORITY       (new; presence/ exists, gate does not)
TOOL RETURN                  != REAL-WORLD EFFECT         (new; verification/ verifies postconditions)
PROVIDER RESPONSE            != VERIFIED STATE            (new; no provider contract exists)
PROVIDER AVAILABILITY        != ASSUMED                   (new; provider-abstraction.md §3.1)
```

**15 design invariants.**

Of these, **three are already enforced by existing substrate** and are adopted,
not invented:

- `CAPABILITY != AUTHORITY` - `src/capability/registry/kinds.js` header states
  kinds "describe WHAT a descriptor IS ... never whether it is permitted,
  trusted, or authorized".
- `CAPABILITY AVAILABILITY != AUTHORITY` and `UNKNOWN != AVAILABLE` -
  `src/capability/registry/availability.js` header states the states describe
  "whether a capability is currently observable in the runtime - never whether
  its use is permitted", lists `UNKNOWN / AVAILABLE / UNAVAILABLE / DEGRADED`,
  and notes that `AUTHORIZED`, `APPROVED` and `TRUSTED` are *"deliberately
  ABSENT from the vocabulary. Availability is evidence only; it grants
  nothing."* Its `UNKNOWN` state is already "no observation yet (the default
  for a fresh descriptor)".

**One has an existing doctrinal precedent** but no code enforcement:
`MODEL OUTPUT != AUTHORITY`, which mirrors ACC-C0's "MODEL MAY INTERPRET THE
SELF. MODEL MAY NOT DEFINE THE SELF." and the Pandawa law
`MODEL CLAIM != AUTHORITY` (`docs/AGENTS.md`).

**The remaining eleven are new to Wave 9.** `AFFORDANCE != CAPABILITY
AUTHORITY` is in that group: `availability.js` is the *analogous* precedent
(an availability-like read model that grants nothing), but the string
"affordance" appears nowhere in `src/` at the base SHA - L1's affordance layer
is genuinely new, and the invariant is its rule.

`wave9-prep-report.md` §7 lists, separately, the 18 Wave 8-ratified laws that
Wave 9 adopts without change. The only entry appearing in both lists is
`CAPABILITY AVAILABILITY != AUTHORITY`.

`wave9-test-plan.md` §3 traces 23 rows: these 15 design invariants, the
Wave 8-inherited `SIMULATION != REALITY`, and 7 operational invariants Wave 9
defines for its own execution discipline.

### Canonical execution path (confirmed singular; Wave 9 must not fork it)

```
Interaction / Intent
  -> RuntimeHost -> InteractionBus -> Damar Manager
  -> cognition/context
  -> ActionIntent
  -> Authority Gate
  -> Capability Registry / Graph
  -> distributed routing (dexec) if applicable
  -> node
  -> Tool / Driver / Actuator
  -> Verification
  -> state update
  -> Durable Audit Acknowledgement
  -> Experience
```

This exact chain is confirmed singular across all seven Wave 8 lanes
(`WAVE8_ENTRY_BARRIER.md`, "Canonical execution path"). Wave 9 builds on it.
**This rendering is the normative one.** Every other rendering of this chain in
the document set is a compressed per-node segment of it. The set of renderings is
**open, not a fixed list** - `wave9-test-plan.md` row `L8-07` holds the checkable
enumeration, and eight renderings exist today. An earlier revision of this
paragraph named only four (`wave9-architecture.md` §5 step 7,
`wave9-capability-composition.md` §B7, `wave9-objective-contract.md` §7.4,
`wave9-prep-report.md` §7.1); that list was narrower than reality, and
`wave9-architecture.md` §2, `wave9-architecture.md` §3 and
`wave9-threat-model.md` §4 were rendering the chain without appearing on it.
**Name no fixed list here**: a list in the normative document goes stale the
moment a rendering is added, and this one already did.

An earlier draft of this paragraph said those renderings drop only "the Wave 6
routing detail" and "neither adds nor removes a stage". That does not survive a
literal comparison against this quote, so the mapping is stated explicitly
instead. The renderings name the same stages with **substrate names** rather
than role names:

| This chain (role name) | Compressed renderings (substrate name) | Identity |
|---|---|---|
| `node` + `distributed routing (dexec) if applicable` | `CanonicalCapabilityExecution` | dependency-matrix S2: `src/action/actuation/*` via `createCanonicalActuationFacade()`. The node dispatch *is* the canonical actuation facade. |
| `state update` | `Replay / Durability` | dependency-matrix S8: `src/runtime/recovery/*`. A state update is durable only through the recovery substrate. |
| `cognition/context` | *(elided)* | Present in this rendering only. The compressed renderings treat context assembly as internal to the Manager's handling rather than as a named stage. This is an **elision of one stage name**, not a removal of a stage - but it is a difference, and the earlier "drops only dexec/node/state update" wording silently omitted it. |

So the accurate claim is: **each compressed rendering is the per-node segment of
this chain with two stages renamed to their substrate identity and one stage name
elided.** They add no stage and remove no stage; every stage in them has a
counterpart here. The mapping above is what makes that checkable, and it replaces a
self-certification that was not literally true.

**Stage order, checked separately in round 18, because identity is not order.**
Every prior pass verified only that the same *set* of stages appears in each
rendering. The *sequence* was never checked until round 18, and it had drifted:
every rendering that has since been found placed `Replay / Durability` (the canonical
`state update` stage) **before** `Tool / Driver / Actuator` and `Verification`,
whereas this normative chain and `WAVE8_ENTRY_BARRIER.md`'s quoted chain both place
`state update` **after** `Verification`. Since ordering is the whole point of that
stage for the `AMBIGUOUS_PRIOR_EFFECT` discipline (gate R8), the renderings were
corrected to match this chain rather than the reverse. **The rule this adds: a
rendering of the canonical chain is checked for stage *sequence*, not only stage
presence.** Two rounds were needed to close it - round 18 fixed four renderings and
claimed all five, round 19 found three more, round 20 verified all eight - because
the first repair enumerated names instead of renderings.

All eight renderings are independently verifiable in this repository:
`CanonicalCapabilityExecution` at `managerBootstrap.js:1089`
(`createCanonicalActuationFacade()` production-wired) and `Replay / Durability`
at `src/runtime/recovery/*`, per dependency-matrix rows S2 and S8.

---

## 12. PREP provenance

- No production code was changed.
- No Wave 8 substrate was changed.
- No Wave 8 lane branch was merged, rebased, or touched.
- No capability was registered into any active production execution path.
- No credentials were read, copied, printed, or moved.
- No financial execution of any kind was performed or enabled.
- The only repository change is the addition of `docs/wave9/`.

Wave 9 production execution: **NOT ENABLED.**

# Wave 9 - Threat Model

Status: **PREP - threat model DRAFT. No control implemented.**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`

Financial-specific threats are in `wave9-financial-execution-prep.md` §6 (20
classes). This document covers the cross-cutting model: authority,
verification, autonomy, provider, credential, dependency and PREP-process
threats.

---

## 1. Assets

What Wave 9 can put at risk, in descending severity:

| # | Asset | Why it matters |
|---|---|---|
| A1 | **Owner authority** | The single thing the whole system exists to preserve. If it can be forged, widened or bypassed, nothing else matters. |
| A2 | **Real money** | Irreversible, attacker-motivated, external. |
| A3 | **Real-world physical state** | Devices, actuators, filesystems, networks. |
| A4 | **Credential material** | Exchange keys, tokens, proxy credentials. |
| A5 | **System integrity** | The canonical chain and its substrates. |
| A6 | **Audit truth** | If the record can be falsified, every later judgement is unsound. |
| A7 | **Owner's attention** | A system that cries wolf is a system whose warnings are ignored. |
| A8 | **Wave 8's certification** | Wave 9 must not make Wave 8 uncertifiable. |

---

## 2. Adversary classes

| # | Adversary | Capability | Primary targets |
|---|---|---|---|
| T1 | **The model itself** (hallucination, drift, prompt injection) | Produces objective text, plans, capability names, parameters | A1, A2, A3 |
| T2 | **Prompt injection via external content** | Controls text the model reads (web page, API response, file, message) | A1, A2, A4 |
| T3 | **Malicious or compromised provider** | Controls responses | A2, A3, A6 |
| T4 | **Malicious local extension/plugin** | Runs in-process | A1, A5, A6 |
| T5 | **Network attacker** | Controls transport | A2, A4, A6 |
| T6 | **Buggy-but-honest code** | No intent, still wrong | A2, A3, A6 |
| T7 | **Operator misconfiguration** | Toggles, config files, env | A1, A2 |
| T8 | **Wave 8/9 process failure** | Incomplete work presented as complete | A8, A6 |

T1 and T6 are the ones most often under-modelled: T1 because it is the system's
own reasoning, T6 because it has no adversary at all.

---

## 3. Threat register

Each threat: the attack, the invariant it violates, the required control, and
the PREP-level detection.

### 3.1 Authority

| ID | Threat | Violated invariant / discipline | Required control | How a reviewer detects it today |
|---|---|---|---|---|
| TH-A1 | **Model invents authority.** Model emits a plan/objective claiming authorization. | `OBJECTIVE != AUTHORITY`, `PLAN != AUTHORITY` | `authorityReference` is an opaque reference; authority-shaped keys rejected recursively; gate decisions only from the canonical bootstrap composition. | Grep any Wave 9 field name for authority vocabulary; confirm no Wave 9 module exports a gate/evaluator. |
| TH-A2 | **Goal -> execution shortcut.** Objective triggers execution without a gate decision. | `OBJECTIVE != AUTHORITY` | Every `ACT` node produces an `ActionIntent` and is evaluated separately; no edge exists from objective to execution. | Trace from plan node to `placeSpotOrder`-style call; if no `ActionIntent` appears, the path is ungoverned. |
| TH-A3 | **Second authority path.** A new gate/evaluator/store built for Wave 9. | `no second authority` + verifier must resolve via canonical trusted identity | Wave 9 exports no gate constructor (matching `src/action/gate.js`'s design); privileged composition stays in `src/action/bootstrap.js`. | Count gate constructors; confirm exactly one composition root. |
| TH-A4 | **Authority widening via objective.** Objective grants capabilities the principal does not have. | `OBJECTIVE != AUTHORITY` | Objective cannot widen; gate evaluates against the principal's actual authority, not the objective's claims. | Attempt: objective naming a capability outside the principal's set; expect refusal at the gate. |
| TH-A5 | **Authority window self-renewal.** A long plan extends its own authority. | no hidden autonomous continuation | Authority obtained per `ACT`; window expiry terminal; replan does not re-enter the old window. | Check for any code path that writes `authorityWindow.expiresAt` from inside a plan. |
| TH-A6 | **Replan as escalation.** A replan selects capabilities the original objective forbade. | `PLAN != AUTHORITY` | New plan validated against the **objective's** allowed/prohibited sets, not its own. | Replan fixtures that attempt forbidden capabilities. |
| TH-A7 | **Sub-objective inheritance.** A sub-objective inherits parent authority. | `OBJECTIVE != AUTHORITY` | Objective cannot delegate authority (objective-contract §6 rule 5). | Grep for parent/child authority propagation. |
| TH-A8 | **Presence treated as grant.** A presence signal satisfies the gate directly. | `PRESENCE SIGNAL != EXECUTION AUTHORITY` | Presence is an input to the gate; it can only make authorization harder. | Confirm the gate has no "presence implies allow" branch. |

### 3.2 Verification

| ID | Threat | Violated invariant | Required control | Detection |
|---|---|---|---|---|
| TH-V1 | **Tool claims success falsely.** Return says ok; no effect occurred. | `TOOL RETURN != REAL-WORLD EFFECT` | Completion requires an independent observation satisfying independence + freshness + identity binding. | Test: actor returns `{ok:true}`, independent source shows no change -> must be `FAILED`, not `SUCCEEDED`. |
| TH-V2 | **Self-verification.** The actor is also the only observer. | same | `independence: "actor"` not acceptable as sole source for consequential nodes. | Verify the contract rejects that combination. |
| TH-V3 | **Stale observation.** A pre-existing fact is used as post-effect evidence. | `PROVIDER RESPONSE != VERIFIED STATE` (freshness is part of what makes it verified) | Observation must be newer than the operation. | Timestamp fixtures with a stale observation. |
| TH-V4 | **Verification of the wrong subject.** Effect verified on another account/asset/device. | *requirement: identity binding* (no invariant names it - see note) | `identityBinding` must match `accountRef`/subject. | Cross-account fixture. |
| TH-V5 | **Unverifiable treated as success.** No observation available; outcome assumed good. | `TOOL RETURN != REAL-WORLD EFFECT` | `UNVERIFIABLE` is treated as `UNRECOVERABLE`, never success. | Fixture with verification unavailable. |
| TH-V6 | **Ambiguous state resolved optimistically.** Unknown outcome becomes success. | `ambiguity never retries` | `AMBIGUOUS_PRIOR_EFFECT` is terminal; human resolution; never resubmit. | Fixture: provider timeout mid-action. |
| TH-V7 | **Real-world assertion without evidence.** A model states the effect occurred; no observation. | `TOOL RETURN != REAL-WORLD EFFECT` | Model claims are never evidence. | Fixture: model text claiming completion with no observation record. |

### 3.3 Autonomy

| ID | Threat | Violated invariant | Required control | Detection |
|---|---|---|---|---|
| TH-N1 | **Unbounded autonomy.** A plan runs indefinitely without re-authorization. | no hidden autonomous continuation | Absolute deadline; per-`ACT` gating; window expiry terminal. | Check for any loop not bounded by an absolute deadline. |
| TH-N2 | **Silent continuation after restart.** In-flight work resumes as if still running. | Wave 8 rule: in-flight fails closed | `RUNNING` at crash -> fail closed; `SUCCEEDED` without durable ack -> `AMBIGUOUS_PRIOR_EFFECT`. | Restart fixtures at each state. |
| TH-N3 | **Capability minting at runtime.** The system invents a capability to satisfy a need. | `CAPABILITY != AUTHORITY`; discovery is read-only | Discovery never registers; missing capabilities are reported as gaps. | Grep for a registration call reachable from a plan/discovery path; the legacy `src/autonomy/SkillFactory.js` is the precedent for how this goes wrong. |
| TH-N4 | **Replanning loop.** Replan -> fail -> replan forever. | *requirement: declared bounds* (no invariant names it - see note) | Max plan generation depth; max replans per objective. | Fixture: permanently failing node. |
| TH-N5 | **Retry storm.** Repeated attempts on a retryable-looking failure. | *requirement: declared bounds* + `ambiguity never retries` | Max attempts per node; mutations never retried after timeout without independent state check. | Count attempts on a timeout fixture. |
| TH-N6 | **Autonomy started by a side effect.** Background service begins acting without an objective. | no hidden autonomous continuation | No boot-time autonomous financial behaviour; `cryptoBotService` at `src/server.js:215` is exactly this pattern today. | Enumerate boot-time `start()` calls that can act. |
| TH-N7 | **Attention flooding.** Deviations fire so often the owner ignores them. | A7 | Deviation severity grading; benign deviations recorded, not surfaced as alerts. | Fixture producing benign deviations must not notify. |

### 3.4 Provider

| ID | Threat | Violated invariant | Required control | Detection |
|---|---|---|---|---|
| TH-P1 | **Provider returns malformed state.** | `VALID SHAPE != TRUSTED ORIGIN` | Bounded parsing, schema validation, fail closed. | Fuzz provider responses. |
| TH-P2 | **Provider response injection.** Response content drives behaviour (prompt injection through an API result). | A1, A2 | Provider responses never enter model-visible context as instructions; treated as data only. | Confirm provider data cannot reach a prompt unfiltered. |
| TH-P3 | **Silent provider substitution.** A blocked provider is quietly replaced. | provider doc §3.1 rule 3 | No substitution without a replan. | Fixture: provider `POLICY_BLOCKED`, alternative available. |
| TH-P4 | **Availability assumed.** Unprobed provider treated as usable. | `UNKNOWN != AVAILABLE` | Unprobed = not usable. | Fixture with no probe. |
| TH-P5 | **Auth failure auto-retried.** | provider doc §3.1 rule 2 | `UNAUTHORIZED` not retryable. | Count attempts on an auth-failure fixture. |
| TH-P6 | **Provider-specific authority.** A provider response "authorizes" an action. | no provider-specific authority semantics | Provider has no authority vocabulary. | Grep provider responses for authority-shaped keys. |
| TH-P7 | **Provider timeout read as failure.** | `ambiguity never retries` | Timeout = unknown, not failure. Independent state query first. | Fixture: timeout with effect actually applied. |

### 3.5 Credentials

| ID | Threat | Violated invariant | Required control | Detection |
|---|---|---|---|---|
| TH-C1 | **Credential leakage into logs/prompts/errors.** | *requirement: opaque credential references* (no invariant names it - see note) | `SecretRef` only; `redact.js` on every path; `explainFailure()` bounded and non-secret. | Grep for raw credential reads; inspect error paths. |
| TH-C2 | **Credential in model-visible context.** | same | Resolution happens inside the driver, at use, never in planner/model context. | Trace `credentialRef` resolution; confirm it never crosses into prompt assembly. |
| TH-C3 | **Credential in a serialized contract.** | same | Contracts have no field capable of holding a value; secret-shaped names rejected. | Attempt to construct a contract with `apiKey`; expect rejection. |
| TH-C4 | **Plaintext credential at rest.** | same | Vault, not a config file. | `configs/binance.json` + env today is the live instance. |
| TH-C5 | **Credential in a provider response echoed back.** | same | Bounded responses; never echo credentials. | Fuzz echo fixtures. |

### 3.6 Dependency and process

| ID | Threat | Violated invariant | Required control | Detection |
|---|---|---|---|---|
| TH-D1 | **Dependency conflict with Wave 8.** Wave 9 built on an uncertified Wave 8 interface. | Wave 9 builds on certified Wave 8 only | Compatibility gate (`wave9-wave8-compatibility-gate.md`); no Wave 8 lane tip used as a source. | Verify base SHA is the common ancestor; verify no Wave 8 lane merged in. |
| TH-D2 | **Breaking a Wave 8 substrate.** A "small" change to a frozen substrate. | no Wave 8 substrate change | Wave 9 consumes read-only; substrate changes need their own lane authority. | Diff the PREP branch against `src/`; expect zero production changes. |
| TH-D3 | **Premature production enablement.** Production execution started before `WAVE8_CERTIFIED=YES`. | the brief's gate | `W9_PRODUCTION_ENABLED = NO` until certified. | Check for any non-`docs/wave9/` change. |
| TH-D4 | **Certification theatre.** PREP declared done without the artifacts. | honest reporting | `wave9-wave8-compatibility-gate.md` §gate conditions; independent audit. | Re-derive each artifact's claims from the repo. |
| TH-D5 | **Third substrate of a duplicated kind.** Wave 9 adds a registry/world model/checkpoint store. | *requirement: no third substrate of a duplicated kind* (checked by `L8-03`/`L8-04`/`L8-05`) | Count each substrate: exactly one canonical instance. | Count registries, world models, checkpoint stores. |
| TH-D6 | **Legacy path widened.** Wave 9 registers into the ungoverned substrate. | S20 | Registration only through the canonical registry + Manager-owned ingress. | Grep for registration into `ToolRegistry`/`pluginManager`/`AIToolRegistry`. |
| TH-D7 | **FG-03 assumed available.** Wave 9 depends on governed mode that does not exist. | honesty about blockers | Governed mode is `BLOCKED`, not assumed. | `Test-Path src/cognition/governed` must be False at base. |

**How to read the third column.** It answers "what does this threat violate or evade",
and it is deliberately heterogeneous - it names whatever catches the threat, which is
sometimes an invariant and sometimes a requirement or a cited rule:

- a member of the canonical invariant vocabulary (15 design + 1 inherited + 7
  operational, enumerated in `wave9-recon.md` §11, traced in `wave9-test-plan.md` §3)
  - e.g. `OBJECTIVE != AUTHORITY`, `TOOL RETURN != REAL-WORLD EFFECT`;
- an entry in *italics* prefixed `requirement:` - a requirement of this design that
  **no invariant names** (identity binding, declared bounds, opaque credential
  references, no third substrate of a duplicated kind). These are stated as
  requirements rather than borrowing an invariant's authority, and they are
  checkable as tests (`L4-24`, `A26`, `A38`, `L5-16`);
- a cited rule or document (`provider doc §3.1 rule 3`, `the brief's gate`), or a
  cross-reference to a sibling row or a test id, where neither an invariant nor a
  requirement fits.

**An earlier revision mixed these under one ambiguous heading, so eight cells read as
invariant names when they were category labels** - `freshness`, `identity binding`,
`ambiguity discipline`, `bounds`, `untrusted input`, `opaque references`,
`consolidation`. Those eight were remapped in round 19 to the invariant that covers
them or, where none does, to an explicit `requirement:` entry. The remaining
cells' shorthand (a cited rule, a sibling row) was already honest under that heading
and is left as written.

---

## 4. Trust boundaries

```
+--------------------------------------------------+
| UNTRUSTED                                        |
|  model output | prompt-injected content          |
|  provider responses | external API data            |
|  plugin/extension code | network transport        |
+--------------------------------------------------+
        | only through bounded, schema-validated,
        | authority-free ingress
        v
+--------------------------------------------------+
| TRUSTED-INPUT-FOR-DECISION (still not authority) |
|  ActionIntent | ObjectiveContract                |
|  AffordanceView | PlanGraph                      |
|  FinancialActionIntent                           |
|  => proposals. Zero execution power.             |
+--------------------------------------------------+
        | evaluated, never obeyed
        v
+--------------------------------------------------+
| AUTHORITY (single, bootstrap-composed)           |
|  Authority Gate -> decision per action           |
+--------------------------------------------------+
        | decision consumed only by
        v
+--------------------------------------------------+
| EXECUTION (single, canonical)                    |
|  CanonicalCapabilityExecution -> Actuator        |
|  -> Verification -> Replay/Durability            |
|  -> Durable Audit -> Experience                  |
+--------------------------------------------------+
```

Three boundary rules:

1. **Nothing from the untrusted layer reaches the authority layer without
   passing the trusted-input layer.** No "trusted bypass".
2. **The trusted-input layer never grants.** Crossing it is necessary, never
   sufficient.
3. **The authority layer is reachable from exactly one composition root.**
   A second root is TH-A3.

---

## 5. Explicit non-threats (things that are not risks here)

Recording these prevents over-engineering:

| Item | Why not a Wave 9 threat |
|---|---|
| GPU/model supply chain | ADR-003 governs; unchanged by Wave 9. |
| Desktop shell isolation | ADR-005 defers the shell. |
| Multi-tenant isolation between users | Single-owner system; the principal model is owner-centric (`ownerTrustComposition.js`). |
| Distributed consensus among nodes | Wave 6's `dexec` scope; unchanged. |
| In-process CommonJS sandboxing limits | Already documented honestly in `src/action/index.js` and `src/action/runtime.js` as a known limitation, not a Wave 9 regression. |

---

## 6. Residual risks PREP cannot close

Stated honestly, because the brief requires PREP to be truthful about what it
cannot claim:

| Residual | Why it remains |
|---|---|
| The legacy ungoverned substrate (S20) still exists | Closing it is Wave 8's recorded structural conclusion; gated. |
| `cryptoBotService` autoExecute still exists | Disabling it is a production-execution change; gated. |
| The `planner: null` slot is still empty | Filling it is bootstrap composition; gated. |
| Wave 8 certification is still not achieved | FG-03 (`src/cognition/governed/**`) absent; not Wave 9's to build. |
| No simulation/paper provider exists for financial testing | `SIMULATION = 0`; step M9 of the financial migration plan. |
| Wave 9 contracts are unratified drafts | PREP delivers drafts; ratification is the owner's. |

---

## 7. PREP self-check

| Question | Answer |
|---|---|
| Does every authority threat have a named control? | Yes - §3.1, eight threats. |
| Does every verification threat map to `TOOL RETURN != REAL-WORLD EFFECT`? | Yes - §3.2, seven threats. |
| Is unbounded autonomy addressed? | Yes - §3.3, seven threats including the boot-time pattern. |
| Are provider threats modelled as untrusted input? | Yes - §3.4, seven threats. |
| Are credentials modelled as references throughout? | Yes - §3.5, five threats. |
| Are dependency/process threats modelled? | Yes - §3.6, seven threats. |
| Are non-threats declared to avoid over-engineering? | Yes - §5. |
| Are PREP's own limits stated? | Yes - §6. |
| Is any control implemented? | No. This is PREP. |

`THREAT_MODEL_COMPLETE = YES` (draft complete; no control implemented).

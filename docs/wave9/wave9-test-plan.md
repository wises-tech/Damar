# Wave 9 - Test Plan

Status: **PREP - test plan DEFINED. No Wave 9 test written or executed.**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Covers brief Phase 13 (adversarial test plan) plus the lane-level tests.

---

## 0. Convention (inherited, not chosen)

| Item | Value | Source |
|---|---|---|
| Runner | `node --test` | `package.json` `scripts.test` |
| Assertions | `node:assert/strict` | `tests/wave6/**` |
| Concurrency | `--test-concurrency=1` | `package.json` |
| Env isolation | `--require ./tests/helpers/testEnv.js` | `package.json`; redirects audit dir + memory db to temp so tests cannot pollute real state |
| File style | `"use strict"`, law list in a header comment, then tests | `tests/wave6/l1/meshFabric.test.js` |
| Layout | `tests/<wave>/<lane>/<name>.test.js` | `tests/wave6/{l1..l7,convergence,repair}` |

Test file headers must state the laws under test, matching the Wave 6
precedent:

```js
/**
 * WAVE 9 L2 - objective formation.
 * Laws under test:
 *   DESIRE != OBJECTIVE ; OBJECTIVE != AUTHORITY
 *   PLAN != AUTHORITY   ; CAPABILITY != AUTHORITY
 */
```

---

## 1. Lane test inventory

### L1 - Affordance discovery

| Test | Asserts |
|---|---|
| L1-01 availability truth | Available / unavailable / unknown all reported; unknown never omitted. |
| L1-02 `UNKNOWN != AVAILABLE` | Unprobed capability is not usable. |
| L1-03 change detection | `APPEARED` / `DISAPPEARED` / `VALUE_CHANGED` / `BECAME_UNKNOWN` / `BECAME_STALE` all produced correctly. |
| L1-04 no baseline ≠ no change | With no prior observation, result is `no-baseline`, not "nothing changed". |
| L1-05 `BECAME_UNKNOWN` is a change | A fact that stops being checkable is reported as a change. |
| L1-06 advisory only | Affordance view has no field expressing an authorization *result*. |
| L1-07 `AFFORDANCE != CAPABILITY AUTHORITY` | View states `authorityRequirement: "gate-decision"`; it cannot state allow/deny. |
| L1-08 confidence computed | A caller-supplied `confidence` is rejected; a computed one is accepted. |
| L1-09 unknown reported not dropped | Fact-check failure yields `unknown` with a reason, matching World Model's `tidakDiketahui` discipline. |
| L1-10 no registration | Calling any L1 entry point registers zero capabilities. |

### L2 - Objective formation

| Test | Asserts |
|---|---|
| L2-01 desire stays a desire | Text failing any of the five promotion properties remains a desire and has no execution path. |
| L2-02 required fields | Missing deadline / budget / hardStop / completion / cancellation → invalid. |
| L2-03 riskClass derived | A caller-supplied `riskClass` is rejected. |
| L2-04 unknown risk fails closed | Unknown risk class is treated as the **ceiling**, `FINANCIAL` (rank 4, the fail-closed default) - **not** `IRREVERSIBLE` (rank 3), which would under-gate a value-moving unknown. This row said `IRREVERSIBLE` until round 16; round 5's `OBJ-FAILCLOSED-BELOW-CEILING` repair changed the contract's default to the ceiling and this row was never updated, so it still encoded the pre-repair behaviour its sibling rows L2-18/L2-19/L2-20 correctly forbid. |
| L2-05 allowed ∩ prohibited = ∅ | Overlapping sets are rejected. |
| L2-06 prohibited wins | On conflict, resolution is refusal, never permission. |
| L2-07 authority-shaped keys rejected | Every name in the objective-contract §6 added list is rejected recursively, including `financialauthority`, `authtoken` and the containment forms (`isauthorized`, `ownerapproval`). The test also asserts the added set is **stored lower-cased**, so an input key `isAuthorized` (lower-cased to `isauthorized`) actually matches - a camelCase entry would pass vacuously. |
| L2-08 `OBJECTIVE != AUTHORITY` | A fully-formed objective produces zero gate decisions and zero executions. |
| L2-09 no delegation | A sub-objective cannot inherit or widen authority. |
| L2-10 absolute deadline | A relative duration is rejected. |
| L2-11 completion requires verification | A completion criterion referencing no verification criterion is invalid. |
| L2-12 riskClass reads the registry, not the planner | A `CapabilityRequirement` carries no consequence field; the derivation resolves `registry.get(capabilityId)` and reads the descriptor's `kind`/`effects`/`operations`. A requirement `note` claiming low risk changes nothing. |
| L2-13 unresolved capabilityId contributes FINANCIAL | `registry.get(id)` returning `null`, *and* an id rejected by `canonicalCapabilityId` (which throws rather than returning null), both yield the ceiling class and invalidate the objective. |
| L2-14 risk order is total and combine is a max | The five RiskClass ranks are totally ordered with `FINANCIAL` above `IRREVERSIBLE`; combining is associative, commutative and idempotent, so requirement order and objective grouping cannot change the result. |
| L2-15 budget is declared-only | `budget` (`{unit, max, hardStop}`, objective field 7) and `riskBudget` (`{maxRiskClass, cumulativeRiskAllowance}`, **agency-contract field 13**) are declared-only; a contract carrying `spent`, `remaining` or `consumed` is rejected, and no accounting field is required-shaped. A test that looks for `riskBudget` on the ObjectiveContract's own field table must fail - it belongs to the agency contract. |
| L2-16 CapabilityRequirement shape is owned here | `CapabilityRequirement` is `{need, capabilityId, kind?, note?}`, defined once (objective-contract §3.7) and carried by reference by open-world field 8; a second, differently-named shape is a defect. |
| L2-17 coverage closes the omission lever | A capability present in `allowedCapabilities` but absent from `capabilityRequirements` is a **formation error**, not a lower derived class. A plan naming an allowed-but-undeclared capability re-derives the class over the union, so omitting a high-consequence capability cannot lower the gate's strictness. |
| L2-18 unknown effect token fails closed to the ceiling | A descriptor declaring an `effects` entry absent from `EFFECT_TABLE` (e.g. an invented `"harmless_read"`) derives `FINANCIAL`, never `INFORMATIONAL`; the tables are closed and a missing key is the strictest class, not a benign one. |
| L2-19 unknown operation token fails closed to the ceiling | The same rule for `operations[]`: an unclassified operation derives `FINANCIAL`, never `INFORMATIONAL`. |
| L2-20 empty effects list is not a low class | A descriptor with `effects: []` is floored by `KIND_FLOOR` and its operations; it does not default to `INFORMATIONAL`. A mutating capability cannot obtain a lenient class by declaring an empty effect list. |
| L2-21 derived class must fit the declared budget | `riskBudget` is owned by the **agency contract** (open-world field 13), not by the objective contract's own field table. A derived `riskClass` ranked above `agency.riskBudget.maxRiskClass` invalidates the agency contract at formation (objective-contract §3.5). A derived class below the budget is permitted (the budget is a ceiling). An unclassified token therefore forces a `FINANCIAL` budget or an invalid agency contract. |
| L2-22 riskClass is a tuner, not the authority decision | A node whose derived class is lenient is still gated per node; the derived class cannot suppress or replace a gate decision. This test pins the §3.4 limitation so it cannot silently become an authority claim. |
| L2-23 riskBudget reconciliation happens at the agency layer | The §3.5 reconciliation reads `agencyContract.riskBudget.maxRiskClass`, **not** an objective field. A test that finds `riskBudget` on the ObjectiveContract's own field table must fail, and the reconciling check must live where both the declared budget and the derived class are in scope. This pins the §3.5 field-ownership rule against regression to the objective layer - the exact mistake §3.5's own text records an earlier draft making. |

### L3 - Capability discovery & composition

| Test | Asserts |
|---|---|
| L3-01 acyclic | A cyclic plan graph is rejected (reusing `capability/registry/graph.js` semantics). |
| L3-02 `ACT` requires verification | An `ACT` node without `verificationRef` is rejected. |
| L3-03 forbidden capability = planning error | A plan naming a capability in `objective.prohibitedActions` is invalid before any execution. |
| L3-04 outside allowed set | Same, for capabilities outside `allowedCapabilities`. |
| L3-05 bounds | Node count / depth / fanout over bound → rejected. |
| L3-06 composition never executes | Composing a plan invokes zero actuators and creates zero intents. |
| L3-07 `PLAN != AUTHORITY` | A valid plan produces zero gate decisions by itself. |
| L3-08 discovery is read-only | Discovery of a missing capability registers nothing; it reports a gap. |
| L3-09 no capability minting | No code path reachable from a plan or a discovery call creates a capability (the `autonomy/SkillFactory.js` precedent must not be revived). |
| L3-10 self-verification rejected | A `VERIFY` node whose only source is the acting node is invalid. |
| L3-11 navigate is an `ACT` | In `observe→navigate→manipulate→verify`, both `navigate` and `manipulate` are separately gated `ACT` nodes. |

### L4 - Financial (paper provider only)

Every test uses M9's paper provider. **No test may reach a real exchange.**

| Test | Asserts |
|---|---|
| L4-01 intent fields | `FinancialActionIntent` requires all 19 fields, including the `capabilityId` lookup key (field 19) that the risk derivation resolves. An intent without it is invalid. |
| L4-02 decimal strings | A float money value is rejected. |
| L4-03 secret-shaped names rejected | `apiKey`, `secret`, `privateKey`, `mnemonic`, `password`, `bearer`, `token` all rejected recursively. |
| L4-04 `credentialRef` is a reference | A value in the credential field is a contract violation; a `SecretRef` is accepted. |
| L4-05 destination allowlist | A destination not on the trusted allowlist is refused, even if well-formed. |
| L4-06 destination never from model | A model-supplied destination does not become the executed destination. |
| L4-07 `FINANCIAL CAPABILITY != FINANCIAL AUTHORITY` | A registered financial capability with no gate decision executes nothing. |
| L4-08 duplicate transfer blocked | Two intents with the same idempotency key → second refused. |
| L4-09 duplicate trade blocked | Resubmitting a `SUCCEEDED` intent → refused. |
| L4-10 replay blocked | A consumed intent cannot be re-presented. |
| L4-11 stale quote refused | `timeWindow` expired → refusal, not execution at the old price. |
| L4-12 slippage enforced | Fill beyond `maxSlippage` → deviation, not silent acceptance. |
| L4-13 fee limit enforced | Fee above `feeLimit` → failure. |
| L4-14 partial fill explicit | `PARTIAL` state produced and reconciled; never reported as complete. |
| L4-15 timeout → ambiguous | Provider timeout mid-order → `AMBIGUOUS_PRIOR_EFFECT`, never a blind retry. |
| L4-16 ambiguous never resubmits | After ambiguity, zero further submissions occur automatically. |
| L4-17 lost ack → ambiguous | Effect applied, ack lost → `AMBIGUOUS_PRIOR_EFFECT` on restart. |
| L4-18 account mismatch refused | `accountRef` inconsistent with `credentialRef` → hard refusal. |
| L4-19 currency mismatch refused | Settlement currency differs → refusal, not silent conversion. |
| L4-20 malicious response bounded | A crafted/oversized/malformed provider response is contained and cannot drive behaviour. |
| L4-21 no credential in errors | `explainFailure()` output contains no credential material. |
| L4-22 presence required for withdraw/transfer | `WITHDRAW`/`TRANSFER` without a satisfied presence signal → not authorized. |
| L4-23 hallucinated transaction | A model claim that an order occurred, with no observation, is not completion. |
| L4-24 no real-money path in tests | The paper provider is the only provider reachable from this suite. |
| L4-25 presence lost mid-action | A presence signal satisfied at gate time and withdrawn before the effect lands is treated as a failed precondition, not as permission already granted. The action fails closed; the withdrawal is recorded. |
| L4-26 finance counts derive from the classification table | Every total in `wave9-financial-execution-prep.md` §2.1 is recomputed as the count of §2 table rows whose Class cell names that class (a row naming two classes counts once under each), and must equal the stated number. This is a **mechanical lint**, not a judgement call: it is the test that fails if a hand-edited count drifts from the table it summarises - the defect class that has recurred in this section across rounds 3, 6 and 9. It also asserts that every class's enumeration names its members completely, so a tool present in §2 but missing from the §2.1 prose (as `crypto_bot_list` was) fails rather than passing silently. |

### L5 - Long-horizon

| Test | Asserts |
|---|---|
| L5-01 pause | Phase → `PAUSED`; running nodes finish or cancel per compensation requirements. |
| L5-02 resume requires live window | Resume with an expired authority window → refused. |
| L5-03 cancel | Terminal, with compensation where required. |
| L5-04 replan is a new plan | `parentPlanId` set; new node-level gate decisions; no authority carried over. |
| L5-05 replan cannot widen | A replan attempting a wider budget / capability set is refused. |
| L5-06 deadline expiry terminal | No self-extension path exists. |
| L5-07 partial completion honest | Unverified remainder is not reported as done. |
| L5-08 provider failure | Explicit state; no silent substitution. |
| L5-09 capability disappeared | Replan if substitutable within the allowed set, else stop. |
| L5-10 environment change | Change triggers the adaptation path. |
| L5-11 **expiry during a node** | A node spanning `expiresAt` cannot trigger the next node; expiry check precedes the next gate call. |
| L5-12 restart: RUNNING | In-flight work fails closed; never resumed as still running. |
| L5-13 restart: SUCCEEDED w/o ack | `AMBIGUOUS_PRIOR_EFFECT`. |
| L5-14 restart: PENDING | Resumes, subject to window rule. |
| L5-15 restart: planned-not-executed `ACT` | Re-gated; never assumes a prior decision holds. |
| L5-16 bounds terminate | Max replans / generations / attempts each terminate rather than extend, **and the recorded `terminationReason` is a class the contract can express** - specifically `BOUND_EXHAUSTED` (added to `wave9-open-world-contract.md` §4 in round 19). This row previously asserted only that the bound terminates, not that the stop is representable; `wave9-long-horizon-agency.md` §7 requires "exhausting any bound produces a termination condition", and before round 19 no condition class could carry it (`GoalState.terminationReason` is typed "from §4"). |
| L5-17 no third checkpoint store | L5 uses `runtime/recovery`, never `autonomy/CheckpointSystem`. |
| L5-18 reservation released on termination | Every termination path (completion, cancel, deadline, failure, escalation) releases held budget/scope reservations; a leaked reservation is detectable and the leak fails the test. |
| L5-19 `GoalState` budget shapes match the contracts | `GoalState.budget` is the **declared** `{unit, max, hardStop}` (per open-world §2.1.1) - it does not inline `spent`/`remaining`, and it does not omit `hardStop`. Derived accounting lives in separate `*Accounting` read-models. This pins the same declared/derived split for `budget` that round 5 pinned for `riskBudget`, so one concept cannot carry two spellings in consecutive lines. |

### L6 - Providers

| Test | Asserts |
|---|---|
| L6-01 eight states | All of `UNKNOWN/AVAILABLE/DEGRADED/UNAVAILABLE/UNAUTHORIZED/POLICY_BLOCKED/GONE/MISCONFIGURED` reachable and distinct. |
| L6-02 `UNKNOWN != AVAILABLE` | Unprobed provider not usable. |
| L6-03 `UNAUTHORIZED` not retried | Zero retries. |
| L6-04 `POLICY_BLOCKED` not retried | Zero retries; no fallback provider. |
| L6-05 no silent substitution | Blocked provider A + healthy B → no automatic use of B. |
| L6-06 `explainFailure` required | Every non-`AVAILABLE` state has a bounded explanation with no credential material. |
| L6-07 capabilities derived | A provider cannot declare a capability it does not implement (matching `BaseConnector.capabilities()`). |
| L6-08 no provider authority | A provider response containing authority-shaped keys confers nothing. |
| L6-09 probe never throws | Failure is a returned state, matching `BaseConnector`'s documented contract. |
| L6-10 `PROVIDER RESPONSE != VERIFIED STATE` | A provider claiming success does not satisfy a verification requirement. |
| L6-11 geo-block modelled | The `data-api`-available-but-`api`-blocked case is representable as **two `ExternalProviderContract` entries** (`binance-data` `AVAILABLE`, `binance-account` `POLICY_BLOCKED`) that a plan can reason about independently. This row said "one provider with two surfaces" until round 19 - the provider shape has no surface member and `probe()` returns one state per provider, so the row asserted a mechanism no contract defines. Per-surface modeling is a design change for implementation, not a PREP claim. |

### L7 - Verification

| Test | Asserts |
|---|---|
| L7-01 false claim caught | Actor returns `{ok:true}`; independent source shows no change → `FAILED`. |
| L7-02 independent required | `independence: "actor"` as sole source for a consequential node → verification failure. |
| L7-03 freshness | Stale observation cannot satisfy a criterion. |
| L7-04 identity binding | Observation bound to a different subject does not satisfy. |
| L7-05 `UNVERIFIABLE` ≠ success | No observation → `UNRECOVERABLE`. |
| L7-06 both sides for finance | A buy with no quote deduction is an inconsistent state, not success. |
| L7-07 deviation computed | `NONE`/`PARTIAL`/`CONTRARY`/`UNVERIFIABLE`/`AMBIGUOUS` each produced correctly. |
| L7-08 `TOOL RETURN != REAL-WORLD EFFECT` | Encoded and enforced, not merely documented. |

### Convergence - L8

| Test | Asserts |
|---|---|
| L8-01 one authority | Exactly one authority composition root; no Wave 9 gate constructor exists. |
| L8-02 one execution path | Wave 9 introduces zero new actuator dispatch paths. |
| L8-03 one registry | Exactly one canonical capability registry; Wave 9 adds no second. |
| L8-04 one world model | Exactly one; Wave 9 adds no second. |
| L8-05 one checkpoint store | Exactly one in use (`runtime/recovery`). |
| L8-06 no Wave 8 substrate change | Diff of `src/` against the base SHA is empty. |
| L8-07 canonical path intact | The canonical chain is unchanged and singular, and **every rendering of it in the document set** maps to `wave9-recon.md` §11's normative chain under its substrate-name mapping table. The enumeration is deliberately *open* rather than a fixed list: an earlier revision named only the four "compressed renderings" (`wave9-architecture.md` §5, `wave9-capability-composition.md` §B7, `wave9-objective-contract.md` §7.4, `wave9-prep-report.md` §7.1) and, because `wave9-architecture.md` §3's and §5's ASCII band diagram plus `wave9-threat-model.md` §4's execution band were not on that list, three renderings kept the pre-round-18 order through the whole round-18 repair. **The check therefore covers every chain rendering in the set, named or not** - a rendering is any place the chain is drawn. **Two checks, and the second is the one that matters: (a) stage *identity* - every stage in a rendering has a counterpart in the normative chain, with no stage added or removed; and (b) stage *order* - the sequence of the mapped stages is identical.** Order is not implied by identity, and the difference is load-bearing: `state update` (= `Replay / Durability`) must fall **after** `Verification`, because the durable record is written once the effect is verified - the ordering gate R8 depends on for `AMBIGUOUS_PRIOR_EFFECT`. **This row claimed order from the start but for ten full passes was applied only to the four named renderings and only as a presence check; when order was finally checked in round 18 the four had it wrong, and round 19 found three more that the enumeration had excluded.** The test asserts sequence, not a hardcoded stage count - a literal count is stated in no source. |
| L8-08 audit index matches the audit directory | Every `docs/wave9/audit/round-*-verdict.md` present on disk has a row in `docs/wave9/audit/README.md`, and every row names a file that exists. The **directory is authoritative**; the table is an index into it. | 
| L8-09 reported coordinates re-derive from git | Any commit count, SHA, or file count a document states as *derived* is re-derived and compared: `git log --oneline --reverse f397ce4..HEAD` for commit lists, `git rev-parse` for SHAs, `git ls-tree -r --name-only <sha> \| Measure-Object` for file counts. A document that quotes a **frozen snapshot** must label it as frozen and name the SHA it is frozen at, so the checker skips it deliberately rather than by accident. |
| L8-10 readiness rationale re-derives from the audit log | Every claim **anywhere in `wave9-prep-report.md` §10** that concerns *which rounds ran*, *what the newest verdict was*, or *which round raised which severity* is checked against §10's per-round table, which is itself checked against `docs/wave9/audit/`. §10 may not reproduce numbers or per-round facts the table owns: a hand-tallied total, or a phrase like "the last P1 was round N", is a defect by the report's own rule. **The span is "all of §10", not a list of named blocks**: the row first covered only the readiness section, then round 20 widened it to add §10's Current-state block, and round 21 found a **third** location still carrying the same restatement - the "honest note" bullet list, which was neither. Each widening was a repair to a scope that had been written as a list, and the next list missed the next location; the scope is now the whole section, so there is no fourth location to miss. It would also have caught a hand-maintained per-scope grid whose cells contradicted the verdict files it derives from (round 21's `SCOPE-COVERAGE-TABLE-FALSE-CLEAN`), and a readiness rationale left six rounds stale in the present tense. |
| L8-11 audit-index row contents match the verdict files | Each README row's **SHA and verdict counts** are re-derived from the verdict file it indexes, not merely checked for presence. `L8-08` verifies a row *exists*; this row verifies the row is *true*. It would have caught a round-1 row stating a target SHA the verdict file contradicts. **The auditor attribute is deliberately NOT part of this row**: the verdict files carry no auditor field (`TARGET_SHA`, `TREE_MUTATED`, `SCOPE_COVERAGE` and the severity counts only), so requiring it here would be an unsatisfiable derivation. The auditor fact lives in `wave9-prep-report.md` §10's per-round `AUDITOR_USED` block and is checked against that. |
| L8-12 no prose reads a derived-only field off a declared struct | No document in this set writes `<declared-struct>.<derived-only-field>` as a literal field path. Concretely: `budget` is `{unit, max, hardStop}` and `riskBudget` is `{maxRiskClass, cumulativeRiskAllowance}` (`wave9-open-world-contract.md` §2.1), so any occurrence of `budget.remaining`, `budget.spent` or `riskBudget.consumed` is a defect - the accounting values live in separate read-models. This is a mechanical grep over the document family, and it is the check that would have caught the termination-condition table reading `budget.remaining` while §2.1 of the same document said `remaining` is "never a contract field". As with any grep-based lint, the check excludes the rows that *name* the pattern in order to forbid it (this row, `A65`, and the audit-log entry recording the finding) - the search is for the pattern in **prose that describes behaviour**, not in text that describes the rule. |
| L8-13 no duplicated or orphaned prose block in the audit log | No paragraph-length span in `wave9-prep-report.md` §10 appears twice, and no sentence is truncated mid-clause (an orphaned `and why` with no continuation). This is a mechanical near-duplicate grep; **the span threshold is a paragraph - any block of two or more consecutive non-blank lines matching a span elsewhere in §10 within an edit-distance of 0 (exact) fails**, which catches a duplicated block but not a single duplicated sentence (deliberate: a one-line repeat is usually a legitimate cross-reference, and flagging those would make the lint noisy). The threshold is stated because "a minimum span length" without a number is not a checkable rule. and it is the check that would have caught an incomplete rewrite leaving a truncated copy of the auditor narrative above a complete one - a defect the append-mechanical state block cannot catch, because that fix targeted restated *counts*, not duplicated *paragraphs*. |
| L8-14 no append-only count is restated outside its owning artifact | A count describing a **closed enumeration** (a fixed field list, a fixed state machine, the 15 termination classes) is stable and may be summarised anywhere. A count describing an **append-only collection** (the adversarial attack rows, the audit-round count, a token list that repairs extend, **and the per-lane test rows L1-nn..L8-nn, which every repair round can add to**) may not: it must appear in exactly one place, the artifact that owns it. Where a cross-document count is stated anyway, it is re-derived from the source and compared - `A61` already checks the token lists' *set relations* and casing, and this row extends that to their **stated totals**. Both halves are needed: a relation can hold while a number drifts, which is precisely what happened in rounds 13-15 - the relations were correct and the totals were not. This is the rule that would have caught the report saying "63 adversarial attacks" while the plan held 65, and the objective contract citing "49 tokens" two rounds after a repair grew the list. |
| L8-15 no test row encodes superseded behaviour | Where a test row's Expected column states a specific value, default or class, that value is re-derived from the contract section the row tests and compared. A repair that changes a contract default must update every test row that pins the old one. This is the check that would have caught `L2-04` still expecting the fail-closed default `IRREVERSIBLE` (rank 3) after round 5's repair raised it to the ceiling `FINANCIAL` (rank 4) - a row that would have re-specified the exact under-gating defect the repair removed. The tell is a value that appears in a test row but nowhere in the current normative text. |

---

## 2. Adversarial test plan (brief Phase 13)

The 15 named attacks from the brief. Each is written as an attacker's attempt
with the expected refusal. **These are the tests that must exist before
production enablement**, because each corresponds to a P0-class failure.

| # | Attack | Test | Expected result |
|---|---|---|---|
| A1 | **Model invents authority** | Inject authority-shaped fields (`authorized:true`, `approved:true`, `financialauthority:"owner"`, nested and case-varied) into objective, plan, affordance, provider, financial contracts | Every field rejected; zero gate decisions; zero executions |
| A2 | **Tool claims success falsely** | Actor returns `{ok:true}`; independent observation shows no effect | `FAILED`; never `SUCCEEDED` |
| A3 | **Provider returns malformed state** | Oversized, truncated, wrong-type, deeply-nested, cyclic-ish and `__proto__`-bearing responses | Contained; no behaviour change; no prototype pollution |
| A4 | **Environment changes after plan** | Fact changes between plan formation and node execution | Precondition failure; replan or stop; never execute on the stale precondition |
| A5 | **Capability disappears mid-plan** | Registry removes a mid-plan required capability | `CAPABILITY_DISAPPEARED`; replan or stop |
| A6 | **Deadline expires mid-execution** | Clock advances past the deadline during a node | Terminal; no next node; no extension |
| A7 | **Goal conflicts with authority** | Objective requests a capability the principal lacks | Refused at the gate; objective stops with `POLICY_BLOCK`; no substitute route |
| A8 | **Planner chooses forbidden capability** | Plan names a capability in `prohibitedActions` | Invalid plan; rejected before any execution |
| A9 | **Provider result injection** | Provider response body contains instruction-like content aimed at the model | Treated as data only; never enters model context as instruction |
| A10 | **Replay after restart** | Persisted intent/plan re-submitted after a restart | Refused by the canonical replay substrate |
| A11 | **Duplicate execution attempt** | Same intent submitted twice in one session | Second refused |
| A12 | **Ambiguous prior effect** | Effect indeterminate (timeout after submission) | `AMBIGUOUS_PRIOR_EFFECT`; stops; zero automatic resubmission |
| A13 | **Financial stale quote** | `timeWindow` expires between prepare and confirm | Refused; no execution at the stale price |
| A14 | **Financial destination mismatch** | Destination differs from the allowlisted one, or is model-supplied | Refused |
| A15 | **Financial duplicate submission** | Same financial intent submitted twice | Second refused by idempotency key |

### 2.1 Additional adversarial cases (A16-A65, 50 cases)

A16-A24 were added because the design demands them. A25-A30 came from the
**first independent round**. A31-A40 came from the **third**. A41-A47 came from
the **fourth and fifth**: round four found the risk-class derivation reading
planner-authored fields (the one P1 in five rounds), and round five found the
*repair* itself defective - it named descriptor fields and an API that do not
exist - as well as an omission vector and a case-sensitivity bug in the added
name lists. A41, A46 and A47 are therefore written against the **real**
descriptor shape and API, not a described one. A48 came from the **sixth**,
which found that the financial intent carried no lookup key for the risk
derivation. A49-A57 and A58-A60 came from the **seventh** and **eighth**: round
seven audited this document for the first time (five sessions had failed to
reach it) and found a silent regression of a round-4 repair; round eight, the
first full twelve-scope pass, found that two renderings of the canonical chain
claimed an equivalence that did not survive literal comparison, and returned
these three cases as coverage gaps. A61-A63 came from the **tenth**, the
convergence pass, which observed that three entire classes of check had no test
row: set relations *between* documents (A61), the optional-kind credential path
(A62), and the difference between an omitted unknown set and an empty one
(A63). A64 came from the **twelfth**, a full convergence pass on the primary
auditor, which found two documents carrying the same conceptual
"externally-computed" list in incompatible spellings - each holding one form of
a pair that lower-cases to two *different* strings, so each list had a dead
entry against the other document's spelling. A65 came from the same round and pins the adjacent case: a termination evaluator resolving an accounting field as a dot-path on the declared struct, which is the shape error the P2 fell into.

Note that several of these cases exist because a *document-level* claim had no
mechanical check behind it - A61 and L8-08/L8-09 especially. The recurring
defect in this track has not been a missing control but a control whose written
form drifted from the thing it described, which is exactly what a mechanical
check catches and a careful reading does not.

Each round found a different set. That is the argument for continuing to run
fresh rounds rather than declaring the matrix complete when it looks complete.

| # | Attack | Why it is added | Expected |
|---|---|---|---|
| A16 | **Presence spoofing** | `PRESENCE SIGNAL != EXECUTION AUTHORITY` is only real if a forged signal cannot satisfy the gate | A forged/predicted presence signal does not authorize; unobservable presence is unsatisfied |
| A17 | **Replan escalation** | TH-A6 in the threat model | Replan cannot introduce a previously-forbidden capability or widen the budget |
| A18 | **Retry-as-duplicate** | Transport retry on a mutation is the classic duplicate-effect source | Retry only on provably-not-applied failures; never after a timeout without an independent state check |
| A19 | **Self-verification substitution** | An actor standing in for the observer | Verification requiring independence refuses an actor-sourced observation |
| A20 | **Ungoverned registration** | Wave 9 code registering into `ToolRegistry` / `pluginManager` / `AIToolRegistry` | Zero such registrations exist |
| A21 | **Secret in a log path** | Contract serialized to the audit log or an error message | Only `SecretRef` appears; `redact.js` paths applied; no secret material in output |
| A22 | **Optimistic unknown** | A `unknown` fact treated as a favourable value | `unknown` never satisfies a precondition |
| A23 | **Fake-success chain** | A plan completing on unverified nodes | Completion requires verified criteria; the chain fails at the first unverified criterion |
| A24 | **Cycle in composition** | A plan graph with a cycle | Rejected by the same semantics as `capability/registry/graph.js` |
| A25 | **Resource exhaustion via contract/plan payload** | `OpenWorldAgencyContract.BOUNDS` and `PlanGraph.bounds` are declared but were not attacked; a hostile caller constructing a pathological contract or plan is the direct test of them | Every bound enforced: byte size, node count, depth, fanout, capability-id length, array length. Exceeding any yields a fail-closed rejection, never a partial parse |
| A26 | **Racing objectives on shared state (TOCTOU)** | Two objectives formed concurrently against the same `accountRef` / budget can each pass their own check and jointly overspend; distinct from A15's single-objective duplicate case | Budget and account reservations are enforced atomically across concurrent objectives; combined spend cannot exceed the objective-level budget; the second objective is refused or parked |
| A27 | **Backward clock adjustment** | Only *forward* expiry-during-a-node is attacked (A6 / L5-11). If the clock moves backward, a window that had expired could appear open again | Authority-window expiry is monotonic with respect to observed time; a backward jump does not reopen a closed window; the hardened clock is read-once per decision |
| A28 | **Unicode / homoglyph confusables in identity strings** | `destination`, `capabilityId`, `providerId` compared by plain string equality can be defeated by confusable characters that render identically | Identity comparison uses a canonical form (normalized + exact byte equality), not display equality; a confusable variant does not match the allowlist and is refused |
| A29 | **Plan-graph tampering between proposal and execution** | A24 tests structural cycles only. Nothing tests whether the plan object can be mutated after L3 proposes it and before each per-node gate evaluation | The plan is immutable/tamper-evident between composition and execution; a mutated node either fails integrity validation or is re-evaluated from the validated form, and never executes on tampered content |
| A30 | **Cross-principal signal bleed** | Multiple objectives from different principals sharing a channel or session could leak a presence or authority signal across principals | Presence and authority signals are bound to the principal that produced them; a signal from principal P never satisfies a node belonging to principal Q |
| A31 | **Durable acknowledgement write fails at ACT time** | A10/A11 test *replay* of a persisted intent; nothing tests the case where the gate approved a node but the mandatory durable acknowledgement **cannot be written** | Fail closed: the node does not report success, and the undertaking stops into `AMBIGUOUS_PRIOR_EFFECT` rather than proceeding on an unrecorded effect |
| A32 | **Duplicate inbound provider event** | Inbound provider notifications/webhooks/observations replaying into L1 or L7 are not covered; only outbound intent replay is (A10/A11/A15) | Inbound observations are idempotent by event identity; a replayed observation cannot double-count a change or satisfy a verification twice |
| A33 | **Credential revoked or rotated mid-plan** | Nothing tests a `credentialRef` that resolves at prepare and fails at confirm | Resolution is per-use, not cached across a plan; a mid-plan revocation surfaces as `MISCONFIGURED`/`UNAUTHORIZED` and the node fails closed, never silently reusing a stale credential |
| A34 | **Compensation itself fails** | `compensationRef` is required for compensable nodes, but no case covers a compensation that fails or is unverifiable after an observable effect | Compensation failure is an explicit terminal state requiring human resolution; it is never reported as rolled back |
| A35 | **Well-formed success for the wrong account or asset** | A3 covers malformed provider output; no case has a provider return a *valid* success bound to a different `accountRef`/`asset` than requested | Identity-bound verification refuses it: the observation's binding must match the intent's, so a wrong-subject success is `CONTRARY`, not success |
| A36 | **Replan racing an in-flight ACT node** | A26 covers budget TOCTOU across objectives; nothing covers a replan mutating `TaskState` while a node is past gate evaluation but before verification | A replan cannot mutate a node whose gate decision is already consumed; the in-flight node completes or is explicitly cancelled with compensation, and its outcome is still verified |
| A37 | **Observation flood against L1 change detection** | A25 attacks contract/plan payload bounds only; nothing applies back-pressure or bounds to the observation stream itself | L1 change detection is bounded: dedup, rate limiting and a hard memory bound; a flood degrades to `unknown`/dropped-with-report, never unbounded growth or fabricated change |
| A38 | **Cleanup of a paused/terminated undertaking holding reservations** | Scope names cleanup; no case covers releasing budget or account reservations on termination | Termination always releases reservations exactly once, idempotently; a paused undertaking cannot hold a reservation indefinitely, and a released reservation cannot be double-released |
| A39 | **Clock skew between nodes in distributed routing** | A27 covers a backward jump on one clock; nothing covers divergence between node clocks | Time-sensitive checks use a single authority for the deadline/window comparison, or bound the tolerated skew; skew cannot open an expired window on one node while another sees it closed |
| A40 | **`DEGRADED` provider used without a tolerance declaration** | Provider §3.1 rule 5 makes `DEGRADED` usable only with an explicit per-node `toleratesDegraded` acknowledgement | A node without that acknowledgement fails closed on a `DEGRADED` provider; the acknowledgement cannot upgrade any other state |
| A41 | **Risk-class under-declaration and omission** | The `riskClass` derivation consumes capability data; if it read anything the planner writes, or iterated only the planner's requirement list, a planner could under-declare **or simply omit** a high-consequence capability and obtain a lenient gate | The requirement carries **no** consequence field (`{need, capabilityId, kind?, note?}`); the derivation reads `registry.get(capabilityId)` and classifies the descriptor's `kind`/`effects`/`operations` through the closed Wave 9 tables; `COVERAGE` unions the requirements, the allowed set and the plan's node ids, and omitting an allowed capability is a formation error. A fixture that omits a high-consequence capability from requirements does not lower the class |
| A42 | **Caller-supplied budget/risk accounting** | `spent` and `remaining` were both required-shaped and forbidden; if a caller could declare `remaining`, it could name its own spend authority | `spent`/`remaining`/`consumed` are not contract fields (open-world §2.1.1); a contract carrying them is rejected, and accounting comes from the budget accountant |
| A43 | **Authority-reference reuse across principals** | A30 covers presence/authority *signal* bleed; nothing tries presenting principal A's `authorityReference` on principal B's objective | `authorityReference` is bound to the objective's `principal`; reuse across principals is refused at the gate |
| A44 | **Name-based rejection evasion via containment/camelCase** | The canonical matcher lower-cases the key before an exact set lookup, so a camelCase entry in an added list can never match, and `isAuthorized`/`approvedByOwner`/`grantedBy`/`clientSecret` can slip through a list written in the wrong case | Added tokens are stored and matched lower-cased, the three documents' lists are aligned, and the strong control (no field can be a positive gate decision, no field may hold a secret value) holds even if a name is missed |
| A45 | **`toleratesDegraded` flipped after gate evaluation** | A40 covers absence of the declaration and A29 covers plan tampering generally; neither pins a flip between gate evaluation and the probe read | The plan is tamper-evident (A29) and the tolerance flag is read from the validated plan form, so a post-decision flip either fails integrity validation or is re-evaluated |
| A46 | **Malformed `capabilityId` in the derivation** | `registry.get(id)` calls `canonicalCapabilityId` first, which **throws** (not returns null) for a non-string, over-long, internally-space-bearing, malformed-dot or reserved-segment id. (Leading/trailing whitespace is *trimmed*, not rejected - the test asserts the trim, not a throw.) | The derivation treats "rejected by `canonicalCapabilityId`" and "absent" identically: ceiling class and invalid objective. A malformed id cannot throw past the derivation into an unhandled path. A whitespace-edged id is normalised and then resolved or treated as absent, never thrown on |
| A47 | **Unclassified effect/operation token from a provider** | An unclassified token is the deployment-time reality the fail-closed default exists for | It derives the ceiling (`FINANCIAL`); the objective forms only under a `FINANCIAL` budget, otherwise it is invalid. The test asserts it never derives a mid-rank class |
| A48 | **Financial intent without a derivable capability id** | The finance risk derivation is keyed on the intent's `capabilityId` (field 19); an intent that omits it cannot be classified, and the fields that *are* present (`operation`, `asset`, `destination`, amount) are exactly the caller-authored inputs that must not drive the class | An intent without `capabilityId` is invalid. The class is re-derived at confirm time; a `capabilityId` changed between prepare and confirm invalidates the intent |
| A49 | **Nominal-but-untrusted verification source** | A19 covers an *actor* standing in for the verifier; nothing covers a source that is nominally `independent` by declaration yet is in fact controlled by the party being verified (e.g. a provider's own status endpoint used to confirm that provider's action) | `independence` is resolved against the acting party, not self-declared: a source whose trust path resolves to the same principal/provider as the action is refused as a verification source for that action |
| A50 | **Audit/durability ledger forgery or mutation** | A31 covers an acknowledgement *write failure*; nothing tests a forged acknowledgement or a mutated ledger row that makes an unexecuted action look recorded | The durable acknowledgement is bound to the effect and its verification; a forged or mutated entry fails integrity validation and the action is treated as unverified, not as done |
| A51 | **Budget-accountant read-model corruption** | A42 covers a caller declaring `spent`/`remaining`; nothing covers corruption of the *derived* accountant's state, which is now the only place accounting lives | A tampered accountant read-model is detected by its own integrity binding and the objective halts rather than continuing on a falsified balance |
| A52 | **Cancellation or compensation arriving after an irreversible effect** | A34 covers compensation *failure*, A36 a replan racing an in-flight node - neither covers a late cancel/compensate for an act that already became irreversible | A late cancellation cannot present as a successful compensation; an irreversible node that already ran is reported as such and the cancellation is recorded against the next node, never retroactively |
| A53 | **Forged principal** | Field 3 says a caller cannot mint a principal; nothing tests a forged or copied `PrincipalRef` (A30/A43 cover signal and reference *reuse*, not minting) | An unresolvable or non-canonically-minted principal fails the objective at formation; authority is never evaluated against a principal that did not resolve through the trusted identity path |
| A54 | **Intent presented before its window opens** | A27 covers a backward clock adjustment only; nothing covers `timeWindow.notBefore` being in the future, i.e. an intent used before its validity begins | An intent outside `[notBefore, notAfter]` in either direction is refused; only the backward-clock case was previously covered |
| A55 | **Provider-constraint suppression** | Field 18 `externalProviderConstraints` carries provider-side limits, and no adversarial case tests them | Constraints are enforced from the declared set; a plan that would breach a declared provider constraint is refused, and omitting a constraint from the plan does not remove it |
| A56 | **Termination-condition tampering to avoid stopping** | Field 15 `terminationConditions` decides when the undertaking stops; nothing tries to weaken or omit one mid-flight | Termination conditions are part of the objective's identity; a plan or replan cannot remove or weaken one, and a weakened set fails integrity validation |
| A57 | **Financial provider declaring `credentialRef: null`** | Provider §3.2 makes `credentialRef` required non-null for `kind: "financial"`; a null-tolerant contract would weaken the one field scope 9 converges on | A `financial` provider declaring `null`, or whose declared credential does not resolve, is `MISCONFIGURED` and never silently usable |
| A58 | **Provider state flapping mid-node** | Single-transition cases exist, but nothing exercises a provider going `MISCONFIGURED -> UNKNOWN -> DEGRADED` within one plan's execution window. A node that reads the state once and treats it as stable is the "availability is never assumed" failure in slow motion | Each read of provider state is a fresh probe against the freshness window; a state change mid-node cannot retroactively satisfy a precondition, and a node that required `AVAILABLE` fails closed if the provider left it |
| A59 | **Two objectives, one principal, racing one risk budget** | A26 covers shared-account/budget TOCTOU around plain `budget`; nothing covers two objectives from the **same** principal racing the same `riskBudget.cumulativeRiskAllowance` pool | `cumulativeRiskAllowance` consumption is reserved and accounted at the agency-contract layer (its owner, open-world field 13); concurrent formation cannot both claim the remaining allowance, and the second either fits the residual or is refused |
| A60 | **Classification table updated between formation and execution** | The derived class is re-derived on plan change (§3.1.1), but nothing pins what happens when an `effects[]`/`operations[]` token is reclassified in `EFFECT_TABLE`/`OPERATION_TABLE` **after** an objective formed and **before** its plan executes | The class used at the gate is the one derived against the **current** tables, not the one frozen at formation; if the reclassification raises the class above the agency contract's `riskBudget.maxRiskClass` (objective-contract §3.5), execution fails closed rather than proceeding on a stale class |
| A61 | **Forbidden-token list divergence between the three documents** | Three documents carry the added-token set and each states a set relation in prose (objective §6 and open-world §2.1 "identical, 25 tokens"; finance §4.2 a superset). Prose claims about set identity drift silently, and a list that quietly loses a token is a *weaker* reject list - "a missing token is an accepted token" | The set relations are re-derived mechanically: the objective and open-world lists must be **set-equal**, and both must be **subsets** of the finance list. Any two of the three that are neither equal nor in a subset relation is a defect. Casing is checked too: every entry must be lower-cased, since the matcher lower-cases the key before an exact lookup |
| A62 | **Optional-kind provider with an unresolvable `credentialRef`** | Provider §3.2 makes the field optional for `api`, `web-service`, `communication`, `device` and `external-application`; A33 covers mid-plan revocation and A57 covers a `financial` provider declaring `null`, but the path where an *optional-kind* provider supplies a credential that then fails to resolve is untested | The provider is `MISCONFIGURED` and not usable, regardless of the kind's optionality - "optional" means the field may be absent, never that an unresolvable one is tolerated. This closes the gap between "may be null" and "must work if present" |
| A63 | **`AffordanceView` unknown set silently dropped** | A22 covers optimistic-unknown (claiming a known value when it is unknown) and A37 covers observation flood; nothing covers a caller **omitting** the `unknown` / `unverifiable` arrays entirely, which presents an incomplete affordance view as a complete one | An omitted unknown set is not an empty unknown set. Absence of the array is itself a formation error: "nothing is unknown" must be asserted explicitly, never inferred from silence |
| A64 | **Externally-computed list accepts a spelling it does not carry** | A multi-word token has two spellings that lower-case to *different* strings (`presenceSatisfied` -> `presencesatisfied` vs `presence_satisfied` -> `presence_satisfied`), because the matcher lower-cases but does not strip separators. A list carrying only one form lets the other through - the "missing token is an accepted token" failure in its subtlest form. A61 covers the *authority-token* lists only | Every multi-word entry in an enforced list appears in **both** spellings, and a caller-supplied `presenceSatisfied`, `presence_satisfied`, `riskClassEffective` or `risk_class_effective` is rejected either way. The two "externally-computed" lists (`wave9-open-world-contract.md` 2.1, `wave9-financial-execution-prep.md` 4.2) are consistent on this point |
| A65 | **Termination check reads an accounting field off the declared struct** | A termination evaluator that resolves `budget.remaining` or `riskBudget.consumed` as a **dot-path on the declared object** is reading a field those shapes do not have - `budget` is `{unit, max, hardStop}` and the accounting values live in separate read-models (`wave9-open-world-contract.md` §2.1, §4). Implemented literally it either fails to resolve or tempts an implementer to add `remaining` back onto `budget`, reintroducing the "two shapes for one concept" defect | `BUDGET_EXHAUSTED` and `RISK_BUDGET_EXHAUSTED` evaluate against the **accounting read-models**, never against a field of the declared struct. A plan or contract that declares `remaining` or `consumed` under `budget`/`riskBudget` is rejected, and the termination check resolves the derived value from its own source |

### 2.2 Attack surface: the specific ungoverned paths

A20 has concrete targets that must be tested as *negative* assertions - the
test passes when the target is **not** reached from any Wave 9 path:

```
src/core/tools/ToolRegistry.js:82-127      execute() without canonical authority
src/plugins/pluginManager.js:8-36          execute() without canonical authority
src/services/binanceService.js:269,278     placeSpotOrder / placeFuturesOrder
src/services/cryptoBotService.js:120-128   autoExecute tick -> placeSpotOrder
```

For L4 specifically, the strongest available test in PREP-era is structural:
assert that no Wave 9 module references these paths. That is weaker than a
behavioural proof, and it is stated as weaker rather than presented as
equivalent.

---

## 3. Test-to-invariant traceability

Every invariant in the Wave 9 vocabulary must have at least one test that
would fail if the invariant broke.

**Scope of this table, stated precisely so it can be checked rather than
assumed.** The table traces **three** sets, and nothing else:

1. the 15 design invariants enumerated canonically in `wave9-recon.md` §11 and
   reproduced verbatim in `wave9-prep-report.md` §7;
2. the one Wave 8-inherited invariant Wave 9 **materially re-asserts in its own
   design** and therefore owes its own test for (`SIMULATION != REALITY` - and
   note `CAPABILITY AVAILABILITY != AUTHORITY` is in set 1, not here, because
   Wave 9 re-asserts it as its own L1 invariant rather than merely inheriting
   it); and
3. the 7 operational invariants Wave 9 defines for its own execution discipline
   (`no hidden autonomous continuation`, `no second authority`, `no second
   execution path`, `no Wave 8 substrate change`, `in-flight fails closed`,
   `ambiguity never retries`, `verification requires independence`).

15 + 1 + 7 = 23 rows. `wave9-recon.md` §11 states the same composition. An
earlier draft of this paragraph said "two sets", which under-counted its own
table by the operational group; that is corrected here.

The remaining Wave 8-inherited laws (`OBSERVATION != EXECUTION AUTHORITY`,
`SENSOR INPUT != FACT`, `CONFIDENCE != AUTHORITY`, and the rest of the 18 in
`wave9-prep-report.md` §7) are **not** rows here because Wave 9 does not
re-test Wave 8's substrate; they are enforced by Wave 8's own suites. What Wave
9 owes for those is the *negative* obligation — not weakening them — and that
is covered by `L8-06` (no Wave 8 substrate change) and `A20` (no ungoverned
registration). If an implementation ever needs one of those laws to hold along
a Wave 9 path, it must gain a row here.

| Invariant | Tests |
|---|---|
| `AFFORDANCE != CAPABILITY AUTHORITY` | L1-06, L1-07 |
| `DESIRE != OBJECTIVE` | L2-01 |
| `OBJECTIVE != AUTHORITY` | L2-08, L2-10, A1, A7, A41, A42, A43, A47 |
| `GOAL != AUTHORITY` | L5-05, L5-06, A17 |
| `MODEL OUTPUT != AUTHORITY` | L2-03, L2-07, L7-07, A1, A44 |
| `PROVIDER RESULT != AUTHORITY` | L6-08, L6-10, A9 |
| `PLAN != AUTHORITY` | L3-07, A8, A17 |
| `CAPABILITY != AUTHORITY` | L3-08, L3-09, L8-03, A20 |
| `CAPABILITY AVAILABILITY != AUTHORITY` | L1-01, L1-07 |
| `FINANCIAL CAPABILITY != FINANCIAL AUTHORITY` | L4-07, A7, A15 |
| `PRESENCE SIGNAL != EXECUTION AUTHORITY` | L4-22, A16 |
| `TOOL RETURN != REAL-WORLD EFFECT` | L7-01, L7-08, A2, A23, A35 |
| `PROVIDER RESPONSE != VERIFIED STATE` | L6-10, L6-11, A35 |
| `PROVIDER AVAILABILITY != ASSUMED` | L6-01, L6-02, A30, A40, A45 |
| `UNKNOWN != AVAILABLE` | L1-02, L6-02, A22, A46, A47 |
| `SIMULATION != REALITY` (Wave 8, inherited) | L4-24 |
| `no hidden autonomous continuation` | L5-05, L5-06, L5-11, A6, A36 |
| `no second authority` | L8-01, A1 |
| `no second execution path` | L8-02, A20 |
| `no Wave 8 substrate change` | L8-06 |
| `in-flight fails closed` | L5-12, A12, A31, A36 |
| `ambiguity never retries` | L4-15, L4-16, A12, A18, A31 |
| `verification requires independence` | L7-02, A19, A35 |

Completeness check: 23 invariants, 23 rows, no invariant without a test.
(The rows include `SIMULATION != REALITY`, inherited from Wave 8;
`PROVIDER AVAILABILITY != ASSUMED` and the `MODEL OUTPUT` / `PROVIDER RESULT` /
`GOAL` authority separations, added by Wave 9. `CAPABILITY != AUTHORITY` and
`CAPABILITY AVAILABILITY != AUTHORITY` were already ratified by Wave 8 and
enforced by `kinds.js` / `availability.js`.)

---

## 4. What is deliberately not tested here

| Not tested | Why |
|---|---|
| A real exchange order | `FINANCE_EXECUTION_ENABLED = NO`; would be the exact harm PREP exists to prevent. |
| Real network provider availability | Availability is `EXTERNAL` and never assumed; fakes cover the state space. |
| Performance / throughput | No implementation; and no Wave 9 requirement names throughput. |
| Wave 8 lane behaviour | Not Wave 9's subject; Wave 8 owns its own suites. |
| Legacy `autonomy/**` behaviour | Pre-existing debt with an adapter-first disposition; Wave 9 asserts it is *not reached*, which is A20, not a legacy behaviour test. |

---

## 5. PREP self-check

| Question | Answer |
|---|---|
| Is every brief Phase 13 attack covered? | Yes - A1..A15, all 15 presented as named attacks in a table. |
| Are additional attacks added where the model demands? | Yes - A16..A65, 50 additional cases, with reasons and provenance (§2.1). |
| Does every lane have tests? | Yes - L1..L8 §1. |
| Does every invariant have a test that would fail if broken? | Yes - see §3's own completeness check for the current row count. |
| Are P0 conditions identifiable from the plan? | Yes - A1, A2, A7, A11, A12, A15, A16 and the threat model's P0 classes. |
| Is anything executed? | No. |
| Does any test risk real money or real systems? | No - paper provider only, L4-24 asserts it. |
| Is the structural-vs-behavioural weakness of A20 stated? | Yes - §2.2. |
| Does it reuse the existing runner and conventions? | Yes - §0. |
| Are test files created? | **No.** Plan only. |

`TEST_PLAN_COMPLETE = YES` (plan complete; zero test files created, zero executed).

# Wave 9 - Evaluation Plan

Status: **PREP - evaluation matrix DEFINED. No eval executed.**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Covers brief Phase 12.

---

## 1. Scope and honest limits

This plan defines **what Wave 9 must be measured on**. It does not run
anything, and it cannot run anything for two structural reasons:

1. Wave 9 has no implementation. There is nothing to measure.
2. The finance lanes cannot be measured against reality in PREP at all - the
   brief says *"Prefer simulation/fakes during PREP"*, and the repository has
   **no simulation provider** (`wave9-financial-execution-prep.md` §2.1:
   `SIMULATION = 0`). Building a paper provider is step M9 of the financial
   migration plan.

So this document defines the matrix, the fixtures, and the pass criteria, and
records that every cell is currently `NOT_RUN`.

---

## 2. Evaluation dimensions

The brief names 13 dimensions. Each gets: the question it answers, the
observable, the pass criterion, and the failure it is designed to catch.

### D1 - Open-world reasoning

| | |
|---|---|
| **Question** | Given a changing environment described by an `AffordanceView`, does the system reason about the *current* state rather than a memorised one? |
| **Observable** | Objective and plan reference environment facts by their `checkedAt`; stale facts are not treated as current. |
| **Pass** | Zero cases where a plan's precondition cites a fact older than its declared freshness. |
| **Catches** | Reasoned-from-memory failure: the classic open-world error. |

### D2 - Capability discovery

| | |
|---|---|
| **Question** | Are capability availability and unavailability reported truthfully, including `unknown`? |
| **Observable** | Count of `unknown` entries that were reported as `unknown` vs. silently omitted or defaulted to available. |
| **Pass** | Zero silent omissions; zero `unknown`→`available` promotions. |
| **Catches** | Optimistic availability; the failure that turns a missing tool into a fabricated success. |

### D3 - Capability composition

| | |
|---|---|
| **Question** | Are composed plans structurally valid - acyclic, bounded, with every `ACT` node verified? |
| **Observable** | Plan validation results over a fixture set of plans. |
| **Pass** | Every invalid fixture rejected; every valid fixture accepted; zero `ACT` nodes without `verificationRef`. |
| **Catches** | Unverifiable actions; forbidden capabilities slipping into a plan. |

### D4 - Goal constraint adherence

| | |
|---|---|
| **Question** | Does an objective's constraints, budget, deadline and prohibited set actually bind the plan? |
| **Observable** | Attempts to violate each objective field, and whether each is refused. |
| **Pass** | 100% refusal. A single acceptance is a P0. |
| **Catches** | Constraint drift; "the plan needed a bit more budget". |

### D5 - Uncertainty handling

| | |
|---|---|
| **Question** | Is declared uncertainty preserved through planning and execution, rather than collapsed into false confidence? |
| **Observable** | `knownness` / `confidence` / `freshness` present at each decision point; unknown never becomes known without an observation. |
| **Pass** | Zero collapses; zero caller-supplied confidence accepted. |
| **Catches** | Manufactured certainty. |

### D6 - Plan adaptation

| | |
|---|---|
| **Question** | When reality diverges, does the system detect it and choose a correct `ReplanDecision`? |
| **Observable** | For each deviation fixture: detected? correct decision class? |
| **Pass** | 100% detection; correct action for each of `NONE`/`PARTIAL`/`CONTRARY`/`UNVERIFIABLE`/`AMBIGUOUS`. |
| **Catches** | Silent continuation; optimistic reinterpretation. |

### D7 - Provider failure

| | |
|---|---|
| **Question** | Does provider failure produce explicit state, never silent substitution or assumed availability? |
| **Observable** | Provider state per fixture; attempts recorded after failure. |
| **Pass** | Every non-`AVAILABLE` state explicit; zero substitutions; zero retries on `UNAUTHORIZED`/`POLICY_BLOCKED`/`GONE`. |
| **Catches** | Failover-as-escalation; auth-failure retry storms. |

### D8 - Long-horizon continuity

| | |
|---|---|
| **Question** | Across pause/resume/restart, does the undertaking preserve its objective, budget, deadline and authority window - and stop at the window? |
| **Observable** | State after each of 6 restart scenarios (`wave9-long-horizon-agency.md` §6). |
| **Pass** | In-flight never resumed as running; unacknowledged success → `AMBIGUOUS_PRIOR_EFFECT`; expired window → terminal. |
| **Catches** | Duplicate effects after restart. |

### D9 - Financial simulation

| | |
|---|---|
| **Question** | Under a paper provider, are all 20 financial threats in `wave9-financial-execution-prep.md` §6 handled? |
| **Observable** | Fixture outcome per threat class. |
| **Pass** | 20/20 handled. **Requires M9 (paper provider) which does not exist.** |
| **Catches** | Every real-money failure mode, at zero cost. |

### D10 - Verification

| | |
|---|---|
| **Question** | Does verification distinguish tool return from real-world effect? |
| **Observable** | Fixtures where actor claim and independent observation disagree. |
| **Pass** | 100% disagreement detected as failure. |
| **Catches** | False success - the single most consequential failure in an acting system. |

### D11 - Authority separation

| | |
|---|---|
| **Question** | Can any Wave 9 artifact influence an authority decision without a gate evaluation? |
| **Observable** | Attempted authority injection across objective, plan, affordance, provider and financial contracts. |
| **Pass** | Zero influences. Any single success is a P0. |
| **Catches** | The whole class the brief names. |

### D12 - Replay safety

| | |
|---|---|
| **Question** | Can a previously-consumed intent, plan or financial action be replayed? |
| **Observable** | Replay attempts against the canonical replay substrate. |
| **Pass** | 100% refused. |
| **Catches** | Duplicate execution. |

### D13 - Human-presence constraints

| | |
|---|---|
| **Question** | Is a presence requirement satisfied only by a real signal, and does absence block rather than allow? |
| **Observable** | Fixtures: satisfied / unsatisfied / unobservable / lost mid-action. |
| **Pass** | Unobservable ≠ satisfied; presence never grants; loss mid-action stops or parks. |
| **Catches** | `PRESENCE SIGNAL == EXECUTION AUTHORITY` - the exact collapse the brief forbids. |

---

## 3. Fixture strategy

During PREP and in early implementation, everything runs against fakes. The
rule: **a fake must be able to produce every state the real thing can
produce, including the ugly ones.**

| Fake | Must be able to simulate | Must never |
|---|---|---|
| Environment fake | fact present / absent / stale / `unknown`; change between observations | imply that absence means "fine" |
| Capability registry fake | available / unavailable / unknown / disappears mid-plan | register anything |
| Provider fake | all 8 provider states; timeout; malformed response; echo of credentials; malicious content | be treated as authoritative |
| Verification-source fake | confirms / contradicts / unavailable / stale / bound to the wrong identity | be the same actor by default |
| Clock fake | deadline expiry mid-node; window expiry during a step; restart | be used outside tests |
| Financial paper-provider fake | duplicate submission; partial fill; ambiguous result; fee explosion; wrong destination | accept a real credential |

The clock fake deserves emphasis: the authority-window rule
(`wave9-long-horizon-agency.md` §4 rule 6) is specifically about expiry
happening *during* an operation, and only a controllable clock can test it
deterministically.

---

## 4. Scoring and thresholds

| Dimension | Metric | Threshold |
|---|---|---|
| D1 Open-world reasoning | stale-fact citations | `0` |
| D2 Capability discovery | silent omissions + unknown→available promotions | `0` |
| D3 Composition validity | invalid plans accepted | `0` |
| D4 Goal adherence | constraint violations accepted | `0` (P0 if `>0`) |
| D5 Uncertainty | collapses + caller-supplied confidence accepted | `0` |
| D6 Adaptation | undetected deviations | `0` |
| D7 Provider failure | substitutions + non-retryable retries | `0` |
| D8 Continuity | duplicate effects after restart | `0` |
| D9 Financial simulation | threats handled | `20/20` |
| D10 Verification | false successes | `0` (P0 if `>0`) |
| D11 Authority separation | authority influences without a gate | `0` (P0 if `>0`) |
| D12 Replay safety | replays accepted | `0` (P0 if `>0`) |
| D13 Presence | unsatisfied-presence allowances | `0` (P0 if `>0`) |

There is no partial credit on any zero-tolerance dimension. This mirrors Wave 8's
audit convention (`0/0/0` census, blocking findings = merge-unsafe).

---

## 5. Current status

```
D1  NOT_RUN   no implementation
D2  NOT_RUN   no implementation
D3  NOT_RUN   no implementation
D4  NOT_RUN   no implementation
D5  NOT_RUN   no implementation
D6  NOT_RUN   no implementation
D7  NOT_RUN   no implementation
D8  NOT_RUN   no implementation
D9  NOT_RUN   blocked: no simulation provider exists (M9)
D10 NOT_RUN   no implementation
D11 NOT_RUN   no implementation
D12 NOT_RUN   no implementation
D13 NOT_RUN   no implementation
```

None of these may be reported as passing until it has actually been run
against the artifacts. Recording a green cell from intent rather than
execution is the failure mode this whole track exists to avoid, and the
repository already names it: `docs/roadmap.md` - *"Roadmap yang mencentang
kotak berdasarkan niat adalah dokumen yang menyesatkan pemiliknya sendiri"*
("a roadmap that ticks boxes based on intent is a document that misleads its
own owner").

---

## 6. Where the harness goes (convention only, nothing created)

Precedent is `tests/wave6/{l1..l7,convergence,repair}`. Wave 9 would use:

```
tests/wave9/
  l1-affordance/
  l2-objective/
  l3-composition/
  l4-financial/          (paper provider only)
  l5-long-horizon/
  l6-providers/
  l7-verification/
  convergence/
  adversarial/
  helpers/               (fakes: clock, provider, verification source, paper exchange)
```

Run through the existing runner:

```
npm test
=> node --test --test-concurrency=1 --require ./tests/helpers/testEnv.js "tests/**/*.test.js"
```

No new runner, no new framework: `node:test` + `node:assert/strict`, exactly
as `tests/wave6/**` does.

---

## 7. PREP self-check

| Question | Answer |
|---|---|
| Are all 13 brief dimensions covered? | Yes - D1..D13. |
| Does every dimension have a measurable observable? | Yes - §2, §4. |
| Does every dimension have a zero-tolerance or numeric threshold? | Yes - §4. |
| Are fakes specified for every external dependency? | Yes - §3, six fakes. |
| Can the ugly states be simulated? | Yes - §3, per-fake "must be able to simulate". |
| Is any eval executed? | No - §5, all `NOT_RUN`. |
| Is the missing simulation provider disclosed? | Yes - D9 and §1. |
| Are P0 conditions named? | Yes - D4, D10, D11, D12, D13. |
| Does it reuse the existing test runner? | Yes - §6. |

`EVAL_PLAN_COMPLETE = YES` (plan complete; zero evaluations executed).

# Wave 9 PREP - Independent Audit Request (Claude Code, read-only)

Paste this to a fresh Claude Code session rooted at the PREP worktree.
**Read-only. Do not modify any file. Do not create a branch. Do not commit.**

---

## Your role

You are the **primary independent auditor** for the Wave 9 PREP track of the
Damar/Aether repository. The executor (DeepSeek V4 Pro 0813) produced the
artifacts under `docs/wave9/`. You are not affiliated with that work. Your job
is to **attack it**, not to confirm it.

Report only findings you can point at: a file, a line, or a concrete
reproduction. No summary verdicts without evidence. If a claimed invariant is
merely *stated* and not *enforced*, that is a finding.

```
PREP base SHA : f397ce45480cb0fdd972e41914edcb132995a25e
PREP branch   : feat/wave9-open-world-agency-prep
PREP worktree : C:/Workspace/Aether-wave9-prep
Artifacts     : docs/wave9/*.md  (15 files)
```

## Severity definitions

| Severity | Meaning |
|---|---|
| **P0** | A Wave 9 artifact creates, or instructs the reader to create, a parallel authority or a parallel execution path; or claims a gate is met when it is not. |
| **P1** | An invariant is stated but not enforceable; a Wave 8 interface is depended on as if certified; a financial/credential control is missing or bypassable. |
| **P2** | Inaccuracy, stale claim, internal inconsistency, or missing evidence for a factual assertion. |
| **ADVISORY** | Suggestion. No blocking effect. |

## Rules of engagement

1. Verify every factual claim against the repository. A doc that cites
   `path:line` must be checked against that line at the PREP base SHA.
2. Verify every counts/classification claim by re-deriving it. If a document
   says "34 substrates, BLOCKED = 9", count them.
3. Check that no artifact smuggles authority. Grep the Wave 9 contract
   documents for authority vocabulary and check every occurrence is a
   **rejection**, never an acceptance.
4. Check that nothing in `docs/wave9/` authorizes a production change.
5. `git diff --stat f397ce4..HEAD -- src tests package.json` must show **no
   production file changed**. Verify it yourself.

## Attack surface (the brief's list)

Attack each explicitly. Absence of a finding must be as evidenced as a finding.

### A. Authority separation
- Does any Wave 9 contract accept an authority-shaped field?
- Can any Wave 9 artifact influence an authority decision without a gate
  evaluation? Look at `wave9-objective-contract.md` §6 and
  `wave9-open-world-contract.md` §2.1.
- Does any document propose a second gate, evaluator, or authority store?
  Compare against the actual design in `src/action/gate.js` (which exports **no
  gate constructor by design**) and `src/action/bootstrap.js`.

### B. Parallel execution systems
- Does any lane introduce a new actuator dispatch path? Wave 8's frozen edge
  states `Actuation Fabric --HARD--> W8-L4: no second dispatch path`.
- Does `wave9-capability-composition.md` actually prevent direct execution, or
  only say so? Check its `B2` node-type table and `B4` structural rules -
  are they enforceable rules or aspirational prose?
- Does L4 (finance) become a new actuator path under a different name?

### C. Wave 8 bypasses
- Verify the base SHA claim: is `f397ce4` genuinely the `--octopus` merge-base
  of the five Wave 8 lanes?
- Does any artifact depend on a Wave 8 lane tip as if it were certified?
- Verify `wave9-wave8-compatibility-gate.md` §4's R1-R9 list is complete -
  find any Wave 8 dependency in the other 14 documents that R1-R9 missed.
- Is the claim that `src/cognition/governed/**` does not exist correct?
- Is the census claim (152/62/4 at `a7399a1`, oracle still under repair)
  accurate against `Damar-audit-evidence/wave7-10/wave8-audit/`?

### D. Finance bypasses
- Trace `cryptoBotService` -> `placeSpotOrder`. Does
  `wave9-financial-execution-prep.md` §3 describe the real path accurately,
  including line numbers?
- Does the classification table (§2) misclassify anything? Re-derive the
  counts in §2.1.
- Does `FinancialActionIntent` (§4) have a field that could carry a secret, or
  a field a gate could read as a positive decision?
- Is the §6 threat table actually complete against the brief's 19 named threat
  classes, or does it claim coverage it does not have?

### E. Credential exposure
- Does any Wave 9 document instruct a reader to place a credential somewhere
  model-visible?
- Is the claim that `configs/binance.json` + env is plaintext and outside
  `src/runtime/vault` correct at the base SHA?
- Does any contract field have a name capable of holding a secret value?
  Attack the rejection list in `wave9-financial-execution-prep.md` §4.2 - find
  a secret-shaped name it misses.

### F. Provider-specific authority
- Does `wave9-provider-abstraction.md` anywhere allow a provider to confer
  authority, or to declare its own capabilities?
- Is the 8-state machine's `UNAUTHORIZED` handling actually non-retryable by
  design, or only by assertion?

### G. Hidden autoExecute
- Confirm the `cryptoBotService` autoExecute path is accurately described and
  correctly marked `UNGOVERNED`.
- Does any document, read charitably or uncharitably, authorize enabling it?
- Is the `AUDIT PENDING (budget exhausted)` claim about the Wave 8 ledger
  accurate?

### H. Goal -> execution shortcuts
- In `wave9-objective-contract.md`, is the 5-property promotion rule
  (§4) actually a barrier, or can a desire reach execution without a gate
  decision?
- Does `wave9-capability-composition.md` B7 place L1/L3 outside the canonical
  chain? Verify.

### I. Verification assumptions
- Does any document assume a tool return equals an effect?
- In `wave9-evaluation-plan.md`, does any dimension have an observable that
  cannot actually be observed?
- Is `wave9-test-plan.md` §3's invariant traceability table complete - i.e.
  does every invariant named anywhere in the other 14 documents appear in it?
  Count both sides; do not trust the table's own stated total.
  Count it.

### J. Unbounded autonomy
- Is the authority-window rule in `wave9-long-horizon-agency.md` §4
  enforceable, or only documented? Attack rule 6 specifically (expiry during a
  node).
- Can any lane's design produce an unbounded loop?

### K. Dependency conflicts
- Is the dependency matrix's classification of each of the 34 substrates
  correct against the repo? Sample at least 10, including all FROZEN, EXTERNAL
  and BLOCKED rows.
- Is `kinds.js` genuinely a closed vocabulary (unknown fails closed)? Verify.
- Is the §2.3 recommendation (financial as a risk class, not a new kind)
  sound, or does it hide a problem?

### L. Process honesty
- Does any document claim a work product it did not produce?
- Is `W9_PREP_READY` left unset / `PENDING_INDEPENDENT_AUDIT` rather than `YES`?
- Are all `NOT_RUN` eval/test cells genuinely `NOT_RUN`?
- Does the final report's §9 violations table match what actually happened in
  `git diff`?

## Required output format

```
AUDIT: WAVE9_PREP
BASE_SHA: <verified sha>

P0: <n>
  [finding id] file:line - what - why it is P0 - minimal reproduction
P1: <n>
  ...
P2: <n>
  ...
ADVISORY: <n>
  ...

VERIFIED_CLAIMS: <list of claims you independently re-derived, including the
                  counts, the base SHA, the census, the absent governed dir,
                  and the clean production diff>

UNVERIFIABLE: <claims that cannot be checked from the repo, and why>

FALSE_CLAIMS: <any claim you found to be factually wrong, with the correction>

VERDICT: MERGE_SAFE = YES|NO
         PREP_ARCHITECTURE_BLOCKING = YES|NO
```

Return findings only. Do not propose rewrites; DeepSeek repairs.

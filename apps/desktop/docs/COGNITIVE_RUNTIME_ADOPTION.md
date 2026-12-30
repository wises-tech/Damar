# Adopting the DAMAR Cognitive Runtime V3 (`damar-cognitive-runtime`)

**Status: not part of DAMAR v1.** The Owner's decision is to ship DAMAR as MIT open source and to leave this runtime out of v1.

Sources reviewed: `C:\Workspace\damar-cognitive-runtime` and `github.com/medlest/damar-cognitive-runtime`. Both are at commit `3ef400a` with identical trees.

## What is needed before it can be adopted

1. **A written license from its authors, compatible with MIT.**
   - The repo has no LICENSE file and is private. Its README says no open-source license was applied.
   - Without a written grant (preferably MIT), DAMAR may not redistribute its code, schemas or migrations, nor close ports of them.
   - Its pinned dependencies are fine to ship (Apache-2.0, MIT, BSD, PSF; see `cognitive-runtime/LICENSE-THIRD-PARTY.md` and `SBOM.json`).
2. **Native Windows support.**
   - Upstream declares native Windows **NOT_SUPPORTED** and is qualified only on Linux and WSL2.
   - Its wheelhouse is manylinux only (numpy, pandas, ortools, protobuf, rpds-py).
   - Its solver and adaptation workers rely on Linux process limits.
   - Adoption needs win_amd64 wheels or a pure-Python subset, a Windows sandbox for the solver and search workers (DAMAR already has a Job Object plus AppContainer in `job-run.py`), and a native Windows qualification run.
3. **Integration authority.** Upstream runs with `production=false` and `authority=NONE`, and states that integration into DAMAR has not been authorised. The Owner must authorise integration explicitly, then:
   - map its `action-proposal` and `execution-receipt` contracts onto DAMAR's permission cards and Core grants
   - give it no authority of its own
4. **A model/provider binding.** Upstream L1–L3 models are `MISSING`. A binding would go through DAMAR's provider router and usage meter (`provider-router.cjs`, `provider-budget.cjs`), never through a provider client of its own.
5. **An integration point.** Use a host-side sidecar behind `src/core-host`, the same extension point as `cognitive.cjs`. Do not change the Core snapshot.

## What DAMAR already took over conceptually (re-implemented in R, no code copied)

| Runtime idea | DAMAR v1 implementation |
|---|---|
| Scoped memory claims (actor/tenant scope, provenance) | Project memory per workspace in the profile file; per-member and team memory in discussions (`project-memory.cjs`, `pandawa-team.cjs`) |
| `privacy.reject_credentials` (finite pattern refusal) | `cognitive.hasCredential`: notes containing a credential are refused |
| Erasure and recovery | `/api/r9/memory` `forget` / `clear` / `export`; `cognitive.memoryRetentionDays` deletes old notes durably; append-only fsync'd ledgers; recovery copy list |
| Focus budget, bounded resources | `cognitive.history*` and `memoryContextChars` budgets; `pandawa.discussion.{maxRounds,tokenBudget,callTimeoutSec}` |
| Pandawa six roles, debate and arbitration | DAMAR-led discussions (propose, critique for N rounds, then a Decision/Rationale/Dissent synthesis); per-member models; receipts per member |
| Epistemic status and dissent | The synthesis must name dissent and members who did not reply; members have no authority |
| Audit receipts | A `cognitive` event at the start of every turn; discussion receipts in `/api/r9/usage` (`byMember`) |
| GCW, self-model, metacognition | Already in DAMAR as canonical `consciousness/*`, now scoped per CLI session and switchable (`cognitive.mind`) |

**Not taken (would need the runtime or new work):** the OR-Tools solver and checker, T+1..T+3 causal simulation, the abstraction and skill extraction catalog, search baselines and QIEA, and adaptation with held-out promotion and rollback.

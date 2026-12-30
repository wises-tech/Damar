# Cognitive integration audit (R6, 2026-11-22)

**Sources compared**
- Cognitive runtime: `C:\Workspace\damar-cognitive-runtime` (the Owner's local copy). HEAD is `3ef400a`, the working tree is clean, and it is byte-identical to a fresh `git clone --depth 50` of `github.com/medlest/damar-cognitive-runtime` (`diff -rq` shows no differences). Neither copy is newer than the other.
- DAMAR: canonical `C:\Workspace\Damar` (read only); the release candidate `R`, meaning `R/core-snapshot` (pinned) plus `R/src/core-host`.
- Live trace: my own Core on 127.0.0.1:29652 with `DAMAR_CORE_TEST_FIXTURES=1`. It ran 2 CLI sessions, 1 turn each and 1 Pandawa run (sadewa). Every snapshot file Core loaded was recorded through `DAMAR_REQUIRE_TRACE`. The results are in `D:/Damar/R9_WORK/r7r3-scratch/cog-baseline-result-mwqg68r2.json` (before the fixes) and `cog-after-result-mwqgl71o.json` (after).

## 1. What the cognitive runtime is

`cognitive-runtime/` is a standalone **Python 3.12** SDK and CLI, about 9,800 lines in `src/damar_cognition/*.py`. It uses SQLite with a single writer, JSON Schema, JCS, and 15 pinned wheels (numpy, pandas, ortools, protobuf, rpds-py and others). The wheels are **manylinux only**.

Its own README and HANDOFF state the scope:
- Linux standalone, with qualification on WSL2.
- **"Windows native tetap NOT_SUPPORTED"** (native Windows stays unsupported).
- `production=false`, `authority=NONE`.
- Model/provider marked `MISSING`.
- "Integrasi Damar utama … belum diotorisasi" (integration into main DAMAR has not been authorised).

**License.** The repo has **no LICENSE file**. It is private, and the README says no open-source license was applied (`LICENSE-THIRD-PARTY.md` covers only the dependency wheels). For DAMAR's public international release, the code may not be redistributed until its authors grant a license in writing.

## 2. Verdict per module

Nothing in C or R references `damar_cognition` or the repo: `grep` over both trees, plus a graphify query in C, found no references. The only copies are `D:\Damar\R9_ADOPTION_WORK\CRV3_PRIVATE` (identical source) and an empty `D:\Damar\01_PENGEMBANGAN_BARU\cognitive-runtime`. DAMAR has its **own, separate** JavaScript cognition stack in canonical Core. That stack is listed second.

### Python cognitive runtime V3: every module is MISSING

| Module (repo) | Capability | Status in DAMAR |
|---|---|---|
| `runtime.py`, `workspace.py`, `binding.py`, `reflex.py` | GCW, S1/S2 cognitive loop, binding, reflexes | MISSING |
| `memory.py`, `storage.py`, `privacy.py`, `recovery.py` | Six memories (episodic, semantic, autobiographical…), claims with provenance, credential refusal, erasure, recovery | MISSING. Design ideas adopted host-side: scoping, consent, credential refusal, erasure/export, bounded retrieval (section 4) |
| `self_model.py`, `metacognition.py`, `temporal.py` | Self-model, narrative, metacognition, continuity | MISSING |
| `goals.py`, `idle.py`, `control.py`, `budget.py`, `resources.py` | Goals, idle cursor, pause/stop, focus budget | MISSING |
| `compute.py`, `model.py`, `broker.py` | Compute fabric L0 (model L1–L3 `MISSING` upstream) | MISSING |
| `solver*.py`, `sandbox.py`, `simulation.py`, `abstraction.py`, `skills.py` | OR-Tools solver in a sandbox, T+1..T+3 simulation, abstraction, declarative skills | MISSING |
| `pandawa.py`, `search*.py`, `adaptation*.py` | Pandawa six roles, search baselines/QIEA, adaptation with promotion/rollback | MISSING. DAMAR's Pandawa is the canonical JS `agentHub`, a different implementation |
| `contracts/*.schema.json`, `migrations/*.sql` | Event, snapshot, proposal, receipt and memory-claim contracts | MISSING |

No DAMAR copy exists, so DIVERGED does not apply.

**Recommendation.** Do not ship the Python runtime in Windows v1. Three reasons:
- Its authors declare native Windows unsupported.
- Its wheels are Linux only.
- It has no license.

A WSL2 sidecar is not acceptable for a consumer Windows install. If the Owner wants it later: obtain a license, qualify it on native Windows, and run it as a host-side sidecar behind `src/core-host`, the same extension point used in section 4.

### DAMAR's own cognition in R (from the live trace)

| Module | Where | Status in R |
|---|---|---|
| `consciousness/*` (Mind: affect, GlobalWorkspace, Metacognition, SelfModel, Empathy, …, 18 files) | snapshot | **FULLY_INTEGRATED.** `perceiveUser` and `stateOfMind` run in every turn and every Pandawa run, through `aiRuntimeService.assemble`, `ai/context/Pipeline` and `sources.mindItem`. State persists in `canonical/configs/mind.json` |
| `memory/*` (MemoryService, Retriever, stores, FTS, graph, 26 files) | snapshot | **Executes, but as a no-op.** `buildContext` runs every turn against `canonical/data/memory.db`, yet nothing in the R product path writes to it (canonical memory tools are not offered to turns). The trace shows `memories = 0` after "Remember this…" |
| `cognition/*` (ACC CognitiveCore, `DAMAR_ACC` shadow) | snapshot | **PRESENT_NOT_WIRED.** It is never loaded (0 files in the trace). It is a shadow/observe-only design, so it is deliberately left unwired: it would cost time per turn and change nothing for the user |
| Project memory (`project-memory.cjs`) | R host | **FULLY_INTEGRATED.** This is R's working long-term memory |
| Session history (`agent-turns.cjs`) | R host | **FULLY_INTEGRATED** |
| Pandawa (`agentHub.run`, `r9-routes` runs) | snapshot + host | **FULLY_INTEGRATED.** The trace shows run COMPLETED |

## 3. Weaknesses, ranked by impact on a real user

1. **Memory was tied to one Core session directory.** `core-host.cjs:299` (old) kept it there. Crash recovery copies the ledgers, `project-memory.jsonl` included (`core-host.cjs:123`). But an abandoned recovery (`release/damar.cjs` resets `last` to null) or any fresh session directory started with no memory. **FIXED**: memory is now profile-scoped next to the Owner settings, and the legacy file is imported once.
2. **The consent bypass made persistent prompt injection possible.** Under `full-access`, `agent-turns.cjs:119` (old) auto-approved every card, including `project_memory_add`. A model steered by a hostile file could store an instruction that `project-memory.cjs:32` (old) then injected as a *system* message ending in "follow them", in every later turn. **FIXED**: saving memory always asks (`cognitive.memoryConsent='always'`, the default), and notes are fenced as data. The live check confirms the card appeared under `full-access`.
3. **Token and latency blow-up.** Up to 40 replayed history messages with no size limit (`agent-turns.cjs:134`, old), plus all 50 notes (up to 20 KB) on every turn. **FIXED**: history is bounded by turns and characters (16 KB per message), and memory is relevance-ranked within a character budget.
4. **Credentials could be persisted into memory.** There was no filter. **FIXED**: the same finite credential pattern approach as the runtime's `privacy.py` now refuses them.
5. **Cross-session and cross-workspace leakage through Core's mind.** The `consciousness` singleton's attention stage holds 80-character snippets of every telemetry event (`GlobalWorkspace.js:59-69`) and the last reading of the user (`consciousness/index.js:427-432`). Both are injected into the next turn of *any* session. **FIXED**: the host wrapper clears both when the CLI session changes, using the module's own `bersihkan()`. `cognitive.mind` can switch the block off.
6. **No retention, no export, no clear-all for memory.** **FIXED**: `cognitive.memoryRetentionDays` deletes old notes durably, and `/api/r9/memory` gained `export` and `clear`.
7. **No receipt of what context a turn used.** **FIXED**: every turn now emits a `cognitive` event (notes used/of, history messages/chars/dropped, skills, mind).
8. **Canonical MemoryService runs empty every turn** (weakness 2 in section 2). OPEN. The fix would duplicate memory systems; the recommendation is to retire one in Core later. **Update (R6-03): FIXED.** `installMemoryBridge` makes Core's MemoryService read the profile project memory inside Pandawa runs. In turns it returns nothing, because the turn already carries project memory.
9. **Indonesian-only cognitive prompt text** (mind block, role mandates, system prompt) in an English-default product. In the live check, turn 1 answered in Indonesian to an English request. OPEN: this lives in the snapshot, so changing it needs a snapshot rebuild. **Update (R6-03): FIXED host-side.** A reply-language directive is added to every assembled prompt; Pandawa runs use the language of the task.
10. **`discussions.jsonl` (new) is not in the recovery copy list at `core-host.cjs:123`.** After a crash, past discussions stay in the old directory. OPEN (low): the fix is to add one filename to that list (owned by the lifecycle path). **Update (R6-03): FIXED.**
11. **Two Cores on one profile would each load project memory once and diverge.** OPEN (low): the launcher runs a single Core per profile.

**Found in R6-03 (pre-existing, FIXED):** Core's `assemble()` keeps its system prompt (persona, safety authority, tool guidance) only when the caller sends no system message. Every turn whose workspace had project memory or a routed skill therefore lost Core's whole system prompt. Offline evidence: input fell from 2,967 to 400 tokens once a note existed; after the fix it is 3,136. `installAssemble` now appends host context to Core's system message instead of replacing it.

## 4. What was changed (all host-side; the snapshot is untouched and the pin is unchanged)

- New `src/core-host/cognitive.cjs`: `cognitive.*` settings, `contextFor` (memory, skills and bounded history, plus the receipt), `installMind`, `hasCredential`.
- `src/core-host/project-memory.cjs`: profile file with legacy import, `select` (ranked, budgeted, fenced), credential refusal, retention, `exportAll`, `clear`.
- `src/core-host/agent-turns.cjs`: the turn context comes from `cognitive.contextFor`; the memory card always asks; stored history raised from 20 to 50 turns, of which `historyTurns` are replayed.
- `src/core-host/core-settings.cjs`: `cognitive` namespace.
- `src/core-host/core-host.cjs`: profile memory path, `installMind`.
- `src/core-host/r9-routes.cjs`: memory actions `export` and `clear`.
- `src/core-host/workspace-tools.cjs`: memory tool refuses when `memoryEnabled=false`.

### `cognitive.*` settings (Owner, `POST /api/r9/settings {action:'update', values:{cognitive:{…}}}`)

| Key | Values | Default |
|---|---|---|
| `memoryEnabled` | boolean | true |
| `memoryConsent` | `always` \| `autonomy` | `always` |
| `memoryRetentionDays` | 0–3650 (0 = keep) | 0 |
| `memoryContextChars` | 500–20000 | 6000 |
| `historyTurns` | 0–50 | 20 |
| `historyChars` | 2000–400000 | 48000 |
| `mind` | `on` \| `off` | `on` |

Tests: `tests/cognitive-layer.test.cjs`. The live results are in `.sw-factory/WO-settings-provider/execution-r6-cognitive-01.md`.

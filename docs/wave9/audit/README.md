# Wave 9 PREP - Independent Audit Trail

Verbatim verdicts from every independent audit round, stored so that findings
can be **re-derived** rather than guessed at. The `wave9-prep-report.md` audit
log summarises these; **the files in this directory are the source, and the table
below is an index into them - the directory is authoritative, not the table.**
That distinction is not pedantry: round 10 found this table had fallen a round
behind the directory it indexes (round 9's verdict existed on disk and was
unlisted), which is the same hand-maintained-copy defect that rounds 3, 6 and 9
found in the finance counts. The correct check is
`ls round-*-verdict.md` against the table, not the table against itself.

## Why these files exist

Rounds 1-7 produced verdicts in ephemeral session output. When round 6 tried to
re-derive round 4 session B's two P2 findings, it returned `NOT_FOUND` - the
text was gone. A finding that cannot be re-read cannot be re-derived, and an
audit trail that lives only in a session transcript is not an audit trail. These
files are the durable copy.

They are **verbatim**, with only ANSI escape sequences stripped.

## Rounds

| File | Round | Target SHA | Verdict | Notes |
|---|---|---|---|---|
| `round-01-verdict.md` | 1 | `8699488` | P0=0 P1=0 P2=4 ADVISORY=1 | first pass; ran on Claude Code (the primary), no failover |
| `round-02-verdict.md` | 2 | - | incomplete | session stalled, no verdict |
| `round-03-verdict.md` | 3 | `d6dbea5` | P0=0 P1=0 P2=8 ADVISORY=5 | |
| `round-04a-verdict.md` | 4 session A | `77996b7` | P0=0 **P1=1** P2=6 ADVISORY=1 | scopes 1-6; first P1 |
| `round-04b-verdict.md` | 4 session B | `77996b7` | P0=0 P1=0 P2=2 ADVISORY=2 | scopes 7-12 |
| `round-05a-verdict.md` | 5 session A | `ece038c` | P0=0 **P1=2** P2=6 ADVISORY=2 | `P1_REPAIR_SOUND=NO` - the round-4 repair was invalid |
| `round-06-verdict.md` | 6 | `1b10e0a` | P0=0 P1=0 P2=2 ADVISORY=2 | first completed verdict for scopes 7-12; scope 11 not reached |
| `round-07-verdict.md` | 7 | `b71bd8f` | P0=0 P1=0 P2=5 ADVISORY=2 | **scope 11 audited for the first time in seven rounds** |
| `round-08-verdict.md` | 8 | `8400162` | P0=0 P1=0 P2=2 ADVISORY=0 | **first full 12/12 pass**; ran on Claude Code (primary), not a failover |
| `round-09-verdict.md` | 9 | `7d3774e` | P0=0 P1=0 P2=1 ADVISORY=0 | second full 12/12 pass; verified both round-8 repairs sound |
| `round-10-verdict.md` | 10 | `a4330db` | P0=0 P1=0 P2=2 ADVISORY=0 | convergence pass; independent auditor (different vendor) recomputed the finance counts and confirmed the round-9 fix |
| `round-11-verdict.md` | 11 | `90650cf` | P0=0 P1=0 P2=3 ADVISORY=0 | fourth full pass; re-derived the dependency-matrix totals and the three token-list set relations by parsing; found a stale readiness rationale and a second `budget` spelling |
| `round-12-verdict.md` | 12 | `24f7906` | P0=0 P1=0 P2=1 ADVISORY=1 | fifth full pass, on the primary auditor; found a termination row reading `budget.remaining` while the same document's §2.1 said `remaining` is never a contract field |
| `round-13-verdict.md` | 13 | `1b9f397` | P0=0 P1=0 P2=2 ADVISORY=0 | sixth full pass; found the loop's root cause - prose that restates counts drifts every round, so the report's state block is now append-mechanical and count-free |
| `round-14-verdict.md` | 14 | `78bbe45` | P0=0 P1=0 P2=3 ADVISORY=0 | tested round 13's structural fix: it held for counts but did not generalize - found a truncated duplicate paragraph left by round 13's own edit |
| `round-15-verdict.md` | 15 | `f6d82e9` | P0=0 P1=0 P2=3 ADVISORY=0 | fell back to a different vendor; opened S5 and the eval half of S11 properly for the first time (both CLEAN); found three live append-only-count drifts - the class lints could not catch because A61 checked set relations, not totals |
| `round-16-verdict.md` | 16 | `3c99466` | P0=0 P1=0 P2=4 ADVISORY=0 | found that round 15's own README fix pointed the auditor fact at a field the verdict files do not carry; found a live test row (L2-04) still encoding pre-round-5 under-gating; found the L4 count stale in two documents |
| `round-17-verdict.md` | 17 | `7651b60` | P0=0 P1=0 P2=4 ADVISORY=0 | all four findings were the same mechanism: round 16's own repairs restated a count (off by one), enumerated the lint set it had just extended, pointed at a table that does not cover rounds 1-7, and left L8-11 checking a field the verdict files lack |
| `round-18-verdict.md` | 18 | `b799ec7` | P0=0 P1=1 P2=1 ADVISORY=0 | first P1 since round 5: the canonical chain's stage ORDER had drifted in four of five renderings, invisible to ten passes that checked only stage presence. Resolved against the Wave 8 authority. Also a COVERAGE layer-confusion in the objective contract |
| `round-19-verdict.md` | 19 | `0945293` | P0=0 P1=1 P2=4 ADVISORY=1 | six never-asked questions; found round 18's repair covered only the renderings it was told to check (three others kept the wrong chain order, and round 18's "all five verified" was false), a termination class that could not express a bound trip, and two mechanisms asserted but not defined |
| `round-20-verdict.md` | 20 | `3e2857d` | P0=0 P1=0 P2=1 ADVISORY=0 | completeness test: the chain-order repair - the class behind the last two P1s - verified COMPLETE across all eight renderings, with no ninth found. One new self-contradiction, in the block declared immune to it |
| `round-21-verdict.md` | 21 | `0b54589` | P0=0 P1=0 P2=3 ADVISORY=0 | tested round 20's repairs for completeness, not correctness: all three findings were the same scope-narrower-than-heading class, and all three were in the reporting layer - a scope grid whose cells contradicted the verdict files, a stale P1 claim surviving in a third location the widened lint did not name, and recon's own normative paragraph still counting four renderings when eight exist |
| `round-22-verdict.md` | 22 | `c5c88bf` | P0=0 P1=0 P2=0 ADVISORY=0 | first round to return zero findings. Verified round 21's three repairs complete by shape, re-read all eight chain renderings for identity and order, re-derived the seven finance totals and the 23-row traceability table by hand, and found no enumeration narrower than its heading. It audited the repair commit itself, so the bar's confirming pass is the next round |
| `round-23-verdict.md` | 23 | `aacc9b4` | P0=0 P1=0 P2=0 ADVISORY=0 | the confirming pass. Started after the last repair, re-derived the finance totals, the traceability table and the token-list set relations by hand, re-read all eight chain renderings, and returned zero findings. This is the round that meets the bar |

Round 5 session B (scopes 7-12) and round 6's initial pass produced no verdict;
their scopes were re-run in later rounds rather than assumed closed.

Auditor availability, recorded because it affects how much the verdicts are
worth, and because the different routing is itself part of the evidence:

**The authority for which auditor ran a given round is the `AUDITOR_USED` line in
that round's block in `wave9-prep-report.md` §10** - not a table here, and **not**
these verdict files: the verdict headers carry `TARGET_SHA`, `TREE_MUTATED`,
`SCOPE_COVERAGE` and the severity counts, but no auditor field, so pointing at them
for this fact was wrong. An earlier revision of this section carried a
rounds-to-auditors table; it stopped at round 11 while the track reached round 15,
because a table keyed by round numbers cannot survive the next round. It was
deleted and replaced by a rule *and* a pointer to an artifact that does not hold
the fact - both halves are now corrected.

The routing, described as a rule rather than a per-round list:

- The **requested primary** (Claude Code) was used whenever it was available.
- When it was rate-limited or unavailable, a pass fell back to a **read-only
  `plan` agent**, on a model chosen to differ from the executor's and, where
  possible, from the immediately preceding round's auditor - so a confirmation is
  an independent check rather than a repeat by the same model.
- **Codex has never been usable in this track**: its OAuth token is revoked
  (`auth error code: token_revoked`, HTTP 401), so the failover chain has always
  stopped before that link.

What the fallbacks buy and what they do not: a fresh auditor has not seen the
repository, so its confirmations are genuinely independent. What they do **not**
buy is continuity - no auditor has seen more than two consecutive rounds - which
is why every round re-derives from the tree rather than trusting the previous
verdict, and why the verdicts are stored verbatim instead of being summarised into
a running claim.

## Re-derived findings (previously un-trackable)

Round 4 session B's two P2s were, until this directory existed, only findable in
a session transcript. Both were re-derived against the current tree:

| Round-4B ID | Original defect | Re-derived at `8400162` |
|---|---|---|
| `FIN-UNGOVERNED-SELFCHECK-6` | §9 self-check said `UNGOVERNED = 6` while §2.1 said 7 | **CLOSED** - the self-check row is count-free (`§2.1 (see there for the count)`), so it cannot drift again; §2.1 now states 8 with its members enumerated |
| `RECON-TRACKED-FILES-COUNT` | "Tracked files at base: 2376" vs `git ls-tree` = 2445 | **CLOSED** - `wave9-recon.md:32` reads 2445 with the deriving command inline; independently re-confirmed: `git ls-tree -r --name-only f397ce4 \| Measure-Object` = 2445 |

Neither is counted as closed on the strength of a claim; both are closed because
the current tree was re-measured.

## Unverified at PREP - production enablement preconditions

These are **not** findings and **not** verified-complete. They are things that
cannot exist until implementation, and each is a gate on production enablement -
never a reason to declare the PREP clean.

| Precondition | Why it cannot be verified in PREP | Where it is recorded |
|---|---|---|
| `KIND_FLOOR`, `EFFECT_TABLE`, `OPERATION_TABLE` completeness | They are Wave 9-**owned data** that does not exist yet. The risk derivation fails closed to the `FINANCIAL` ceiling on any token they do not classify, which is correct but operationally blocking: an objective touching an unclassified token is invalid unless its budget is `FINANCIAL`. Until the tables cover every `kind`/`effect`/`operation` token present in the canonical registry, no real capability can be classified normally | `wave9-objective-contract.md` §3.2, §3.5; enablement precondition alongside `WAVE8_CERTIFIED=YES` |
| Paper (simulation) provider contract | Named by migration step M9 but has no interface, no state model, no fixture contract. Every L4 test and eval dimension D9 rest on it - the test count lives in `wave9-test-plan.md` §1, not here. Until it is specified, "no test can reach a real exchange" (L4-24) is a disclosed gap rather than an enforceable property | `wave9-financial-execution-prep.md` §7.0.1 |
| Wave 8 certification | `WAVE8_CERTIFIED=YES` is required before Wave 9 production. At PREP the census oracle was still being repaired, so `FINAL_CENSUS = 0/0/0` is unmet | `wave9-wave8-compatibility-gate.md`; `wave9-prep-report.md` §5.4 |

`W9_PREP_READY=YES` may be asserted once a round against the newest candidate
returns `P0=0, P1=0, P2=0` for **all twelve scopes**. It does not imply any
precondition above is satisfied, and it never enables production.

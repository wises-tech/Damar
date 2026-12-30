TARGET_SHA=d6dbea5af52ff3e00e7f2a85492891ac5263f42c
TREE_MUTATED=NO

P0=0
P1=0
P2=8
ADVISORY=5

W9_PREP_ARCHITECTURE_CLEAN=YES
W9_FINANCE_PREP_CLEAN=NO
W9_W8_DEPENDENCY_GATE_CLEAN=YES
W9_PREP_READY=NO

```
SEVERITY: P2
ID: DOC-COMMITSEQ-12
FILE/SECTION: docs/wave9/wave9-prep-report.md:33-42 (┬º1 Coordinates, "PREP commit sequence")
FAILURE MODE: The report's own commit enumeration lists 8 commits and presents it as the branch's PREP
  sequence. The branch has 12 commits. The four omitted commits include the three that delivered the
  Wave 8 gate, the audit prompt and the report itself (3b61c90), plus the freeze record (8699488) and
  both audit-repair commits (fb04ec0, d6dbea5). A reader reconstructing PREP history from the report
  gets a false sequence, and the two repair rounds are invisible in it. Same class as DOC-COUNT-06..11
  (a stated set disagreeing with the rows/history beneath it), i.e. the class the round was told to
  hunt; the "eight commits" instance was claimed repaired but the enumeration is still 8.
PROOF: `git rev-list --count f397ce4..HEAD` -> 12. `git log --oneline f397ce4..HEAD` -> d6dbea5,
  fb04ec0, 8699488, 3ffff04, bb78a0b, 3b61c90, 75da8da, 1b951af, 234b1ee, 5ec86ae, 0b4edb9, d36cab6.
  Report lists only d36cab6, 0b4edb9, 5ec86ae, 234b1ee, 1b951af, 75da8da, bb78a0b, 3ffff04.
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: None needed beyond updating the enumeration to the 12 commits actually on the branch
  (or deleting the enumeration and keeping the END_SHA-defined-as-tip convention it already states).
RECOMMENDED DIRECTION: Replace the 8-item list with the current branch history, or make it explicitly
  "commits 1-6 as originally delivered" plus the repair commits.

SEVERITY: P2
ID: FIN-UNGOVERNED-COUNT-7
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md:153-154 (┬º2.1 Counts)
FAILURE MODE: `UNGOVERNED 6` is followed by an enumeration of seven items ("the three above" = the three
  EXECUTION_CAPABLE entries, + crypto_bot_create, + cryptoBotService createBot, + its tick handler,
  + cryptoController.setConfig). The classification table independently carries seven rows whose class
  contains UNGOVERNED. The stated count is one lower than both the enumeration and the table. Under-
  counting the ungoverned execution surface is the wrong direction for this document.
PROOF: :153 `UNGOVERNED            6   (the three above + crypto_bot_create + cryptoBotService`
  :154 `createBot + its tick handler + cryptoController.setConfig)` = 3+4 = 7. Table rows carrying
  UNGOVERNED: :132 (placeSpotOrder/placeFuturesOrder), :134 (crypto_confirm_order), :135
  (crypto_cancel_order), :136 (crypto_bot_create), :137 (cryptoBotService.createBot), :138 (tick
  handler), :140 (cryptoController) = 7.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Correct the count to 7 (or drop the parenthetical to a named list and state the count
  from the list).
RECOMMENDED DIRECTION: Re-derive ┬º2.1 from the table rows mechanically, as ┬º4 of the matrix does.

SEVERITY: P2
ID: FIN-THREATS-COUNT-15
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md:327 (┬º6 Threat model)
FAILURE MODE: "Fifteen required threat classes" heads a table with 20 numbered rows (1-20). The same
  document is described as "20 threats" in docs/wave9/wave9-prep-report.md:80. Two documents disagree
  and one of them contradicts its own table. A reader auditing financial threat coverage by the stated
  number would believe five classes exist that they cannot find.
PROOF: :327 `Fifteen required threat classes, each with the control that addresses it.`; rows :332-351
  are numbered 1..20; `([regex]::Matches($sec,'(?m)^\|\s*\d+\s*\|')).Count` = 20; prep-report :80
  `| 9 | \`wave9-financial-execution-prep.md\` | full inventory, FinancialActionIntent, 20 threats |`.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Set the heading to the actual row count (20) and cross-check against prep-report ┬º2.
RECOMMENDED DIRECTION: Count-free heading, or 20.

SEVERITY: P2
ID: RECON-TESTS-DIRCOUNT-44
FILE/SECTION: docs/wave9/wave9-recon.md:181 (┬º4 EXISTING_TESTS)
FAILURE MODE: `tests/` contains 44 directories at base" is wrong on both plausible readings: 43 direct
  subdirectories, 65 recursively. No reading yields 44. A reconnaissance fact used to size the test
  landscape is unverifiable as written.
PROOF: `(Get-ChildItem tests -Directory).Count` -> 43; `(Get-ChildItem tests -Recurse -Directory).Count`
  -> 65; `git ls-tree -r --name-only f397ce4 tests | <top-level dirs, unique>` -> 43.
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: Correct to 43 (direct) or state 65 (recursive), naming which.
RECOMMENDED DIRECTION: Use `git ls-tree` at the base SHA and state the depth of the count.

SEVERITY: P2
ID: AUDITPROMPT-STALE-COUNTS-18-13
FILE/SECTION: docs/wave9/wave9-claude-audit-prompt.md:123 and :74/:124 (┬ºI, ┬ºC)
FAILURE MODE: The delivered audit prompt instructs its auditor to check "the ┬º3 18-row invariant
  traceability table" - the table has 23 rows and states "23 invariants, 23 rows" (test-plan:275-301).
  It also twice refers to "the other 13 documents" while the artifact set is 15 files, so excluding the
  prompt itself leaves 14. DOC-FILECOUNT-01 repaired the "14 files" line at :23 but left these
  arithmetic statements stale, which is the "changed wording, left the inconsistency" case.
PROOF: :123 `- Is \`wave9-test-plan.md\` ┬º3's 18-row invariant traceability table actually`; test-plan ┬º3
  table has 23 rows and :301 `Completeness check: 23 invariants, 23 rows, no invariant without a test.`
  :74 `find any Wave 8 dependency in the other 13 documents that R1-R9 missed.` and :124
  `complete - i.e. does every invariant named anywhere in the other 13 documents`.
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: Update to 23 rows / 14 documents.
RECOMMENDED DIRECTION: Make the prompt count-free or re-derive both numbers.

SEVERITY: P2
ID: PREP-OBJ-SEPS-4
FILE/SECTION: docs/wave9/wave9-prep-report.md:76 (┬º2 Deliverables, row 5)
FAILURE MODE: The self-check column for wave9-objective-contract.md claims "4 separations". The
  contract states seven distinctions (┬º1: DESIRE/OBJECTIVE/GOAL/PLAN/CAPABILITY/MODEL OUTPUT/PROVIDER
  RESULT) and its own ┬º7.5 is headed "Four of the seven separations". The deliverable summary's count
  disagrees with the artifact it summarises and with the same document's other sentence.
PROOF: :76 `| 5 | \`wave9-objective-contract.md\` | 4 separations, 5-property promotion rule |`;
  objective-contract :9-19 lists 7 lines; :341 `### 7.5 Four of the seven separations, made concrete`.
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: State "7 separations" (or "7 separations; 4 new") in the deliverable row.
RECOMMENDED DIRECTION: Re-derive counts in the deliverables table from the artifacts.

SEVERITY: P2
ID: PREP-AUTHTOKENS-REPAIR-CLAIM
FILE/SECTION: docs/wave9/wave9-prep-report.md:443 (┬º10 Independent audit log, DOC-AUTHTOKENS-03)
FAILURE MODE: The repair record asserts "all three now name INTENT_AUTHORITY_TOKENS, reproduce the
  full 26". Only two do; the third explicitly declines to reproduce the list ("not re-listed here").
  The repair is materially different from the record of it, and the record is what round 3 is told to
  verify. The underlying defect class is closed (all three name the canonical set and import rather
  than hand-copy); the claim about them is not.
PROOF: open-world-contract :80-90 reproduces 26 tokens; objective-contract :225-234 reproduces 26;
  financial-execution-prep :283-284 ``INTENT_AUTHORITY_TOKENS` in `src/action/intent.js` - 26 tokens at
  the PREP base SHA, not re-listed here``; prep-report :443 "reproduce the full 26".
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: Either reproduce the 26 in the finance document or amend the repair record to
  "two reproduce; the third cites the import and deliberately does not re-list".
RECOMMENDED DIRECTION: Prefer the second; the finance document's choice is the safer one.

SEVERITY: P2
ID: MATRIX-MANAGERB-WIRED-LINE
FILE/SECTION: docs/wave9/wave9-dependency-matrix.md:33 and :37 (S2, S6)
FAILURE MODE: Both rows cite `managerBootstrap.js:1088` as the production-wiring line for lane3
  (CanonicalCapabilityExecution) and lane4 (Verification). 1088 is lane2. lane3 is 1089 and lane4 is
  1090. S1's own row correctly gives the range 1082-1094, so the file contradicts itself on the same
  composition block, and Scope 4/12 require cited line references to be exact.
PROOF: managerBootstrap.js:1088 `lane2: createCanonicalActionFacade(),`; :1089 `lane3:
  createCanonicalActuationFacade(),`; :1090 `lane4: createCanonicalVerificationFacade(),`. S2 row:
  "Production-wired at `managerBootstrap.js:1088`"; S6 row: "production-wired
  (`managerBootstrap.js:1088`)".
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: Cite 1089 (S2) and 1090 (S6), or the range 1088-1090 for both.
RECOMMENDED DIRECTION: Use the three-line range; it is the accurate unit.

SEVERITY: ADVISORY
ID: TOKEN-LIST-EXACT-MATCH-GAPS
FILE/SECTION: docs/wave9/wave9-open-world-contract.md:84-90, docs/wave9/wave9-objective-contract.md:229-238
FAILURE MODE: The rejection lists are matched exactly, not by substring: `INTENT_AUTHORITY_TOKENS` is
  consulted with `.has(String(key).toLowerCase())`, so only whole key names match. Authority-shaped
  names that contain but do not equal a token - e.g. `entitlement`, `entitlements`, `delegated`,
  `signer`, `witness` - are in neither the 26-token canonical set nor Wave 9's added list, and so are
  accepted. Exposed here, inherited from the substrate; a Wave 9 contract could name them explicitly.
PROOF: src/action/intent.js:135 `return INTENT_AUTHORITY_TOKENS.has(String(key).toLowerCase());`;
  intent.js:51-57 frozen set of 26; open-world-contract:85-89 and objective-contract:230-234 reproduce
  that set as the rejection basis; neither document's extra list contains the names above.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Name the substring/prefix class in ┬º2.1 so implementers do not assume containment.
RECOMMENDED DIRECTION: State the matching rule (exact key, lower-cased) and add the delegation-shaped
  names to the Wave 9 extra set.

SEVERITY: ADVISORY
ID: FIN-SECRET-LIST-CAVEAT
FILE/SECTION: docs/wave9/wave9-financial-execution-prep.md:289-295 (┬º4.2)
FAILURE MODE: The enumerated secret-shaped additions are apiKey, secret, privateKey, mnemonic,
  seedPhrase, password, token, bearer, authtoken, accesstoken. With exact-key matching, sibling forms
  such as `apiSecret`, `secretKey`, `passphrase`, `refreshToken`, `keystore`, `privateKeyPem` match
  none of them. The document's own rule - "a missing token is an accepted token" - is what makes this
  worth naming.
PROOF: :290-291 quoted list. Caveat: the same paragraph says the additions sit "on top of the imported
  authority set and the secret set"; I could not read the unnamed existing secret set, so the omission
  is only demonstrable against the list as written.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Name the imported secret set explicitly (as the authority set now is) or list the
  common variants.
RECOMMENDED DIRECTION: Import the secret-token set the way the authority set is now imported.

SEVERITY: ADVISORY
ID: PROVIDER-DEGRADED-CONDITIONAL
FILE/SECTION: docs/wave9/wave9-provider-abstraction.md:87-100 (┬º3.1)
FAILURE MODE: `DEGRADED` is the only state whose usability is conditional ("Usable only if the node
  tolerates it"), and the tolerance decision is delegated to the node with no contract for who
  declares tolerance or how it is checked. Every other state has a determinate disposition. Scope 7
  asks for a state that could be read as usable when it is not; this is the one.
PROOF: :94 `| \`DEGRADED\` | reachable, but slow/partial/rate-limited | Usable only if the node
  tolerates it; recorded either way. |`.
ARCHITECTURAL IMPACT: contained
TEST/DOC GAP: Add the tolerance declaration to the node/plan contract, or make DEGRADED non-usable
  without an explicit per-node acknowledgement.
RECOMMENDED DIRECTION: Require a plan-level `toleratesDegraded` acknowledgement, fail closed otherwise.

SEVERITY: ADVISORY
ID: MATRIX-LEGEND-LETTER-S5
FILE/SECTION: docs/wave9/wave9-dependency-matrix.md:70 and :80 (┬º1.2)
FAILURE MODE: The lane matrix legend defines `B` = BLOCKED, but S5 is classified FROZEN, closed in
  ┬º1.1 (:35) and is marked `B` at L4 Finance. Read as a class, this contradicts S5's own class; read
  as "the lane's need is blocked", it is correct but indistinguishable from a class cell.
PROOF: :70 `Legend: **F** FROZEN, ... **B** BLOCKED`; :35 `| S5 | ... | **FROZEN, closed** |`;
  :80 `| S5 Kind vocabulary (closed) | - | - | S | **B** | - | S | - | S |`.
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: Use `F` for the substrate and a separate marker, or a footnote, for the gated L4 need.
RECOMMENDED DIRECTION: Distinguish substrate class from lane-need state in the legend.

SEVERITY: ADVISORY
ID: OBS-BRANCH-DRIFT-STILL-LIVE
FILE/SECTION: docs/wave9/wave9-wave8-compatibility-gate.md:97, docs/wave9/wave9-prep-report.md:198
FAILURE MODE: Both documents call `6a2a25c` "the newest Wave 8 lane head". The newest head is now
  `fd103c0` on the same branch, 120 commits ahead of base (not 116). The documents disclose that lane
  heads are live observations, so the finding is bounded - but as literally written the sentence is
  false, and recon ┬º6.2's own table (:378) still carries 116.
PROOF: `git rev-parse feat/w8-l4-embodiment-fabric` -> fd103c04f7ae2b2894f2116e16df92943cce90e7;
  `git rev-list --count f397ce4..feat/w8-l4-embodiment-fabric` -> 120; recon:378 records 116/`6a2a25c`.
ARCHITECTURAL IMPACT: none
TEST/DOC GAP: None required; the drift disclosure already covers it.
RECOMMENDED DIRECTION: Say "the head observed at PREP time" wherever a head SHA is named.
```

VERIFIED_CLAIMS:
- `git rev-parse HEAD` = d6dbea5af52ff3e00e7f2a85492891ac5263f42c (equals TARGET_SHA). `git status --short` produced no output: tree clean, unstaged/untracked/staged all empty. TREE_MUTATED=NO.
- Scope 1 boundary: `git diff --stat f397ce4..d6dbea5` = 15 files, 5080 insertions, all `docs/wave9/*.md`; `git diff --name-only` lists exactly those 15 paths. No `src/**`, `tests/**`, `package.json` change. No production execution, finance execution, gate, CanonicalCapabilityExecution or replay change; no capability registered (nothing outside docs/ changed).
- DOC-FILECOUNT-01 CLOSED: `(Get-ChildItem docs/wave9 -File).Count` = 15; audit-prompt:23 says "(15 files)"; prep-report:97 says "15 files total".
- DOC-TRACE-02 CLOSED: recon:492-506 enumerates 15 design invariants; prep-report:311-327 reproduces the same 15; test-plan:251-301 has 23 rows and states "23 invariants, 23 rows"; recon:603 states the same 23 = 15 + SIMULATION != REALITY + 7 operational. The three counts agree; `PROVIDER AVAILABILITY != ASSUMED` now has row `L6-01, L6-02, A30`; the table states its own scope.
- DOC-AUTHTOKENS-03 partially closed (defect closed, record inaccurate - see P2 above): src/action/intent.js:51-57 holds exactly 26 tokens (authority, authorized, authorization, authorisation, permission, permissions, approved, approval, approve, ownerapproved, owner, admin, administrator, root, superuser, grant, granted, trusted, trust, privilege, privileged, role, roles, canexecute, allowed, allow). open-world-contract:85-89 and objective-contract:230-234 reproduce all 26 exactly.
- DOC-CITATION-04 CLOSED: `tests/cognition/accSecurityBoundary.test.js` appears nowhere in docs/wave9; `tests/cognition/accAutobiographySubstrateSecurity.test.js` exists and its `DEP-DIR` test is at line 167, matching prep-report:444.
- DOC-PATH-05 CLOSED: recon:98 cites `src/authority/ownerTrust/{provenance,reservation,continuity,proof,trustAuditGate}.js`; all five files exist in src/authority/ownerTrust.
- Every `src/**` path cited anywhere in the 15 documents exists: 62 distinct paths extracted with a strict regex (`src/...\.(json|js|mjs|ts)`) across all 15 files; Test-Path false for none. Note: a loose regex that matched `.js` inside `.json` produced two false "missing" hits (`manifest.json`, `cryptoSnapshot.json`); both files exist. No new missing path this round.
- Every stated count near or in a table heading, enumerated across all 15 documents (script counted rows per block and compared with nearby prose): the following matched - matrix 34 substrates / 34+34 rows; matrix ┬º4 STABLE 17, W8_PENDING 6, W9_OWNED 1, EXTERNAL 3, BLOCKED 6, FROZEN 1 (sums to 34); prep-report ┬º6 identical; finance ┬º1.3 8 methods, ┬º1.4 13 tools, ┬º1.5 4 tools, classification table 22 rows; open-world ┬º2 18 fields, ┬º4 14 termination classes, ┬º10 12 self-check rows; objective-contract ┬º2 14 fields; long-horizon ┬º2 8 state types, ┬º3 9 capabilities; provider ┬º3.1 8 states; capability-composition ┬ºA2 9 questions, ┬ºB2 5 node types, ┬ºB4 7 rules; test-plan L1 10 / L2 11 / L3 11 / L4 24 / L5 17 / L6 11 / L7 8 / L8 7, A1..A15 15, A16..A30 15, total 30 (matches prep-report:83); evaluation-plan 13 dimensions, 15 NOT_RUN cells, zero executed; threat-model 8 adversary classes, 41 TH- rows (matches prep-report:80 "8 adversary classes, 41 threats"); prep-report ┬º2 items 4 (18 fields/14 classes), 7 (8 state types), 8 (8-state machine), 10 (13 dimensions), 11 (8 classes/41), 12 (30 attacks/8 suites), 2 (34 substrates) all matched. Four mismatches found (UNGOVERNED 6/7, "Fifteen"/20, tests-44, "18-row"/23) - reported above.
- Planner seam citation: `managerBootstrap.js:1094` is `planner: null` inside the `deps` object passed to `composeManagerInternal({...})` in the bootstrap closure (1086-1095), with the cited comment at 1091-1093; architecture:66, capability-composition:277, prep-report:151 and matrix:44 all cite 1094 correctly. No document designs a planner that calls tools directly, bypasses the Manager, bypasses the gate, or constructs privileged execution: the only planner semantics present are S13 "canonical insertion point" (matrix:44) and capability-composition ┬ºB7/B9 (plan nodes are proposals routed through ActionIntent -> Gate -> CanonicalCapabilityExecution).
- Scope 2 architecture: no second authority, execution fabric, replay system, verification authority or audit authority is created anywhere in the 15 documents. capability-composition ┬ºB7:275-284 explicitly states "Nothing in L1 or L3 appears in that list", and ┬ºB2 restricts world-touching to `ACT` with a per-node gate. provider-abstraction grants providers no authority vocabulary (states are observations only, ┬º3.1-3.2). Canonical chain matches the real repository (matrix S1-S9 all resolve to existing files).
- Scope 3: `authorityReference` / `authorityContext` are defined as opaque references and forbidden from carrying a grant/token/signed claim/expiry/scope/subject (objective-contract:216-240, open-world-contract:62). No field in either contract is readable as a positive gate decision; externally-computed outputs (`spent`, `remaining`, `verified`, `presenceSatisfied`, `riskClassEffective`) are explicitly rejected as inputs (finance:297-300, open-world-contract:103-105). The 5-property promotion rule is a barrier with no DESIRE->execution edge (objective-contract:147-163). "risk class is derived, never assigned" is stated as a rule with a derivation basis (objective-contract:172-175, finance:276).
- Scope 4-7, 9, 11 found no architectural defect beyond the items reported: authority-window rule 6 is stated as a check preceding the next node's gate call and rule 3 makes window closure terminal (long-horizon:124-145); restart maps SUCCEEDED-without-ack to `AMBIGUOUS_PRIOR_EFFECT` (long-horizon:196-206); provider retry is refused on UNAUTHORIZED/GONE/POLICY_BLOCKED; credential design converges on `SecretRef`/vault with redaction (finance:265,289-295; provider:132-165); no Wave 9 document places a credential in model context.
- Scope 8 finance inventory and line numbers: every citation re-derived and exact - binanceTools.js:63/85/98/112/161/230/265/283/308/315/328/355/362 are exactly the 13 tool names, in the table's order; binanceService.js:132/149/191/208/217/238/269/278 are exactly the 8 methods; money/tools.js:20/46/68/105 are the 4 tools; server.js:211/215/424/425 are the monitor start, bot start, monitor stop, bot stop; aiRuntimeService.js:725 is the `binanceTools()` require. The autoExecute path is accurately described: cryptoBotService.js:56-61 validates `maxQuoteUsdt > 0` when autoExecute, and :120-127 places a spot order on `BELI`. ┬º2.1 READ_ONLY 9, ADVISORY 7, SIMULATION 0, EXECUTION_CAPABLE 3, LEGACY 0, DISABLED 4 all re-derive to their enumerations.
- Scope 10: `WAVE8_CERTIFIED = NO` and `FINAL_CENSUS = NOT 0/0/0` in the gate (:172-173), matrix:118 is the gate condition not a claim, and no document asserts `W8_FINAL_SHA`; the tokens `WAVE8_CERTIFIED=YES`/`FINAL_CENSUS=0/0/0` at gate:14-15 are the criteria under evaluation. Production remains gated: architecture:387, capability-composition:283, finance:372, prep-report:556. Base-SHA defence re-derived: `git merge-base --octopus <five W8 lanes>` = f397ce45480cb0fdd972e41914edcb132995a25e; heads a6c0e42 / 0da2dc6 / 2dd33cd / fd103c0 / defed1b with commits-ahead 14 / 63 / 20 / 120 / 25 - the first three and the FG-03 count match recon:375-379 exactly.
- Scope 11: test-plan:83 states the L4 suite uses only M9's paper provider and "No test may reach a real exchange", and L4-24 asserts it (:112); evaluation-plan status is zero executed with no pass cells; test-plan:3 states no test written or executed.
- Scope 12: `src/cognition/governed/` does not exist (Test-Path False, and no such directory anywhere in the tree) - the claim at recon:355, matrix:50, gate:69/231, threat-model:195 is correct. No pre-existing Wave 9 artifact: `git ls-tree -r --name-only f397ce4 | Select-String 'wave9|WAVE9'` returned nothing, consistent with recon ┬º2. Line references spot-checked: 31 verified exact (listed above) against 1 imprecise (matrix S2/S6) - see P2.
- `docs/wave9/` dependency-matrix classification counts and test-plan row/attack counts re-derived arithmetically - all match the documents that state them.

UNVERIFIABLE:
- Census contents (`152/62/4`) under `C:/Workspace/Damar-audit-evidence/wave7-10/wave8-audit/`: the directory and its files (`census-final-run1.json`, `census-final-run2.json`, `census-summary.txt`, `WAVE8_PROGRESS_LEDGER.md`, `toolbus-r1..r13`, `l4-r1..r8`, `iw1`, `census-r1`) were listed, but reading `census-summary.txt` and the final-run JSONs was refused in this session, so the numbers are unverified from the artifacts. The gate's own internal arithmetic is consistent, but it is the party under audit.
- `f397ce4`'s claim of being the Wave 7 `WAVE7_LOCAL_CERTIFIED = YES` SHA, the "94 commits behind" figure for `develop`, and the `feat/acc-c0` merge-base/247-behind claim: the Wave 7/8 evidence documents (`WAVE8_ENTRY_BARRIER.md`, `WAVE8_EXIT_STATE.md`, `WAVE7_*`) were not read in this session.
- The unnamed pre-existing "secret set" referenced by finance ┬º4.2 (`src/runtime/vault/redact.js` or similar): not read, so the ADVISORY on secret-shaped name coverage is demonstrable only against the list as written in the document.
- L4's 24 individual test rows and evaluation-plan ┬º3 fixture rows: not opened row-by-row (10+ L4 ids and all 8 lane headers verified, not every row's substance).
- capability-composition ┬ºB8/B9 bodies (beyond their headings and ┬ºB7): not fully read.
- prep-report's full text of the OBS-BRANCH-DRIFT-01 response (┬º10, lines ~446-448): read only in part, so I cannot confirm the exact disclosure wording.

MISSING_ADVERSARIAL_CASES:
- Durable-audit substrate unavailable at ACT time: no case covers the gate approving a node whose mandatory durable acknowledgement cannot be written (fail closed vs proceed). A10/A11 test replay of a persisted intent, not the write path's failure.
- Duplicate inbound provider event: A10/A11/A15 cover intent and order replay; nothing replays an inbound provider notification/webhook/observation into L1 or L7 to test idempotency on the observation side.
- Credential revocation or rotation mid-plan: nothing tests a `credentialRef` that resolves at prepare and fails at confirm, nor a provider that returns success and then is found inconsistent with a rotated credential.
- Compensation/rollback failure: compensation is a schema (matrix S7) and `compensationRef` is required for compensable nodes, but no attack covers a compensation that itself fails or is unverifiable after an already-observable effect.
- Success bound to the wrong account/asset: A3 covers malformed provider output and the verification policy asserts identity binding, but no case has a provider return a well-formed success for a different `accountRef`/`asset` than requested.
- Replan racing an in-flight ACT node: A26 covers budget TOCTOU across concurrent objectives; nothing covers a replan mutating `TaskState` while a node is past its gate evaluation but before its verification.
- Event-flood / rate abuse against L1 change detection: A25 attacks contract/plan payload bounds only; no case floods observations to test L1 back-pressure, dedup, or memory bounds.
- Locked/expired undertaking that must release reservations at cleanup: Scope 11 names cleanup; no attack or case id covers teardown of a paused/terminated undertaking holding budget or account reservations.
- Distributed clock skew: A27 covers a backward jump on one clock; no case covers skew between node clocks in the distributed routing path.
- Client-side silent degradation of the `DEGRADED` provider state (see ADVISORY PROVIDER-DEGRADED-CONDITIONAL): no case asserts a node that did not declare tolerance fails closed.

Caveat on that list: items covering L4's row-level substance may already exist inside the 24-row L4 table, which I did not open row-by-row; the listed gaps are ones where I found no case id, heading or attack row naming them anywhere in the 15 documents.

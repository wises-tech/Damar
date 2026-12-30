# DP R2 continuation — P2 closure record

Code candidate: `0e691a99` (R2C-1 `d85b29d2`, R2C-2 `0e691a99`). Start: `e95f06ab`.
Full evidence: `Damar-audit-evidence/web-dashboard/DAMAR_UIX_W5_DP_REPAIR_R2_CONTINUATION.md` (outside repo).

| Item | Disposition |
|---|---|
| P2-2 bridge validator | CLOSED. Behavioral probe (`fixtures/dpBridgeProbe.js`). Fixed Gate-fault recorded as DENY → now NOT_EVALUATED/BRIDGE_FAILED. |
| A7/A10/A11 | REFUTED_FINDING. 44 runs, 0 reproductions. Original first-run cause not identified. |
| P2-5 state filter | VALID_DEFER, non-blocking. O(n) scan; bounded memory/response; 5000+5000 verified on memory and SQLite. |
| P2-6 forge ledger | HARNESS_FAILURE, non-blocking. Wave8 suite now isolates `DAMAR_USER_PLUGINS`. |
| purposeSensitivity (R2C2) | CLOSED. Caller hint ratchets up only (`resolvePurposeSensitivity`). Missing/unknown/malformed hint = SECRET. Canonical NORMAL only via injected `purposeClassifier`; none wired in production, so raw purpose stays redacted. Authority paths = 0. Red→green: `tests/uix-w5/dpPurposeOwnership.test.js`; validator probe `fixtures/dpPurposeProbe.js`. |

Candidate: YES, pending fresh independent re-audit. Not certified, not frozen.
Whole suite ×2: 4780 total / 4747 pass / 26 known Windows-sandbox fail / 7 skip, identical failure set.

## R2C2 purpose privacy ownership

CALLER PRIVACY LABEL != CANONICAL PRIVACY TRUTH. MODEL PRIVACY LABEL != CANONICAL PRIVACY TRUTH. SURFACE PRIVACY LABEL != CANONICAL PRIVACY TRUTH.

- Owner of effective purpose sensitivity: `src/approval/domain.js` `resolvePurposeSensitivity(requirement, callerHint, purposeClassifier)`, run once at creation and stored as `purpose_sensitivity`. Every surface read (get/list/page/cross-instance/reopen) uses that stored value.
- `effective = max(canonical, callerHint)`. Canonical = trusted `purposeClassifier` injected at composition time (not per request). No classifier, throwing classifier, or non-canonical value => SECRET.
- Caller hint: missing, malformed, unknown or case-variant => SECRET. NORMAL can never lower the canonical result.
- Missing/untrusted purpose classification defaults to redacted.
- Authority paths reading purpose sensitivity: 0. It does not feed the Gate, requirement identity, approval identity, or state.
- Known residual: no production classifier exists yet, so raw purpose is always redacted in production until the RI slice wires a canonical source.

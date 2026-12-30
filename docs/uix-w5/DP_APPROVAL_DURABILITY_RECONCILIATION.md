# DP Approval Durability and Restart Reconciliation

APPROVAL_DURABILITY_CLASS = DURABLE_VIA_CANONICAL_ACC_KV.

Records persist in the repository-native ACC KV store (`src/approval/store.js`: keys `approval:rec:<id>`, `approval:index`, `approval:byreq:<requirementId>`), the same substrate as mission. No executable callback, closure, serialized plan, branded requirement, or confirmation evidence is ever persisted (DP 31, 33). The live binding to frozen HC (branded requirement + opaque continuationId) lives in a PROCESS-LOCAL Map, mirroring HC's PROCESS_LOCAL_NON_DURABLE suspension.

## Restart truth (DP 30, 32, 35)
After restart the durable approval record survives, but the process-local HC continuation does NOT. A durable approval therefore MUST NOT resume execution or fabricate a continuation. On any decision attempt (or `reconcile`), a PENDING record with no live binding becomes STALE (stale_reason = ORPHANED_REQUIREMENT_NO_LIVE_HC_CONTINUATION) — fail closed. Fresh authority evaluation is required to proceed; DP creates no second authority-continuation system (DP 34).

## Crash scenarios
- Before decision (35): record may remain PENDING; after restart it is orphaned -> STALE; no automatic execution; never reported completed.
- After APPROVE, independent of HC re-evaluation (36): the APPROVED record is historical truth only; authority_result is not execution authority; re-deciding is idempotent (terminal) and never a fresh ALLOW.
- After HC ALLOW (37): execution replay is NOT solved here. UNCERTAIN PRIOR EFFECT != SAFE TO RETRY remains owned by the pre-existing canonical replay ledger.

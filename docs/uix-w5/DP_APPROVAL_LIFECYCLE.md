# DP Approval Lifecycle

## States
PENDING (non-terminal) -> one terminal state: APPROVED, DENIED, EXPIRED, STALE, CANCELLED, SUPERSEDED.

CONSUMED/AUTHORITY_REEVALUATED is represented as a FIELD, not a state: `authority_result` in {PENDING, ALLOW, DENY} plus `verification_result` carry the re-evaluation outcome. A separate state would duplicate that truth, so it is intentionally omitted (DP 14: use only states required).

## Transition table
| From | To (allowed) |
|---|---|
| PENDING | APPROVED, DENIED, EXPIRED, STALE, CANCELLED, SUPERSEDED |
| any terminal | (none) |

## Meaning (DP 15-18)
- PENDING: a human decision is still required. Not authorized, not acting, not executed.
- APPROVED: ONLY that a valid human decision was recorded. NOT Gate ALLOW, NOT execution.
- DENIED: refused. No positive HC evidence, no execution projection.
- EXPIRED: the requirement window (expiresAtMs) elapsed before a decision.
- STALE: the HC binding is unusable (intent/policy revision changed, requirement replaced, op cancelled/superseded, or the process-local HC continuation is gone after restart).
- CANCELLED / SUPERSEDED: the governed operation was cancelled or superseded at source.

## Terminality (DP 19)
Terminal is permanent. A resolved approval never returns to PENDING; a late conflicting decision raises `ALREADY_RESOLVED` and cannot rewrite the resolution.

## Decision command (DP 20-22)
`decide({ approvalId, decision: APPROVE|DENY, expectedRevision?, actor?, authenticationEvidence?, confirmationProof?, idempotencyKey? })`. `expectedRevision` is an optimistic stale guard. Unknown decisions fail closed. Concurrent decisions on one approval_id serialize to exactly one canonical outcome.

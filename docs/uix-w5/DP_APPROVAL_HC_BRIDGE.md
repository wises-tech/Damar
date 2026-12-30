# DP Approval -> HC Evidence Bridge

## Flow (DP 23)
Approval Domain -> validated APPROVE decision (records state=APPROVED first; APPROVED != ALLOW) -> `ownerTrust.humanConfirmation.confirm({ requirement, proof })` yields frozen-HC confirmation evidence -> `manager.resumeConfirmation({ continuationId, authenticationEvidence, confirmationEvidence })` -> canonical Authority Gate RE-EVALUATES every hard constraint -> ALLOW / DENY. Only a fresh ALLOW reaches `executeAuthorizedAction`.

Forbidden and absent: APPROVED -> execute, APPROVED -> ALLOW. DP mints no evidence itself and produces no ALLOW; it hands a live Owner proof to the sealed composition, which is single-use per requirement.

## Evidence binding (DP 25)
Evidence is the frozen-HC object keyed in the composition WeakMap, bound to requirementId, intentId, intentRevision, grantRevision, policyId, policyRevision, expiresAtMs. DP never broadens confirmation scope. A since-changed intent/grant/policy/generation, or a revoked grant, re-evaluates to DENY even with valid evidence — proof that evidence is not authority.

## Denial (DP 24)
DENY records a terminal refusal and submits NO evidence; the Manager suspension is left to its canonical TTL sweep. No execution.

## No standing approval (DP 26)
Per-intent, single-use, revision-bound, policy-bound. No session-wide / always-allow / standing grant is introduced.

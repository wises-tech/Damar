# DP Canonical Approval Domain

One canonical owner: `src/approval/domain.js` -> `createApprovalDomain({ store|acc, ownerTrust, manager, clock, audit })`, exported frozen from `src/approval/index.js`. `AUTHORITY_SOURCE_COUNT` stays 1.

## Owns
Approval identity, human-decision lifecycle, requirement correlation, decision state/provenance, staleness, expiry, durability, the surface-safe read model, audit correlation, and HC evidence production AFTER a valid canonical decision.

## Is NOT
Not an authority source, not an execution owner, not an actuator, not a mission owner, not the notification owner. APPROVAL != AUTHORITY, APPROVED != AUTHORIZED, APPROVED != EXECUTED.

## Creation (DP 11-13)
Only `createFromSuspension(managerResult)` creates an approval, and only for a canonical frozen-HC SUSPENDED / OWNER_CONFIRMATION_REQUIRED result with `isCanonicalConfirmationRequirement(confirmationRequirement)` true. No surface flag, model output, tool name, or risk score can mint one. Identity is stable: a second delivery of the same requirement returns the same `approval_id` (store `byRequirement` back-reference).

## Identity (DP 10, 13)
`approval_id` (`apr-<uuidv4>`) is store-owned and survives surface disconnect/reconnect, multiple observers and process restart. `approval_id` REFERENCES `confirmation_requirement_id`; never one value.

## Read model (DP 27-28)
`canonical_approval_read_model`: approval_id, confirmation_requirement_ref, state, authority_result, verification_result, capability_ref, scope, purpose, risk, effect, source_ref, created_at, expires_at, decision_at, revision, stale_reason. No principal, no intent arguments, no confirmation evidence, no owner proof, no authority digests.

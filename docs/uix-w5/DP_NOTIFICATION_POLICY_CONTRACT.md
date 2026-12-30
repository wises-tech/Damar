# DP Notification Policy Contract

THE single canonical policy owner: `src/notification/policy.js` -> `classify({ sourceKind, event, severity })`. It lives in the domain, NOT in Presence or the Dashboard (DP 43).

## Levels
NONE < AMBIENT < NORMAL < HIGH < INTERRUPTIVE. The result is the MORE salient of the source rule and the severity floor, so an escalated severity raises attention. `severity: "none"` is an explicit suppression signal -> NONE (no notification).

## Source rules (existing product semantics)
- approval: pending -> NORMAL, resolved -> AMBIENT (a pending approval needs a human decision).
- security_incident (DCD rides this canonical entity type): confirmed/detected -> INTERRUPTIVE, else HIGH.
- mission / coding_mission: completed/failed -> NORMAL, else AMBIENT.
- device / provider: error/offline -> HIGH, else AMBIENT.
- default -> NORMAL.

## Salience is not authority (DP 44)
URGENT != AUTHORIZED, SECURITY_CRITICAL != EXECUTION_PERMISSION, HIGH_ATTENTION != AUTHORITY.

# DP -> W5-RI Handoff

DP delivers two canonical, surface-independent domains on top of frozen HC. It does NOT mount production surface bridges — that is W5-RI and remains stopped.

## Ready for RI to compose
- Approval: `createApprovalDomain({ store|acc, ownerTrust, manager, audit })`. RI wires `createFromSuspension` to the point where the Manager returns a SUSPENDED result, exposes the surface-safe read model through the canonical W4 query/read-model + subscription foundation, and routes a surface `approval.decide` command (existing `APPROVAL_DECISION` kind / `approval.decide` operation on `/api/ui/commands`) to `decide`. The surface supplies `authenticationEvidence` and the Owner `confirmationProof`.
- Notification: `createNotificationDomain({ store|acc })`. RI calls `emitSource` from canonical source-domain events and projects via the existing `notificationProjection`; read/ack/dismiss/resolve route to the domain.

## RI must NOT
Make Approval or Notification authoritative; let APPROVED execute directly; assume a process-local HC continuation survives restart; create a surface-specific canonical store; or introduce a second command bus / entity-reference model / query cache.

## Still open for RI / later phases
Production `/api/ui/commands` server owner; browser/Presence mounting; mission production read bridge; a durable Manager-suspension store if suspensions must survive restart (today: fail closed on restart).

# DP Canonical Surface Notification Domain

One canonical owner: `src/notification/domain.js` -> `createNotificationDomain({ store|acc, clock, audit, ttlMs })`, exported frozen from `src/notification/index.js`.

## Owns
Notification identity, policy/result lifecycle, source references, salience, sensitivity, the surface-safe read model, cross-surface continuity, dedup/coalescing, durability.

## Is NOT
Not an authority source, not a source-domain owner, not an execution owner. NOTIFICATION != AUTHORITY, SALIENCE != AUTHORITY, SOURCE DOMAIN != NOTIFICATION.

## Identity (DP 41-42)
`notification_id` (`ntf-<uuidv4>`) is stable and store-owned; it is NOT derived from DOM state, surface session, render index, timestamp alone, or a toast key. The source is referenced by a canonical W4 entity reference (`approval:<id>`, `mission:<id>`, `security_incident:<id>`, `device:<id>`, `provider:<id>`), never duplicated as mutable source state.

## Read model (DP 55)
`canonical_notification_read_model`: notification_id, source_ref, source_event, state, delivery_state, acknowledgement_state, urgency (salience level), severity, privacy_sensitivity, summary (redacted unless revealed), target_surfaces, coalesce_count, revision, created_at, last_event_at, expires_at. No raw secret values.

## Actions (DP 56)
Inspect/read-model only plus lifecycle transitions. A notification NEVER executes an actuator, approves an approval, or performs a mission action.

## Privacy classification contract (UIX-W5-DP R4)
- Producers MUST classify `privacySensitivity` explicitly (`NORMAL`, `SENSITIVE`, or `SECRET`) whenever they know it.
- Omission is fail-safe, never a public-data assertion. A missing, `undefined`, `null`, malformed, unknown, or non-canonical-case label is classified `SECRET`. RI must not depend on omission meaning `NORMAL`.
- Only an explicit canonical `NORMAL` may surface the raw summary. Labels only ratchet up (`NORMAL < SENSITIVE < SECRET`); a later omitted or weaker label never downgrades a record.
- Privacy classification never affects Authority, Approval, HC, execution, verification, or risk authorization.

## Transaction membership (UIX-W5-DP R4)
ACC/DP writes go through `acc.transact(tx => ...)`, whose `tx` is the only way to join the span. Async context confers no ownership. A plain ACC or `Database` call made inside an open span fails with `UNSCOPED_DB_CALL_DURING_ACTIVE_TRANSACTION` before touching the database, so it is never acknowledged and then rolled back. Calls from outside the span wait until COMMIT or ROLLBACK. Nested spans fail with `DB_SPAN_REENTRANT`. A `tx` capability fails with `TX_CAPABILITY_EXPIRED` after its span completes.

## Source occurrence contract (UIX-W5-DP R3C)
Every notification-producing source supplies, for each occurrence:
- `sourceOccurrenceId`: the source's identity for that occurrence (correlation only).
- `sourceOccurrenceSequence`: a source-owned, monotonic integer generation per canonical source stream `(entity_type, entity_id, source_event)`. Integer >= 1.
- `occurredAt`: when it happened. Metadata only.

Rules:
- Notification never derives, generates or defaults the sequence (`Date.now()`, counters, notification counts, ids and `occurredAt` are all forbidden as sources). A missing sequence throws `SOURCE_OCCURRENCE_SEQUENCE_REQUIRED`; an invalid one throws `INVALID_SOURCE_OCCURRENCE_SEQUENCE`. Both fail closed before any state is touched.
- Strict monotonic delivery per stream (no out-of-order support is claimed; the existing source contracts do not require it). `sequence < high-water` is stale and rejected. `sequence == high-water` with the same id is an exact replay (coalesced while live, rejected once compacted). `sequence > high-water` with a new id is accepted at any `occurredAt`.
- One-to-one binding: an id maps to exactly one sequence and a sequence to exactly one id, per stream. A violation throws `SOURCE_OCCURRENCE_IDENTITY_CONFLICT` and creates nothing.
- The high-water is written in the same `acc.transact` as the admitted notification. A rolled-back admission advances nothing. The high-water is never pruned while its stream exists, so storage is O(source streams), not O(occurrences). Compaction removes terminal records and their tombstones, but never a high-water.
- Known limit: an id reused for a later sequence is rejected only while its tombstone or the stream's current high-water still names it. Sources must mint a fresh id per occurrence (Approval does, see below).

Approval source (the concrete DP source): `approvalOccurrence(approval)` (`src/approval/domain.js`) binds each approval `revision` to one occurrence: `sourceOccurrenceId = <approval_id>:<revision>`, `sourceOccurrenceSequence = revision`. The revision is already the approval's canonical monotonic counter (1 at creation, +1 per recorded transition).

### RI obligation (must hold for every source integrated during RI)
Every notification-producing source integrated during RI MUST supply `sourceOccurrenceId`, `sourceOccurrenceSequence` and `occurredAt`. The sequence MUST be source-owned and monotonic per canonical source stream. Missing or invalid sequence fails closed. RI MUST NOT synthesize the sequence in UI or surface code, and MUST NOT derive it from `occurredAt`, a timer, a random value or a notification count.

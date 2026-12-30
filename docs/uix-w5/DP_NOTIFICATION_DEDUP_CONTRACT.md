# DP Notification Dedup / Coalescing Contract

Occurrence identity: `entity_type + entity_id + source_event + sourceOccurrenceId`. Persisted in the ACC KV store as `notification:dedup:<identityKey>` where `identityKey` is a SHA-256 over the JSON-encoded parts (never free-text concatenation). `occurredAt` is metadata and is NOT part of the identity.

Anti-replay fence: per canonical source stream `(entity_type, entity_id, source_event)`, the ACC KV store holds one high-water `notification:seq:<streamKey> -> { sequence, occurrence_id, dedup_key }`. See "Source occurrence contract" in `DP_CANONICAL_NOTIFICATION_DOMAIN.md`.

## Rules (DP 53)
- Same source + same semantic event, same level/severity: coalesce (increment `coalesce_count`, update `last_event_at`, no new notification). No flood.
- Same source + same event, changed level/severity: UPDATE the same notification in place (bump revision, raise salience). Not collapsed into silence, not a new flood.
- Distinct source events: distinct notifications.
- Exact replay of a LIVE occurrence (same id, same sequence): coalesced into that occurrence; a TERMINAL one is returned unchanged, never resurrected (DP 54).
- Replay with a sequence at or below the stream high-water: rejected (`null`), even after the notification record and its tombstone have been compacted away. Rejection never depends on tombstone age.
- Same id with another sequence, or same sequence with another id: `SOURCE_OCCURRENCE_IDENTITY_CONFLICT`, nothing created.

## Durability / restart (DP 54)
The dedup index and the high-water are durable and are committed in the same ACC transaction as the notification they admit. After a restart a re-fired source event maps to the same notification, or is rejected by the high-water. It never creates a duplicate or resurrects a resolved one.

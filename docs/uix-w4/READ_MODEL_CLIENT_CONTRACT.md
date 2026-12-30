# Read-model client contract

`ReadModelClient` normalizes snapshot responses into loading/ready/empty/stale/unknown/degraded/failed semantics with freshness, `as_of`, revision, cursor, provenance, redaction, and request ID. `QueryCache` deduplicates reads and marks stale data explicitly. Cache hit is never treated as current verified fact.

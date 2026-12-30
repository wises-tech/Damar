# Privacy projection

NORMAL_DISPLAY uses only bounded allowlisted fields. SENSITIVE_REDACTED removes message content, mission title/activity and approval effect; notification sensitivity is checked individually. USER_REVEALED is an explicit local presentation choice, not authentication. Collapse, hide and navigation revoke it.

Ambient/Compact never render transcripts. Unknown fields, vault values, system messages and unknown voice-state strings are excluded. The production cache loader sanitizes the existing voice status before cache insertion and drops error copy. It does not cache provider credentials or secret configuration. No localStorage/sessionStorage persistence is introduced.

Projection tests cover global sensitivity, per-notification sensitivity and unknown-field exclusion. Full DOM/cache/log secret audit, reveal focus behavior and canonical metadata integration remain pending; zero full-wave exposure violations are not certified.

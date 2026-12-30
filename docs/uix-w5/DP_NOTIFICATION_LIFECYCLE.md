# DP Notification Lifecycle

## States
ACTIVE -> READ -> ACKNOWLEDGED (non-terminal); any non-terminal -> DISMISSED / RESOLVED / EXPIRED (terminal).

## Transition table
| From | To (allowed) |
|---|---|
| ACTIVE | READ, ACKNOWLEDGED, DISMISSED, RESOLVED, EXPIRED |
| READ | ACKNOWLEDGED, DISMISSED, RESOLVED, EXPIRED |
| ACKNOWLEDGED | DISMISSED, RESOLVED, EXPIRED |
| DISMISSED / RESOLVED / EXPIRED | (none) |

## Semantic distinctions (DP 46-47)
READ != ACKNOWLEDGED != AUTHORIZED. DISMISSED != SOURCE RESOLVED. Dismissing, reading, acknowledging or resolving a notification mutates ONLY the notification: the domain holds no source-domain mutator, so it structurally cannot deny an approval, close a mission, or touch a security/DCD incident. A terminal state is idempotent; a non-advancing transition is a no-op.

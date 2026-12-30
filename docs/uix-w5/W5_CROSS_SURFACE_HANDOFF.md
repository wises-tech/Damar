# Canonical identity handoff

Presence summary buttons call the existing W4 entityRef/deepLink/Router for mission, approval and security_incident. IDs are validated with W4's identifier grammar and encoded by canonical deep links. Mutable source projections are not serialized into URLs or history state.

Native fixture smoke verifies mission m-7 navigates to `/s/web_dashboard/entity/mission/m-7` with the same canonical identity. Dashboard remains the frozen W4 route outlet foundation. Actual W6 detail screens, production provider handoff and reload-safe Dashboard hosting are not part of this implementation. S13 is partial, not passed.

The UI owns no cross-surface approval, mission, conversation or notification truth. Production continuity integration and repeated active-mission restart tests remain outstanding.

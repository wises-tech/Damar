# W5 implementation status and architecture

Frozen starting SHA: `1ee46cf8cbbc982190cf955e9fb7b12cd89bf561`.

This work is an **incomplete W5 implementation**, not an audit-ready candidate. Browser host and rendered core are implemented. Conversation/voice interaction, production mission/approval/notification/security read-model ingress, remaining contracts and full-wave verification remain outstanding.

`src/presence-ui/browser/runtime.js` composes the frozen browser runtime. The existing Router performs navigation; W4 mounts both the Presence shell and Dashboard foundation. Presence replaces the Idle slots with rendered product composition. ApiClient, ReadModelClient, QueryCache, SubscriptionManager, CommandClient, tokenStyle, bindVisualState, motionFor, Button, StateIndicator and entityRef/deepLink all come from W4. No canonical platform implementation is replaced.

The production source adapter currently reads the existing authenticated `/api/v1/console/voice/status` endpoint. It allowlists only the real daemon voice state and availability. Running LISTENING or THINKING can project their equivalent W3 states. Other voice states cannot prove global Damar health, so Presence remains UNKNOWN. A missing microphone never makes Damar offline. No W5 input command is currently connected.

Generic mission/approval/security/notification projection is implemented and exercised only through explicit loopback test fixtures. Those fixture results do not prove production ingress. Approval controls are absent by default. An explicitly supplied reachable approval capability delegates to W4 CommandClient; no UI execution or authority grant exists. The `/api/ui/commands` production endpoint is not mounted in the frozen server. Connecting it requires further source-backed implementation, not simulation.

Browser entry: `/s/idle_presence`. Assets: `/presence/*`, built into `dist/uix-w5`. Existing server token/provenance guards protect the source API; static rendering does not bypass authentication. An existing W4 SessionBoundary can be supplied by the embedder. No credentials enter HTML, URL state or local storage.

Canonical state -> normalized W4 read model -> W4 visual binding -> Presence rendering. Presentation holds only form, visibility, reveal preference and the latest allowlisted projection. No mission, approval, notification, authority, memory or conversation lifecycle is owned by Presence.

W6, Developer Workspace, Browser Runtime, project intelligence, terminal and retired dependencies are not implemented. Dashboard navigation reaches only the frozen W4 foundation outlet. This is a valid identity handoff foundation, not a W6 entity-detail implementation.

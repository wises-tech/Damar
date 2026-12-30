# Damar UIX-W3 Visual & Experience System

Status: candidate design/experience contract above frozen W2. This is not production UI, a runtime state store, authority logic, a provider, or a new API.

## Identity and philosophy

Damar is one identity with one continuity model and one authority model across multiple surfaces. Idle/Presence is the primary emotional experience: minimal when calm, expressive when active, informative when needed, and progressively expandable. Dashboard is the secondary control plane: denser, analytical, layered, and inspectable. CLI remains a first-class operational surface; voice is a modality; Telegram/WhatsApp are remote conversation/notification surfaces; Companion is presence extension/device bridge. Every surface is a projection and interaction boundary, never a canonical state owner.

Visual DNA: deep navy/blue spatial foundation; restrained cyan/violet energy; layered translucent planes; localized luminous presence core; quiet volumetric depth; clear hierarchy; calm premium futurism. Form is softly rounded and nested, with stable anchor geometry. Light marks semantic change, not decoration. Data uses one grammar for timeline, graph, health, status, progress, provenance, resource, and confidence. Typography is human-readable first, compact technical second, monospaced only for telemetry/IDs. Icons are literal, geometric, and redundant with labels.

## Presence core and truth

PresenceCore is a visual projection of current attention/activity, not cognition ownership, authority, or certainty. DORMANT/IDLE are quiet; LISTENING responds only to a listening signal; THINKING is indeterminate processing only when a canonical signal says so; ACTING is mission/task execution; WAITING_FOR_AUTHORITY is a decision gate, not loading; VERIFYING is distinct from acting and completion; DEGRADED, UNKNOWN, STALE, PARTIAL, and OFFLINE are explicit. Security attention outranks routine activity according to the deterministic priority matrix. The core never fabricates progress or internal certainty.

Idle structural states: collapsed presence, ambient presence, expanded conversation, active mission, approval request, notification, security alert, degraded state, inspection transition, and Dashboard handoff. Dashboard structural patterns: global shell, navigation, context header, command palette, entity page, overview, list/table, inspector, timeline, graph, status, mission, approval drawer, notification center, and forensic inspector.

## Semantics

Semantic tokens are records in `SEMANTIC_DESIGN_TOKENS.json`; W4 assigns implementation values. Token meaning covers surface, background, elevation, text, border, focus, interactive, status, presence, mission, authority, approval, security, awareness, provider, device, data, and degraded/error. Status is always redundant through color plus shape/icon plus text or equivalent. Unknown never looks healthy; partial never looks complete; future never looks available.

NORMAL shows human-readable current state, mission action, important alerts, approvals, and summary health. POWER adds model/provider routing, capability maturity, resource/device internals, and technical metadata. FORENSIC adds IDs, timestamps, provenance, authority decisions, verification, audit, routing, failure detail, and safe raw evidence. Density changes visibility only and never changes authority.

Approvals show requested action, why, target, effect, risk, scope, expiry, reversibility/compensation, and verification plan. Requested, awaiting authority, allowed, denied, expired, executing, verification pending, verified, and uncertain result are distinct. Notifications use SILENT, PASSIVE, NORMAL, IMPORTANT, URGENT, and CRITICAL policy levels; notification delivery and acknowledgement never equal completion or authority. Missions preserve mission/task identity across surfaces and show where they run, what they await, what changed, and last verified state.

Provider instances and models are separate. Provider health is routing evidence, not authority or model health. Model Gateway is inference-only; Agent Gateway is governed workflow/capability exposure with authority and audit context. Device visuals separate identity, trust, pairing, connectivity, capability, sensor, actuator, resource, mission, and security. Mata Dewa shows bounded awareness, source, freshness, provenance, and supported spatial/context relationships; it does not claim continuous vision, OCR, window capture, cockpit perception, or GEV renderer. DCD shows signals/detections/incidents/analysis/simulation/proposals/evidence and reinforces detection != authority and incident != authorized response.

Memory distinguishes conversation context, durable memory, experience, learning signal, World Model, audit/history, and profile/preferences. Evolution distinguishes proposal, evaluation, evidence, approval, deployment, rollback, and history. Capability maturity remains CODE_EXISTS, REGISTERED, COMPOSED, RUNTIME_REACHABLE, USER_REACHABLE, GOVERNED, TESTED, and CERTIFIED; it is not reduced to enabled/disabled.

## Motion, feedback, writing

Motion is semantic: ambient presence breathing, listening response, indeterminate thinking, real-progress-or-indeterminate acting, verification, verified completion, attention, approval, security escalation, degraded/offline, handoff, and data update. Determinate movement requires a real progress value. Reduced motion keeps the label, state, focus, evidence, and live region while removing decorative movement. Feedback distinguishes received, processing, waiting, blocked, failed, completed, offline, and unknown without false precision. Microcopy is calm, direct, precise, and non-anthropomorphic; NORMAL avoids jargon while POWER/FORENSIC name exact technical evidence. Confirmed, likely, uncertain, unknown, stale, and conflicting must not collapse into certainty.

## Responsive and accessible behavior

Wide Dashboard is multi-pane; medium is two-pane; narrow is single-pane with drawer inspector. Tables become cards, graphs fall back to typed lists/tables, and timelines remain ordered vertical lists. Small presence shows core plus one status/action and hands off for depth. Keyboard focus, screen-reader state/landmarks, text scaling, zoom, reduced motion, high contrast, target size, live regions, and voice fallback are mandatory. Critical notification is persistent, labeled, acknowledgeable, and never color-only.

## Truth classification

Current source-mappable: presence, mission/task, approval, notification, continuity IDs, device projection, bounded Mata Dewa observations, DCD projections, existing provider/model evidence, degraded/offline/unknown semantics. Current partial: voice/Telegram/WhatsApp/Companion reachability, Mata Dewa breadth, provider runtime readiness, terminal WebSocket (not user reachable), ObservationCard. Internal: canonical stores and runtime owners not directly exposed. Designed for implementation: visual primitives/components and Dashboard/Idle shells. Future capability dependent: Model/Agent Gateway administration, multi-instance registry, advanced routing, full graph/forensic surfaces. Future visual affordances must be labeled as future and never appear available.

## Validation contract

Validate source mapping, no component ownership, authority-preserving actions, current/future separation, surface roles, token/component uniqueness, broken references, unsupported Mata Dewa claims, DCD non-authority, Gateway separation, retired-system absence, deterministic normalized semantics, and W1/W2 freeze preservation. Canonical acceptance scenarios are S1–S10 in `EXPERIENCE_ACCEPTANCE_SCENARIOS.json`.

## Wave handoffs

W4 receives semantic tokens, theme/primitives, state bindings, motion/reduced-motion, responsive/accessibility, and visual-test requirements. W5 receives PresenceCore/Shell state behavior, approvals, notifications, mission/security attention, voice coordination, handoff, and degraded states. W6 receives Dashboard shell/IA, entities, tables, inspectors, timelines, graphs, density modes, and domain sections. W7 receives provider/model/gateway visual separation and future classifications. W8 receives canonical ID continuity, snapshot/stream resync, approval/notification handoff, redaction, expiry, and device continuity.

The machine-readable contracts in this directory are the canonical W3 delta. No production UI is implemented here.

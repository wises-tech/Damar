# Conversation and voice: integration outstanding

Text input, submit, canonical user/assistant history, streaming, scroll and durable cross-surface conversation continuity are **not implemented** in this change. Expanded explicitly says its conversation ingress is unavailable. The generic allowlisted transcript renderer is not a conversational runtime or truth store.

Existing `/api/v1/console/ai/chat` and `/ai/stream` are reachable authenticated cognition-only paths. They consume client-supplied history and an ingress-owned session identity. The canonical ChannelManager and `dsc_*` SessionContinuity facilities must be used when wiring Presence history; a W5-specific transcript store or caller-minted continuity identity is forbidden. That integration has not been done.

The existing daemon voice runtime is observed through `/voice/status`. Its frozen `src/voice/stateMachine.js` lowercase values are imported directly, rather than duplicated. Only live, running `listening` and `thinking` map to equivalent W3 states. Missing/stopped voice projects unavailable voice and unknown overall Presence health.

Browser mic input, audio output, wake word and barge-in are not connected. No browser Web Speech runtime or simulated voice/wake behavior is introduced. Browser click and Ctrl/Command+Shift+D summon only the presentation form. Global keyboard summon remains designed future work. S1-S4 and S10 remain pending; no valid deferral is asserted without a completed capability audit.

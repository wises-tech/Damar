# UIX-W4 UI platform architecture

The canonical UI platform lives in `src/ui-platform`. It is a browser-safe, dependency-free CommonJS foundation because W3 contains no existing frontend toolchain. Surfaces are projections and ingress boundaries; they do not own backend truth or authority.

Flow: surface -> route/entity reference -> read-model/query client or canonical command client -> existing Damar API/Manager/authority path -> snapshot/event projection -> W3 state binding -> primitive.

`idle_presence` and `web_dashboard` have separate shell boundaries while sharing transport, tokens, entity references, projections, and accessibility infrastructure. Terminal WebSocket remains a current-partial placeholder. `llamacpp` remains partial.

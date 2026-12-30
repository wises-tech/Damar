# UI module ownership

`data/uix-w4-ownership.json` is the machine-readable source of ownership. There is one canonical owner for shell, routing, transport, query/cache, subscriptions, tokens, primitives, auth/session, visual state, and diagnostics. UI modules own only ephemeral presentation state or cached/derived projections; no UI module owns canonical backend state.

# Isolated Core provider deadlines

The isolated Core owns these limits. A new session uses `provider-deadlines.json` in its Core session directory, or an absolute `DAMAR_PROVIDER_DEADLINES_FILE` under `D:\Damar\R9_WORK\r7r3-scratch` when the launcher explicitly supplies one. The latter path is a local test/configuration contract, not a public API. Core validates the entire document at startup and refuses an invalid document.

```json
{
  "version": 1,
  "providerRequestMs": 600000,
  "inactivityMs": 600000,
  "executionMs": 1800000,
  "heartbeatMs": 2000
}
```

`providerRequestMs` governs waiting for provider response headers during a DAMAR agent turn. `inactivityMs` governs each wait for the next streamed chunk. `executionMs` governs the whole agent turn and aborts its provider request when exceeded. `heartbeatMs` sends comments on the separate client SSE connection; the existing transport idle guard is 5000 ms. These are separate clocks. The first two accept 1000–900000 ms, execution 1000–3600000 ms, and heartbeat 250–4000 ms. A timeout is a failed turn, never successful inference; only completed provider calls contribute confirmed usage receipts.

The future Control Dashboard should use an authenticated Core settings route and validated readback. It should not edit the JSON file while Core is running or treat this run-owned file as a stable external API.

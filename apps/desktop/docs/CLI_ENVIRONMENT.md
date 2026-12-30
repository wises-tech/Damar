# CLI environment and isolation

| Component | Where | Notes |
|---|---|---|
| CLI | `src/cli/*`, renderer `src/cli/w5-renderer.py` + original W5 source `prototype-w5-cli/` | Python children receive a restricted environment: no credentials, no NODE_OPTIONS, `PYTHONPATH=python-vendor`, `PYTHONNOUSERSITE=1`. |
| Core host | `src/core-host/core-host.cjs` | Inherited r7r3 job/approval authority plus a per-session, hash-verified copy of `core-snapshot/src` (canonical Damar). |
| Core dependencies | `core-snapshot/node_modules` (89 packages, pinned by SNAPSHOT_MANIFEST.json) | The canonical repository is never used at runtime. |
| AI provider | `src/core-host/provider-registry.cjs` | None by default. The Owner adds OpenAI-compatible connections (`connect`, Control > Providers); they are stored in `provider-connections.json` next to the DPAPI key store. The deterministic fixtures `offline-fixture-a/b` exist only in isolated tests (`DAMAR_CORE_TEST_FIXTURES=1`). |
| Network | Optional egress guard (`DAMAR_EGRESS=loopback`) | When enabled, every non-loopback TCP connection except the Mata Dewa feed hosts is refused and counted (`egress-denied.json`), so only providers on this computer work. |
| State | The session directory only | `credentials.json` (owner/requester), `console-credentials.json`, `jobs.json`, `pandawa-runs.jsonl`, `usage-receipts.jsonl`, `cli-ui-settings.json`, `canonical/` (copy + data), `home/` (redirected USERPROFILE). |

Core runs with a clean environment: inherited secrets are not passed, and `USERPROFILE`, `APPDATA` and `TEMP` are redirected into the session. Your real `~\.damar` is never touched.

Endpoint: `http://127.0.0.1:29623` (fixed). Model metadata (`model list`) reads the selected connection's `<base-url>/models` and makes no inference call.

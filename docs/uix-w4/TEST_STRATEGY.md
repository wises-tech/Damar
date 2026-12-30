# Test strategy

Native `node:test` covers state precedence, W2 identity/authority boundaries, deep links, query deduplication/staleness, stream duplicate/gap resync, density, status accessibility cues, gateway separation, terminal partial truth, and future gating. `data/uix-w4-*` manifests are validated by `scripts/validate-uix-w4.js`. Fixtures are explicitly `TEST_FIXTURE_ONLY`.

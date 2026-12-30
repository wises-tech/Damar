# Proposed bounded live-inference test (NOT executed; requires explicit Owner authorization)

Purpose: prove that the same Core receipt path verified with the offline fixture also handles a real provider's usage reporting.

| Item | Proposal |
|---|---|
| Provider | One Owner-chosen OpenAI-compatible connection (added with `connect`), with one Owner-chosen model ID and an Owner model grant. No new keys are created; no credential is copied into fixtures or logs. |
| Budget | At most **3** chat completions, `max_tokens` <= 64, at most 2000 prompt characters each, synthetic prompts only. Hard stop after 3 attempts, including retries. |
| Path | `subagent run <worker> <synthetic task>` through the Owner modal, so the canonical agentHub → provider → usageService path is exercised. Core is configured for this one session only. |
| Code change needed | None: the Owner adds the connection and grants the model at runtime; nothing is built into the package. |
| Evidence | Provider-reported `usage` for each response compared with Core `usage-receipts.jsonl` and canonical usageService. Receipts are de-duplicated. A cancel-race case and a provider-error case are also run. |
| Stop conditions | Any egress other than the chosen connection, any 5xx storm, any receipt mismatch, or any attempt beyond the budget aborts the test. |
| Rollback | Delete the session directory; the default package is unchanged. |

| Agent turns (added) | One natural-language turn (`Explain this project`) in a synthetic scratch workspace, through `/api/r9/turns` -> Core `aiRuntimeService.stream` -> provider, with the read-only tools only; consequential tools stay behind the permission card and are denied in the test. Counted inside the same 3-completion budget. |

Until authorized: `LIVE_PROVIDER_INFERENCE=NOT_RUN_AUTHORIZATION_BOUNDARY`.

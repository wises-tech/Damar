# Owner approval

- Default is **Deny**. Every Owner-gated action opens the native "Approval required" modal: `approve`, `revoke`, `subagent run`, `subagent cancel` and `provider use`.
- **Esc** = Deny / dismiss (nothing is sent). **Up, then Enter** = Allow Once, for that exact operation only. There is no session-wide grant and no "always allow".
- `execute` additionally requires a live approval grant from this CLI process, bound to the runtime identity.
- Core enforces roles: requester credentials can read; Owner credentials are needed for mutations. Requester mutations get 403 at Core even if the CLI were bypassed.
- Uncertain outcomes are **held**, never replayed. `pending` / `reconcile <operation-id>` cover plan jobs. For a sub-agent run, use `subagent reconcile <request-id>` (read-only readback). A Core crash makes in-flight runs `OUTCOME_UNKNOWN`.
# Rollback

- This package is a separate, self-contained directory. The previous working candidate `D:\Damar\R9_WORK\candidate\damar-cli-single-product-01` is preserved unchanged by packaging.
- To roll back: stop the Core (Ctrl+C) and the CLI (`exit`), then use the previous candidate's launchers. Delete this package directory if it is no longer wanted. Nothing is installed system-wide; no registry, PATH, service or firewall change is ever made.
- Session data lives only in the session directory you chose under `D:\Damar\R9_WORK\r7r3-scratch`. Deleting that directory removes all state for that session.
- Canonical `C:\Workspace\Damar`, the original W5/Control V2 prototypes and the frozen v53 baseline are never written by this package.
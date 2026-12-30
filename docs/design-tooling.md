# Aether UI design tooling

This workspace is prepared for three MCP-assisted UI workflows:

- **shadcn MCP** — discover and install components from shadcn-compatible
  registries.
- **Figma MCP** — read design context and, after OAuth, write native Figma
  frames/components through Figma's hosted MCP endpoint.
- **Playwright MCP** — inspect the running UI, exercise interactions, and take
  screenshots through an accessibility-first browser session.

The repo-level fallback configuration lives in `.mcp.json`. Codex also has the
same three servers in its user configuration, so future Codex tasks can load
them without changing Aether's runtime MCP registry.

## First use

1. Restart Codex so it reloads MCP configuration.
2. Start or inspect the local UI before asking Playwright to navigate to it.
3. When Figma is first used, complete the OAuth flow in the browser window.
4. Keep registry credentials out of `.mcp.json`; use environment variables for
   private shadcn registries.

The server commands are intentionally invoked through `npx -y` so the repo does
not gain a second copy of the MCP runtimes or lockfile churn. Verified on this
machine:

```powershell
npx --yes shadcn@latest mcp --help
npx --yes @playwright/mcp@latest --help
```

For the Aether console, the recommended loop is: use Figma MCP for the design
source of truth, use shadcn MCP for reusable component patterns when a React
surface is introduced, and use Playwright MCP for visual/accessibility
regression checks before a design is accepted.

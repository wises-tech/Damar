# Settings Control Center (`settings`, or click **Setting** in the header)

A centered panel with the six cards of the Owner's HTML prototype, holding real controls. Every value is read from
DAMAR Core or the private profile; every change goes through the same Core routes and appearance handlers the typed
commands use. A control with no Core contract is shown **disabled with the reason** (never simulated).

Edits are a **draft** (the title shows "● unapplied changes"):

- **Apply** sends the draft and keeps the panel open.
- **✓ Save & Apply** (or Ctrl+S) applies, saves to the private profile and closes.
- **Cancel** (or Esc) discards the draft; nothing is sent.

Provider/model changes always ask for the Owner confirmation first and are persisted only after Core confirms them.

| Card | Control | Source / effect |
|---|---|---|
| 1. Provider & Model | Provider (dropdown) | Core `GET /api/r9/provider`: your own connections (name, endpoint, grant status). None exist on a fresh install; add one with `connect` or DAMAR Control > Providers (presets prefill OpenAI, OpenRouter, Groq, Ollama, LM Studio and more). |
| | Base URL (text) | Editable for live connections. `https://` to any host; plain `http://` only to this computer (`localhost`, `127.0.0.1`, `[::1]`); no credentials in the URL. Core checks `<base-url>/models` before saving. Changing it means the connection needs a new model grant. Fixtures have no URL. |
| | API Key (masked) | Live providers only. Typed into a masked field and stored automatically when submitted with Apply. Core encrypts it with Windows DPAPI for the current Windows user, restores it when Core starts, and never puts it in the CLI profile, command line, logs, or Settings view. |
| | Revoke Credential | Removes the key from Core memory and the DPAPI store. |
| | Active Model (dropdown) | The provider's model list from Core `GET /api/r9/models` (metadata only, no inference). Disabled until the provider is connected. |
| | Streaming Output | Read-only ON: Core streams every turn (SSE); there is no off switch in Core. |
| 2. Permission & Sandbox | Autonomy Profile | Core-owned `ask`, `workspace-auto`, `full-access` or `read-only` policy. `workspace-auto` skips cards only for file writes/edits and allowlisted workspace commands; delegation and memory still ask. `full-access` skips cards but remains inside Core grants, containment and protected-path checks. `read-only` refuses consequential tools. |
| | Sandbox | Live Core `GET /api/r9/sandbox` (writes, network, containment). |
| | Extra Allowed Dirs | Owner-approved existing non-protected roots. File tools may read/write them; commands still run only in the launch workspace. The AppContainer writer receives Modify access only to the selected root. |
| | Trust Project Plugins | Pins or revokes a digest across the bounded plugin tree. `trusted_plugin_execute` rechecks trust and digest at invocation, stages the exact bytes read-only, and runs in a no-network AppContainer after Core Owner authorization for the plugin/input scope. Legacy hook APIs and unrestricted plugin capabilities are not supported. |
| 3. Capabilities & Agents | Active Skill Routing | UNAVAILABLE: no Skills registry in Core. |
| | MCP Servers / Plugins | Counts from the last Core catalog readback. |
| | Buttons | `agents list`, `mcp list`, `plugins list`, `tools list` (read-only). `/skills list` remains unavailable because there is no Skills catalog route; matching local skills can still be injected into agent turn context when routing is `auto`. |
| 4. Appearance & Animation | Colour Theme, Language (dropdowns); Flame Animation, Sidebar Panel, Expand Details (toggles) | Same handlers as `themes`, `language`, `banner`, `sidebar`, `details`. Theme, flame and language are saved by Save; sidebar and details are session-only. |
| 5. Context, Git & Session | Buttons | `context status`, `/review` (agent turn), `usage`, `clear`. |
| 6. Diagnostics & Save | Test Provider Connection | Reads the drafted provider's model list from Core (metadata only, no inference). |
| | System Doctor | `doctor`. |
| | Save & Apply / Apply / Cancel | As above. |

A button that runs a command closes Settings first (any unapplied draft is discarded) and runs exactly the canonical
typed command.

**Keyboard:** Tab / Shift+Tab or ↑/↓ move between controls; Enter or Space opens a dropdown, toggles, or presses a
button; in an open dropdown ↑/↓ choose and Enter confirms, Esc closes it; ←/→ change a dropdown or toggle in place; type
to fill a text or key field (Backspace deletes; paste works); Ctrl+S saves; Esc cancels.
**Mouse:** click any control (the renderer reports an exact hitbox for each control and dropdown option); the wheel moves
the focus. While the Owner confirmation is shown, Settings ignores clicks. On a small terminal the panel scrolls so the
focused control stays visible ("rows x-y of n").

The private profile `cli-ui-settings.json` (in the `-UiProfile` directory) stores only `schema`, `theme`,
`animate_banner`, `language`, `core_session` (the last private Core directory, a path), `provider` and `model`. It never
stores credentials, it is written atomically, and an invalid file is reported and never overwritten.

# DAMAR CLI: Getting started (pre-acceptance build)

**Status: NOT REVIEW READY.** Physical terminal acceptance and any live-provider test are still pending (see KNOWN_LIMITATIONS.md). This build performs **zero paid inference**: the only AI provider it can reach is a built-in offline fixture.

## Requirements
- Windows 10/11, Windows PowerShell 5.1, normal (non-admin) user.
- Python 3.12 on `PATH`. It needs only the standard library; the renderer libraries `rich`, `pygments`, `markdown-it-py` and `mdurl` are bundled in `python-vendor/`.
- Port `127.0.0.1:29623` free. Node.js is bundled (`inherited-v53\node.exe`).

## Start
Terminal 1 starts the isolated DAMAR Core, which stays in the foreground; press Ctrl+C to stop it:
```
powershell -NoProfile -ExecutionPolicy Bypass -File .\START_DAMAR_CORE.ps1 -Session D:\Damar\R9_WORK\r7r3-scratch\my-session-01
```
Wait for the line `{"status":"READY",...}`. The session directory must be NEW and must be under `D:\Damar\R9_WORK\r7r3-scratch`.

Terminal 2 starts the CLI against the same private Core directory:
```
.\damar.cmd -Session D:\Damar\R9_WORK\r7r3-scratch\my-session-01
```
`damar.cmd` runs `RUN_DAMAR_CLI.ps1` with `-ExecutionPolicy Bypass` for that one process only. Nothing system-wide is changed and
`damar` is not added to PATH. The profile remembers the Core directory, so later runs need no `-Session`.

## Sessions
| Command | What it does |
|---|---|
| `damar` | Start a new session (history is recorded in Core) |
| `damar resume` | Open the session picker (arrows, wheel or click; type to search; Enter opens; Esc starts a new session) |
| `damar resume <id>` | Resume one session (full id or a unique 8+ character prefix) |
| `damar sessions` | List saved sessions |
| `/sessions` | Open the picker inside the CLI |
| `/reload` | Reload saved CLI appearance preferences and redraw; provider/model are unchanged |
| `/restart` | Owner-confirmed graceful Core restart, then relaunch the CLI and resume the same session; blocked while work is outstanding |
| `exit` or `/exit` | Save the session and leave |

On exit the terminal returns to normal and prints a receipt with the real session id and the command that resumes it, for example:
```
Sesi tersimpan.

Untuk melanjutkan sesi ini, jalankan:
  D:\...\damar.cmd resume 7f2b1282...
```
Resuming restores the transcript, usage and sub-agent states. Nothing is re-run and no approval is replayed; an operation that was
still open when a CLI or Core stopped is shown as `OUTCOME_UNKNOWN`.

- **Exit**: saves and leaves. Local work still running (for example `diagnostic`) is stopped and the receipt says so.
- **Interrupt**: Esc stops the foreground operation; the session continues.
- **Stop a sub-agent**: `subagent cancel <runId>`.
- **Detach from a sub-agent run**: exiting does not stop a Core sub-agent run; Core finishes it and `subagent list` shows the result after you resume.
- **Resume**: `damar resume <id>` or `/sessions`.

## Talking to Damar (the agent)
Type a request in plain words (anything that is not a command): `Explain this project`, `Run the tests and fix the bug`,
`Create a python script hello.py`, `Delegate a security review of calc.py to a Pandawa sub-agent`, or use `/review`.
- The **workspace is the folder you launched `damar` from**. Damar reads it freely; protected locations (the canonical
  repository, prototypes, the Core data directory, the Owner profile, Windows, Program Files) are always refused.
- Every **write, edit, command and delegation** shows a permission card: `1` Allow once, `2` Allow always this session
  (this exact request), `3` / `d` / `n` / Esc Deny (the default). Ctrl+T on the card shows the diff.
- Commands in `workspace_run` are a fixed allowlist (`node --test [files]`, `node --check <file>`, `node <file.js> [args]`,
  `node -e|-p <code>`, `node --version`, `python -m unittest|py_compile|pytest`, `python <file.py> [args]`, `python -c <code>`,
  `python --version`), run in a network-isolated AppContainer + Windows Job Object (`300 s` limit); other commands (`npm`, `npx`,
  `pip`, `git`, `cmd`, `pwsh`) run via `workspace_shell`. `/sandbox` shows the full policy.
- The answer streams in the glowing `Damar` box; tool rows (`[READ]`, `[EDIT]`, `[VERIFY]` ...), the diff box, the live plan
  (`Plan x/N` in the sidebar, where the flame grows with the plan's progress) and sub-agent blocks show what actually
  happened. Esc stops the turn.
- `/diff` lists the files Damar changed in this session; `/export` writes the transcript to your private profile.
- Each session has its own conversation memory; `damar resume <id>` continues it (also after a Core restart).
- **This build answers with the offline fixture, not a model**: it recognises the task shapes above and builds its
  replies from the real tool results. A live model needs separate Owner authorization (LIVE_INFERENCE_TEST_PLAN.md).
- Type `/` to open the command palette (Tab completes the first match, Enter runs it).

### Beyond a one-shot assistant
- **Undo / redo**: `/undo` restores every file Damar changed in its last turn (a file it created is deleted), `/redo`
  re-applies it, `/checkpoints` lists the turns. Each restore asks on the card, is verified, and is refused (nothing
  written) if you changed a file after Damar did.
- **Project memory**: `/memory` lists this workspace's notes, `/memory add <note>` and `/memory forget <n>` change them
  (with approval); Damar can also propose a note ("remember that ..."). Notes reach every later turn in this workspace,
  in any session, and survive restarts. `/memory stats` still shows Core's own memory statistics.
- **Parallel sub-agents**: "Delegate in parallel ..." starts several Pandawa runs at once (up to 3), each in its own live
  block with a timer; Esc cancels them all (a running provider call finishes, but its result is discarded).
- **Interrupted work**: if the window closes or Core stops during a turn, the next `damar resume <id>` says so; `/continue`
  starts a new turn that states the original request and the steps already done (every approval is asked again),
  `/dismiss` drops it. After a crash, the old window's session lease must expire first (up to 15 seconds; DAMAR waits and shows the countdown).

## Language
Indonesian is the default. `bahasa en` / `bahasa id` (or `language en|id`, or Settings, card 4) switches it; the choice is saved in the profile.
Command names and status codes (for example `ACKNOWLEDGED`) are not translated.

## First things to try
`help`, `status`, `doctor`, `tools list`, `agents list`, `safety status`, `context status`, `settings`, `themes damar-holo`, then:

`subagent run puntadewa summarize this synthetic note` approves through the Owner modal (Up then Enter = Allow Once; Esc = Deny). Follow with `subagent list` and `usage`.

## Provider and model (beginner path)
DAMAR has no built-in or default provider. You connect the ones you want: any OpenAI-compatible endpoint, in the cloud or on this computer. A fresh install has none, and DAMAR Control shows "Connect a provider".

- `connect` lists your connections, then presets you have not added yet. A preset only fills in the name and base URL; nothing connects until you confirm:
  - Cloud: `connect openai --key-env OPENAI_API_KEY` (also `openrouter`, `groq`, `together`, `deepseek`, `mistral`, `gemini`, `anthropic`, `xai`).
  - This computer: `connect ollama` (http://127.0.0.1:11434/v1) or `connect lmstudio` (http://127.0.0.1:1234/v1; LM Studio may use another port).
  - Anything else: `connect <name> <base-url> [--key-env VARIABLE]`, for example `connect my-router http://localhost:8080/v1 --key-env MY_ROUTER_KEY`.
- URL rules: `https://` to any host; plain `http://` only to this computer (127.0.0.1, localhost, [::1]); no `user:password@` in the URL. Core checks the endpoint's `/models` list before saving.
- Allow models: `provider allow <name> [days]` grants every model of that connection (default 30 days, max 365) after the Owner confirmation. In DAMAR Control the Add provider form does connect + allow all models in one step. A grant covers one connection id and its base URL; if you change the URL, grant again.
- `model pick <name>` (or `model`) opens the model list. Pick one with the arrows (or a mouse click), press Enter, then confirm in the Owner modal. DAMAR never picks the first listed model for you.
- Manage connections: `provider rename <name> <label>`, `provider remove <name>`, `provider use <name> <model>`, `provider status`.
- The last confirmed provider/model is saved in your private profile (`-UiProfile`, default `D:\Damar\R9_WORK\r7r3-scratch\damar-cli-profile`) and restored automatically the next time you start the CLI, even with a new Core session.
- Esc in a picker or a denied Owner modal changes nothing.
- Without a grant, a live connection does not run: sub-agent runs answer `LIVE_INFERENCE_NOT_AUTHORIZED` with a hint (`provider allow <name>`).
- API keys: set an environment variable and use `connect <name> --key-env VARIABLE`. The key goes to Core once and is never shown again. In Settings or DAMAR Control you can choose to remember it on this PC (Windows DPAPI, per connection); otherwise it stays in Core memory until Core stops.
- Several keys per connection: DAMAR Control > Providers > Import keys (one per line). DAMAR rotates them (round-robin, fill-first or least-recently-used), parks a failing key for a cooldown and fails over to the next key; keys are DPAPI-stored and never shown again (only the last 4 characters).
- Combos: a named virtual model that tries several (connection, model) targets in order. Pick it like any model (`provider use combos <name>`) or use it through the gateway.
- DAMAR as a gateway for other tools (opencode, Hermes Agent, anything with a custom OpenAI base URL): Control > Providers > DAMAR Gateway > turn it on, create a key (shown once), then copy the ready-made snippet. Default address `http://127.0.0.1:29631/v1`, this computer only; the gateway serves `/v1/models`, `/v1/chat/completions` (streaming too), `/v1/completions` and `/v1/embeddings`, and every call is metered like your own.
- Typo? The CLI suggests the closest command (`/setings` → `/settings`).

## Stop
Type `exit` in the CLI (the receipt shows how to resume), then press Ctrl+C in the Core terminal. A cleanly stopped session can be resumed with `-Resume`. After a crash, use `-RecoverFrom <crashed dir>` with a NEW `-Session` (see REPRO_STEPS.md).

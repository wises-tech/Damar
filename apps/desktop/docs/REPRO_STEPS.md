# Reproduction steps (all offline; no paid inference)

Run these from the package root using the bundled node: `.\inherited-v53\node.exe <script> <args>`. Each test writes evidence only to the path you give it.

| Area | Command |
|---|---|
| Unit regression | `.\inherited-v53\node.exe --test (Get-ChildItem tests -Filter *.test.cjs).FullName` |
| Live Core HTTP auth/catalog/restart | `tests\core-host-http.cjs <out.jsonl>` |
| Route census (251 canonical routes) | `tests\core-route-matrix.cjs <out.json>` |
| Pandawa runs + durable usage receipts | `tests\core-pandawa-usage.cjs <out.jsonl>` |
| 30x concurrent writers + 30x hard crash recovery | `tests\core-crash-concurrency.cjs <out.jsonl> 30` |
| Provider/model registry, connect, gating | `tests\core-provider-config.cjs <out.jsonl>` |
| Provider/model persistence (picker Esc, Owner deny, Settings draft, restart restore) | `tests\conpty-model-persistence.cjs <out.json>` |
| Native mouse (Settings, menus, scroll, selection, clipboard, streaming) | `conhost.exe python -B tests\visible-mouse-probe.py <new dir>` and the `wt.exe -w new ...` equivalent |
| HUD-01..04 + Settings/themes | `tests\conpty-hud-journeys.cjs <out.json>` |
| HUD-05/06 Owner modal + sub-agent | `tests\conpty-subagent-hud.cjs <out.json>` |
| Completion race / unknown outcome | `tests\conpty-subagent-race.cjs <out.json> 30` |
| Esc/Ctrl+C latency (6 scenarios) | `tests\w5-running-interrupt.cjs <new dir> cooperative|blocked-single|blocked-double|ctrl-c|loaded-resize|escape-storm` |
| Process-tree cleanup | `tests\conpty-process-tree.cjs <out.json>` |
| Visible native windows | `conhost.exe python -B tests\visible-console-probe.py <new dir> TITLE` and `wt.exe -w new python -B tests\visible-console-probe.py <new dir> TITLE` |
| Sabotage mutations | `scripts\safety-mutations.cjs <out.json>` |

Harnesses with fixed-name outputs require `DAMAR_EVIDENCE_DIR` and refuse to overwrite an existing file.

Crash recovery by hand: stop the Core process abnormally, then run
`START_DAMAR_CORE.ps1 -Session <NEW dir> -RecoverFrom <crashed dir>`. Credentials rotate, grants are not carried over, and interrupted runs become `OUTCOME_UNKNOWN` (never replayed).
# Consolidated physical terminal acceptance procedure (Owner, about 30 minutes)

This is the only acceptance step the executor cannot perform: real keyboard, mouse, clipboard and eyes. All automated equivalents already pass (ConPTY plus visible-window injected-record evidence). Record PASS/FAIL per line, and note the host (WT or conhost) and window size.

Preparation: start Core (`START_DAMAR_CORE.ps1 -Session <new dir>`). Run each block twice: once in **Windows Terminal** and once in **legacy conhost** (run `conhost.exe powershell -NoProfile -ExecutionPolicy Bypass -File .\RUN_DAMAR_CLI.ps1 -Session <dir>`).

| # | Action (typed by you) | Expected |
|---|---|---|
| P1 | Launch | Flame banner + intro, composer focused, `Live HUD · INTRO` |
| P2 | Type `日本 é 👨‍💻` (do not submit), use Left/Right/Home/End/Backspace | Characters render correctly; cursor moves by whole character; nothing executes |
| P3 | Shift+Enter, then Ctrl+R `help`, then Esc | Multiline draft kept; search Esc restores draft |
| P4 | Paste multiline text (Ctrl+V and right-click) | Stays a draft; not executed |
| P5 | `diagnostic`, then press Esc once | `Interrupt requested…` appears instantly (feels <100 ms); `CANCELLED_CONFIRMED`; prompt usable |
| P6 | `diagnostic blocked`; **hold** Esc for 2 s | Exactly one cancel; no escalation from autorepeat |
| P7 | `diagnostic blocked`; tap Esc, release, tap again quickly | Owned-worker escalation, then prompt returns |
| P8 | `diagnostic`, then Ctrl+C | Cancels the operation; the CLI does not exit |
| P9 | `plan synthetic acceptance`, then `approve <id> 1`, then Esc | Modal default Deny; nothing approved |
| P10 | Repeat `approve`, then Up and Enter | Allow Once; `execute <id> 1`, then `verify <id> 1` gives verified |
| P11 | `subagent run sadewa check synthetic note`, Allow Once, then `subagent list` | Sidebar row orange RUNNING, then green COMPLETED; `usage` shows non-zero tokens with source core-durable-receipts |
| P12 | `settings`, navigate with arrows, Esc | Panel opens and closes; focus returns to composer |
| P13 | `themes` picker; choose each of 5 themes | Palette changes; text readable; draft unchanged |
| P14 | Resize the window narrow (80 cols) and wide during `diagnostic` | Layout reflows; no garbage; Esc still cancels |
| P15 | Mouse-drag select transcript text, paste in Notepad | Exact text copied |
| P16 | Mouse wheel over transcript | Scrolls; composer unaffected |
| P17 | `exit` | Terminal returns to a normal prompt; typing echoes normally (raw mode restored); receipt `Sesi tersimpan.` with the real session id and a resume command |
| P18 | Stop Core with Ctrl+C while a `[fixture:slow:20000]` sub-agent run is RUNNING, restart with `-Resume`, then `subagent list` | Run shows OUTCOME_UNKNOWN; no duplicate run |

| P19 | `model`, choose another model with the mouse (click), confirm | Selected; `exit`, restart Core with a NEW session, restart the CLI: restored message shows the same model |
| P20 | `settings`, Provider & Model draft, then Esc | Nothing changes (`provider status` shows the old model) |
| P21 | `connect`, add a connection (e.g. `connect ollama`), confirm, then `subagent run sadewa x` without a grant | Connected notice with `provider allow` hint; run refused with LIVE_INFERENCE_NOT_AUTHORIZED; no inference |
| P22 | Mouse wheel and click inside Settings and the theme picker | Highlight moves; click activates the row |
| P23 | Copy the resume command from the P17 receipt and run it | The same session opens: earlier transcript, tokens and sub-agent rows are back; nothing runs again |
| P24 | Close the terminal window with the X button during a session, open a new terminal, `damar sessions`, then `damar resume <id>` | Session listed; resumes; an operation that was running shows `OUTCOME_UNKNOWN` |
| P25 | `damar` (new session), then `/sessions`, type part of a title, click the row | Picker filters while typing; the click opens that session |
| P26 | Open the same session in two windows (`damar resume <id>` twice) | The second window reports the session is open elsewhere and starts a new session instead |
| P27 | `subagent run janaka [fixture:slow:20000] x`, Allow Once, `exit` at once, wait 25 s, resume | Receipt says the sub-agent run is still processing in Core; after resume `subagent list` shows COMPLETED |
| P28 | `bahasa en`, `exit`, start again | English UI and receipt (`Session saved.`); the choice survives the restart; `bahasa id` switches back |

Acceptance = all lines PASS in both hosts. Report any FAIL with host, size and a screenshot. Do not paste credentials into screenshots.
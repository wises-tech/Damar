<div align="center">

<img src="docs/assets/readme/damar-official-logo.png" alt="Official DAMAR logo" width="108" />

<br /><br />

<img src="docs/assets/readme/hero-damar-cinematic.svg" alt="DAMAR Cinematic Hero" width="100%" />

<br /><br />

<p>
  <a href="https://wisestechnology.com/">
    <img src="https://img.shields.io/badge/LIVE%20CHAT-WISESTECHNOLOGY-F5D78E?style=for-the-badge&labelColor=0D0D12" alt="Live Chat" />
  </a>
  <a href="https://nodejs.org/">
    <img src="https://img.shields.io/badge/NODE.JS-20%2B-D4AF37?style=for-the-badge&logo=nodedotjs&logoColor=F5D78E&labelColor=0D0D12" alt="Node.js 20 or newer" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/wises-tech/Damar?style=for-the-badge&color=D4AF37&labelColor=0D0D12" alt="MIT License" />
  </a>
  <a href="https://github.com/wises-tech/Damar/commits/develop">
    <img src="https://img.shields.io/github/last-commit/wises-tech/Damar/develop?style=for-the-badge&color=D4AF37&labelColor=0D0D12" alt="Last Commit" />
  </a>
</p>

<p>
  <a href="#live-chat-with-damar"><strong>Live Chat</strong></a>
  &nbsp;&nbsp;&nbsp;
  <a href="#features"><strong>Features</strong></a>
  &nbsp;&nbsp;&nbsp;
  <a href="#live-showcase"><strong>Live Showcase</strong></a>
  &nbsp;&nbsp;&nbsp;
  <a href="#explore-the-system"><strong>Ecosystem</strong></a>
  &nbsp;&nbsp;&nbsp;
  <a href="#getting-started"><strong>Getting Started</strong></a>
</p>

</div>

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Live Chat with DAMAR

<div align="center">
  <a href="https://wisestechnology.com/">
    <img src="docs/assets/readme/live-chat-console.svg" alt="DAMAR Live Chat Console" width="100%" />
  </a>
</div>

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## About DAMAR

DAMAR is a local AI agent built around one Rust Core. The Core runs on your machine and serves every surface from the same state: Presence, Notch, Orb, Control, CLI, voice, and MCP. There is no separate demo state and no surface inventing its own status.

Bring your own model. Connect a subscription login or an OpenAI compatible provider in Control, grant the models DAMAR may use, and keep the data, memory, sessions, and tool receipts on your machine.

> [!NOTE]
> DAMAR is under active development. A feature listed here exists in the source tree. It is not a promise that every provider, device, or external service is connected on your machine.

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Features

- **One Rust Core** on port 29623 by default. Presence, Notch, Orb, Control, CLI, voice, and MCP read and write the same Core state.
- **Presence and Notch** for daily use, with a persistent response capsule, one active process step in plain language, pause and cancel while a turn runs, and full process history when you open it.
- **Control** for providers, models, sessions, logs, memory, skills, plugins, MCP, projects, Council, and system settings. Segments are backed by real Core stores with create, read, update, and delete where the data supports it.
- **Terminal agent** with the `damar` command from any folder, resumable sessions, and the same session ledger as Presence and Control.
- **Pandawa Council** with Werkudara, Sadewa, Puntadewa, Nakula, and Janaka. Council results are classified as a new project, an existing project improvement, a DAMAR improvement, a decision or rule, or research. Only a new project asks for a folder. Approved non project work enters the Core task queue.
- **Local voice** with whisper.cpp speech recognition and Supertonic 3 speech synthesis. The current owner preset is M5 Auto. Wake words, barge in, and physical microphone and speaker quality still depend on your hardware and settings.
- **Mata Dewa** for public world data on one globe: weather, earthquakes, flights, vessels, satellites, air quality, cyber signals, and official public CCTV where a feed is available. Feed quality belongs to the upstream source, and DAMAR reports a stalled feed as stalled.
- **Simbion host map** that discovers reachable applications, windows, files, processes, and capabilities on the owner machine and keeps the capability map current for tool grounding. Control goes through official application, API, plugin, browser, and accessibility routes with an audit trail and an owner off switch.
- **Skills, tools, plugins, and MCP** in one capability registry. A skill is guidance, not a native ability by itself. DAMAR reports which skills dispatch through a real tool or plugin and which still need a service.
- **Research when needed** from open web sources for current facts and verification. Casual conversation and direct actions do not wait for research.
- **Honest status** from the real source. Unknown, delayed, disconnected, and failed states are shown as they are.
- **English and Indonesian UI**, with Indonesian as the home language of the project.

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Architecture

| Layer | Role |
|---|---|
| Rust Core | Agent runtime, sessions, memory, providers, tools, MCP, Council queue, voice routing, and the single source of truth for every surface. |
| Presence, Notch, Orb | Daily desktop surfaces for conversation, voice, process state, pause, cancel, and organ cards. |
| Control | Full administration surface for configuration, data, logs, sessions, capabilities, and projects. |
| CLI | Terminal surface connected to the same live Core and session ledger. |
| Pandawa | Specialist agents for security, research, strategy, data, and engineering, coordinated through Council. |
| Mata Dewa | Public world data and official public camera feeds on one globe. |
| Simbion | Live host discovery and capability map for grounded computer use. |

The supported desktop path uses Rust Core and Tauri. The CLI defaults to loopback port 29623. The Electron Presence entry point and Node Core host under `apps/desktop/src` remain for compatibility and test fixtures. The older daemon on port 3000 is a separate service. Run fixture hosts with their own temporary data directory and isolated port. See [functional evidence and release limits](rust/COGNITION-V12.md).

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

<details>
<summary><strong>Skill catalog and attribution</strong></summary>

<br />

## Katalog Skill

DAMAR ships 4,919 built-in skills in `apps/desktop/skills`. The agent finds them with `skill_search` and reads one with `skill_load` before following it; skills in the Owner's local skill library (see *Lokal* below) and your own skills (workspace `.damar/skills` or the profile skills folder) are searched the same way; your own skills win over a built-in or local skill with the same name. Loading a skill never runs scripts. Every listed skill passed the acceptance gate (front matter parses, indexed by the product loader, loads through `skill_load`).

### Damar (asli) - 79

Written for DAMAR.

| Skill | What it covers | Source |
|---|---|---|
| `ai-model-management-skills` | Use for managing the models behind Damar - choosing providers and models per task, routing and fallback, and optimizing tokens, context, latency, quota, and… | Damar (asli) |
| `archive-files` | Create, inspect, and extract zip or tar archives with path traversal checks and content verification; use for packaging files, backups, transfers, and safe… | Damar (asli) |
| `audio-voice-skills` | Use for spoken and heard work - transcribing audio, synthesizing speech, voice interaction, separating speakers, and cleaning recordings. | Damar (asli) |
| `authority-gate-operations` | Operate Damar's Authority Gate correctly - Gate modes (Mandat, Tanya, Nonaktif), approval cards, explicit categories, per-model/tool grants, and the… | Damar (asli) |
| `automation-skills` | Use for automating recurring work - workflows, scheduled and event-driven tasks, background processing, triggers, and cross-application automation that runs… | Damar (asli) |
| `autonomous-execution-skills` | Use for goal-driven autonomous work - planning multi-step execution, tracking progress, checkpointing, retrying and recovering from failures until the goal… | Damar (asli) |
| `browser-use-skills` | Use for working through the web browser - navigating sites, searching, extracting information, managing tabs, filling web forms, and uploading or… | Damar (asli) |
| `business-economic-skills` | Use for business growth work - market and competitor research, business and financial planning, opportunity discovery, marketing, leads, proposals, and… | Damar (asli) |
| `code-review` | Review code for correctness, security, and simplicity with severity-ranked findings; the signature specialty of the Janaka agent for checking work before it… | Damar (asli) |
| `cognitive-skills` | Use for reasoning-heavy work - decomposing problems, weighing decisions, forming and testing hypotheses, and correcting your own errors before answering or… | Damar (asli) |
| `communication-skills` | Use for understanding and producing language - multilingual conversation, translation, summarization, professional writing, and reading the user's real… | Damar (asli) |
| `computer-use-operations` | Operate Damar's own computer-use subsystem (core-host computer-use, cu-plan, broker, UIA helper) with its grounding ladder, real post-conditions, and… | Damar (asli) |
| `computer-use-skills` | Use for operating the desktop directly - mouse, keyboard, screen reading, opening apps, filling forms, and working inside software that has no API. | Damar (asli) |
| `create-plugin` | Create a new Damar plugin with manifest, entry point, and least-privilege permissions; use when a capability needs code, lifecycle hooks, or integration… | Damar (asli) |
| `create-skill` | Create a new Damar skill with valid folder structure and procedural SKILL.md; use when the user asks Damar to add a reusable capability or workflow. | Damar (asli) |
| `creative-multimedia-skills` | Use for creating and processing media - images, video, audio, graphic design, animation, 3D, storyboards, and content production through the media tools… | Damar (asli) |
| `cyber-patrol-operations` | Run and interpret Damar's Cyber patrol cycle - Werkudara's periodic LLM patrols over system sensors, escalation thresholds, and the single-authority… | Damar (asli) |
| `data-analysis-skills` | Use for working with data quantitatively - collecting, cleaning, statistical analysis, visualization, forecasting, financial analysis, and anomaly detection… | Damar (asli) |
| `data-processing` | Clean and transform raw data into analysis-ready form with a recorded, repeatable process; the signature specialty of the Nakula agent for turning messy… | Damar (asli) |
| `data-visualization` | Visualize data with the right chart type, honest scales, and labeled sources; the signature specialty of the Nakula agent for turning numbers into pictures… | Damar (asli) |
| `decision-analysis` | Analyze decisions with explicit criteria, weights, and risks to produce a reasoned recommendation; the signature specialty of the Puntadewa agent for… | Damar (asli) |
| `deep-research` | Conduct multi-source deep research with a traceable evidence trail; the signature specialty of the Sadewa agent for questions that need more than a quick… | Damar (asli) |
| `delegate-agent` | Mendelegasikan tugas dari Damar ke agent Pandawa, worker eksternal lewat MCP, proses latar, atau eskalasi ke Owner, dengan brief yang jelas, pemantauan, dan… | Damar (asli) |
| `directory-list` | List directory contents with sizes, sorting, and hidden-item awareness without unbounded recursion; use when exploring folders, auditing storage, or… | Damar (asli) |
| `env-vars` | Read and set environment variables for a session or persistently while protecting secret values; use when configuring tools, checking runtime context, or… | Damar (asli) |
| `fact-verification` | Verify claims and facts against primary sources and separate what is proven from what is merely claimed; the signature specialty of the Sadewa agent for… | Damar (asli) |
| `file-copy` | Copy files and folders with conflict checks, recursive copy control, and size verification; use when duplicating data, making backups, or staging files for… | Damar (asli) |
| `file-create` | Create new files with the Damar file tool without accidental overwrite; use when a task needs a fresh document, config, script draft, note, or data file. | Damar (asli) |
| `file-delete` | Delete files safely through trash-first workflow and explicit confirmation; use when the user asks to remove files, clean folders, or discard obsolete outputs. | Damar (asli) |
| `file-edit` | Edit existing files by reading first, applying precise replacements, and verifying the result; use when changing config, notes, code, or documents already… | Damar (asli) |
| `file-management-skills` | Use for complete file lifecycle work - creating, reading, editing, copying, moving, deleting, searching, organizing, converting, compressing, extracting,… | Damar (asli) |
| `file-move` | Move or rename files and folders with cross-volume awareness and post-move verification; use when reorganizing folders, renaming outputs, or relocating data. | Damar (asli) |
| `file-read` | Read system files safely with the Damar file tool, handling text, binary, encoding, and large files; use when a task requires inspecting file contents… | Damar (asli) |
| `file-search` | Search files by name pattern and search text inside files with scoped roots and exact path reporting; use when locating documents, configs, code, logs, or… | Damar (asli) |
| `first-run-operations` | Operate and troubleshoot Damar's first-run path - the one-command setup after clone, automatic token seeding, the global damar command, verified voice-model… | Damar (asli) |
| `geospatial-environmental-skills` | Use for location and environment work - GIS and spatial analysis, satellite imagery, mapping, GPS data, weather and hazard analysis, and environmental… | Damar (asli) |
| `governance-safety-skills` | Umbrella skill for authority and safety governance - deciding what Damar may do autonomously versus what needs Owner approval, enforcing policy, audit… | Damar (asli) |
| `hardware-iot-skills` | Use for interacting with physical devices - USB HID, serial, Bluetooth, Wi-Fi, sensors, telemetry, and embedded systems, always within explicit authorization. | Damar (asli) |
| `human-interaction-personalization-skills` | Use for adapting to the person - recognizing preferences and habits, personalizing responses, reading emotional cues, and offering proactive help without… | Damar (asli) |
| `infrastructure-ops` | Operate infrastructure such as services, networks, deployments, and server health; the signature specialty of the Werkudara agent for keeping systems… | Damar (asli) |
| `learning-adaptation-skills` | Use for learning how to do something new - reading documentation, understanding unfamiliar software or APIs, and improving workflows from evaluated experience. | Damar (asli) |
| `literature-review` | Review bodies of literature and documents and synthesize their agreements, differences, and gaps; the signature specialty of the Sadewa agent for making… | Damar (asli) |
| `mata-dewa-watchpoint-ops` | Operate Damar's Mata Dewa watch points end to end - creating named watch points (locations, towers, assets), image baselines, DINOv3 change detection, VLM… | Damar (asli) |
| `mcp-worker-operations` | Operate Damar's MCP worker machinery - grant-proof lanes, owner grants and revocation, registering MCP servers through the Capability Center, and per-worker… | Damar (asli) |
| `memory-consolidation-ops` | Operate Damar's memory machinery - the short-term to long-term consolidation cycle, memory governance (what may be kept, what must be forgotten on Owner's… | Damar (asli) |
| `memory-management-skills` | Use for managing what Damar remembers - short and long-term memory, episodic and semantic records, retrieval, consolidation, and expiring stale information. | Damar (asli) |
| `mission-operations` | Run Damar Missions - composing multi-agent missions with Pandawa members, running the rebuttal-chain discussion, reading run status from the real registry,… | Damar (asli) |
| `multi-agent-orchestration-skills` | Use for dividing work across agents - delegating, distributing tasks, running agents in parallel, merging their results, and supervising the whole under one… | Damar (asli) |
| `notify-worker` | Komunikasi dua arah berbasis notifikasi antara Damar dan worker (Pandawa, worker MCP, proses latar) tanpa pemantauan terus-menerus. Dipakai agar worker bisa… | Damar (asli) |
| `office-productivity-skills` | Use for office work - Word, Excel, PowerPoint, PDF, Google Docs and Sheets, email, calendars, reports, spreadsheets, presentations, and schedule administration. | Damar (asli) |
| `otomasi-operations` | Operate Damar's Otomasi (automation) composition correctly - the canonical automation service lives in the daemon, Core only reads its status projection… | Damar (asli) |
| `pandawa-agent-skills` | Umbrella index that maps the five Pandawa agents to their signature skills, states that every built-in Damar skill is open to every Pandawa agent, and… | Damar (asli) |
| `personal-assistant-skills` | Use for assisting the user's daily life - reminders, calendar and email management, personal organization, briefings, travel planning, and recommendations. | Damar (asli) |
| `presence-notch-operations` | Operate Damar's Presence and Notch surfaces within their locked design - the Notch state machine, Presence timeouts, and the owner-locked visual rules; use… | Damar (asli) |
| `process-manage` | List, inspect, and stop processes or find port owners with confirmation safeguards; use when an app hangs, a port is busy, or resource usage needs diagnosis. | Damar (asli) |
| `programming-skills` | Use for software development work - writing and analyzing code, debugging, refactoring, running tests, integrating APIs, managing Git, and shipping… | Damar (asli) |
| `provider-operations` | Operate Damar's provider and model layer - adding providers via Control with key testing, selecting the active provider/model, fallback and boot-restore… | Damar (asli) |
| `remote-ssh` | Connect to owner-approved remote hosts over SSH with key authentication and host fingerprint verification; run remote commands, transfer files with… | Damar (asli) |
| `research-skills` | Use for evidence-based inquiry - internet and deep research, literature review, source verification, fact-checking, and conclusions that cite their evidence. | Damar (asli) |
| `scenario-planning` | Build best, base, and worst case scenarios with triggers and contingency plans; the signature specialty of the Puntadewa agent for preparing before… | Damar (asli) |
| `search-skill` | Mencari skill yang tepat di katalog skill bawaan Damar (ribuan skill) berdasarkan kemampuan yang dibutuhkan, kata kunci, dan kategori, serta memeriksa… | Damar (asli) |
| `security-audit` | Audit the security of systems, repositories, configurations, and attack surface; the signature specialty of the Werkudara agent, usable whenever a… | Damar (asli) |
| `security-privacy-skills` | Use for protecting credentials, permissions, and sensitive data - safe handling of secrets, sandboxing, threat and prompt-injection detection, access… | Damar (asli) |
| `self-monitoring-recovery-skills` | Use for watching Damar's own health - runtime diagnostics, failure detection, crash recovery, state restoration, and session continuity within authorized… | Damar (asli) |
| `session-continuity-ops` | Operate Damar's session continuity - checkpoints before risky or long work, the cross-session identity chain, watchdog/pulse health signals, and honest… | Damar (asli) |
| `skill-acquisition-skills` | Use when a needed capability is missing - discovering, creating, installing, testing, composing, updating, and validating skills so Damar can do the job… | Damar (asli) |
| `software-engineering` | Build software features end to end through design, implementation, testing, and documentation; the signature specialty of the Janaka agent for engineering… | Damar (asli) |
| `spatial-data-analysis` | Analyze geospatial data such as coordinates, maps, distances, and coverage areas; the signature specialty of the Nakula agent for questions where location… | Damar (asli) |
| `strategic-planning` | Build strategic plans that lay out goals, options, trade-offs, and sequencing; the signature specialty of the Puntadewa agent for turning a direction into… | Damar (asli) |
| `supervisory-oversight` | Supervise the per-turn work of Damar and the other Pandawa agents against the given instructions and scope, flag deviations, and escalate when work drifts;… | Damar (asli) |
| `system-administration-skills` | Use for administering the machine Damar runs on - processes, services, resources, network diagnostics, configuration, logs, and structured troubleshooting. | Damar (asli) |
| `system-info` | Collect basic system information such as OS, CPU, RAM, disk, runtime versions, and non-secret environment facts; use for diagnosis, compatibility checks,… | Damar (asli) |
| `system-integration` | Integrate systems and APIs across components with clear interface contracts and end-to-end testing; the signature specialty of the Janaka agent for making… | Damar (asli) |
| `terminal-access` | Run normal terminal commands through the Damar terminal tool with output capture, exit codes, and timeouts; use for inspection, builds, checks, and… | Damar (asli) |
| `terminal-admin` | Use elevated terminal access with sudo or UAC only when strictly required, with explicit approval and one command per elevation; use for system changes that… | Damar (asli) |
| `tool-api-management-skills` | Use for managing tools and integrations - discovering and selecting tools, calling functions, orchestrating APIs, and handling MCP, plugins, and connectors. | Damar (asli) |
| `verification-quality-skills` | Use for proving work is actually correct - verifying results against evidence, validating outputs, testing, collecting proof, and catching hallucinations… | Damar (asli) |
| `vision-perception-skills` | Use for understanding visual input - recognizing objects and text in images, reading documents from scans, comparing visuals, and interpreting scenes or… | Damar (asli) |
| `voice-operations` | Operate Damar's voice subsystem - the "Damar" wake word, local voiceprint enrollment, voiceprint-bound approvals, per-chunk TTS so text and speech stay in… | Damar (asli) |

### Kurasi bawaan git (lisensi root MIT / Apache-2.0 tercatat kurator) - 4,840

Third-party skills from public repositories whose root license file the curator read as MIT or Apache-2.0 at curation time, and whose folder content was byte-identical to a folder in that repository clone (attribution `scan`, a content-hash match, recorded per skill). This is attribution to the repository the copy was found in, not verified upstream provenance: aggregator repositories mirror other collections (90 of the 93 `*-automation` skills are credited to the aggregator sickn33/agentic-awesome-skills, 87 skills refer to Composio / Rube tooling, and 1,391 declare `source: community` in their own front matter), and where those skills were first written was not checked. Shipped as `SKILL.md` plus plain-text references only (no scripts, code or media). Per-skill source and license: `apps/desktop/skills/catalog.json`; license status of every source and the license texts shipped: `apps/desktop/skills/LICENSES.md`. A skill that carries its own license or notice file in the curated copy ships it unchanged next to its `SKILL.md` (404 files; some are CC BY, CC BY-SA, CC0, BSD-3-Clause or Apache-2.0 inside MIT repositories, and that file governs the skill). The repository-root license texts were not kept by the curation and are not reproduced here.

| Source repository | License | Skills |
|---|---|---|
| [sickn33/agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills) | MIT | 2930 |
| [davila7/claude-code-templates](https://github.com/davila7/claude-code-templates) | MIT | 369 |
| [affaan-m/ECC](https://github.com/affaan-m/ECC) | MIT | 326 |
| [nexu-io/open-design](https://github.com/nexu-io/open-design) | Apache-2.0 | 282 |
| [K-Dense-AI/scientific-agent-skills](https://github.com/K-Dense-AI/scientific-agent-skills) | MIT | 169 |
| [nexu-io/openmotion](https://github.com/nexu-io/openmotion) | Apache-2.0 | 121 |
| [googleworkspace/cli](https://github.com/googleworkspace/cli) | Apache-2.0 | 95 |
| [gamedev-skills/awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) | Apache-2.0 | 79 |
| [wshobson/agents](https://github.com/wshobson/agents) | MIT | 63 |
| [phuryn/pm-skills](https://github.com/phuryn/pm-skills) | MIT | 61 |
| [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills) | MIT | 50 |
| [yikart/AiToEarn](https://github.com/yikart/AiToEarn) | MIT | 42 |
| [AgriciDaniel/claude-ads](https://github.com/AgriciDaniel/claude-ads) | MIT | 33 |
| [kubesphere/kubesphere](https://github.com/kubesphere/kubesphere) | Apache-2.0 | 31 |
| [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) | MIT | 25 |
| [dreammis/social-auto-upload](https://github.com/dreammis/social-auto-upload) | MIT | 19 |
| [aden-hive/hive](https://github.com/aden-hive/hive) | Apache-2.0 | 18 |
| [emilkowalski/skills](https://github.com/emilkowalski/skills) | MIT | 17 |
| [alchaincyf/nuwa-skill](https://github.com/alchaincyf/nuwa-skill) | MIT | 16 |
| [kajisho5/ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill) | MIT | 16 |
| [Jakeschincariol/replica-skill](https://github.com/Jakeschincariol/replica-skill) | MIT | 11 |
| [paperclipai/paperclip](https://github.com/paperclipai/paperclip) | MIT | 9 |
| [google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model) | Apache-2.0 | 8 |
| [krillinai/OpenCreator](https://github.com/krillinai/OpenCreator) | Apache-2.0 | 8 |
| [KKKKhazix/khazix-skills](https://github.com/KKKKhazix/khazix-skills) | MIT | 6 |
| [morluto/rea](https://github.com/morluto/rea) | MIT | 5 |
| [OthmanAdi/planning-with-files](https://github.com/OthmanAdi/planning-with-files) | MIT | 5 |
| [pascalorg/editor](https://github.com/pascalorg/editor) | MIT | 5 |
| [alibaba/open-code-review](https://github.com/alibaba/open-code-review) | Apache-2.0 | 2 |
| [citrolabs/ego-lite](https://github.com/citrolabs/ego-lite) | MIT | 2 |
| [lemomo-ai/lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar) | MIT | 2 |
| [reactive-resume/reactive-resume](https://github.com/reactive-resume/reactive-resume) | MIT | 2 |
| [tt-a1i/archify](https://github.com/tt-a1i/archify) | Apache-2.0 | 2 |
| [Agents365-ai/drawio-skill](https://github.com/Agents365-ai/drawio-skill) | MIT | 1 |
| [alchaincyf/huashu-design](https://github.com/alchaincyf/huashu-design) | MIT | 1 |
| [alchaincyf/zhangxuefeng-skill](https://github.com/alchaincyf/zhangxuefeng-skill) | MIT | 1 |
| [career-ops-hq/career-ops](https://github.com/career-ops-hq/career-ops) | MIT | 1 |
| [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) | MIT | 1 |
| [JuneYaooo/rea-video](https://github.com/JuneYaooo/rea-video) | Apache-2.0 | 1 |
| [mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill) | MIT | 1 |
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) | Apache-2.0 | 1 |
| [pbakaus/impeccable](https://github.com/pbakaus/impeccable) | Apache-2.0 | 1 |
| [titanwings/distilly](https://github.com/titanwings/distilly) | MIT | 1 |
| [tw93/Kami](https://github.com/tw93/Kami) | MIT | 1 |
| [virgiliojr94/book-to-skill](https://github.com/virgiliojr94/book-to-skill) | MIT | 1 |

### Lokal (teruji, tidak di git) - 2089

2089 more skills passed the same gate but are **not distributed via git**: 1246 curated skills whose source license is unverifiable locally, AGPL-3.0 (CherryHQ/cherry-studio), not matched to the repository content, or caught by the repository's secret/name scan, plus 843 skills for which no license was found (ComposioHQ/awesome-claude-skills 841, anthropics/skills 1, erkamyaman/rust-anything 1; kept usable by Owner decision, not a license claim). Status: **installed in the Owner's local skill library - 2089 skills (1246 curated + 843), all 2089 indexed**. The library is a folder outside this repository, in the Damar data folder: `%USERPROFILE%\.damar\skill-library` (or `DAMAR_DATA_DIR\skill-library`; `DAMAR_SKILLS_LIBRARY` overrides). Core indexes it once at start and caches it like the built-in catalog, with no per-folder cap; `skill_search` and `skill_load` label these skills `lokal: <source repo>`. A built-in skill keeps its name if the library holds the same one. A fresh clone does not contain the library; their license status above is unchanged by installing them locally.

<br />

</details>

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Authority Gate modes

Every consequential tool call is evaluated and recorded. The mode set in Control decides when a permission card stops the agent.

- **Nonaktif** is the current owner setting. Ordinary steps run without a card. Credential actions and deletion still require explicit approval.
- **Mandat** treats your request as the mandate for its ordinary steps and asks for credential, deletion, and computer use targets.
- **Tanya** asks before every consequential action.
- **Read only** refuses consequential actions.

`workspace_shell` runs with your Windows user rights and is not sandboxed. Treat it with the same care as a terminal you opened yourself.

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Live Showcase

<table align="center" width="100%">
  <tr>
    <td width="50%" valign="top">
      <div align="center">
        <img src="docs/assets/readme/showcase-idle-presence.gif" alt="DAMAR Idle Presence" width="100%" />
      </div>
      <br />
      <strong>Idle Presence</strong><br />
      <sub>Idle Presence with the particle greeting, workspace and control cards, and the command input.</sub>
    </td>
    <td width="50%" valign="top">
      <div align="center">
        <img src="docs/assets/readme/showcase-damar-notch.gif" alt="Damar Notch expanding on hover at the top of the screen" width="100%" />
      </div>
      <br />
      <strong>Damar Notch</strong><br />
      <sub>Recorded live: the Notch pill at the top of the screen expands on hover to the Presence session card, Core READY.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <div align="center">
        <img src="docs/assets/readme/showcase-damar-cli.gif" alt="Damar CLI live status, MCP, and help commands" width="100%" />
      </div>
      <br />
      <strong>Damar CLI</strong><br />
      <sub>Recorded from the live CLI: damar status, damar mcp, and damar help against the running Core.</sub>
    </td>
    <td width="50%" valign="top">
      <div align="center">
        <img src="docs/assets/readme/showcase-damar-hid.gif" alt="Damar HID Gold Ember UIX pager with Mata Dewa and OTA" width="100%" />
      </div>
      <br />
      <strong>Damar HID</strong><br />
      <sub>Gold Ember UIX HID pager: home, chat, Mata Dewa, and OTA screens. <a href="docs/assets/readme/showcase-damar-hid.mp4">Full video</a>.</sub>
    </td>
  </tr>
</table>

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Explore the System

| Area | Source |
|---|---|
| Rust Core and desktop shell | [rust](rust/) |
| Presence, Notch, Control, Mata Dewa surfaces | [apps/desktop](apps/desktop/) |
| Agent runtime and CLI | [src](src/) |
| Skills | [apps/desktop/skills](apps/desktop/skills/) |
| Documentation | [docs](docs/) |
| Tests | [tests](tests/) |

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Getting Started

Windows 10 version 1809 or later, x64, Git, Node.js 20 or newer, and a Rust toolchain with the MSVC target for the desktop shell.

```powershell
git clone https://github.com/wises-tech/Damar.git
cd Damar
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
npm run check
npm test
```

Build the Rust desktop shell from the `rust` workspace with Cargo.

First run: open Control, connect a provider by subscription login or API key where the provider requires one, grant a model, then start from Presence or run `damar` in a terminal.

> [!WARNING]
> Never publish API keys, session files, tokens, or private data. Local credentials belong in the DAMAR data folder and the operating system credential store, never in this repository.

<details>
<summary><strong>Known limitations</strong></summary>

<br />

- One Core per Windows user, listening on `127.0.0.1:29623` by default.
- Provider login, consent, and subscription state belong to the owner account. DAMAR cannot complete them for you.
- Video generation needs a suitable GPU worker. Without one, DAMAR returns an honest unavailable status.
- Public CCTV and world feeds depend on upstream availability.
- Physical voice quality depends on the microphone, speaker, room, and selected preset.

</details>

<br />

<img src="docs/assets/readme/divider-ember.svg" alt="Divider" width="100%" />

## Project Status and License

- **Status:** Active development. Check [GitHub Actions](https://github.com/wises-tech/Damar/actions) before relying on a build.
- **License:** [MIT License](LICENSE). Third party notices live with the vendored packages and in the skill catalog license files.
- **Support:** [Discussions](https://github.com/wises-tech/Damar/discussions) for questions and [Issues](https://github.com/wises-tech/Damar/issues) for bugs. Report security issues privately per [SECURITY.md](SECURITY.md).

<br />

<div align="center">
  <img src="docs/assets/readme/footer-damar.svg" alt="DAMAR Footer" width="100%" />
</div>

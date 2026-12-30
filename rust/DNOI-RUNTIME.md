# DNOI runtime v1 on Rust desktop

Use GET /api/dnoi/status on the local Core. The runtime object describes active
checks. The evolution suite remains synthetic. Keep synthetic counts separate
from records whose key.model is native-verifier.

- workspace_write and workspace_edit keep the existing checkpoint, use a unique
  temporary sibling and compare the replacement bytes with a fresh disk read.
  workspace_read checks byte stability. A failed verification can follow a
  successful mutation. Inspect the target before retrying.
- media_verify accepts path, width, height and optional durationMs (50 ms
  tolerance). FFprobe reads an open local handle. A metadata match says nothing
  about visual quality, decoded frame integrity, audio, subtitles or intent.
  A completed generation job with null verification is still unverified.
- Windows computer use serializes action lists and checks initial foreground
  HWND/PID, process session, a monotonic 30 second deadline and cu-disabled.
  Split multi-window work into separate requests. Re-observe after focus changes.
  Cursor evidence only covers move and hover. Foreground checks cannot guarantee
  which control receives input, or cancel an event already sent to Windows.
- DNOI always learns from eligible observations. The legacy dnoi-disabled
  file is ignored. The cu-disabled input stop remains independent.
  The default Windows directory is %APPDATA%\Damar unless DAMAR_RUST_DATA_DIR
  points to an absolute directory. Beliefs use dnoi-beliefs.json.

## Reproduction on Windows

Run from rust with the MSVC Rust toolchain, ffmpeg and ffprobe on PATH.
Use a scratch data directory to avoid changing application data during tests.

    $env:DAMAR_RUST_DATA_DIR = Join-Path $env:TEMP ([guid]::NewGuid().ToString())


    cargo +stable-x86_64-pc-windows-msvc test --offline -p damar-core --lib -- --include-ignored --test-threads=1

## Remaining evidence

No promotion of BG-09, GM-08, native editor round trips, blind human ratings,
other operating systems, hardware timing, or install/upgrade/uninstall
replication. R7 and R8 remain open. No automatic replay or generated skill
promotion is authorized by a high success rate.

## Online learning and replay

GET /api/dnoi/evolution/live reports the last 128 events and active skills.
POST /api/dnoi/evolution/replay accepts {"seq":4} with a retained event number.
Replay uses only the stored field-type fixture. A null replay means the
event has no fixture. It never invokes a tool or rereads the current file.

After a verified workspace_write or workspace_edit on a JSON object, the
learner intersects top-level field types across three distinct byte versions
of the same path. A fourth distinct version and missing-field controls must
pass before the checker becomes active. It runs automatically on subsequent
writes. Schema drift retires it and preserves the historical event. This is
advisory. It cannot change a file or confer permissions. Distinct content
does not guarantee independent tasks. Format-only changes can count.
Limits are 128 tracked paths, 128 fields per object, 2 MB per sample.
The store uses hashed paths, field names, content and model identifiers.
Hashes are not anonymization. Protect evolution-live-v1.json like local history.
See [Continual learning V8.1](CONTINUAL-V8.1.md) for workspace evidence and shadow evaluation.

The agent receives evidence and ambiguity signals (M1 and M2), bounded
offline replay and checker rollback (M3 and M4), model handoff warnings
(M5), observed signal coverage (M6), and anomaly proposals (M7).
Sequence snapshots support M8. These are limited implementations. They do
not establish full identity migration, causal attribution, unknown sensor
identification, general skill generation, or independent evaluation.

## Transfer between tasks

The agent recognizes adjacent write/read and read/edit/read sequences on the
same path. It compares a fresh full-file SHA-256 with the write receipt.
The first three successful paths from distinct agent turns train a procedure.
A fourth distinct path and turn activate a recommendation to read back future
writes for that extension. A later observed mismatch retires the recommendation.
An omitted verification earns no credit. No write is replayed.

GET /api/dnoi/evolution/live includes procedures and trial counts. Transfers
count successful new path and turn pairs after activation within a rolling
16-example window. Paths are hashed as supplied, so aliases can count twice.
The synthetic negative control changes one digest nibble. It tests the comparator,
not improvement in task quality or generalization to arbitrary applications.

## Damar self-control and evidence

Use "cari fitur suara", "cari kemampuan keuangan" or "cari fitur proyek"
to search registered interfaces. damar_find distinguishes candidates from
actions and Control panels. The first 30 matching plugins and 8 matching
skills are suggestions. Their presence does not establish runnability.
Use damar_inspect for state and damar_control for an approved operation.

| Operation | Evidence returned |
| --- | --- |
| projects.mode | Stored build, rnd or maint mode |
| automation.set | Effective councilAuto or werkudaraPatrol switch |
| voice.set | Profile flag, independent of actual audio delivery |
| presence.mode | Core state, without desktop pixel verification |
| finance.watch | Matching item in a fresh watchlist read |
| finance.summary | Local totals were readable |
| cyber.patrol and automation.patrol | OS socket inventory was obtainable |
| council.start | Persisted synthesis present after completion |
| wises.3d | Reopened GLB passed mesh inspection |
| media.image and media.video | File metadata, including duration when specified |

"Status pekerjaan" lists up to 30 recent records. Use "status pekerjaan ID"
with the actual ID to recheck one job. A null receipt means inconclusive or
pending. Rechecking does not resubmit. An unsuccessful check does not undo
the original operation. Do not retry a mutation based on a missing receipt.

The mounted UI, skills and arbitrary plugins have no general postcondition.
Panel launch is not completion. Inspect the result with a task-specific
check before claiming success. Tool availability also depends on the selected
provider. The OAuth text-only path cannot issue arbitrary function calls.

## Local chat memory

Chat memory runs in the Rust core with an embedded Python helper using
standard-library SQLite. DAMAR_PYTHON or python must be available. The archive
memory.db and profile.json are read only for recall. Their existing Control
views remain separate from the new local recall-v1.sqlite store. New notes
and episodes are stored locally in plain SQLite. Protect the data directory.

Supported personal channels are presence, notch, desktop, main, chat, voice
and cli. They share durable memory. Automation, MCP and onboarding do not use
automatic personal recall. Up to five matching excerpts of 420 characters
can accompany the next request to the configured model provider. Matching
uses words and recency, not embeddings. Past answers are historical context.
Episodes are bounded to 1000 in the local store. Normal text exchanges retain
a short request and answer. Selected tool runs retain a request excerpt and
verification labels only. Direct organ shortcuts and dropped files are skipped.
Pattern filters reduce sensitive storage but cannot identify every secret.

| Chat command | Local effect |
| --- | --- |
| status memori | Count eligible entries by type |
| ingat bahwa ... | Store a fact |
| ingat preferensi ... | Store a preference |
| ingat prosedur ... | Store a procedure as reference text |
| ingat peristiwa ... | Store an episode |
| cari memori ... | Find by words or episodic, semantic, preference, procedural |
| koreksi memori m1: ... | Supersede an entry using its returned ID |
| lupakan memori m1 | Remove from future local chat recall |
| jeda ingatan | Pause automatic persistent recall and storage |
| aktifkan ingatan | Resume persistent recall and storage |

Pause affects persistent chat memory, not the current conversation, model
provider logs, separate manual memory tools or DNOI skill telemetry. Forgetting
a migrated entry suppresses its exact content for recall. Source archives,
backups and paraphrases may remain. Corrections and forgetting reset in-memory
history on personal channels. The same OS account must protect local files.

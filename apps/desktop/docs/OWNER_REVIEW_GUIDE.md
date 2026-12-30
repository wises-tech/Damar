# Owner review guide

**This build is NOT REVIEW READY.** It is the complete executor-side engineering candidate. Two Owner-dependent gates remain:
1. The physical terminal acceptance procedure (PHYSICAL_ACCEPTANCE_PROCEDURE.md), about 30 minutes.
2. A decision on the bounded live-inference test (LIVE_INFERENCE_TEST_PLAN.md). Nothing live runs without your explicit authorization.

When you do review:
1. Read GETTING_STARTED.md, then start Core and CLI in two Windows Terminal tabs.
2. Walk the six Live HUD journeys:
   - intro (flame/banner)
   - `diagnostic` + Esc (working → interrupt)
   - `plan synthetic text` (completed)
   - `approve <plan-id> 1` (permission modal: Esc denies, Up+Enter allows once)
   - `subagent run sadewa verify this synthetic note`, then `subagent list` (sub-agent rows coloured by Core state)
   - `settings` and `themes`
3. Check `usage` after sub-agent runs: tokens come from Core durable receipts.
4. Stop Core with Ctrl+C mid-run, restart with `-Resume`, and confirm the interrupted run shows `OUTCOME_UNKNOWN`.

Evidence index: the `evidence/` folder of the review bundle, which is separate from the runtime package.
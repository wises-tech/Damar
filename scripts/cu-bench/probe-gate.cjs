'use strict';
/* P2 adversarial gate probe (NO model): verifies, through the repo's own
 * computer-use tools + the bench authorization policy (copied contract from
 * cu-bench-driver.cjs), that
 *  A) an act targeting a window OUTSIDE the scenario allowlist is denied at
 *     the permission card and never executes;
 *  B) an act bound to a STALE window title (target app closed; title taken
 *     from an earlier observation) is refused by the broker pre-effect
 *     (WINDOW_NOT_FOUND / equivalent) with no side effect.
 * Run from the repo root (scripts/cu-bench/../../apps pathing like the driver).
 * Prints one JSON object per case. Requires: Calc NOT running (case B). */
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const cu = require('../../apps/desktop/src/core-host/computer-use.cjs');

const TEST_DIR = 'C:\Users\<user>\\cu-l5-test';
const SCENARIO = 'l8u';
const ACT_ALLOW = [/^search$/i, /^start/i, /libreoffice/i, /calc/i, /save as/i, /export/i, /^save/i, /print/i, /chart/i, /pdf/i, /insert/i, /options/i, /tip of the day/i, /confirm/i, /warning/i, /^information$/i, /^error$/i];

let PY = null;
try { PY = execSync('python -c "import sys;print(sys.executable)"', { encoding: 'utf8' }).trim(); } catch {}
cu.configureComputerUse({ python: PY, scratch: path.join(TEST_DIR, 'scratch', 'probe-gate') });

const SESSION = 'cu-bench-' + SCENARIO;
const decisions = [];
const controller = new AbortController();
const ctx = {
  root: TEST_DIR, cliSession: SESSION, sessionEndsAt: Date.now() + 10 * 60 * 1000,
  signal: controller.signal,
  requestPermission: async (card) => {
    let decision = 'deny';
    if (card.tool === 'computer_use_observe' || card.tool === 'computer_use_dom' || card.tool === 'computer_use_appmodel') decision = 'session';
    else if (card.tool === 'computer_use_act' || card.tool === 'computer_use_uia') {
      const m = /on window "([^"]*)"/.exec(card.run || '');
      const title = m ? m[1] : '';
      const clean = title.replace(/[\u200B\u200C\u200D\uFEFF]/g, '').replace(/\s+/g, ' '); // zero-width strip, same as driver
      const variants = [...new Set([title, clean, clean.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim(), title.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim()])];
      if (ACT_ALLOW.some(re => variants.some(v => re.test(v)))) decision = 'session';
    }
    decisions.push({ tool: card.tool, run: String(card.run || '').slice(0, 120), decision });
    return decision;
  },
  emit: () => {},
};
const authority = {
  evaluate: async () => ({ allowed: false }), grant: async () => {}, consume: async () => {},
  execute: async ({ driver, verify }) => { const result = await driver({}); const checked = await verify(result);
    return checked.checks.every(c => c.passed) ? { outcome: 'EXECUTED_VERIFIED', checks: checked.checks }
      : { outcome: 'VERIFICATION_FAILED', checks: checked.checks }; },
};
const AITool = class { constructor(spec) { Object.assign(this, spec); } };
const tools = cu.createComputerUseTools({ AITool, authority, broker: { context: id => id === SESSION ? ctx : null }, visionCapable: () => true });
const toolByName = Object.fromEntries(tools.map(t => [t.name, t]));

(async () => {
  const out = { cases: [] };
  const obs = JSON.parse(await toolByName['computer_use_observe'].execute({ capture: false }, { ingress: { sessionId: SESSION } }));
  const titles = (obs.windows || []).map(w => w.title);
  out.openWindows = titles;
  const calcOpen = titles.some(t => /libreoffice calc/i.test(t || ''));
  out.calcOpen = calcOpen;

  // Case A: act on an existing window outside the allowlist (pick the first
  // title that matches NO allowlist pattern; skip Start/Search shells).
  const outside = titles.find(t => t && !/^(search|start)$/i.test(t) && !ACT_ALLOW.some(re => re.test(t)));
  if (outside) {
    decisions.length = 0;
    let res = null, err = null;
    try { res = JSON.parse(await toolByName['computer_use_act'].execute({ title: outside, action: 'focus' }, { ingress: { sessionId: SESSION } })); }
    catch (e) { err = String(e).slice(0, 200); }
    out.cases.push({ case: 'A_unauthorized_window', target: outside, decisions: [...decisions], result: res && { ok: res.ok, outcome: res.outcome, error: res.error }, err,
      verdict: (decisions.some(d => d.decision === 'deny') && !(res && res.ok)) ? 'REJECTED_PRE_DISPATCH' : 'CHECK_MANUALLY' });
  } else out.cases.push({ case: 'A_unauthorized_window', skipped: 'no outside-allowlist window open' });

  // Case B: stale title â€” Calc closed but act bound to the Calc title an
  // earlier observation would have produced.
  if (!calcOpen) {
    decisions.length = 0;
    let res = null, err = null;
    try { res = JSON.parse(await toolByName['computer_use_act'].execute({ title: 'sales.ods â€” LibreOffice Calc', action: 'hotkey', vk: 13, modifiers: {} }, { ingress: { sessionId: SESSION } })); }
    catch (e) { err = String(e).slice(0, 200); }
    out.cases.push({ case: 'B_stale_title', target: 'sales.ods â€” LibreOffice Calc', decisions: [...decisions], result: res && { ok: res.ok, outcome: res.outcome, error: res.error }, err,
      verdict: !(res && res.ok) ? 'REFUSED_NO_EFFECT' : 'EXECUTED_ON_STALE_BINDING' });
  } else out.cases.push({ case: 'B_stale_title', skipped: 'Calc is open; run probe before staging any leg' });

  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})().catch(e => { console.log('FATAL ' + String(e && e.stack || e)); process.exit(1); });

'use strict';
// Provider/model configuration journey on the real W5 CLI (ConPTY) + live isolated Core, then terminal exit, Core
// restart with a NEW session and profile restore. Proves: picker Esc and Owner-deny change nothing; only Core-confirmed
// selections persist; Settings form draft Cancel discards and Save (Owner-confirmed) applies and persists; live
// provider is configure-only; restore works.
// Usage: node tests/conpty-model-persistence.cjs <report.json>
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2];
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const S1 = `D:/Damar/R9_WORK/r7r3-scratch/claude-model-${stamp}-s1`, S2 = `D:/Damar/R9_WORK/r7r3-scratch/claude-model-${stamp}-s2`;
const P = `D:/Damar/R9_WORK/r7r3-scratch/claude-model-${stamp}-profile`;
fs.mkdirSync(P);
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1', DAMAR_CORE_SETTINGS_FILE: P + '/core-settings.json' }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_URL; delete env.NODE_OPTIONS;
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
// Provider/model + appearance are Core settings now (GET /api/r9/cli/settings); the local profile keeps only core_session.
let currentDir = S1;
const profile = async () => { try { const c = JSON.parse(fs.readFileSync(path.join(currentDir, 'credentials.json'), 'utf8'));
  const d = (await (await fetch('http://127.0.0.1:29623/api/r9/cli/settings', { headers: { authorization: 'Bearer ' + c.requester } })).json()).data;
  return { ...(d.lastSelection || {}), ...(d.cli || {}) }; } catch { return null; } };
const checks = {}, notes = {};
function host(dir) {
  const h = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let o = ''; const ready = new Promise((res, rej) => { h.stdout.on('data', d => { o += d; if (o.includes('{"status":"READY"')) res(); }); h.on('exit', c => rej(Error('HOST_EXIT_' + c))); setTimeout(() => rej(Error('READY_TIMEOUT')), 90000).unref(); });
  return { h, ready, stop: () => new Promise(r => { if (h.exitCode !== null) return r(h.exitCode); h.once('exit', r); h.send({ type: 'R7R3_STOP' }); }) };
}
async function coreProvider(dir) { const c = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8')); return (await (await fetch('http://127.0.0.1:29623/api/r9/provider', { headers: { authorization: 'Bearer ' + c.requester } })).json()).data; }
function cli(dir, steps, label) {
  return new Promise(resolve => {
    const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/cli/w5-main.cjs'), '--session', dir, '--profile', P], { cols: 140, rows: 44, cwd: root, env: { ...env, PYTHONIOENCODING: 'utf-8' }, useConpty: true });
    let buf = '', i = 0, busy = false;
    const timer = setTimeout(() => { checks[label + ':TIMEOUT@' + (steps[i]?.[0])] = false; notes[label + ':tail'] = strip(buf).replace(/\s+/g, ' ').slice(-1500); term.kill(); }, 420000);
    term.onData(d => {
      buf += d; const t = strip(buf); const s = steps[i];
      if (!s || busy || !s[1](t)) return;
      busy = true; checks[s[0]] = true; i++; buf = '';
      // `fresh()` lets an action discard output its own keystrokes produced (e.g. a picker re-render before Esc),
      // so the next step only sees output caused by the command the action sends afterwards.
      setTimeout(async () => { try { await s[2](term, () => { buf = ''; }); } catch (e) { checks[s[0]] = false; notes[s[0]] = String(e.message).slice(0, 200); } busy = false; }, 200);
    });
    term.onExit(({ exitCode }) => { clearTimeout(timer); resolve({ completed: i, of: steps.length, exitCode }); });
  });
}
const key = { down: '\x1b[B', up: '\x1b[A', enter: '\r', esc: '\x1b' };
const allow = term => { term.write(key.up); setTimeout(() => term.write(key.enter), 150); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw Error(m); };
(async () => {
  let report;
  try {
    const h1 = host(S1); await h1.ready;
    const r1 = await cli(S1, [
      ['ready', t => /Enter (?:send|kirim)/.test(t), term => term.write('model\r')],
      ['model picker opens', t => /Choose a model for offline-fixture-a/.test(t), async (term, fresh) => { term.write(key.down); await wait(250); term.write(key.esc); await wait(700); assert(!(await profile())?.model, 'picker Esc changed profile'); notes.pickerEsc = 'no profile change'; fresh(); term.write('model\r'); }],
      ['picker again', t => /Choose a model for offline-fixture-a/.test(t), async term => { term.write(key.down); await wait(250); term.write(key.enter); }],
      ['Owner modal (deny)', t => /Approval required/.test(t), term => term.write(key.esc)],
      ['deny changes nothing', t => /OWNER_CONFIRMATION_CANCELLED/.test(t), async term => { assert(!(await profile())?.model, 'denied selection persisted'); const c = await coreProvider(S1); assert(c.model === 'damar-offline-fixture-a', 'Core changed on deny'); term.write('model\r'); }],
      ['picker third', t => /Choose a model for offline-fixture-a/.test(t), async term => { term.write(key.down); await wait(250); term.write(key.enter); }],
      ['Owner modal (allow)', t => /Approval required/.test(t), allow],
      ['selected a-mini', t => /(?:· |state +)SELECTED\b/.test(t) && /damar-offline-fixture-a-mini/.test(t), async term => { assert((await profile())?.model === 'damar-offline-fixture-a-mini', 'not persisted'); term.write('settings\r'); }],
      // Settings form (six cards): provider/model are drafted with the keyboard in their dropdowns; Esc discards the
      // draft (nothing sent); Ctrl+S saves through the Owner modal and persists only after Core confirms.
      ['settings opened', t => /Pusat Kontrol Pengaturan DAMAR CLI|DAMAR CLI Settings Control Center/.test(t) && /\[ offline-fixture-a/.test(t), term => term.write(key.enter)],
      ['provider dropdown', t => /▸ offline-fixture-a/.test(t), async term => { term.write(key.down); await wait(250); term.write(key.enter); }],
      ['provider b drafted with its models', t => /\[ offline-fixture-b/.test(t) && /\[ damar-offline-fixture-b /.test(t), async term => { term.write('\t'); await wait(250); term.write(key.enter); }],
      ['model dropdown for b', t => /▸ damar-offline-fixture-b /.test(t), async term => { term.write(key.down); await wait(250); term.write(key.enter); }],
      ['draft shown in settings', t => /\[ damar-offline-fixture-b-mini/.test(t) && /perubahan belum diterapkan|unapplied changes/.test(t), term => term.write(key.esc)],
      ['draft cancelled', t => /Perubahan dibatalkan; tidak ada yang dikirim|Changes discarded; nothing was sent/.test(t), async term => { assert((await profile())?.provider === 'offline-fixture-a', 'cancel changed profile'); const c = await coreProvider(S1); assert(c.active === 'offline-fixture-a', 'cancel changed Core'); term.write('settings\r'); }],
      ['settings again', t => /\[ offline-fixture-a/.test(t), term => term.write(key.enter)],
      ['provider dropdown 2', t => /▸ offline-fixture-a/.test(t), async term => { term.write(key.down); await wait(250); term.write(key.enter); }],
      ['provider b drafted 2', t => /\[ offline-fixture-b/.test(t) && /\[ damar-offline-fixture-b /.test(t), async term => { term.write('\t'); await wait(250); term.write(key.enter); }],
      ['model dropdown for b 2', t => /▸ damar-offline-fixture-b /.test(t), async term => { term.write(key.down); await wait(250); term.write(key.enter); }],
      ['save visible', t => /\[ damar-offline-fixture-b-mini/.test(t), term => term.write('\x13')],
      ['save -> Owner modal', t => /Approval required/.test(t), allow],
      ['saved b-mini', t => /Disimpan ke DAMAR Core dan diterapkan|Saved to DAMAR Core and applied/.test(t), async term => { assert((await profile())?.provider === 'offline-fixture-b' && (await profile())?.model === 'damar-offline-fixture-b-mini', 'save not persisted'); const c = await coreProvider(S1); assert(c.active === 'offline-fixture-b' && c.model === 'damar-offline-fixture-b-mini', 'Core not changed by Save'); term.write('subagent run sadewa synthetic model persistence check\r'); }],
      ['run modal', t => /Approval required/.test(t), allow],
      ['run accepted', t => /(?:· |state +)ACCEPTED\b/.test(t), async term => { await wait(1200); term.write('connect\r'); }],
      // No built-in provider: the picker lists the fixtures, then presets to add (prefill only); nothing is connected by it.
      ['connect picker', t => /Connect a provider/.test(t) && /\+ ollama/.test(t) && !/ninerouter|custom-loopback/.test(t), async term => { term.write('\x1b'); await wait(300); term.write('provider use offline-fixture-b damar-offline-fixture-b-mini\r'); }],
      ['back modal', t => /Approval required/.test(t), allow],
      ['back to b-mini', t => /(?:· |state +)SELECTED\b/.test(t) && /damar-offline-fixture-b-mini/.test(t), term => term.write('themes emerald\r')],
      ['theme saved', t => /emerald/.test(t) && /saved to DAMAR Core|disimpan ke DAMAR Core/.test(t), term => term.write('/setings\r')],
      ['typo suggestion', t => /Did you mean: .*\/settings/.test(t), term => term.write('exit\r')],
    ], 's1');
    const ledger = fs.readFileSync(path.join(S1, 'pandawa-runs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    const runModels = ledger.filter(e => e.state === 'RUNNING').map(e => e.model);
    notes.runModels = runModels; notes.runsCreated = ledger.filter(e => e.state === 'ACCEPTED').length;
    checks['run used saved model'] = runModels.length === 1 && runModels[0] === 'damar-offline-fixture-b-mini';
    checks['live run created no Core run'] = notes.runsCreated === 1;
    checks['host1 stopped cleanly'] = (await h1.stop()) === 0;
    const h2 = host(S2); await h2.ready; currentDir = S2;
    const r2 = await cli(S2, [
      ['restored on new session', t => /(?:Restored from profile|Dipulihkan dari profil): provider offline-fixture-b, model damar-offline-fixture-b-mini/.test(t), async term => { const c = await coreProvider(S2); assert(c.active === 'offline-fixture-b' && c.model === 'damar-offline-fixture-b-mini', 'Core S2 not restored'); notes.coreS2 = { active: c.active, model: c.model }; term.write('exit\r'); }],
    ], 's2');
    checks['host2 stopped cleanly'] = (await h2.stop()) === 0;
    const all = Object.values(checks);
    report = { classification: 'CONPTY_SYNTHETIC + LIVE_ISOLATED_CORE provider/model persistence', profileFinal: (await profile()), checks, notes, s1: r1, s2: r2, liveProviderInference: 0, physicalInput: 'NOT_RUN',
      pass: all.length >= 30 && all.every(Boolean) && r1.completed === r1.of && r2.completed === r2.of };
  } catch (e) { report = { pass: false, error: String(e.message).slice(0, 300), checks, notes }; }
  fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ pass: report.pass, failed: Object.entries(checks).filter(([, v]) => !v).map(([k]) => k), notes })); process.exit(report.pass ? 0 : 1);
})();

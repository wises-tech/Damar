'use strict';
// HUD-01..04 + Settings/themes journey on the real W5 CLI (ConPTY) against the live isolated Core.
// Each check is an observed rendered marker; states come from real events (owned worker, Core readback), never timers.
// Usage: node tests/conpty-hud-journeys.cjs <report.json>
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2];
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const session = `D:/Damar/R9_WORK/r7r3-scratch/claude-hud-${stamp}`;
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_URL; delete env.NODE_OPTIONS;
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), session], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let ho = '', started = false;
host.stdout.on('data', d => { ho += d; if (!started && ho.includes('{"status":"READY"')) { started = true; go(); } });
host.on('exit', c => { if (!started) finish({ pass: false, error: 'HOST_EXIT_' + c }); });
function finish(report) {
  const done = new Promise(r => { if (host.exitCode !== null) return r(host.exitCode); host.once('exit', r); host.send({ type: 'R7R3_STOP' }); });
  done.then(code => { report.hostExitCode = code; fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, frames: undefined })); process.exit(report.pass && code === 0 ? 0 : 1); });
}
function go() {
  const receipt = path.join(session, 'cli-exit.json');
  const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'tests/native-cli-supervisor.cjs'), 'w5-main.cjs', session, receipt], { cols: 140, rows: 44, cwd: root, env: { ...env, PYTHONIOENCODING: 'utf-8' }, useConpty: true });
  let buf = '', i = 0; const checks = {}, frames = {};
  const snap = (k, t) => { const at = t.lastIndexOf('Context'); frames[k] = t.slice(Math.max(0, at - 200), at + 600).replace(/\s+\n/g, '\n'); };
  // [id, waitFor(text) -> bool, action]
  const steps = [
    ['HUD-01 intro (flame intro, gear, Live HUD rail)', t => /mode +ask \(setujui per aksi\)/.test(t) && /D A M A R/.test(t) && /Setup AI URL & Key/.test(t) && / Setting +│/.test(t) && /Capabilities/.test(t), () => term.write('themes damar-holo\r')],
    ['theme applied (holo, private profile)', t => /saved to DAMAR Core|disimpan ke DAMAR Core/.test(t) && /damar-holo/.test(t), () => term.write('diagnostic\r')],
    ['HUD-02 working (owned worker event)', t => /RUNNING [a-f0-9-]{36} owned diagnostic ready/.test(t) && /Working +\d\d:\d\d/.test(t), () => { term.resize(110, 34); setTimeout(() => term.write('\x1b'), 300); }],
    ['HUD-03 interrupt (ack -> confirmed, prompt back)', t => /Interrupt requested/.test(t) && /CANCELLED_CONFIRMED/.test(t) && /Enter (?:send|kirim)/.test(t), () => { term.resize(140, 44); term.write('plan synthetic HUD-04 completion journey\r'); }],
    ['HUD-04 completed from Core readback', t => /ACKNOWLEDGED/.test(t) && /plan/.test(t) && /Enter (?:send|kirim)/.test(t.slice(t.lastIndexOf('ACKNOWLEDGED'))), () => term.write('settings\r')],
    ['Settings Control Center opened (six cards)', t => /DAMAR CLI Settings Control Center|Pusat Kontrol Pengaturan DAMAR CLI/.test(t) && /1\. Provider & Model/.test(t) && /6\. (?:Diagnostics & Save|Diagnostik & Simpan)/.test(t) && /2\. (?:Permission|Izin) & Sandbox/.test(t) && /\[ damar-(?:ember|holo)/.test(t), () => term.write('\x1b')],
    ['Settings closed by Esc, focus back on composer', t => /Enter (?:send|kirim)/.test(t), () => term.write('subagent run janaka [fixture:slow:2500] synthetic theme-during-run\r')],
    ['Owner modal for run', t => /Approval required/.test(t), () => { term.write('\x1b[A'); setTimeout(() => term.write('\r'), 120); }],
    ['run accepted', t => /(?:· |state +)ACCEPTED\b/.test(t), () => term.write('themes cyberpunk\r')],
    ['theme change while Core run RUNNING', t => /cyberpunk/.test(t) && /saved to DAMAR Core|disimpan ke DAMAR Core/.test(t), () => setTimeout(() => term.write('subagent list\r'), 2800)],
    ['run completed after theme change', t => /(?:· |state +)COMPLETED\b/.test(t), () => term.write('exit\r')],
  ];
  const timer = setTimeout(() => { checks.TIMEOUT = steps[i]?.[0]; frames.timeoutTail = strip(buf).slice(-3000); term.kill(); }, 120000);
  term.onData(d => {
    buf += d; const t = strip(buf);
    const s = steps[i]; if (!s) return;
    if (s[1](t)) { checks[s[0]] = true; snap(s[0], t); i++; buf = ''; setTimeout(s[2], 150); }
  });
  term.onExit(async ({ exitCode }) => {
    clearTimeout(timer); await new Promise(r => setTimeout(r, 300));
    let child = null; try { child = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch {}
    // Appearance is a Core setting (GET /api/r9/cli/settings), not a local profile value.
    let profile = null; try { const c = JSON.parse(fs.readFileSync(path.join(session, 'credentials.json'), 'utf8')); profile = (await (await fetch('http://127.0.0.1:29623/api/r9/cli/settings', { headers: { authorization: 'Bearer ' + c.requester } })).json()).data.cli; } catch {}
    finish({ classification: 'CONPTY_SYNTHETIC + LIVE_ISOLATED_CORE', checks, completed: i, of: steps.length, profileAfter: profile, frames, childExit: child, outerExitCode: exitCode, physicalInput: 'NOT_RUN', visibleWindow: 'NOT_RUN',
      pass: i === steps.length && child?.code === 0 && profile?.theme === 'cyberpunk' });
  });
}
setTimeout(() => { if (!started) finish({ pass: false, error: 'HOST_READY_TIMEOUT' }); }, 90000).unref();

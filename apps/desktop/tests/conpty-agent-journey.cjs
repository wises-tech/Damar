'use strict';
// Agent journey on the real W5 CLI (ConPTY) against a real isolated Core host and the OFFLINE fixture provider:
// natural-language prompt -> Core agent loop -> workspace tools -> permission card (2 = this session, 1 = once,
// Esc = deny) -> file change with diff overlay -> verification run -> streamed response box -> exit receipt.
// The workspace is a synthetic scratch folder passed as DAMAR_WORKSPACE (the launch directory in the product).
// Usage: node tests/conpty-agent-journey.cjs <report.json>
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2], node = path.join(root, 'inherited-v53/node.exe');
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const S = `D:/Damar/R9_WORK/r7r3-scratch/claude-agentj-${stamp}`, P = S + '-profile', WS = path.resolve(S + '-ws');
  const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_URL; delete env.NODE_OPTIONS; delete env.NO_COLOR;
const { Screen } = require('./vt-screen.cjs');
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
const flat = s => strip(s).replace(/[─-╿]/g, ' ').replace(/\s+/g, ' ');
const checks = {}, notes = {};
const check = (name, ok) => { checks[name] = !!ok; return !!ok; };

function host(dir) {
  const h = spawn(node, [path.join(root, 'src/core-host/core-host.cjs'), dir], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let o = ''; h.stdout.on('data', d => { o += d; }); h.stderr.on('data', d => { o += d; });
  const ready = new Promise((res, rej) => { const t = setInterval(() => { if (o.includes('{"status":"READY"')) { clearInterval(t); res(); } }, 100); h.on('exit', c => { clearInterval(t); rej(Error('HOST_EXIT_' + c + ' ' + o.slice(-300))); }); });
  return { ready, stop: () => new Promise(r => { if (h.exitCode !== null) return r(h.exitCode); h.once('exit', r); h.send({ type: 'R7R3_STOP' }); }) };
}
function cli(steps, extra = [], timeoutMs = 180000) {
  return new Promise(resolve => {
    const term = pty.spawn(node, [path.join(root, 'src/cli/w5-main.cjs'), '--session', S, '--profile', P, ...extra], { cols: 140, rows: 46, cwd: root, env: { ...env, PYTHONIOENCODING: 'utf-8', DAMAR_WORKSPACE: WS }, useConpty: true });
    let all = '', buf = '', i = 0, busy = false; const screen = new Screen(140, 46), shots = []; let lastShot = '';
    const timer = setTimeout(() => { checks['TIMEOUT@' + (steps[i]?.[0])] = false; notes.tail = flat(buf).slice(-1500); term.kill(); }, timeoutMs);
    term.onData(d => {
      all += d; buf += d; screen.feed(d); { const st = screen.text(); if (st !== lastShot) { shots.push(st); lastShot = st; } } const s = steps[i];
      if (!s || busy || !s[1](flat(buf))) return;
      busy = true; checks['step: ' + s[0]] = true; notes['frame: ' + s[0]] = flat(buf).slice(-700); i++; buf = '';
      setTimeout(async () => { try { await s[2]?.(term); } catch (e) { checks['step: ' + s[0]] = false; notes[s[0]] = String(e.message).slice(0, 200); } busy = false; }, 250);
    });
    term.onExit(({ exitCode }) => { clearTimeout(timer); resolve({ completed: i, of: steps.length, exitCode, text: flat(all), raw: strip(all), unstripped: all, screens: shots.join('\n\f\n') }); });
  });
}
const ready = /Enter (?:send|kirim)/;
// Idle = the newest frame after the last busy spinner shows the idle footer (frames accumulate in the buffer).
const idle = t => { const k = t.lastIndexOf('Working'); return ready.test(k < 0 ? t : t.slice(k)); };

(async () => {
  let report;
  fs.mkdirSync(WS, { recursive: true });
  fs.writeFileSync(path.join(WS, 'calc.py'), 'def add(a, b):\n    return a - b\n\n\ndef average(values):\n    total = sum(values)\n    return total / len(values)\n');
  fs.writeFileSync(path.join(WS, 'test_calc.py'), 'import unittest\nfrom calc import add, average\n\n\nclass CalcTest(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n\n    def test_average(self):\n        self.assertEqual(average([2, 4]), 3)\n\n\nif __name__ == "__main__":\n    unittest.main()\n');
  fs.writeFileSync(path.join(WS, 'README.md'), '# Calc demo\n\nSmall calculator module with unit tests.\n');
  const h = host(S);
  try {
    await h.ready;
    const run = await cli([
      ['started', t => ready.test(t), term => term.write('Explain this project\r')],
      ['explained (read-only tools, no card)', t => /This project has 3 files at the root/.test(t) && /\[GLOB\]/.test(t) && /\[READ\]/.test(t) && idle(t), term => term.write('Run the tests and fix the bug\r')],
      ['run card', t => /Approval required/.test(t) && /CRITICAL \/ WORKSPACE/.test(t) && /python -m unittest/.test(t) && /3\. Deny/.test(t), term => term.write('2')],
      ['edit card', t => /Approval required/.test(t) && /Tool workspace_edit/.test(t), term => term.write('1')],
      ['fixed and verified', t => /Tests re-run and pass/.test(t) && /diff · calc\.py/.test(t) && idle(t), term => term.write('/s')],
      ['palette', t => /COMMAND PALETTE/.test(t) && /▸ \/settings/.test(t) && /\/sandbox/.test(t), term => { term.write('\x15'); setTimeout(() => term.write('/diff\r'), 300); }],
      ['/diff', t => /(Perubahan oleh Damar|Changes by Damar)/.test(t) && /calc\.py +\+1 -1/.test(t) && idle(t), term => term.write('/sandbox\r')],
      ['/sandbox', t => /Job Object/.test(t) && idle(t), term => term.write('/undo\r')],
      ['undo card', t => /Approval required/.test(t) && /Tool undo/.test(t) && /calc\.py/.test(t), term => term.write('1')],
      ['undone', t => /(Di-undo|Undone): calc\.py/.test(t) && idle(t), term => term.write('/redo\r')],
      ['redo card', t => /Approval required/.test(t) && /Tool redo/.test(t), term => term.write('1')],
      ['redone', t => /(Di-redo|Redone): calc\.py/.test(t) && idle(t), term => term.write('/memory add Always run the tests with python -m unittest\r')],
      ['memory card', t => /Approval required/.test(t) && /Tool project memory/.test(t), term => term.write('1')],
      ['memory saved', t => /(Disimpan ke memori proyek|Saved to project memory)/.test(t) && idle(t), term => term.write('/memory\r')],
      ['memory listed', t => /(Memori proyek untuk|Project memory for)/.test(t) && /1\. Always run the tests/.test(t) && idle(t), term => term.write('Delegate in parallel a review of calc.py to Pandawa sub-agents\r')],
      ['parallel delegate card', t => /Approval required/.test(t) && /Tool pandawa_delegate/.test(t), term => term.write('1')],
      ['parallel sub-agents finished', t => /Sub-agents ran in parallel/.test(t) && /\[SUB-AGENT\] Janaka/.test(t) && /\[SUB-AGENT\] Sadewa/.test(t) && idle(t), term => term.write('Create a python script hello.py\r')],
      // The terminal is closed while the permission card waits: Core records the turn as INTERRUPTED (client gone).
      ['write card, then the terminal is closed', t => /Approval required/.test(t) && /Tool workspace_write/.test(t), term => term.kill()],
    ]);
    const creds = JSON.parse(fs.readFileSync(path.join(S, 'credentials.json'), 'utf8'));
    const list = await (await fetch('http://127.0.0.1:29623/api/r9/sessions', { headers: { authorization: 'Bearer ' + creds.requester } })).json();
    const sid = list.data.sessions[0]?.sessionId;
    // Core interrupts the orphaned turn after its 5 s disconnect grace. The dead window's session lease (15 s, protection
    // against two windows on one session) is still running: `damar resume` waits for it by itself (D62).
    await new Promise(r => setTimeout(r, 6000));
    const resumed = await cli([
      ['resumed with the interruption notice', t => /(Pekerjaan sebelumnya terputus|Earlier work was interrupted)/.test(t) && /Create a python script hello\.py/.test(t) && idle(t), term => term.write('/continue\r')],
      ['continue: write card', t => /Approval required/.test(t) && /Tool workspace_write/.test(t), term => term.write('1')],
      ['continue: run card', t => /Approval required/.test(t) && /python hello\.py/.test(t), term => term.write('1')],
      ['continued work completed', t => /Halo dari DAMAR/.test(t) && idle(t), term => term.write('exit\r')],
    ], ['resume', sid]);
    check('all steps completed', run.completed === run.of && run.of === 18 && resumed.completed === resumed.of);
    check('live plan reached 4/4', /Plan 4\/4/.test(run.text) && /▰{14}/.test(run.text));
    check('Working glint with MM:SS timer', /Working +00:\d\d/.test(run.text));
    check('sub-agent blocks ran orange then green', /● running/.test(run.text) && /✓ finished/.test(run.text));
    check('intro particle transition drawn', /∙/.test(run.text));
    check('window title spinner while busy', /\x1b\]0;[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] DAMAR\x07/.test(run.unstripped));
    check('prompt shown as typed', /Explain this project/.test(run.text));
    // Read from screen states (ConPTY sends changed cells only, so a row can arrive fragmented in the raw stream).
    check('streamed response box head is plain "Damar"', /│ Damar · (?:streaming|bekerja|working)/.test(run.screens) && !/◆ Damar/.test(run.screens) && !/◆ Damar/.test(run.text));
    check('streaming marker seen', /· streaming/.test(run.text));
    check('diff overlay red/green lines', /- 2 +return a - b/.test(run.text) && /\+ 2 +return a \+ b/.test(run.text));
    check('verification rows', /\[VERIFY\] python -m unittest/.test(run.text) && /✗ exit 1/.test(run.text) && /✓ exit 0/.test(run.text));
    check('calc.py fixed on disk after undo + redo', /return a \+ b/.test(fs.readFileSync(path.join(WS, 'calc.py'), 'utf8')));
    check('interrupted file completed by /continue', fs.existsSync(path.join(WS, 'hello.py')));
    check('exit receipt', /resume [a-f0-9]{64}/.test(resumed.text));
    check('no credential in terminal output', !Object.values(creds).some(v => typeof v === 'string' && v.length > 16 && (run.raw.includes(v) || resumed.raw.includes(v))));
    const detail = sid ? await (await fetch('http://127.0.0.1:29623/api/r9/sessions/' + sid, { headers: { authorization: 'Bearer ' + creds.requester } })).json() : null;
    const convo = detail?.data?.conversation || [];
    check('session journal holds the conversation', convo.some(m => m.role === 'user' && m.text === 'Run the tests and fix the bug') && convo.some(m => /Tests re-run and pass/.test(m.text)));
    notes.sessionUsage = detail?.data?.usage;
    const ok = Object.values(checks).every(Boolean) && Object.keys(checks).length > 0;
    report = { pass: ok, result: ok ? 'PASS' : 'FAIL', checks, notes, steps: `${run.completed}/${run.of}`, resumedSteps: `${resumed.completed}/${resumed.of}`, exitCode: run.exitCode, workspace: WS, coreDir: S };
  } catch (error) {
    report = { pass: false, result: 'FAIL', error: String(error.stack || error).slice(0, 1500), checks, notes };
  } finally { await h.stop(); }
  if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ result: report.result, steps: report.steps, failed: Object.entries(report.checks || {}).filter(([, v]) => !v).map(([k]) => k), error: report.error, tail: report.notes?.tail }, null, 1));
  process.exitCode = report.result === 'PASS' ? 0 : 1;
  setTimeout(() => process.exit(), 500).unref?.();  // node-pty agent handles can keep the loop alive
  setTimeout(() => process.exit(), 1500);
})();

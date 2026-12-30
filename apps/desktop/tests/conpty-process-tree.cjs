'use strict';
// Process-tree cleanup: real W5 CLI under ConPTY, 30 cooperative + 30 blocked(double-Esc) cancellations with a large
// transcript (output volume load). Descendants are snapshotted with creation identity while work is running; after
// exit every recorded (pid, creationDate) must be gone. Usage: node tests/conpty-process-tree.cjs <report.json>
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2];
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
const ps = () => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,@{n="c";e={$_.CreationDate.ToUniversalTime().Ticks}},Name | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 1 << 24 }));
function descendants(rootPid) {
  const all = ps(), seen = new Map(), stack = [rootPid];
  while (stack.length) { const p = stack.pop(); for (const r of all) if (r.ParentProcessId === p && !seen.has(r.ProcessId + ':' + r.c)) { seen.set(r.ProcessId + ':' + r.c, { pid: r.ProcessId, created: r.c, name: r.Name }); stack.push(r.ProcessId); } }
  return [...seen.values()];
}
const env = { ...process.env, PYTHONIOENCODING: 'utf-8' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
const scratch = fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/claude-ptree-'), receipt = path.join(scratch, 'exit.json');
const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'tests/native-cli-supervisor.cjs'), 'w5-main.cjs', '-', receipt], { cols: 120, rows: 40, cwd: root, env, useConpty: true });
const supervisorPid = term.pid;
const recorded = new Map(); let buf = '', phase = 'start', ops = 0, snapshots = 0;
const samples = [];
const plan = [...Array(10).fill('help'), ...Array(30).fill('coop'), ...Array(30).fill('double')];
const timer = setTimeout(() => { phase = 'TIMEOUT@' + phase + ':' + ops; term.kill(); }, 300000);
let at = 0;
function next() {
  const step = plan[ops];
  if (!step) { phase = 'exit'; buf = ''; term.write('exit\r'); return; }
  buf = '';
  if (step === 'help') { phase = 'help'; term.write('help\r'); return; }
  phase = step === 'coop' ? 'run-coop' : 'run-double';
  term.write((step === 'coop' ? 'diagnostic' : 'diagnostic blocked') + '\r');
}
term.onData(d => {
  buf += d; const t = strip(buf);
  if (phase === 'start' && /Enter (?:send|kirim)/.test(t)) next();
  else if (phase === 'help' && /canonicalCommands|keymap|product gates incomplete\./.test(t) && /Enter (?:send|kirim)/.test(t)) { phase = 'help-wait'; ops++; setTimeout(next, 250); }
  else if (phase.startsWith('run-') && /RUNNING ([a-f0-9-]{36}) owned diagnostic ready/.test(t)) {
    const op = /RUNNING ([a-f0-9-]{36})/.exec(t)[1];
    const double = phase === 'run-double'; phase = 'cancel'; buf = '';
    if (ops % 6 === 0) { for (const r of descendants(supervisorPid)) recorded.set(r.pid + ':' + r.created, r); snapshots++; }
    at = performance.now(); term.write('\x1b'); if (double) setTimeout(() => term.write('\x1b'), 150);
    samples.push({ op, double });
  } else if (phase === 'cancel' && /CANCELLED_CONFIRMED [a-f0-9-]{36}/.test(t) && /Enter (?:send|kirim)/.test(t)) {
    phase = 'cancel-wait'; samples.at(-1).confirmedMs = Math.round(performance.now() - at); ops++; setTimeout(next, 150);
  }
});
term.onExit(async ({ exitCode }) => {
  clearTimeout(timer); await new Promise(r => setTimeout(r, 1500));
  let child = null; try { child = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch {}
  const live = new Set(ps().map(r => r.ProcessId + ':' + r.c));
  const survivors = [...recorded.values()].filter(r => live.has(r.pid + ':' + r.created));
  const names = [...new Set([...recorded.values()].map(r => r.name))];
  const ms = samples.filter(s => s.confirmedMs >= 0).map(s => s.confirmedMs).sort((a, b) => a - b), q = p => ms[Math.min(ms.length - 1, Math.ceil(p * ms.length) - 1)];
  const report = { classification: 'CONPTY_SYNTHETIC process-tree inventory (creation identity)', operations: samples.length, confirmed: ms.length, transcriptLoad: '10 x help output before cancellations',
    snapshots, descendantsRecorded: recorded.size, descendantNames: names, survivorsAfterExit: survivors, confirmedPromptMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: ms.at(-1) },
    phase, childExit: child, outerExitCode: exitCode, physicalInput: 'NOT_RUN',
    pass: phase === 'exit' && child?.code === 0 && samples.length === 60 && ms.length === 60 && recorded.size > 0 && survivors.length === 0 };
  fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, survivorsAfterExit: survivors.length })); process.exit(report.pass ? 0 : 1);
});

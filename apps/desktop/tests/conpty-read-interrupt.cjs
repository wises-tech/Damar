'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..');
const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/cli/main.cjs')],
  { cols: 80, rows: 24, cwd: root, env: process.env, useConpty: true });
let output = '', phase = 0, start = null, timer, timedOut = false;
const checks = [];
const deadline = setTimeout(() => { timedOut = true; term.kill(); }, 10000);
term.onData(data => {
  output += data;
  if (phase === 0 && output.includes('DAMAR >')) {
    phase = 1;
    // Offline status is expected to fail promptly; this test checks no phantom success or hung prompt.
    term.write('status\r');
  } else if (phase === 1 && output.includes('Read failed.')) {
    checks.push('offline runtime produces failure, no fabricated state'); phase = 2;
    term.write('draft-to-clear');
    timer = setTimeout(() => { start = performance.now(); term.write('\x03'); }, 80);
  } else if (phase === 2 && output.includes('Input cleared.')) {
    checks.push('Ctrl+C clears draft, keeps process alive'); phase = 3;
    term.write('help\r');
  } else if (phase === 3 && output.includes('candidateCloseReady')) {
    checks.push('prompt remains usable after Ctrl+C'); phase = 4; term.write('exit\r');
  }
});
term.onExit(({ exitCode }) => {
  clearTimeout(deadline); clearTimeout(timer);
  const report = { version: 'cli-engineering-01', scope: 'native ConPTY offline status and draft Ctrl+C only',
    checks, exitCode, timedOut, pass: !timedOut && exitCode === 0 && phase === 4,
    runningEsc: 'NOT_RUN', output };
  fs.writeFileSync(require('./evidence-out.cjs')('conpty-offline-ctrlc.json'), JSON.stringify(report, null, 2));
  setTimeout(() => process.exit(report.pass ? 0 : 1), 100);
});

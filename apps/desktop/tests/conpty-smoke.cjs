'use strict';
// Native ConPTY transport proof only, not a visible Windows Terminal acceptance test.
const fs = require('node:fs');
const path = require('node:path');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..');
const direct = process.argv.includes('--direct');
const term = pty.spawn(direct ? path.join(root, 'inherited-v53', 'node.exe') : 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
  direct ? [path.join(root, 'src', 'cli', 'main.cjs')] : ['-NoLogo', '-NoProfile', '-File', path.join(root, 'RUN_DAMAR_CLI.ps1')],
  { cols: 80, rows: 24, cwd: root, env: process.env, useConpty: true });
let output = '', phase = 0, timedOut = false;
const events = [];
const timeout = setTimeout(() => { timedOut = true; term.kill(); }, 12000);
term.onData(data => {
  output += data;
  if (phase === 0 && output.includes('DAMAR >')) {
    phase = 1; events.push('prompt-observed'); term.write('help\r');
  } else if (phase === 1 && output.includes('candidateCloseReady')) {
    phase = 2; events.push('help-response-observed'); term.resize(120, 40); term.write('exit\r');
  }
});
term.onExit(result => {
  clearTimeout(timeout);
  const evidence = { version: 'cli-engineering-01', transport: 'Windows native ConPTY',
    entry: direct ? 'direct-node' : 'powershell-launcher', visibleTerminal: 'NOT_RUN', physicalTyping: 'NOT_RUN', timedOut,
    exitCode: result.exitCode, events, output,
    pass: !timedOut && phase === 2 && result.exitCode === 0 };
  fs.writeFileSync(require('./evidence-out.cjs')(direct ? 'conpty-direct-smoke.json' : 'conpty-smoke.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ...evidence, output: '[stored in evidence/conpty-smoke.json]' }));
  process.exitCode = evidence.pass ? 0 : 1;
  term.onData(() => {});
  setTimeout(() => process.exit(process.exitCode), 100);
});

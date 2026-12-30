'use strict';
// Transport-observed idle-editor acknowledgement. Not display-photon or running-job latency.
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..');
const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/cli/main.cjs')],
  { cols: 80, rows: 24, cwd: root, env: process.env, useConpty: true });
let pending = '', started = false, sentAt = null, exiting = false, timedOut = false;
const durations = [];
const send = () => { sentAt = performance.now(); term.write('\x1b'); };
const deadline = setTimeout(() => { timedOut = true; term.kill(); }, 15000);
term.onData(data => {
  pending += data;
  if (!started && pending.includes('DAMAR >')) {
    started = true; pending = ''; setTimeout(send, 80); return;
  }
  if (started && sentAt !== null && pending.includes('Input cleared.')) {
    durations.push(performance.now() - sentAt); sentAt = null; pending = '';
    if (durations.length < 30) setTimeout(send, 80);
    else if (!exiting) { exiting = true; setTimeout(() => term.write('exit\r'), 80); }
  }
});
term.onExit(({ exitCode }) => {
  clearTimeout(deadline);
  const sorted = [...durations].sort((a, b) => a - b);
  const percentile = p => sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null;
  const report = { version: 'cli-engineering-01', terminal: 'Windows native ConPTY', scenario: 'idle editor Esc only',
    measurement: 'PTY input write to acknowledgement text in PTY output, NOT actual key-event-to-visible rendering',
    runningCancellation: 'NOT_RUN', load: 'normal, uncontrolled host background load',
    samples: durations.length, units: 'ms', p50: percentile(.5), p95: percentile(.95), p99: percentile(.99),
    max: sorted.at(-1) ?? null, raw: durations, exitCode, timedOut,
    scopePass: !timedOut && exitCode === 0 && durations.length === 30,
    mandatoryEscGate: 'NOT_RUN' };
  fs.writeFileSync(require('./evidence-out.cjs')('conpty-idle-esc-latency.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report)); setTimeout(() => process.exit(report.scopePass ? 0 : 1), 100);
});

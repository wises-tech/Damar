'use strict';
// Actual W5 CLI through ConPTY against the run-owned isolated Core host (live authenticated catalog reads).
// Usage: node tests/conpty-core-catalog-live.cjs <report.json>
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..');
const out = process.argv[2];
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const session = `D:/Damar/R9_WORK/r7r3-scratch/claude-cli-live-${stamp}`;
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_URL; delete env.NODE_OPTIONS;
const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), session], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let hostOut = '';
host.stdout.on('data', d => { hostOut += d; if (hostOut.includes('{"status":"READY"') && !started) start(); });
host.on('exit', code => { if (!started) finish({ pass: false, error: 'HOST_EXIT_' + code }); });
let started = false;
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
function finish(report) {
  const stopHost = new Promise(resolve => { if (host.exitCode !== null) return resolve(host.exitCode); host.once('exit', resolve); host.send({ type: 'R7R3_STOP' }); });
  stopHost.then(code => { report.hostExitCode = code; fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); process.exit(report.pass && code === 0 ? 0 : 1); });
}
function start() {
  started = true;
  const receipt = path.join(session, 'cli-exit.json');
  // --no-session: CLI without a session must reach every catalog uniformly and report authorization unavailable.
  const noSession = process.argv.includes('--no-session');
  const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'tests/native-cli-supervisor.cjs'), 'w5-main.cjs', noSession ? '-' : session, receipt], { cols: 120, rows: 40, cwd: root, env: { ...env, PYTHONIOENCODING: 'utf-8' }, useConpty: true });
  const steps = noSession ? ['tools list', 'agents list', 'cost', 'clear', 'exit'] : ['tools list', 'agents list', 'plugins list', 'mcp list', 'skills list', 'safety status', 'memory stats', 'context status', 'cost', 'clear', 'exit'];
  const seen = {};
  let output = '', step = 0, prompts = 0, timedOut = false;
  const timer = setTimeout(() => { timedOut = true; term.kill(); }, 45000);
  // Full-frame redraws repeat the prompt hint, so pace commands after the first prompt instead of counting hints.
  term.onData(data => {
    output += data;
    if (!prompts && /Enter (?:send|kirim)/.test(output)) {
      prompts = 1;
      const next = () => { if (step < steps.length) { term.write(steps[step++] + '\r'); setTimeout(next, 2500); } };
      setTimeout(next, 500);
    }
  });
  term.onExit(async result => {
    clearTimeout(timer); await new Promise(r => setTimeout(r, 200));
    let child = null; try { child = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch {}
    const text = strip(output);
    if (process.env.CONPTY_DEBUG_DUMP) fs.writeFileSync(process.env.CONPTY_DEBUG_DUMP, text);
    Object.assign(seen, {
      // Transcript auto-scrolls to the tail: entry 64 must be visible and entries 65-66 must be cut by the 64 bound.
      toolsReadOnly: /mataDewa\.mataDewa_assets_near/.test(text) && !/weather\.currentWeather|system\.time\.currentTime/.test(text),
      truncatedMarker: /"truncated":\s*true/.test(text),
      pandawa: /pandawa:[a-z]/.test(text),
      coreHttpReadback: (text.match(/Core HTTP readback/g) || []).length > 0,
      authorizationUnavailable: /CORE_AUTHORIZATION_REQUIRED|authorization unavailable/i.test(text),
      skillsUnavailable: /NO_ESTABLISHED_CORE_SKILLS_HTTP_CONTRACT|skills[^\n]{0,60}UNAVAILABLE/i.test(text),
      sessionRequiredRejection: /EXPLICIT_PRIVATE_SESSION_REQUIRED/.test(text),
      costUsage: /"inferenceDispatched"|"countedReceipts"|unknown/i.test(text),
      clearAck: /Visible transcript cleared/.test(text),
      coreExtras: /cliApprovalPolicy/.test(text) && /contents.{0,6}not projected/.test(text) && /UNAVAILABLE_NOT_REPORTED_BY_CORE/.test(text) && !/claude-cli-live-[0-9]+.canonical.data/.test(text),
      tokenInOutput: (() => { try { return text.includes(JSON.parse(fs.readFileSync(path.join(session, 'console-credentials.json'), 'utf8')).console); } catch { return null; } })(),
    });
    const report = { classification: 'CONPTY_SYNTHETIC', flow: 'core-host start -> W5 CLI --session -> ' + steps.join(' -> '), terminal: 'ConPTY 120x40', stepsSent: step, seen, childExit: child, outerExitCode: result.exitCode, timedOut, physicalInput: 'NOT_RUN', rawOutputCaptured: false,
      pass: !timedOut && step === steps.length && child?.code === 0 && seen.clearAck && !seen.sessionRequiredRejection && (noSession
        ? seen.authorizationUnavailable && !seen.toolsReadOnly
        : seen.toolsReadOnly && seen.pandawa && seen.coreExtras && !seen.authorizationUnavailable && seen.tokenInOutput === false) };
    report.mode = noSession ? 'no-session' : 'session';
    if (!report.pass) report.tail = text.slice(-1500);
    finish(report);
  });
}
setTimeout(() => { if (!started) finish({ pass: false, error: 'HOST_READY_TIMEOUT' }); }, 60000).unref();

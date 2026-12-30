'use strict';
// HUD-06 journey: real W5 CLI (ConPTY) -> Owner modal (Esc deny, then Allow Once) -> Core Pandawa run through
// canonical agentHub + offline fixture provider -> Core readback drives the sidebar rows -> Core usage receipts.
// Usage: node tests/conpty-subagent-hud.cjs <report.json>
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2];
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const session = `D:/Damar/R9_WORK/r7r3-scratch/claude-hud06-${stamp}`;
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_URL; delete env.NODE_OPTIONS;
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), session], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let hostOut = '', started = false;
host.stdout.on('data', d => { hostOut += d; if (!started && hostOut.includes('{"status":"READY"')) { started = true; journey(); } });
host.on('exit', code => { if (!started) finish({ pass: false, error: 'HOST_EXIT_' + code }); });
setTimeout(() => { if (!started) finish({ pass: false, error: 'HOST_READY_TIMEOUT' }); }, 90000).unref();
function finish(report) {
  const done = new Promise(r => { if (host.exitCode !== null) return r(host.exitCode); host.once('exit', r); host.send({ type: 'R7R3_STOP' }); });
  done.then(code => { report.hostExitCode = code; fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); process.exit(report.pass && code === 0 ? 0 : 1); });
}
const coreRuns = () => { try { return fs.readFileSync(path.join(session, 'pandawa-runs.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
function journey() {
  const receipt = path.join(session, 'cli-exit.json');
  const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'tests/native-cli-supervisor.cjs'), 'w5-main.cjs', session, receipt], { cols: 140, rows: 44, cwd: root, env: { ...env, PYTHONIOENCODING: 'utf-8' }, useConpty: true });
  let all = '', buf = '', phase = 'start';
  const checks = [], timer = setTimeout(() => { checks.push('TIMEOUT@' + phase); term.kill(); }, 90000);
  const say = (next, text, delay = 120) => { phase = next; buf = ''; setTimeout(() => term.write(text + '\r'), delay); };
  term.onData(d => {
    all += d; buf += d; const t = strip(buf);
    if (phase === 'start' && /Enter (?:send|kirim)/.test(t)) say('deny', 'subagent run puntadewa synthetic HUD-06 delegation check');
    else if (phase === 'deny' && /Approval required/.test(t)) { phase = 'denied'; buf = ''; term.write('\x1b'); }
    else if (phase === 'denied' && /OWNER_CONFIRMATION_CANCELLED/.test(t)) {
      if (coreRuns().length) { checks.push('FAIL: denied run reached Core'); term.kill(); return; }
      checks.push('Esc denied Owner modal; zero Core runs'); say('allow', 'subagent run puntadewa synthetic HUD-06 delegation check');
    } else if (phase === 'allow' && /Approval required/.test(t)) { phase = 'allowed'; buf = ''; term.write('\x1b[A'); setTimeout(() => term.write('\r'), 120); }
    else if (phase === 'allowed' && /(?:· |state +)ACCEPTED\b/.test(t)) { checks.push('Allow Once dispatched exactly one Core run'); say('list1', 'subagent list', 1500); }
    else if (phase === 'list1' && /(?:· |state +)COMPLETED\b/.test(t) && /offline fixture reply/.test(t)) { checks.push('Core readback COMPLETED with fixture output'); say('usage', 'usage', 400); }
    else if (phase === 'usage' && /core-durable-receipts/.test(t) && /confirmedReceipts\s*1\b/.test(t)) { checks.push('usage from Core durable receipts'); say('slow', 'subagent run janaka [fixture:slow:4000] synthetic long delegation'); }
    else if (phase === 'slow' && /Approval required/.test(t)) { phase = 'slowAllowed'; buf = ''; term.write('\x1b[A'); setTimeout(() => term.write('\r'), 120); }
    else if (phase === 'slowAllowed' && /(?:· |state +)ACCEPTED\b/.test(t)) say('listRunning', 'subagent list', 800);
    else if (phase === 'listRunning' && /(?:· |state +)RUNNING\b/.test(t)) { checks.push('RUNNING observed from Core readback'); say('listDone', 'subagent list', 5000); }
    else if (phase === 'listDone' && (t.match(/(?:· |state +)COMPLETED\b/g) || []).length >= 2) { checks.push('second run COMPLETED from Core'); say('exit', 'exit', 400); }
  });
  term.onExit(async ({ exitCode }) => {
    clearTimeout(timer); await new Promise(r => setTimeout(r, 300));
    let child = null; try { child = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch {}
    const text = strip(all), runs = coreRuns();
    const states = runs.filter(r => r.state).map(r => r.state);
    const token = (() => { try { const c = JSON.parse(fs.readFileSync(path.join(session, 'credentials.json'), 'utf8')); return text.includes(c.owner) || text.includes(c.requester); } catch { return null; } })();
    const sidebar = { completedRow: /Puntadewa\s+(?:selesai|finished)/.test(text), runningRow: /Janaka\s+(?:berjalan|running)/.test(text), modelLabel: /offline fixture damar-offline-fixture-a/.test(text) };
    const report = { classification: 'CONPTY_SYNTHETIC + LIVE_ISOLATED_CORE + OFFLINE_FIXTURE_PROVIDER', flow: 'W5 CLI -> Owner modal deny/allow -> Core Pandawa run -> readback -> usage', checks, phase,
      coreRunEvents: states, coreAcceptedRuns: runs.filter(r => r.state === 'ACCEPTED').length, sidebar, credentialInOutput: token, childExit: child, outerExitCode: exitCode, physicalInput: 'NOT_RUN',
      pass: phase === 'exit' && child?.code === 0 && runs.filter(r => r.state === 'ACCEPTED').length === 2 && sidebar.completedRow && sidebar.runningRow && token === false };
    if (!report.pass) report.tail = text.slice(-2500);
    finish(report);
  });
}

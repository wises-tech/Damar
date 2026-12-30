'use strict';
// Completion race / unknown outcome: real W5 CLI, Owner Allow Once, then Esc 0-150 ms later while the Core POST is in
// flight. Each CLI outcome must agree with Core: ACCEPTED or held -> reconcile by readback; never a replay or duplicate.
// Usage: node tests/conpty-subagent-race.cjs <report.json> [iterations]
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2], N = Number(process.argv[3] || 30);
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const session = `D:/Damar/R9_WORK/r7r3-scratch/claude-race-${stamp}`;
const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_URL; delete env.NODE_OPTIONS;
const { Screen } = require('./vt-screen.cjs');
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
const host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), session], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let hostOut = '', started = false;
host.stdout.on('data', d => { hostOut += d; if (!started && hostOut.includes('{"status":"READY"')) { started = true; go(); } });
host.on('exit', c => { if (!started) finish({ pass: false, error: 'HOST_EXIT_' + c }); });
function finish(report) {
  const done = new Promise(r => { if (host.exitCode !== null) return r(host.exitCode); host.once('exit', r); host.send({ type: 'R7R3_STOP' }); });
  done.then(code => { report.hostExitCode = code; fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, iterations: undefined })); process.exit(report.pass && code === 0 ? 0 : 1); });
}
const coreEvents = () => { try { return fs.readFileSync(path.join(session, 'pandawa-runs.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
function go() {
  const receipt = path.join(session, 'cli-exit.json');
  const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'tests/native-cli-supervisor.cjs'), 'w5-main.cjs', session, receipt], { cols: 140, rows: 44, cwd: root, env: { ...env, PYTHONIOENCODING: 'utf-8' }, useConpty: true });
  let buf = '', phase = 'start', i = 0, cur = null; const its = []; const screen = new Screen(140, 44);
  const timer = setTimeout(() => { phase = 'TIMEOUT@' + phase + ':' + i; term.kill(); }, 300000);
  const send = (p, s, d = 100) => { phase = p; buf = ''; setTimeout(() => term.write(s + '\r'), d); };
  const nextIt = () => { if (i >= N) return send('exit', 'exit', 300); cur = { i, escDelayMs: (i * 37) % 151 }; send('cmd', `subagent run nakula [fixture:slow:${40 + (i % 5) * 30}] synthetic race ${i}`); };
  term.onData(d => {
    buf += d; screen.feed(d); const t = strip(buf);
    if (phase === 'start' && /Enter (?:send|kirim)/.test(t)) nextIt();
    else if (phase === 'cmd' && /Approval required/.test(t)) { phase = 'allowed'; buf = ''; term.write('\x1b[A'); setTimeout(() => { term.write('\r'); setTimeout(() => term.write('\x1b'), cur.escDelayMs); }, 100); }
    else if (phase === 'allowed') {
      // Full-frame redraws repeat older transcript JSON: only the LAST match in the frame is the current result.
      const m = [...t.matchAll(/(?:· |state +)(ACCEPTED|DUPLICATE|OUTCOME_UNKNOWN_HELD|REJECTED)\b/g)].at(-1);
      const aborted = /CANCELLED_CONFIRMED|OUTCOME_UNKNOWN_HELD|SERVICE_RESPONSE_UNAVAILABLE|CLI_FAILED/.test(t) && /Enter (?:send|kirim)/.test(t);
      // The request id is read from the screen (ConPTY sends only changed cells, so the stream can hold a fragmented
      // row); the bottom-most id on screen belongs to the newest result.
      const rid = [...screen.text().matchAll(/requestId\s*(req_[a-f0-9]{32})\b/g)].at(-1) || [...t.matchAll(/requestId\s*(req_[a-f0-9]{32})\b/g)].at(-1);
      if ((m || aborted) && /Enter (?:send|kirim)/.test(t)) {
        cur.cli = m ? m[1] : 'ABORTED_NO_RESULT'; cur.requestId = rid ? rid[1] : null;
        if (cur.requestId && cur.cli !== 'ACCEPTED') send('reconcile', 'subagent reconcile ' + cur.requestId, 600);
        else { its.push(cur); i++; setTimeout(nextIt, 250); phase = 'gap'; }
      }
    } else if (phase === 'reconcile' && /(?:· |state +)(RECONCILED|NOT_FOUND_HELD|NO_HOLD)\b/.test(t) && /Enter (?:send|kirim)/.test(t)) {
      cur.reconcile = [...t.matchAll(/(?:· |state +)(RECONCILED|NOT_FOUND_HELD|NO_HOLD)\b/g)].at(-1)[1]; its.push(cur); i++; phase = 'gap'; setTimeout(nextIt, 250);
    }
  });
  term.onExit(async ({ exitCode }) => {
    clearTimeout(timer); await new Promise(r => setTimeout(r, 2500));
    let child = null; try { child = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch {}
    const ev = coreEvents(), accepted = ev.filter(e => e.state === 'ACCEPTED');
    const byReq = new Map(accepted.map(e => [e.requestId, e.runId]));
    const dupReq = accepted.length - byReq.size;
    const holds = fs.existsSync(path.join(session, 'cli-subagent-intents')) ? fs.readdirSync(path.join(session, 'cli-subagent-intents')) : [];
    const disagreements = its.filter(x => x.requestId && ((x.cli === 'ACCEPTED' || x.reconcile === 'RECONCILED') !== byReq.has(x.requestId)));
    const unresolvedHeld = its.filter(x => x.reconcile === 'NOT_FOUND_HELD');
    const counts = its.reduce((a, x) => { const k = x.cli + (x.reconcile ? '/' + x.reconcile : ''); a[k] = (a[k] || 0) + 1; return a; }, {});
    const report = { classification: 'CONPTY_SYNTHETIC + LIVE_ISOLATED_CORE completion race', iterations: its, outcomeCounts: counts, coreRuns: accepted.length, duplicateRunsPerRequestId: dupReq,
      cliCoreDisagreements: disagreements.length, heldNotFoundAtCore: unresolvedHeld.length, remainingHoldFiles: holds.length, phase, childExit: child, outerExitCode: exitCode,
      pass: phase === 'exit' && child?.code === 0 && its.length === N && dupReq === 0 && disagreements.length === 0 && holds.length === unresolvedHeld.length };
    finish(report);
  });
}
setTimeout(() => { if (!started) finish({ pass: false, error: 'HOST_READY_TIMEOUT' }); }, 90000).unref();

'use strict';
// Session history journey on the real W5 CLI (ConPTY) against real isolated Core hosts. Offline fixture providers only.
// new session -> work -> exit receipt -> clean Core restart -> `sessions` list -> resume from the profile (no flags)
// -> no replay / no duplicated runs, plans or tokens -> concurrent attach refused -> foreign id -> Core crash and
// --recover-from into a new directory -> resume there -> English receipt -> no credential anywhere in history or output.
// Usage: node tests/conpty-session-journey.cjs <report.json>
const fs = require('node:fs'), path = require('node:path'), { spawn, spawnSync } = require('node:child_process');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2], node = path.join(root, 'inherited-v53/node.exe');
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const base = `D:/Damar/R9_WORK/r7r3-scratch/claude-sess-${stamp}`, S1 = base + '-s1', S2 = base + '-s2', P = base + '-profile';
  const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_URL; delete env.NODE_OPTIONS; delete env.NO_COLOR;
const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
const flat = s => strip(s).replace(/[─-╿]/g, ' ').replace(/\s+/g, ' ');
const wait = ms => new Promise(r => setTimeout(r, ms));
const checks = {}, notes = {}, outputs = [];
const check = (name, ok) => { checks[name] = !!ok; return !!ok; };

function host(dir, extra = []) {
  const h = spawn(node, [path.join(root, 'src/core-host/core-host.cjs'), dir, ...extra], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let o = ''; h.stdout.on('data', d => { o += d; }); h.stderr.on('data', d => { o += d; });
  const ready = new Promise((res, rej) => { const t = setInterval(() => { if (o.includes('{"status":"READY"')) { clearInterval(t); res(); } }, 100); h.on('exit', c => { clearInterval(t); rej(Error('HOST_EXIT_' + c + ' ' + o.slice(-300))); }); setTimeout(() => rej(Error('READY_TIMEOUT')), 90000).unref(); });
  return { h, ready, stop: () => new Promise(r => { if (h.exitCode !== null) return r(h.exitCode); h.once('exit', r); h.send({ type: 'R7R3_STOP' }); }), kill: () => new Promise(r => { h.once('exit', () => r()); h.kill('SIGKILL'); }) };
}
const creds = dir => JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
async function api(dir, route, body) {
  const r = await fetch('http://127.0.0.1:29623' + route, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + creds(dir).requester, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
function cli(args, steps, label, timeoutMs = 120000) {
  return new Promise(resolve => {
    const term = pty.spawn(node, [path.join(root, 'src/cli/w5-main.cjs'), ...args], { cols: 140, rows: 44, cwd: root, env: { ...env, PYTHONIOENCODING: 'utf-8' }, useConpty: true });
    let all = '', buf = '', i = 0, busy = false;
    const timer = setTimeout(() => { checks[label + ':TIMEOUT@' + (steps[i]?.[0])] = false; notes[label + ':tail'] = flat(buf).slice(-1200); term.kill(); }, timeoutMs);
    term.onData(d => {
      all += d; buf += d; const s = steps[i];
      if (!s || busy || !s[1](flat(buf))) return;
      busy = true; checks[label + ': ' + s[0]] = true; i++; buf = '';
      setTimeout(async () => { try { await s[2]?.(term); } catch (e) { checks[label + ': ' + s[0]] = false; notes[label + ':' + s[0]] = String(e.message).slice(0, 200); } busy = false; }, 200);
    });
    term.onExit(({ exitCode }) => { clearTimeout(timer); outputs.push(strip(all)); resolve({ completed: i, of: steps.length, exitCode, text: flat(all) }); });
  });
}
const ready = /Enter (?:send|kirim)/;
const allow = term => { term.write('\x1b[A'); setTimeout(() => term.write('\r'), 150); };
const RESUME = /resume ([a-f0-9]{64})/;

(async () => {
  let report;
  try {
    // 1. New session with real work, then exit while a Core-owned sub-agent run is still in progress.
    let h = host(S1); await h.ready;
    const a = await cli(['--session', S1, '--profile', P], [
      ['started', t => ready.test(t), term => term.write('diagnostic\r')],
      ['owned worker running', t => /owned diagnostic ready/.test(t), term => term.write('\x1b')],
      ['interrupt confirmed', t => /CANCELLED_CONFIRMED/.test(t) && ready.test(t), term => term.write('plan synthetic session journey\r')],
      ['plan acknowledged', t => /ACKNOWLEDGED/.test(t) && ready.test(t), term => term.write('subagent run janaka [fixture:slow:5000] synthetic background run\r')],
      ['owner modal', t => /Approval required/.test(t), allow],
      ['run accepted', t => /(?:· |state +)ACCEPTED\b/.test(t) && ready.test(t), async term => {
        const list = (await api(S1, '/api/r9/sessions')).body.data.sessions;
        notes.sessionsWhileOpen = list.length; const id = list[0]?.sessionId; notes.sessionId = id;
        const other = await api(S1, `/api/r9/sessions/${id}/attach`, { client: 'intruder_client_01' });
        check('concurrent attach from a second client is refused', other.status === 409 && other.body.error === 'SESSION_ATTACHED_ELSEWHERE');
        term.write('exit\r');
      }],
    ], 'A');
    const id = (RESUME.exec(a.text) || [])[1];
    check('A: Indonesian receipt states the session was saved', /Sesi tersimpan\./.test(a.text) && /Untuk melanjutkan sesi ini, jalankan:/.test(a.text));
    check('A: receipt carries the real session id', !!id && id === notes.sessionId);
    check('A: receipt states the Core sub-agent run is still processing', /run sub-agent masih diproses oleh Core/.test(a.text));
    check('A: receipt resume command points at the packaged launcher', /damar(?:\.cmd)?"? resume [a-f0-9]{64}/.test(a.text));
    check('A: CLI exit code 0', a.exitCode === 0);
    await wait(6500);  // let the Core-owned run finish while no CLI is attached
    // 2. Clean Core restart on the same data directory.
    check('host1 stopped cleanly', (await h.stop()) === 0);
    h = host(S1, ['--resume']); await h.ready;
    // 3. `damar sessions` (non-interactive) through the same entrypoint, using the profile only.
    const list = spawnSync(node, [path.join(root, 'src/cli/w5-main.cjs'), '--profile', P, 'sessions'], { env, encoding: 'utf8', timeout: 30000 });
    outputs.push(list.stdout + list.stderr);
    check('sessions lists the saved session after Core restart', list.status === 0 && list.stdout.includes(id.slice(0, 12)) && /tersimpan/.test(list.stdout));
    // 4. Resume from the profile alone (no --session): transcript, usage and run state restored, nothing re-run.
    const accepted = dir => fs.readFileSync(path.join(dir, 'pandawa-runs.jsonl'), 'utf8').split('\n').filter(l => l.includes('"ACCEPTED"')).length;
    const runsBefore = accepted(S1);
    const b = await cli(['--profile', P, 'resume', id.slice(0, 10)], [
      ['resumed notice', t => /Sesi dilanjutkan:/.test(t) && ready.test(t), term => term.write('subagent list\r')],
      ['run completed in Core while detached', t => /state +COMPLETED\b/.test(t) && /offline fixture reply/.test(t) && ready.test(t), term => term.write('usage\r')],
      ['usage from Core receipts', t => /confirmedReceipts\s*1\b/.test(t) && ready.test(t), term => term.write('bahasa en\r')],
      ['language switched', t => /language English/.test(t), term => setTimeout(() => term.write('exit\r'), 300)],
    ], 'B');
    // The restored transcript is the Core record; the CLI shows its newest lines (older ones are above the viewport).
    const conv = dir => (dir.body.data.conversation || []).map(m => m.text).join('\n');
    const restored = await api(S1, '/api/r9/sessions/' + id);
    check('B: conversation restored from Core (interrupt and plan recorded)', /CANCELLED_CONFIRMED/.test(conv(restored)) && /ACKNOWLEDGED/.test(conv(restored)));
    check('B: newest restored lines visible on resume', /subagent · ACCEPTED|state +ACCEPTED\b/.test(b.text));
    check('B: English receipt after switching language', /Session saved\./.test(b.text) && /To resume this session, run:/.test(b.text) && b.text.includes(id));
    check('no run duplicated or replayed by resume', accepted(S1) === 1 && runsBefore === 1);
    const receipts = fs.readFileSync(path.join(S1, 'usage-receipts.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(r => r.cliSession === id);
    check('usage receipts not duplicated', receipts.length === 1);
    const detail = (await api(S1, '/api/r9/sessions/' + id)).body.data;
    notes.operations = detail.operations.map(o => o.command + ':' + o.state);
    check('operation states recorded (interrupt, plan)', detail.operations.some(o => o.command === 'diagnostic' && o.state === 'CANCELLED_CONFIRMED') && detail.operations.some(o => o.command === 'plan' && o.state === 'COMPLETED'));
    check('session closed after exit', detail.closed === true && detail.attached === false);
    check('approval not replayed: one plan request in history', detail.conversation.filter(m => m.role === 'user' && /plan/.test(m.text)).length === 1);
    // 5. Foreign / unknown session id: rejected, a new session opens instead.
    const c = await cli(['--profile', P, 'resume', 'f'.repeat(64)], [
      ['foreign id rejected', t => /SESSION_NOT_FOUND/.test(t) && ready.test(t), term => term.write('exit\r')],
    ], 'C');
    check('C: foreign id produced a new, separate session', RESUME.test(c.text) && RESUME.exec(c.text)[1] !== id);
    // 6. Core crash while attached, then --recover-from into a new directory and resume there.
    await cli(['--profile', P, 'resume', id], [
      ['resumed before crash', t => /Session resumed:/.test(t) && /Enter send/.test(t), async term => { await h.kill(); notes.crashed = true; await wait(1500); term.kill(); }],
    ], 'D');
    h = host(S2, ['--recover-from', S1]); await h.ready;
    const e = await cli(['--session', S2, '--profile', P, 'resume', id], [
      ['resumed after crash recovery', t => /Session resumed:/.test(t) && /Enter send/.test(t), term => term.write('subagent list\r')],
      ['history and run survived recovery', t => /state +COMPLETED\b/.test(t) && /Enter send/.test(t), term => term.write('exit\r')],
    ], 'E');
    const recovered = await api(S2, '/api/r9/sessions/' + id);
    check('E: transcript survived crash recovery', /ACKNOWLEDGED/.test(conv(recovered)) && /CANCELLED_CONFIRMED/.test(conv(recovered)) && /Session saved\./.test(e.text));
    check('E: no run created by recovery or resume', accepted(S2) === 1);
    // 7. No credential in any ledger, CLI output or receipt.
    const secrets = [S1, S2].flatMap(dir => Object.values(creds(dir)).filter(v => typeof v === 'string' && v.length >= 16));
    const haystack = [fs.readFileSync(path.join(S1, 'cli-sessions.jsonl'), 'utf8'), fs.readFileSync(path.join(S2, 'cli-sessions.jsonl'), 'utf8'), ...outputs].join('\n');
    check('no credential in session ledgers, CLI output or receipts', secrets.length > 0 && !secrets.some(s => haystack.includes(s)));
    check('host2 stopped cleanly', (await h.stop()) === 0);
    const all = Object.values(checks);
    report = { classification: 'CONPTY_SYNTHETIC + LIVE_ISOLATED_CORE session history (offline fixture providers only)', sessionId: id, checks, notes,
      runs: { A: a.completed + '/' + a.of, B: b.completed + '/' + b.of, C: c.completed + '/' + c.of, E: e.completed + '/' + e.of }, liveProviderInference: 0, physicalInput: 'NOT_RUN',
      pass: all.length >= 20 && all.every(Boolean) && a.completed === a.of && b.completed === b.of && c.completed === c.of && e.completed === e.of };
  } catch (error) { report = { pass: false, error: String(error.message).slice(0, 300), checks, notes }; }
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ pass: report.pass, failed: Object.entries(checks).filter(([, v]) => !v).map(([k]) => k), error: report.error }));
  process.exit(report.pass ? 0 : 1);
})();

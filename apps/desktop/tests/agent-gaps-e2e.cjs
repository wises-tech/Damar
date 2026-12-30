'use strict';
// Gap-closing capabilities (the Owner's "beyond Claude Code" list), live on a real isolated Core host with the OFFLINE
// fixture provider: (1) undo/redo/checkpoints of agent file changes, (2) persistent per-project memory, (3) parallel and
// cancellable Pandawa sub-agents with exact usage attribution, (4) resuming interrupted work after a CLI exit, a client
// disconnect or a Core restart. Usage: node tests/agent-gaps-e2e.cjs <out.jsonl>
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), out = process.argv[2], base = 'http://127.0.0.1:29623';
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const dir = `D:/Damar/R9_WORK/r7r3-scratch/claude-gaps-${stamp}`, ws = path.resolve(dir + '-ws'), ws2 = path.resolve(dir + '-ws2');
const rows = [], record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r).slice(0, 600)); };
function launch(resume, target = dir, recoverFrom = null) {
  const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const c = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), target, ...(resume ? ['--resume'] : []), ...(recoverFrom ? ['--recover-from', recoverFrom] : [])], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let so = '', se = ''; c.stdout.on('data', d => so += d); c.stderr.on('data', d => se += d);
  const ready = new Promise((res, rej) => { const t = setInterval(() => { if (so.includes('{"status":"READY"')) { clearInterval(t); res(); } }, 100); c.on('exit', code => { clearInterval(t); rej(Error('EXIT_' + code + ' ' + se.slice(-400))); }); });
  const exited = new Promise(r => c.on('exit', r));
  return { ready, stop: () => { if (c.connected) c.send({ type: 'R7R3_STOP' }); return exited; }, kill: () => { c.kill('SIGKILL'); return exited; } };
}
let creds;
const leaseBeats = new Map();
const call = async (method, p, { who = 'owner', body } = {}) => {
  const headers = { authorization: 'Bearer ' + creds[who] }; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
function startLeaseBeat(session, client) {
  if (leaseBeats.has(session)) return;
  const beat = setInterval(() => call('POST', `/api/r9/sessions/${session}/events`, {
    who: 'requester', body: { client, events: [] },
  }).catch(() => {}), 4000);
  beat.unref?.();
  leaseBeats.set(session, beat);
}
function stopLeaseBeats() { for (const beat of leaseBeats.values()) clearInterval(beat); leaseBeats.clear(); }
async function turn(session, client, text, answers = [], { cwd = ws, onEvent } = {}) {
  const s = await call('POST', '/api/r9/turns', { body: { cliSession: session, client, text, cwd } });
  assert.equal(s.status, 202, JSON.stringify(s.body));
  const id = s.body.data.turnId, events = [];
  const r = await fetch(`${base}/api/r9/turns/${id}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner }, signal: AbortSignal.timeout(90000) });
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i).split('\n').find(l => l.startsWith('data: ')); buf = buf.slice(i + 2); if (!line) continue;
      const e = JSON.parse(line.slice(6)); events.push(e);
      if (onEvent) await onEvent(e, id);
      if (e.type === 'permission') { const d = answers.shift() || 'deny'; if (d !== 'hold') await call('POST', `/api/r9/turns/${id}/permission`, { body: { permissionId: e.id, decision: d, client } }); }
    }
  }
  return { id, events, final: events.find(e => e.type === 'final') };
}
const done = r => { assert.equal(r.final?.status, 'COMPLETED', JSON.stringify(r.final)); return r; };

(async () => {
  for (const w of [ws, ws2]) fs.mkdirSync(w, { recursive: true });
  fs.writeFileSync(path.join(ws, 'calc.py'), 'def add(a, b):\n    return a - b\n');
  fs.writeFileSync(path.join(ws, 'test_calc.py'), 'import unittest\nfrom calc import add\n\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n');
  fs.writeFileSync(path.join(ws2, 'README.md'), '# other project\n');
  let h = launch(false);
  try {
    await h.ready; creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
    const open = async client => {
      const r = await call('POST', '/api/r9/sessions', { who: 'requester', body: { client, title: 'gaps', cwd: ws } });
      const id = r.body.data.sessionId; startLeaseBeat(id, client); return id;
    };
    const cA = 'cli_gaps_a_' + stamp, cB = 'cli_gaps_b_' + stamp;
    const A = await open(cA), B = await open(cB);
    const cp = (body, client = cA, session = A) => call('POST', '/api/r9/checkpoints', { body: { cliSession: session, client, ...body } });
    const calc = () => fs.readFileSync(path.join(ws, 'calc.py'), 'utf8');

    // ---- 1. Undo / redo / checkpoints ----
    done(await turn(A, cA, 'Run the tests and fix the bug', ['session', 'once']));
    assert.match(calc(), /a \+ b/);
    done(await turn(A, cA, 'Create a python script hello.py', ['once', 'once']));
    assert.ok(fs.existsSync(path.join(ws, 'hello.py')));
    const list = (await cp({ action: 'list' })).body.data;
    assert.equal(list.length, 2); assert.deepEqual(list.map(t => t.state), ['applied', 'applied']);
    assert.equal((await cp({ action: 'list' }, cB)).status, 409, 'another CLI cannot touch this session\'s checkpoints');
    let pv = (await cp({ action: 'preview', kind: 'undo' })).body.data;
    assert.deepEqual(pv.files, [{ path: 'hello.py', action: 'delete', unchanged: true }]);
    const u1 = await cp({ action: 'run', kind: 'undo', turnId: pv.turnId });
    assert.equal(u1.status, 200, JSON.stringify(u1.body)); assert.ok(!fs.existsSync(path.join(ws, 'hello.py')));
    pv = (await cp({ action: 'preview', kind: 'undo' })).body.data;
    assert.equal(pv.files[0].path, 'calc.py'); assert.equal(pv.files[0].action, 'restore');
    fs.writeFileSync(path.join(ws, 'calc.py'), calc() + '# owner edit\n');
    const blocked = await cp({ action: 'run', kind: 'undo', turnId: pv.turnId });
    assert.equal(blocked.status, 409); assert.equal(blocked.body.error, 'FILE_CHANGED_SINCE_AGENT'); assert.match(calc(), /# owner edit/);
    fs.writeFileSync(path.join(ws, 'calc.py'), calc().replace('# owner edit\n', ''));
    assert.equal((await cp({ action: 'run', kind: 'undo', turnId: pv.turnId })).status, 200);
    assert.match(calc(), /a - b/, 'the fix is undone');
    const rp = (await cp({ action: 'preview', kind: 'redo' })).body.data;
    assert.equal(rp.files[0].path, 'calc.py'); assert.equal((await cp({ action: 'run', kind: 'redo', turnId: rp.turnId })).status, 200);
    assert.match(calc(), /a \+ b/, 'the fix is re-applied');
    done(await turn(A, cA, 'Create a python script other.py', ['once', 'once']));
    assert.equal((await cp({ action: 'preview', kind: 'redo' })).body.data, null, 'a new change clears the redo stack');
    record('undo-redo', { turns: list.length, undoDeleted: 'hello.py', restoredCalc: true, refusedWhenChanged: blocked.body.error, redo: true, redoClearedByNewChange: true });

    // ---- 2. Persistent project memory (per workspace, approved, reaches the model) ----
    const mem = (body, session = A, client = cA) => call('POST', '/api/r9/memory', { body: { cliSession: session, client, ...body } });
    assert.equal((await mem({ action: 'add', root: ws, text: 'Always use unittest TOKEN-MEM42' })).status, 200);
    assert.equal((await mem({ action: 'add', root: 'C:\\Workspace\\Damar', text: 'x' })).status, 400, 'protected roots refused');
    const probeA = done(await turn(A, cA, 'probe payload for TOKEN-MEM42')).final.text;
    const probeB = done(await turn(B, cB, 'probe payload for TOKEN-MEM42', [], { cwd: ws2 })).final.text;
    assert.match(probeA, /found in [1-9]\d* earlier/, 'project memory reached the provider'); assert.match(probeB, /found in 0 earlier/, 'other project never sees it');
    const sessionB2 = done(await turn(B, cB, 'probe payload for TOKEN-MEM42')).final.text;
    assert.match(sessionB2, /found in [1-9]\d* earlier/, 'another session in the same workspace sees the project memory');
    const denied = done(await turn(A, cA, 'Remember that DENIED-NOTE must not be saved', ['deny']));
    assert.ok(!(await mem({ action: 'list', root: ws })).body.data.some(n => /DENIED-NOTE/.test(n.text)));
    done(await turn(A, cA, 'Remember that tests live in test_calc.py', ['once']));
    const notes = (await mem({ action: 'list', root: ws })).body.data;
    assert.ok(notes.some(n => /tests live in test_calc\.py/.test(n.text)));
    record('project-memory', { notes: notes.map(n => n.text), probeA, probeOtherProject: probeB, deniedNotSaved: true, deniedText: denied.final.text.slice(0, 120) });

    // ---- 3. Parallel, cancellable sub-agents ----
    const states = [];
    const par = done(await turn(A, cA, 'Delegate in parallel a review of calc.py to Pandawa sub-agents [fixture:slow:1200]', ['once'], { onEvent: e => { if (e.type === 'agent') states.push(`${e.runId.slice(4, 10)}:${e.state}`); } }));
    const ids = [...new Set(par.events.filter(e => e.type === 'agent').map(e => e.runId))];
    assert.equal(ids.length, 2, 'two Pandawa runs');
    const firstDone = states.findIndex(s => s.endsWith('COMPLETED'));
    const runningBefore = new Set(states.slice(0, firstDone).filter(s => s.endsWith('RUNNING')).map(s => s.split(':')[0]));
    assert.equal(runningBefore.size, 2, 'both runs were RUNNING at the same time: ' + states.join(' '));
    const coreRuns = (await call('GET', '/api/r9/pandawa/runs?cliSession=' + A, { who: 'requester' })).body.data.runs.filter(r => ids.includes(r.runId));
    assert.ok(coreRuns.every(r => r.state === 'COMPLETED' && r.attempts === 1), 'each run attributed exactly its own provider call: ' + JSON.stringify(coreRuns.map(r => r.attempts)));
    const cancelStates = [];
    const cancelled = await turn(A, cA, 'Delegate in parallel a check of calc.py to Pandawa sub-agents [fixture:slow:4000]', ['once'], { onEvent: async (e, id) => {
      if (e.type === 'agent') { cancelStates.push(e.state); if (cancelStates.filter(s => s === 'RUNNING').length === 2) await call('POST', `/api/r9/turns/${id}/cancel`, { body: {} }); } } });
    const cancelIds = [...new Set(cancelled.events.filter(e => e.type === 'agent').map(e => e.runId))];
    await new Promise(r => setTimeout(r, 4500));
    const after = (await call('GET', '/api/r9/pandawa/runs?cliSession=' + A, { who: 'requester' })).body.data.runs.filter(r => cancelIds.includes(r.runId));
    assert.equal(after.length, 2); assert.ok(after.every(r => r.state === 'CANCELLED' && r.reason === 'CANCELLED_WHILE_RUNNING_RESULT_DISCARDED' && !r.outputPreview), JSON.stringify(after));
    record('parallel-subagents', { runs: ids.length, sequence: states, attempts: coreRuns.map(r => r.attempts), cancelledWhileRunning: after.map(r => r.reason) });

    // ---- 4. Resume interrupted work ----
    const intr = (body, session = A, client = cA) => call('POST', '/api/r9/turns/interrupted', { body: { cliSession: session, client, ...body } });
    const exitTurn = await turn(A, cA, 'Create a python script exitcase.py', ['hold'], { onEvent: async (e, id) => { if (e.type === 'permission') await call('POST', `/api/r9/turns/${id}/cancel`, { body: { reason: 'CLI_EXITED' } }); } });
    assert.equal(exitTurn.final.status, 'INTERRUPTED');
    let pending = (await intr({ action: 'get' })).body.data;
    assert.equal(pending.text, 'Create a python script exitcase.py');
    assert.equal((await intr({ action: 'dismissed', turnId: pending.turnId })).status, 200);
    assert.equal((await intr({ action: 'get' })).body.data, null);
    // client disconnect while a card waits: interrupted after the grace period
    const s = await call('POST', '/api/r9/turns', { body: { cliSession: A, client: cA, text: 'Create a python script dropped.py', cwd: ws } });
    const ac = new AbortController();
    const stream = await fetch(`${base}/api/r9/turns/${s.body.data.turnId}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner }, signal: ac.signal });
    const reader = stream.body.getReader(); let seen = '';
    while (!seen.includes('"type":"permission"')) seen += new TextDecoder().decode((await reader.read()).value || new Uint8Array());
    ac.abort();
    await new Promise(r => setTimeout(r, 7000));
    pending = (await intr({ action: 'get' })).body.data;
    assert.equal(pending?.reason, 'CLIENT_DISCONNECTED', JSON.stringify(pending));
    const resumed = (await intr({ action: 'continued', turnId: pending.turnId })).body.data;
    const cont = done(await turn(A, cA, `Continue the interrupted task: ${resumed.text}`, ['once', 'once']));
    assert.ok(fs.existsSync(path.join(ws, 'dropped.py')), 'continued work completed with fresh approvals');
    // Core crash during a turn: after restart the turn is interrupted (never replayed) and offered for /continue
    const s2 = await call('POST', '/api/r9/turns', { body: { cliSession: A, client: cA, text: 'Create a python script crashed.py', cwd: ws } });
    const st2 = await fetch(`${base}/api/r9/turns/${s2.body.data.turnId}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner } });
    const rd2 = st2.body.getReader(); let seen2 = '';
    while (!seen2.includes('"type":"permission"')) seen2 += new TextDecoder().decode((await rd2.read()).value || new Uint8Array());
    // crash: kill Core, then the product's crash recovery into a NEW directory (durable ledgers move byte-exact)
    await h.kill(); const dir2 = dir + '-recovered'; h = launch(false, dir2, dir); await h.ready; creds = JSON.parse(fs.readFileSync(path.join(dir2, 'credentials.json'), 'utf8'));
    const cA2 = 'cli_gaps_a2_' + stamp;
    assert.equal((await call('POST', `/api/r9/sessions/${A}/attach`, { who: 'requester', body: { client: cA2 } })).status, 200);
    pending = (await intr({ action: 'get' }, A, cA2)).body.data;
    assert.equal(pending?.reason, 'CORE_RESTARTED_DURING_TURN', JSON.stringify(pending)); assert.ok(!fs.existsSync(path.join(ws, 'crashed.py')), 'nothing replayed');
    const notesAfter = (await mem({ action: 'list', root: ws }, A, cA2)).body.data;
    assert.ok(notesAfter.some(n => /TOKEN-MEM42/.test(n.text)), 'project memory survives a Core restart');
    const cpAfter = (await cp({ action: 'list' }, cA2)).body.data;
    assert.ok(cpAfter.length >= 3, 'checkpoints survive a Core restart');
    record('resume-interrupted', { cliExit: exitTurn.final.status, disconnect: 'CLIENT_DISCONNECTED', continued: cont.final.text.slice(0, 120), crash: pending.reason, memorySurvivesRestart: true, checkpointsSurviveRestart: cpAfter.length });
    record('RESULT', { pass: true });
  } catch (error) { record('RESULT', { pass: false, error: String(error.stack || error).slice(0, 1800) }); process.exitCode = 1; }
  finally { stopLeaseBeats(); await h.stop(); if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); setTimeout(() => process.exit(), 500); }
})();

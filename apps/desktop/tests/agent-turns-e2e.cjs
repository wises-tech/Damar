'use strict';
// Live contract test: natural-language agent turns through Core's real agent loop (aiRuntimeService.stream) against the
// OFFLINE fixture provider, host workspace tools, the permission card (once / session / deny), real Core authority grants
// and capability execution, cancellation, protected-workspace refusal and token receipts.
// Usage: node tests/agent-turns-e2e.cjs <out.jsonl>
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const out = process.argv[2];
const base = 'http://127.0.0.1:29623';
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const dir = `D:/Damar/R9_WORK/r7r3-scratch/claude-turns-${stamp}`;
const ws = path.resolve(`D:/Damar/R9_WORK/r7r3-scratch/claude-turns-ws-${stamp}`);
const extra = path.resolve(`D:/Damar/R9_WORK/r7r3-scratch/claude-turns-extra-${stamp}`);
const rows = [];
const record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r)); };

function launch() {
  const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const c = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let so = '', se = '';
  c.stdout.on('data', d => so += d); c.stderr.on('data', d => se += d);
  const ready = new Promise((res, rej) => { const t = setTimeout(() => rej(Error('READY_TIMEOUT')), 120000); c.stdout.on('data', () => { const l = so.split('\n').find(x => x.startsWith('{"status":"READY"')); if (l) { clearTimeout(t); res(JSON.parse(l)); } }); c.on('exit', code => { clearTimeout(t); rej(Error('EXIT_' + code + ' ' + se.trim().split('\n').slice(-3).join(' | '))); }); });
  const exited = new Promise(r => c.on('exit', r));
  return { c, ready, exited, stderr: () => se, stop: () => { if (c.connected) c.send({ type: 'R7R3_STOP' }); return exited; } };
}
let creds;
const call = async (method, p, { who = 'owner', body } = {}) => {
  const headers = {}; if (who) headers.authorization = 'Bearer ' + creds[who]; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const sid = s => crypto.createHash('sha256').update(s).digest('hex');

// Run one turn: read the SSE stream, answer permission cards with `answers` (in order), return all events.
const clients = {};
// Keep each authenticated CLI lease for the whole journey, including time spent in the other session and
// Core readback. The product CLI renews continuously, not only while a turn is streaming.
const leaseBeats = new Map();
function startLeaseBeat(cliSession) {
  if (leaseBeats.has(cliSession)) return;
  const beat = setInterval(() => call('POST', `/api/r9/sessions/${cliSession}/events`, {
    who: 'requester', body: { client: clients[cliSession], events: [] },
  }).catch(() => {}), 4000);
  beat.unref?.();
  leaseBeats.set(cliSession, beat);
}
function stopLeaseBeats() { for (const beat of leaseBeats.values()) clearInterval(beat); leaseBeats.clear(); }
async function turn(cliSession, text, answers = [], { cwd = ws } = {}) {
  const s = await call('POST', '/api/r9/turns', { body: { cliSession, client: clients[cliSession], text, cwd } });
  if (s.status !== 202) return { status: s.status, error: s.body?.error, events: [] };
  const id = s.body.data.turnId, events = [];
  const r = await fetch(`${base}/api/r9/turns/${id}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner }, signal: AbortSignal.timeout(90000) });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const line = block.split('\n').find(l => l.startsWith('data: ')); if (!line) continue;
      const e = JSON.parse(line.slice(6)); events.push(e);
      if (e.type === 'permission') {
        const decision = answers.shift();
        if (decision === 'cancel') await call('POST', `/api/r9/turns/${id}/cancel`, { body: {} });
        else { const a = await call('POST', `/api/r9/turns/${id}/permission`, { body: { permissionId: e.id, decision: decision || 'deny', client: clients[cliSession] } }); assert.equal(a.status, 200, JSON.stringify(a.body)); }
      }
    }
  }
  return { turnId: id, events, final: events.find(e => e.type === 'final') };
}
const types = r => r.events.map(e => e.type);
const tools = r => r.events.filter(e => e.type === 'tool' || e.type === 'diff' || e.type === 'run').map(e => `${e.type}:${e.badge || ''}:${e.target || e.path || ''}`);

(async () => {
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(extra, { recursive: true });
  fs.writeFileSync(path.join(ws, 'calc.py'), 'def add(a, b):\n    return a - b\n\n\ndef average(values):\n    total = sum(values)\n    return total / len(values)\n');
  fs.writeFileSync(path.join(ws, 'test_calc.py'), 'import unittest\nfrom calc import add, average\n\n\nclass CalcTest(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n\n    def test_average(self):\n        self.assertEqual(average([2, 4]), 3)\n\n\nif __name__ == "__main__":\n    unittest.main()\n');
  fs.writeFileSync(path.join(ws, 'README.md'), '# Calc demo\n\nSmall calculator module with unit tests.\n');
  fs.mkdirSync(path.join(ws, '.damar', 'skills', 'route-proof'), { recursive: true });
  fs.writeFileSync(path.join(ws, '.damar', 'skills', 'route-proof', 'SKILL.md'), '---\nname: route-proof\ndescription: Offline routing proof\ntriggers: skillrouteprobe\n---\nROUTED_SKILL_MARKER_42\n');
  const h = launch();
  try {
    const ready = await h.ready;
    creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
    record('ready', { liveInference: ready.liveInference, providers: ready.providers });
    // Authenticated sessions: each is opened in Core's session ledger by its own CLI client (which holds the lease).
    const open = async (client) => { const r = await call('POST', '/api/r9/sessions', { who: 'requester', body: { client, title: 'e2e', cwd: ws } }); assert.equal(r.status, 201, JSON.stringify(r.body)); clients[r.body.data.sessionId] = client; startLeaseBeat(r.body.data.sessionId); return r.body.data.sessionId; };
    const S = await open('cli_e2e_a_' + stamp), T = await open('cli_e2e_b_' + stamp);
    const savedSettings = await call('POST', '/api/r9/settings', { who: 'owner', body: { action: 'update', cliSession: S, client: clients[S], values: { extraDirs: [extra] } } });
    assert.equal(savedSettings.status, 200, JSON.stringify(savedSettings.body));
    const routedSkill = await turn(S, 'skillrouteprobe');
    assert.equal(routedSkill.final?.status, 'COMPLETED'); assert.match(routedSkill.final.text, /ROUTED_SKILL_PRESENT/);
    const routingOff = await call('POST', '/api/r9/settings', { body: { action: 'update', cliSession: S, client: clients[S], values: { skills: { routing: 'off' } } } });
    assert.equal(routingOff.status, 200);
    const unroutedSkill = await turn(S, 'skillrouteprobe');
    assert.equal(unroutedSkill.final?.status, 'COMPLETED'); assert.match(unroutedSkill.final.text, /ROUTED_SKILL_ABSENT/);
    record('skill-routing-runtime', { enabled: routedSkill.final.text, disabled: unroutedSkill.final.text });
    const routingOn = await call('POST', '/api/r9/settings', { body: { action: 'update', cliSession: S, client: clients[S], values: { skills: { routing: 'auto' } } } });
    assert.equal(routingOn.status, 200);

    const neg = [];
    const C = clients[S];
    neg.push(['no-auth', (await call('POST', '/api/r9/turns', { who: null, body: { cliSession: S, client: C, text: 'hi', cwd: ws } })).status, 401]);
    neg.push(['no-client', (await call('POST', '/api/r9/turns', { body: { cliSession: S, text: 'hi', cwd: ws } })).status, 400]);
    neg.push(['foreign-client', (await call('POST', '/api/r9/turns', { body: { cliSession: S, client: clients[T], text: 'hi', cwd: ws } })).status, 409]);
    neg.push(['unknown-session', (await call('POST', '/api/r9/turns', { body: { cliSession: sid('nope' + stamp), client: C, text: 'hi', cwd: ws } })).status, 404]);
    neg.push(['requester', (await call('POST', '/api/r9/turns', { who: 'requester', body: { cliSession: S, client: C, text: 'hi', cwd: ws } })).status, 403]);
    neg.push(['bad-session', (await call('POST', '/api/r9/turns', { body: { cliSession: 'x', text: 'hi', cwd: ws } })).status, 400]);
    neg.push(['relative-cwd', (await call('POST', '/api/r9/turns', { body: { cliSession: S, client: C, text: 'hi', cwd: 'calc' } })).status, 400]);
    neg.push(['protected-canonical', (await call('POST', '/api/r9/turns', { body: { cliSession: S, client: C, text: 'explain this project', cwd: 'C:\\Workspace\\Damar' } })).status, 403]);
    neg.push(['protected-candidate', (await call('POST', '/api/r9/turns', { body: { cliSession: S, client: C, text: 'explain this project', cwd: root } })).status, 403]);
    neg.push(['protected-core-data', (await call('POST', '/api/r9/turns', { body: { cliSession: S, client: C, text: 'explain this project', cwd: dir } })).status, 403]);
    neg.push(['unknown-turn', (await call('POST', '/api/r9/turns/turn-00000000-0000-0000-0000-000000000000/cancel', { body: {} })).status, 404]);
    for (const [n, got, want] of neg) assert.equal(got, want, n);
    record('negatives', { cases: neg.map(([n, got]) => ({ n, status: got })) });

    // 1. Explain: read-only tools, no permission card, streamed deltas.
    const ex = await turn(S, 'Explain this project');
    assert.equal(ex.final?.status, 'COMPLETED', JSON.stringify(ex.final || ex));
    assert.ok(!types(ex).includes('permission'));
    assert.ok(ex.events.filter(e => e.type === 'delta').length > 1, 'streamed in several deltas');
    assert.ok(tools(ex).some(t => t.startsWith("tool:GLOB")) && tools(ex).some(t => t.startsWith("tool:READ")), JSON.stringify(ex.events.filter(e => e.type !== "delta")) + ex.final.text);
    record('explain', { status: ex.final.status, deltas: ex.events.filter(e => e.type === 'delta').length, tools: tools(ex), text: ex.final.text.slice(0, 300), usage: ex.final.usage });

    // 2. Create: Deny writes nothing; Allow once writes, and the run asks again (once was consumed).
    const den = await turn(S, 'Create a python script hello.py', ['deny']);
    assert.equal(den.final?.status, 'COMPLETED', JSON.stringify(den.final || den)); assert.ok(!fs.existsSync(path.join(ws, 'hello.py')), 'deny wrote nothing');
    assert.match(den.final.text, /DENIED_BY_OWNER/);
    assert.ok(den.events.filter(e => e.type === 'plan').at(-1).steps[0].state === 'stopped', 'denied step shown as stopped');
    record('create-deny', { text: den.final.text, permissionCards: den.events.filter(e => e.type === 'permission').map(e => e.card) });
    const cr = await turn(S, 'Create a python script hello.py', ['once', 'once']);
    assert.equal(cr.final?.status, 'COMPLETED', JSON.stringify(cr.final || cr));
    assert.ok(fs.existsSync(path.join(ws, 'hello.py')));
    assert.equal(cr.events.filter(e => e.type === 'permission').length, 2);
    assert.match(cr.final.text, /Halo dari DAMAR/);
    assert.ok(tools(cr).some(t => t.startsWith('diff:CREATE:hello.py')), JSON.stringify(tools(cr)));
    record('create-once', { text: cr.final.text, tools: tools(cr) });

    // 3. Fix: run (session) -> read -> edit (once) -> re-run (session grant reused: no card).
    const fx = await turn(T, 'Run the tests and fix the bug', ['session', 'once']);
    assert.equal(fx.final?.status, 'COMPLETED', JSON.stringify(fx.final || fx));
    assert.equal(fx.events.filter(e => e.type === 'permission').length, 2, JSON.stringify(fx.events.filter(e => e.type !== 'delta')).slice(0, 3000));
    assert.match(fs.readFileSync(path.join(ws, 'calc.py'), 'utf8'), /return a \+ b/);
    const runs = fx.events.filter(e => e.type === 'run');
    assert.equal(runs.length, 2, JSON.stringify(fx.events.filter(e => e.type !== 'delta').slice(9))); assert.notEqual(runs[0].exitCode, 0); assert.equal(runs[1].exitCode, 0);
    assert.match(fx.final.text, /Tests re-run and pass/);
    const diff = fx.events.find(e => e.type === 'diff');
    const lines = diff.diff.hunks.flatMap(x => x.lines);
    assert.ok(lines.some(l => l.t === '-' && /a - b/.test(l.text)) && lines.some(l => l.t === '+' && /a \+ b/.test(l.text)));
    const plans = fx.events.filter(e => e.type === 'plan');
    assert.ok(plans.length >= 5 && plans[0].steps.length === 4 && plans[0].steps[0].state === 'active' && plans.at(-1).steps.every(x => x.state === 'done'), JSON.stringify(plans.map(x => x.steps.map(y => y.state[0]).join(''))));
    record('fix', { plan: plans.map(x => x.steps.map(y => y.state[0]).join('')), text: fx.final.text, tools: tools(fx), runs: runs.map(r => ({ target: r.target, exitCode: r.exitCode })), diff: diff.diff });

    // 3b. Delegation: one Owner-approved Pandawa run through Core agentHub, followed to its Core-reported outcome.
    const dg = await turn(S, 'Delegate a security review of calc.py to a Pandawa sub-agent', ['once']);
    assert.equal(dg.final?.status, 'COMPLETED', JSON.stringify(dg.final || dg));
    const agentEvents = dg.events.filter(e => e.type === 'agent');
    assert.ok(agentEvents.length >= 2 && agentEvents.at(-1).state === 'COMPLETED' && agentEvents[0].worker === 'janaka', JSON.stringify(agentEvents));
    assert.match(dg.final.text, /Sub-agent janaka finished/);
    const coreRuns = (await call('GET', '/api/r9/pandawa/runs?cliSession=' + S, { who: 'requester' })).body.data.runs;
    assert.ok(coreRuns.some(r => r.runId === agentEvents[0].runId && r.state === 'COMPLETED'), 'the run is in Core\'s Pandawa ledger');
    record('delegate', { states: agentEvents.map(e => e.state), runId: agentEvents[0].runId, text: dg.final.text.slice(0, 300) });

    // 4. Cancel while the permission card is open: nothing written, CANCELLED.
    const ca = await turn(S, 'Create a python script cancelled.py', ['cancel']);
    assert.equal(ca.final?.status, 'CANCELLED', JSON.stringify(ca.final || ca)); assert.ok(!fs.existsSync(path.join(ws, 'cancelled.py')));
    record('cancel', { status: ca.final.status, types: types(ca) });

    // Owner-authorized additional directory is a real AppContainer writer root, not just a settings value.
    const extraFile = path.join(extra, 'authorized_extra.py');
    const extraWrite = await turn(S, `Create a python script at ${extraFile}`, ['once', 'once']);
    assert.equal(extraWrite.final?.status, 'COMPLETED', JSON.stringify(extraWrite));
    assert.ok(fs.existsSync(extraFile), 'the AppContainer writer created a file in the Owner-authorized extra root');
    assert.ok(!fs.existsSync(path.join(ws, 'authorized_extra.py')));
    record('appcontainer-extra-root', { path: extraFile, exists: true, writtenInWorkspace: false, permissions: extraWrite.events.filter(e => e.type === 'permission').length });

    // 5. A turn already running on the same CLI session is refused (one turn per session at a time).
    const busy = await call('POST', '/api/r9/turns', { body: { cliSession: S, client: C, text: 'Create a python script busy.py', cwd: ws } });
    assert.equal(busy.status, 202);
    const again = await call('POST', '/api/r9/turns', { body: { cliSession: S, client: C, text: 'Explain this project', cwd: ws } });
    assert.equal(again.status, 409, JSON.stringify(again.body));
    await call('POST', `/api/r9/turns/${busy.body.data.turnId}/cancel`, { body: {} });
    record('one-turn-per-session', { second: again.status });
    // (Path confinement, protected paths and the command allowlist are covered by tests/workspace-tools.test.cjs.)

    // 6. Receipts keyed by CLI session (provider's own usage numbers).
    const ua = (await call('GET', '/api/r9/usage?cliSession=' + S, { who: 'requester' })).body;
    const ub = (await call('GET', '/api/r9/usage?cliSession=' + T, { who: 'requester' })).body;
    record('receipts', { sessionA: ua, sessionB: ub });

    // 7. Authority audit written by Core's acknowledger.
    const audit = path.join(dir, 'workspace-authority', 'audit');
    const auditFiles = fs.existsSync(audit) ? fs.readdirSync(audit) : [];
    assert.ok(auditFiles.length > 0, 'audit records written');
    record('authority-audit', { auditFiles, replayWitness: fs.existsSync(path.join(dir, 'workspace-authority', 'workspace-replay.witness.jsonl')) });
    record('RESULT', { pass: true });
  } catch (error) {
    record('RESULT', { pass: false, error: String(error.stack || error).slice(0, 2000), hostStderr: h.stderr().slice(-2000) });
    process.exitCode = 1;
  } finally {
    stopLeaseBeats();
    await h.stop();
    if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  }
})();

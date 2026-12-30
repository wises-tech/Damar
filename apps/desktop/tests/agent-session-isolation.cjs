'use strict';
// Per-session conversation memory and model context, verified on a real isolated Core host with the OFFLINE fixture.
// The fixture's probes answer from the provider payload itself: "what did I ask" lists the earlier user turns it was sent,
// "probe payload for <TOKEN>" counts earlier payload messages containing TOKEN (any role, including Core's own context).
// Covers: isolation A/B, foreign client refused, concurrent turns, cancellation not replayed, Core restart + resume by a
// new CLI client (durable history), and that session B's payload never contains session A's words.
// Usage: node tests/agent-session-isolation.cjs <out.jsonl>
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), out = process.argv[2], base = 'http://127.0.0.1:29623';
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const dir = `D:/Damar/R9_WORK/r7r3-scratch/claude-iso-${stamp}`, ws = path.resolve(dir + '-ws');
const rows = [], record = (step, data) => { const r = { t: new Date().toISOString(), step, ...data }; rows.push(r); console.log(JSON.stringify(r)); };
function launch(resume) {
  const env = { ...process.env, DAMAR_CORE_TEST_FIXTURES: '1' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
  const c = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), dir, ...(resume ? ['--resume'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let so = '', se = ''; c.stdout.on('data', d => so += d); c.stderr.on('data', d => se += d);
  const ready = new Promise((res, rej) => { const t = setInterval(() => { if (so.includes('{"status":"READY"')) { clearInterval(t); res(); } }, 100); c.on('exit', code => { clearInterval(t); rej(Error('EXIT_' + code + ' ' + se.slice(-400))); }); });
  const exited = new Promise(r => c.on('exit', r));
  return { ready, stop: () => { if (c.connected) c.send({ type: 'R7R3_STOP' }); return exited; } };
}
let creds;
const call = async (method, p, { who = 'owner', body } = {}) => {
  const headers = { authorization: 'Bearer ' + creds[who] }; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
async function events(id, onPermission) {
  const r = await fetch(`${base}/api/r9/turns/${id}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner }, signal: AbortSignal.timeout(60000) });
  const dec = new TextDecoder(); let buf = ''; const all = [];
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i).split('\n').find(l => l.startsWith('data: ')); buf = buf.slice(i + 2); if (!line) continue;
      const e = JSON.parse(line.slice(6)); all.push(e); if (e.type === 'permission' && onPermission) await onPermission(e);
    }
  }
  return all.find(e => e.type === 'final');
}
async function turn(session, client, text, onPermission) {
  const s = await call('POST', '/api/r9/turns', { body: { cliSession: session, client, text, cwd: ws } });
  assert.equal(s.status, 202, JSON.stringify(s.body));
  // Lease heartbeat, as the CLI does every 5 s (a turn stops when its CLI loses the session lease).
  const beat = setInterval(() => call('POST', `/api/r9/sessions/${session}/events`, { who: 'requester', body: { client, events: [] } }).catch(() => {}), 4000);
  try { return { id: s.body.data.turnId, final: await events(s.body.data.turnId, onPermission && (e => onPermission(e, s.body.data.turnId))) }; }
  finally { clearInterval(beat); }
}
const say = async (session, client, text) => { const r = await turn(session, client, text); assert.equal(r.final.status, 'COMPLETED', JSON.stringify(r.final)); return r.final.text; };

(async () => {
  fs.mkdirSync(ws, { recursive: true }); fs.writeFileSync(path.join(ws, 'README.md'), '# demo\n');
  let h = launch(false);
  try {
    await h.ready; creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
    const open = async client => (await call('POST', '/api/r9/sessions', { who: 'requester', body: { client, title: 'iso', cwd: ws } })).body.data.sessionId;
    const cA = 'cli_iso_a_' + stamp, cB = 'cli_iso_b_' + stamp;
    const A = await open(cA), B = await open(cB);

    // 1. Isolation: A says a codeword; B's payload never contains it, A's does.
    await say(A, cA, 'Please note the codeword ALPHA-7X91 for later');
    const recallB0 = await say(B, cB, 'What did I ask before?');
    assert.match(recallB0, /Nothing earlier in this session/);
    const probeB = await say(B, cB, 'probe payload for ALPHA-7X91');
    const probeA = await say(A, cA, 'probe payload for ALPHA-7X91');
    assert.match(probeB, /found in 0 earlier/); assert.match(probeA, /found in [1-9]\d* earlier/);
    record('isolation', { recallB0, probeB, probeA });

    // 2. Foreign client is refused (lease-bound authentication).
    const foreign = await call('POST', '/api/r9/turns', { body: { cliSession: A, client: cB, text: 'What did I ask before?', cwd: ws } });
    assert.equal(foreign.status, 409);
    record('foreign-client', { status: foreign.status, error: foreign.body?.error });

    // 3. Concurrent turns in A and B complete independently, each with only its own context.
    const [ca, cb] = await Promise.all([say(A, cA, 'What did I ask before?'), say(B, cB, 'What did I ask before?')]);
    assert.match(ca, /codeword ALPHA-7X91/); assert.doesNotMatch(cb, /codeword/); assert.match(cb, /probe payload/);
    record('concurrent', { a: ca.slice(0, 300), b: cb.slice(0, 300) });

    // 4. Cancellation: a turn cancelled while its permission card is open is never replayed as context.
    const cancelled = await turn(A, cA, 'Create a python script cancelled-TOKEN-CANCEL1.py', async (e, id) => { await call('POST', `/api/r9/turns/${id}/cancel`, { body: {} }); });
    assert.equal(cancelled.final.status, 'CANCELLED');
    const afterCancel = await say(A, cA, 'probe payload for TOKEN-CANCEL1');
    assert.match(afterCancel, /found in 0 earlier/);
    record('cancellation', { status: cancelled.final.status, afterCancel });

    // 5. Restart Core, resume A with a NEW CLI client (as `damar resume <id>` does): durable history continues.
    await h.stop(); h = launch(true); await h.ready; creds = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
    const cA2 = 'cli_iso_a2_' + stamp;
    const att = await call('POST', `/api/r9/sessions/${A}/attach`, { who: 'requester', body: { client: cA2 } });
    assert.equal(att.status, 200, JSON.stringify(att.body));
    const stale = await call('POST', '/api/r9/turns', { body: { cliSession: A, client: cA, text: 'What did I ask before?', cwd: ws } });
    assert.equal(stale.status, 409, 'the pre-restart client no longer holds the lease');
    const resumed = await say(A, cA2, 'What did I ask before?');
    // Core's context pipeline keeps the 8 most recent messages + relevance-selected older ones; pre-restart turns persist.
    assert.match(resumed, /probe payload for TOKEN-CANCEL1/); assert.match(resumed, /probe payload for ALPHA-7X91/); assert.doesNotMatch(resumed, /cancelled-TOKEN-CANCEL1/);
    const cB2 = 'cli_iso_b2_' + stamp;
    assert.equal((await call('POST', `/api/r9/sessions/${B}/attach`, { who: 'requester', body: { client: cB2 } })).status, 200);
    const probeB2 = await say(B, cB2, 'probe payload for ALPHA-7X91');
    assert.match(probeB2, /found in 0 earlier/);
    record('restart-resume', { resumed: resumed.slice(0, 400), probeB2, staleClient: stale.status });

    // 6. The durable history file holds rows for exactly these sessions and never the cancelled request.
    const hist = fs.readFileSync(path.join(dir, 'agent-turn-history.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(hist.every(r => r.session === A || r.session === B));
    assert.ok(!hist.some(r => r.role === 'user' && /cancelled-TOKEN-CANCEL1/.test(r.content)));
    record('history-file', { rows: hist.length, sessions: [...new Set(hist.map(r => r.session.slice(0, 8)))] });
    record('RESULT', { pass: true });
  } catch (error) { record('RESULT', { pass: false, error: String(error.stack || error).slice(0, 1500) }); process.exitCode = 1; }
  finally { await h.stop(); if (out) fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); }
})();

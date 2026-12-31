'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// DAMAR Presence bound to a live isolated fixture Core (offline providers, no paid inference) on a free loopback port
// (first free from 29642; never 29623/29785), plus the real Electron host (hidden self-test window) against it.
// The Core this file starts is always stopped: graceful stop, then a forced tree kill of its own PID only.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { spawn, execFile } = require('node:child_process');
const root = path.resolve(__dirname, '..');
let PORT, BASE;
const directory = TEST_SCRATCH + '/presence-test-' + Date.now();
// Outside the repo and data root: both are protected roots and turns
// there are refused PROTECTED_WORKSPACE. Nesting inside the session
// directory would also create it first (SESSION_DIRECTORY_EXISTS).
const workspace = process.env.DAMAR_TEST_WORKSPACE || require('node:path').join(require('node:os').tmpdir(), 'damar-presence-test-ws-' + Date.now()).replaceAll('\\', '/');
const ELECTRON = path.join(root, 'src/presence/node_modules/electron/dist/electron.exe');
let host, exit, creds, presence;
const net = require('node:net');
const free = port => new Promise(resolve => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
async function pickPort() { for (let p = 29642; p < 29700; p++) if (![29623, 29785].includes(p) && await free(p)) return p; throw Error('NO_FREE_TEST_PORT'); }
function forceStop() { if (host && host.exitCode === null && host.pid) { try { require('node:child_process').execFileSync('taskkill', ['/PID', String(host.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} } }
process.once('exit', forceStop); // last resort if the runner exits before test.after completes
const { createCorePresence, watchCore } = require('../src/presence/core-presence.cjs');
const { project, statusLine, pendingPermission } = require('../src/presence/projection.cjs');

test.before(async () => {
  PORT = await pickPort(); BASE = `http://127.0.0.1:${PORT}`;
  process.env.DAMAR_CORE_PORT = String(PORT); // core-endpoint.cjs reads it when core-presence.cjs builds its endpoint
  fs.mkdirSync(workspace, { recursive: true });
  const env = { ...process.env, DAMAR_CORE_PORT: String(PORT), DAMAR_CORE_TEST_FIXTURES: '1', NODE_ENV: 'test', DAMAR_DATA_ROOT: TEST_SCRATCH, DAMAR_KEY_STORE: directory + '-keys', DAMAR_SANDBOX_REGISTRY: directory + '-sandbox.jsonl', DAMAR_CORE_SETTINGS_FILE: directory + '-settings.json' };
  delete env.NODE_OPTIONS; delete env.DAMAR_TOKEN;
  host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), directory], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  exit = new Promise(resolve => host.on('exit', resolve));
  await new Promise((resolve, reject) => {
    let out = '', err = ''; const timer = setTimeout(() => reject(Error('CORE_READY_TIMEOUT ' + err.slice(-400))), 120000);
    host.stdout.on('data', d => { out += d; if (out.includes('"status":"READY"')) { clearTimeout(timer); resolve(); } });
    host.stderr.on('data', d => { err += d; });
    host.on('exit', code => { clearTimeout(timer); reject(Error('CORE_EXIT_' + code + ' ' + err.slice(-400))); });
  });
  creds = JSON.parse(fs.readFileSync(path.join(directory, 'credentials.json'), 'utf8'));
  presence = createCorePresence({ sessionDirectory: directory });
});
test.after(async () => {
  if (!host || host.exitCode !== null) return;
  try { host.send({ type: 'R7R3_STOP' }); } catch {}
  const stopped = await Promise.race([exit.then(() => true), new Promise(r => setTimeout(() => r(false), 20000))]);
  if (!stopped) { forceStop(); await exit; }
});

const owner = async (method, route, body) => {
  const r = await fetch(BASE + route, { method, headers: { authorization: 'Bearer ' + creds.owner, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const until = async (fn, ms = 20000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) return null; await new Promise(r => setTimeout(r, 200)); } };

test('idle Core: reachable, READY, nothing pending; settings from Core equal the prototype defaults', async () => {
  const s = await presence.snapshot();
  assert.equal(s.reachable, true);
  const p = project(s);
  assert.equal(p.status, 'CONNECTED'); assert.equal(p.presence.lifecycle, 'READY');
  assert.deepEqual(p.approvals, []); assert.equal(statusLine(p), 'Core READY · idle');
  const cfg = await presence.settings();
  assert.equal(cfg.source, 'core');
  // Owner timer spec: Presence 2m, Orb 2m, Notch 30m, in seconds.
  assert.equal(cfg.idleToOrbSec, 120); assert.equal(cfg.orbToNotchSec, 120); assert.equal(cfg.notchHideSec, 1800);
  assert.equal(cfg.morphMs, 620); assert.equal(cfg.displayName, '', 'no shipped personal name');
  assert.equal(await presence.language(), 'id', 'no cli.language set in Core -> Indonesian default');
});

let cliSession, client = 'presence_test_client', turnId, pending;
const requester = async (method, route, body) => {
  const r = await fetch(BASE + route, { method, headers: { authorization: 'Bearer ' + creds.requester, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
test('session + turn with a permission request -> Presence sees it; redacted activity feed; requester can never decide', async () => {
  const created = await owner('POST', '/api/r9/sessions', { client, cwd: workspace, title: 'presence test' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  cliSession = created.body.data.sessionId;
  const withSession = await until(async () => { const s = await presence.snapshot(); return s.sessions?.length ? s : null; });
  assert.ok(withSession, 'session visible to Presence'); assert.equal(project(withSession).presence.activity.sessions, 1);
  // Default autonomy is 'mandat' (owner spec): ordinary writes run without
  // a card. This test exercises the permission card, so ask first.
  const gate = await owner('POST', '/api/r9/settings', { cliSession, client, action: 'update', values: { autonomy: 'tanya' } });
  assert.equal(gate.status, 200, JSON.stringify(gate.body));
  const turn = await owner('POST', '/api/r9/turns', { cliSession, client, text: 'create a python script hello.py that prints PRESENCE-SECRET-42', cwd: workspace });
  assert.equal(turn.status, 202, JSON.stringify(turn.body));
  turnId = turn.body.data.turnId;
  const waiting = await until(async () => { const s = await presence.snapshot(); return s.lifecycle?.outstanding?.pendingPermissions > 0 && pendingPermission(s.activity) ? s : null; }, 60000);
  assert.ok(waiting, 'pending permission becomes visible');
  const p = project(waiting);
  assert.ok(p.approvals.length >= 1 && p.approvals.every(a => a.state === 'PENDING' && a.approval_id === null));
  assert.match(statusLine(p), /permission waiting/);
  pending = pendingPermission(waiting.activity);
  assert.equal(pending.turnId, turnId); assert.equal(pending.tool, 'workspace_write'); assert.equal(pending.file, 'hello.py'); assert.equal(pending.allowable, true);
  // Activity feed: requester rows carry no command/prompt/path text; owner rows do.
  const reqFeed = await requester('GET', '/api/r9/activity?from=0'), ownFeed = await owner('GET', '/api/r9/activity?from=0');
  assert.equal(reqFeed.status, 200);
  assert.ok(reqFeed.body.data.events.length && reqFeed.body.data.events.every(e => !('detail' in e)));
  assert.doesNotMatch(JSON.stringify(reqFeed.body), /PRESENCE-SECRET-42|print\(/);
  assert.ok(ownFeed.body.data.events.some(e => typeof e.detail === 'string'));
  for (const bad of ['/api/r9/activity?from=-1', '/api/r9/activity?from=1&x=2', '/api/r9/activity?from=abc']) assert.equal((await requester('GET', bad)).status, 400, bad);
  assert.equal((await requester('POST', '/api/r9/activity', {})).status, 405);
  // The requester credential cannot decide, not even with surface 'notch'; unknown surfaces are refused.
  const body = { permissionId: pending.permissionId, decision: 'once', surface: 'notch' };
  assert.equal((await requester('POST', `/api/r9/turns/${turnId}/permission`, body)).status, 403);
  assert.equal((await owner('POST', `/api/r9/turns/${turnId}/permission`, { ...body, surface: 'phone' })).status, 400);
  // Without surface the CLI-lease rule is unchanged: another client cannot answer.
  assert.equal((await owner('POST', `/api/r9/turns/${turnId}/permission`, { permissionId: pending.permissionId, decision: 'once', client: 'someone_else_1' })).status, 409);
  assert.equal(pendingPermission((await presence.snapshot()).activity)?.permissionId, pending.permissionId, 'still pending');
});

test('notch decision: Owner token from main (no CLI lease), first decision wins, the CLI stream sees the answer', async () => {
  const sse = new AbortController(); let streamText = '';
  const streamed = fetch(`${BASE}/api/r9/turns/${turnId}/events?from=0`, { headers: { authorization: 'Bearer ' + creds.owner, accept: 'text/event-stream' }, signal: sse.signal })
    .then(async r => { const rd = r.body.getReader(), dec = new TextDecoder(); for (;;) { const { done, value } = await rd.read(); if (done) break; streamText += dec.decode(value); } }).catch(() => {});
  const first = await presence.decide({ turnId, permissionId: pending.permissionId, decision: 'deny' });
  assert.equal(first.status, 200, JSON.stringify(first.body)); assert.equal(first.body.data.decision, 'deny');
  const second = await presence.decide({ turnId, permissionId: pending.permissionId, decision: 'once' });
  assert.equal(second.status, 409); assert.equal(second.body.error, 'PERMISSION_NOT_PENDING');
  assert.ok(await until(async () => /"type":"permission_answer"[^\n]*"surface":"notch"/.test(streamText), 10000), 'CLI event stream carries the notch answer');
  sse.abort(); await streamed;
  const feed = (await requester('GET', '/api/r9/activity?from=0')).body.data.events;
  assert.ok(feed.some(e => e.kind === 'permission_answer' && e.permissionId === pending.permissionId && e.decision === 'deny' && e.surface === 'notch'));
  assert.ok(await until(async () => (await presence.snapshot()).activity.some(e => e.kind === 'final' && e.turnId === turnId), 60000), 'turn finished; final in the feed');
  assert.equal(pendingPermission((await presence.snapshot()).activity), null);
  await assert.rejects(presence.decide({ turnId, permissionId: 'perm-x', decision: 'once' }), /DECISION_INVALID/);
});

test('Control changes presence.* in Core -> Presence applies it live without restart', async () => {
  const seen = [];
  const w = watchCore(presence, { onSettings: s => seen.push(s), stateMs: 60000, settingsMs: 200 });
  await w.ready;
  assert.equal((await owner('POST', `/api/r9/sessions/${cliSession}/attach`, { client })).status, 200); // 15 s lease
  const r = await owner('POST', '/api/r9/settings', { cliSession, client, action: 'update', values: { presence: { idleToOrbSec: 60, notificationPrivacy: 'counts-only' } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(await until(async () => seen.some(s => s.idleToOrbSec === 60 && s.notificationPrivacy === 'counts-only'), 5000));
  w.stop();
  // Electron probe below: defaults restored, plus reduced motion on and the microphone opted in.
  const r2 = await owner('POST', '/api/r9/settings', { cliSession, client, action: 'update', values: { presence: { idleToOrbSec: 120, notificationPrivacy: 'redacted', reducedMotion: 'on', voiceEnabled: true, displayName: 'Ada' } } });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.equal((await owner('POST', '/api/r9/settings', { cliSession, client, action: 'update', values: { presence: { voiceEnabled: 'yes' } } })).status, 400, 'voiceEnabled must be boolean');
});

const electronEnv = () => { const e = { ...process.env, DAMAR_PRESENCE_SELFTEST: '1', DAMAR_CORE_PORT: String(PORT) }; delete e.ELECTRON_RUN_AS_NODE; delete e.NODE_OPTIONS; return e; };
test('Electron host against this Core: security flags, no network from renderer, demo-free, lifecycle timing in a real renderer', { skip: !fs.existsSync(ELECTRON) && 'electron not installed in src/presence' }, async () => {
  const out = await new Promise((resolve, reject) => execFile(ELECTRON, [path.join(root, 'src/presence'), '--session', directory],
    { env: electronEnv(), timeout: 90000, windowsHide: true },
    (e, stdout) => (e && !stdout ? reject(e) : resolve(stdout))));
  const line = out.split(/\r?\n/).find(l => l.startsWith('PRESENCE_SELFTEST '));
  assert.ok(line, out.slice(-500));
  const r = JSON.parse(line.slice('PRESENCE_SELFTEST '.length));
  assert.deepEqual(r.webPreferences, { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true });
  assert.equal(r.window.alwaysOnTop, false, 'full Presence is never always-on-top (owner spec)');
  assert.equal(r.probe.require, 'undefined'); assert.equal(r.probe.process, 'undefined'); assert.equal(r.probe.fetchBlocked, true);
  assert.deepEqual(r.probe.bridge, ['connectProvider', 'decidePermission', 'getPresence', 'launchCli', 'mediaControl', 'navigateSurface', 'on', 'onPresence', 'onboardingChat', 'runtimeRequest', 'saveOnboarding', 'setIgnoreMouse', 'setStandbyMode', 'windowControl']);
  assert.equal(r.probe.deniedPost.ok, false);
  assert.equal(r.projectionStatus, 'CONNECTED'); assert.equal(r.configSource, 'core'); assert.match(r.probe.status, /^Core READY/);
  const i = r.island, at = (a, b) => i.log.find(([f, t]) => f === a && t === b)?.[2];
  assert.equal(i.afterMorph, 'compact'); assert.equal(i.afterWait, 'compact', 'no timed auto-hide');
  const morph = at('morph', 'compact') - at('orb', 'morph');
  // Lower bound proves the 620 ms morph really holds; the upper bound only absorbs timer lateness under load.
  assert.ok(morph >= 600 && morph <= 1500, 'morph ~620 ms, got ' + morph);
  assert.equal(i.voiceState, 'orb'); assert.equal(i.voiceHeld, 'orb', 'voice holds the orb'); assert.equal(i.afterVoice, 'compact', 'notch returns after voice');
  assert.equal(i.alertPeek, 'compact', 'watchlist alert peeks the notch, never auto-expands');
  assert.equal(i.afterLeave, 'hidden'); assert.equal(i.orbAfterLeave, 0, 'orb does not return after morph');
  assert.equal(i.disabled, 'orb'); assert.equal(i.disabledHeld, 'orb', 'notchEnabled=false keeps the orb');
  assert.equal(i.settingsPopoverDisplay, 'none', 'no in-surface settings panel');
  assert.equal(i.expandedFit.state, 'expanded'); assert.ok(i.expandedFit.statusVisible && i.expandedFit.controlsVisible, JSON.stringify(i.expandedFit));
  assert.equal(i.motion.reduced, true); assert.ok(i.motion.parked > 0, 'canvas/WebGL frames parked under reduced motion');
  assert.equal(i.fonts.cinzel, true); assert.ok(i.fonts.loaded.includes('Cinzel'), JSON.stringify(i.fonts));
  assert.equal(i.lang, 'en'); assert.equal(i.workspaceLabel, 'Main Workspace');
  assert.match(i.greeting, /^Good (morning|afternoon|evening|night), Ada\.$/, 'greeting uses Core presence.displayName');
  assert.equal(i.mic, 'on', 'visible mic indicator when voice is enabled');
  assert.deepEqual(r.mic, { audio: true, video: false, audioVideo: false, notifications: false, voiceEnabled: true });
});

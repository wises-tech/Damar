'use strict';
// DAMAR Presence: projection redaction, Core settings contract (incl. route-absent fallback), IPC/renderer policy.
const test = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { project, statusLine, pendingPermission, activityRow, activityRows } = require('../src/presence/projection.cjs');
const { settingsFrom, createCorePresence, watchCore, resolveSessionDirectory, dataRoot, DEFAULTS, KEYS, READS } = require('../src/presence/core-presence.cjs');
const { windowOptions, uiResponse, CHANNELS, micAllowed } = require('../src/presence/host-policy.cjs');
const files = require('../src/presence/renderer-files.cjs');

const core = (over = {}) => ({ reachable: true, asOf: 'x', lifecycle: { state: { state: 'READY' }, outstanding: { activeTurns: 1, pendingPermissions: 2, activePandawaRuns: 1, queuedPandawaRuns: 0 } },
  sessions: [{ sessionId: 'a' }], runs: [{ runId: 'run_1', worker: 'werkudara', state: 'FAILED', task: 'SECRET TASK TEXT', outputPreview: 'SECRET OUTPUT', error: 'WORKER_EXCEPTION' }, { runId: 'run_2', worker: 'janaka', state: 'RUNNING', task: 'SECRET 2' }], ...over });

test('projection: counts only, no task/output text, permission is read-only and points to CLI', () => {
  const p = project(core());
  const all = JSON.stringify(p);
  assert.doesNotMatch(all, /SECRET/);
  assert.equal(p.status, 'CONNECTED');
  assert.equal(p.approvals.length, 2);
  assert.ok(p.approvals.every(a => a.state === 'PENDING' && a.approval_id === null && a.read_only === true));
  assert.deepEqual(p.missions.map(m => m.state), ['FAILED', 'ACTIVE']);
  assert.equal(p.notifications[0].summary, '2 permission requests waiting. Answer in DAMAR CLI.');
  assert.equal(p.notifications[1].summary, 'Sensitive notification', 'sensitive run detail redacted by default');
  assert.ok(p.notifications.every(n => n.notification_id === null && n.target_surfaces.includes('idle_presence')));
  assert.equal(statusLine(p), 'Core READY · 2 permission waiting · answer in CLI · 1 turn running · 1 Pandawa run');
});

test('projection: privacy levels counts-only and hidden; unreachable Core never claims state; voice never implies health', () => {
  assert.deepEqual(project(core(), { notificationPrivacy: 'counts-only' }).notifications.map(n => n.summary), ['Permission waiting', 'Notification']);
  assert.deepEqual(project(core(), { notificationPrivacy: 'hidden' }).notifications, []);
  assert.equal(project(core(), { notificationPrivacy: 'bogus' }).notifications[1].summary, 'Sensitive notification');
  const off = project({ reachable: false });
  // Status truth (Owner 2026-12-14): unreachable without a direct refusal
  // is UNKNOWN (data late), never offline; only proven offline reads so.
  assert.equal(off.status, 'UNKNOWN'); assert.equal(off.approvals, null);
  assert.equal(statusLine(off), 'DAMAR Core status belum diketahui, data telat');
  assert.equal(project({ reachable: false, coreState: 'offline' }).status, 'NOT_CONNECTED');
  assert.deepEqual(project(core()).presence.voice, { available: false, state: 'Unknown' });
});

test('settings: defaults are Owner 120/120/1800 seconds; invalid values fall back per key; exact keys', () => {
  assert.deepEqual(DEFAULTS, { idleToOrbSec: 120, orbToNotchSec: 120, notchHideSec: 1800, morphMs: 620, reducedMotion: 'system', notchEnabled: true, notificationPrivacy: 'redacted', display: 'primary', position: 'top-center', voiceEnabled: false, characterSoundEnabled: true, characterSoundVolume: 30, displayName: '', salutation: '', onboardingCompleted: false, callIdlePromptSec: 45, callIdleReplySec: 20, callIdleReminderSec: 15 });
  assert.deepEqual(KEYS, Object.keys(DEFAULTS).map(k => 'presence.' + k));
  assert.equal(settingsFrom({ presence: { voiceEnabled: 'true' } }).voiceEnabled, false, 'mic is opt-in: only literal true');
  assert.equal(settingsFrom({ presence: { voiceEnabled: true } }).voiceEnabled, true);
  assert.equal(settingsFrom({ presence: { displayName: ' Ada ' } }).displayName, 'Ada');
  for (const bad of ['x'.repeat(41), 'a' + String.fromCharCode(10) + 'b', 42]) assert.equal(settingsFrom({ presence: { displayName: bad } }).displayName, '');
  const got = settingsFrom({ presence: { idleToOrbSec: 60, morphMs: 9999, reducedMotion: 'on', notchEnabled: 'yes', notificationPrivacy: 'hidden', display: '2779098405', position: 'left' } });
  for (const k of Object.keys(DEFAULTS)) assert.deepEqual(got[k], { ...DEFAULTS, idleToOrbSec: 60, reducedMotion: 'on', notificationPrivacy: 'hidden', display: '2779098405' }[k], k);
  const dflt = settingsFrom(null);
  for (const k of Object.keys(DEFAULTS)) assert.deepEqual(dflt[k], DEFAULTS[k], k);
});

const fakeSession = () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-'));
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ address: 'http://127.0.0.1:29699' }));
  fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify({ requester: 'req-token', owner: 'OWNER-TOKEN' }));
  return dir;
};
const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

test('Core client: requester token only, GET allowlist only; settings route absent (404) -> prototype defaults', async () => {
  const seen = [];
  const c = createCorePresence({ sessionDirectory: fakeSession(), endpoint: 'http://127.0.0.1:29699', transport: async (url, init) => { seen.push([url, init.method, init.headers.authorization]); return reply(404, { success: false, error: 'NOT_FOUND' }); } });
  const st = await c.settings();
  assert.equal(st.source, 'defaults-route-absent');
  for (const k of Object.keys(DEFAULTS)) assert.deepEqual(st[k], DEFAULTS[k], k);
  const snap = await c.snapshot();
  assert.equal(snap.reachable, false); assert.equal(snap.status, 404);
  assert.equal(snap.coreState, 'unknown', 'a 404 read is UNKNOWN, never offline');
  assert.ok(seen.every(([u, m, a]) => m === 'GET' && a === 'Bearer req-token' && READS.includes(u.slice('http://127.0.0.1:29699'.length).replace(/\?from=\d+$/, ''))));
  assert.ok(!JSON.stringify(seen).includes('OWNER-TOKEN'), 'never uses the Owner credential');
  const down = createCorePresence({ sessionDirectory: fakeSession(), endpoint: 'http://127.0.0.1:29699', transport: async () => { throw Error('ECONNREFUSED'); } });
  assert.equal((await down.settings()).source, 'defaults-unavailable');
  assert.throws(() => createCorePresence({ sessionDirectory: 'relative' }), /EXPLICIT_PRIVATE_SESSION_REQUIRED/);
  const wrong = createCorePresence({ sessionDirectory: fakeSession(), endpoint: 'http://127.0.0.1:29600', transport: async () => reply(200, {}) });
  assert.equal((await wrong.snapshot()).reachable, false, 'session address must match the endpoint');
});

test('watchCore: settings change in Core is applied live (fake timers, 5 s poll), unchanged pushes are suppressed', async t => {
  let presence = { idleToOrbSec: 120 };
  const c = createCorePresence({ sessionDirectory: fakeSession(), endpoint: 'http://127.0.0.1:29699', transport: async url =>
    url.endsWith('/presence/settings') ? reply(200, { success: true, data: { presence } }) : reply(200, { success: true, data: { state: { state: 'READY' }, outstanding: {}, sessions: [], runs: [] } }) });
  const got = [], timers = [];
  const w = watchCore(c, { onSettings: s => got.push(s.idleToOrbSec), setTimer: (fn, ms) => timers.push([fn, ms]), clearTimer: () => {} });
  await w.ready;
  assert.deepEqual(timers.map(x => x[1]), [2000, 5000]);
  await w.pollSettings(); assert.deepEqual(got, [120]);
  presence = { idleToOrbSec: 60 }; await w.pollSettings(); assert.deepEqual(got, [120, 60]);
  w.stop();
});

test('IPC policy: Owner page reads come from the projection; every mutation is refused (no approve, no send, no dismiss)', () => {
  const p = project(core());
  assert.deepEqual(uiResponse({ path: '/api/ui/approvals' }, p).data.data.length, 2);
  for (const r of [{ path: '/api/ui/conversations/messages', method: 'POST' }, { path: '/api/ui/notifications/x/dismiss', method: 'POST' }, { path: '/api/r9/turns/x/permission', method: 'POST' }, { path: '/api/ui/approvals', method: 'POST' }, { path: '/etc/passwd' }])
    assert.equal(uiResponse(r, p).ok, false, JSON.stringify(r));
  // UNKNOWN projection is served honestly with null data, not flattened
  // into an offline failure; proven-offline is UNAVAILABLE.
  const unk = uiResponse({ path: '/api/ui/missions' }, project({ reachable: false }));
  assert.equal(unk.ok, true); assert.equal(unk.data.data, null); assert.equal(unk.data.coreState, 'unknown');
  assert.equal(uiResponse({ path: '/api/ui/missions' }, project({ reachable: false, coreState: 'offline', status: 'NOT_CONNECTED' })).error.kind, 'UNAVAILABLE');
  assert.deepEqual(CHANNELS.invoke.filter(c => /approv|permission|grant|decision/i.test(c)), ['permission-decision'], 'the only decision channel');
});

test('Electron window flags: transparent frameless, full Presence never always-on-top, isolated sandboxed renderer', () => {
  const o = windowOptions({ bounds: { x: 0, y: 0, width: 100, height: 100 } });
  assert.equal(o.transparent, true); assert.equal(o.frame, false); assert.equal(o.alwaysOnTop, false, 'Owner: full Presence must not cover other windows'); assert.equal(o.backgroundColor, '#00000000');
  const w = o.webPreferences;
  assert.equal(w.nodeIntegration, false); assert.equal(w.contextIsolation, true); assert.equal(w.sandbox, true);
  assert.equal(w.webSecurity, true); assert.equal(w.webviewTag, false); assert.equal(w.nodeIntegrationInSubFrames, false);
  const main = require('node:fs').readFileSync(require.resolve('../src/presence/main.cjs'), 'utf8');
  assert.doesNotMatch(main, /2906|r9r2-demo|DAMAR_UI_OFFLINE_PREVIEW|\/api\/ui\/presence\/state'\s*,\s*fetch/);
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(main, /setPermissionRequestHandler\(\(wc, permission, callback, details\) =>\s+callback\(micAllowed\(wc, permission, details\?\.mediaTypes\)\)\)/);
  assert.match(main, /setPermissionCheckHandler\(\(wc, permission, _origin, details\) => micAllowed\(/);
});

test('renderer files: Owner page byte-identical, product scripts appended, allowlist + no traversal, CSP blocks network', () => {
  const fs = require('node:fs'), path = require('node:path');
  const owner = fs.readFileSync(path.join(files.ROOT, 'idle_present.html'));
  // OWNER_SHA256 pins LF-normalized content; autocrlf checkouts differ only
  // in line endings and must not fail the pin (CI fresh clone).
  const ownerLf = Buffer.from(owner.toString().replace(/\r\n/g, '\n'));
  assert.equal(crypto.createHash('sha256').update(ownerLf).digest('hex'), files.OWNER_SHA256);
  const page = files.resolve(files.ENTRY);
  assert.equal(page.status, 200); assert.equal(page.body.toString().replace(files.INJECT, ''), owner.toString());
  assert.doesNotMatch(owner.toString(), /Maronns/, 'no personal name shipped');
  assert.equal(files.resolve('damar-presence://app/__preview-adapters/argon-assets/visuals/damar_notch_hero_rig.png').status, 200);
  for (const f of ['/fonts/Cinzel-VariableFont_wght.ttf', '/fonts/CinzelDecorative-Bold.ttf', '/presence-i18n.js']) assert.equal(files.resolve('damar-presence://app' + f).status, 200, f);
  for (const f of ['OFL-Cinzel.txt', 'OFL-CinzelDecorative.txt']) assert.match(fs.readFileSync(path.join(files.ROOT, 'fonts', f), 'utf8'), /SIL Open Font License, Version 1\.1/);
  assert.match(page.body.toString(), /<script src="\/presence-i18n\.js" defer><\/script><script src="\/modules\/module-mappers\.js" defer><\/script><script src="\/damar-island-fsm\.js"/);
  for (const bad of ['damar-presence://app/../main.cjs', 'damar-presence://app/%2e%2e/main.cjs', 'damar-presence://app/preload.cjs', 'damar-presence://app/__preview-adapters/argon-assets/../../main.cjs', 'damar-presence://other/idle_present', 'https://app/idle_present', 'damar-presence://app/idle_present?r9r2-demo=1'])
    assert.equal(files.resolve(bad).status === 200, false, bad);
  assert.match(files.CSP, /connect-src 'none'/); assert.match(files.CSP, /default-src 'none'/); assert.match(files.CSP, /font-src 'self'/);
  assert.doesNotMatch(files.CSP, /googleapis|gstatic/, 'no third-party font requests');
});

test('pending permission from the redacted feed: newest open one; Allow only for fully shown file write/edit', () => {
  const T = 'turn-00000000-0000-4000-8000-000000000001', P = n => 'perm-00000000-0000-4000-8000-00000000000' + n;
  const feed = [
    { seq: 0, turnId: T, kind: 'permission', permissionId: P(1), tool: 'workspace_write', file: 'hello.py', added: 3, removed: 0 },
    { seq: 1, turnId: T, kind: 'permission_answer', permissionId: P(1), decision: 'once' },
    { seq: 2, turnId: T, kind: 'permission', permissionId: P(2), tool: 'workspace_run', file: null, added: null, removed: null },
  ];
  assert.deepEqual(pendingPermission(feed), { turnId: T, permissionId: P(2), tool: 'workspace_run', file: null, detail: null, added: null, removed: null, allowable: false });
  assert.equal(pendingPermission(feed.slice(0, 1)).allowable, true);
  assert.equal(pendingPermission([...feed, { seq: 3, turnId: T, kind: 'final', status: 'CANCELLED' }]), null, 'ended turn has nothing pending');
  assert.deepEqual(Object.keys(activityRow({ seq: 1, turnId: T, kind: 'run', detail: 'rm -rf /', at: 1 })).sort(), ['added', 'at', 'file', 'kind', 'removed', 'seq', 'status', 'turnId']);
});

test('microphone gate: audio only, own window only, only when presence.voiceEnabled is true', () => {
  assert.equal(micAllowed({ voiceEnabled: true, permission: 'media', mediaTypes: ['audio'], ownWindow: true }), true);
  for (const c of [{ voiceEnabled: false }, { voiceEnabled: 'true' }, { mediaTypes: ['video'] }, { mediaTypes: ['audio', 'video'] }, { mediaTypes: [] }, { permission: 'notifications' }, { permission: 'display-capture' }, { ownWindow: false }])
    assert.equal(micAllowed({ voiceEnabled: true, permission: 'media', mediaTypes: ['audio'], ownWindow: true, ...c }), false, JSON.stringify(c));
});

test('installed data root: DAMAR_DATA_ROOT else %LOCALAPPDATA%\DAMAR; session from profile, then state/last-core.json; no dev path', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-root-'));
  assert.equal(dataRoot({ DAMAR_DATA_ROOT: root }), path.resolve(root));
  assert.equal(dataRoot({ LOCALAPPDATA: 'C:/Users/x/AppData/Local' }), path.join('C:/Users/x/AppData/Local', 'DAMAR'));
  assert.equal(dataRoot({ DAMAR_DATA_ROOT: 'relative', LOCALAPPDATA: 'C:/L' }), path.join('C:/L', 'DAMAR'));
  assert.equal(resolveSessionDirectory({ env: { DAMAR_DATA_ROOT: root } }), null);
  fs.mkdirSync(path.join(root, 'state')); fs.writeFileSync(path.join(root, 'state', 'last-core.json'), JSON.stringify({ session: path.join(root, 'sessions', 'core-1') }));
  assert.equal(resolveSessionDirectory({ env: { DAMAR_DATA_ROOT: root } }), path.join(root, 'sessions', 'core-1'));
  assert.equal(resolveSessionDirectory({ session: 'X:/explicit', env: { DAMAR_DATA_ROOT: root } }), 'X:/explicit');
  assert.doesNotMatch(require('node:fs').readFileSync(require.resolve('../src/presence/core-presence.cjs'), 'utf8'), /R9_WORK|r7r3-scratch/);
});

test('Mata Dewa alerts and Pandawa discussions: allowlisted rows, plate never copied, notificationPrivacy honoured', () => {
  const feed = [
    { seq: 1, turnId: null, file: null, added: null, removed: null, at: 5, kind: 'alert', source: 'mata-dewa', label: 'Gate cam · watchlist match', detail: 'B 1234 XYZ' },
    { seq: 2, turnId: null, at: 6, kind: 'discussion', discussionId: 'disc-1', round: 2, of: 3, state: 'RUNNING', text: 'secret argument' },
    { seq: 3, turnId: null, at: 7, kind: 'discussion', discussionId: 'disc-1', state: 'COMPLETED' },
  ];
  const red = activityRows(feed, 'redacted');
  assert.equal(red[0].label, 'Gate cam · watchlist match'); assert.equal(red[0].source, 'mata-dewa');
  assert.doesNotMatch(JSON.stringify(red), /B 1234 XYZ|secret argument/, 'plate (owner detail) and discussion text never reach the renderer');
  assert.deepEqual([red[1].round, red[1].of, red[1].state, red[2].state], [2, 3, 'RUNNING', 'COMPLETED']);
  const counts = activityRows(feed, 'counts-only');
  assert.equal(counts[0].kind, 'alert'); assert.equal(counts[0].label, null, 'counts-only: no camera label');
  const hidden = activityRows(feed, 'hidden');
  assert.deepEqual(hidden.map(a => a.kind), ['discussion', 'discussion'], 'hidden: no alerts at all');
  assert.equal(activityRows(feed, 'bogus')[0].label, 'Gate cam · watchlist match');
});

test('notch strings for alerts and discussions, Indonesian default and English', () => {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const win = { dispatchEvent() {} }, ctx = { window: win, document: { documentElement: {}, body: null, addEventListener() {} }, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } }, TextDecoder };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/presence/renderer/presence-i18n.js'), 'utf8'), ctx);
  const I = win.DAMAR_I18N;
  // Default language is Indonesian (Owner); English only when configured.
  assert.equal(I.t('alert', 'Gate cam · watchlist match'), 'Peringatan: Gate cam · watchlist match');
  assert.equal(I.t('alertCount', 1), '1 peringatan'); assert.equal(I.t('alertCount', 2), '2 peringatan');
  assert.equal(I.t('discussing', 2, 3), 'Pandawa berdiskusi (ronde 2/3)'); assert.equal(I.t('discussionDone'), 'Sintesis Pandawa selesai');
  assert.equal(I.t('discussionEnded', 'FAILED'), 'Diskusi Pandawa gagal');
  I.setLang('en');
  assert.equal(I.t('alert', 'Gate cam · watchlist match'), 'Alert: Gate cam · watchlist match');
  assert.equal(I.t('alertCount', 1), '1 alert'); assert.equal(I.t('alertCount', 2), '2 alerts');
  assert.equal(I.t('discussing', 2, 3), 'Pandawa discussing (round 2/3)'); assert.equal(I.t('discussionDone'), 'Pandawa synthesis done');
  const adapter = fs.readFileSync(path.join(__dirname, '../src/presence/renderer/presence-adapter.js'), 'utf8');
  assert.match(adapter, /a\.kind === 'alert'\) return a\.label \? T\('alert', a\.label\) : T\('alertCount', 1\)/);
  assert.match(adapter, /a\.kind === 'discussion'\) return a\.state === 'RUNNING' \? T\('discussing'/);
});

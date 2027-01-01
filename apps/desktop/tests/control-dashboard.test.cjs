'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// DAMAR Control bound to a live isolated fixture Core (offline providers, no paid inference) on 29641.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const control = require('../src/control/control.js');
const { controlUrl } = require('../src/control/launch.cjs');
const PORT = 29641, BASE = `http://127.0.0.1:${PORT}`;
const directory = TEST_SCRATCH + '/control-test-' + Date.now();
let host, exit, creds, consoleToken;

test.beforeEach(() => control.setLanguage('en'));
test.before(async () => {
  const env = { ...process.env, NODE_ENV: 'test', DAMAR_DATA_ROOT: path.resolve(TEST_SCRATCH), DAMAR_CORE_PORT: String(PORT), DAMAR_CORE_TEST_FIXTURES: '1', DAMAR_KEY_STORE: directory + '-keys', DAMAR_SANDBOX_REGISTRY: directory + '-sandbox.jsonl' };
  delete env.NODE_OPTIONS; delete env.DAMAR_TOKEN; delete env.DAMAR_CORE_SETTINGS_FILE;
  host = spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'src/core-host/core-host.cjs'), directory], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  exit = new Promise(resolve => host.on('exit', resolve));
  await new Promise((resolve, reject) => {
    let out = ''; const timer = setTimeout(() => reject(Error('CORE_READY_TIMEOUT')), 120000);
    host.stdout.on('data', d => { out += d; if (out.includes('"status":"READY"')) { clearTimeout(timer); resolve(); } });
    host.on('exit', code => { clearTimeout(timer); reject(Error('CORE_EXIT_' + code)); });
  });
  creds = JSON.parse(fs.readFileSync(path.join(directory, 'credentials.json'), 'utf8'));
  consoleToken = JSON.parse(fs.readFileSync(path.join(directory, 'console-credentials.json'), 'utf8')).console;
});
test.after(async () => { if (host && host.exitCode === null) { host.send({ type: 'R7R3_STOP' }); await exit; } });

// Raw request with full header control (fetch cannot set Host).
function raw(method, route, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: route, headers }, res => {
      let data = ''; res.on('data', c => data += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}
const owner = () => control.createCore({ base: BASE, owner: creds.owner, console: consoleToken, fetch });
async function liveState() {
  const core = owner(), s = { activeView: 'overview', core: {}, models: {}, usage: {}, checkpoints: {}, control: { held: {} }, settings: null, workspace: '', endpoint: '127.0.0.1:' + PORT, credentialsPresent: true };
  for (const [k, route] of Object.entries(control.READS)) s.core[k] = await core.get(route);
  for (const p of s.core.provider.data.providers) s.models[p.id] = await core.get('/api/r9/models?provider=' + p.id);
  return s;
}

test('Core serves the Control static surface on its loopback origin with a strict CSP', async () => {
  const page = await raw('GET', '/control/', { host: `127.0.0.1:${PORT}` });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /script-src 'self'/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.match(page.body, /<script src="control.js"><\/script>/);
  assert.doesNotMatch(page.body, /<script>/, 'no inline scripts');
  for (const f of ['control.js', 'control.css', 'damaricon-clean.png']) assert.equal((await raw('GET', '/control/' + f, { host: `127.0.0.1:${PORT}` })).status, 200);
  assert.equal((await raw('GET', '/control/serve.cjs', { host: `127.0.0.1:${PORT}` })).status, 404, 'only allowlisted files');
  assert.equal((await raw('GET', '/control/..%2fcore-host%2fcore-host.cjs', { host: `127.0.0.1:${PORT}` })).status, 404);
  assert.equal((await raw('GET', '/control/', { host: 'evil.example:' + PORT })).status, 403, 'DNS-rebinding host refused');
  assert.equal((await raw('POST', '/control/', { host: `127.0.0.1:${PORT}` })).status, 405);
  for (const f of ['index.html', 'control.js']) {
    const text = fs.readFileSync(path.join(root, 'src/control', f), 'utf8');
    assert.ok(!text.includes(creds.owner) && !text.includes(consoleToken), 'served files carry no credential');
  }
});

test('auth is required: no or wrong bearer is refused and Control shows no data', async () => {
  assert.equal((await fetch(BASE + '/api/r9/provider')).status, 401);
  const bad = control.createCore({ base: BASE, owner: 'x'.repeat(64), console: 'y'.repeat(64), fetch });
  const r = await bad.get('/api/r9/lifecycle');
  assert.deepEqual([r.ok, r.status, r.error], [false, 401, 'AUTHENTICATION_REQUIRED']);
  const none = control.createCore({ base: BASE, fetch });
  assert.equal((await none.get('/api/r9/provider')).error, 'OWNER_CREDENTIAL_MISSING');
  const html = control.renderView('overview', { core: { lifecycle: r, provider: r }, models: {}, usage: {}, checkpoints: {}, control: { held: {} } });
  assert.match(html, /AUTHENTICATION_REQUIRED/);
  assert.doesNotMatch(html, /offline-fixture/);
  assert.equal((await fetch(BASE + '/api/r9/provider', { headers: { authorization: 'Bearer ' + creds.owner, origin: 'http://evil.example' } })).status, 403, 'cross-origin refused');
});

test('panels bind to live fixture Core data', async () => {
  const s = await liveState();
  for (const [k, r] of Object.entries(s.core)) assert.ok(r.ok, k + ' ' + r.error);
  const overview = control.renderView('overview', s);
  assert.match(overview, /offline-fixture-a/);
  assert.match(overview, /READY/);
  const providers = control.renderView('providers', s);
  for (const p of s.core.provider.data.providers) assert.ok(providers.includes(control.escapeHtml(p.label)), p.id);
  assert.match(control.renderView('models', s), /damar-offline-fixture-a-mini/);
  assert.match(control.renderView('pandawa', s), /werkudara/);
  assert.match(control.renderView('runtime', s), /Sandbox Boundary/);
  assert.match(control.renderView('capabilities', s), /calculator\.calculator/);
  for (const v of control.VIEWS) { const html = control.renderView(v, s); assert.ok(!html.includes(creds.owner) && !html.includes(consoleToken), v + ' leaks no credential'); }
});

test('secrets are redacted before rendering (keys, tokens, MCP env)', () => {
  const secret = 'sk-' + 'a'.repeat(32);
  const r = control.redact({ apiKey: secret, env: { OPENAI_API_KEY: secret }, nested: { token: 'abc', note: 'Bearer ' + 'z'.repeat(20) }, totalTokens: 12, hasKey: true, plain: 'own ' + creds.owner }, [creds.owner]);
  const text = JSON.stringify(r);
  assert.ok(!text.includes(secret) && !text.includes(creds.owner) && !text.includes('z'.repeat(20)) && !text.includes('"abc"'));
  assert.equal(r.totalTokens, 12); assert.equal(r.hasKey, true); assert.deepEqual(Object.keys(r.env), ['OPENAI_API_KEY']);
  const mcp = { ok: true, data: control.redact({ server: { name: 'damar', exposed: 1, total: 1 }, clients: { running: 0, bridged: 0 }, servers: [{ name: 'gh', command: 'npx gh-mcp', env: { GITHUB_TOKEN: 'ghp_' + 'q'.repeat(36) } }] }) };
  const html = control.renderView('mcp', { capabilityFilter: 'MCP', core: { mcp }, models: {}, usage: {}, checkpoints: {}, control: { held: {} } });
  assert.match(html, /GITHUB_TOKEN=\[REDACTED\]/);
  assert.doesNotMatch(html, /ghp_q/);
});

test('panels Core does not serve render an honest unavailable state', () => {
  for (const v of ['matadewa', 'cyber', 'evolution']) {
    const html = control.renderView(v, { core: {}, models: {}, usage: {}, checkpoints: {}, control: { held: {} } });
    assert.match(html, /Belum tersedia/);
    assert.match(html, new RegExp('data-unavailable="' + v + '"'));
    assert.doesNotMatch(html, /signal-tile|data-table/, v + ' shows no data surfaces');
  }
});

test('built-in logs and automation panels wait for Core data', () => {
  const blank = { core: {}, models: {}, usage: {}, checkpoints: {}, control: { held: {} } };
  assert.match(control.renderView('logs', blank), /Memuat log dari Core/);
  assert.match(control.renderView('automations', blank), /gagal membaca .api.r9.otomasi/);
});

test('mutations go through Core and surface its error envelopes', async () => {
  const core = owner();
  const bad = await core.post('/api/r9/provider', { provider: 1 });
  assert.deepEqual([bad.ok, bad.status, bad.error], [false, 400, 'PROVIDER_SELECTION_INVALID']);
  assert.match(control.describeFailure(bad), /Core rejected the request as invalid.*(PROVIDER_SELECTION_INVALID)/);
  const missing = await core.post('/api/r9/pandawa/runs/run_' + '0'.repeat(32) + '/cancel', {});
  assert.deepEqual([missing.status, missing.error], [404, 'RUN_NOT_FOUND']);
  const requester = control.createCore({ base: BASE, owner: creds.requester, fetch });
  const denied = await requester.post('/api/r9/provider/revoke', { provider: 'my-router' });
  assert.deepEqual([denied.status, denied.error], [403, 'OWNER_REQUIRED']);
  assert.match(control.describeFailure(denied), /Only the Owner can do this/);
  const ok = await core.post('/api/r9/provider', { provider: 'offline-fixture-b' });
  assert.equal(ok.ok, true, ok.error);
  assert.equal((await core.get('/api/r9/provider')).data.active, 'offline-fixture-b');
  assert.equal((await core.post('/api/r9/provider', { provider: 'offline-fixture-a' })).ok, true);
});

test('presence settings live in Core: defaults, Owner-only validated writes, requester read', async () => {
  const core = owner(), requester = control.createCore({ base: BASE, owner: creds.requester, fetch });
  const initial = await requester.get('/api/r9/presence/settings');
  assert.equal(initial.ok, true);
  // Defaults come from Core's own export, so presence keys added later do not break this test; the documented ones are pinned.
  const { PRESENCE_DEFAULTS, CLI_DEFAULTS } = require('../src/core-host/core-settings.cjs');
  assert.deepEqual(initial.data.presence, PRESENCE_DEFAULTS());
  assert.deepEqual({ idleToOrbSec: initial.data.presence.idleToOrbSec, morphMs: initial.data.presence.morphMs, notchEnabled: initial.data.presence.notchEnabled, voiceEnabled: initial.data.presence.voiceEnabled }, { idleToOrbSec: 120, morphMs: 620, notchEnabled: true, voiceEnabled: false });
  const client = 'ctl_test_client';
  const session = await core.post('/api/r9/sessions', { client, cwd: 'DAMAR Control', title: 'DAMAR Control' });
  assert.equal(session.status, 201);
  const id = session.data.sessionId;
  const write = values => core.post('/api/r9/settings', { action: 'update', cliSession: id, client, values });
  const good = await write({ presence: { idleToOrbSec: 15, notificationPrivacy: 'counts-only', display: '\\\\.\\DISPLAY2' } });
  assert.equal(good.ok, true, good.error);
  for (const bad of [{ idleToOrbSec: 4 }, { morphMs: 5001 }, { reducedMotion: 'maybe' }, { notchEnabled: 'yes' }, { position: 'left' }, { display: 'a b' }, { extra: 1 }]) {
    const r = await write({ presence: bad });
    assert.deepEqual([r.status, r.error], [400, 'PRESENCE_SETTINGS_INVALID'], JSON.stringify(bad));
  }
  const after = await requester.get('/api/r9/presence/settings');
  assert.equal(after.data.presence.idleToOrbSec, 15);
  assert.equal(after.data.presence.notificationPrivacy, 'counts-only');
  assert.ok(after.data.revision > initial.data.revision);
  const denied = await requester.post('/api/r9/settings', { action: 'update', cliSession: id, client, values: { presence: { morphMs: 0 } } });
  assert.equal(denied.status, 403);
  assert.equal((await core.post('/api/r9/presence/settings', {})).status, 405, 'no write through the read route');
  const html = control.renderView('settings', { core: {}, models: {}, usage: {}, checkpoints: {}, control: { held: {}, id }, settings: await core.post('/api/r9/settings', { action: 'read', cliSession: id, client }) });
  assert.match(html, /Idle Presence &amp; Notch/); assert.match(html, /value="15"/); assert.match(html, /id="prVoice"/);
});

test('Owner launcher builds a loopback URL that carries credentials only in the fragment', () => {
  const url = new URL(controlUrl(path.resolve(directory)));
  assert.equal(url.origin, BASE); assert.equal(url.pathname, '/control/'); assert.equal(url.search, '');
  const f = control.parseFragment(url.hash);
  assert.equal(f.owner, creds.owner); assert.equal(f.console, consoleToken);
  assert.throws(() => controlUrl('relative/dir'), /ABSOLUTE_CORE_SESSION_REQUIRED/);
});

test('CLI settings live in Core: shared read, Owner-only validated writes, provider route records the last selection', async () => {
  const core = owner(), requester = control.createCore({ base: BASE, owner: creds.requester, fetch });
  const before = await requester.get('/api/r9/cli/settings');
  assert.equal(before.ok, true); assert.equal(before.data.cli, null, 'unset until first write/import');
  assert.deepEqual(before.data.defaults, require('../src/core-host/core-settings.cjs').CLI_DEFAULTS()); assert.equal(before.data.defaults.language, 'id', 'Indonesian is the default interface language');
  const client = 'ctl_cli_client';
  const id = (await core.post('/api/r9/sessions', { client, cwd: 'DAMAR Control', title: 'DAMAR Control' })).data.sessionId;
  const write = cli => core.post('/api/r9/settings', { action: 'update', cliSession: id, client, values: { cli } });
  assert.equal((await write({ theme: 'emerald', hudPosition: 'bottom' })).ok, true);
  for (const bad of [{ theme: 'neon' }, { animateBanner: 'yes' }, { language: 'fr' }, { hudPosition: 'top' }, { provider: 'x' }, { lastSelection: { provider: 'a', model: 'b' } }])
    assert.deepEqual([(await write(bad)).error], ['CLI_SETTINGS_INVALID'], JSON.stringify(bad));
  assert.equal((await requester.post('/api/r9/settings', { action: 'update', cliSession: id, client, values: { cli: { theme: 'emerald' } } })).status, 403);
  assert.equal((await core.post('/api/r9/cli/settings', {})).status, 405);
  assert.equal((await core.post('/api/r9/provider', { provider: 'offline-fixture-b', model: 'damar-offline-fixture-b-mini' })).ok, true);
  const after = await requester.get('/api/r9/cli/settings');
  assert.deepEqual(after.data.cli, { theme: 'emerald', animateBanner: true, language: 'id', hudPosition: 'bottom' });
  assert.deepEqual(after.data.lastSelection, { provider: 'offline-fixture-b', model: 'damar-offline-fixture-b-mini' });
  assert.equal((await core.post('/api/r9/provider', { provider: 'offline-fixture-a' })).ok, true);
  const html = control.renderView('settings', { core: { cliSettings: after }, models: {}, usage: {}, checkpoints: {}, control: { held: {}, id }, settings: await core.post('/api/r9/settings', { action: 'read', cliSession: id, client }) });
  assert.match(html, /data-save-cli/); assert.match(html, /value="emerald" selected/); assert.match(html, /offline-fixture-b \/ damar-offline-fixture-b-mini/);
});

test('model grant form: * by default, days up to a year, limits optional', () => {
  const now = 1000;
  assert.deepEqual(control.grantRequest('my-router', 'http://localhost:8080/v1', 'owner-ref', '', '30', '', now),
    { approval: 'owner-ref', provider: 'my-router', baseUrl: 'http://localhost:8080/v1', model: '*', expiresAt: now + 30 * 86400000 });
  assert.deepEqual(control.grantRequest('cloud-openai', 'https://api.openai.com/v1', 'r', 'm', '365', ' , 4096', now).limits, { maxTokens: 4096 });
});

test('Providers view: no built-in provider; empty state offers Connect, connections show grant status, Remove and Add', () => {
  const base = { models: {}, usage: {}, checkpoints: {}, control: { held: {} } };
  const presets = [{ id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyRequired: true }];
  const empty = control.renderView('providers', { ...base, core: { provider: { ok: true, data: { active: null, configurationVersion: 'v', providers: [], presets, onboarding: 'CONNECT_A_PROVIDER' } } } });
  assert.match(empty, /Belum ada koneksi/); assert.match(empty, /data-custom-connect/);
  const row = { id: 'my-router', label: 'My router', kind: 'live', baseUrl: 'http://localhost:8080/v1', configured: true, executable: false, hasKey: true, keyRemembered: true,
    grantStatus: 'needs-new-grant', grant: null, authorizedModels: [], model: null, configurationVersion: 'v', capabilities: { imageInput: 'unverified' } };
  const one = control.renderView('providers', { ...base, core: { provider: { ok: true, data: { active: 'my-router', configurationVersion: 'v', providers: [row], presets } },
    grant: { ok: true, data: { revision: 1, grants: [{ provider: 'my-router', model: '*', expiresAt: 5, effective: false, limits: {} }] } } } });
  assert.match(one, /needs-new-grant/); assert.match(one, /data-remove-provider="my-router"/); assert.match(one, /data-custom-connect/); assert.match(one, /data-connect-provider="my-router"/);
  assert.doesNotMatch(one, /Connect a providerâ€¦/);
});

test('separately shipped views register through DamarControl.registerView and are injected by Core', async () => {
  control.registerView('demo-view', { label: 'Demo', group: 'Development', render: h => h.pageHeader('K', 'Demo view', null) + h.panel('P', h.escapeHtml('<x>')) });
  assert.ok(control.renderView('demo-view', { core: {}, models: {}, usage: {}, checkpoints: {}, control: { held: {} } }).includes('&lt;x&gt;'));
  control.registerView('matadewa', { render: () => '<section>live mata dewa</section>' });
  assert.equal(control.renderView('matadewa', { core: {}, models: {}, usage: {}, checkpoints: {}, control: { held: {} } }), '<section>live mata dewa</section>', 'replaces the placeholder');
  assert.throws(() => control.registerView('../x', { render() {} }), /VIEW_INVALID/);
  const dir = path.join(root, 'src/control/views'), made = !fs.existsSync(dir), file = path.join(dir, 'zz-control-test.js');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, '// test-only view\n');
  try {
    const page = await raw('GET', '/control/', { host: `127.0.0.1:${PORT}` });
    assert.match(page.body, /<script src="control.js"><\/script>[\s\S]*<script src="views\/zz-control-test.js"><\/script>\s*<\/body>/);
    assert.equal((await raw('GET', '/control/views/zz-control-test.js', { host: `127.0.0.1:${PORT}` })).status, 200);
    assert.equal((await raw('GET', '/control/views/..%2fserve.js', { host: `127.0.0.1:${PORT}` })).status, 404);
    assert.equal((await raw('GET', '/control/views/missing.js', { host: `127.0.0.1:${PORT}` })).status, 404);
  } finally { fs.unlinkSync(file); if (made) try { fs.rmdirSync(dir); } catch {} }
});

test('public-release polish: plain-language errors, Indonesian alternative, first-run onboarding, voice opt-in', () => {
  const blank = extra => ({ core: {}, models: {}, usage: {}, checkpoints: {}, control: { held: {} }, ...extra });
  assert.match(control.describeFailure({ ok: false, status: 409, error: 'LIVE_MODEL_NOT_AUTHORIZED' }), /^This model is not covered by a model grant\. .*\(LIVE_MODEL_NOT_AUTHORIZED\)$/);
  assert.match(control.describeFailure({ ok: false, status: 0, error: 'CORE_UNREACHABLE' }), /Start DAMAR Core/);
  assert.match(control.describeFailure({ ok: false, status: 418, error: 'SOMETHING_NEW' }), /\(SOMETHING_NEW\)$/, 'unknown codes still name the code');
  const ok = data => ({ ok: true, status: 200, data });
  // Provider contract: a fresh install lists no live connection; every listed live row is a user connection.
  const provider = ok({ active: null, model: null, executable: false, liveInference: false, providers: [] });
  const liveRow = { id: 'live-x', kind: 'live', label: 'Live X', hasKey: true, configured: true, executable: false, grantStatus: 'granted' };
  const fresh = control.renderView('overview', blank({ core: { provider, grant: ok({ effective: false }), sessions: ok({ sessions: [], ledger: { corruptLines: [], tornTail: false } }) } }));
  assert.match(fresh, /Get started/); assert.match(fresh, /data-onboard="connect"/); assert.match(fresh, /data-onboard="grant"/); assert.match(fresh, /damar\.cmd/);
  assert.doesNotMatch(fresh, /ninerouter|9router|20127|gpt-6-luna/i, 'no private router hardcoded');
  const done = control.renderView('overview', blank({ core: { provider: ok({ ...provider.data, active: liveRow.id, providers: [liveRow] }), grant: ok({ effective: true }), sessions: ok({ sessions: [{ sessionId: 'a'.repeat(64), surface: 'cli', tokens: {} }], ledger: { corruptLines: [], tornTail: false } }) } }));
  assert.doesNotMatch(done, /Get started/, 'onboarding disappears once every step is done');
  const settings = { ok: true, data: { autonomy: 'ask', extraDirs: [], skills: { routing: 'auto', disabled: [] }, plugins: [], presence: { voiceEnabled: true } } };
  const html = control.renderView('settings', blank({ settings, control: { held: {}, id: 'x' } }));
  assert.match(html, /<label for="prVoice"[^>]*>Microphone \/ voice \(opt-in\)<\/label><select class="select-field" id="prVoice"[^>]*><option value="off">off<\/option><option value="on" selected>/);
  assert.match(control.renderView('diagnostics', blank()), /ROUTE PROBE/);
  control.setLanguage('id');
  try {
    assert.match(control.renderView('settings', blank({ settings, control: { held: {}, id: 'x' } })), /Mikrofon \/ suara \(opsional\)/);
    assert.match(control.describeFailure({ ok: false, status: 403, error: 'OWNER_REQUIRED' }), /Hanya Owner/);
  } finally { control.setLanguage('en'); }
});

test('round 4: cognitive + Pandawa team settings, live discussion over SSE, memory export/clear, help links', { timeout: 120000 }, async () => {
  globalThis.DAMAR_SUPPORT = require('../src/control/support-links.js');
  const core = owner(), client = 'ctl_round4_client';
  const id = (await core.post('/api/r9/sessions', { client, cwd: 'DAMAR Control', title: 'DAMAR Control' })).data.sessionId;
  const write = values => core.post('/api/r9/settings', { action: 'update', cliSession: id, client, values });
  assert.equal((await write({ pandawa: { models: { janaka: 'offline-fixture-b/damar-offline-fixture-b-mini' }, discussion: { maxRounds: 1, tokenBudget: 20000 } } })).ok, true);
  assert.equal((await write({ pandawa: { models: { janaka: 'not a ref' } } })).error, 'PANDAWA_SETTINGS_INVALID');
  assert.equal((await write({ cognitive: { historyTurns: 12, memoryConsent: 'autonomy' } })).ok, true);
  assert.equal((await write({ cognitive: { historyTurns: 99 } })).error, 'COGNITIVE_SETTINGS_INVALID');
  const settings = await core.post('/api/r9/settings', { action: 'read', cliSession: id, client });
  const s = await liveState();
  const html = control.renderView('settings', { ...s, settings, control: { held: {}, id } });
  assert.match(html, /id="pm_janaka"[^>]*>[\s\S]*?<option value="offline-fixture-b\/damar-offline-fixture-b-mini" selected>/, 'picker shows the saved member model');
  assert.match(html, /<option value="offline-fixture-a\/damar-offline-fixture-a-mini">/, 'options come from connected providers and their models');
  assert.match(html, /id="cgTurns"[^>]*value="12"/);
  assert.match(html, /id="pdTimeout"[^>]*value="300"/, 'per-member reply time limit (pandawa.discussion.callTimeoutSec)');
  const usageView = control.renderView('tasks', { ...s, usage: { [id]: { ok: true, data: { inputTokens: 5, outputTokens: 7, confirmedReceipts: 1, unknownUsageReceipts: 0, cost: 'UNAVAILABLE', complete: true, byMember: { janaka: { inputTokens: 5, outputTokens: 7, receipts: 1 } } } } } });
  assert.match(usageView, /Usage by Pandawa member[\s\S]*janaka[\s\S]*>5<[\s\S]*>7</); assert.match(html, /<option value="autonomy" selected>/);
  assert.match(html, /id="prName"/); assert.match(html, /href="https:\/\/github\.com\/wises-tech\/Damar\/issues"/);
  // A debate on the offline fixture (zero cost), followed live through the Control SSE reader.
  const started = await core.post('/api/r9/pandawa/discussions', { cliSession: id, client, mode: 'debate', topic: 'Pick a name for the release', members: ['janaka', 'sadewa'] });
  assert.equal(started.status, 202, started.error);
  const discId = started.data.discussionId, events = [];
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(Error('DISCUSSION_TIMEOUT')), 90000);
    core.stream('/api/r9/pandawa/discussions/' + discId + '/events?from=0', e => { events.push(e); if (e.type === 'final') { clearTimeout(t); resolve(); } }, err => { if (err) { clearTimeout(t); reject(err); } }); });
  assert.ok(events.some(e => e.type === 'round') && events.some(e => e.type === 'message' && e.member === 'janaka'), JSON.stringify(events.map(e => e.type + ':' + (e.status || e.error || ''))));
  assert.equal(events.at(-1).type, 'final');
  const detail = await core.get('/api/r9/pandawa/discussions/' + discId);
  const view = control.renderView('discussions', { ...s, core: { ...s.core, discussions: await core.get('/api/r9/pandawa/discussions') }, discussion: { id: discId, data: detail.data }, control: { held: {}, id } });
  assert.match(view, /Pick a name for the release/); assert.match(view, /discussion-cycle[^>]*>Cycle 1[\s\S]*janaka/); assert.match(view, /Per-member usage/); assert.match(view, /offline-fixture-b\/damar-offline-fixture-b-mini/);
  // Memory export / clear (Owner, attached session, valid workspace).
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'control-mem-'));
  assert.equal((await core.post('/api/r9/memory', { action: 'add', cliSession: id, client, root, text: 'Prefer short answers' })).ok, true);
  const exported = await core.post('/api/r9/memory', { action: 'export', cliSession: id, client, root });
  assert.equal(exported.ok, true); assert.match(JSON.stringify(exported.data), /Prefer short answers/);
  assert.equal((await core.post('/api/r9/memory', { action: 'clear', cliSession: id, client, root })).ok, true);
  assert.equal((await core.post('/api/r9/memory', { action: 'list', cliSession: id, client, root })).data.length, 0);
  assert.equal((await control.createCore({ base: BASE, owner: creds.requester, fetch }).post('/api/r9/memory', { action: 'clear', cliSession: id, client, root })).status, 403);
});

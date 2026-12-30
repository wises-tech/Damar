'use strict';
// Settings Control Center (S7): six cards of real controls; keyboard and mouse; draft -> Apply / Save / Cancel; the API
// key never reaches the view; validation blocks bad input before anything is sent; renderer reports exact hitboxes.
// Core is a recording stub here (shape of the real /api/r9/provider, /models, /sandbox readbacks); the native journeys
// exercise the real Core.
const { test } = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), { spawnSync } = require('node:child_process');
const { SettingsCenter } = require('../src/cli/settings-center.cjs');
const { W5Input } = require('../src/cli/w5-input.cjs');
const { Editor } = require('../src/cli/editor.cjs');
const root = path.resolve(__dirname, '..');

function harness({ applyResult, confirm = true, hasCredential = false } = {}) {
  const calls = { apply: [], persist: [], close: [], run: [], models: [], revoke: [] };
  const core = { provider: { active: 'offline-fixture-a', model: 'fa-1', providers: [
    { id: 'offline-fixture-a', kind: 'offline-fixture', configured: true, executable: true, baseUrl: 'http://127.0.0.1:41001/v1', model: 'fa-1', hasKey: false },
    { id: 'offline-fixture-b', kind: 'offline-fixture', configured: true, executable: true, baseUrl: 'http://127.0.0.1:41002/v1', model: 'fb-1', hasKey: false },
    { id: 'my-router', kind: 'live', configured: true, executable: false, baseUrl: 'http://localhost:8080/v1', model: null, hasKey: false, keyRemembered: false },
    { id: 'local-lab', kind: 'live', configured: hasCredential, executable: false, baseUrl: hasCredential ? 'http://127.0.0.1:4100/v1' : null, model: hasCredential ? 'local-1' : null, hasKey: hasCredential, keyRemembered: hasCredential }] },
    sandbox: { writes: 'workspace only', network: 'loopback only', containment: 'Job Object' } };
  const tui = { language: 'en', theme: 'damar-ember', bannerMode: 'flame', sidebarEnabled: true, details: false, renders: 0, render() { this.renders++; }, hud: { catalogs: { mcp: { state: 'READY', items: [1, 2] } } } };
  const deps = {
    core: async () => JSON.parse(JSON.stringify(core)),
    models: async id => { calls.models.push(id); return { models: id === 'offline-fixture-b' ? ['fb-1', 'fb-2'] : id === 'local-lab' ? ['local-1'] : id === 'my-router' ? ['vendor/model-a'] : ['fa-1', 'fa-2'] }; },
    applyProvider: async draft => {
      calls.apply.push(draft);
      if (!confirm) throw Error('OWNER_CONFIRMATION_CANCELLED');
      const r = applyResult || { state: 'SELECTED', provider: draft.provider, model: draft.model || 'fb-1' };
      if (r.state === 'SELECTED') { core.provider.active = r.provider; core.provider.model = r.model; }
      if (r.state === 'CONNECTED') { const row = core.provider.providers.find(p => p.id === r.provider); row.configured = true; row.hasKey = true; row.keyRemembered = !!draft.apiKey; }
      return r;
    },
    revokeProvider: async provider => { calls.revoke.push(provider); if (!confirm) throw Error('OWNER_CONFIRMATION_CANCELLED'); core.provider.providers.find(p => p.id === provider).hasKey = false; return { id: provider, hasKey: false }; },
    persist: v => calls.persist.push(v), close: m => calls.close.push(m), run: l => calls.run.push(l),
  };
  return { center: new SettingsCenter(tui, deps), tui, core, calls, deps };
}
const key = (c, name, extra = {}) => c.key(extra.text || '', { name, ...extra });
const focusOn = (c, id) => { c.focus = c.focusable().findIndex(f => f.id === id); assert.ok(c.focus >= 0, id + ' focusable'); };

test('six cards with live Core values; unsupported controls are disabled with a reason, never simulated', async () => {
  const { center } = harness(); await center.load();
  const v = center.view();
  assert.equal(v.cards.length, 6);
  const by = id => v.fields.find(f => f.id === id);
  assert.equal(by('provider').value, 'offline-fixture-a  (offline, ready)');
  assert.equal(by('model').value, 'fa-1');
  assert.equal(by('baseUrl').value, 'http://127.0.0.1:41001/v1'); assert.equal(by('baseUrl').disabled, true);
  assert.match(by('sandbox').value, /workspace only/);
  assert.equal(by('mcp').value, '2 registered');
  for (const id of ['skill', 'extraDir', 'trustPlugins']) { assert.equal(by(id).value, 'UNAVAILABLE'); assert.equal(by(id).disabled, true); assert.ok(by(id).reason); }
  for (const id of ['provider', 'model', 'theme', 'language', 'flame', 'sidebar', 'details', 'save', 'apply', 'cancel'])
    assert.ok(center.focusable().some(f => f.id === id), id + ' is an interactive control');
  for (const c of [0, 1, 2, 3, 4, 5]) assert.ok(v.fields.some(f => f.card === c), 'card ' + (c + 1) + ' has controls');
});

test('keyboard: Tab/arrows move, Enter opens a dropdown, arrows+Enter choose, Space/arrows toggle, Esc cancels with nothing sent', async () => {
  const { center, tui, calls } = harness(); await center.load();
  focusOn(center, 'theme');
  await key(center, 'return'); assert.equal(center.view().fields.find(f => f.id === 'theme').open, true);
  await key(center, 'down'); await key(center, 'down'); await key(center, 'return');
  assert.equal(center.draft.theme, 'cyberpunk'); assert.equal(tui.theme, 'damar-ember', 'draft only until Apply');
  await key(center, 'tab'); assert.equal(center.current().id, 'language');
  await key(center, 'right'); assert.equal(center.draft.language, 'id');
  await key(center, 'tab'); assert.equal(center.current().id, 'flame');
  await key(center, 'space', { text: ' ' }); assert.equal(center.draft.flame, false);
  await key(center, 'left'); assert.equal(center.draft.flame, true);
  await key(center, 'tab', { shift: true }); assert.equal(center.current().id, 'language');
  assert.equal(center.view().dirty, true);
  await key(center, 'escape');
  assert.deepEqual(calls.apply, []); assert.deepEqual(calls.persist, []); assert.equal(calls.close.length, 1);
  assert.equal(tui.theme, 'damar-ember'); assert.equal(tui.language, 'en');
});

test('long model dropdown scrolls by keyboard and wheel and can select models beyond the first page', async () => {
  const { center, tui } = harness(); await center.load();
  await center.setValue('provider', 'my-router');
  center.models.list = Array.from({ length: 45 }, (_, i) => `model-${String(i + 1).padStart(2, '0')}`);
  focusOn(center, 'model'); await center.activate(center.current());
  assert.equal(center.view().fields.find(f => f.id === 'model').open, true);
  for (let i = 0; i < 13; i++) await key(center, 'down');
  assert.equal(center.openIndex, 13); assert.equal(center.optionStart, 6);
  center.wheel(1); assert.equal(center.openIndex, 14); assert.equal(center.optionStart, 7);
  const view = center.view().fields.find(f => f.id === 'model');
  assert.equal(view.optionStart, 7); assert.equal(view.options.length, 45);
  await key(center, 'return');
  assert.equal(center.draft.model, 'model-15'); assert.equal(center.open, null);
  assert.ok(tui.renders > 0);
});

test('Settings does not force focus into API Key when a live provider finishes loading', async () => {
  const active = harness(); active.core.provider.active = 'my-router'; active.core.provider.model = null;
  await active.center.load(); assert.equal(active.center.current().id, 'provider');
  const selected = harness(); await selected.center.load();
  await selected.center.setValue('provider', 'my-router');
  assert.equal(selected.center.current().id, 'provider');
});

test('model readback completing after a Base URL click preserves the chosen text field and keyboard input', async () => {
  const { center } = harness(); await center.load();
  let finish;
  center.loadModels = () => new Promise(resolve => { finish = resolve; });
  const loading = center.setValue('provider', 'my-router');
  await center.click({ field: 'baseUrl' });
  finish(); await loading;
  assert.equal(center.current().id, 'baseUrl');
  for (const ch of 'http://localhost:8081/v1') await center.key(ch, { name: ch });
  assert.equal(center.draft.baseUrl, 'http://localhost:8081/v1');
});

test('Base URL follows the provider URL policy before Apply (https any host, http only loopback); a loopback alias is not a mutation', async () => {
  const { center, calls } = harness(); await center.load();
  await center.setValue('provider', 'my-router');
  const field = () => center.view().fields.find(f => f.id === 'baseUrl');
  assert.equal(field().disabled, false);
  assert.equal(field().value, 'http://localhost:8080/v1');
  focusOn(center, 'baseUrl');
  for (const ch of 'http://example.com/v1') center.typeInto('baseUrl', ch);
  assert.equal(center.draft.baseUrl, 'http://example.com/v1');
  assert.equal(center.validate(), false, 'plain http to a remote host is refused');
  for (const bad of ['https://user:pw@api.example.com/v1', 'file:///C:/x']) { center.draft.baseUrl = bad; assert.equal(center.validate(), false, bad); }
  for (const good of ['https://api.openai.com/v1', 'http://localhost:8081/v1']) { center.draft.baseUrl = good; assert.equal(center.validate(), true, good); }
  center.draft.baseUrl = 'http://example.com/v1';
  await center.apply();
  assert.equal(calls.apply.length, 0);
  center.draft.baseUrl = 'http://127.0.0.1:8080/v1';
  assert.equal(center.validate(), true);
  assert.equal(center.errors.baseUrl, undefined);
});

test('renderer exposes off-screen model options with global mouse indexes at enlarged terminal size', async () => {
  const { center } = harness(); await center.load();
  await center.setValue('provider', 'my-router');
  center.models.list = Array.from({ length: 45 }, (_, i) => `model-${String(i + 1).padStart(2, '0')}`);
  focusOn(center, 'model'); center.open = 'model'; center.openIndex = 14; center.optionStart = 7;
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONPATH: path.join(root, 'python-vendor') }; delete env.NO_COLOR;
  const run = spawnSync('python', ['-u', path.join(root, 'src/cli/w5-renderer.py'), '--prototype', path.join(root, 'prototype-w5-cli/20261114-000108')], {
    input: JSON.stringify({ cols: 160, rows: 50, cwd: 'D:/demo', draft: '', cursor: 0, scroll: 0, language: 'en', sidebarEnabled: false, messages: [], settings: center.view() }) + '\n',
    encoding: 'utf8', env
  });
  assert.equal(run.status, 0, run.stderr);
  const frame = JSON.parse(run.stdout.trim().split('\n')[0]);
  const text = frame.frame.replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(text, /model-15/); assert.match(text, /earlier options/); assert.match(text, /more options/);
  assert.ok(frame.hitboxes.some(hit => hit.field === 'model' && hit.option === 14), 'visible option retains its original index');
  assert.equal(frame.cols, 160); assert.equal(frame.rows, 50);
});

test('Apply changes provider/model through Core once and keeps the panel open; Save persists and closes', async () => {
  const { center, tui, calls } = harness(); await center.load();
  await center.setValue('provider', 'offline-fixture-b');
  assert.deepEqual(center.models.list, ['fb-1', 'fb-2']); assert.equal(center.draft.model, 'fb-1');
  await center.setValue('model', 'fb-2'); await center.setValue('theme', 'tokyonight');
  focusOn(center, 'apply'); await key(center, 'return');
  assert.deepEqual(calls.apply, [{ provider: 'offline-fixture-b', model: 'fb-2', baseUrl: undefined, apiKey: undefined }]);
  assert.equal(tui.theme, 'tokyonight'); assert.equal(calls.close.length, 0, 'Apply keeps Settings open'); assert.deepEqual(calls.persist, []);
  assert.equal(center.view().dirty, false);
  await center.setValue('language', 'id');
  focusOn(center, 'save'); await key(center, 'return');
  assert.equal(calls.apply.length, 1, 'no provider change -> no second Core call');
  assert.deepEqual(calls.persist, [{ theme: 'tokyonight', bannerMode: 'flame', language: 'id', hudPosition: 'left' }]);
  assert.equal(tui.language, 'id'); assert.equal(calls.close.length, 1);
});

test('API key: typed into a masked field, never in the view, sent once in the apply draft, then wiped', async () => {
  const { center, calls } = harness(); await center.load();
  await center.setValue('provider', 'local-lab');
  focusOn(center, 'baseUrl'); for (const ch of 'http://127.0.0.1:4100/v1') await key(center, null, { text: ch });
  focusOn(center, 'apiKey'); for (const ch of 'k-123secret') await key(center, null, { text: ch });
  await key(center, 'backspace');
  const shown = JSON.stringify(center.view());
  assert.ok(!shown.includes('k-123secre'), 'no key text in the view'); assert.ok(shown.includes('••••••••••'), 'mask shown');
  assert.equal(await center.apply(), true);
  assert.deepEqual(calls.apply[0], { provider: 'local-lab', model: undefined, baseUrl: 'http://127.0.0.1:4100/v1', apiKey: 'k-123secre' });
  assert.equal(center.secret, '', 'key wiped after Apply');
});

test('Enter after typing an API key submits it for automatic DPAPI persistence', async () => {
  const h = harness({ applyResult: { state: 'CONNECTED', provider: 'local-lab', model: null } }); await h.center.load();
  await h.center.setValue('provider', 'local-lab');
  focusOn(h.center, 'baseUrl'); for (const ch of 'http://127.0.0.1:4100/v1') h.center.typeInto('baseUrl', ch);
  focusOn(h.center, 'apiKey'); for (const ch of 'synthetic-test-key') h.center.typeInto('apiKey', ch);
  assert.equal(await h.center.key('', { name: 'return' }), true);
  assert.equal(h.calls.apply[0].apiKey, 'synthetic-test-key');
  assert.equal(h.calls.apply[0].remember, undefined, 'UI does not ask the user to toggle persistence');
  assert.match(h.center.status, /Provider connected/);
});

test('validation blocks bad input before anything is sent; Owner refusal and Core rejection change nothing', async () => {
  const { center, calls } = harness(); await center.load();
  await center.setValue('provider', 'local-lab');
  focusOn(center, 'baseUrl'); for (const ch of 'http://example.com/v1') await key(center, null, { text: ch });
  focusOn(center, 'apiKey'); for (const ch of 'a b') await key(center, null, { text: ch });
  assert.equal(await center.apply(), false);
  const v = center.view();
  assert.ok(v.fields.find(f => f.id === 'baseUrl').error); assert.equal(v.fields.find(f => f.id === 'apiKey').error, 'INVALID_API_KEY_FORMAT');
  assert.deepEqual(calls.apply, []);
  const refused = harness({ confirm: false }); await refused.center.load();
  await refused.center.setValue('provider', 'offline-fixture-b');
  assert.equal(await refused.center.apply({ persist: true, close: true }), false);
  assert.match(refused.center.status, /Cancelled; nothing was changed/); assert.deepEqual(refused.calls.persist, []); assert.deepEqual(refused.calls.close, []);
  const rejected = harness({ applyResult: { state: 'REJECTED', error: 'MODEL_NOT_OFFERED_BY_PROVIDER' } }); await rejected.center.load();
  await rejected.center.setValue('provider', 'offline-fixture-b');
  assert.equal(await rejected.center.apply(), false); assert.equal(rejected.center.errors.provider, 'MODEL_NOT_OFFERED_BY_PROVIDER');
});

test('mouse: renderer hitboxes cover every control; clicks toggle, open, choose options and run actions', async () => {
  const { center, tui, calls } = harness(); await center.load();
  const originalView = center.view.bind(center); center.view = () => ({ ...originalView(), compact: false });
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONPATH: path.join(root, 'python-vendor') }; delete env.NO_COLOR;
  const render = () => { const r = spawnSync('python', ['-u', path.join(root, 'src/cli/w5-renderer.py'), '--prototype', path.join(root, 'prototype-w5-cli/20261114-000108')],
    { input: JSON.stringify({ cols: 200, rows: 56, cwd: 'D:/demo', draft: '', cursor: 0, scroll: 0, language: 'en', sidebarEnabled: false, messages: [{ role: 'user', text: 'x' }], settings: center.view() }) + '\n', encoding: 'utf8', env });
    return JSON.parse(r.stdout.trim().split('\n')[0]); };
  let out = render(); assert.equal(out.ok, true);
  const text = out.frame.replace(/\x1b\[[0-9;]*m/g, '');
  for (const title of ['1. Provider & Model', '2. Permission & Sandbox', '3. Capabilities & Agents', '4. Appearance & Animation', '5. Context, Git & Session', '6. Diagnostics & Save']) assert.ok(text.includes(title), title);
  const ids = new Set(out.hitboxes.map(b => b.field));
  for (const f of center.focusable()) assert.ok(ids.has(f.id), 'hitbox for ' + f.id);
  const hit = id => out.hitboxes.find(b => b.field === id && b.option === undefined);
  const rows = text.split('\n'); assert.match(rows[hit('flame').y].slice(hit('flame').x0, hit('flame').x1 + 1), /Damar Flame Animation/);
  await center.click(hit('flame')); assert.equal(center.draft.flame, false);
  await center.click(hit('theme')); assert.equal(center.open, 'theme');
  out = render(); const option = out.hitboxes.find(b => b.field === 'theme' && b.option === 4); assert.ok(option, 'option hitboxes while open');
  assert.match(out.frame.replace(/\x1b\[[0-9;]*m/g, '').split('\n')[option.y].slice(option.x0, option.x1 + 1), /emerald/);
  await center.click(option); assert.equal(center.draft.theme, 'emerald'); assert.equal(center.open, null);
  await center.click(hit('act-doctor')); assert.deepEqual(calls.run, ['doctor']); assert.equal(calls.close.length, 1);
  assert.equal(tui.theme, 'damar-ember', 'clicks edit the draft only');
});

test('compact Settings sections, on-demand help and narrow rendering preserve control hitboxes', async () => {
  const { center } = harness(); await center.load();
  await center.setValue('provider', 'my-router');
  await center.click({field:'baseUrl'});
  assert.equal(center.view().help, null);
  await center.key('', {name:'f1'}); assert.ok(center.view().help);
  await center.click({field:'@section3'}); assert.equal(center.view().section, 3);
  const env = {...process.env, PYTHONIOENCODING:'utf-8', PYTHONPATH:path.join(root,'python-vendor')};
  for (const cols of [60,80,120]) {
    const r = spawnSync('python',['-B',path.join(root,'src/cli/w5-renderer.py'),'--prototype',path.join(root,'prototype-w5-cli/20261114-000108')],{env,encoding:'utf8',input:JSON.stringify({cols,rows:30,cwd:'D:/demo',messages:[],settings:center.view()})+'\n'});
    assert.equal(r.status,0,r.stderr); const frame=JSON.parse(r.stdout.trim().split('\n')[0]); assert.equal(frame.ok,true);
    assert.ok(frame.hitboxes.some(b=>b.field==='@section0'));
    assert.ok(frame.hitboxes.some(b=>b.field==='theme'));
    assert.ok(frame.frame.includes('4. Appearance'), 'focused card is rendered');
    assert.equal(center.view().cardLayout, true);
    assert.ok(frame.hitboxes.every(b=>b.x0>=0&&b.x1<cols&&b.y<30));
  }
});

test('Card 6 owns each save action exactly once, including narrow scroll-to-focus', async () => {
 const {center}=harness();await center.load();
 const env={...process.env,PYTHONIOENCODING:'utf-8',PYTHONPATH:path.join(root,'python-vendor')};
 for(const cols of [60,80,160]) for(const id of ['save','apply','cancel']) {
  center.focusField(id);
  const run=spawnSync('python',['-B',path.join(root,'src/cli/w5-renderer.py'),'--prototype',path.join(root,'prototype-w5-cli/20261114-000108')],{env,encoding:'utf8',input:JSON.stringify({cols,rows:30,cwd:'D:/demo',messages:[],settings:center.view()})+'\n'});
  assert.equal(run.status,0,run.stderr);const f=JSON.parse(run.stdout.trim().split('\n')[0]);
  assert.equal(f.hitboxes.filter(b=>b.field===id).length,1);
  assert.equal(center.fields().find(x=>x.id===id).card,5);
  assert.ok(!f.frame.includes('[ Simpan ]'), 'no external action footer');
 }
});

test('W5 input routes keys, clicks, wheel and paste to the open Settings panel', async () => {
  const tui = Object.create(W5Input.prototype); tui.editor = new Editor(); tui.render = () => {}; tui.language = 'en'; tui.messages = [];
  const seen = []; tui.emit = (n, v) => { seen.push([n, v]); return true; };
  tui.settingsDeps = harness().deps;
  require('../src/cli/appearance.cjs').openSettings(tui);
  const center = tui.settingsCenter; await center.load();
  focusOn(center, 'theme');
  tui.onKey('', { name: 'down' }); await new Promise(r => setImmediate(r)); assert.equal(center.current().id, 'language');
  tui.hitboxes = [{ y: 5, x0: 10, x1: 40, field: 'sidebar' }];
  assert.equal(tui.chromeClick({ x: 12, y: 5 }), true); await new Promise(r => setImmediate(r)); assert.equal(center.draft.sidebar, false);
  assert.equal(tui.chromeClick({ x: 90, y: 30 }), true, 'clicks inside Settings never fall through to the transcript');
  tui.onNativeEvent({ kind: 'wheel', delta: -1 }); assert.equal(center.current().id, 'hudPosition');
  await center.setValue('provider', 'local-lab'); focusOn(center, 'baseUrl');
  tui.onNativeEvent({ kind: 'paste', text: 'http://127.0.0.1:4100/v1\r\n' }); assert.equal(center.draft.baseUrl, 'http://127.0.0.1:4100/v1');
  assert.equal(tui.editor.text, '', 'nothing leaks into the prompt');
  tui.onKey('', { name: 'escape' }); await new Promise(r => setImmediate(r));
  assert.ok(seen.every(([n]) => n !== 'line'), 'Esc sends nothing');
});

test('generated Base URL hitbox focuses the field for real keyboard input, not just synthetic clicks', async () => {
  const { center } = harness(); await center.load(); await center.setValue('provider', 'my-router');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONPATH: path.join(root, 'python-vendor') }; delete env.NO_COLOR;
  const run = spawnSync('python', ['-u', path.join(root, 'src/cli/w5-renderer.py'), '--prototype', path.join(root, 'prototype-w5-cli/20261114-000108')], {
    input: JSON.stringify({ cols: 160, rows: 50, cwd: 'D:/demo', draft: '', cursor: 0, scroll: 0, language: 'en', sidebarEnabled: false, messages: [], settings: center.view() }) + '\n', encoding: 'utf8', env
  });
  assert.equal(run.status, 0, run.stderr);
  const frame = JSON.parse(run.stdout.trim().split('\n')[0]);
  const hit = frame.hitboxes.find(b => b.field === 'baseUrl' && b.option === undefined);
  assert.ok(hit, 'renderer emitted a clickable Base URL hitbox');
  const tui = Object.create(W5Input.prototype); tui.editor = new Editor(); tui.render = () => {}; tui.language = 'en'; tui.messages = [];
  tui.settingsCenter = center; tui.hitboxes = frame.hitboxes; tui.lastRows = frame.frame.split('\n');
  assert.equal(tui.chromeClick({ x: hit.x0, y: hit.y }), true);
  assert.equal(center.current().id, 'baseUrl');
  for (const ch of 'http://localhost:8081/v1') await center.key(ch, { name: ch });
  assert.equal(center.draft.baseUrl, 'http://localhost:8081/v1', 'click editing replaces the URL with keyboard input');
});

test('a Settings click that misses every hitbox reports itself on the panel instead of being swallowed silently', async () => {
  const { center } = harness(); await center.load(); await center.setValue('provider', 'my-router');
  const tui = Object.create(W5Input.prototype); tui.editor = new Editor(); tui.language = 'en'; tui.messages = [];
  const renders = []; tui.render = () => renders.push(1);
  center.tui = tui; tui.settingsCenter = center; tui.hitboxes = []; tui.lastRows = [];
  assert.equal(tui.chromeClick({ x: 3, y: 4 }), true, 'the click still belongs to the panel chrome');
  assert.match(center.status, /Click did not hit a panel control/, 'visible feedback replaces the silent miss');
  assert.equal(renders.length, 1, 'the panel re-renders to show it');
});

test('applyProvider: one Owner confirmation before any Core write; live connect carries URL/key only in the POST body', async () => {
  const { applyProvider } = require('../src/cli/subagents.cjs');
  const posts = [];
  const readback = { ok: true, status: 200, body: { data: { active: 'offline-fixture-a', model: 'fa-1', liveInferenceAuthorized: false, providers: [
    { id: 'offline-fixture-a', kind: 'offline-fixture', configured: true, executable: true }, { id: 'local-lab', kind: 'live', configured: false, executable: false }] } } };
  const client = { r9: async (route, opts = {}) => {
    if (!opts.method) return readback;
    posts.push([route, opts.body, opts.role]);
    if (route === '/api/r9/provider') return { ok: true, status: 200, body: { data: { active: opts.body.provider, model: opts.body.model || 'local-1', executable: false } } };
    return { ok: true, status: 200, body: { success: true, data: {} } };
  } };
  await assert.rejects(applyProvider(client, { provider: 'local-lab', baseUrl: 'http://127.0.0.1:4100/v1', apiKey: 'k1' }, { confirmOwner: async () => false }), /OWNER_CONFIRMATION_CANCELLED/);
  assert.deepEqual(posts, [], 'nothing sent without the Owner');
  const bindings = [];
   const r = await applyProvider(client, { provider: 'local-lab', baseUrl: 'http://127.0.0.1:4100/v1', apiKey: 'k1', model: 'vendor/model-a' }, { confirmOwner: async b => { bindings.push(b); return true; } });
  assert.equal(r.state, 'SELECTED'); assert.equal(bindings.length, 1); assert.ok(!JSON.stringify(bindings).includes('k1'), 'the key is not in the confirmation text');
  assert.deepEqual(posts, [['/api/r9/connect', { provider: 'local-lab', baseUrl: 'http://127.0.0.1:4100/v1', model: 'vendor/model-a', apiKey: 'k1', remember: true }, 'owner'], ['/api/r9/provider', { provider: 'local-lab', model: 'vendor/model-a' }, 'owner']]);
  posts.length = 0;
  await applyProvider(client, { provider: 'offline-fixture-a', model: 'fa-1' }, { confirmOwner: async () => true });
  assert.deepEqual(posts.map(p => p[0]), ['/api/r9/provider'], 'fixtures need no connect');
  posts.length = 0;
  const connected = await applyProvider(client, { provider: 'local-lab', baseUrl: 'http://127.0.0.1:4100/v1', apiKey: 'k2' }, { confirmOwner: async () => true });
  assert.equal(connected.state, 'CONNECTED', 'credential Apply connects without choosing a model');
  assert.deepEqual(posts.map(p => p[0]), ['/api/r9/connect'], 'no provider-selection request is sent without an explicit model');
});

test('credential-only Apply refreshes metadata but does not auto-select the first live model', async () => {
  const h = harness({ hasCredential: false }); await h.center.load();
  await h.center.setValue('provider', 'my-router');
  assert.equal(h.center.draft.model, '', 'live provider model remains unselected instead of defaulting to list[0]');
  h.center.secret = 'draft-only-secret';
  h.deps.applyProvider = async draft => { h.calls.apply.push(draft); return { state: 'CONNECTED', provider: draft.provider, model: null, executable: false }; };
  assert.equal(await h.center.apply(), true);
  assert.equal(h.center.draft.provider, 'my-router'); assert.equal(h.center.draft.model, '');
  assert.deepEqual(h.center.models.list, ['vendor/model-a']); assert.equal(h.center.secret, '');
  assert.match(h.center.status, /Choose a model explicitly/);
  assert.deepEqual(h.calls.apply, [{ provider: 'my-router', model: undefined, baseUrl: undefined, apiKey: 'draft-only-secret' }]);
  assert.equal(h.center.view().fields.some(f => f.id === 'rememberKey'), false, 'DPAPI is automatic, not a user toggle');
});

test('Save & Apply after credential connection persists appearance and closes without persisting an unselected model', async () => {
  const h = harness(); await h.center.load();
  await h.center.setValue('provider', 'my-router');
  h.center.secret = 'draft-only-secret';
  await h.center.setValue('theme', 'emerald');
  h.deps.applyProvider = async draft => { h.calls.apply.push(draft); return { state: 'CONNECTED', provider: draft.provider, model: null, executable: false }; };
  assert.equal(await h.center.apply({ persist: true, close: true }), true);
  assert.equal(h.tui.theme, 'emerald');
  assert.deepEqual(h.calls.persist, [{ theme: 'emerald', bannerMode: 'flame', language: 'en', hudPosition: 'left' }]);
  assert.equal(h.calls.close.length, 1); assert.match(h.calls.close[0], /Provider connected/);
  assert.equal(h.center.draft.model, '');
  assert.ok(!JSON.stringify(h.calls.persist).includes('my-router'), 'unselected provider/model is not persisted');
});

test('credential revocation is available only for a configured live provider and refreshes Settings', async () => {
  const empty = harness(); await empty.center.load();
  assert.equal(empty.center.view().fields.find(f => f.id === 'revokeKey').disabled, true);
  const h = harness({ hasCredential: true }); await h.center.load();
  await h.center.setValue('provider', 'local-lab'); h.center.secret = 'ephemeral-secret';
  assert.equal(h.center.view().fields.find(f => f.id === 'revokeKey').disabled, false);
  assert.equal(await h.center.revokeCredential(), true);
  assert.deepEqual(h.calls.revoke, ['local-lab']); assert.equal(h.center.secret, '');
  assert.equal(h.center.view().fields.find(f => f.id === 'revokeKey').disabled, true);
  assert.ok(!JSON.stringify(h.center.view()).includes('ephemeral-secret'));
});

test('revokeProvider requires Owner confirmation and posts only provider identity', async () => {
  const { revokeProvider } = require('../src/cli/subagents.cjs'), posts = [];
  const client = { r9: async (route, options) => { posts.push([route, options.body, options.role]); return { ok: true, status: 200, body: { data: { hasKey: false } } }; } };
  await assert.rejects(revokeProvider(client, 'my-router', { confirmOwner: async () => false }), /OWNER_CONFIRMATION_CANCELLED/);
  assert.deepEqual(posts, []);
  const result = await revokeProvider(client, 'my-router', { confirmOwner: async binding => { assert.equal(binding.action, 'revoke provider credential'); return true; } });
  assert.equal(result.hasKey, false); assert.deepEqual(posts, [['/api/r9/provider/revoke', { provider: 'my-router' }, 'owner']]);
});

test('rendered controls keep their own colours: ON chips, the primary Save button and the focus tint are not painted over', async () => {
  const { center } = harness(); await center.load();
  const originalView = center.view.bind(center); center.view = () => ({ ...originalView(), compact: false });
  focusOn(center, 'theme');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONPATH: path.join(root, 'python-vendor') }; delete env.NO_COLOR;
  const r = spawnSync('python', ['-u', path.join(root, 'src/cli/w5-renderer.py'), '--prototype', path.join(root, 'prototype-w5-cli/20261114-000108')],
    { input: JSON.stringify({ cols: 200, rows: 56, cwd: 'D:/demo', draft: '', cursor: 0, scroll: 0, language: 'en', sidebarEnabled: false, messages: [{ role: 'user', text: 'x' }], settings: center.view() }) + '\n', encoding: 'utf8', env });
  const lines = JSON.parse(r.stdout.trim().split('\n')[0]).frame.split('\n');
  const raw = needle => lines.find(l => l.replace(/\x1b\[[0-9;]*m/g, '').includes(needle)) || '';
  const primaryBg = '48;2;234;192;113';
  assert.match(raw('Damar Flame Animation'), new RegExp(primaryBg + 'm ON '), 'ON chip on the primary background');
  assert.match(raw('✓ Save & Apply'), new RegExp(primaryBg + 'm +✓ Save & Apply'), 'primary Save button');
  const themeBox = raw('[ damar-ember');
  assert.ok(/48;2;(?!19;21;28)\d+;\d+;\d+m[^\x1b]*damar-ember/.test(themeBox), 'focused control has its tint, not the panel colour');
});

test('fresh install with no provider: Provider field is disabled with a "connect one" reason in English and Indonesian', async () => {
  for (const [language, text] of [['en', /No provider yet\. Connect one: connect/], ['id', /Belum ada provider\. Hubungkan satu: connect/]]) {
    const tui = { language, theme: 'damar-ember', bannerMode: 'flame', sidebarEnabled: true, details: false, render() {}, hud: { catalogs: {} } };
    const center = new SettingsCenter(tui, { core: async () => ({ provider: { active: null, model: null, providers: [], presets: [] }, sandbox: null }), models: async () => ({ models: [] }) });
    await center.load();
    const field = center.fields().find(f => f.id === 'provider');
    assert.equal(field.disabled, true); assert.match(field.reason, text);
  }
});

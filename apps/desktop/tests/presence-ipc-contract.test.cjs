'use strict';
// Audit UI/UX 2026-12-31 P0: every conversation route the renderer calls
// must be served by the Electron broker, and the chat-step payload fields
// the renderer reads must survive main -> preload/adapter -> page.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('pause/resume/stream routes exist in main dispatcher and preload', () => {
  const main = read('src/presence/main.cjs');
  for (const r of ['/api/ui/conversations/pause', '/api/ui/conversations/resume', '/api/ui/conversations/messages/stream', '/api/ui/conversations/cancel'])
    assert.ok(main.includes(r), r + ' served by main');
  const preload = read('src/presence/preload.cjs');
  assert.match(preload, /runtimeStream:/, 'preload exposes runtimeStream');
  assert.match(preload, /path !== '\/api\/ui\/conversations\/messages\/stream'/, 'stream route is pinned, not arbitrary');
  assert.match(preload, /turnId:/, 'pause body turnId crosses the bridge');
});

test('chat-step payload carries sources/detail/status/durationMs end to end', () => {
  for (const f of ['src/presence/main.cjs', 'src/presence/renderer/presence-adapter.js', 'src/presence/core-presence.cjs']) {
    const src = read(f);
    for (const field of ['sources', 'detail', 'status', 'durationMs'])
      assert.ok(src.includes(field), f + ' forwards ' + field);
  }
  const page = read('src/presence/renderer/idle_present.html');
  for (const field of ['d.sources', 'd.detail', 'd.status', 'ev.sources', 'ev.detail', 'ev.status', 'ev.durationMs'])
    assert.ok(page.includes(field), 'renderer reads ' + field);
});

test('toggleTurnPause rolls back on refusal instead of faking success', () => {
  const page = read('src/presence/renderer/idle_present.html');
  const fn = page.slice(page.indexOf('async function toggleTurnPause'));
  const body = fn.slice(0, fn.indexOf('\n    }') + 6);
  assert.match(body, /if \(!res\?\.ok \|\| changed === 0\) throw/, 'checks res.ok and changed');
  assert.match(body, /c\.paused = !target;/, 'rolls state back');
  assert.match(body, /Gagal menjeda/, 'shows a real error state');
});

test('timer defaults are the Owner 120/120/1800 seconds everywhere', () => {
  const { DEFAULTS } = require('../src/presence/core-presence.cjs');
  assert.deepEqual([DEFAULTS.idleToOrbSec, DEFAULTS.orbToNotchSec, DEFAULTS.notchHideSec], [120, 120, 1800]);
  const page = read('src/presence/renderer/idle_present.html');
  assert.match(page, /let idleTimeoutSeconds = 120;/, 'page idle default follows Core');
  assert.doesNotMatch(page, /setIdleTimeoutSec\((15|30)\)/, 'no stale 15/30s buttons');
  const fsm = read('src/presence/renderer/damar-island-fsm.js');
  assert.match(fsm, /orbMorphAfterMs = 120000/, 'FSM orb default 120s');
  assert.match(fsm, /notchHideAfterMs = 1800000/, 'FSM notch default 1800s');
});

test('every full-Presence entry point converges on one shared opener', () => {
  const page = read('src/presence/renderer/idle_present.html');
  // Explicit exposure: island code must not depend on a bare global.
  assert.match(page, /window\.__damarOpenPresence = openFullPresence;/);
  assert.match(page, /window\.wakeFromMiniOrb = wakeFromMiniOrb;/);
  assert.match(page, /addEventListener\('damar-open-presence'/);
  // Shell set-surface-mode presence opens unconditionally (desync guard:
  // page thinks dashboard while island/shell still small).
  assert.match(page, /mode === 'presence'\) \{ openFullPresence\('set-surface-mode'\); \}/);
  assert.doesNotMatch(page, /mode === 'presence'\) \{ if \(uiSurfaceMode !== 'DASHBOARD'\)/);
  // Already-dashboard branch hides the island before syncing full.
  assert.match(page, /callIslandMode\('hide', \{ source: 'wakeFromMiniOrb-already'/);
  // Orb gesture map stays: left = voice, right 1x = Presence, right 2x = Notch.
  assert.match(page, /orbRightClickTimer = setTimeout\(\(\) => \{ orbRightClickTimer = null; wakeFromMiniOrb\(\); \}, 500\)/);
  assert.match(page, /callIslandMode\('reveal', \{ source: 'orb-double-right-click'/);

  const island = read('src/presence/renderer/damar-island.js');
  assert.match(island, /function openPresence\(source\)/);
  assert.match(island, /item\.target === 'presence'\) \{ openPresence\('notch-pill'\); return; \}/, 'Presence pill click opens full Presence');
  assert.match(island, /openPresence\('notch-jump'\)/, 'jump arrow opens Presence');
  assert.match(island, /openPresence\('notch-presence-button'\)/, 'Buka Presence buttons open Presence');
  assert.doesNotMatch(island, /typeof window\.wakeFromMiniOrb === 'function'\) window\.wakeFromMiniOrb\(\); \}/, 'no bare-global-only path left in click actions');

  const shell = fs.readFileSync(path.join(__dirname, '../../../rust/src-tauri/src/main.rs'), 'utf8');
  const bring = shell.slice(shell.indexOf('fn bring_window_to_front'));
  const bringBody = bring.slice(0, bring.indexOf('\nfn open_control'));
  assert.match(bringBody, /"mode": "presence"/, 'tray/single-instance/Alt+D ask renderer for full Presence');
  assert.match(bringBody, /mode != SurfaceMode::Full/, 'shell fallback guarantees Full geometry');
  assert.doesNotMatch(bringBody, /sync_surface\(app, mode,/, 'bring-to-front no longer preserves Orb/Notch mode');
});

test('stale owner token recovers via session-recover and retries once', () => {
  const shell = fs.readFileSync(path.join(__dirname, '../../../rust/src-tauri/src/main.rs'), 'utf8');
  assert.match(shell, /if \(r\.status === 401\) \{\s*__damarToken = '';\s*await __damarRecover\(\);/, 'bridge drops stale token, recovers, retries');
  const mod = read('src/presence/renderer/modules/module-shell.js');
  assert.match(mod, /if \(force\) ownerTok = '';/, 'module shell drops stale token on forced recover');
  assert.match(mod, /if \(r\.status === 401\) r = await run\(await recoverOwner\(true\)\);/);
});

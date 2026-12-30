'use strict';
// Fase 3a: SMTC media bridge - parsing, failure honesty, control allowlist.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMediaSession, ACTIONS } = require('../src/core-host/media-session.cjs');

const okRunner = payload => async () => JSON.stringify(payload);

test('getSession parses a live SMTC session', async () => {
  const m = createMediaSession({ runner: okRunner({ available: true, sourceApp: 'Spotify.exe', title: 'Song', artist: 'Artist', album: 'Alb', status: 'Playing' }) });
  const s = await m.getSession();
  assert.equal(s.available, true);
  assert.equal(s.title, 'Song');
  assert.equal(s.status, 'Playing');
});

test('no session and runner failure both report unavailable, never throw', async () => {
  const none = createMediaSession({ runner: okRunner({ available: false, reason: 'NO_SESSION' }) });
  assert.deepEqual(await none.getSession(), { available: false, reason: 'NO_SESSION' });
  const broken = createMediaSession({ runner: async () => { throw Error('spawn fail'); } });
  assert.deepEqual(await broken.getSession(), { available: false, reason: 'SMTC_UNREACHABLE' });
});

test('getSession caches within the TTL (Presence polls at 1s)', async () => {
  let calls = 0;
  const m = createMediaSession({ runner: async () => { calls++; return JSON.stringify({ available: false, reason: 'NO_SESSION' }); } });
  await m.getSession(); await m.getSession(); await m.getSession();
  assert.equal(calls, 1);
});

test('control maps actions through the allowlist and rejects others', async () => {
  const seen = [];
  const m = createMediaSession({ runner: async script => { seen.push(script); return JSON.stringify({ available: true, controlled: true }); } });
  assert.deepEqual(await m.control('next'), { ok: true, available: true });
  assert.match(seen[0], /TrySkipNextAsync/);
  await assert.rejects(() => m.control('destroy'), /MEDIA_ACTION_INVALID/);
  await assert.rejects(() => m.control('get'), /MEDIA_ACTION_INVALID/);
  assert.deepEqual([...ACTIONS].sort(), ['next', 'pause', 'play', 'previous']);
});

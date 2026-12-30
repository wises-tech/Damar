'use strict';
// OAuth login (OpenRouter PKCE) against a MOCK provider: success, denial,
// expired code, state mismatch, token lifecycle (revocation check),
// disconnect, and the no-secret-in-logs/outputs invariant.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOAuthLogin } = require('../src/core-host/oauth-login.cjs');

const KEY = 'sk-or-v1-testkey0000000000000000000000000001';
function mockFetch() {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (String(url).endsWith('/api/v1/auth/keys')) {
      const body = JSON.parse(opts.body);
      if (body.code === 'expired-code') return { ok: false, status: 403, json: async () => ({ error: { message: 'Authorization code expired' } }) };
      if (body.code === 'good-code' && typeof body.code_verifier === 'string' && body.code_verifier.length >= 32) return { ok: true, status: 200, json: async () => ({ key: KEY }) };
      return { ok: false, status: 403, json: async () => ({ error: { message: 'Invalid code or code_verifier' } }) };
    }
    if (String(url).endsWith('/api/v1/key')) {
      if (fn.revoked) return { ok: false, status: 401, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ data: { label: 'Akun Uji', usage: 2.5, limit: 10, is_free_tier: false } }) };
    }
    throw new Error('unexpected url ' + url);
  };
  fn.calls = calls; fn.revoked = false;
  return fn;
}
function mockVault() {
  const m = new Map();
  return { has: id => m.has(id), load: id => (m.has(id) ? m.get(id) : null), save: (id, v) => m.set(id, v), forget: id => m.delete(id), _map: m };
}
function setup() {
  const fetch = mockFetch(), vault = mockVault(), logs = [];
  const sync = { connected: [], disconnected: 0, connect: async (key) => { sync.connected.push(key); return { synced: true }; }, disconnect: async () => { sync.disconnected++; } };
  const svc = createOAuthLogin({ keyStore: vault, fetch, registrySync: sync, log: (ev, data) => logs.push(ev + ' ' + JSON.stringify(data || {})) });
  return { svc, fetch, vault, logs, sync };
}
const CB = 'http://127.0.0.1:8911/oauth/openrouter/callback';

test('start builds a PKCE S256 authorize URL; the verifier never appears in it', async () => {
  const { svc } = setup();
  const { authorizeUrl } = await svc.start({ callbackUrl: CB });
  const u = new URL(authorizeUrl);
  assert.equal(u.origin + u.pathname, 'https://openrouter.ai/auth');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(u.searchParams.get('code_challenge').length >= 40);
  assert.equal(u.searchParams.get('callback_url'), CB);
  assert.ok(svc._pendingState());
  await assert.rejects(() => svc.start({ callbackUrl: 'https://evil.example/oauth/openrouter/callback' }), /OAUTH_CALLBACK_INVALID/);
});

test('successful callback stores the key in the vault only, fetches identity, syncs the registry', async () => {
  const { svc, vault, sync } = setup();
  svc.start({ callbackUrl: CB });
  const r = await svc.handleCallback({ code: 'good-code', state: svc._pendingState() });
  assert.equal(r.ok, true);
  assert.equal(vault.load('oauth-openrouter'), KEY);
  const st = svc.status();
  assert.equal(st.connections[0].status, 'connected');
  assert.equal(st.connections[0].identity.label, 'Akun Uji');
  assert.equal(st.connections[0].sync, 'synced');
  assert.deepEqual(sync.connected, [KEY]);
  assert.ok(!JSON.stringify(st).includes(KEY), 'status never carries the key');
});

test('state mismatch and user denial store nothing', async () => {
  const { svc, vault } = setup();
  svc.start({ callbackUrl: CB });
  assert.equal((await svc.handleCallback({ code: 'good-code', state: 'forged-state' })).error, 'OAUTH_STATE_MISMATCH');
  assert.equal(vault.has('oauth-openrouter'), false);
  svc.start({ callbackUrl: CB });
  assert.equal((await svc.handleCallback({ error: 'access_denied' })).error, 'OAUTH_DENIED');
  assert.equal(vault.has('oauth-openrouter'), false);
  assert.equal(svc.status().connections[0].lastOutcome, 'denied');
});

test('expired authorization code surfaces the provider message and stores nothing', async () => {
  const { svc, vault } = setup();
  svc.start({ callbackUrl: CB });
  await assert.rejects(() => svc.handleCallback({ code: 'expired-code', state: svc._pendingState() }), (e) => e.message === 'OAUTH_EXCHANGE_FAILED' && /expired/i.test(e.data.providerMessage));
  assert.equal(vault.has('oauth-openrouter'), false);
});

test('a pending flow older than the code lifetime is rejected', async () => {
  let t = Date.now();
  const svc = createOAuthLogin({ keyStore: mockVault(), fetch: mockFetch(), now: () => t });
  svc.start({ callbackUrl: CB });
  const st = svc._pendingState();
  t += 11 * 60 * 1000;
  assert.equal((await svc.handleCallback({ code: 'good-code', state: st })).error, 'OAUTH_CODE_EXPIRED');
});

test('token lifecycle: a revoked key flips the connection to invalid on check', async () => {
  const { svc, fetch } = setup();
  svc.start({ callbackUrl: CB });
  await svc.handleCallback({ code: 'good-code', state: svc._pendingState() });
  assert.equal(svc.status().connections[0].status, 'connected');
  fetch.revoked = true;
  const st = await svc.checkIdentity();
  assert.equal(st.connections[0].status, 'invalid', 'revoked/expired key is reported honestly, re-login is the remedy');
});

test('disconnect removes the vault key and unsyncs the registry', async () => {
  const { svc, vault, sync } = setup();
  svc.start({ callbackUrl: CB });
  await svc.handleCallback({ code: 'good-code', state: svc._pendingState() });
  await svc.disconnect();
  assert.equal(vault.has('oauth-openrouter'), false);
  assert.equal(sync.disconnected, 1);
  assert.equal(svc.status().connections[0].status, 'disconnected');
  assert.equal(svc.apiKey(), null);
});

test('no secret ever reaches the logs', async () => {
  const { svc, logs } = setup();
  svc.start({ callbackUrl: CB });
  await svc.handleCallback({ code: 'good-code', state: svc._pendingState() });
  await svc.disconnect();
  const all = logs.join('\n');
  assert.ok(!all.includes(KEY), 'key not in logs');
  assert.ok(!all.includes('good-code'), 'authorization code not in logs');
});

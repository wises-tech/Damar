'use strict';
// Owner-only one-time migration (scripts/owner, not shipped): pre-v2 route file / remembered key -> v2 connections.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { migrate } = require('../scripts/owner/migrate-legacy-providers.cjs');
const { createProviderRegistry } = require('../src/core-host/provider-registry.cjs');
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-owner-migrate-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const keys = store => ({ load: id => fs.existsSync(path.join(store, id + '.dpapi')) ? 'k' : null, has: id => fs.existsSync(path.join(store, id + '.dpapi')), save() {}, forget() {} });

test('migrates once with a backup; ids kept so remembered keys and same id+URL grants keep matching', t => {
  const dir = tmp(t), store = path.join(dir, 'keys'), legacy = path.join(dir, 'session', 'provider-routes.json');
  fs.mkdirSync(store); fs.mkdirSync(path.dirname(legacy));
  fs.writeFileSync(path.join(store, 'ninerouter.dpapi'), 'blob');
  fs.writeFileSync(legacy, JSON.stringify({ ninerouter: 'http://localhost:20127/v1', 'custom-loopback': 'http://127.0.0.1:4100/v1' }));
  const r = migrate(store, [legacy]);
  assert.equal(r.state, 'MIGRATED'); assert.ok(fs.existsSync(path.join(r.backup, 'ninerouter.dpapi')), 'store backed up first');
  assert.deepEqual(r.connections, [{ id: 'ninerouter', label: 'My router', baseUrl: 'http://localhost:20127/v1', keyRemembered: true }, { id: 'custom-loopback', label: 'Custom endpoint', baseUrl: 'http://127.0.0.1:4100/v1', keyRemembered: false }]);
  const grants = { view: () => ({ revision: 1, grants: [{ provider: 'ninerouter', baseUrl: 'http://localhost:20127/v1', model: '*', expiresAt: 9e15, effective: true }, { provider: 'custom-loopback', baseUrl: 'http://127.0.0.1:9/v1', model: '*', expiresAt: 9e15, effective: true }] }), authorization: () => null };
  const registry = createProviderRegistry({ keyStore: keys(store), routeFile: path.join(store, 'provider-connections.json'), modelGrants: grants });
  assert.deepEqual(registry.list().providers.map(p => [p.id, p.hasKey, p.grantStatus]), [['ninerouter', true, 'granted'], ['custom-loopback', false, 'needs-new-grant']]);
  assert.equal(migrate(store, [legacy]).state, 'ALREADY_V2', 'only once');
});
test('key-only migration and a clean machine', t => {
  const dir = tmp(t), a = path.join(dir, 'a'), b = path.join(dir, 'b');
  fs.mkdirSync(a); fs.mkdirSync(b); fs.writeFileSync(path.join(a, 'ninerouter.dpapi'), 'blob');
  assert.deepEqual(migrate(a, [], { backup: false }).connections.map(c => c.id), ['ninerouter']);
  assert.deepEqual(migrate(b, []), { state: 'NOTHING_TO_MIGRATE', connections: [] });
  assert.equal(fs.existsSync(path.join(b, 'provider-connections.json')), false);
});

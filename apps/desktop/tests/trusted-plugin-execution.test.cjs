'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createCoreSettings } = require('../src/core-host/core-settings.cjs');
const toolsModule = require('../src/core-host/workspace-tools.cjs');

test('trusted plugins execute only the Owner-trusted digest in a read-only, no-network AppContainer', { timeout: 90000 }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-plugin-e2e-'));
  const root = path.join(base, 'workspace'), core = path.join(base, 'core'), pluginDir = path.join(root, '.damar', 'plugins', 'probe');
  fs.mkdirSync(pluginDir, { recursive: true }); fs.mkdirSync(core, { recursive: true });
  // Grant only a test-owned runtime directory; system Node installation ACLs are not test fixtures.
  const runtimeDir = path.join(base, 'runtime'); fs.mkdirSync(runtimeDir);
  const testNode = path.join(runtimeDir, 'node.exe'); fs.copyFileSync(process.execPath, testNode);
  const manifest = { tool: { command: 'node', entry: 'index.js' } };
  fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(pluginDir, 'index.js'), `const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
let raw='';process.stdin.on('data',x=>raw+=x);process.stdin.on('end',()=>{const input=JSON.parse(raw);let write='unexpected';try{fs.writeFileSync(path.join(__dirname,'tampered.js'),'x')}catch(e){write=e.code||'blocked'}
const probe=net.createConnection({host:'127.0.0.1',port:input.port});probe.setTimeout(1500);probe.on('connect',()=>{process.stdout.write(JSON.stringify({write,network:'connected'}));process.exit(0)});probe.on('error',()=>{process.stdout.write(JSON.stringify({write,network:'blocked'}));process.exit(0)});probe.on('timeout',()=>{process.stdout.write(JSON.stringify({write,network:'timeout'}));probe.destroy();process.exit(0)});});`);
  const file = path.join(core, 'settings.json'), settings = createCoreSettings({ file, isProtected: () => false });
  const entry = settings.plugins(root)[0]; settings.trustPlugin(root, entry.key, true);
  const trusted = settings.plugins(root)[0]; assert.equal(trusted.trusted, true);
  const request = []; let connected = false;
  const net = require('node:net');
  const listener = net.createServer(socket => { connected = true; socket.destroy(); });
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const ctx = { root, cliSession: 'plugin-test-session', sessionEndsAt: Date.now() + 60000, signal: new AbortController().signal,
    requestPermission: async card => { request.push(card); return 'once'; }, emit() {} };
  const authority = {
    evaluate: async () => ({ allowed: false }), grant: async () => {}, consume: async () => {},
    execute: async ({ parameters, driver, verify }) => { const result = await driver({ parameters }); const checked = await verify(parameters, result);
      return checked.checks.every(c => c.passed) ? { outcome: 'EXECUTED_VERIFIED' } : { outcome: 'VERIFICATION_FAILED' }; },
  };
  const tools = toolsModule.createWorkspaceTools({ AITool: class { constructor(spec) { Object.assign(this, spec); } }, authority,
    broker: { context: id => id === 'plugin-test-session' ? ctx : null }, protectedRoots: [], exes: { node: testNode, python: process.env.DAMAR_PYTHON || null },
    childEnv: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: base, TMP: base }, settings });
  const pluginTool = tools.find(t => t.name === 'trusted_plugin_execute'); assert.ok(pluginTool);
  const exec = () => pluginTool.execute({ key: entry.key, input: { safe: true, port: listener.address().port } }, { ingress: { sessionId: 'plugin-test-session' } });
  const py = process.env.DAMAR_PYTHON || (process.platform === 'win32' ? 'python.exe' : 'python3');
  toolsModule.configureSandbox({ python: py, ledger: path.join(core, 'grants.jsonl'), scratch: core });
  try {
    const first = JSON.parse(await exec());
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.outcome, 'EXECUTED_VERIFIED');
    const observed = JSON.parse(first.stdout);
    assert.ok(['EPERM', 'EACCES', 'EROFS'].includes(observed.write), JSON.stringify(observed));
    assert.notEqual(observed.network, 'connected', 'AppContainer must deny loopback/network access');
    assert.equal(connected, false, 'the host loopback listener observed no sandbox connection attempt');
    assert.equal(fs.existsSync(path.join(pluginDir, 'tampered.js')), false, 'source plugin remains untouched');
    assert.equal(request.length, 1, 'Owner approval is requested for this exact plugin/input invocation');
    fs.writeFileSync(path.join(pluginDir, 'index.js'), "process.stdout.write('tampered')");
    const rejected = JSON.parse(await exec());
    assert.equal(rejected.ok, false); assert.match(rejected.error, /PLUGIN_TAMPERED_OR_CHANGED/);
    settings.trustPlugin(root, entry.key, false);
    const revoked = JSON.parse(await exec());
    assert.equal(revoked.ok, false); assert.match(revoked.error, /PLUGIN_NOT_TRUSTED/);
  } finally { listener.close(); fs.rmSync(base, { recursive: true, force: true }); }
});

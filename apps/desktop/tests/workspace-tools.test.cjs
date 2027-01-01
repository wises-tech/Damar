'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// Workspace tool boundaries (workspace-tools.cjs) on a real scratch folder: path confinement (.., absolute, junction),
// protected roots, the command allowlist, the diff builder, and the consequential-tool flow with a stub authority
// (deny writes nothing; once grants then consumes; a protected path never reaches the permission card).
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createWorkspaceTools, confine, isProtected, lineDiff, allowCommand } = require('../src/core-host/workspace-tools.cjs');
const scratch = () => fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ws-tools-');

test('confine keeps every path inside the workspace root, including through junctions', () => {
  const base = scratch(), root = path.join(base, 'ws'), outside = path.join(base, 'outside');
  fs.mkdirSync(root); fs.mkdirSync(outside); fs.writeFileSync(path.join(root, 'a.py'), 'x');
  assert.equal(confine(root, 'a.py'), path.join(root, 'a.py'));
  assert.equal(confine(root, 'new/b.py', { mustExist: false }), path.join(root, 'new', 'b.py'));
  assert.throws(() => confine(root, '../outside'), /OUTSIDE_WORKSPACE/);
  assert.throws(() => confine(root, outside), /OUTSIDE_WORKSPACE/);
  assert.throws(() => confine(root, 'C:\\Windows\\win.ini'), /OUTSIDE_WORKSPACE/);
  assert.throws(() => confine(root, ''), /PATH_INVALID/);
  assert.throws(() => confine(root, 'a\0b'), /PATH_INVALID/);
  assert.throws(() => confine(root, 'missing.py'), /NOT_FOUND/);
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
  assert.throws(() => confine(root, 'link/evil.py', { mustExist: false }), /OUTSIDE_WORKSPACE/);
});

test('protected roots, the Owner profile and system folders are always refused', () => {
  const roots = ['C:\\Workspace\\Damar', 'D:\\Damar\\R9_WORK\\candidate'];
  for (const p of ['C:\\Workspace\\Damar', 'c:\\workspace\\damar\\src\\x.js', 'D:\\Damar\\R9_WORK\\candidate\\a', 'C:\\Users\\u\\.damar\\vault', 'C:\\Windows\\System32', 'C:\\Program Files\\x'])
    assert.equal(isProtected(p, roots), true, p);
  for (const p of ['C:\\Workspace\\DamarOther', 'D:\\Damar\\R9_WORK\\r7r3-scratch\\ws', 'C:\\Users\\u\\projects\\app'])
    assert.equal(isProtected(p, roots), false, p);
});

test('only allowlisted commands run, and file arguments must stay inside the workspace', () => {
  const root = scratch(); fs.writeFileSync(path.join(root, 'app.py'), ''); fs.writeFileSync(path.join(root, 'app.js'), '');
  const exes = { python: 'C:\\py\\python.exe', node: 'C:\\node\\node.exe' };
  assert.deepEqual(allowCommand(root, 'python', ['-m', 'unittest'], exes), { exe: exes.python, args: ['-m', 'unittest'] });
  assert.equal(allowCommand(root, 'python', ['app.py'], exes).exe, exes.python);
  assert.equal(allowCommand(root, 'node', ['--check', 'app.js'], exes).exe, exes.node);
  assert.equal(allowCommand(root, 'node', ['--test'], exes).exe, exes.node);
  // Inline snippets are accepted only as sandbox input. Check validation and denial separately.
  for (const [cmd, args] of [['python', ['-c', 'print(1)']], ['node', ['-e', '1']]])
    assert.equal(allowCommand(root, cmd, args, exes).exe, exes[cmd]);
  for (const [cmd, args] of [['python', ['-c', '']], ['python', ['-m', 'pip', 'install', 'x']], ['python', ['../x.py']], ['node', ['-e', '']],
    ['node', ['--check', '../x.js']], ['powershell', ['-c', 'dir']], ['cmd', ['/c', 'dir']], ['python', ['app.py\nrm']], ['python', 'app.py']])
    assert.throws(() => allowCommand(root, cmd, args, exes), /COMMAND_NOT_ALLOWED|OUTSIDE_WORKSPACE|NOT_FOUND/, `${cmd} ${args}`);
  assert.throws(() => allowCommand(root, 'python', ['-m', 'unittest'], { node: exes.node }), /PYTHON_UNAVAILABLE/);
});

test('lineDiff reports exact added/removed lines with line numbers', () => {
  const d = lineDiff('a\nb\nc', 'a\nB\nc');
  assert.equal(d.added, 1); assert.equal(d.removed, 1);
  assert.deepEqual(d.hunks[0].lines.filter(l => l.t !== ' ').map(l => [l.t, l.n, l.text]), [['-', 2, 'b'], ['+', 2, 'B']]);
  assert.equal(lineDiff(null, 'x\ny').added, 2);
});

function harness(answer, settings = null, existingGrant = false) {
  const root = scratch(), calls = [];
  const authority = {
    granted: existingGrant,
    recordAudit: a => calls.push(['audit', a.tool, a.outcome]),
    evaluate: async () => ({ allowed: authority.granted }),
    grant: async g => { calls.push(['grant', g.op, g.mode]); authority.granted = true; },
    execute: async ({ driver, verify, parameters }) => { calls.push(['execute']); const r = await driver({ parameters }); const v = await verify(parameters, r); return { outcome: v.checks.every(c => c.passed) ? 'EXECUTED_VERIFIED' : 'UNVERIFIED' }; },
    consume: async () => { calls.push(['consume']); authority.granted = false; },
  };
  const events = [];
  const ctx = { root, sessionEndsAt: Date.now() + 1000, signal: new AbortController().signal, emit: e => events.push(e), requestPermission: async card => { calls.push(['card', card.tool]); return answer; } };
  class AITool { constructor(spec) { Object.assign(this, spec); } }
  // Writes go through the sandboxed writer (Job Object + AppContainer), configured like the Core host does; the bundled
  // Node is the one DAMAR runs agent processes with.
  const sandboxPython = String(process.env.PATH || '').split(path.delimiter).filter(d => d && !/WindowsApps/i.test(d)).map(d => path.join(d, 'python.exe')).find(f => fs.existsSync(f));
  require('../src/core-host/workspace-tools.cjs').configureSandbox({ python: sandboxPython, ledger: path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sandbox-ledger-')), 'sandbox-grants.jsonl') });
  const tools = createWorkspaceTools({ AITool, authority, broker: { context: () => ctx }, protectedRoots: [path.join(root, 'locked')], exes: { node: path.join(__dirname, '..', 'inherited-v53', 'node.exe') }, childEnv: {}, settings });
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  const exec = { ingress: { sessionId: 'cli-x' } };
  return { root, calls, events, byName, exec };
}

test('workspace_write: Deny writes nothing; Allow once executes and verifies the write', async () => {
  const d = harness('deny');
  const r1 = JSON.parse(await d.byName.workspace_write.execute({ path: 'a.py', content: 'print(1)\n' }, d.exec));
  assert.equal(r1.error, 'DENIED_BY_OWNER'); assert.equal(fs.existsSync(path.join(d.root, 'a.py')), false);
  assert.deepEqual(d.calls, [['card', 'workspace_write']]);
  const o = harness('once');
  const r2 = JSON.parse(await o.byName.workspace_write.execute({ path: 'a.py', content: 'print(1)\n' }, o.exec));
  assert.equal(r2.ok, true); assert.equal(fs.readFileSync(path.join(o.root, 'a.py'), 'utf8'), 'print(1)\n');
  assert.deepEqual(o.calls, [['card', 'workspace_write'], ['audit', 'workspace_write', 'EXECUTED_VERIFIED']]);
  assert.equal(o.events.find(e => e.type === 'diff').badge, 'CREATE');
});
test('read-only profile fences a previously granted write and extra roots require explicit authorization', async () => {
  const settings = { autonomy: () => 'read-only', rootFor: (root, abs) => abs.toLowerCase().startsWith(root.toLowerCase()) ? root : null };
  const h = harness('once', settings, true);
  const denied = JSON.parse(await h.byName.workspace_write.execute({ path: 'blocked.py', content: 'x' }, h.exec));
  assert.equal(denied.error, 'READ_ONLY_PROFILE'); assert.deepEqual(h.calls, []);
  const outside = JSON.parse(await h.byName.workspace_read.execute({ path: path.join(path.dirname(h.root), 'outside.txt') }, h.exec));
  assert.equal(outside.ok, false);
});

test('protected and escaping paths are refused before any permission card', async () => {
  const h = harness('once');
  fs.mkdirSync(path.join(h.root, 'locked'));
  for (const p of ['locked/x.py', '../x.py']) {
    const r = JSON.parse(await h.byName.workspace_write.execute({ path: p, content: 'x' }, h.exec));
    assert.equal(r.ok, false); assert.match(r.error, /PROTECTED_PATH|OUTSIDE_WORKSPACE/);
  }
  const run = JSON.parse(await h.byName.workspace_run.execute({ command: 'cmd', args: ['-e', 'require("fs").writeFileSync("pwn","")'] }, h.exec));
  assert.equal(run.ok, false); assert.match(run.error, /COMMAND_NOT_ALLOWED/);
  assert.deepEqual(h.calls, []);
});

test('tools refuse to run without an active turn', async () => {
  class AITool { constructor(spec) { Object.assign(this, spec); } }
  const tools = createWorkspaceTools({ AITool, authority: {}, broker: { context: () => null }, protectedRoots: [], exes: {}, childEnv: {} });
  for (const t of tools) assert.match(JSON.parse(await t.execute({ path: '.' }, { ingress: { sessionId: 'cli-y' } })).error, /NO_ACTIVE_TURN/);
});

test('a denied inline sandbox command never invokes the driver', async () => {
  const h = harness('deny');
  const result = JSON.parse(await h.byName.workspace_run.execute({ command: 'node', args: ['-e', 'console.log(1)'] }, h.exec));
  assert.equal(result.error, 'DENIED_BY_OWNER');
  assert.deepEqual(h.calls, [['card', 'workspace_run']]);
});

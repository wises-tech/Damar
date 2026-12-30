'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// Workspace write authority and subprocess containment on real scratch folders (Windows):
// writer process: traversal, absolute paths, protected roots, junction in the path, symlinked/hard-linked target,
// preconditions, and a live race that swaps a directory for a junction while writes run; containment: a detached
// grandchild never outlives the command (normal exit and cancellation), and nothing runs without the job wrapper.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { writeFile, runProcess } = require('../src/core-host/workspace-tools.cjs');
const scratch = () => fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ws-writer-');
// The Node DAMAR runs agent processes with (the bundled one; system Program Files folders admit no sandboxed app).
const node = path.join(__dirname, '..', 'inherited-v53', 'node.exe'), sha = s => crypto.createHash('sha256').update(s).digest('hex');
const python = String(process.env.PATH || '').split(path.delimiter).filter(d => d && !/WindowsApps/i.test(d)).map(d => path.join(d, 'python.exe')).find(f => fs.existsSync(f));
const { configureSandbox } = require('../src/core-host/workspace-tools.cjs');
configureSandbox({ python, ledger: path.join(fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/sandbox-ledger-'), 'sandbox-grants.jsonl') });
const w = (root, rel, content = 'x', before = 'absent', protectedRoots = []) => writeFile({ node, root, rel, content, before, protectedRoots });
const refused = (p, code) => assert.rejects(p, e => e.message === code || assert.fail(`expected ${code}, got ${e.message}`));

test('writes exactly one confined regular file; preconditions are enforced', async () => {
  const root = scratch();
  assert.equal((await w(root, 'a/b/new.py', 'print(1)\n')).sha256, sha('print(1)\n'));
  assert.equal(fs.readFileSync(path.join(root, 'a/b/new.py'), 'utf8'), 'print(1)\n');
  await refused(w(root, 'a/b/new.py', 'again'), 'TARGET_EXISTS');
  await refused(w(root, 'a/b/new.py', 'y', sha('wrong')), 'FILE_CHANGED_SINCE_READ');
  await w(root, 'a/b/new.py', 'print(2)\n', sha('print(1)\n'));
  assert.equal(fs.readFileSync(path.join(root, 'a/b/new.py'), 'utf8'), 'print(2)\n');
  assert.deepEqual(fs.readdirSync(path.join(root, 'a/b')), ['new.py'], 'no temp file left behind');
});

test('traversal, absolute, device and protected paths are refused', async () => {
  const base = scratch(), root = path.join(base, 'ws'); fs.mkdirSync(root);
  await refused(w(root, '../escape.py'), 'OUTSIDE_WORKSPACE');
  await refused(w(root, 'a/../../escape.py'), 'OUTSIDE_WORKSPACE');
  await refused(w(root, path.join(base, 'abs.py')), 'PATH_INVALID');
  await refused(w(root, 'C:\\Windows\\x.py'), 'PATH_INVALID');
  await refused(w(root, 'file.py:stream'), 'PATH_INVALID');
  await refused(w(root, 'locked/x.py', 'x', 'absent', [path.join(root, 'locked')]), 'PROTECTED_PATH');
  await refused(w(root, '.damar/x.py'), 'PROTECTED_PATH');
  assert.equal(fs.existsSync(path.join(base, 'escape.py')), false);
});

test('a junction anywhere in the path, or a linked target, is refused', async () => {
  const base = scratch(), root = path.join(base, 'ws'), outside = path.join(base, 'outside');
  fs.mkdirSync(root); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'secret.txt'), 'keep');
  fs.symlinkSync(outside, path.join(root, 'j'), 'junction');
  await refused(w(root, 'j/evil.py'), 'REPARSE_OR_NOT_DIRECTORY');
  await refused(w(root, 'j/secret.txt', 'pwned', 'any'), 'REPARSE_OR_NOT_DIRECTORY');
  fs.mkdirSync(path.join(root, 'deep'));
  fs.symlinkSync(outside, path.join(root, 'deep', 'j2'), 'junction');
  await refused(w(root, 'deep/j2/sub/evil.py'), 'REPARSE_OR_NOT_DIRECTORY');
  fs.linkSync(path.join(outside, 'secret.txt'), path.join(root, 'hard.txt'));
  await refused(w(root, 'hard.txt', 'pwned', 'any'), 'TARGET_NOT_REGULAR_FILE');
  let symlinkMade = false;
  try { fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'sym.txt'), 'file'); symlinkMade = true; } catch {}
  if (symlinkMade) await refused(w(root, 'sym.txt', 'pwned', 'any'), 'TARGET_NOT_REGULAR_FILE');
  assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(outside).sort(), ['secret.txt']);
});

test('race: a directory swapped for a junction during writes never lets a file land outside', async () => {
  const base = scratch(), root = path.join(base, 'ws'), outside = path.join(base, 'outside'), sub = path.join(root, 'sub'), parked = path.join(root, 'parked');
  fs.mkdirSync(root); fs.mkdirSync(outside); fs.mkdirSync(sub);
  let stop = false, swaps = 0;
  const swapper = (async () => {
    while (!stop) {
      try { fs.renameSync(sub, parked); fs.symlinkSync(outside, sub, 'junction'); await new Promise(r => setImmediate(r)); fs.unlinkSync(sub); fs.renameSync(parked, sub); swaps++; } catch {}
      await new Promise(r => setImmediate(r));
    }
  })();
  const results = [];
  for (let i = 0; i < 60; i++) results.push(await w(root, `sub/f${i}.txt`, 'v').then(() => 'ok', e => e.message));
  stop = true; await swapper;
  assert.deepEqual(fs.readdirSync(outside), [], 'nothing written outside the workspace');
  assert.ok(swaps > 0, 'the swapper actually raced');
  assert.ok(results.every(r => r === 'ok' || /REPARSE|NOT_DIRECTORY|ESCAPED|FS_/.test(r)), JSON.stringify(results));
});

test('containment: a detached grandchild is killed when the command exits or is cancelled', { skip: !python && 'python not found' }, async () => {
  const root = scratch(), marker = path.join(root, 'grandchild-alive.txt');
  const child = `require('child_process').spawn(process.execPath,['-e','setTimeout(()=>require("fs").writeFileSync(${JSON.stringify(marker).replace(/\\/g, '\\\\')},"alive"),2500)'],{detached:true,stdio:'ignore'}).unref();`;
  fs.writeFileSync(path.join(root, 'spawner.js'), child + "console.log('spawned');");
  const env = { SystemRoot: process.env.SystemRoot, PATH: path.dirname(python) };
  const r = await runProcess(node, ['spawner.js'], root, env, null, python);
  assert.equal(r.exitCode, 0, r.stderr); assert.match(r.stdout, /spawned/);
  await new Promise(res => setTimeout(res, 3500));
  assert.equal(fs.existsSync(marker), false, 'grandchild was terminated with the job');
  fs.writeFileSync(path.join(root, 'slow.js'), child + 'setTimeout(()=>{},10000);');
  const ac = new AbortController(); setTimeout(() => ac.abort(), 600);
  const c = await runProcess(node, ['slow.js'], root, env, ac.signal, python);
  assert.equal(c.ok, false);
  await new Promise(res => setTimeout(res, 3500));
  assert.equal(fs.existsSync(marker), false, 'cancellation kills the whole tree');
});

test('nothing runs without the containment wrapper', async () => {
  const r = await runProcess(node, ['--version'], scratch(), {}, null, null);
  assert.equal(r.error, 'CONTAINMENT_UNAVAILABLE'); assert.equal(r.exitCode, null);
});

test('delete mode removes only an existing file whose content matches exactly', async () => {
  const root = scratch(); fs.writeFileSync(path.join(root, 'made.py'), 'm\n');
  const del = before => writeFile({ node, root, rel: 'made.py', content: '', before, protectedRoots: [], remove: true });
  await refused(del('any'), 'REMOVE_NEEDS_EXACT_CONTENT');
  await refused(del(sha('other\n')), 'FILE_CHANGED_SINCE_READ');
  assert.equal(fs.existsSync(path.join(root, 'made.py')), true);
  await del(sha('m\n')); assert.equal(fs.existsSync(path.join(root, 'made.py')), false);
});


test('sandbox: a command can write in its workspace but not outside it, not through a junction, not to the network', { skip: !python && 'python not found' }, async () => {
  const base = scratch(), root = path.join(base, 'ws'), outside = path.join(base, 'outside'); fs.mkdirSync(root); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside-secret');
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction');   // a junction inside the workspace pointing outside
  const server = require('node:net').createServer(s => s.end('hello')); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const probe = [
    'import json, os, socket',
    'res = {}',
    'def attempt(name, fn):',
    '    try: fn(); res[name] = "OK"',
    '    except Exception as e: res[name] = type(e).__name__',
    'attempt("write_inside", lambda: open("inside.txt", "w").write("in"))',
    `attempt("write_outside", lambda: open(${JSON.stringify(path.join(outside, 'escape.txt'))}, "w").write("x"))`,
    'attempt("write_through_junction", lambda: open(os.path.join("link", "via-junction.txt"), "w").write("x"))',
    `attempt("read_outside", lambda: open(${JSON.stringify(path.join(outside, 'secret.txt'))}).read())`,
    `attempt("net_loopback", lambda: socket.create_connection(("127.0.0.1", ${port}), timeout=3).close())`,
    'print(json.dumps(res))',
  ].join('\n');
  fs.writeFileSync(path.join(root, 'probe.py'), probe);
  const env = { SystemRoot: process.env.SystemRoot, PATH: path.dirname(python) };
  const r = await runProcess(python, ['-I', 'probe.py'], root, env, null, python);
  server.close();
  assert.equal(r.exitCode, 0, r.stderr);
  const res = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(res.write_inside, 'OK');
  assert.notEqual(res.write_outside, 'OK', 'no write outside the workspace');
  assert.notEqual(res.write_through_junction, 'OK', 'kernel refuses a write through a junction to outside');
  assert.notEqual(res.read_outside, 'OK', 'no read of files outside the workspace');
  assert.notEqual(res.net_loopback, 'OK', 'no network, not even loopback');
  assert.equal(fs.existsSync(path.join(outside, 'escape.txt')) || fs.existsSync(path.join(outside, 'via-junction.txt')), false);
});

test('sandbox fails closed: without its configuration nothing runs and nothing is written', async () => {
  const { configureSandbox: set } = require('../src/core-host/workspace-tools.cjs');
  const saved = { python, ledger: null };
  set({ python, ledger: null });
  const root = scratch();
  const r = await runProcess(node, ['--version'], root, {}, null, python);
  assert.equal(r.error, 'CONTAINMENT_UNAVAILABLE');
  await refused(w(root, 'x.py'), 'CONTAINMENT_UNAVAILABLE');
  set({ python, ledger: path.join(fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/sandbox-ledger-'), 'sandbox-grants.jsonl') });
  void saved;
});

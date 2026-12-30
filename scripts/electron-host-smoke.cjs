'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ELECTRON = process.env.DAMAR_ELECTRON || 'C:\\Workspace\\uix-w5-visual-prototype\\node_modules\\electron\\dist\\electron.exe';
const APP = path.resolve(__dirname, '../ui-prototypes/w5');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function devtools(port, child) {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`Electron exited before DevTools became ready (${child.exitCode}).`);
    try { return await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()); } catch {}
    await wait(100);
  }
  throw new Error('Timed out waiting for the Electron WebContents DevTools endpoint.');
}

async function main() {
  assert.equal(fs.existsSync(ELECTRON), true, `Electron executable missing: ${ELECTRON}`);
  const runtime = await fetch('http://127.0.0.1:2906/__r9r2/runtime-status').then(r => r.json());
  assert.equal(runtime.runId, 'DAMAR_R9R3_CANONICAL_INTEGRATION_20261111');
  assert.equal(runtime.simulated, true);
  assert.equal(runtime.authorityRelevance, 'none');
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-electron-smoke-'));
  const env = { ...process.env, DAMAR_UI_OFFLINE_PREVIEW: '1', DAMAR_UI_RUNTIME_URL: 'http://127.0.0.1:2906',
    DAMAR_OFFLINE_PREVIEW_URL: 'http://127.0.0.1:2906/__offline-cli/v1', DAMAR_R9R2_PORT: '2906',
    DAMAR_TOKEN: '', DAMAR_API_KEY: '', NINEROUTER_API_KEY: '' };
  const child = spawn(ELECTRON, [APP, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`],
    { env, stdio: 'ignore', windowsHide: true });
  let ws;
  try {
    const targets = await devtools(port, child);
    const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    assert.ok(page, 'Electron creates a page target');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    const pending = new Map(); let nextId = 0;
    ws.addEventListener('message', event => {
      const m = JSON.parse(event.data);
      if (m.id && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    });
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
    });
    await command('Runtime.enable');
    const evaluate = async expression => {
      for (let attempt = 0; attempt < 12; attempt++) {
        try {
          const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
          return result.result?.value;
        } catch (error) {
          if (!/execution context was destroyed|cannot find context/i.test(error.message) || attempt === 11) {
            console.error(`Electron CDP eval failed (${expression}): ${error.message}`);
            throw error;
          }
          await wait(100);
        }
      }
    };
    for (let i = 0; i < 100; i++) {
      if (await evaluate("location.pathname === '/s/idle_presence'").catch(() => false)) break;
      await wait(100);
    }
    assert.equal(await evaluate('location.hostname'), '127.0.0.1');
    assert.equal(await evaluate('location.port'), '2906');
    assert.equal(await evaluate("typeof window.__DAMAR_ISLAND__.getState"), 'function');
    assert.equal(await evaluate("typeof window.damarDesktop.setIgnoreMouse"), 'function');
    assert.equal(await evaluate("typeof window.damarDesktop.navigateSurface"), 'function');
    await evaluate('window.damarDesktop.setIgnoreMouse(true)');
    await wait(100);
    await evaluate('window.damarDesktop.setIgnoreMouse(false)');
    await evaluate("window.damarDesktop.navigateSurface('dashboard'); 'NAVIGATING'");
    await wait(500);
    assert.equal(await evaluate('location.pathname'), '/cc2', 'Electron IPC navigation reaches the approved Dashboard');
    await evaluate("window.damarDesktop.navigateSurface('presence'); 'NAVIGATING'");
    await wait(700);
    assert.equal(await evaluate('location.pathname'), '/s/idle_presence', 'Electron IPC returns to original Idle Presence');
    assert.equal(await evaluate('location.port'), '2906');
    console.log('PASS: Electron host launched; preload bridge, click-through IPC, and Dashboard ↔ Idle Presence navigation work on 127.0.0.1:2906.');
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    if (child.pid) {
      await new Promise(resolve => {
        const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true });
        killer.once('exit', resolve); killer.once('error', resolve);
      });
    }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });

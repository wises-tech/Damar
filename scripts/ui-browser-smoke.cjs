'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const EDGE = process.env.DAMAR_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = 'http://127.0.0.1:2906';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitForDevTools(port, child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error(`Edge exited before DevTools was ready (${child.exitCode}).`);
    try { return await fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.json()); } catch {}
    await delay(100);
  }
  throw new Error('Timed out waiting for Edge DevTools.');
}

async function main() {
  assert.equal(fs.existsSync(EDGE), true, `Edge executable missing: ${EDGE}`);
  const runtime = await fetch(`${BASE}/__r9r2/runtime-status`).then(r => r.json());
  assert.equal(runtime.runId, 'DAMAR_R9R3_CANONICAL_INTEGRATION_20261111');
  assert.equal(runtime.simulated, true);
  assert.equal(runtime.authorityRelevance, 'none');
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-ui-edge-'));
  const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let ws;
  try {
    await waitForDevTools(port, child);
    const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then(r => r.json());
    ws = new WebSocket(target.webSocketDebuggerUrl);
    const pending = new Map(); let nextId = 0;
    const exceptions = [];
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
      if (message.id && pending.has(message.id)) {
        const { resolve, reject } = pending.get(message.id); pending.delete(message.id);
        message.error ? reject(new Error(message.error.message)) : resolve(message.result);
      }
    });
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
    });
    await command('Page.enable'); await command('Runtime.enable');
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
      return result.result?.value;
    };
    const navigate = async route => { await command('Page.navigate', { url: `${BASE}${route}` }); await delay(600); };

    await navigate('/cc2?r9r2-demo=1');
    assert.match(await evaluate('document.title'), /DAMAR.*Control Center/);
    assert.equal(await evaluate("typeof window.__DAMAR_APP__.navigateTo"), 'function');
    await evaluate("document.getElementById('openIdlePresenceSidebarBtn').click()");
    await delay(400);
    assert.equal(await evaluate('location.pathname'), '/s/idle_presence');
    assert.equal(await evaluate("typeof window.__DAMAR_ISLAND__.getState"), 'function');
    assert.equal(await evaluate("typeof window.enterStandbyMiniOrb"), 'function');
    for (let i = 0; i < 80 && await evaluate("document.body.dataset.startupState !== 'DASHBOARD'"); i++) await delay(100);
    assert.equal(await evaluate('document.body.dataset.startupState'), 'DASHBOARD',
      'the original Idle Presence ignition and dashboard reveal lifecycle completes');

    await evaluate('window.enterStandbyMiniOrb()');
    await delay(100);
    assert.equal(await evaluate("document.body.classList.contains('siri-dock-active')"), true,
      'the original Idle Presence prototype entered its standby Orb mode');
    // FSM mulai di orb: island tersembunyi, orb standby satu-satunya yang tampil.
    assert.equal(await evaluate('window.__DAMAR_ISLAND__.getState()'), 'orb', 'standby starts in orb state');
    assert.equal(await evaluate("getComputedStyle(document.getElementById('damarIsland')).opacity"), '0',
      'no notch while the standby orb is active');
    const orb = await evaluate("(() => { const r=document.getElementById('siriOrbDock').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()");
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: orb.x, y: orb.y });
    for (const clickCount of [1, 2]) {
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: orb.x, y: orb.y, button: 'left', clickCount });
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: orb.x, y: orb.y, button: 'left', clickCount });
    }
    await delay(60);
    assert.equal(await evaluate('window.__DAMAR_ISLAND__.getState()'), 'morph',
      'orb double click begins the orb -> notch morph transition');
    await delay(800);
    assert.equal(await evaluate('window.__DAMAR_ISLAND__.getState()'), 'compact', 'morph lands on compact notch');
    // Owner invariant: notch aktif => orb standby hilang (morph-out), tidak pernah bersamaan.
    assert.equal(await evaluate('document.body.dataset.islandNotch'), 'compact',
      'notch-active marker is set on the body');
    assert.equal(await evaluate('Number(getComputedStyle(document.getElementById("siriOrbDock")).opacity) < 0.05'), true,
      'standby orb morphs out once the notch is active');
    assert.equal(await evaluate('document.body.dataset.islandNotchViolation === undefined'), true,
      'no state shows the orb and the notch together');
    // Notch flush-to-top: tepi atas island menyentuh y=0, tanpa gap.
    assert.equal(await evaluate('document.getElementById("damarIsland").getBoundingClientRect().top'), 0,
      'compact notch is flush to the top edge (iPhone 12 Pro Max style, no floating gap)');

    const island = await evaluate("(() => { const r=document.getElementById('damarIsland').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()");
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: island.x, y: island.y });
    await delay(100);
    assert.equal(await evaluate('window.__DAMAR_ISLAND__.getState()'), 'expanded', 'pointer entry expands Island');
    assert.equal(await evaluate('document.body.dataset.islandNotch'), 'expanded',
      'expanded notch keeps the orb hidden');
    assert.equal(await evaluate('document.getElementById("damarIsland").getBoundingClientRect().top'), 0,
      'expanded notch stays flush to the top edge');
    // Mouse-only: pointer keluar -> compact (mouseleave), lalu hit-test jarak -> hidden.
    // Satu move keluar dari expanded menghasilkan compact dulu, baru hidden.
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 240 });
    await delay(30);
    const afterExit = await evaluate('window.__DAMAR_ISLAND__.getState()');
    assert.ok(afterExit === 'compact' || afterExit === 'hidden',
      `pointer exit collapses the expanded notch (got ${afterExit})`);
    await delay(400);
    assert.equal(await evaluate('window.__DAMAR_ISLAND__.getState()'), 'hidden', 'pointer exit ends hidden');
    assert.equal(await evaluate('document.body.dataset.islandNotch === undefined'), true,
      'hide clears the notch-active marker');
    // Owner rule: setelah notch phase, hidden TIDAK bangkit ke orb kecil lagi (mouse-only, no timers).
    await delay(600);
    assert.equal(await evaluate('window.__DAMAR_ISLAND__.getState()'), 'hidden',
      'stays hidden; no regression to the standby orb after the notch phase');
    assert.equal(await evaluate("document.body.classList.contains('siri-dock-active')"), true,
      'standby mode itself remains as the Owner left it');
    // Interval settings sudah dihapus: tidak ada input data-setting di island.
    assert.equal(await evaluate('document.querySelectorAll("#damarIsland [data-setting]").length'), 0,
      'no inactivity interval settings remain (mouse-only lifecycle)');
    // Owner: hover ke area notch saat hidden -> notch muncul lagi (bukan orb).
    const hoverPoint = await evaluate("(() => { return { x: innerWidth / 2, y: 6 }; })()");
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverPoint.x, y: hoverPoint.y });
    await delay(200);
    const hovered = await evaluate('window.__DAMAR_ISLAND__.getState()');
    assert.ok(hovered === 'compact' || hovered === 'expanded',
      `hover reveal brings the notch back (got ${hovered}, not orb)`);
    assert.notEqual(hovered, 'orb', 'hover reveal never resurrects the standby orb');

    await evaluate('window.__DAMAR_ISLAND__.reveal()');
    await evaluate('window.__DAMAR_ISLAND__.fsm.pointerEntered()');
    await evaluate("document.querySelector('#damarIsland [data-action=dashboard]').click()");
    await delay(500);
    assert.equal(await evaluate('location.pathname'), '/cc2', 'Island return navigation reaches the sole CC2 Dashboard');
    assert.match(await evaluate('document.title'), /DAMAR.*Control Center/);

    await command('Page.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await navigate('/mobile?r9r2-demo=1');
    assert.match(await evaluate('document.title'), /DAMAR MOBILE/);
    assert.equal(await evaluate('window.__DAMAR_MOBILE_PREVIEW__.actionsEnabled'), false,
      'mobile preview consequential/device actions remain disabled');
    assert.equal(await evaluate('window.__DAMAR_MOBILE_PREVIEW__.cameraAllowed'), false,
      'camera permission is not requested by the preview');
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true,
      'original Mobile prototype fits the 390px viewport without horizontal overflow');
    await evaluate('window.toggleEdithCamera()');
    assert.match(await evaluate("document.getElementById('mobileRespText').textContent"), /Camera unavailable/);
    await evaluate("window.decideMobileApproval('APPROVED')");
    assert.match(await evaluate("document.getElementById('mobileRespText').textContent"), /Approval denied/);
    await evaluate('window.handoffToPcWorkstation()');
    await delay(400);
    assert.equal(await evaluate('location.pathname'), '/cc2', 'Mobile handoff navigates to the sole CC2 Dashboard');
    assert.deepEqual(exceptions, [], 'browser reports no uncaught JavaScript exceptions');
    console.log('PASS: Dashboard ↔ Idle Presence, standby Orb → compact/expanded/auto-hidden Island, Mobile responsive/status/blocked-actions/handoff; no browser exceptions.');
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    child.kill();
    await delay(150);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });

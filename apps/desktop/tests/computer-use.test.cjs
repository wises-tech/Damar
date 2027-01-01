'use strict';
// End-to-end test for the Core-owned Computer-Use broker: REAL desktop input against an
// isolated WinForms fixture whose actions are verified through a ground-truth state file,
// and REAL browser automation against two local-only HTTP servers. Mirrors
// tests/trusted-plugin-execution.test.cjs: stub AITool, authority bridge and turn context,
// with a requestPermission recorder. The emergency stop is sticky for the process, so the
// stop phase deliberately runs LAST inside this single test.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execSync } = require('node:child_process');
const http = require('node:http');
const cu = require('../src/core-host/computer-use.cjs');

let PY = null;
try { PY = execSync('python -c "import sys;print(sys.executable)"', { encoding: 'utf8' }).trim(); } catch {}
const BROWSER = cu.browserAvailable();

test('Computer-Use: real desktop + browser control behind Owner authorization, serialization and emergency stop',
  { timeout: 300000, skip: process.platform !== 'win32' || !PY ? 'needs Windows + python' : false }, async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-cu-e2e-'));
    const scratch = path.join(base, 'cu'); fs.mkdirSync(scratch, { recursive: true });
    const events = { permissions: [], answer: 'once', browserOps: [] };
    const ctx = { root: base, cliSession: 'cu-test', sessionEndsAt: Date.now() + 900000, signal: new AbortController().signal,
      requestPermission: async card => { events.permissions.push(card); return events.answer; }, emit() {} };
    const authority = {
      evaluate: async () => ({ allowed: false }), grant: async () => {}, consume: async () => {},
      execute: async ({ driver, verify }) => { const result = await driver({}); const checked = await verify(result);
        return checked.checks.every(c => c.passed) ? { outcome: 'EXECUTED_VERIFIED', checks: checked.checks }
          : { outcome: 'VERIFICATION_FAILED', checks: checked.checks }; },
    };
    const AITool = class { constructor(spec) { Object.assign(this, spec); } };
    cu.configureComputerUse({ python: PY, scratch });
    assert.equal(cu.state.python, PY, 'broker configured with an absolute python path');
    const tools = cu.createComputerUseTools({ AITool, authority, broker: { context: id => id === 'cu-test' ? ctx : null }, visionCapable: () => false });
    const observeTool = tools.find(t => t.name === 'computer_use_observe');
    const actTool = tools.find(t => t.name === 'computer_use_act');
    const stopTool = tools.find(t => t.name === 'computer_use_stop');
    const webTool = tools.find(t => t.name === 'computer_use_browser');
    assert.ok(observeTool && actTool && stopTool && webTool);
    const run = (tool, args) => tool.execute(args, { ingress: { sessionId: 'cu-test' } });
    const settle = ms => new Promise(r => setTimeout(r, ms));

    // Poll the fixture's ground-truth state file until `expect` holds (or time out and return the last read).
    const readStateUntil = async (fixture, expect, timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs; let last = null;
      for (;;) {
        try { last = JSON.parse(fs.readFileSync(fixture.stateFile, 'utf8')); if (expect(last)) return last; } catch {}
        if (Date.now() > deadline) return last;
        await settle(120);
      }
    };

    const startFixture = async suffix => {
      const title = 'DAMAR-CU-FIXTURE-' + suffix;
      const stateFile = path.join(base, 'state-' + suffix + '.json');
      fs.writeFileSync(stateFile, JSON.stringify({}));
      const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(__dirname, 'fixtures', 'cu-app.ps1'), '-StateFile', stateFile, '-Title', title], { stdio: 'ignore' });
      const deadline = Date.now() + 20000;
      for (;;) {
        try { const s = JSON.parse(fs.readFileSync(stateFile, 'utf8')); if (s.controls?.bPress) return { child, title, stateFile }; } catch {}
        if (Date.now() > deadline) { child.kill(); throw Error('FIXTURE_NOT_READY'); }
        await settle(200);
      }
    };

    // Direct helper invocation (same spawn contract as the broker) for helper-level checks.
    const runHelperDirect = command => new Promise((resolve, reject) => {
      let out = '';
      const child = spawn(PY, ['-I', path.join(__dirname, '..', 'src', 'core-host', 'desktop-broker.py')],
        { cwd: scratch, env: { SystemRoot: process.env.SystemRoot, TEMP: scratch, TMP: scratch }, stdio: ['pipe', 'pipe', 'pipe'] });
      child.stdout.on('data', d => { out += d; });
      child.on('error', reject);
      child.on('close', () => { const line = out.split('\n').reverse().find(l => l.trim().startsWith('{'));
        try { resolve(line ? JSON.parse(line) : null); } catch (e) { reject(e); } });
      child.stdin.end(JSON.stringify(command) + '\n');
    });

    const httpServer = handler => new Promise(resolve => {
      const server = http.createServer(handler);
      server.listen(0, '127.0.0.1', () => resolve(server));
    });

    let fixtureA = null, fixtureB = null, serverA = null, serverB = null;
    try {
      // ---- Phase B: observe — Owner denial first, then capture with truthful vision report ----
      fixtureA = await startFixture('A');
      events.answer = 'deny';
      const denied = JSON.parse(await run(observeTool, { target: 'window', title: fixtureA.title }));
      assert.equal(denied.ok, false);
      assert.equal(denied.error, 'DENIED_BY_OWNER');
      assert.equal(fs.existsSync(path.join(scratch, 'cu-captures')), false, 'denied observe touches nothing on disk');
      assert.equal(events.permissions.length, 1, 'exactly one permission card was shown');
      assert.equal(events.permissions[0].tool, 'computer_use_observe');
      events.answer = 'once';

      const obs = JSON.parse(await run(observeTool, { target: 'window', title: fixtureA.title }));
      assert.equal(obs.ok, true, JSON.stringify(obs).slice(0, 300));
      assert.equal(obs.outcome, 'EXECUTED_VERIFIED');
      assert.ok(obs.windows.some(w => w.title === fixtureA.title), 'fixture visible in the window list');
       assert.ok(obs.capture && obs.capture.path.startsWith(scratch), 'capture stays inside the private scratch directory');
       assert.equal(fs.readFileSync(obs.capture.path).subarray(0, 4).toString('latin1'), '\x89PNG', 'capture is a real PNG on disk');
       const pixelText = execSync(`powershell.exe -NoProfile -Command "Add-Type -AssemblyName System.Drawing; $b=[System.Drawing.Bitmap]::new('${obs.capture.path.replace(/'/g, "''")}'); $c=$b.GetPixel(10,100); $b.Dispose(); Write-Output ($c.R.ToString()+','+$c.G.ToString()+','+$c.B.ToString())"`, { encoding: 'utf8' }).trim();
       const [pr, pg, pb] = pixelText.split(',').map(Number);
       assert.ok(pr > 180 && pg > 180 && pb > 180, `captured RGB channels preserve a white fixture pixel (${pixelText})`);
       assert.equal(obs.analysis.grid, '48x27', 'analysis is the bounded 48x27 summary');
      assert.equal(typeof obs.analysis.mean, 'number', 'analysis keeps the mean luminance');
      assert.equal('ink' in obs.analysis, false, 'the raw luminance grid stays inside Core');
      assert.equal(obs.visionAvailable, false, 'offline providers cannot accept images and the report says so');
       assert.match(obs.visionNote, /not verified/);
      assert.equal('pixelBuffer' in obs, false, 'no raw pixels ever leave the helper');
      const card = events.permissions.at(-1);
      assert.equal(card.tool, 'computer_use_observe');
      assert.match(card.run, new RegExp(fixtureA.title.slice(0, 20)), 'the card names the exact target window');

      const visionTools = cu.createComputerUseTools({ AITool, authority, broker: { context: () => ctx }, visionCapable: () => true });
      const visionTrue = JSON.parse(await visionTools.find(t => t.name === 'computer_use_observe')
        .execute({ target: 'screen', capture: false }, { ingress: { sessionId: 'cu-test' } }));
      assert.equal(visionTrue.ok, true);
      assert.equal(visionTrue.visionAvailable, true, 'a provider that declares image input is reported truthfully');

      // ---- Phase C: act click against ground truth ----
      const button = fixtureState => { const b = fixtureState.controls.bPress; return [b.x + Math.floor(b.w / 2), b.y + Math.floor(b.h / 2)]; };
      let state0 = await readStateUntil(fixtureA, s => s.pressed !== undefined);
      const [bx, by] = button(state0);
      const clicked = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'click', x: bx, y: by }));
      assert.equal(clicked.ok, true, JSON.stringify(clicked).slice(0, 300));
       assert.equal(clicked.outcome, 'EXECUTED_VERIFIED', JSON.stringify({ result: clicked, groundTruth: await readStateUntil(fixtureA, s => s.pressed >= 1, 1000) }));
      assert.ok(Math.abs(clicked.cursor[0] - bx) <= 1 && Math.abs(clicked.cursor[1] - by) <= 1, 'cursor ended at the requested point');
      assert.ok(clicked.region && clicked.region.changedCells > 0, 'the observation registered the visual change');
      const state1 = await readStateUntil(fixtureA, s => s.pressed >= 1);
      assert.equal(state1.pressed, 1, 'the fixture registered exactly one press from the dispatched click');
      const actCard = events.permissions.filter(c => c.tool === 'computer_use_act').at(-1);
      assert.match(actCard.run, new RegExp(fixtureA.title.slice(0, 20)), 'the act card discloses the exact target window');

      // ---- Phase C2: move — ABSOLUTE-flagged coordinates are really consumed by positioning ops ----
      const label = state1.controls.lState;
      const [mx, my] = [label.x + Math.floor(label.w / 2), label.y + Math.floor(label.h / 2)];
      const moved = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'move', x: mx, y: my }));
      assert.equal(moved.ok, true, JSON.stringify(moved).slice(0, 300));
      assert.equal(moved.outcome, 'EXECUTED_VERIFIED', JSON.stringify(moved.checks ?? []));
      assert.ok(Math.abs(moved.cursor[0] - mx) <= 1 && Math.abs(moved.cursor[1] - my) <= 1, 'the cursor ended exactly at the requested point');

      // ---- Phase C3: one brokered down/move/up drag stays inside the exact target ----
      const panel = state1.controls.dragSurface;
      const [sx, sy, ex, ey] = [panel.x + 20, panel.y + 20, panel.x + 120, panel.y + 50];
      const dragged = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'drag', x: sx, y: sy, endX: ex, endY: ey }));
      assert.equal(dragged.ok, true, JSON.stringify(dragged).slice(0, 300));
      assert.equal(dragged.outcome, 'EXECUTED_VERIFIED', JSON.stringify(dragged.checks ?? []));
      assert.ok(Math.abs(dragged.cursor[0] - ex) <= 1 && Math.abs(dragged.cursor[1] - ey) <= 1, 'drag ends at the model-selected endpoint');
      assert.ok(dragged.region && dragged.region.changedCells > 0, 'the fixture observed the drag result');
      const stateDrag = await readStateUntil(fixtureA, s => !!s.drag);
      assert.ok(Math.abs(stateDrag.drag.start.x - sx) <= 2 && Math.abs(stateDrag.drag.start.y - sy) <= 2, 'fixture received the requested drag start');
      assert.ok(Math.abs(stateDrag.drag.end.x - ex) <= 2 && Math.abs(stateDrag.drag.end.y - ey) <= 2, 'fixture received the requested drag end');
      assert.ok(stateDrag.drag.moves >= 2, 'drag sent intermediate move events while the button was down');

      // ---- Phase C4: bounded freehand path plus target-scoped horizontal scrolling ----
      const pathPoints = [[sx + 10, sy + 8], [sx + 45, sy + 25], [sx + 80, sy + 12], [sx + 110, sy + 38]];
      const pathResult = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'path', points: pathPoints, durationMs: 80 }));
      assert.equal(pathResult.ok, true, JSON.stringify(pathResult).slice(0, 300));
      assert.equal(pathResult.outcome, 'EXECUTED_VERIFIED', JSON.stringify(pathResult.checks ?? []));
      assert.ok(Math.abs(pathResult.cursor[0] - pathPoints.at(-1)[0]) <= 1 && Math.abs(pathResult.cursor[1] - pathPoints.at(-1)[1]) <= 1, 'freehand path ends at its final observed point');
      const statePath = await readStateUntil(fixtureA, s => s.dragCount >= 2);
      assert.equal(statePath.dragCount, 2);
      assert.ok(statePath.drag.moves >= 3, 'path dispatches several intermediate mouse moves while pressed');

      const horizontal = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'wheel', x: mx, y: my, wheel: 1, horizontal: true }));
      assert.equal(horizontal.ok, true, JSON.stringify(horizontal).slice(0, 300));
      assert.equal(horizontal.outcome, 'EXECUTED_VERIFIED', JSON.stringify(horizontal.checks ?? []));

      // ---- Phase C5: cooperative cancellation releases a held mouse button ----
      const cancelController = new AbortController();
      ctx.signal = cancelController.signal;
      const beforeCancel = statePath.dragCount;
      const pendingPath = run(actTool, { title: fixtureA.title, action: 'path', durationMs: 5000,
        points: [[sx + 10, sy + 8], [sx + 60, sy + 50], [sx + 110, sy + 8]] });
      await settle(1500);
      cancelController.abort();
      const cancelledPath = JSON.parse(await pendingPath);
      ctx.signal = new AbortController().signal;
      assert.equal(cancelledPath.ok, false, 'cancelled path is not reported as completed');
      assert.match(cancelledPath.error, /CANCEL/i);
      const afterCancel = await readStateUntil(fixtureA, s => s.dragCount > beforeCancel);
      assert.ok(afterCancel.dragCount > beforeCancel, 'fixture observed mouse-up after cancellation');

      // ---- Phase D: focus a text control by clicking it, then type into it ----
      const textControl = state0 => { const t = state0.controls.tText; return [t.x + Math.floor(t.w / 2), t.y + Math.floor(t.h / 2)]; };
      const [tx, ty] = textControl(state1);
      const focusClick = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'click', x: tx, y: ty }));
      assert.equal(focusClick.ok, true, JSON.stringify(focusClick).slice(0, 200));
      const typed = 'cu-typing-e-42';
      const typeResult = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'type', text: typed }));
      assert.equal(typeResult.ok, true, JSON.stringify(typeResult).slice(0, 300));
      const state2 = await readStateUntil(fixtureA, s => s.typed === typed);
      assert.equal(state2.typed, typed, 'the fixture received exactly the dispatched text');

      // ---- Phase E: refusals before any input is dispatched ----
      const missing = JSON.parse(await run(actTool, { title: 'DAMAR-NO-SUCH-WINDOW-' + Date.now(), action: 'click', x: 10, y: 10 }));
      assert.equal(missing.ok, false); assert.equal(missing.error, 'WINDOW_NOT_FOUND');
      assert.match(missing.note, /refused/);
      const outside = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'click', x: bx + 5000, y: by }));
      assert.equal(outside.ok, false); assert.equal(outside.error, 'POINT_OUTSIDE_TARGET');
      const nopoint = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'click' }));
      assert.equal(nopoint.ok, false); assert.equal(nopoint.error, 'POINT_REQUIRED');
      const noDragEnd = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'drag', x: sx, y: sy, endX: ex }));
      assert.equal(noDragEnd.ok, false); assert.equal(noDragEnd.error, 'POINT_REQUIRED');
      const outsidePath = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'path', points: [[sx, sy], [sx + 5000, sy]] }));
      assert.equal(outsidePath.ok, false); assert.equal(outsidePath.error, 'POINT_OUTSIDE_TARGET');
      const malformedPath = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'path', points: [[sx, sy], [ex]] }));
      assert.equal(malformedPath.ok, false); assert.equal(malformedPath.error, 'PATH_INVALID');
      const stateE = await readStateUntil(fixtureA, s => true, 200);
      assert.equal(stateE.pressed, 1, 'refused acts dispatched nothing');

      // ---- Phase F: serialization — concurrent operations never overlap ----
      const clickPromise = run(actTool, { title: fixtureA.title, action: 'click', x: bx, y: by });
      await settle(300);
      const observePromise = run(observeTool, { target: 'screen', capture: true });
      const [clickResult, observeResult] = await Promise.all([clickPromise, observePromise]);
      assert.equal(JSON.parse(clickResult).ok, true);
      assert.equal(JSON.parse(observeResult).ok, true);
      const state3 = await readStateUntil(fixtureA, s => s.pressed >= 2);
      assert.equal(state3.pressed, 2, 'the second authorized click landed');
      const [first, second] = cu.state.log.slice(-2);
      assert.equal(first.reason, 'act'); assert.equal(second.reason, 'observe');
      assert.ok(second.start >= first.end, `serialized: the observe started at ${second.start} only after the act ended at ${first.end}`);

      // ---- Phase G: helper-level FOREGROUND_MISMATCH with a second window ----
      fixtureB = await startFixture('B');
      const windows = await runHelperDirect({ op: 'windows', limit: 120 });
      assert.equal(windows.ok, true);
      const hwndA = windows.windows.find(w => w.title === fixtureA.title)?.hwnd;
      const hwndB = windows.windows.find(w => w.title === fixtureB.title)?.hwnd;
      assert.ok(hwndA && hwndB, 'both fixtures enumerable with hwnd');
      const focusA = await runHelperDirect({ op: 'focus', hwnd: hwndA });
      assert.equal(focusA.ok, true, 'fixture A takes the foreground');
      const beforeTypingB = await readStateUntil(fixtureB, s => true, 200);
      const mismatch = await runHelperDirect({ op: 'type', text: 'MUST-NOT-LAND', expect_hwnd: hwndB, expect_title: fixtureB.title });
      assert.equal(mismatch.ok, false, JSON.stringify(mismatch));
      assert.equal(mismatch.error, 'FOREGROUND_MISMATCH');
      assert.equal(mismatch.foreground.hwnd, hwndA, 'the report names the window that actually had the foreground');
      const afterTypingB = await readStateUntil(fixtureB, s => true, 200);
      assert.equal(afterTypingB.typed, beforeTypingB.typed, 'the refused keystrokes never reached the non-foreground window');
      const afterTypingA = await readStateUntil(fixtureA, s => true, 200);
      assert.equal(afterTypingA.typed, typed, 'the refused keystrokes reached no window at all');

      // ---- Phase H: browser automation against local-only origins ----
      assert.ok(BROWSER, 'Edge/Chrome available for the browser phase');
      let otherBase = 'http://127.0.0.1:0';
      serverA = await httpServer((req, res) => {
        if (req.url === '/redirect') { res.writeHead(302, { location: otherBase + '/' }); res.end(); return; }
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<!doctype html><html><body><p>damar-cu-page-a</p><input id="q"><button id="go">CuKlik</button><div id="out">idle</div>' +
          '<script>document.getElementById("go").addEventListener("click",()=>{document.getElementById("out").textContent="clicked-"+document.getElementById("q").value;});</script></body></html>');
      });
      serverB = await httpServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>damar-cu-page-b</p>'); });
      otherBase = 'http://127.0.0.1:' + serverB.address().port;
      const baseA = 'http://127.0.0.1:' + serverA.address().port;

      const nav = JSON.parse(await run(webTool, { op: 'navigate', url: baseA + '/' }));
      assert.equal(nav.ok, true, JSON.stringify(nav).slice(0, 300));
      assert.match(nav.text, /damar-cu-page-a/);
      const navCard = events.permissions.filter(c => c.tool === 'computer_use_browser').at(-1);
      assert.match(navCard.scope, new RegExp(baseA.replace(/[:/.]/g, '\\$&')), 'the card scopes navigation to the exact origin');

      const click1 = JSON.parse(await run(webTool, { op: 'click', selector: '#go', expect: { kind: 'text', value: 'clicked-' } }));
      assert.equal(click1.ok, true); assert.equal(click1.verified, true);
      const type1 = JSON.parse(await run(webTool, { op: 'type', selector: '#q', text: 'cu-web-42', expect: { kind: 'selector', value: '#out' } }));
      assert.equal(type1.ok, true); assert.equal(type1.verified, true);
      const click2 = JSON.parse(await run(webTool, { op: 'click', selector: '#go', expect: { kind: 'text', value: 'clicked-cu-web-42' } }));
      assert.equal(click2.ok, true); assert.equal(click2.verified, true, 'observed-result verification confirms the composed effect');
      const read1 = JSON.parse(await run(webTool, { op: 'read' }));
      assert.equal(read1.ok, true); assert.match(read1.text, /clicked-cu-web-42/);

      const mismatchExpect = JSON.parse(await run(webTool, { op: 'click', selector: '#go', expect: { kind: 'text', value: 'NEVER-PRESENT-XYZ' } }));
      assert.equal(mismatchExpect.ok, false, 'ok means verified: an unmet expectation is not a success');
      assert.equal(mismatchExpect.outcome, 'VERIFICATION_FAILED', 'an unmet expectation is reported, never faked');
      assert.equal(mismatchExpect.verified, false);
      assert.ok(mismatchExpect.failedChecks.includes('expect predicate (observed)'), 'the failed check is named');

      const redirected = JSON.parse(await run(webTool, { op: 'navigate', url: baseA + '/redirect' }));
      assert.equal(redirected.ok, false);
      assert.equal(redirected.error, 'BROWSER_REDIRECT_REFUSED', 'a move off the authorized origin is refused and reported');

      const readB = JSON.parse(await run(webTool, { op: 'read' }));
      assert.equal(readB.ok, true, JSON.stringify(readB).slice(0, 200));
      assert.match(readB.url, /^http:\/\/127\.0\.0\.1:\d+\/$/, 'reading discloses where the page actually went');
      const readBCard = events.permissions.filter(c => c.tool === 'computer_use_browser').at(-1);
      assert.match(readBCard.scope, new RegExp(otherBase.replace(/[:/.]/g, '\\$&')), 'the new origin needed its own approval');

      events.answer = 'deny';
      const deniedClick = JSON.parse(await run(webTool, { op: 'click', selector: 'p', expect: { kind: 'text', value: 'damar-cu-page-b' } }));
      assert.equal(deniedClick.ok, false); assert.equal(deniedClick.error, 'DENIED_BY_OWNER');
      events.answer = 'once';

      const closed = JSON.parse(await run(webTool, { op: 'close' }));
      assert.equal(closed.ok, true); assert.equal(closed.wasOpen, true);
      await settle(300);
      assert.equal(cu.state.browser, null, 'the automation browser process is really gone');
      const afterClose = JSON.parse(await run(webTool, { op: 'read' }));
      assert.equal(afterClose.ok, false); assert.equal(afterClose.error, 'BROWSER_NOT_OPEN');

      // ---- Phase I: emergency stop — sticky, drains the queue, no re-arm (runs LAST) ----
      const slowObserve = run(observeTool, { target: 'screen', capture: true });
      await settle(250);
      const queuedObserve = run(observeTool, { target: 'window', title: fixtureA.title, capture: true });
      await settle(100);
      const stopResult = JSON.parse(await run(stopTool, {}));
      assert.equal(stopResult.ok, true); assert.equal(stopResult.stopped, true);
      const stoppedQueued = JSON.parse(await queuedObserve);
      assert.equal(stoppedQueued.ok, false);
      assert.equal(stoppedQueued.error, 'DESKTOP_STOPPED', 'queued work is invalidated by the stop');
      const stoppedInFlight = JSON.parse(await slowObserve);
      assert.equal(stoppedInFlight.ok, false, 'emergency stop cooperatively aborts active work and waits for safe release');
      assert.match(stoppedInFlight.error, /CANCEL|STOP/i);
      assert.equal(cu.state.busy, null, 'the active desktop queue is drained before stop returns');
      const permissionsBeforeStop = events.permissions.length;
      events.answer = 'once';
      const stoppedAgain = JSON.parse(await run(observeTool, { target: 'screen', capture: false }));
      assert.equal(stoppedAgain.ok, false);
      assert.equal(stoppedAgain.error, 'DESKTOP_STOPPED', 'stop means stop');
      assert.equal(events.permissions.length, permissionsBeforeStop, 'a stopped broker never re-asks or re-arms');
      const stoppedAct = JSON.parse(await run(actTool, { title: fixtureA.title, action: 'click', x: bx, y: by }));
      assert.equal(stoppedAct.ok, false); assert.equal(stoppedAct.error, 'DESKTOP_STOPPED');
    } finally {
      cu.closeBrowser();
      for (const f of [fixtureA, fixtureB]) if (f) try { f.child.kill(); } catch {}
      for (const s of [serverA, serverB]) if (s) try { s.close(); } catch {}
      try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
    }
  });

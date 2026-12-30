'use strict';
const fs = require('node:fs'), http = require('node:http'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process'), WebSocket = require('ws');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function connect(url) {
  const socket = new WebSocket(url); await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); }); let id = 0;
  return { socket, call(method, params = {}) { return new Promise((resolve, reject) => { const requestId = ++id; const handler = message => { const value = JSON.parse(message); if (value.id !== requestId) return; socket.off('message', handler); value.error ? reject(Error(JSON.stringify(value.error))) : resolve(value.result); }; socket.on('message', handler); socket.send(JSON.stringify({ id: requestId, method, params })); }); } };
}
async function main() {
  const root = path.resolve(__dirname, '../dist/uix-w5');
  const out = process.env.W5_SCREENSHOT_DIR;
  let requests = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/api/v1/console/voice/status') { requests++; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ success: true, data: { runtime: { running: true, state: 'listening' } } })); return; }
    if (req.url.startsWith('/fixture')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ status: 'ready', freshness: 'LIVE', revision: 7, data: { securityAlert: req.url === '/fixture/security', privacy_sensitivity: req.url === '/fixture/sensitive' ? 'SENSITIVE' : 'NORMAL', approval: { approval_id: 'apr-7', state: 'PENDING', effect: 'Test fixture action', risk: 'LOW' }, mission: { mission_id: 'm-7', title: 'Test fixture mission', state: 'RUNNING', activity: 'Running tests' }, security: { incident_id: 'sec-7', summary: 'TEST_FIXTURE_ONLY signal', severity: 'LOW' } } })); return; }
    const name = req.url.endsWith('.js') || req.url.endsWith('.css') ? path.basename(req.url) : 'index.html';
    res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(path.join(root, name)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-w5-edge-'));
  const child = spawn(process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=9345', `--user-data-dir=${profile}`, '--no-first-run'], { stdio: 'ignore', windowsHide: true });
  let browser, page;
  try {
    let version; for (let i = 0; i < 100; i++) { try { version = await (await fetch('http://127.0.0.1:9345/json/version')).json(); break; } catch { await delay(100); } }
    if (!version) throw Error('Edge startup failed');
    browser = await connect(version.webSocketDebuggerUrl);
    const url = `http://127.0.0.1:${server.address().port}/s/idle_presence`;
    await browser.call('Target.createTarget', { url }); await delay(500);
    const tabs = await (await fetch('http://127.0.0.1:9345/json')).json(); page = await connect(tabs.find(t => t.url === url).webSocketDebuggerUrl);
    async function evaluate(expression) { const result = await page.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; }
    const result = await evaluate(`(async()=>{
      const assert=(value,label)=>{if(!value)throw Error(label)};
      const wait=async(check)=>{for(let i=0;i<100;i++){if(check())return;await new Promise(r=>setTimeout(r,10))}throw Error('wait timeout')};
      const r=DamarPresence;await wait(()=>r.projection.binding.visualState==='LISTENING');
      assert(r.api instanceof DamarPresenceRuntime.ApiClient,'canonical ApiClient');assert(r.router.current.route.route_id==='idle.home','canonical router');
      assert(document.querySelector('[data-form=AMBIENT]'),'ambient');assert(!document.querySelector('.presence-conversation'),'ambient transcript absent');
      assert(getComputedStyle(document.querySelector('main')).backgroundColor==='rgb(16, 16, 16)','black ambient token');
      document.querySelector('.presence-core').click();assert(r.form==='COMPACT','click summon compact');r.setForm('EXPANDED');assert(document.querySelector('[data-form=EXPANDED]'),'expanded');
      r.hide();assert(document.querySelector('main').hidden,'hide');window.dispatchEvent(new KeyboardEvent('keydown',{key:'d',ctrlKey:true,shiftKey:true}));assert(!document.querySelector('main').hidden&&r.form==='COMPACT','browser keyboard summon');
      r.reconnect();await wait(()=>r.connection==='connected');assert(r.projection.binding.visualState==='LISTENING','snapshot resync');
      const api=r.api,cache=r.cache,readModel=r.readModel;assert(DamarPresenceRuntime.boot(document,window)===r,'document singleton');r.unmount();assert(document.querySelector('#app').children.length===0,'unmount');
      let release,signal;const p=new Promise(resolve=>release=resolve);const late=DamarPresenceRuntime.boot(document,window,{api,cache,readModel,snapshot:({signal:s})=>{signal=s;return p}});late.unmount();assert(signal.aborted,'snapshot aborted');release({status:'ready',freshness:'LIVE',data:{presence:'thinking'}});await Promise.resolve();await Promise.resolve();assert(document.querySelector('#app').children.length===0,'no late commit');
      const add=window.addEventListener.bind(window),remove=window.removeEventListener.bind(window),matchMedia=window.matchMedia.bind(window),setTimer=window.setTimeout.bind(window),clearTimer=window.clearTimeout.bind(window);
      const listeners=new Set(),motionListeners=new Set(),timers=new Set();
      window.addEventListener=(t,h,o)=>{if(['keydown','popstate'].includes(t))listeners.add(h);return add(t,h,o)};
      window.removeEventListener=(t,h,o)=>{listeners.delete(h);return remove(t,h,o)};
      window.matchMedia=q=>{const m=matchMedia(q),a=m.addEventListener.bind(m),d=m.removeEventListener.bind(m);m.addEventListener=(t,h,o)=>{motionListeners.add(h);return a(t,h,o)};m.removeEventListener=(t,h,o)=>{motionListeners.delete(h);return d(t,h,o)};return m};
      window.setTimeout=(h,ms,...args)=>{const id=setTimer(h,ms,...args);if(ms===30000)timers.add(id);return id};window.clearTimeout=id=>{timers.delete(id);return clearTimer(id)};
      for(let i=0;i<20;i++){const life=DamarPresenceRuntime.boot(document,window,{api,cache,readModel});await wait(()=>life.connection==='connected');assert(listeners.size===2&&motionListeners.size===1&&timers.size===1,'bounded mount resources');life.unmount();assert(listeners.size===0&&motionListeners.size===0&&timers.size===0,'covered unmount resources');}
      window.addEventListener=add;window.removeEventListener=remove;window.matchMedia=matchMedia;window.setTimeout=setTimer;window.clearTimeout=clearTimer;
      const snapshot=async({signal})=>(await api.request(window.__W5FixturePath||'/fixture',{signal})).data;
      const f=DamarPresenceRuntime.boot(document,window,{api,cache,readModel,snapshot,stream:async function*(){}});await wait(()=>f.connection==='connected');
      f.setForm('APPROVAL_FOCUS');assert(document.querySelector('.presence-approval').textContent.includes('Approval required'),'canonical fixture approval identity');assert(f.projection.approval.approvalId==='apr-7','same approval ID');assert(![...document.querySelectorAll('button')].some(b=>b.textContent==='Approve'),'unsupported approval ingress not claimed');
      f.setForm('MISSION_FOCUS');document.querySelector('.presence-mission button').click();assert(f.router.current.path==='/s/web_dashboard/entity/mission/m-7','W4 entity handoff');f.router.navigate('/s/idle_presence');f.setForm('AMBIENT');
      window.__W5Fixture=f;return {status:'PASS',scope:'L1_L2_PARTIAL_W5',nativeFetch:true,ambient:true,compact:true,expanded:true,sourceProjection:true,collapse:true,reconnect:true,hideShow:true,documentSingleton:true,unmount:true,lateCommitSuppressed:true,entityHandoff:true,mountUnmountCycles:20,coveredActiveResourcesAfterUnmount:0};
    })()`);
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      for (const form of ['AMBIENT', 'COMPACT', 'EXPANDED', 'MISSION_FOCUS', 'APPROVAL_FOCUS']) {
        await evaluate(`__W5Fixture.setForm('${form}')`); await delay(50);
        const shot = await page.call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, `${form}.png`), Buffer.from(shot.data, 'base64'));
      }
      await evaluate(`(async()=>{window.__W5FixturePath='/fixture/security';__W5Fixture.reconnect();for(let i=0;i<100&&__W5Fixture.projection.binding.visualState!=='SECURITY_ALERT';i++)await new Promise(r=>setTimeout(r,10));__W5Fixture.setForm('SECURITY_ATTENTION');if(!document.querySelector('.presence-security'))throw Error('security fixture')})()`);
      let securityShot = await page.call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, 'SECURITY_ATTENTION.png'), Buffer.from(securityShot.data, 'base64'));
      await page.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await evaluate(`__W5Fixture.setForm('EXPANDED')`);
      const reduced = await evaluate(`getComputedStyle(document.querySelector('.presence-core')).animationName`); if (reduced !== 'none') throw Error('reduced motion failed');
      let shot = await page.call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, 'REDUCED_MOTION.png'), Buffer.from(shot.data, 'base64'));
      await page.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 760, deviceScaleFactor: 1, mobile: false });
      const overflow = await evaluate(`document.documentElement.scrollWidth>innerWidth`); if (overflow) throw Error('narrow overflow');
      shot = await page.call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, 'NARROW.png'), Buffer.from(shot.data, 'base64'));
    }
    await evaluate('__W5Fixture.unmount()'); console.log(JSON.stringify({ ...result, nativeStatusRequests: requests }));
  } finally {
    page?.socket.close(); if (browser) { await browser.call('Browser.close').catch(() => {}); browser.socket.close(); } child.kill(); server.closeAllConnections(); server.close();
    // Only the specifically-created profile below the OS temp directory is removed.
    const resolved = path.resolve(profile), temp = path.resolve(os.tmpdir()) + path.sep;
    if (resolved.startsWith(temp) && path.basename(resolved).startsWith('damar-w5-edge-')) await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });

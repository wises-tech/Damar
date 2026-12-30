'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const WebSocket = require(process.env.WS_PATH || 'ws');

const edge = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function allocatePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let id = 0;
  return { socket, call(method, params = {}) { return new Promise((resolve, reject) => {
    const current = ++id;
    const handler = raw => { const data = JSON.parse(raw); if (data.id !== current) return; socket.off('message', handler); data.error ? reject(Error(JSON.stringify(data.error))) : resolve(data.result); };
    socket.on('message', handler); socket.send(JSON.stringify({ id: current, method, params }));
  }); } };
}

async function main() {
  const evidence = process.env.DAMAR_R9R3_BROWSER_EVIDENCE || path.join(__dirname, '../evidence/r9r3-browser');
  fs.mkdirSync(evidence, { recursive: true });
  const demo = spawn(process.execPath, [path.join(__dirname, 'r9r3-integration-demo.js')], { cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let firstLine = '';
  const ready = new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('R9R2 demo server startup timed out')), 15000);
    demo.stdout.on('data', chunk => { buffer += chunk.toString(); const idx = buffer.indexOf('\n'); if (idx >= 0 && !firstLine) { firstLine = buffer.slice(0, idx); clearTimeout(timer); resolve(JSON.parse(firstLine)); } });
    demo.stderr.on('data', chunk => process.stderr.write(chunk));
    demo.once('exit', code => { if (!firstLine) { clearTimeout(timer); reject(new Error(`R9R2 demo exited before ready (${code})`)); } });
  });
  let browser, pages = [], edgeProcess;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-r9r2-edge-'));
  try {
    const serverInfo = await ready;
    if (serverInfo.runId !== 'DAMAR_R9R3_CANONICAL_INTEGRATION_20261111' || !serverInfo.runtime.endsWith('/__r9r2/runtime-status')) throw new Error('R9R3 demo identity/route mismatch');
    const debugPort = await allocatePort();
    edgeProcess = spawn(edge, ['--headless', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--no-first-run'], { stdio: 'ignore', windowsHide: true });
    let version;
    for (let i = 0; i < 120; i++) { try { version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(); break; } catch { await delay(100); } }
    if (!version) throw new Error('Edge startup failed');
    browser = await connect(version.webSocketDebuggerUrl);
    const errors = [];
    async function newPage(url) {
      const target = await browser.call('Target.createTarget', { url: 'about:blank' }); await delay(100);
      const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      const page = await connect(tabs.find(tab => tab.type === 'page' && tab.id === target.targetId).webSocketDebuggerUrl);
      page.socket.on('message', raw => { try { const message = JSON.parse(raw); if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(message.params.args?.map(arg => arg.value ?? arg.description).join(' ')); if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails?.text || 'uncaught exception'); } catch {} });
      await page.call('Runtime.enable'); await page.call('Page.enable'); await page.call('Page.navigate', { url }); pages.push(page); await delay(1600); return page;
    }
    async function evaluate(page, expression) {
      const response = await page.call('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || JSON.stringify(response.exceptionDetails));
      return response.result.value;
    }

    const cc2 = await newPage(`${serverInfo.cc2}`);
    await evaluate(cc2, `(()=>{
      const app=window.__DAMAR_APP__,state=app&&app.getState(),text=document.body.innerText;
      if(!app||!text.includes('CC2 ISOLATED')||!text.includes('SIMULATED')||!text.includes('NO BACKEND AUTHORITY'))throw Error('CC2 provenance banner missing');
      return {loaded:true,lifecycle:state.runtimeLifecycle};
    })()`);
    // Poll-fed CC2 surface is the authoritative browser integration path.
    await delay(700);
    const cc2Result = await evaluate(cc2, `(()=>{
      const state=window.__DAMAR_APP__.getState(),text=document.body.innerText;
       if(state.runtimeLifecycle!=='connected')throw Error('CC2 R9R2 runtime not connected: '+state.runtimeLifecycle+' state='+JSON.stringify({revision:state.runtimeRevision,execution:state.execution,recovery:state.recovery,shadow:state.shadowExecution})+' body='+text.slice(0,900)+' browserErrors=${JSON.stringify(errors)}');
       if(state.watchdog.data.status!=='DEGRADED'||state.selfHealing.data.status!=='HEALTHY')throw Error('CC2 read-model mismatch '+JSON.stringify({crv3:state.crv3,watchdog:state.watchdog,selfHealing:state.selfHealing,execution:state.execution,recovery:state.recovery}));
       if(state.execution.status!=='COMPLETED'||state.recovery.state!=='RECOVERED')throw Error('CC2 active execution/recovery mismatch');
       if(state.timeline.length!==7||state.providerHealth.length!==3||state.incidents.length!==2)throw Error('CC2 timeline/provider/incident mismatch');
       if(!text.includes('Recent incidents & recovery')||!text.includes('DETECTED')||!text.includes('RECOVERING')||!text.includes('RECOVERED')||!text.includes('Incident'))throw Error('CC2 incident/recovery transition summary not rendered');
         if(!text.includes('model-alpha')||!text.includes('memory-gamma')||!text.includes('r9r2-task-1'))throw Error('CC2 expected provider/task detail absent');
         if(!text.includes('r9r2-selfhealing')||!text.includes('Watchdog'))throw Error('CC2 recovery/detection timeline missing');
        const before=state.runtimeRevision,forged=window.__DAMAR_APP__.applyRuntimeStatus({schema:'damar.r9r2.shadow-status/1',runId:'DAMAR_R9R2_INTEGRATION_20261111',simulated:true,shadow:true,provenance:'FORGED',authorityRelevance:'none',readModels:{},timeline:[],providers:[],incidents:[],execution:{},recovery:{},shadowExecution:{}});
      if(forged||window.__DAMAR_APP__.getState().runtimeRevision!==before)throw Error('CC2 accepted forged runtime provenance');
      return {lifecycle:state.runtimeLifecycle,revision:state.runtimeRevision,task:state.execution.status,recovery:state.recovery.state,timeline:state.timeline.length,eventIds:state.timeline.map(event=>event.eventId).filter(Boolean),timelineEvents:state.timeline.map(({eventId,component,status,recoveryState,summary,correlationId})=>({eventId,component,status,recoveryState,summary,correlationId})),providers:state.providerHealth.length,incidents:state.incidents.length,banner:document.querySelector('#cc2Provenance').textContent};
    })()`);
    const cc2Responsive = [];
    for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]]) {
      await cc2.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await delay(150);
      const layout = await evaluate(cc2, `(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth,panel:document.body.innerText.toLowerCase().includes('recent event timeline')}))()`);
      if (layout.overflow || !layout.panel) throw new Error(`CC2 responsive failure ${width}px: ${JSON.stringify(layout)}`);
      const shot = await cc2.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(evidence, `cc2-${width}.png`), Buffer.from(shot.data, 'base64'));
      cc2Responsive.push(layout);
    }

      const uix = await newPage(`${serverInfo.uix}`);
    const uixResult = await evaluate(uix, `(()=>{
      const runtime=window.DamarUI,panel=document.querySelector('.damar-integrated-status');
      if(!runtime||!panel)throw Error('UIX runtime or integrated status panel missing');
      const models=runtime.readModels,timeline=runtime.getTimeline(),text=panel.textContent;
      if(models.watchdog.data.status!=='DEGRADED'||models.selfHealing.data.status!=='HEALTHY'||runtime.runtimeSnapshot.execution.status!=='COMPLETED'||runtime.runtimeSnapshot.recovery.state!=='RECOVERED')throw Error('UIX shared read-model/execution mismatch '+JSON.stringify({models,execution:runtime.runtimeSnapshot?.execution,recovery:runtime.runtimeSnapshot?.recovery}));
       if(timeline.length!==7||!timeline.some(e=>e.component==='AgentHub'&&e.summary?.includes('completed'))||!timeline.some(e=>e.component==='SelfHealing'&&e.summary?.includes('Verified synthetic Watchdog incident')))throw Error('UIX shared timeline/task/recovery result mismatch');
      if(!text.includes('COMPLETED')||!text.includes('DETECTED')||!text.includes('RECOVERING')||!text.includes('RECOVERED')||!text.includes('Event and recovery timeline'))throw Error('UIX shared execution/timeline states absent');
      return {revision:runtime.runtimeSnapshot.revision,task:runtime.runtimeSnapshot.execution.status,recovery:runtime.runtimeSnapshot.recovery.state,eventIds:timeline.map(event=>event.eventId).filter(Boolean),connected:runtime.connection,timeline:timeline.length};
    })()`);
    const uixResponsive = [];
     for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]]) {
       await uix.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await delay(120);
       const layout = await evaluate(uix, `(()=>{const nodes=[...document.querySelectorAll('body *')].map(e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return{tag:e.tagName,id:e.id,className:typeof e.className==='string'?e.className:'',text:(e.innerText||'').slice(0,100),left:r.left,right:r.right,width:r.width,scrollWidth:e.scrollWidth,minWidth:c.minWidth,cssWidth:c.width,display:c.display,whiteSpace:c.whiteSpace}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth,panel:!!document.querySelector('.damar-integrated-status'),overflowNodes:nodes.filter(x=>x.right>innerWidth+1||x.scrollWidth>innerWidth).sort((a,b)=>b.right-a.right).slice(0,30)}})()`);
      if (layout.overflow || !layout.panel) throw new Error(`UIX responsive failure ${width}px: ${JSON.stringify(layout)}`);
      const shot = await uix.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(evidence, `uix-${width}.png`), Buffer.from(shot.data, 'base64'));
      uixResponsive.push(layout);
    }

    const idle = await newPage(`${serverInfo.presence}`);
    const idleResult = await evaluate(idle, `(()=>{
      const runtime=window.DamarPresence;if(!runtime)throw Error('Idle Presence runtime missing; '+location.href+' globals='+Object.keys(window).filter(k=>k.includes('Presence')).join(',')+' body='+document.body.innerText.slice(0,180));
      runtime.setForm('EXPANDED');
      const root=document.querySelector('.presence-shell'),orb=document.querySelector('.presence-core'),indicators=document.querySelector('.presence-indicators');
      if(!root||!orb||!indicators)throw Error('Idle Presence shell/Orb/indicators missing');
      const text=indicators.innerText;
        if(!text.includes('SIMULATED')||!text.includes('offline read-only')||!text.includes('DEGRADED')||!text.includes('HEALTHY')||!text.includes('COMPLETED')||!text.includes('DETECTED')||!text.includes('RECOVERING')||!text.includes('RECOVERED')||!text.includes('r9r2-agenthub')||!text.includes('r9r2-selfhealing'))throw Error('Idle Presence shared execution/transition history absent: '+text);
      return {orbExclusive:!!document.querySelector('.presence-core'),ariaLive:indicators.getAttribute('aria-live'),revision:Number(indicators.dataset.runtimeRevision),eventIds:[...indicators.querySelectorAll('.presence-indicator')].map(row=>row.dataset.eventId).filter(Boolean),text};
    })()`);
    const idleResponsive = [];
    for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]]) {
      await idle.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await delay(120);
      const layout = await evaluate(idle, `(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth,orb:!!document.querySelector('.presence-core')}))()`);
      if (layout.overflow || !layout.orb) throw new Error(`Idle Presence responsive failure ${width}px: ${JSON.stringify(layout)}`);
      const shot = await idle.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(evidence, `idle-${width}.png`), Buffer.from(shot.data, 'base64'));
      idleResponsive.push(layout);
    }
    await idle.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab' }); await idle.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab' });
    const idleKeyboard = await evaluate(idle, `(()=>({tag:document.activeElement.tagName,tabIndex:document.activeElement.tabIndex}))()`);
    if (idleKeyboard.tag !== 'BUTTON' || idleKeyboard.tabIndex < 0) throw new Error(`Idle Presence keyboard focus failed: ${JSON.stringify(idleKeyboard)}`);
       if (idleResult.revision !== cc2Result.revision || uixResult.revision !== cc2Result.revision || !['r9r2-agenthub-', 'r9r2-watchdog-', 'r9r2-selfhealing-'].every(prefix => idleResult.eventIds.some(id => id.startsWith(prefix)) && uixResult.eventIds.some(id => id.startsWith(prefix)) && cc2Result.eventIds.some(id => id.startsWith(prefix)))) throw new Error('cross-surface runtime revision/event identity mismatch');
    const disconnected = await evaluate(idle, `(async()=>{
        const runtime=window.DamarPresence,live=await(await fetch('/__r9r2/runtime-status',{cache:'no-store'})).json();
      const offline={...live,connected:false}; if(!runtime.applyRuntimeStatus(offline))throw Error('Idle Presence rejected disconnected state');
      const text=document.querySelector('.presence-indicators').innerText;
      if(!text.includes('disconnected'))throw Error('Idle Presence did not render disconnected state');
      runtime.applyRuntimeStatus(live); return text.includes('disconnected');
    })()`);
    const cc2Disconnected = await evaluate(cc2, `(async()=>{
        const app=window.__DAMAR_APP__,live=await(await fetch('/__r9r2/runtime-status',{cache:'no-store'})).json();
      if(!app.applyRuntimeStatus({...live,connected:false}))throw Error('CC2 rejected disconnected state');
      const panel=[...document.querySelectorAll('.panel')].find(node=>node.innerText.includes('Watchdog & SelfHealing'));
      const label=panel?.querySelector('.badge-simulated')?.textContent||'';
      if(!label.includes('DISCONNECTED'))throw Error('CC2 did not render disconnected state: '+label);
      app.applyRuntimeStatus(live); return label;
    })()`);
    await cc2.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab' }); await cc2.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab' });
    const keyboard = await evaluate(cc2, `(()=>({active:!!document.activeElement,tag:document.activeElement.tagName,tabIndex:document.activeElement.tabIndex}))()`);
    if (errors.length) throw new Error(`browser console errors: ${errors.join(' | ')}`);
    const runtimeSnapshot = await (await fetch(serverInfo.runtime, { cache: 'no-store' })).json();
    if (runtimeSnapshot.schema !== 'damar.r9r2.shadow-status/1' || runtimeSnapshot.runId !== 'DAMAR_R9R3_CANONICAL_INTEGRATION_20261111' || runtimeSnapshot.provenance !== 'R9R2_OFFLINE_OWNER_BOUND_SHADOW' || runtimeSnapshot.shadow !== true || runtimeSnapshot.shadowExecution?.provenance !== 'R9R2_OFFLINE_OWNER_BOUND_SHADOW') throw new Error('R9R3 runtime shadow provenance/schema check failed');
    const result = { status: 'PASS', candidate: serverInfo.runId, demo: 'scripts/r9r3-integration-demo.js', runtimeRoute: serverInfo.runtime, runtimeSchema: runtimeSnapshot.schema, shadowProvenance: runtimeSnapshot.provenance, cc2: cc2Result, uix: uixResult, idlePresence: idleResult, cc2Responsive, uixResponsive, idleResponsive, keyboard, idleKeyboard, disconnected: { idlePresence: disconnected, cc2: cc2Disconnected }, consoleErrors: errors.length, evidence };
    fs.writeFileSync(path.join(evidence, 'R9R3_BROWSER_SMOKE_RESULT.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } finally {
    for (const page of pages) page.socket.close();
    if (browser) { await browser.call('Browser.close').catch(() => {}); browser.socket.close(); }
    edgeProcess?.kill(); demo.kill();
  }
}

main().catch(error => { console.error(error.stack); process.exitCode = 1; });

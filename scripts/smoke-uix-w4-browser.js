'use strict';
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { spawn } = require('child_process'); const WebSocket = require(process.env.WS_PATH || 'ws');
const edge = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function connect(url) {
  const socket = new WebSocket(url); await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);}); let id=0;
  return {socket,call(method,params={}) {return new Promise((resolve,reject)=>{const current=++id;const handler=message=>{const data=JSON.parse(message);if(data.id!==current)return;socket.off('message',handler);data.error?reject(Error(JSON.stringify(data.error))):resolve(data.result);};socket.on('message',handler);socket.send(JSON.stringify({id:current,method,params}));});}};
}
async function main() {
  const root=path.join(__dirname,'../dist/uix-w4');
  const server=http.createServer((req,res)=>{if(req.url==='/__api/projection'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({revision:7,approval:{state:'PENDING'}}));return;}if(req.url==='/__api/error'){res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({message:'denied'}));return;}if(req.url==='/__api/network'){req.socket.destroy();return;}if(req.url==='/__api/pending'){return;}const file=req.url.endsWith('.js')?path.basename(req.url):req.url.endsWith('.css')?'styles.css':'index.html';res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(path.join(root,file)));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const target=process.argv[2] || `http://127.0.0.1:${server.address().port}/`;
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'damar-r3-edge-'));
  const child=spawn(edge,['--headless','--disable-gpu','--no-sandbox','--remote-debugging-port=9343',`--user-data-dir=${profile}`,'--no-first-run'],{stdio:'ignore',windowsHide:true});
  let browser,page;
  try {
    let version; for(let i=0;i<100;i++){try{version=await(await fetch('http://127.0.0.1:9343/json/version')).json();break;}catch{await delay(100);}}
    if(!version)throw Error('Edge startup failed');browser=await connect(version.webSocketDebuggerUrl);await browser.call('Target.createTarget',{url:target});await delay(700);
    const tabs=await(await fetch('http://127.0.0.1:9343/json')).json();page=await connect(tabs.find(t=>t.type==='page'&&t.url.startsWith(new URL(target).origin)).webSocketDebuggerUrl);
    const result=await page.call('Runtime.evaluate',{returnByValue:true,awaitPromise:true,expression:`(async()=>{
      const assert=(ok,label)=>{if(!ok)throw Error(label)};
      const api=new DamarUIRuntime.ApiClient({baseUrl:location.origin});
      for(let i=0;i<10;i++){const response=await api.request('/__api/projection');assert(response.data.revision===7&&response.status===200,'native default fetch repetition '+i);}
      const errorCase=async(client,path,options,check)=>{try{await client.request(path,options);throw Error('expected failure '+path)}catch(e){assert(check(e),'error semantics '+path+': '+e.message)}};
      await errorCase(api,'/__api/error',{},e=>e.status===403&&e.kind==='authority_denial');
      await errorCase(api,'/__api/network',{},e=>e.kind==='network'&&e.cause instanceof TypeError&&!e.message.includes('Illegal invocation'));
      const controller=new AbortController();const pending=errorCase(api,'/__api/pending',{signal:controller.signal},e=>e.cause?.name==='AbortError');controller.abort();await pending;
      await errorCase(new DamarUIRuntime.ApiClient({baseUrl:location.origin,timeoutMs:25}),'/__api/pending',{},e=>e.cause?.name==='AbortError');
      const r=DamarUI; r.setState((await api.request('/__api/projection')).data);assert(document.querySelector('.damar-state').textContent==='WAITING_FOR_AUTHORITY','native API projection rendered'); assert(document.querySelector('main').className.includes('web_dashboard'),'dashboard boot');
      document.querySelector('button').click();assert(document.querySelector('main').className.includes('idle_presence'),'button navigation to idle');
      r.setState({approval:{state:'PENDING'}});assert(document.querySelector('.damar-state').textContent==='WAITING_FOR_AUTHORITY','idle live status');
      r.router.navigate('/s/web_dashboard');assert(document.querySelector('main').className.includes('web_dashboard'),'dashboard navigation');
      assert(!!document.querySelector('nav[aria-label="Dashboard navigation"]')&&!!document.querySelector('[aria-label="Route outlet"]'),'accessible dashboard regions');
      const registered={route_id:'extension.smoke',surface:'web_dashboard',path_pattern:'/s/web_dashboard/smoke'};
      r.unmount(); const probe=DamarUIRuntime.boot(document,window,{routes:[...r.router.routes,registered]});
      probe.router.navigate(registered.path_pattern);assert(probe.router.current.route===registered,'canonical registry identity');assert(document.querySelector('.damar-route-outlet').dataset.routeId==='extension.smoke','registered outlet');
      probe.router.navigate('/s/web_dashboard/entity/project/p1');assert(probe.router.current.route.route_id==='entity.generic','canonical entity route');assert(document.querySelector('.damar-route-outlet').dataset.routeId==='entity.generic','entity outlet');
      probe.applyTokens({'surface.void':'#123456'});assert(getComputedStyle(document.querySelector('main')).backgroundColor==='rgb(18, 52, 86)','canonical changed token reaches rendered shell');
      const tokenCount=[...document.documentElement.style].filter(n=>n.startsWith('--damar-')).length;assert(tokenCount===33,'all W3 tokens');
      probe.router.navigate('/s/idle_presence');probe.setState({mission:{state:'RUNNING'},securityAlert:true});assert(document.querySelector('.damar-state').textContent==='SECURITY_ALERT','W3 priority to rendered state');
      probe.setState({approval:{state:'PENDING'}});assert(document.querySelector('.damar-state').textContent==='WAITING_FOR_AUTHORITY','authority state');probe.unmount();
      const add=window.addEventListener.bind(window),remove=window.removeEventListener.bind(window),active=new Set(),identities=[],wrappers=new Map();let callbacks=0;
      window.addEventListener=(t,h,o)=>{if(t==='popstate'){active.add(h);identities.push(h);if(!wrappers.has(h))wrappers.set(h,e=>{callbacks++;h(e)});add(t,wrappers.get(h),o)}else add(t,h,o)};
      window.removeEventListener=(t,h,o)=>{if(t==='popstate'){active.delete(h);remove(t,wrappers.get(h),o)}else remove(t,h,o)};
      const life=DamarUIRuntime.boot(document,window);life.mount();life.mount();assert(active.size===1,'duplicate mount');life.unmount();life.unmount();assert(active.size===0,'unmount listeners');window.dispatchEvent(new PopStateEvent('popstate'));assert(callbacks===0,'post-unmount popstate');
      life.router.navigate('/s/web_dashboard');life.setState({presence:'thinking'});assert(document.querySelector('#app').children.length===0,'post-unmount public mutation');
      life.mount();window.dispatchEvent(new PopStateEvent('popstate'));assert(callbacks===1&&active.size===1,'remount count');assert(identities[0]===identities[1],'stable identity');life.unmount();
      return {status:'PASS',nativeDefaultApiClient:true,nativeFetchRepetitions:10,illegalInvocations:0,httpError:true,networkError:true,abort:true,timeout:true,canonicalRouter:true,renderedToken:true,tokenCount,stateBinding:true,postUnmountMutations:0,postUnmountCallbacks:0,remountCallbacks:callbacks,activeListeners:active.size};
    })()`});
    if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));console.log(JSON.stringify(result.result.value));
  } finally { page?.socket.close(); if(browser){await browser.call('Browser.close').catch(()=>{});browser.socket.close();}child.kill();server.close(); }
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});

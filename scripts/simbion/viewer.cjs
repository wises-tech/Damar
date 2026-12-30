// Local-only integration runner. No owner token crosses into Chromium.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const readline = require('node:readline');
const src = path.resolve(__dirname, '../../apps/desktop/src/presence');
const html = fs.readFileSync(path.join(src, 'renderer/idle_present.html'),'utf8');
const parent = html.slice(html.indexOf('function watchSimbionCamera('),html.indexOf('    watchSimbionCamera(canonicalAdapter,'));
if (!parent.startsWith('function watchSimbionCamera(')) throw Error('Presence glue absent');
const bundle = fs.readFileSync(process.env.SC_VIEWER_BUNDLE,'utf8');
const cesium = process.env.SC_CESIUM;
const route = '/api/r9/simbion/camera';
const secret = crypto.randomBytes(18).toString('hex');
async function local(callback) {
  const server = http.createServer(callback);
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
}
(async () => {
  const input = readline.createInterface({input:process.stdin});
  const [line] = await once(input,'line');
  const {port, bearer} = JSON.parse(line);
  let launched = false;
  let injected, viewer;
  const shell = await local(async (req,res) => {
    if (req.url === '/'+secret) {
      res.setHeader('Content-Type','text/html');
      return res.end('<iframe id="frame" width="800" height="460" src="'+viewer+'/'+secret+'"></iframe><script>'+
        parent+';const adapter={request:async(path,method,data)=>{const r=await fetch("/'+secret+'/relay",{method,body:JSON.stringify(data)});return {ok:r.ok,data:await r.json()}}};'+
        'addEventListener("message", e=>{if(e.origin==="'+viewer+'"&&e.data?.setup) fetch("/'+secret+'/setup",{method:"POST",body:JSON.stringify(e.data)})});'+
        'watchSimbionCamera(adapter,()=>window.ready?document.querySelector("#frame").contentWindow:null,"'+viewer+'");'+
        'addEventListener("message",e=>{if(e.origin==="'+viewer+'"&&e.data?.setup==="ready")window.ready=true});</script>');
    }
    if (req.method!=='POST'||req.headers.origin!==shell) {res.writeHead(403);return res.end()}
    let body='';
    for await(const d of req){body+=d;if(body.length>4096){res.writeHead(400);return res.end()}}
    if (req.url==='/'+secret+'/setup') {
      const event=JSON.parse(body);
      if (!launched) {launched=true;console.log(JSON.stringify(event))}
      return res.end('{}');
    }
    if (req.url!=='/'+secret+'/relay'){res.writeHead(404);return res.end()}
    try{
      const api=await fetch('http://127.0.0.1:'+port+route,{method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer},body});
      res.writeHead(api.status);
      if(!api.ok) console.error('relay status',api.status);
      return res.end(await api.text());
    }catch{res.writeHead(503);return res.end('{}')}
  });
  process.env.DAMAR_CORE_PORT=String(new URL(shell).port);
  injected=require(path.join(src,'gods-eye-bridge.cjs')).DAMAR_UNIFY_SCRIPT;
  viewer=await local((req,res)=>{
    if (req.url==='/'+secret) {
      res.setHeader('Content-Type','text/html');
      res.setHeader('Content-Security-Policy',"default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:; connect-src 'self' blob: data:");
      return res.end('<style>html,body,#map{margin:0;width:100%;height:100%}</style><div id="map"></div><div id="credits"></div>'+
        '<link href="/cesium/Widgets/widgets.css" rel="stylesheet"><script>window.CESIUM_BASE_URL="/cesium/";'+
        'const ready=(setup,detail)=>parent.postMessage({setup,detail},"'+shell+'");'+
        'window.onerror=(m)=>{ready("error",String(m).slice(0,130))};</script>'+
        '<script src="/cesium/Cesium.js"></script><script>const module={exports:{}},require=()=>Cesium;</script>'+
        '<script src="/app.js"></script>'+injected+
        '<script>try{const viewer=module.exports.createApplicationViewer({container:document.getElementById("map"),creditContainer:document.getElementById("credits"),msaa:1});'+
        'window.__godsEyeView={viewer};viewer.scene.skyBox.show=false;viewer.scene.globe.show=true;'+
        'viewer.scene.postRender.addEventListener(function first(){viewer.scene.postRender.removeEventListener(first);ready("ready",Cesium.VERSION)});'+
        '}catch(e){ready("error",String(e.stack).slice(0,320))}</script>');
    }
    if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle)}
    if(/^\/cesium\/[\w/.-]+$/.test(req.url)&&!req.url.includes('..')){
      const file=path.join(cesium,req.url.slice(8));
      if(fs.existsSync(file)&&fs.statSync(file).isFile()){
        if(file.endsWith('.js'))res.setHeader('Content-Type','application/javascript');
        if(file.endsWith('.css'))res.setHeader('Content-Type','text/css');
        return fs.createReadStream(file).pipe(res);
      }
    }
    res.writeHead(404);res.end();
  });
  const child=spawn(process.env.SC_CHROMIUM,['--use-gl=angle','--use-angle=swiftshader',
      '--disable-dev-shm-usage','--no-first-run','--disable-background-networking',
      '--user-data-dir='+process.env.SC_PROFILE,shell+'/'+secret],{stdio:['ignore','ignore','inherit']});
  const stop=()=>{child.kill();setTimeout(()=>process.exit(),400)};
  input.once('close',stop);
  child.once('exit',()=>process.exit());
  setTimeout(stop,35000);
})().catch(e=>{console.error(String(e));process.exit(1)});

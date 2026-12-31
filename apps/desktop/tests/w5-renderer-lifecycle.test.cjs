'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PassThrough}=require('node:stream');
const {once}=require('node:events');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {W5Input}=require('../src/cli/w5-input.cjs');
function harness(){
 const input=new PassThrough(),output=new PassThrough();let text='';
 input.isRaw=false;input.setRawMode=value=>{input.isRaw=value;};
 output.columns=120;output.rows=40;output.on('data',chunk=>{text+=chunk.toString();});
 const tui=new W5Input({input,output});tui.language='id';  // these journeys assert the Indonesian strings; English is the product default
 return {tui,input,output,text:()=>text};
}
test('actual renderer child failure restores raw mode and closes without redraw recursion',{timeout:10000},async()=>{
 const h=harness();
 try{
  const failed=once(h.tui,'rendererFailure');
  const ended=once(h.tui.renderer,'close');
  h.tui.renderer.kill();
  const [code]=await failed;await ended;
  assert.equal(code,'W5_RENDERER_EXITED');assert.equal(h.tui.closed,true);assert.equal(h.input.isRaw,false);
  assert.ok(h.text().includes('\x1b[?1049l'));assert.ok(h.text().includes('terminal restored'));
  const before=h.text();h.tui.render();assert.equal(h.text(),before);
 }finally{h.tui.close();h.input.destroy();h.output.destroy();}
});
test('renderer cursor protocol preserves astral character prefix in actual Python frame',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  h.tui.editor.insert('A😀B');h.tui.editor.left();
  const frame=once(h.tui.protocol,'line');h.tui.render();
  const [line]=await frame;const result=JSON.parse(line);
  assert.equal(result.ok,true);
  const plain=result.frame.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
  // Classic conhost fonts lack U+258F, so the renderer swaps the caret
  // glyph to \u2502 there; either marker proves the astral prefix is intact.
  assert.ok(plain.includes('A😀▏B') || plain.includes('A😀\u2502B'));
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('original renderer clamps excess transcript scroll and Ctrl+Home/End use native bounds',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  h.tui.messages=[{role:'assistant',text:Array.from({length:100},(_,i)=>'Row '+i).join('\n')}];
  h.tui.scroll=100000;
  const frame=once(h.tui.protocol,'line');h.tui.render();
  const [line]=await frame,result=JSON.parse(line);
  assert.equal(result.ok,true);assert.ok(result.scrollLimit>0);assert.equal(result.scroll,result.scrollLimit);
  h.tui.onKey('',{ctrl:true,name:'home'});assert.equal(h.tui.scroll,result.scrollLimit);
  h.tui.onKey('',{ctrl:true,name:'end'});assert.equal(h.tui.scroll,0);
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('reverse search uses original modal frame, Enter accepts draft without execution',{timeout:10000},async()=>{
 const h=harness();let submissions=0;h.tui.on('line',()=>submissions++);
 try{
  await once(h.tui.protocol,'line');h.tui.editor.remember('status');h.tui.editor.insert('draft😀');
  const frame=once(h.tui.protocol,'line');h.tui.onKey('',{ctrl:true,name:'r'});
  const [line]=await frame,result=JSON.parse(line);
  assert.ok(result.frame.includes('Session history search'));assert.equal(h.tui.editor.text,'status');
  h.tui.onKey('',{name:'escape'});assert.equal(h.tui.editor.text,'draft😀');
  h.tui.onKey('',{ctrl:true,name:'r'});h.tui.onKey('',{name:'return'});
  assert.equal(h.tui.editor.text,'status');assert.equal(submissions,0);assert.equal(h.tui.search,null);
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('actual original theme picker applies palette without changing draft or dispatching',{timeout:10000},async()=>{
 const h=harness();let submissions=0;h.tui.on('line',()=>submissions++);
 try{
  await once(h.tui.protocol,'line');h.tui.editor.insert('draft😀');
  const {applyAppearance,parseAppearance}=require('../src/cli/appearance.cjs');
  const frame=once(h.tui.protocol,'line');applyAppearance(h.tui,parseAppearance('/themes'));
  const [line]=await frame;assert.ok(JSON.parse(line).frame.includes('Pilih Theme Warna Damar TUI'));
  h.tui.pick.index=h.tui.pick.choices.indexOf('emerald');
  const applied=once(h.tui.protocol,'line');h.tui.onKey('',{name:'return'});
  assert.equal(JSON.parse((await applied)[0]).theme,'emerald');
  assert.equal(h.tui.editor.text,'draft😀');assert.equal(submissions,0);
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('native Settings Control Center and all five reference themes render through the original Python TUI',{timeout:15000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  h.output.columns=160;
  require('../src/cli/appearance.cjs').openSettings(h.tui);await new Promise(r=>setTimeout(r,50));
  let frame=once(h.tui.protocol,'line');h.tui.render();let [line]=await frame;let result=JSON.parse(line);
  assert.equal(result.ok,true);assert.match(result.frame,/Pusat Kontrol Pengaturan DAMAR CLI/);
  assert.ok(result.hitboxes.some(b=>b.field==='@section3'),'section navigation is clickable');h.tui.settingsCenter=null;
  for(const theme of ['damar-ember','damar-holo','cyberpunk','tokyonight','emerald']){
    h.tui.pick=null;h.tui.theme=theme;h.tui.hud={runtime:{state:'ONLINE'},jobs:{state:'NOT_QUERIED'},catalogs:{mcp:{state:'NOT_QUERIED'},plugins:{state:'NOT_QUERIED'},tools:{state:'NOT_QUERIED'},skills:{state:'UNAVAILABLE'}},operation:{state:'NOT_QUERIED'},subagents:{state:'UNAVAILABLE'},diff:{state:'NO_VERIFIED_DIFF'}};
   frame=once(h.tui.protocol,'line');h.tui.render();[line]=await frame;result=JSON.parse(line);
   assert.equal(result.ok,true,theme);assert.equal(result.theme,theme);assert.match(result.frame,/Capabilities/);assert.match(result.frame,/Context/);
  }
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('native resize records update renderer dimensions even when stdout dimensions lag',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');h.output.columns=80;h.output.rows=24;
  const frame=once(h.tui.protocol,'line');h.tui.onNativeEvent({kind:'resize',width:160,height:50});
  const result=JSON.parse((await frame)[0]);
  assert.equal(h.output.columns,160);assert.equal(h.output.rows,50);
  assert.equal(result.cols,160);assert.equal(result.rows,50);
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('settings catalog controls dispatch only their canonical read-only list commands',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  const {applyAppearance,parseAppearance}=require('../src/cli/appearance.cjs');
  for(const command of ['mcp list','plugins list','tools list','agents list']){
   applyAppearance(h.tui,parseAppearance('/settings'));
   const center=h.tui.settingsCenter;center.focus=center.focusable().findIndex(f=>f.command===command);
   assert.notEqual(center.focus,-1,command);
   const dispatched=once(h.tui,'line');h.tui.onKey('',{name:'return'});
   assert.deepEqual(await dispatched,[command]);assert.equal(h.tui.settingsCenter,null);
  }
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('tools catalog HUD renders bounded count and truncation marker',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');h.output.columns=160;h.output.rows=60;h.tui.sidebarEnabled=true;
  const {createHud,updateHud,projection}=require('../src/cli/hud-state.cjs');
  const hud=createHud();updateHud(hud,'tools',{state:'READ_ONLY',namespace:'tools',data:{total:200,tools:Array.from({length:64},(_,i)=>({id:`tool_${i}`})),truncated:true}});
  h.tui.hud=projection(hud);const frame=once(h.tui.protocol,'line');h.tui.render();
  const result=JSON.parse((await frame)[0]);const plain=result.frame.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
  assert.ok(plain.includes('tools    200 · 64 shown +'),plain.split('\n').filter(line=>line.includes('tools')).join('\n'));
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('Pandawa Live HUD renders Core-read agents and an explicit unavailable state',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  h.output.columns=160;
  h.tui.sidebarEnabled=true;
  const {createHud,updateHud,projection}=require('../src/cli/hud-state.cjs');
  const hud=createHud();updateHud(hud,'agents',{state:'READ_ONLY',namespace:'agents',data:{agents:[{id:'puntadewa',label:'Puntadewa',state:'ONLINE'},{id:'sadewa',label:'Sadewa',state:'OFFLINE'}]}});
  h.tui.hud=projection(hud);
  let frame=once(h.tui.protocol,'line');h.tui.render();let [line]=await frame;
  assert.match(JSON.parse(line).frame,/Pandawa\s+1\/2 online/);assert.match(JSON.parse(line).frame,/Puntadewa · ONLINE/);
  updateHud(hud,'agents',{state:'UNAVAILABLE',reason:'CORE_AUTHORIZATION_REQUIRED'});h.tui.hud=projection(hud);
  frame=once(h.tui.protocol,'line');h.tui.render();[line]=await frame;
  assert.match(JSON.parse(line).frame,/Pandawa\s+UNAVAILABLE/);
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('blocked terminal output coalesces frames and preserves latest draft',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  const originalWrite=h.output.write.bind(h.output);let block=true,writes=0;
  h.output.write=function(...args){writes++;originalWrite(...args);return !block;};
  const response=once(h.tui.protocol,'line');h.tui.render();await response;
  assert.equal(h.tui.outputBlocked,true);const blockedWrites=writes;
  for(let i=0;i<50;i++){h.tui.editor.replace('latest '+i);h.tui.render();}
  assert.equal(writes,blockedWrites);assert.equal(h.tui.editor.text,'latest 49');
  block=false;const resumed=once(h.tui.protocol,'line');h.output.emit('drain');
  assert.ok(JSON.parse((await resumed)[0]).frame.includes('latest 49'));assert.equal(h.tui.outputBlocked,false);
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('original context rail receives actual session token receipt totals',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  const {SessionUsage}=require('../src/cli/usage.cjs');h.tui.usage=new SessionUsage();
  h.tui.usage.begin('synthetic-receipt');h.tui.usage.record('synthetic-receipt',{input_tokens:123,output_tokens:45});
  h.output.columns=140;const next=once(h.tui.protocol,'line');h.tui.render();
  const frame=JSON.parse((await next)[0]).frame;assert.ok(frame.includes('tokens'));assert.ok(frame.includes('123'));assert.ok(frame.includes('45'));
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('original selection geometry survives renderer frames and wheel scroll',{timeout:10000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');h.tui.print('synthetic transcript selection row\nsecond selectable row');
  await once(h.tui.protocol,'line');
  const begin=once(h.tui.protocol,'line');h.tui.onNativeEvent({kind:'mouse_down',x:8,y:15});
  const response=JSON.parse((await begin)[0]);assert.equal(response.ok,true);assert.equal(response.selectionActive,true);
  const move=once(h.tui.protocol,'line');h.tui.onNativeEvent({kind:'mouse_move',x:20,y:16});
  assert.equal(JSON.parse((await move)[0]).ok,true);
  const wheel=once(h.tui.protocol,'line');h.tui.onNativeEvent({kind:'wheel',delta:1});
  const scrolled=JSON.parse((await wheel)[0]);assert.equal(scrolled.ok,true);assert.equal(scrolled.selectionActive,true);
 }finally{const closed=once(h.tui.renderer,'close');h.tui.close();await closed;h.input.destroy();h.output.destroy();}
});
test('NO_COLOR and TERM=dumb remove color styling without breaking the original frame',()=>{
 const root=path.resolve(__dirname,'..'),renderer=path.join(root,'src/cli/w5-renderer.py');
 const prototype=path.join(root,'w5-cli');
 for(const env of [{NO_COLOR:'1',TERM:'xterm-256color'},{NO_COLOR:'',TERM:'dumb'}]){
  const run=spawnSync('python',['-B',renderer,'--prototype',prototype],{input:JSON.stringify({cols:120,rows:40,messages:[{role:'assistant',text:'plain fallback fixture'}]})+'\n',encoding:'utf8',timeout:10000,env:{...process.env,...env,PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'}});
  assert.equal(run.status,0,run.stderr);const response=JSON.parse(run.stdout.trim());
  assert.equal(response.ok,true);assert.match(response.frame,/plain fallback fixture/);assert.doesNotMatch(response.frame,/\x1b\[[0-9;]*m/);
 }
});
test('compact viewport preserves original prompt inside a 20x8 terminal',()=>{
 const root=path.resolve(__dirname,'..'),renderer=path.join(root,'src/cli/w5-renderer.py');
 const prototype=path.join(root,'w5-cli');
 const run=spawnSync('python',['-B',renderer,'--prototype',prototype],{input:JSON.stringify({cols:20,rows:8,draft:'draft stays visible'})+'\n',encoding:'utf8',timeout:10000,env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'}});
 assert.equal(run.status,0,run.stderr);const response=JSON.parse(run.stdout.trim());
 assert.equal(response.ok,true);assert.equal(response.cols,20);assert.equal(response.rows,8);
 const plain=response.frame.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
 assert.ok(plain.split(/\r?\n/).every(line=>[...line].length<=20));assert.ok(plain.includes('draft stay'));
});
test('Python renderer child receives no application credentials or unrelated environment variables',()=>{
 const {restrictedChildEnvironment}=require('../src/cli/child-environment.cjs');
 const env=restrictedChildEnvironment({PATH:'C:\\Python',SystemRoot:'C:\\Windows',DAMAR_TOKEN:'never-forward',CORE_SECRET:'never-forward',TERM:'xterm-256color',NO_COLOR:'1'});
 assert.equal(env.PATH,'C:\\Python');assert.equal(env.SystemRoot,'C:\\Windows');
 assert.equal(env.TERM,'xterm-256color');assert.equal(env.NO_COLOR,'1');
 assert.equal(Object.hasOwn(env,'DAMAR_TOKEN'),false);assert.equal(Object.hasOwn(env,'CORE_SECRET'),false);
});

test('mouse in Settings: wheel moves the focus, click on a rendered control activates exactly it, approval modal ignores clicks',{timeout:15000},async()=>{
 const h=harness();
 try{
  await once(h.tui.protocol,'line');
  const {applyAppearance,parseAppearance}=require('../src/cli/appearance.cjs');
  applyAppearance(h.tui,parseAppearance('/settings'));
  await once(h.tui.protocol,'line');await new Promise(r=>setTimeout(r,50));
  const c=h.tui.settingsCenter,first=c.current().id;
  h.tui.onNativeEvent({kind:'wheel',delta:-1});assert.notEqual(c.current().id,first);
  h.tui.onNativeEvent({kind:'wheel',delta:1});assert.equal(c.current().id,first);
  const frameOf=async()=>{const f=once(h.tui.protocol,'line');h.tui.render();await f;};
  await frameOf();
  const y=h.tui.lastRows.findIndex(row=>row.includes('Muat katalog MCP (mcp list)'));
  assert.ok(y>=0,'button visible in the rendered form');assert.ok(h.tui.hitboxes.some(b=>b.field==='act-mcp'&&b.y===y),'renderer hitbox on that row');
  const dispatched=once(h.tui,'line');
  h.tui.onNativeEvent({kind:'mouse_down',x:h.tui.lastRows[y].indexOf('Muat katalog MCP')+2,y,button:'left'});
  assert.deepEqual(await dispatched,['mcp list']);assert.equal(h.tui.settingsCenter,null);
  // A toggle changes the draft by mouse; the change applies only on the Apply button (also clicked).
   applyAppearance(h.tui,parseAppearance('/settings'));await new Promise(r=>setTimeout(r,50));await h.tui.settingsCenter.click({field:'@section3'});await frameOf();
  const y2=h.tui.lastRows.findIndex(row=>row.includes('Animasi Api Damar'));assert.ok(y2>=0);
  h.tui.onNativeEvent({kind:'mouse_down',x:h.tui.lastRows[y2].indexOf('Animasi Api Damar')+1,y:y2,button:'left'});await new Promise(r=>setTimeout(r,20));
  assert.equal(h.tui.settingsCenter.draft.flame,false);assert.notEqual(h.tui.bannerMode,'static');
   await h.tui.settingsCenter.click({field:'@section5'});await frameOf();
    const y3=h.tui.lastRows.findIndex(row=>/ Terapkan /.test(row));assert.ok(y3>=0,'Apply button visible inside Card 6');
  h.tui.onNativeEvent({kind:'mouse_down',x:h.tui.lastRows[y3].indexOf('Terapkan')+1,y:y3,button:'left'});await new Promise(r=>setTimeout(r,50));
  assert.equal(h.tui.bannerMode,'static','Apply applied the drafted toggle');
  // No control may be activated by mouse while the Owner approval modal is up.
   await h.tui.settingsCenter.click({field:'@section2'});await frameOf();
   const y4=h.tui.lastRows.findIndex(row=>row.includes('Muat katalog MCP (mcp list)'));assert.ok(y4>=0);
  h.tui.approval={binding:{action:'approve'},index:0};
  let emitted=false;h.tui.once('line',()=>{emitted=true;});
  h.tui.onNativeEvent({kind:'mouse_down',x:h.tui.lastRows[y4].indexOf('Muat katalog MCP')+2,y:y4,button:'left'});
  await new Promise(r=>setTimeout(r,100));
  assert.equal(emitted,false);assert.ok(h.tui.settingsCenter);
  h.tui.approval=null;
 }finally{h.tui.close();h.input.destroy();h.output.destroy();}
});

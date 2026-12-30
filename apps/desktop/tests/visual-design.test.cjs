'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// Design-composition contract against the real renderer: colour emitted, viewport filled, Live HUD rail per width,
// intro, gear, six-card Settings + hitboxes. NO_COLOR is removed on purpose: the Owner's terminal does not set it.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),path=require('node:path'),readline=require('node:readline');
const {restrictedChildEnvironment}=require('../src/cli/child-environment.cjs');
const root=path.join(__dirname,'..');
function renderer(){
 const env=restrictedChildEnvironment();delete env.NO_COLOR;
 const child=spawn('python',['-u',path.join(root,'src/cli/w5-renderer.py'),'--prototype',path.join(root,'prototype-w5-cli/20261114-000108')],{env,stdio:['pipe','pipe','ignore']});
 const lines=readline.createInterface({input:child.stdout});const queue=[];lines.on('line',l=>queue.shift()?.(JSON.parse(l)));
 return {frame:state=>new Promise(r=>{queue.push(r);child.stdin.write(JSON.stringify({messages:[],draft:'',theme:'damar-ember',bannerMode:'flame',sidebarEnabled:true,hud:{viewState:'INTRO'},language:'id',...state})+'\n');}),close:()=>child.kill()};
}
const plain=f=>f.replace(/\x1b\[[0-9;?]*[A-Za-z]/g,'').split(/\r?\n/);
// Terminal cells (all glyphs used here are single-cell; verified in real WT/conhost screenshots).
const cells=l=>[...l].length;
test('individual response, tool, diff and Pandawa controls preserve the global details toggle',{timeout:30000},async()=>{
 const r=renderer();
 try{
  const messages=[
   {role:'user',text:'inspect'},
   {role:'assistant',kind:'response',text:Array.from({length:12},(_,i)=>`answer ${i}`).join('\n')},
   {role:'assistant',kind:'outcome',ok:true,text:'exit 0',output:Array.from({length:10},(_,i)=>`tool line ${i}`).join('\n')},
   {role:'assistant',kind:'diff',path:'a.txt',diff:{added:5,removed:0,hunks:[{lines:Array.from({length:5},(_,i)=>({t:'+',n:i+1,text:`diff line ${i}`}))}]}},
   {role:'assistant',kind:'pandawa',state:'COMPLETED',worker:'sadewa',task:'review',output:Array.from({length:8},(_,i)=>`agent line ${i}`).join('\n')}
  ];
  const base={cols:180,rows:60,hud:{viewState:'DONE'},messages};
  const initial=await r.frame(base),initialText=plain(initial.frame).join('\n');
  assert.ok(initial.hitboxes.filter(h=>Number.isInteger(h.block)).length>=4);
  assert.ok(initialText.includes('answer 11')&&!initialText.includes('tool line 9')&&!initialText.includes('agent line 7'));
  const toggled=plain((await r.frame({...base,blockExpanded:{'1':false,'2':true,'3':true,'4':true}})).frame).join('\n');
  assert.ok(!toggled.includes('answer 11')&&toggled.includes('tool line 9')&&toggled.includes('diff line 4')&&toggled.includes('agent line 7'));
  const global=plain((await r.frame({...base,details:true})).frame).join('\n');
  assert.ok(global.includes('tool line 9')&&global.includes('agent line 7'));
 }finally{r.close();}
});
test('intro, gear, colour and Live HUD rail render at maximized size and fill the viewport',{timeout:30000},async()=>{
 const r=renderer();
 try{
  for(const [cols,rows] of [[200,56],[400,150]]){
   const res=await r.frame({cols,rows});assert.equal(res.ok,true);
   const lines=plain(res.frame);
   assert.equal(lines.length,rows,'frame fills every row');assert.ok(lines.every(l=>cells(l)===cols-1),'frame fills every column (W5 keeps the last cell free to avoid terminal auto-wrap)');
   assert.ok((res.frame.match(/38;2;/g)||[]).length>100,'truecolor styles are emitted');
   assert.ok(res.frame.includes('38;2;234;192;113'),'primary gold #eac071 is used');
   const text=lines.join('\n');
   for(const marker of ['D A M A R','Super AI Agent','Setup AI URL & Key','Susun To-Do Plan','Setting','Context','Capabilities','mode     ask (setujui per aksi)'])assert.ok(text.includes(marker),marker);
   assert.ok(lines.slice(0,4).some(l=>/workspace +ask +│ +branch +\S.* +│ +Setting +│/.test(l))&&!text.includes('⚙')&&!text.includes('[settings]'),'header button is the plain label "Setting" (Owner decision)');
   assert.equal(res.introActive,true);
  }
  const noticed=plain((await r.frame({cols:200,rows:56,notice:'New here? Type help'})).frame).join('\n');
  assert.ok(noticed.includes('Enter kirim')&&noticed.includes('New here? Type help'),'footer notice never hides the key hints (Indonesian default)');
  const english=plain((await r.frame({cols:200,rows:56,language:'en'})).frame).join('\n');
  assert.ok(english.includes('Enter send')&&english.includes('Build a to-do plan')&&english.includes('ask · Owner approval per action'),'English UI on request');
  const indonesian=plain((await r.frame({cols:200,rows:56})).frame).join('\n');
  assert.ok(indonesian.includes('Susun To-Do Plan')&&indonesian.includes('ask · persetujuan Owner per aksi')&&!indonesian.includes('Enter send'),'Indonesian is the default UI');
  const restore='Restored from profile: provider offline-fixture-b, model damar-offline-fixture-b-mini';
  const restored=plain((await r.frame({cols:140,rows:44,notice:restore})).frame).join('\n');
  assert.ok(restored.includes(restore)&&restored.includes('Enter kirim'),'restore notice fully readable in the intro, key hints kept');
  const after=plain((await r.frame({cols:200,rows:56,notice:'themes emerald applied (saved to profile)',messages:[{role:'user',text:'themes emerald'}]})).frame).join('\n');
  assert.ok(after.includes('themes emerald applied (saved to profile)'),'after the intro the notice leads the footer');
  const busy=await r.frame({cols:200,rows:56,busy:true,messages:[{role:'user',text:'diagnostic'}],hud:{viewState:'BUSY'}});
  assert.ok(!plain(busy.frame).join('\n').includes('D A M A R'),'intro leaves once the conversation starts');assert.equal(busy.introActive,false);
 }finally{r.close();}
});
test('Owner approval card describes the actual action, never plan wording for a sub-agent or provider change',{timeout:30000},async()=>{
 const r=renderer();
 try{
  const run=plain((await r.frame({cols:160,rows:48,language:'en',approval:{action:'subagent run',planId:'janaka',version:1,index:1}})).frame).join('\n');
  assert.ok(run.includes('Start sub-agent janaka')&&run.includes('Core Pandawa')&&!run.includes('plan version'),'sub-agent card');
  const prov=plain((await r.frame({cols:160,rows:48,language:'en',approval:{action:'provider use',planId:'offline-fixture-b/damar-offline-fixture-b-mini',version:1,index:1}})).frame).join('\n');
  assert.ok(prov.includes('Switch provider/model to offline-fixture-b')&&!prov.includes('plan version'),'provider card');
  const plan=plain((await r.frame({cols:160,rows:48,language:'en',approval:{action:'approve',planId:'p-1',version:3,index:1}})).frame).join('\n');
  assert.ok(plan.includes('plan version 3'),'plan actions keep plan scope');
  const runId=plain((await r.frame({cols:160,rows:48,approval:{action:'subagent run',planId:'janaka',version:1,index:1}})).frame).join('\n');
  assert.ok(runId.includes('Jalankan sub-agent janaka')&&!runId.includes('plan versi'),'Indonesian sub-agent card (default)');
 }finally{r.close();}
});
test('response boxes fit the main column between 110 and 131 columns (rail shown): border intact, no ellipsis',{timeout:30000},async()=>{
 const r=renderer();
 try{
  for(const cols of [110,120,131,140]){
   const lines=plain((await r.frame({cols,rows:30,hud:{viewState:'DONE'},messages:[{role:'user',text:'subagent list'},{role:'assistant',text:'◆ Damar · subagent · READ_ONLY\n  outputPreview  '+'x'.repeat(200)}]})).frame);
   const rows=lines.filter(l=>l.includes('◆ Damar · subagent'));
   assert.equal(rows.length,1,cols+' box row present');
   assert.match(rows[0],/READ_ONLY +│ +│/,cols+' box right border intact before the rail');
   // Text is wrapped at the box body width, never cut: every word of a long status line survives.
   const status=plain((await r.frame({cols,rows:30,hud:{viewState:'DONE'},messages:[{role:'user',text:'diagnostic'},{role:'assistant',text:'RUNNING 1278af27-b661-4574-be05-71c663a0fc3c owned diagnostic ready; Esc interrupts. '+'word '.repeat(30)}]})).frame);
   const first=status.findIndex(l=>l.includes('RUNNING 1278af27')),last=status.findIndex((l,i)=>i>first&&l.includes('╰'));
   const boxRows=first>=0&&last>first?status.slice(first,last):[];
   assert.ok(boxRows.length>=2,cols+' wrapped box rows present');
   assert.ok(!boxRows.some(l=>l.split('│').slice(0,4).join('│').includes('…')),cols+' no ellipsis inside response boxes');
   assert.ok(status.join(' ').includes('Esc')&&status.join(' ').includes('interrupts.'),cols+' wrapped words intact');
  }
 }finally{r.close();}
});
test('session picker: searchable rows and a hint that says Enter opens the session (both languages)',{timeout:30000},async()=>{
 const r=renderer();
 try{
  const pick={kind:'session',title:'Pilih sesi (ketik untuk mencari)  cari: plan',choices:['plan review · 2026-11-15 10:00 · C:\\work · - · tersimpan'],index:0};
  const id=plain((await r.frame({cols:160,rows:40,messages:[{role:'user',text:'/sessions'}],pick})).frame).join('\n');
  assert.ok(id.includes('cari: plan')&&id.includes('plan review')&&id.includes('Enter buka sesi')&&!id.includes('inserts draft'),'Indonesian session picker');
  const en=plain((await r.frame({cols:160,rows:40,language:'en',messages:[{role:'user',text:'/sessions'}],pick})).frame).join('\n');
  assert.ok(en.includes('Enter opens the session')&&!en.includes('inserts draft'),'English session picker');
 }finally{r.close();}
});
test('responsive rail: shown from 110 columns, compact HUD footer below that',{timeout:30000},async()=>{
 const r=renderer();
 try{
  assert.ok(plain((await r.frame({cols:120,rows:40})).frame).join('\n').includes('Capabilities'));
  const narrow=plain((await r.frame({cols:100,rows:36})).frame);
  assert.ok(!narrow.join('\n').includes('Capabilities'));assert.ok(narrow.some(l=>l.includes('HUD INTRO')),'compact HUD in footer');
 }finally{r.close();}
});
test('dockable HUD uses left by default, right, bottom after composer and hints, or hidden', {timeout:30000}, async()=>{
 const r=renderer();
 try{
  const base={cols:140,rows:44,messages:[{role:'user',text:'hello'}],draft:'draft marker'};
  const left=plain((await r.frame(base)).frame), right=plain((await r.frame({...base,hudPosition:'right'})).frame);
  assert.ok(left.find(l=>l.includes('Context')).indexOf('Context')<40,'left default');
  assert.ok(right.find(l=>l.includes('Context')).indexOf('Context')>90,'right position');
   const bottom=plain((await r.frame({...base,hudPosition:'bottom'})).frame);
   const hudAt=bottom.findIndex(l=>l.includes('Context')), composerAt=bottom.findIndex(l=>l.includes('draft marker'));
   const hintsAt=bottom.findIndex(l=>l.includes('Enter kirim'));
   assert.ok(composerAt>=0&&hintsAt>composerAt&&hudAt>hintsAt,'composer and keyboard hints above bottom HUD');
   assert.ok(bottom[hudAt].includes('Capabilities')&&bottom[hudAt].includes('Plan')&&bottom[hudAt].includes('Pandawa')&&bottom[hudAt].includes('Changes'),'bottom HUD has separate horizontal section columns');
   assert.ok(bottom.slice(hudAt).every(line=>cells(line)===139),'bottom HUD rows fit the resized terminal width');
   const narrow=plain((await r.frame({...base,cols:100,rows:32,hudPosition:'bottom'})).frame);
   const narrowText=narrow.join('\n');
   for(const section of ['Context','Capabil','Plan','Pandawa','Changes'])assert.ok(narrowText.includes(section),'narrow bottom HUD retains '+section);
   const tiny=plain((await r.frame({...base,cols:20,rows:8,hudPosition:'bottom'})).frame);
   assert.ok(tiny.every(line=>cells(line)===19),'minimum viewport stays aligned without renderer failure');
  const hidden=plain((await r.frame({...base,hudPosition:'hidden'})).frame).join('\n');
  assert.ok(!hidden.includes('Context')&&!hidden.includes('HUD '),'hidden removes HUD');
 }finally{r.close();}
});
test('drag selection on the left-rail dock copies the dragged phrase exactly (position-aware geometry)',{timeout:30000},async()=>{
 const r=renderer();
 try{
  const base={cols:140,rows:44,messages:[{role:'assistant',text:'guided overview'}],draft:''};
  const screen=plain((await r.frame(base)).frame);
  let ry=-1,rx=-1;
  screen.forEach((l,y)=>{const x=l.indexOf('guided overview');if(rx<0&&x>=0){rx=x;ry=y;}});
  assert.ok(ry>=0,'phrase visible on the left-rail dock');
  for(const release of [rx+15,rx+16]){
   const info=(await r.frame({...base,mouseEvents:[{kind:'mouse_down',x:rx,y:ry},{kind:'mouse_move',x:release,y:ry},{kind:'mouse_up',x:release,y:ry}]})).selectionInfo;
   assert.ok(info&&info.region==='body','body drag on the front-rail layout selects the transcript pane');
   assert.equal(info.textLen,15,'dragged phrase copies whole: '+'release '+(release-rx));
  }
  // A block born on the front rail reads the rail pane, never the transcript.
  const railRow=screen.findIndex((l,y)=>y>2&&l.indexOf('model')>=0&&l.indexOf('model')<30);
  assert.ok(railRow>0,'rail row visible');
  const mx=screen[railRow].indexOf('model');
  const rail=(await r.frame({...base,mouseEvents:[{kind:'mouse_down',x:mx,y:railRow},{kind:'mouse_move',x:mx+10,y:railRow},{kind:'mouse_up',x:mx+10,y:railRow}]})).selectionInfo;
  assert.ok(rail&&rail.region==='side','rail drag selects the rail pane');
  assert.ok(rail.textLen>0,'rail drag copies rail text');
 }finally{r.close();}
});
test('Settings shows a focused section with exact navigation hitboxes in both languages',{timeout:30000},async()=>{
 const r=renderer();
 try{
  const {SettingsCenter}=require('../src/cli/settings-center.cjs');
   const viewOf=language=>{const c=new SettingsCenter({language,theme:'damar-ember',bannerMode:'flame',render(){}},{});c.focusField('theme');return [c,c.view()];};
  const [c,view]=viewOf('id');
  const res=await r.frame({cols:200,rows:56,sidebarEnabled:false,settings:view});
  const lines=plain(res.frame),text=lines.join('\n');
   assert.ok(text.includes('4. Tampilan & Animasi'));
  assert.ok(text.includes('Pusat Kontrol Pengaturan DAMAR CLI')&&text.includes('[ damar-ember')&&text.includes('Animasi Api Damar'),'Indonesian Settings by default');
   for(const f of c.focusable().filter(f=>f.card===view.section))assert.ok(res.hitboxes.some(b=>b.field===f.id),'hitbox for '+f.id);
   for(let i=0;i<6;i++)assert.ok(res.hitboxes.some(b=>b.field==='@section'+i));
  assert.ok(lines.every(l=>cells(l)===199),'modal keeps frame alignment');
  const [cEn,viewEn]=viewOf('en');
  const resEn=await r.frame({cols:200,rows:56,language:'en',sidebarEnabled:false,settings:viewEn}),linesEn=plain(resEn.frame);
  assert.ok(linesEn.join('\n').includes('4. Appearance & Animation'),'English card title');
  const labels=Object.fromEntries(cEn.fields().map(f=>[f.id,f.label]));
   for(const box of resEn.hitboxes.filter(b=>b.option===undefined&&['flame','sidebar','details'].includes(b.field)))
   assert.ok(linesEn[box.y].slice(box.x0,box.x1+1).includes(labels[box.field].slice(0,12)),'hitbox covers '+box.field);
  // Small terminal: the body scrolls so the focused control stays visible; borders stay aligned.
  const small=await r.frame({cols:110,rows:30,language:'en',sidebarEnabled:false,settings:viewEn}),sl=plain(small.frame);
   assert.ok(small.hitboxes.some(b=>b.field===cEn.current().id),'focused control visible');
  assert.ok(sl.every(l=>cells(l)===109),'aligned at 110 columns');
 }finally{r.close();}
});
test('header keeps "workspace │ branch │ Setting" with a long workspace path (path shortened from the left)',{timeout:30000},async()=>{
 const r=renderer();
 try{
  const cwd=TEST_SCRATCH + '/claude-settings-20261115180321-13316-ws-with-a-long-name';
  for(const cols of [200,150,100]){
   const lines=plain((await r.frame({cols,rows:40,cwd,messages:[{role:'user',text:'x'}]})).frame);
   const row=lines.slice(0,4).find(l=>/workspace +ask +│ +branch +\S.* +│ +Setting +│/.test(l));
   assert.ok(row,'Setting label present at '+cols+' columns');
   assert.ok(cells(row)===cols-1,'row width kept at '+cols);
  }
 }finally{r.close();}
});
test('English is the default interface language when no language is set',{timeout:30000},async()=>{
 const r=renderer();
 try{
  const en=plain((await r.frame({cols:200,rows:56,language:undefined})).frame).join('\n');
  assert.match(en,/Enter send/);assert.doesNotMatch(en,/Enter kirim/);
 }finally{r.close();}
});

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {commandChoices}=require('../src/cli/discovery.cjs');
const {W5Input}=require('../src/cli/w5-input.cjs');
const {Editor}=require('../src/cli/editor.cjs');
test('discovery deduplicates known read/service names and never invents registry commands',()=>{
 const values=commandChoices({help:'help',pending:'same pending'});
 assert.equal(values.filter(x=>x==='pending').length,1);assert.ok(values.includes('approve'));assert.ok(!values.includes('plugin install'));
 assert.deepEqual(commandChoices({help:'help'},'/hel'),['help']);
});
test('original picker inserts command draft without invoking a mutation',()=>{
 const tui=Object.create(W5Input.prototype);tui.editor=new Editor();tui.render=()=>{};tui.readCommands={help:'help',status:'status'};
 tui.editor.insert('/');tui.onKey('',{name:'tab'});assert.ok(tui.pick);
 tui.pick.index=tui.pick.choices.indexOf('approve');tui.onKey('',{name:'return'});
 assert.equal(tui.editor.text,'/approve ');assert.equal(tui.pick,null);
 tui.editor.replace('/hel');tui.onKey('',{name:'tab'});assert.equal(tui.editor.text,'/help ');
});
test('command palette: Down/Up move the selection, Enter runs the selected command, a click on a row runs it',()=>{
 const make=()=>{const tui=Object.create(W5Input.prototype);tui.editor=new Editor();tui.render=()=>{};tui.readCommands={help:'help',status:'status'};tui.messages=[];tui.language='en';tui.erase=()=>{};tui.suppressLineEcho=true;tui.output={write(){},rows:40};const lines=[];tui.emit=(name,value)=>{if(name==='line')lines.push(value);return true;};return {tui,lines};};
 const {tui,lines}=make();
 tui.editor.insert('/d');const items=tui.paletteNow();assert.ok(items.length>=3,'several /d matches');
 tui.onKey('',{name:'down'});tui.onKey('',{name:'down'});tui.onKey('',{name:'up'});tui.onKey('',{name:'down'});
 assert.equal(tui.paletteIndex,2);
 tui.onKey('',{name:'return'});
 assert.equal(lines.length,1,'Enter submits once');assert.equal(lines[0].trim(),items[2].cmd,'Enter runs the selected entry, not the first');
 const second=make();second.tui.editor.insert('/d');const rows=second.tui.paletteNow();
 second.tui.lastRows=['','  '+rows[0].cmd+' x','  '+rows[1].cmd+' '.padEnd(4)+'desc'];
 assert.equal(second.tui.chromeClick({x:4,y:2}),true);
 assert.equal(second.lines[0].trim(),rows[1].cmd,'click runs the clicked row');
});
test('clicking the plain "Setting" header label opens Settings; other header text does not',()=>{
 const tui=Object.create(W5Input.prototype);tui.editor=new Editor();tui.render=()=>{};const lines=[];tui.emit=(n,v)=>{if(n==='line')lines.push(v);return true;};
 const header='│ DAMAR │ Super AI Agent'+' '.repeat(40)+'Setting  │ ╭ Context ───  │';
 tui.lastRows=['╭──╮',header];
 const x=header.indexOf('Setting');
 assert.equal(tui.chromeClick({x:x+3,y:1}),true);assert.deepEqual(lines,['settings']);
 assert.notEqual(tui.chromeClick({x:5,y:1}),true);assert.deepEqual(lines,['settings']);
});
test('frame paint: only changed rows are rewritten, drawn before clearing (no erase-then-draw flash), synchronized; resize repaints all',()=>{
 const tui=Object.create(W5Input.prototype);tui.output={columns:40,rows:3};
 const a='row one\nrow two\nrow three',b='row one\nrow TWO\nrow three';
 const first=tui.paint(a);
 assert.ok(first.startsWith('\x1b[?2026h\x1b[H')&&first.endsWith('\x1b[?2026l'),'synchronized full first paint');
 assert.ok(!first.includes('\x1b[2K'),'never erases a whole line before drawing it');
 const second=tui.paint(b);
 assert.equal(second,'\x1b[?2026h\x1b[2;1Hrow TWO\x1b[0m\x1b[K\x1b[?2026l','only the changed row, drawn then cleared to the end of line');
 assert.equal(tui.paint(b),'\x1b[?2026h\x1b[?2026l','unchanged frame writes nothing visible');
 tui.output.columns=41;assert.ok(tui.paint(b).includes('\x1b[H'),'size change repaints everything');
 tui.repaintAll=true;assert.ok(tui.paint(b).includes('\x1b[J'),'resize event repaints everything');
 tui.pendingFull=true;const full=tui.paint(b);assert.ok(full.includes('\x1b[H')&&full.includes('row one')&&!full.includes('\x1b[2K'),'an input/state frame repaints every row, still without erase-then-draw');
 assert.ok(!tui.paint(b).includes('row one'),'the next animation-tick frame paints only changed rows again');
});
test('Owner confirmation modal: mouse clicks never activate a picker row or a Settings control underneath',()=>{
 const make=()=>{const tui=Object.create(W5Input.prototype);tui.editor=new Editor();tui.render=()=>{};tui.language='en';tui.messages=[];tui.output={columns:120,rows:40};
  const seen=[];tui.emit=(n,v)=>{seen.push([n,v]);return true;};return {tui,seen};};
 // Theme picker under the modal.
 const a=make();a.tui.theme='damar-ember';a.tui.pick={kind:'theme',choices:['damar-ember','cyberpunk'],index:0};
 a.tui.lastRows=['','  damar-ember','  cyberpunk'];a.tui.hitboxes=[];a.tui.approval={binding:{action:'approve'},index:1,resolve(){}};
 a.tui.onNativeEvent({kind:'mouse_down',x:4,y:2,button:'left'});
 assert.equal(a.tui.theme,'damar-ember');assert.ok(a.tui.pick,'picker untouched');assert.ok(a.seen.every(([n])=>n!=='line'));
 // Without the modal the same click selects the row (control).
 a.tui.approval=null;a.tui.onNativeEvent({kind:'mouse_down',x:4,y:2,button:'left'});assert.equal(a.tui.theme,'cyberpunk');
 // Settings control under the modal.
 const b=make();const clicks=[];b.tui.settingsCenter={click:h=>{clicks.push(h);},wheel(){},current(){return null;},view(){return {};}};
 b.tui.hitboxes=[{y:5,x0:2,x1:30,field:'flame'}];b.tui.approval={binding:{action:'settings apply provider'},index:1,resolve(){}};
 b.tui.onNativeEvent({kind:'mouse_down',x:5,y:5,button:'left'});assert.deepEqual(clicks,[],'no Settings click while the Owner modal is up');
 b.tui.approval=null;b.tui.onNativeEvent({kind:'mouse_down',x:5,y:5,button:'left'});assert.equal(clicks.length,1);
});

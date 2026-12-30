'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {nativeKey}=require('../src/cli/native-input.cjs');
test('native record preserves deliberate press, repeat and modifiers without key-up dispatch',()=>{
 const event={kind:'key',down:true,repeat:false,count:1,vk:27,scan:1,text:'\x1b',control:0};
 assert.equal(nativeKey(event).key.repeat,false);assert.equal(nativeKey(event).key.name,'escape');
 assert.equal(nativeKey({...event,repeat:true,count:20}).key.repeat,true);
 assert.equal(nativeKey({...event,down:false}),null);
 assert.equal(nativeKey({...event,vk:38,control:8}).key.ctrl,true);
 assert.equal(nativeKey({...event,vk:13,control:16}).key.shift,true);
 assert.throws(()=>nativeKey({...event,count:0}),/INVALID_NATIVE_KEY/);
 for(const invalid of [{down:'true'},{vk:-1},{control:NaN},{down:false,count:0}])assert.throws(()=>nativeKey({...event,...invalid}),/INVALID_NATIVE_KEY/);
});
test('native held Esc cannot leak through a dismissed picker into cancellation',()=>{
 const {W5Input}=require('../src/cli/w5-input.cjs');
 const tui=Object.create(W5Input.prototype);let renders=0,escapes=0;
 tui.pick={choices:['help'],index:0};tui.render=()=>renders++;
 tui.emit=name=>{if(name==='escape')escapes++;};tui.editor={};
 tui.onKey('\x1b',{name:'escape',native:true,repeat:false});
 assert.equal(tui.pick,null);assert.equal(renders,1);
 for(let i=0;i<30;i++)tui.onKey('\x1b',{name:'escape',native:true,repeat:true});
 assert.equal(escapes,0);
 tui.onKey('\x1b',{name:'escape',native:true,repeat:false});assert.equal(escapes,1);
});
test('native multiline paste remains one draft and does not submit or approve',()=>{
 const {W5Input}=require('../src/cli/w5-input.cjs'),{Editor}=require('../src/cli/editor.cjs');
 const tui=Object.create(W5Input.prototype);tui.editor=new Editor();tui.render=()=>{};
 let submitted=0;tui.emit=name=>{if(name==='line')submitted++;};
 tui.onNativeEvent({kind:'paste',text:'plan synthetic\nsecond line\n'});
 assert.equal(tui.editor.text,'plan synthetic\nsecond line\n');assert.equal(submitted,0);
 tui.approval={index:1};tui.onNativeEvent({kind:'paste',text:'OWNER CONFIRM\n'});
 assert.equal(tui.approval.index,1);assert.equal(submitted,0);
});

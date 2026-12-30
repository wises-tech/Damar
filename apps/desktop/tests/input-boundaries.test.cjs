'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PassThrough}=require('node:stream');
const {TerminalInput}=require('../src/cli/input.cjs');
function setup(){const input=new PassThrough(),output=new PassThrough();input.setRawMode=value=>{input.isRaw=value;};output.columns=80;output.rows=24;output.resume();return new TerminalInput({input,output});}
test('every two-chunk paste delimiter boundary preserves Unicode draft and never submits',()=>{
 const value='日本 😀 e\u0301\nhelp\nexit',stream='\x1b[200~'+value+'\x1b[201~';
 for(let index=0;index<=stream.length;index++){
  const tui=setup();let submitted=0;tui.on('line',()=>submitted++);
  try{tui.decode(stream.slice(0,index));tui.decode(stream.slice(index));assert.equal(tui.editor.text,value);assert.equal(submitted,0);assert.equal(tui.paste,false);}
  finally{tui.close();}
 }
});
test('UTF-8 every two-byte-chunk boundary preserves ZWJ and combining sequences',()=>{
 const value='🇮🇩日本👨‍👩‍👧‍👦e\u0301',bytes=Buffer.from(value);
 for(let index=0;index<=bytes.length;index++){
  const tui=setup();try{tui.data(bytes.subarray(0,index));tui.data(bytes.subarray(index));assert.equal(tui.editor.text,value);}
  finally{tui.close();}
 }
});
test('resize and output storms leave draft and cursor untouched across constrained sizes',()=>{
 const tui=setup();tui.editor.insert('日本😀\nnext');tui.editor.left();
 const draft=tui.editor.text,cursor=tui.editor.cursor;
 try{for(const width of [16,20,40,80,100,120,140,300])for(const height of [5,12,20,40]){
  tui.output.columns=width;tui.output.rows=height;tui.output.emit('resize');
  tui.print('safe\x1b[2J'+'long '.repeat(50));assert.equal(tui.editor.text,draft);assert.equal(tui.editor.cursor,cursor);
 }}finally{tui.close();}
});

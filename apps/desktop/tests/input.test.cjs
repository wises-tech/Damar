'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict'),{PassThrough}=require('node:stream');
const{TerminalInput}=require('../src/cli/input.cjs');
function setup(){const input=new PassThrough(),output=new PassThrough();input.setRawMode=value=>{input.isRaw=value;};output.columns=80;output.rows=24;output.resume();return new TerminalInput({input,output});}
test('bracketed multiline paste never auto-submits and rejects control injection',()=>{
 const input=setup();let lines=0;input.on('line',()=>lines++);
 input.decode('\x1b[200~help\nexit\x1b[201~');assert.equal(input.editor.text,'help\nexit');assert.equal(lines,0);
 input.editor.clear();input.decode('\x1b[200~safe\x1b[31m\x1b[201~');assert.equal(input.editor.text,'');input.close();
});
test('oversized paste is rejected whole, never executed partially',()=>{
 const input=setup();input.decode('\x1b[200~'+'a'.repeat(9000));input.decode('status\x1b[201~');assert.equal(input.editor.text,'');input.close();
});
test('word navigation, multiline editing and reverse search are connected',()=>{
 const input=setup();input.editor.remember('status');input.onKey('',{ctrl:true,name:'r'});input.onKey('s',{name:'s'});assert.equal(input.editor.text,'status');
 input.onKey('',{name:'escape'});assert.equal(input.editor.text,'');
 input.onKey('Halo',{name:'h'});input.onKey('',{ctrl:true,name:'j'});input.onKey('Indonesia',{name:'i'});assert.equal(input.editor.text,'Halo\nIndonesia');input.close();
});
test('UTF-8 bytes split between input chunks preserve graphemes',()=>{
 const input=setup(),bytes=Buffer.from('日本👨‍👩‍👧‍👦é');
 for(const byte of bytes)input.data(Buffer.from([byte]));
 assert.equal(input.editor.text,'日本👨‍👩‍👧‍👦é');input.close();
});
test('split paste terminator survives a slow clipboard stream',async()=>{
 const input=setup();input.decode('\x1b[200~draft\x1b[20');
 await new Promise(resolve=>setTimeout(resolve,60));input.decode('1~');
 assert.equal(input.editor.text,'draft');assert.equal(input.paste,false);input.close();
});
test('asynchronous output preserves draft and cursor and strips terminal injection',()=>{
 const input=setup();input.editor.insert('draft');input.editor.left();input.render();
 input.print('remote \x1b[2J message');assert.equal(input.editor.text,'draft');assert.equal(input.editor.cursor,4);input.close();
});

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {once}=require('node:events');
const {boundedLines}=require('../src/cli/renderer-protocol.cjs');
test('renderer protocol rejects fragmented unterminated lines before readline allocation',async()=>{
 const stream=boundedLines(8);stream.resume();const error=once(stream,'error');
 stream.write(Buffer.from('123456'));stream.write(Buffer.from('789'));
 assert.equal((await error)[0].message,'RENDERER_PROTOCOL_TOO_LARGE');
});
test('renderer line bound resets at newline and counts bytes not JS characters',async()=>{
 const stream=boundedLines(4),chunks=[];stream.on('data',chunk=>chunks.push(chunk));
 stream.write('日本\n');const error=once(stream,'error');
 assert.equal((await error)[0].message,'RENDERER_PROTOCOL_TOO_LARGE');
 const valid=boundedLines(4);valid.resume();valid.end('1234\n1234\n');await once(valid,'end');
});
test('output storm is bounded per line and terminates renderer protocol promptly',async()=>{
 const stream=boundedLines(32);stream.resume();const error=once(stream,'error');
 const storm=Buffer.from('x'.repeat(33)+'\n'.repeat(100000));
 stream.write(storm);
 assert.equal((await error)[0].message,'RENDERER_PROTOCOL_TOO_LARGE');
});

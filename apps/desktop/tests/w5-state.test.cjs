'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {Editor}=require('../src/cli/editor.cjs');
const {rendererCursor}=require('../src/cli/w5-state.cjs');
test('renderer cursor uses Python codepoint offsets rather than UTF-16 units',()=>{
 for(const value of ['A😀B','日本e\u0301X','👨‍👩‍👧‍👦!','🇮🇩x','a\n😀z']){
  const editor=new Editor();editor.insert(value);
  for(let index=0;index<=editor.cells.length;index++){
   editor.cursor=index;
   const prefix=editor.cells.slice(0,index).join('');
   assert.equal(rendererCursor(editor),[...prefix].length);
   assert.equal([...value].slice(0,rendererCursor(editor)).join(''),prefix);
  }
 }
});

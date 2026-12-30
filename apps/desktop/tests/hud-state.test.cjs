'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHud,updateHud,projection}=require('../src/cli/hud-state.cjs');

test('Live HUD starts unqueried and marks absent Skills contract unavailable without synthetic data',()=>{
 const hud=createHud(),view=projection(hud);
 assert.equal(view.runtime.state,'NOT_QUERIED');
 assert.equal(view.subagents.state,'NOT_QUERIED');
 assert.equal(view.diff.state,'NO_VERIFIED_DIFF');
 assert.equal(view.catalogs.skills.state,'UNAVAILABLE');
  assert.equal(view.catalogs.mcp.state,'NOT_QUERIED');
  assert.equal(view.catalogs.tools.state,'NOT_QUERIED');
});

test('Live HUD projects only validated status, job, catalog and operation readbacks',()=>{
 const hud=createHud();
 updateHud(hud,'status',{connection:'online',provider:'local',supervisor:'OFF',runtimeInstanceId:'not-presented'});
 assert.deepEqual(hud.runtime,{state:'ONLINE',provider:'LOCAL',supervisor:'OFF'});
 updateHud(hud,'jobs',{plans:[{planId:'plan-123456789012345',status:'READY',version:2}],jobs:[]});
 assert.deepEqual(hud.jobs,{state:'READ_ONLY',plans:1,jobs:0,latest:[{id:'plan-1234567',status:'READY',version:2}]});
 updateHud(hud,'mcp',{state:'READ_ONLY',namespace:'mcp',data:{servers:[{id:'mcp1'}],clients:{running:1,bridged:0}}});
 assert.deepEqual(hud.catalogs.mcp,{state:'READ_ONLY',servers:1,running:1,bridged:0});
 updateHud(hud,'plugins',{state:'UNAVAILABLE',reason:'ROUTE_NOT_MOUNTED_IN_ACTIVE_CORE'});
  assert.equal(hud.catalogs.plugins.reason,'ROUTE_NOT_MOUNTED_IN_ACTIVE_CORE');
  updateHud(hud,'tools',{state:'READ_ONLY',namespace:'tools',data:{total:100,tools:Array.from({length:64},(_,i)=>({id:`tool_${i}`})),truncated:true}});
  assert.deepEqual(hud.catalogs.tools,{state:'READ_ONLY',tools:100,shown:64,truncated:true});
 updateHud(hud,'execute',{state:'COMPLETED',data:{planId:'plan-123456',version:3},observedStatus:'VERIFIED'});
 assert.deepEqual(hud.operation,{state:'COMPLETED',action:'execute',planId:'plan-123456',version:3,observedStatus:'VERIFIED'});
 updateHud(hud,'agents',{state:'READ_ONLY',namespace:'agents',data:{agents:[{id:'puntadewa',entityId:'pandawa:puntadewa',label:'Puntadewa',state:'ONLINE'},{id:'sadewa',entityId:'pandawa:sadewa',label:'Sadewa',state:'OFFLINE'}]}});
 assert.deepEqual(hud.subagents,{state:'READ_ONLY',total:2,online:1,agents:[{id:'puntadewa',label:'Puntadewa',state:'ONLINE'},{id:'sadewa',label:'Sadewa',state:'OFFLINE'}]});
});

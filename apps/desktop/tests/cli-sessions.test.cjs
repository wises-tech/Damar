'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
// Core session ledger (cli-sessions.cjs) on a real scratch file: persistence, idempotency, leases, isolation,
// restart without replay, corruption disclosure, torn-tail append and credential redaction.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createSessionStore,readLedger}=require('../src/core-host/cli-sessions.cjs');
const {appendDurable}=require('../src/core-host/r9-routes.cjs');
const scratch=()=>fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/cli-sessions-');
const usage={inputTokens:7,outputTokens:3,totalTokens:10,complete:true};
const store=(file,clock={t:1000})=>createSessionStore({file,appendDurable,runsFor:id=>id.startsWith('a')?[{runId:'r1',state:'RUNNING'}]:[],usageFor:()=>usage,now:()=>clock.t});

test('sessions persist across store restarts, events are idempotent, and restart never replays open operations',()=>{
 const file=path.join(scratch(),'cli-sessions.jsonl'),clock={t:1000};
 let s=store(file,clock);
 const a=s.create({client:'client_A1234',title:'First',cwd:'C:\\work',provider:'offline-fixture-a',model:'damar-offline-fixture-a'});
 assert.match(a.sessionId,/^[a-f0-9]{64}$/);
 const ev={eventId:'evt_00000001',type:'MESSAGE',role:'user',text:'subagent list'};
 assert.deepEqual(s.append(a.sessionId,{client:'client_A1234',events:[ev,{eventId:'evt_00000002',type:'OPERATION',operationId:'op_00000001',command:'diagnostic',state:'RUNNING'}]}),{accepted:2,duplicates:0});
 assert.deepEqual(s.append(a.sessionId,{client:'client_A1234',events:[ev]}),{accepted:0,duplicates:1},'retry with the same event id is not duplicated');
 clock.t=2000;
 s=store(file,clock);  // Core restart
 const d=s.get(a.sessionId);
 assert.equal(d.conversation.length,1);assert.equal(d.title,'First');assert.equal(d.model,'damar-offline-fixture-a');
 assert.equal(d.operations[0].state,'OUTCOME_UNKNOWN','open operation becomes unknown, never re-run');
 assert.equal(d.operations[0].reason,'CORE_RESTARTED_DURING_OPERATION');
 assert.deepEqual(d.usage,usage,'usage is joined from receipts, not copied');
 const rows=readLedger(file).rows;assert.equal(rows.filter(r=>r.eventId==='evt_00000001').length,1,'one durable row per event');
});

test('one client per session: concurrent attach is refused, foreign and malformed ids are rejected, close releases the lease',()=>{
 const file=path.join(scratch(),'cli-sessions.jsonl'),clock={t:1000},s=store(file,clock);
 const a=s.create({client:'client_A1234',title:'A',cwd:'C:\\a'});
 assert.throws(()=>s.attach(a.sessionId,{client:'client_B5678'}),/SESSION_ATTACHED_ELSEWHERE/);
 assert.throws(()=>s.append(a.sessionId,{client:'client_B5678',events:[]}),/SESSION_NOT_ATTACHED/);
 assert.throws(()=>s.get('f'.repeat(64)),/SESSION_NOT_FOUND/);
 assert.throws(()=>s.attach('f'.repeat(64),{client:'client_B5678'}),/SESSION_NOT_FOUND/);
 assert.throws(()=>s.create({client:'x',cwd:'C:\\a'}),/CLIENT_ID_REQUIRED/);
 assert.throws(()=>s.append(a.sessionId,{client:'client_A1234',events:[{eventId:'evt_bad00001',type:'EXEC',cmd:'x'}]}),/INVALID_SESSION_EVENT/);
 s.close(a.sessionId,{client:'client_A1234'});
 assert.equal(s.attach(a.sessionId,{client:'client_B5678'}).closed,false,'released session can be resumed elsewhere');
 clock.t+=60000;  // lease expired (the other window vanished without closing)
 const c=s.attach(a.sessionId,{client:'client_C9999'});assert.equal(c.attached,true);
});

test('a session whose CLI vanished: its CLI-owned operations become unknown on the next attach, sub-agent runs are reported, not re-run',()=>{
 const file=path.join(scratch(),'cli-sessions.jsonl'),clock={t:1000},s=store(file,clock);
 const id=s.create({client:'client_A1234',title:'A',cwd:'C:\\a'}).sessionId;
 s.append(id,{client:'client_A1234',events:[{eventId:'evt_00000010',type:'OPERATION',operationId:'op_00000010',command:'plan',state:'RUNNING'}]});
 clock.t+=60000;
 const d=s.attach(id,{client:'client_B5678'});
 assert.equal(d.operations.find(o=>o.operationId==='op_00000010').state,'OUTCOME_UNKNOWN');
 assert.equal(d.unresolvedOperations.length,1);
});

test('corruption is disclosed without losing other history; a torn tail is repaired on the next append',()=>{
 const dir=scratch(),file=path.join(dir,'cli-sessions.jsonl');
 let s=store(file);const id=s.create({client:'client_A1234',title:'Keep',cwd:'C:\\k'}).sessionId;
 fs.appendFileSync(file,'{not json}\n');
 s.append(id,{client:'client_A1234',events:[{eventId:'evt_00000020',type:'MESSAGE',role:'assistant',text:'after corruption'}]});
 fs.appendFileSync(file,'{"t":1,"type":"MESSAGE","sessionId":"'+id+'","ev');  // crash mid-append
 s=store(file);
 assert.deepEqual(s.disclosure(),{corruptLines:[2],tornTail:true});
 assert.equal(s.get(id).conversation.at(-1).text,'after corruption','valid history survives');
 s.attach(id,{client:'client_A1234'});
 s.append(id,{client:'client_A1234',events:[{eventId:'evt_00000021',type:'MESSAGE',role:'user',text:'next'}]});
 const again=store(file);
 assert.equal(again.get(id).conversation.at(-1).text,'next','row after a torn tail is not glued onto it');
 assert.ok(readLedger(file).rows.some(r=>r.type==='ATTACHED'),'the first row written after the torn tail (ATTACHED) survives');
 assert.deepEqual(again.disclosure().corruptLines,[2,4],'the torn fragment is now a disclosed corrupt line, never rewritten');
});

test('subagent list asks Core only for this session\'s runs (cross-session isolation)',async()=>{
 const {dispatch}=require('../src/cli/subagents.cjs'),{parseServiceCommand}=require('../src/cli/commands.cjs');
 const id='c'.repeat(64),routes=[];
 const client={sessionId:id,r9:async route=>{routes.push(route);return {ok:true,status:200,body:{success:true,data:{runs:[],workers:[],queued:0}}};}};
 await dispatch(client,parseServiceCommand('subagent list'),{confirmOwner:async()=>false});
 assert.deepEqual(routes,['/api/r9/pandawa/runs?cliSession='+id]);
});
test('credential-shaped text never enters the ledger; control characters are neutralised',()=>{
 const file=path.join(scratch(),'cli-sessions.jsonl'),s=store(file);
 const id=s.create({client:'client_A1234',title:'S',cwd:'C:\\s'}).sessionId;
 const secret='sk-'+'A'.repeat(32),bearer='Bearer '+'b'.repeat(40);
 s.append(id,{client:'client_A1234',events:[{eventId:'evt_00000030',type:'MESSAGE',role:'assistant',text:`key ${secret} and ${bearer}\x1b[31m`}]});
 const raw=fs.readFileSync(file,'utf8');
 assert.ok(!raw.includes(secret)&&!raw.includes('b'.repeat(40)),'secrets redacted');
 assert.ok(raw.includes('[REDACTED]'));assert.ok(!raw.includes('\\u001b'),'escape sequences neutralised');
});

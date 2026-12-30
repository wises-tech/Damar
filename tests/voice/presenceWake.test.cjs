'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const renderer = path.resolve(__dirname, '../../apps/desktop/src/presence/renderer');
const captureMod = require(path.join(renderer, 'presence-voice-capture.js'));
const html = fs.readFileSync(path.join(renderer, 'idle_present.html'), 'utf8');
const range = (start, end) => {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return html.slice(a, b);
};

test('renderer scripts parse', () => {
  for (const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
});

test('accept calls with inline speech and reject lookalikes', () => {
  for (const name of ['Halo, Damar', 'Damar', 'Dam', 'Mar']) {
    assert.equal(captureMod.matchWakePhrase(name + ' buka browser').inlineCommand, 'buka browser');
  }
  for (const s of ['Damarwulan','Damn','Dumb','kamar','Dam air','Damar Damar Damar']) {
    assert.equal(captureMod.matchWakePhrase(s).detected, false);
  }
});

function harness(answer) {
  const calls = [], hits = [], errors = [];
  const st = { queue: [], frames: [], epoch: 0, dropped: 0 };
  const ctx = {
    captureMod, st, wakeVadState:st, isIdleOrbWakeEligible:()=>true, voiceEnabledConfig:true,
    liveMicActive:false, voiceTranscribing:false, damarIsSpeaking:false, turnInFlight:false,
    wakeMuteUntilMs:0, performance:{now:()=>100}, retryWake:code=>errors.push(code),
    triggerWakeWordResponse:(_,meta)=>hits.push(meta),
    window:{damarDesktop:{transcribeVoice:arg=>{calls.push(arg);return answer(arg,ctx);}}},
  };
  const drain = vm.runInNewContext(range('const current = () => !st.closed', 'proc.onaudioprocess =') + 'drainWakeTranscription', ctx);
  const push = (id, at=0) => st.queue.push({wavBase64:id, at, end:id});
  return {calls,hits,errors,ctx,drain,push,st};
}
const ok = (text, avgLogprob=-0.2) => ({ok:true,data:{text,avgLogprob}});

test('a later call survives a busy decoder and only post-call frames transfer', async () => {
  const h = harness(arg=>ok(arg.wavBase64===1?'kamar':'Damar'));
  h.push(1);
  const pending = h.drain();
  h.push(2);
  h.st.frames.push({id:2,data:'wake'},{id:3,data:'command'});
  await pending;
  assert.equal(h.calls.length,2);
  assert.deepEqual([...h.hits[0].follow],['command']);
});

test('expired, missing confidence, weak and non-speech results do not activate', async () => {
  for (const result of [ok('Damar',null),ok('Damar',-2),{ok:true,data:{text:'Dam',avgLogprob:-0.2,noSpeechProb:0.99}}]) {
    const h=harness(()=>result);
    h.push(1,-6000);h.push(2);
    await h.drain();
    assert.equal(h.calls.length,1);
    assert.equal(h.hits.length,0);
  }
});

test('English verification checks speech, cancellation and opt-out after await', async () => {
  for (const key of ['damarIsSpeaking','voiceEnabledConfig','turnInFlight','cancel','lookalike','valid']) {
    const h=harness((arg,c)=>{
      if(arg.language==='en'){
        if(key==='cancel') c.st.epoch++;
        else if(key==='lookalike') return ok('Damn');
        else c[key]=key!=='voiceEnabledConfig';
      }
      return ok('Dam');
    });
    h.push(1); await h.drain();
    assert.deepEqual(h.calls.map(x=>x.language),['id','en']);
    assert.equal(h.calls[1].prompt,captureMod.DAM_DISAMBIG_PROMPT);
    assert.equal(h.hits.length,Number(key==='valid'));
  }
});

test('Rust STT failures enter recovery', async () => {
  for(const [error,expected] of Object.entries({WHISPER_MODEL_MISSING:'VOICE_STT_MODEL_MISSING',
    WHISPER_NOT_INSTALLED:'VOICE_STT_ENGINE_MISSING',WHISPER_TIMEOUT:'VOICE_STT_UNAVAILABLE'})){
    const h=harness(()=>({ok:false,error}));
    h.push(1);await h.drain();
    assert.deepEqual(h.errors,[expected]);
    assert.equal(h.st.inFlight,false);
  }
});

test('workspace and notch remain eligible, shutdown and handoff do not',()=>{
  const eligible = state => vm.runInNewContext(range('function isIdleOrbWakeEligible()', 'function retryWake')+'isIdleOrbWakeEligible()',{
    uiSurfaceMode:'DASHBOARD',startupState:'DASHBOARD',currentWorkspace:'chat',wakeOpeningTurn:false,isShuttingDown:false,...state});
  assert.equal(eligible({}),true);
  assert.equal(eligible({uiSurfaceMode:'STANDBY_ORB'}),true);
  assert.equal(eligible({isShuttingDown:true}),false);
  assert.equal(eligible({wakeOpeningTurn:true}),false);
  assert.equal(eligible({startupState:'BOOT'}),false);
});

test('handoff reuses mic and retains command spoken while Whisper was busy',async()=>{
  let stopped=0,proc,verdict;
  const node=()=>({connect(){},disconnect(){}});
  const window={navigator:{mediaDevices:{getUserMedia:()=>assert.fail('second mic request')}},
    AudioContext:class {
      sampleRate=48000;
      createMediaStreamSource(){return node();}
      createScriptProcessor(){return proc=node();}
      createGain(){return {...node(),gain:{}};}
      close(){}
    }};
  vm.runInNewContext(fs.readFileSync(path.join(renderer,'presence-voice-capture.js'),'utf8'),{window,Buffer,btoa});
  const stream={getTracks:()=>[{stop(){stopped++;}}]};
  const frames=Array.from({length:42},(_,i)=>new Float32Array(2048).fill(i<8?0.08:0));
  const cap=await window.DamarVoiceCapture.startCapture({transfer:{stream,rate:48000,frames},
    endpointer:captureMod.createTurnEndpointer(),onAuto:v=>{verdict=v;}});
  proc.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(2048)}});
  assert.equal(verdict,'end');
  assert.equal(cap.stop().heard,true);
  assert.equal(stopped,1);
});

'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const renderer = path.join(root, 'apps/desktop/src/presence/renderer');
const voice = require(path.join(renderer, 'presence-voice-capture.js'));
const html = fs.readFileSync(path.join(renderer, 'idle_present.html'), 'utf8');

test('both desktop bridges preserve the wake and English verification prompts', async () => {
  for (const file of ['rust/src-tauri/src/main.rs', 'rust/crates/damar-core/src/lib.rs']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const start = source.indexOf('transcribeVoice: async arg');
    const method = source.slice(start, source.indexOf('\n    },', start) + 6);
    const transcribe = vm.runInNewContext('({' + method + '}).transcribeVoice', {
      authFetch: async (url, opts) => ({ ok: true, json: async () => JSON.parse(opts.body) }),
    });
    for (const [language, prompt] of [['id', voice.WAKE_PROMPT], ['en', voice.DAM_DISAMBIG_PROMPT]]) {
      const { data } = await transcribe({ wavBase64: 'data:audio/wav;base64,AAAA', language, prompt, speakerCheck: true });
      assert.equal(data.speakerCheck, true, file);
      assert.equal(data.prompt, prompt, file);
      assert.equal(data.audioBase64, 'AAAA');
      assert.equal(data.language, language);
    }
  }
});

// 20 ms test frames, alternating syllable levels and silent intervals.
function frame(amp) {
  return Float32Array.from({ length: 320 }, (_, i) => amp * Math.sin(i * Math.PI / 16));
}

test('the active wake segment includes the complete command after a pause and past 4.2 s', () => {
  const start = html.indexOf('const segmenter = captureMod.createWakeSegmenter(');
  const segmenter = vm.runInNewContext(html.slice(start, html.indexOf(';', start)) + '; segmenter',
    { captureMod: voice, sampleRate: 16000 });
  const segments = [];
  for (let i = 0; i < 380; i++) {
    const quiet = i < 15 || (i >= 80 && i < 115) || i >= 300;
    const seg = segmenter.push(frame(quiet ? 0 : i % 10 < 5 ? 0.08 : 0.02));
    if (seg) segments.push(seg);
  }
  assert.equal(segments.length, 1);
  assert.ok(segments[0].durationMs >= 5700);
});

test('a loud initial syllable cannot end the turn during softer speech', () => {
  const ep = voice.createTurnEndpointer();
  for (let i = 0; i < 120; i++) {
    const level = i < 15 ? 0.001 : i < 30 ? 0.16 : (i % 10 < 6 ? 0.012 : 0.006);
    assert.equal(ep.push(level, 20), null, 'premature end at ' + i * 20 + 'ms');
  }
  assert.equal(ep.heard, true);
  let end;
  for (let i = 0; i < 65 && !end; i++) end = ep.push(0.001, 20);
  assert.equal(end, 'end');
});

test('trimming keeps quiet first and last words around a loud peak', () => {
  const pcm = new Float32Array(16000 * 4);
  for (let i = 25; i < 175; i++) pcm.set(frame(i === 90 ? 0.4 : 0.014), i * 320);
  const trimmed = voice.trimSpeechPcm(pcm);
  assert.ok(trimmed.length >= 3 * 16000, 'lost speech, kept only ' + trimmed.length / 16 + 'ms');
  assert.ok(trimmed.length < pcm.length);
});

test('soft speech above a quiet room floor registers, steady room noise does not', () => {
  for (const [ambient, syllable, expected] of [[0.0005, 0.005, true], [0.005, 0.006, false]]) {
    const ep = voice.createTurnEndpointer();
    for (let i = 0; i < 60; i++) ep.push(i >= 15 && i % 10 < 6 ? syllable : ambient, 20);
    assert.equal(ep.heard, expected);
  }
});

test('startup hum settles even after zero frames and cannot block the next wake', () => {
  const ep = voice.createTurnEndpointer();
  const s = voice.createWakeSegmenter();
  for (let i = 0; i < 80; i++) {
    const level = i < 5 ? 0 : 0.008 + (i % 3) * 0.0002;
    ep.push(level, 20);
    s.push(frame(level * Math.SQRT2));
  }
  assert.equal(ep.heard, false);
  assert.equal(s.speaking, false);
  for (let i = 0; i < 20; i++) {
    ep.push(0.05, 20);
    s.push(frame(0.07));
  }
  assert.equal(ep.heard, true);
  assert.equal(s.speaking, true);
  let end, clip;
  for (let i = 0; i < 75; i++) {
    end ||= ep.push(0.008, 20);
    clip ||= s.push(frame(0.008 * Math.SQRT2));
  }
  assert.equal(end, 'end');
  assert.ok(clip?.wavBase64);
});

test('a distant wake phrase can pass the contrast check without enabling constant hum', () => {
  for (const amp of [0.009, 0]) {
    const s = voice.createWakeSegmenter();
    let hit;
    for (let i = 0; i < 120; i++) {
      const level = i >= 15 && i < 40 && i % 10 < 6 ? amp : 0.0006;
      hit ||= s.push(frame(level));
    }
    assert.equal(Boolean(hit), amp > 0);
  }
});

async function finishTurn(data, cancel = false, callSpeaker = null, log = []) {
  const sent = [];
  const el = { classList: { remove() {} } };
  const env = {
    liveVoiceEpoch: 1, voiceTranscribing: false, uiSurfaceMode: 'DASHBOARD',
    callModeActive: !!callSpeaker, callSpeaker, callModeEnding: false, resumeCallListening() {},
    callModeController: { markTurnStart() {}, noteActivity() {}, handleTranscript(text) {
      if (text === 'selesai') sent.push('end');
      return { action: 'send' };
    } }, performance, document: { getElementById: () => el },
    activeVoiceCapture: { stop: () => ({ durationMs: 2100, wavBase64: 'AAAA' }) },
    window: { DamarVoiceCapture: voice, damarDesktop: { logModeTransition: entry => log.push(entry), transcribeVoice: async () => {
      if (cancel) env.liveVoiceEpoch++;
      return { ok: true, data };
    } } },
    setVoicePhase() {},
    activeTranscriptionEpoch: 0, voiceMetricsStart: seed => seed, voiceMetricsUpdate: patch => patch, voiceMetricsFinish: patch => patch,
    updateVoiceIndicatorBars() {}, setDamarState() {}, setWakeVoiceIndicator() {},
    mapVoiceErrorMessage: code => code, showVoiceStatus() {}, scheduleWakeWordRearm() {},
    syncGreetingVisibility() {}, releaseVoiceUi() {}, processUserInstruction: text => sent.push(text),
  };
  const source = html.slice(html.indexOf('async function finishLiveVoicePresence()'), html.indexOf('let liveVoiceEpoch ='));
  await vm.runInNewContext(source + '; finishLiveVoicePresence()', env);
  assert.notEqual(env.window.__DAMAR_MIC_LAST__?.code, 'VOICE_TRANSCRIBE_FAILED');
  return sent;
}

test('call logs distinguish speaker scores, new wake and early rejection without storing speech', async () => {
  const sample = (...embedding) => ({status:'ok', embedding});
  const gate = voice.createCallSpeaker(sample(1,0));
  const log = [];
  const turn = (speaker, text = 'buka pengaturan') =>
    finishTurn({ speaker, text, audioMs: 1400, avgLogprob: -0.2 }, false, gate, log);
  await turn(sample(3,4));
  await turn(sample(0,1));
  await turn({status:'mixed'});
  await turn(sample(0,1), 'Damar, buka pengaturan');
  await turn(sample(0,1), '');
  assert.deepEqual(log.map(x => x.reason), ['accepted','OTHER_SPEAKER','MIXED_SPEAKERS','new-wake','EMPTY_TRANSCRIPT']);
  const metrics = log.map(x => JSON.parse(x.detail));
  // First accepted sentence adapts the inline-wake reference, so later
  // similarities are measured against the adapted reference (0.31, not 0).
  assert.deepEqual(metrics.map(m => m.similarity), [0.6,0.31,null,0.31,null]);
  assert.equal(metrics[0].adapted, true);
  assert.deepEqual(metrics.map(m => m.threshold), [0.48,0.48,null,null,null]);
  assert.equal(metrics[2].reference, 'not-compared');
  assert.ok(metrics.every(m => m.audioMs === 1400));
  assert.doesNotMatch(JSON.stringify(log), /pengaturan|embedding|wavBase64/);
});

test('overlap and background speakers cannot execute commands or end calls', async () => {
  const sample = (...embedding) => ({status:'ok', embedding});
  const text = 'buka pengaturan';
  assert.deepEqual(await finishTurn({ text, speaker:{status:'mixed'} }), []);
  const gate = voice.createCallSpeaker(sample(1,0));
  for (const speaker of [sample(0,1), sample(0,0), {status:'unavailable'}, undefined]) {
    assert.deepEqual(await finishTurn({ text:'selesai', speaker }, false, gate), []);
  }
  assert.deepEqual(await finishTurn({ text, speaker:sample(2,.1) }, false, gate), [text]);
  const fallback = voice.createCallSpeaker(null);
  assert.deepEqual(await finishTurn({text},false,fallback), []);
  assert.deepEqual(await finishTurn({text:'Damar bulan'},false,fallback), []);
  assert.deepEqual(await finishTurn({text:'Damar buka pengaturan'},false,fallback), ['Damar buka pengaturan']);
  const bare = voice.createCallSpeaker(sample(1,0), false, true);
  assert.equal(bare(sample(.46,.89),text), null);
  assert.equal(bare(sample(.22,.97),text), 'OTHER_SPEAKER');
  const clap = voice.createCallSpeaker(null, true);
  assert.equal(clap(sample(1,0),text), null);
  assert.equal(clap(sample(0,1),text), 'OTHER_SPEAKER');
  const barge = html.slice(html.indexOf('function startCallBargeMonitor'), html.indexOf('function applyCallModeConfig'));
  assert.doesNotMatch(barge, /__damarCancelTurn/);
});

test('reopening after background speech or silence preserves the idle deadline', () => {
  let now = 0, delay;
  const ctl = require(path.join(renderer, 'presence-call-mode.js')).createCallMode({
    now: () => now, setTimer: (_, ms) => (delay = ms), clearTimer() {},
    config: {callIdlePromptSec: 5},
  });
  ctl.start();
  now = 3000;
  ctl.markTurnStart(true);
  now = 4000;
  ctl.markListening('capture-open');
  assert.equal(delay, 1000);
  now = 4700;
  ctl.markListening('capture-open');
  assert.equal(delay, 300);
});

test('only a vocative or a directed request opens a hands-free call', () => {
  for (const text of ['Dam','Damar','halo Damar','Mar','halo Dam','Dam skip iklan','Damar scroll ke bawah','Mar cari di YouTube kucing']) {
    assert.equal(voice.directedWake(text, -0.25), true, text);
  }
  for (const text of ['Damar tadi ke sini','Damar katanya belum pulang','halo Damar lagi ngobrol sama istri','Mar makan dulu','Damar bulan', 'tadi Damar']) {
    assert.equal(voice.directedWake(text,-0.12), false, text);
  }
  assert.equal(voice.directedWake('Mar',-1.0),false);
});

test('speech is concise and never recites tools or ordinary reviewer notes', () => {
  const page = 'Ada tiga hasil di YouTube.\n' + '• video terkait dengan daftar rekomendasi\n'.repeat(70);
  assert.equal(voice.spokenAnswer(page), 'Ada tiga hasil di YouTube.');
  assert.equal(voice.spokenAnswer('Siap.\nCatatan Werkudara: hasil belum terverifikasi.'),'Siap.');
  assert.ok(voice.spokenAnswer('a '.repeat(400)).length <= 460);
  const explained = voice.spokenAnswer('Status Damar\nCore normal dan organ terhubung. Model aktif dan tool siap dipakai. Authority nonaktif untuk langkah biasa.');
  assert.ok(!explained.startsWith('Status Damar') && explained.includes('Authority'), explained);
  assert.doesNotMatch(voice.spokenAnswer('{"toolCalls":[{"name":"browser_act"}]}'), /toolCalls|browser_act/);
});

test('a valid command is sent once, unless the user cancelled while decoding', async () => {
  const data = { text: 'Jangan hapus file itu.', avgLogprob: -0.15 };
  assert.deepEqual(await finishTurn(data), [data.text]);
  assert.deepEqual(await finishTurn(data, true), []);
});

test('unreliable transcripts cannot reach the command handler', async () => {
  for (const data of [
    { text: 'Kami menggunakan perang.', avgLogprob: -2.18 },
    { text: 'Terima kasih.', noSpeechProb: 0.96 },
    { text: 'Damar, Mata Dewa, Semarang, Jakarta, globe, panggilan, proyek.', avgLogprob: -0.27 },
    { text: 'Tolong ingatkan saya jam delapan malam. '.repeat(4), avgLogprob: -0.03 },
    { text: 'Tung-tung, ' + 'di-liat, '.repeat(15), avgLogprob: -0.20 },
    { text: 'Tolong lihat, ' + 'buka pengaturan sekarang '.repeat(4) + 'ya.', avgLogprob: -0.2 },
    { text: '[Musik]' },
    { text: 'Sama-sama.', audioMs: 320 },
  ]) assert.deepEqual(await finishTurn(data), [], data.text);
  for (const text of ['Buka Mata Dewa dan tampilkan peta Jakarta.', 'Terima kasih.', 'Tidak.']) {
    assert.deepEqual(await finishTurn({ text }), [text]);
  }
});

test('quiet wake speech gains headroom for PCM16 while strong input stays unclipped', () => {
  for (const amp of [0.009, 0.7]) {
    const s = voice.createWakeSegmenter();
    let hit;
    for (let i = 0; i < 120; i++) {
      hit ||= s.push(frame(i >= 15 && i < 40 ? amp : 0));
    }
    const samples = new Int16Array(hit.wav.buffer, 44);
    const peak = voice.framePeak(samples) / 32768;
    assert.ok(Math.abs(peak - (amp < 0.01 ? 0.108 : 0.7)) < 0.001, 'peak=' + peak);
  }
});

test('skip clicks only a visible enabled YouTube control, once, before expiry', () => {
  const js = fs.readFileSync(path.join(root, 'rust/src-tauri/src/voice_browser.js'),'utf8');
  let clicks = 0;
  const button = { disabled:false, getAttribute:()=>null, innerText:'Lewati iklan', matches:()=>false, dispatchEvent(){},
    click(){clicks++}, getBoundingClientRect:()=>({width:92,height:30}) };
  const context = {location:{hostname:'www.youtube.com'}, document:{querySelector:()=>({querySelectorAll:()=>[button]})},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'}),
    KeyboardEvent: class KeyboardEvent { constructor(type, init = {}) { Object.assign(this, { type }, init); } },
    PointerEvent: class PointerEvent { constructor(type, init = {}) { Object.assign(this, { type }, init); } },
    MouseEvent: class MouseEvent { constructor(type, init = {}) { Object.assign(this, { type }, init); } }};
  const skip = vm.runInNewContext(js,context);
  const before = performance.now();
  const req = {action:'skip',expiresAt:Date.now()+1000};
  const first = skip(req);
  assert.equal(first.ok,false);
  assert.equal(first.code,'SKIP_CLICKED_UNVERIFIED');
  assert.equal(first.clicked,true);
  assert.ok(performance.now()-before<200);
  button.disabled = true;
  assert.equal(skip(req).ok,false);
  button.disabled = false;
  assert.equal(skip({...req,expiresAt:0}).ok,false);
  context.location.hostname = 'youtube.com.other.example';
  assert.equal(skip(req).ok,false);
  assert.equal(clicks,1);
});

test('conversation preserves Mata Dewa, suppresses stale replies and only speaks the final brief', async () => {
  let speech=[], opens=[], requests=[], deliver;
  const makeEl=()=>{const classes=new Set();return {children:[],textContent:'',innerHTML:'',className:'',scrollTop:0,scrollHeight:0,
    classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c),toggle:(c,f)=>{f?classes.add(c):classes.delete(c)}},
    replaceChildren(...kids){this.children=kids},append(...kids){this.children.push(...kids)},appendChild(k){this.children.push(k);return k}}};
  const el=makeEl();
  const env = {
    window:{DamarVoiceCapture:voice, addEventListener(){}, removeEventListener(){}},
    performance, setInterval:()=>0, clearInterval(){}, setStreamStepStatus(){},
    document:{getElementById:()=>el,createElement:()=>makeEl()}, currentWorkspace:'matadewa', voiceRequestSeq:0, callModeActive:false,
    uiSurfaceMode:'DASHBOARD', stopSpeech(){},dismissDialogueCapsule(){},setDamarState(){},
    setVoicePhase(){},renderTurnControl(){},presentTruthUnavailable(){},stopCallBargeMonitor(){},startCallBargeMonitor(){},resumeCallListening(){},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    damarState:'IDLE', presenceTruth:{}, runtime:null, callModeController:null,
    activeTranscriptionEpoch: 0, voiceMetricsStart: seed => seed, voiceMetricsUpdate: patch => patch, voiceMetricsFinish: patch => patch,
    syncGreetingVisibility(){},resetIdleTimer(){},start60sCountdown(){},liveMicActive:false,voiceTranscribing:false,
    stopCallBargeMonitor(){}, scheduleWakeWordRearm(){},clearTimeout(){},setTimeout(){},
    returnToOrb(){throw Error('workspace changed')}, executeOrganOpen: a=>opens.push(a),
    speakWithOrbReactivity: text=>speech.push(text),
    canonicalAdapter:{ refresh(){},request(path,method,payload) {
      requests.push({path,payload});
      if(path.endsWith('/cancel')) return Promise.resolve({});
      return new Promise(resolve=>{deliver=resolve});
    }},
  };
  const code=html.slice(html.indexOf('function capsuleDisplayText'),html.indexOf('// The Authority portal decides in place'));
  const send=vm.runInNewContext(code+';sendCanonicalConversation',env);
  const first=send('buka youtube',true,{capturedAt:Date.now()});
  const old=deliver;
  const second=send('skip iklan',true,{capturedAt:Date.now()});
  old({ok:true,data:{data:{answer:'Jawaban basi',uiAction:{workspace:'browser'}}}});
  await first;
  assert.equal(requests[1].payload.turnId,requests[0].payload.voice.id);
  const full='Iklan dilewati.\n'+'• video terkait\n'.repeat(50);
  deliver({ok:true,data:{data:{answer:full,uiAction:{workspace:'browser'}}}});
  await second;
  assert.deepEqual(opens,[]);
  assert.equal(env.currentWorkspace,'matadewa');
  assert.deepEqual(speech,['Iklan dilewati.']);
  assert.ok(el.textContent.length>500);
});

test('silent mic clicks never invoke STT and do not speak', async () => {
  let calls=0;
  const el={classList:{remove(){}}};
  const env={performance,voiceTranscribing:false,liveVoiceEpoch:1,uiSurfaceMode:'DASHBOARD',callModeActive:false,
    document:{getElementById:()=>el},window:{damarDesktop:{transcribeVoice(){calls++}}},
    activeVoiceCapture:{stop:()=>({heard:false,durationMs:1200,wavBase64:'ABCD'})},
    setVoicePhase(){},
    activeTranscriptionEpoch: 0, voiceMetricsStart: seed => seed, voiceMetricsUpdate: patch => patch, voiceMetricsFinish: patch => patch,
    updateVoiceIndicatorBars(){},mapVoiceErrorMessage(){},releaseVoiceUi(){},setDamarState(){},
    syncGreetingVisibility(){},scheduleWakeWordRearm(){},processUserInstruction(){calls++},showVoiceStatus(){calls++}};
  const source=html.slice(html.indexOf('async function finishLiveVoicePresence()'),html.indexOf('let liveVoiceEpoch ='));
  await vm.runInNewContext(source+';finishLiveVoicePresence()',env);
  assert.equal(calls,0);
});

test('barge-in stops TTS and hands the first syllable to live capture without another wake', async () => {
  const calls=[];
  let onBargeIn;
  const env={callModeActive:true,callModeEnding:false,callModeBargeMonitor:null,callModeBargeSeq:0,callBargeInAt:0,
    liveMicActive:false,voiceTranscribing:false,voiceEnabledConfig:true,resumeCallTimer:null,clearTimeout(){},
    performance,
    window:{DamarVoiceCapture:{startBargeMonitor:async opts=>{onBargeIn=opts.onBargeIn;return {stop(){}}}},
      __DAMAR_STOP_VOICE__:()=>{calls.push('stop');return {hadSource:true,sourceStopped:true,stopCallMs:0.05,totalMs:0.1};}},
    callModeController:{markListening:()=>calls.push('listening')},
    toggleLiveVoicePresence:async opts=>{env.liveMicActive=true;calls.push(opts.transfer)}};
  const fn=vm.runInNewContext(html.slice(html.indexOf('function stopCallBargeMonitor'),html.indexOf('function applyCallModeConfig'))+';startCallBargeMonitor',env);
  fn();
  await Promise.resolve();
  const transfer={frames:[frame(.1)]};
  assert.equal(onBargeIn({transfer}),true);
  assert.deepEqual(calls,['stop','listening',transfer]);
  assert.equal(env.window.__DAMAR_BARGE_IN__.stop.sourceStopped, true);
  assert.ok(env.window.__DAMAR_BARGE_IN__.bargeInStopMs >= 0);
});

test('a name-only wake is provisional, then a clear sentence becomes the reference', async () => {
  const sample = x => ({status:'ok', embedding:[x, Math.sqrt(1-x*x)]});
  const gate = voice.createCallSpeaker(sample(1),false,true);
  const turn = (text,x,avgLogprob=-.2) => finishTurn({text,speaker:sample(x),audioMs:1800,avgLogprob},false,gate);
  assert.deepEqual(await turn('tadi kamu dari mana',.33),[]);
  assert.deepEqual(await turn('selesai',.12),[]);
  assert.deepEqual(await turn('buka pengaturan',.33,-1.05),[]);
  assert.deepEqual(await turn('tolong buka pengaturan',.33),['tolong buka pengaturan']);
  assert.deepEqual(await turn('Apa kabar?',.1),['Apa kabar?']);
  assert.deepEqual(await turn('selesai',1),[]);
  assert.deepEqual(await turn('selesai',1),[]);
  assert.deepEqual(await turn('Apa kabar?',.1),['Apa kabar?']);
});

test('explicit re-address repairs a bad reference without executing a bare name or mixed clip', async () => {
  const a={status:'ok',embedding:[1,0]},b={status:'ok',embedding:[0,1]};
  const gate=voice.createCallSpeaker(a);
  const turn=(text,speaker=b)=>finishTurn({text,speaker,avgLogprob:-.15,audioMs:1400},false,gate);
  assert.deepEqual(await turn('Damar tadi ke sini'),[]);
  assert.deepEqual(await turn('Damar buka browser',{status:'mixed'}),[]);
  assert.deepEqual(await turn('buka browser'),[]);
  assert.deepEqual(await turn('Damar, buka browser.'),['buka browser.']);
  assert.deepEqual(await turn('scroll ke bawah'),['scroll ke bawah']);
  assert.deepEqual(await turn('selesai',a),[]);
  assert.deepEqual(await turn('Damar',a),[]);
  assert.deepEqual(await turn('tolong buka pengaturan',a),['tolong buka pengaturan']);
});

test('both desktop bridges expose local voice prewarm', () => {
  for (const file of ['rust/src-tauri/src/main.rs', 'rust/crates/damar-core/src/lib.rs']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /voicePrewarm:\s*async/);
    assert.match(source, /\/api\/voice\/prewarm/);
  }
});

test('turn endpointer exposes VAD activity and quiet time for idle timers', () => {
  const ep = voice.createTurnEndpointer();
  for (let i = 0; i < 20; i++) ep.push(i < 5 ? 0.0004 : 0.05, 20);
  assert.equal(ep.speechActive, true);
  assert.ok(ep.speechMs >= 300);
  let verdict = null;
  for (let i = 0; i < 20 && !verdict; i++) verdict = ep.push(0.0004, 20);
  assert.equal(ep.speechActive, false);
  assert.ok(ep.quietMs >= 400);
});

test('live capture forwards VAD speech frames and endpoint silence', async () => {
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const OldAC = globalThis.AudioContext;
  let proc = null;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {}, applyConstraints: async () => {} }], getAudioTracks: () => [] }) } },
  });
  class FakeAC {
    constructor() { this.sampleRate = 16000; this.state = 'running'; this.destination = {}; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { fftSize: 256, smoothingTimeConstant: 0, frequencyBinCount: 128, getByteFrequencyData() {}, disconnect() {} }; }
    createScriptProcessor() { proc = { connect() {}, disconnect() {}, onaudioprocess: null }; return proc; }
    createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  }
  globalThis.AudioContext = FakeAC;
  try {
    const speech = [];
    const cap = await voice.startCapture({
      endpointer: voice.createTurnEndpointer(),
      onSpeech: info => speech.push(info),
      onLevel() {},
    });
    for (let i = 0; i < 40; i++) {
      const data = i < 10 ? frame(0.05) : frame(0.0004);
      proc.onaudioprocess({ inputBuffer: { getChannelData: () => data } });
    }
    assert.ok(speech.length >= 10);
    assert.equal(cap.speechActive, false);
    assert.ok(cap.quietMs >= 400);
    const recorded = cap.stop();
    assert.equal(recorded.heard, true);
    assert.ok(recorded.endpointMs >= 400);
    assert.ok(recorded.wavBase64.length > 44);
  } finally {
    globalThis.AudioContext = OldAC;
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
  }
});

test('call mode resets idle timers on VAD speech and defers while busy', () => {
  const callMode = require(path.join(renderer, 'presence-call-mode.js'));
  let now = 0, nextId = 0;
  const timers = new Map();
  const busy = { value: false };
  const events = [];
  const ctl = callMode.createCallMode({
    now: () => now,
    setTimer: (fn, ms) => { const id = ++nextId; timers.set(id, { fn, ms }); return id; },
    clearTimer: id => { timers.delete(id); },
    isBusy: () => busy.value,
    config: { callIdlePromptSec: 5, callIdleReplySec: 5, callIdleReminderSec: 5 },
    onAskIdlePrompt: () => { events.push('prompt'); },
    onIdleReminder: () => { events.push('reminder'); },
  });
  ctl.start();
  assert.equal([...timers.values()][0].ms, 5000);
  now = 4000; ctl.noteActivity('vad-speech');
  assert.equal([...timers.values()][0].ms, 5000);
  busy.value = true; now = 9000;
  const due = [...timers.values()][0]; timers.clear(); due.fn();
  assert.deepEqual(events, []);
  assert.equal([...timers.values()][0].ms, 250);
  const retry = [...timers.values()][0]; timers.clear(); retry.fn();
  assert.deepEqual(events, []);
  assert.equal([...timers.values()][0].ms, 250);
  busy.value = false;
  const ready = [...timers.values()][0]; timers.clear(); ready.fn();
  assert.deepEqual(events, ['prompt']);
  assert.equal(ctl.getState(), 'confirming');
  assert.equal([...timers.values()][0].ms, 5000);
  now = 12000; ctl.noteActivity('vad-speech');
  assert.equal([...timers.values()][0].ms, 5000);
});

test('non-call voice phases update and clear the listening badge', () => {
  const start = html.indexOf('function setVoicePhase(phase)');
  const end = html.indexOf('function renderCallModeState');
  const seen = [];
  const env = { callModeActive: false, window: {}, setDamarState() {}, setWakeVoiceIndicator: (state, detail) => seen.push([state, detail]) };
  const fn = vm.runInNewContext(html.slice(start, end) + '; setVoicePhase', env);
  fn('mendengarkan'); fn('memproses'); fn('berbicara'); fn('selesai');
  assert.deepEqual(seen.map(x => x[0]), ['recording', 'processing', 'processing', 'idle']);
});

test('voice metrics expose endpoint, STT, token, audio, barge-in and total', () => {
  const start = html.indexOf('function voiceMetricsStore()');
  const end = html.indexOf('function showOrbVoiceToast');
  assert.ok(start > 0 && end > start);
  const logs = [];
  const window = { damarDesktop: { logModeTransition: entry => logs.push(entry) } };
  const api = vm.runInNewContext(
    html.slice(start, end) + '; ({ start: voiceMetricsStart, update: voiceMetricsUpdate, finish: voiceMetricsFinish, store: voiceMetricsStore })',
    { window },
  );
  api.start({ speechEndedAt: Date.now() - 1000, endpointMs: 120 });
  window.__DAMAR_RECORD_BARGE_IN_STOP__(37);
  api.update({ sttMs: 210, sttServerMs: 180 });
  const done = api.finish({ ok: true, firstTokenMs: 320, actionMs: 350, firstAudioMs: 590, firstAudioAfterTokenMs: 270, totalMs: 910 });
  assert.equal(done.endpointMs, 120);
  assert.equal(done.bargeInStopMs, 37);
  assert.equal(done.firstAudioAfterTokenMs, 270);
  assert.equal(done.totalMs, 910);
  assert.equal(api.store().current, null);
  assert.equal(api.store().samples.length, 1);
  assert.equal(logs.length, 1);
  assert.match(logs[0].detail, /endpoint=120/);
  assert.match(logs[0].detail, /barge=37/);
  window.__DAMAR_RECORD_BARGE_IN_STOP__(12);
  assert.equal(api.store().lastBargeIn.bargeInStopMs, 12);
});

test('call mode silence confirmation is not blocked by the open call capture', () => {
  const start = html.indexOf('function voicePipelineBusy()');
  const end = html.indexOf('function prewarmLocalVoice');
  const window = {};
  const env = {
    turnInFlight: false, liveMicActive: false, voiceTranscribing: false, damarIsSpeaking: false,
    activeVoiceCapture: null, callModeActive: false, window,
  };
  const busy = vm.runInNewContext(html.slice(start, end) + '; voicePipelineBusy', env);
  assert.equal(busy(), false);
  env.liveMicActive = true;
  assert.equal(busy(), true, 'non-call live mic is busy');
  env.callModeActive = true;
  env.activeVoiceCapture = { speechActive: false };
  assert.equal(busy(), false, 'call mode silence must allow idle confirmation');
  env.activeVoiceCapture = { speechActive: true };
  assert.equal(busy(), true, 'real VAD speech blocks idle confirmation');
  env.activeVoiceCapture = null;
  env.liveMicActive = false;
  env.damarIsSpeaking = true;
  assert.equal(busy(), true, 'TTS blocks idle confirmation');
  env.damarIsSpeaking = false;
  env.turnInFlight = true;
  assert.equal(busy(), true, 'running turn blocks idle confirmation');
  env.turnInFlight = false;
  window.__DAMAR_TTS_SESSION_ACTIVE__ = () => true;
  assert.equal(busy(), true, 'active TTS session blocks idle confirmation');
});

test('stopCoreSpeech stops the real audio source and records the stop', () => {
  const adapter = fs.readFileSync(path.join(renderer, 'presence-adapter.js'), 'utf8');
  const start = adapter.indexOf('function stopCoreSpeech()');
  const end = adapter.indexOf('function splitFinalChunks');
  assert.ok(start > 0 && end > start);
  const calls = [];
  const source = {
    onended: () => {},
    stop: when => calls.push(['stop', when]),
    disconnect: () => calls.push(['disconnect']),
  };
  const session = {
    cancelled: false, endedAt: null, endedAtIso: null,
    telemetry: () => ({ ok: true }),
    resolve: snap => calls.push(['resolve', snap.ok]),
  };
  const env = {
    performance,
    voiceRunSeq: 0, stopVoiceLoop: () => calls.push(['loop']),
    activeSource: source, activeSession: session, window: {},
    damarIsSpeaking: true, targetVoiceAmp: 0.5, targetSiriSpectrumAmp: 0.5,
    turnInFlight: false, island: () => ({}), voiceTranscribing: false,
  };
  const stop = vm.runInNewContext(adapter.slice(start, end) + '; stopCoreSpeech', env);
  const record = stop();
  assert.equal(record.hadSource, true);
  assert.equal(record.sourceStopped, true);
  assert.equal(record.hadSession, true);
  assert.equal(record.sessionCancelled, true);
  assert.ok(record.stopCallMs >= 0 && record.disconnectMs >= 0 && record.totalMs >= 0);
  assert.deepEqual(calls.slice(0, 4), [['loop'], ['stop', 0], ['disconnect'], ['resolve', true]]);
  assert.equal(env.window.__DAMAR_LAST_TTS_STOP__, record);
  assert.equal(env.activeSource, null);
  assert.equal(env.activeSession, null);
  assert.equal(env.damarIsSpeaking, false);
  assert.equal(session.cancelled, true);
  const idle = stop();
  assert.equal(idle.hadSource, false);
  assert.equal(idle.sourceStopped, false);
  assert.equal(idle.hadSession, false);
});

test('streaming tokens enqueue one phrase at a time and start TTS before the answer finishes', () => {
  const adapter = fs.readFileSync(path.join(renderer, 'presence-adapter.js'), 'utf8');
  const normalizeStart = adapter.indexOf('function translateSpeech');
  const normalizeEnd = adapter.indexOf('function fnv1aHex');
  const takeStart = adapter.indexOf('function takeReadyStreamingSlices');
  const takeEnd = adapter.indexOf('function createSpeechSession');
  const consumeStart = adapter.indexOf('function consumeStreamingTurnToken');
  const consumeEnd = adapter.indexOf("window.addEventListener('damar-chat-token'");
  assert.ok(normalizeStart > 0 && normalizeEnd > normalizeStart, 'normalizeSpeechText present');
  assert.ok(takeStart > 0 && takeEnd > takeStart, 'takeReadyStreamingSlices present');
  assert.ok(consumeStart > 0 && consumeEnd > consumeStart, 'consumeStreamingTurnToken present');
  const listeners = {};
  const calls = [];
  const env = {
    window: { addEventListener: (name, fn) => { listeners[name] = fn; } },
    I18N: null,
    performance,
    tokenIndex: -1,
    turnVoiceSession: null,
    enqueueSpeechChunk: (session, text, steps) => {
      calls.push({ text, steps, tokenIndex: env.tokenIndex });
      session.queue.push(text);
    },
  };
  const api = vm.runInNewContext(
    adapter.slice(normalizeStart, normalizeEnd) + '\n'
    + adapter.slice(takeStart, takeEnd) + '\n'
    + adapter.slice(consumeStart, consumeEnd) + '\n'
    + "window.addEventListener('damar-chat-token', e => consumeStreamingTurnToken(e.detail));\n"
    + "window.addEventListener('damar-chat-stream-reset', () => { if (turnVoiceSession) turnVoiceSession.streamingUnsafe = true; });\n"
    + 'this.take = takeReadyStreamingSlices;',
    env,
  );
  const tokens = ['Halo', ', ', 'saya ', 'Damar. ', 'Apa ', 'kabar? ', 'Saya ', 'siap ', 'membantu ', 'kamu ', 'hari ', 'ini ', 'dengan ', 'senang. ', 'Terima ', 'kasih ', 'sudah ', 'bertanya.'];
  const session = { cancelled: false, finalized: false, streamingUnsafe: false, streamRaw: '', streamNorm: '', consumedChars: 0, spokenNormPrefix: '', streamedAny: false, queue: [], t1: null, telemetry: () => ({}) };
  env.turnVoiceSession = session;
  let maxPerEvent = 0;
  let maxQueue = 0;
  tokens.forEach((tok, i) => {
    env.tokenIndex = i;
    const before = calls.length;
    listeners['damar-chat-token']({ detail: tok });
    maxPerEvent = Math.max(maxPerEvent, calls.length - before);
    maxQueue = Math.max(maxQueue, session.queue.length);
  });
  const finalNorm = tokens.join('').replace(/\s+/g, ' ').trim();
  assert.equal(calls.length, 2, 'two complete phrases surfaced before the final flush');
  assert.equal(maxPerEvent, 1, 'at most one phrase is enqueued per token event');
  assert.ok(maxQueue <= tokens.length, 'phrase queue does not pile up beyond tokens received');
  assert.ok(calls[0].tokenIndex < tokens.length - 1, 'first TTS phrase starts before the last token arrives');
  assert.ok(calls[calls.length - 1].tokenIndex < tokens.length - 1, 'second phrase also starts before the answer finishes');
  assert.equal(calls[0].steps, 3, 'first phrase uses the fast 3-step synthesis');
  assert.equal(calls[1].steps, 5, 'later phrases use the normal 5-step synthesis');
  assert.ok(finalNorm.startsWith(calls[0].text), 'first spoken phrase is a prefix of the final answer');
  assert.ok(finalNorm.indexOf(calls[0].text) === 0 && finalNorm.indexOf(calls[1].text) > calls[0].text.length, 'phrases follow the answer order without overlap');
  listeners['damar-chat-stream-reset']();
  assert.equal(session.streamingUnsafe, true, 'a reset makes the streaming session fall back to the final answer');
  const beforeReset = calls.length;
  listeners['damar-chat-token']({ detail: ' Terima kasih.' });
  assert.equal(calls.length, beforeReset, 'no more phrases are streamed after a reset');
});




test('a question after the full name is directed, a mention is not', () => {
  for (const text of ['Damar, jam berapa sekarang?', 'Damar apa kabar?', 'halo Damar, cuaca hari ini gimana?', 'Damar, stop dulu']) {
    assert.equal(voice.directedWake(text, -0.3), true, text);
  }
  for (const text of ['Damar tadi ke sini', 'Damar katanya belum pulang']) {
    assert.equal(voice.directedWake(text, -0.12), false, text);
  }
});

test('barge-in threshold follows the echo baseline and warmup never triggers', () => {
  const feed = (d, level, frames) => {
    let hit = false;
    for (let i = 0; i < frames; i++) hit = d.feed(level, 42) || hit;
    return hit;
  };
  // Quiet room: a quiet owner below the old fixed 0.022 ceiling interrupts.
  let d = voice.createBargeInDetector({ threshold: 0.022, sustainMs: 155, releaseMs: 180 });
  assert.equal(feed(d, 0.05, 8), false, 'warmup must not trigger');
  d = voice.createBargeInDetector({ threshold: 0.022, sustainMs: 155, releaseMs: 180 });
  feed(d, 0.002, 20);
  assert.ok(d.effectiveThreshold < 0.022);
  assert.equal(feed(d, 0.016, 10), true, 'quiet owner interrupts');
  // Loud echo baseline: echo peaks stay below the ceiling, owner still can.
  d = voice.createBargeInDetector({ threshold: 0.022, sustainMs: 155, releaseMs: 180 });
  feed(d, 0.012, 60);
  assert.equal(d.effectiveThreshold, 0.022);
  assert.equal(feed(d, 0.018, 20), false, 'own echo must not self-interrupt');
  assert.equal(feed(d, 0.03, 10), true, 'loud owner over echo interrupts');
});

test('accepted sentences adapt an inline-wake reference without admitting others', () => {
  const sample = x => ({ status: 'ok', embedding: [x, Math.sqrt(1 - x * x)] });
  const gate = voice.createCallSpeaker(sample(1));
  const decision = {};
  assert.equal(gate(sample(0.6), 'buka pengaturan sekarang', { avgLogprob: -0.2, audioMs: 1800 }, decision), null);
  assert.equal(decision.adapted, true);
  assert.equal(gate(sample(0), 'buka pengaturan sekarang', { avgLogprob: -0.2, audioMs: 1800 }, {}), 'OTHER_SPEAKER');
});

test('speech starting at the no-speech deadline is not cut mid-word', () => {
  const ep = voice.createTurnEndpointer();
  let verdict = null;
  for (let i = 0; i < 345; i++) verdict = ep.push(0.0004, 20);
  assert.equal(verdict, null);
  for (let i = 0; i < 20 && !verdict; i++) verdict = ep.push(0.05, 20);
  assert.equal(ep.heard, true);
  assert.equal(verdict, null);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { computeWindowGeometryForSurface } = require('../src/presence/host-policy.cjs');
const renderer = join(__dirname, '../src/presence/renderer');

test('call covers the work area and keeps the standby dock centred without stealing focus', () => {
  const opts = { mode: 'standby-orb', workArea: { x: -1400, y: 100, width: 1400, height: 860 } };
  const base = computeWindowGeometryForSurface(opts).bounds;
  const call = computeWindowGeometryForSurface({ ...opts, orbCall: true });
  assert.equal(call.focusable, false);
  assert.deepEqual(call.bounds, opts.workArea);
  assert.equal(base.height, 180);
  assert.equal(call.bounds.y + call.bounds.height, base.y + base.height);
  assert.equal(call.bounds.x + call.bounds.width / 2, base.x + base.width / 2);
});

test('call avatar preserves the original Meshy rig and weights', () => {
  const data = readFileSync(join(renderer, 'assets/damar-iron-call.glb'));
  assert.equal(data.readUInt32LE(8), data.length);
  const doc = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)));
  const joints = doc.skins[0].joints.map((index) => doc.nodes[index].name);
  assert.equal(joints.length, 33);
  for (const name of [
    'Hips',
    'Spine',
    'Spine2',
    'Neck',
    ...['Left', 'Right'].flatMap((side) => ['Shoulder', 'Arm', 'ForeArm', 'Hand'].map((part) => side + part)),
  ]) {
    assert.ok(joints.includes('mixamorig:' + name), name);
  }
  const mesh = doc.meshes[0];
  const names = mesh.extras.targetNames;
  assert.deepEqual(names, [
    'jawOpen',
    'mouthPucker',
    'mouthSmileLeft',
    'mouthSmileRight',
    'eyeBlinkLeft',
    'eyeBlinkRight',
    'browInnerUp',
    'mouthStretch',
  ]);
  assert.deepEqual(
    mesh.weights,
    names.map(() => 0),
  );
  const targets = mesh.primitives[0].targets;
  assert.equal(targets.length, names.length);
  const attrs = mesh.primitives[0].attributes;
  for (const target of targets) {
    const a = doc.accessors[target.POSITION];
    assert.equal(a.count, doc.accessors[attrs.POSITION].count);
    assert.ok(a.min.some((v, i) => v < a.max[i]));
  }
  for (const key of ['JOINTS_0', 'WEIGHTS_0'])
    assert.equal(doc.accessors[attrs[key]].count, doc.accessors[attrs.POSITION].count);
});

test('Entity v3 model preserves its vertex colours, facial controls and 33 joints', () => {
  const data = readFileSync(join(renderer, 'assets/damar-entity.glb'));
  assert.equal(
    require('node:crypto').createHash('sha256').update(data).digest('hex'),
    'ce7ad6d350e4fad9ce33276c55329a24b80d64f288a13cb04745865de9582a70',
  );
  const model = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)));
  assert.equal(model.skins[0].joints.length, 33);
  assert.deepEqual(model.meshes[0].extras.targetNames, [
    'eyeBlinkLeft',
    'eyeBlinkRight',
    'mouthOpen',
    'mouthSmile',
  ]);
  const primitive = model.meshes[0].primitives[0];
  assert.ok(Number.isInteger(primitive.attributes.COLOR_0));
  const read3 = (key) => {
    const ac = model.accessors[key];
    const base = 28 + data.readUInt32LE(12) + model.bufferViews[ac.bufferView].byteOffset;
    return new Float32Array(data.buffer, data.byteOffset + base, 3 * ac.count);
  };
  const vertices = read3(primitive.attributes.POSITION);
  for (const [i, sign] of [
    [0, 1],
    [1, -1],
  ]) {
    const delta = read3(primitive.targets[i].POSITION);
    let upper = 0,
      lower = 0;
    assert.equal(vertices.length, delta.length);
    for (let j = 0; j < vertices.length; j += 3) {
      if (!delta[j + 1] && !delta[j + 2]) continue;
      const x = sign * vertices[j],
        y = vertices[j + 1],
        z = vertices[j + 2];
      assert.ok(x > 0.075 && x < 0.279 && y > 0.976 && y < 1.208 && z > 0.185 && z < 0.394 - 0.52 * x);
      if (delta[j + 1] < -0.05) upper++;
      if (delta[j + 1] > 0.025) lower++;
    }
    assert.ok(upper > 100 && lower > 100);
  }
});
test('orb distinguishes left, double-left, right and double-right and cancels stale clicks', () => {
  const html = readFileSync(join(renderer, 'idle_present.html'), 'utf8');
  const events = {},
    actions = [];
  let pending,
    now = 0;
  const context = {
    siriOrbDock: { addEventListener: (key, fn) => (events[key] = fn) },
    uiSurfaceMode: 'STANDBY_ORB',
    callModeActive: false,
    performance: { now: () => now },
    document: { body: { dataset: {} } },
    clearTimeout: () => (pending = null),
    setTimeout: (fn) => (pending = fn),
    wakeFromMiniOrb: () => actions.push('presence'),
    callIslandMode: (_, opts) => actions.push(opts.to),
    endOrbCall() {},
    toggleOrbCall: () => actions.push('call'),
  };
  const start = html.indexOf('function resetOrbGestures()');
  vm.runInNewContext(
    'let orbLeftTimer=null,orbRightAt=null;' +
      html.slice(start, html.indexOf("window.addEventListener('pagehide'", start)),
    context,
  );
  const press = (button) =>
    events[button ? 'contextmenu' : 'click']({ button, preventDefault() {}, stopPropagation() {} });
  press(0);
  pending();
  press(0);
  press(0);
  assert.equal(pending, null);
  press(2);
  now += 550;
  press(2);
  assert.deepEqual(actions, ['presence', 'notch']);
  now += 150;
  press(2);
  assert.deepEqual(actions, ['presence', 'notch', 'call']);
});

const { align, phones, shape } = require(join(renderer, 'orb-phonemes.js'));
test('Indonesian digraphs, vowel contrast, closures and tongue positions', () => {
  assert.deepEqual(phones('nyanyi, bunga!'), ['ny', 'a', 'ny', 'i', '_', 'b', 'u', 'ng', 'a']);
  for (const p of ['b', 'm', 'p']) assert.equal(shape(p)[0], 0);
  assert.ok(shape('a')[0] > shape('i')[0]);
  assert.ok(shape('u')[1] > shape('e')[1]);
  assert.ok(shape('l')[4] > shape('a')[4]);
});
test('PCM alignment follows speech onsets, stops and internal silence', () => {
  const sampleRate = 16000;
  const pcm = new Float32Array(sampleRate);
  const audio = { duration: 1, sampleRate, getChannelData: () => pcm };
  assert.equal(align('a', audio), null);
  for (let i = 1600; i < 14400; i++) if (i < 6400 || i > 9600) pcm[i] = Math.sin(i * 0.08) * 0.7;
  const track = align('a, u', audio);
  assert.ok(track.sample(0.25)[0] > 0.8);
  assert.ok(track.sample(0.75)[1] > 0.85);
  for (const t of [-1, 0.05, 0.5, 0.95, 2]) assert.equal(track.sample(t)[0], 0);
  assert.equal(align('', audio), null);
});
test('late audio completion cannot clear a newer chunk and alignment stops on hangup', () => {
  const src = readFileSync(join(renderer, 'orb-call.js'), 'utf8');
  const env = {
    window: { requestAnimationFrame() {}, cancelAnimationFrame() {}, DamarPhonemes: { align } },
    document: { currentScript: { src: '' } },
    AbortController,
  };
  vm.runInNewContext(
    src.replace('let active = null;', 'let active = window.session={abort:new AbortController()};'),
    env,
  );
  const api = env.window.DamarOrbCall;
  const source = () => ({
    context: { currentTime: 2 },
    buffer: { duration: 0.5, sampleRate: 8000, getChannelData: () => new Float32Array(4000).fill(0.4) },
    addEventListener(_, cb) {
      this.done = cb;
    },
  });
  const first = source(),
    second = source();
  api.bindSpeech(first, 'a');
  api.bindSpeech(second, 'i');
  first.done();
  assert.ok(env.window.session.track()[2] > 0.9);
  second.context.currentTime += 0.6;
  assert.equal(env.window.session.track()[0], 0);
  api.stopSpeech();
  assert.equal(env.window.session.track, null);
});

test('stationary call controls leave the desktop floor open on either side', () => {
  const env = {
    window: { requestAnimationFrame() {}, cancelAnimationFrame() {} },
    document: { currentScript: { src: '' } },
  };
  const src = readFileSync(join(renderer, 'orb-call.js'), 'utf8');
  vm.runInNewContext(src.replace('let active = null;', 'window.floor=dockFloor;let active=null;'), env);
  for (const k of [180, 252]) {
    assert.equal(env.window.floor(0, k) * k, 78);
    assert.equal(env.window.floor(-400 / k, k), 0);
    assert.equal(env.window.floor(400 / k, k), 0);
  }
});

test('Entity v3 gestures animate sanitized Mixamo bones and follow pointer direction', () => {
  const T = require(join(renderer, 'vendor/three.min.js'));
  const src = readFileSync(join(renderer, 'orb-call.js'), 'utf8');
  const env = {
    window: { requestAnimationFrame() {}, cancelAnimationFrame() {} },
    document: { currentScript: { src: '' } },
    performance,
  };
  vm.runInNewContext(
    src.replace('let active = null;', 'window.create=createLivingEntity;let active=null;'),
    env,
  );
  const bones = ['Neck', 'RightArm', 'RightHandIndex1', 'Spine', 'Hips'].map((name) => {
    const b = new T.Bone();
    b.name = 'mixamorig' + name;
    return b;
  });
  const actor = env.window.create(T, { skeleton: { bones }, updateWorldMatrix() {} });
  const step = (i, x, phase) => actor.update(i / 30, 1 / 30, phase, { at: performance.now(), x, y: 0 }, 0.45);
  for (let i = 0; i < 85; i++) step(i, 1, 'listening');
  assert.ok(Math.abs(bones[1].quaternion.z) > 0.05);
  for (let i = 85; i < 145; i++) step(i, 1, 'speaking');
  assert.ok(bones[0].quaternion.y > 0);
  assert.ok(Math.abs(bones[2].quaternion.z) > 0.01);
  for (let i = 145; i < 205; i++) step(i, -1, 'thinking');
  assert.ok(bones[0].quaternion.y < 0);
  actor.controlled = true;
  for (const mode of [
    'walk',
    'chase',
    'hover',
    'flip',
    'sit',
    'dance',
    'hero',
    'wave',
    'picked',
    'hop',
    'sleep',
    'pet',
    'idle',
  ]) {
    actor.mode = mode;
    for (let i = 0; i < 30; i++) {
      actor.walkPhase = i * 0.25;
      const blink = step(205 + i, 0, 'listening');
      if (mode === 'sleep' || mode === 'pet') assert.equal(blink, 1);
      for (const b of bones) assert.ok(Math.abs(b.quaternion.length() - 1) < 0.0001, mode + ' ' + b.name);
    }
    assert.equal(actor.mode, mode);
  }
});

test('call responds only to explicit motion commands and leaves questions alone', () => {
  const seen = [];
  const env = {
    window: { requestAnimationFrame() {}, cancelAnimationFrame() {} },
    document: { currentScript: { src: '' } },
    performance,
  };
  const src = readFileSync(join(renderer, 'orb-call.js'), 'utf8');
  vm.runInNewContext(
    src.replace('let active = null;', 'window.setMotion=motion=>active={motion};let active=null;'),
    env,
  );
  const command = env.window.DamarOrbCall.command;
  assert.equal(command('terbang'), false);
  env.window.setMotion({
    run(name) {
      seen.push(name);
      return true;
    },
  });
  for (const text of [
    'Damar, coba terbang dong!',
    'jalan-jalan',
    'ikuti kursor',
    'kejar orb',
    'nyalakan reaktor',
    'tembak laser',
    'berhenti',
  ])
    assert.equal(command(text), true);
  for (const text of [
    'Kenapa burung bisa terbang?',
    'tolong cari jalan ke rumah',
    'apa itu laser?',
    'constructor',
  ])
    assert.equal(command(text), false);
  assert.deepEqual(seen, ['hover', 'walk', 'follow', 'chase', 'pulse', 'hero', 'idle']);
});

test('camera and hit coordinates share the same floor on wide, scaled and portrait screens', () => {
  const env = {
    window: { requestAnimationFrame() {}, cancelAnimationFrame() {} },
    document: { currentScript: { src: '' } },
  };
  const src = readFileSync(join(renderer, 'orb-call.js'), 'utf8');
  vm.runInNewContext(src.replace('let active = null;', 'window.bounds=desktopBounds;let active=null;'), env);
  for (const [w, h] of [
    [1920, 1022],
    [3440, 1382],
    [1024, 744],
    [900, 1582],
    [480, 542],
  ]) {
    const { half, top, k, ceiling, side } = env.window.bounds(w, h);
    assert.ok(Math.abs(half * k - w / 2) < 0.001);
    assert.ok(Math.abs((top + 0.094) * k - h) < 0.001);
    assert.ok(ceiling > 1.91 && side > 0.8);
    assert.ok(k <= 252);
    for (const x of [-side + 0.43, 0, side - 0.43]) {
      assert.ok(Math.abs(((x / half + 1) * w) / 2 - (w / 2 + x * k)) < 0.001);
    }
  }
});

test('muting the call cancels only the microphone and restores listening on unmute', () => {
  const html = readFileSync(join(renderer, 'idle_present.html'), 'utf8');
  const start = html.indexOf('function setOrbCallMuted');
  const end = html.indexOf('\n    }', start) + 6;
  const events = [];
  const env = {
    orbCallMuted: false,
    liveVoiceEpoch: 2,
    voiceTranscribing: false,
    damarIsSpeaking: false,
    resumeCallTimer: 1,
    clearTimeout() {
      events.push('timer');
    },
    stopCallBargeMonitor() {
      events.push('barge');
    },
    activeVoiceCapture: {
      cancel() {
        events.push('cancel');
      },
    },
    releaseVoiceUi(keep) {
      assert.equal(keep, true);
      events.push('ui');
    },
    resumeCallListening() {
      events.push('resume');
    },
  };
  vm.runInNewContext(html.slice(start, end), env);
  env.setOrbCallMuted(true);
  assert.equal(env.liveVoiceEpoch, 3);
  assert.equal(env.activeVoiceCapture, null);
  assert.equal(env.orbCallMuted, true);
  env.setOrbCallMuted(false);
  assert.equal(env.orbCallMuted, false);
  assert.deepEqual(events, ['timer', 'barge', 'cancel', 'ui', 'resume']);
});

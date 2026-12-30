'use strict';
// Damar Notch 3D stage tests (feat/notch-3d-base).
// - The shipped GLB is parsed for real: skin/joints, the Owner's baked
//   clips, and the morph targets the stage drives (asset integrity).
// - renderer-files serves the stage scripts and names the model route.
// - The stage's pure director math (speech morphs, emote emphasis,
//   gestures, poke verdicts) matches the 2D rig's semantics.
// - Fallback: with three.js or the model unavailable, create() degrades to
//   the static flame mark and every island-facing call stays safe.
// The live WebGL path is proven by the build recording, not by stubs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PRESENCE = path.join(__dirname, '../src/presence');
const GLB_PATH = path.join(PRESENCE, 'renderer/argon-assets/visuals/notch-3d/damar-notch-base-3d.glb');

function glbJson(file) {
  const d = fs.readFileSync(file);
  const ln = d.readUInt32LE(12);
  return JSON.parse(d.subarray(20, 20 + ln).toString('utf8'));
}

// ---- GLB asset integrity ---------------------------------------------------
test('notch-3d GLB: one skin, 47 joints, the Owner baked clips', () => {
  const j = glbJson(GLB_PATH);
  assert.strictEqual(j.skins.length, 1);
  assert.strictEqual(j.skins[0].joints.length, 47);
  const names = (j.animations || []).map(a => a.name);
  for (const n of ['Character_RigAction', 'Body_Head_MeshAction', 'Eyelid.L_MeshAction', 'Eyelid.R_MeshAction', 'Mouth_Details_MeshAction', 'Speech Mouth MeshAction.001'])
    assert.ok(names.includes(n), `clip ${n} present`);
});
test('notch-3d GLB: morph targets the stage drives exist by name', () => {
  const j = glbJson(GLB_PATH);
  const byName = {};
  for (const m of j.meshes) byName[m.name.replace(/[\s_]Mesh$/, '').replace(/\s+/g, '_')] = (m.extras && m.extras.targetNames) || [];
  assert.deepEqual(byName['Speech_Mouth'], ['Mouth_Open', 'Mouth_Wide', 'Mouth_Round']);
  assert.deepEqual(byName['Mouth_Details'], ['Mouth_Open', 'Mouth_Wide', 'Mouth_Round']);
  assert.deepEqual(byName['Eyelid.L'], ['Blink']);
  assert.deepEqual(byName['Eyelid.R'], ['Blink']);
  assert.deepEqual(byName['Body_Head'], ['Jaw_Open']);
});

// ---- serving ---------------------------------------------------------------
test('renderer files: 3D stage scripts injected, model route named', () => {
  const files = require(path.join(PRESENCE, 'renderer-files.cjs'));
  for (const f of ['/vendor/three.min.js', '/vendor/GLTFLoader.js', '/vendor/SkeletonUtils.js', '/damar-notch-3d.js']) {
    assert.equal(files.resolve('damar-presence://app' + f).status, 200, f);
    assert.ok(files.INJECT.includes(f), `INJECT loads ${f}`);
  }
  assert.ok(!files.INJECT.includes('damar-notch-character.js'), 'the 2D rig is no longer injected (fallback file stays on disk)');
  assert.ok(!files.INJECT.includes('damar-notch-rig-data.js'), 'rig data no longer injected');
  const model = files.resolve('damar-presence://app/notch-3d/damar-notch-base-3d.glb');
  assert.equal(model.status, 200);
  assert.equal(model.type, 'model/gltf-binary');
  assert.equal(model.body.length, fs.statSync(GLB_PATH).size);
  assert.match(files.CSP, /connect-src 'none'/, 'CSP unchanged: the renderer still cannot fetch');
});

// ---- pure director math ------------------------------------------------------
// Stub DOM before requiring the module (same pattern as the v4 rig tests).
function makeEl() {
  const el = {
    children: [], style: {}, className: '', alt: '', src: '', innerHTML: '',
    clientWidth: 200, clientHeight: 200,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { cs.forEach(c => this.children.push(c)); },
    getAttribute() { return 'head'; },
    addEventListener() {}, remove() {},
  };
  return el;
}
globalThis.document = {
  hidden: false, head: makeEl(), _byId: {},
  createElement: () => makeEl(),
  getElementById(id) { return this._byId[id] || null; },
};
globalThis.performance = { now: () => 1000 };
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
const DN3 = require(path.join(PRESENCE, 'renderer/damar-notch-3d.js'));
const P = DN3._pure;

test('speech morphs: silence is a closed mouth, envelope drives open 1:1', () => {
  for (const t of [0, 0.7, 3.3]) assert.deepEqual(P.speechMorphs(0, t), { Mouth_Open: 0, Mouth_Wide: 0, Mouth_Round: 0, Jaw_Open: 0 });
  const m = P.speechMorphs(1, 0.25);
  assert.strictEqual(m.Mouth_Open, 1);
  assert.strictEqual(m.Jaw_Open, 0.85);
  assert.ok(m.Mouth_Wide >= 0 && m.Mouth_Wide <= 0.45, `wide bounded (${m.Mouth_Wide})`);
  assert.ok(m.Mouth_Round >= 0 && m.Mouth_Round <= 0.3, `round bounded (${m.Mouth_Round})`);
  assert.strictEqual(P.speechMorphs(0.5, 1.1).Mouth_Open, 0.5);
  assert.strictEqual(P.speechMorphs(7, 0).Mouth_Open, 1, 'level clamps');
});
test('emote emphasis: every behavior emote maps, unknown falls back to senang', () => {
  for (const e of ['senang', 'berpikir', 'siaga', 'pulih', 'orbStandby', 'annoyed', 'dizzy']) {
    const x = P.emoteEmphasis(e);
    for (const k of ['pitch', 'roll', 'rate', 'bob']) assert.ok(Number.isFinite(x[k]), `${e}.${k} finite`);
    assert.ok(Math.abs(x.pitch) <= 0.15 && Math.abs(x.roll) <= 0.15, `${e} stays an emphasis, not a pose`);
  }
  assert.deepEqual(P.emoteEmphasis('nope'), P.emoteEmphasis('senang'));
  assert.ok(P.emoteEmphasis('pulih').rate < P.emoteEmphasis('siaga').rate, 'rest slows the life, alert quickens it');
});
test('gestures + poke + gaze keep the v4 semantics', () => {
  assert.ok(P.gestureTargets('wave').upperArm && P.gestureTargets('point').upperArm);
  assert.strictEqual(P.gestureTargets('dance'), null);
  // Coucou slap rules (owner parity directive): 3 slaps inside 1.7 s = dizzy
  assert.strictEqual(P.pokeVerdict([0, 100, 200], 300), 'dizzy');
  assert.strictEqual(P.pokeVerdict([0, 100], 200), 'annoyed');
  assert.strictEqual(P.pokeVerdict([0], 0), 'squash');
  assert.strictEqual(P.pokeVerdict([0, 2000], 2100), 'squash', 'stale slaps leave the window');
  assert.strictEqual(P.pokeVerdict([0, 1, 2, 3, 4, 5], 100), 'dizzy');
  const g = P.clampGaze(3, 4);
  assert.ok(Math.abs(g.x - 0.6) < 1e-9 && Math.abs(g.y - 0.8) < 1e-9);
});

// ---- HIDUP overhaul: cel shading, black eyes, procedural life ----------------
test('cel banding: 4 hue-preserving luminance bands at the locked thresholds', () => {
  assert.strictEqual(P.celBandLum(0), 0.30);
  assert.strictEqual(P.celBandLum(0.159), 0.30);
  assert.strictEqual(P.celBandLum(0.16), 0.55);
  assert.strictEqual(P.celBandLum(0.379), 0.55);
  assert.strictEqual(P.celBandLum(0.38), 0.78);
  assert.strictEqual(P.celBandLum(0.619), 0.78);
  assert.strictEqual(P.celBandLum(0.62), 1.0);
  assert.strictEqual(P.celBandLum(1), 1.0);
  // monotonic non-decreasing across the range: bands never darken a brighter pixel
  let prev = -1;
  for (let l = 0; l <= 1.0001; l += 0.01) { const b = P.celBandLum(l); assert.ok(b >= prev, `band monotonic at ${l}`); prev = b; }
});
test('cel band gain is clamped: dark saturated pixels cannot blow out', () => {
  assert.strictEqual(P.celScale(0), 1);
  assert.strictEqual(P.celScale(0.05), 2.0, 'deep shadow crimson caps at x2 (was x6 uncapped)');
  assert.ok(Math.abs(P.celScale(0.3) - 0.55 / 0.3) < 1e-9, 'mid tones keep the true band ratio');
  assert.ok(Math.abs(P.celScale(0.9) - 1.0 / 0.9) < 1e-9);
  for (let l = 0.01; l <= 1.0001; l += 0.01) { const s = P.celScale(l); assert.ok(s >= 0.55 && s <= 2.0, `gain bounded at lum ${l}`); }
});

test('black eyes: sparkle luminance survives, iris luminance collapses near-black', () => {
  assert.strictEqual(P.eyeShadeLum(0.73), null, 'above the sparkle threshold: kept verbatim');
  assert.strictEqual(P.eyeShadeLum(1), null);
  for (const l of [0, 0.1, 0.35, 0.55, 0.72]) {
    const s = P.eyeShadeLum(l);
    assert.ok(typeof s === 'number' && s >= 0.04 && s < 0.09, `iris shade near-black at lum ${l} (got ${s})`);
  }
  assert.ok(P.eyeShadeLum(0.6) > P.eyeShadeLum(0.2), 'a whisper of the original shading survives');
});
test('cel shading patch: eye materials get the eye variant + gloss, others the banding', () => {
  const hood = { name: 'hood' };
  const eyeL = { name: 'eyeL', roughness: 1, metalness: 0.5 };
  const meshes = [
    { isMesh: true, name: 'Outfit_Hood', material: hood },
    { isMesh: true, name: 'Eye_Detail.L', material: eyeL },
    { isMesh: true, name: 'Eye_Detail.R', material: eyeL },
    { isMesh: false, name: 'head' },
  ];
  const rootObj = { traverse(cb) { meshes.forEach(cb); } };
  assert.strictEqual(P.celShadeModel(rootObj), 2, 'two unique materials patched');
  assert.strictEqual(hood.userData.__cel, 'cel');
  assert.strictEqual(eyeL.userData.__cel, 'eye');
  assert.strictEqual(eyeL.roughness, 0.22, 'eyes go glossy so highlights read as sparkle');
  assert.strictEqual(eyeL.metalness, 0);
  assert.strictEqual(P.celShadeModel(rootObj), 0, 'idempotent: never double-patched');
  assert.strictEqual(P.celShadeModel(null), 0);
  // the injected GLSL implements the same thresholds as the JS mirrors
  const sh = { fragmentShader: 'void main() {\n#include <dithering_fragment>\n}' };
  hood.onBeforeCompile(sh);
  assert.ok(sh.fragmentShader.includes('0.30') && sh.fragmentShader.includes('0.55') && sh.fragmentShader.includes('0.78'), 'band targets in GLSL');
  const shEye = { fragmentShader: 'void main() {\n#include <dithering_fragment>\n}' };
  eyeL.onBeforeCompile(shEye);
  assert.ok(shEye.fragmentShader.includes('0.72'), 'sparkle threshold in eye GLSL');
});
test('procedural blink: Coucou timing - 70 ms close to 0.94, 130 ms open, 2.2+rand*3.2 s', () => {
  assert.strictEqual(P.blinkWeight(-1), 0);
  assert.strictEqual(P.blinkWeight(0), 0);
  assert.ok(Math.abs(P.blinkWeight(35) - 0.47) < 0.02, 'easeInOut attack: half depth at 35 ms');
  assert.ok(Math.abs(P.blinkWeight(70) - 0.94) < 1e-9, 'closed to 0.94 at 70 ms');
  assert.ok(Math.abs(P.blinkWeight(135) - 0.94 * 0.125) < 0.01, 'easeOut reopen half-way');
  assert.strictEqual(P.blinkWeight(200), 0);
  assert.strictEqual(P.blinkDelay(0), 2.2);
  assert.ok(Math.abs(P.blinkDelay(1) - 5.4) < 1e-9);
  for (let i = 0; i < 200; i++) { const d = P.blinkDelay(Math.random()); assert.ok(d >= 2.2 && d <= 5.4, `delay in window (${d})`); }
});
test('Coucou spring model: SwiftUI response/damping params', () => {
  const main = P.swiftSpring(0.5, 0.72);
  assert.ok(main.k > 150 && main.k < 166, `main k=${main.k}`);
  assert.ok(main.d > 17 && main.d < 19.5, `main d=${main.d}`);
  const mouth = P.swiftSpring(0.25, 0.6);
  assert.ok(mouth.k > 600 && mouth.k < 665, `mouth k=${mouth.k}`);
  assert.ok(mouth.d > 28 && mouth.d < 32, `mouth d=${mouth.d}`);
});
test('poke squash timeline + error head-shake match the Coucou numbers', () => {
  assert.deepEqual(P.pokeSquash(-5), { sx: 1, sy: 1 });
  assert.ok(Math.abs(P.pokeSquash(70).sy - 0.78) < 1e-9, 'squash bottoms at 0.78 by 70 ms');
  assert.ok(Math.abs(P.pokeSquash(200).sy - 1.10) < 1e-9, 'overshoot 1.10 at 200 ms');
  assert.ok(P.pokeSquash(35).sy > 0.78 && P.pokeSquash(35).sy < 1);
  assert.strictEqual(P.pokeSquash(370).sy, 1);
  assert.strictEqual(P.headShake(0), 0);
  assert.ok(Math.abs(P.headShake(50) - 0.14) < 1e-9);
  assert.ok(Math.abs(P.headShake(120) + 0.14) < 1e-9);
  assert.strictEqual(P.headShake(280), 0);
  assert.strictEqual(P.headShake(400), 0);
});
test('greeting pose: the Coucou 4.6 s choreography as a pure function', () => {
  assert.strictEqual(P.greetingPose(0).scale, 0.15, 'body starts shrunk');
  assert.ok(Math.abs(P.greetingPose(0.6).scale - 1) < 1e-9, 'grown by 0.6 s');
  assert.ok(P.greetingPose(0.60).sy <= 0.87, 'landing squash ~0.86 at 0.60 s');
  assert.ok(Math.abs(P.greetingPose(0.73).sy - 1.18) < 0.01, 'stretch peaks +18% at 0.73 s');
  assert.ok(P.greetingPose(2.0).xOff < -0.05, 'slid aside by 2 s');
  assert.ok(Math.abs(P.greetingPose(0.675).lid - 0.9) < 0.01, 'happy lid hold mid 0.55-0.8');
  assert.ok(Math.abs(P.greetingPose(2.01).blink - 0.94) < 0.02, 'scripted blink at 1.95 s');
  assert.strictEqual(P.greetingPose(2.0).gazeY, -0.5, 'scripted gaze up during the wave');
  assert.strictEqual(P.greetingPose(3.0).gazeY, 0.45, 'scripted gaze down after');
  assert.strictEqual(P.greetingPose(3.0).gazeX, 0.15);
  const end = P.greetingPose(4.6);
  assert.strictEqual(end.scale, 1); assert.strictEqual(end.xOff, 0); assert.strictEqual(end.yOff, 0);
  assert.strictEqual(end.lid, 0); assert.strictEqual(end.blink, 0);
});
test('small greet pose + costume swap envelope', () => {
  assert.strictEqual(P.greetPose(0).scale, 0.7);
  assert.ok(Math.abs(P.greetPose(0.35).scale - 1) < 1e-9);
  assert.ok(Math.abs(P.greetPose(0.61).blink - 0.94) < 0.02, 'scripted blink at 0.55 s');
  assert.strictEqual(P.costumeScale(-1), 1);
  assert.ok(Math.abs(P.costumeScale(0.18) - 0.90) < 1e-9, 'out phase ends at 0.90 by 180 ms');
  assert.strictEqual(P.costumeScale(0.53), 1);
  assert.strictEqual(P.costumeScale(2), 1);
});
test('gaze wander stays inside the comfortable cone', () => {
  for (let i = 0; i < 200; i++) {
    const w = P.gazeWander(Math.random(), Math.random());
    assert.ok(Math.abs(w.x) <= 0.72 && w.y >= -0.34 && w.y <= 0.42, `wander bounded (${w.x}, ${w.y})`);
  }
});

// ---- INSIDE: stage stroll (the PERCH apron is superseded, Owner 13:56) ------
test('walk pose: anti-phase legs and arms, knees bend one at a time, bounded bob', () => {
  for (let p = 0; p < Math.PI * 2; p += 0.05) {
    const w = P.walkPose(p);
    assert.ok(Math.abs(w.thighL + w.thighR) < 1e-9, `thighs anti-phase at ${p}`);
    assert.ok(Math.abs(w.armL + w.armR) < 1e-9, `arms anti-phase at ${p}`);
    assert.ok(Math.abs(w.thighL) <= 0.52 && Math.abs(w.armL) <= 0.30, 'swing amplitudes bounded');
    assert.ok(w.shinL >= 0 && w.shinL <= 0.62 && w.shinR >= 0 && w.shinR <= 0.62, 'knees bend forward only');
    assert.ok(!(w.shinL > 0.01 && w.shinR > 0.01), 'never both knees bent at once');
    assert.ok(w.bob >= 0 && w.bob <= 0.022, 'bob bounded');
    assert.ok(Math.abs(w.footL) <= 0.58 && Math.abs(w.footR) <= 0.58, 'feet stay near flat');
    const w2 = P.walkPose(p + 0.01);
    assert.ok(Math.abs(w2.thighL - w.thighL) <= 0.006, 'pose is continuous in phase');
  }
  // mid-swing: one leg forward with its knee lifted, the other planted back
  const mid = P.walkPose(0);
  assert.ok(mid.shinL > 0.4 && mid.shinR === 0, 'lead knee lifts at phase 0');
});
test('walk targets: inside the corridor, always a real stroll', () => {
  assert.ok(P.WALK_RANGE > 1 && P.WALK_SPEED > 0 && P.WALK_SPEED <= 1, 'corridor + stroll speed sane');
  for (const x of [-1.35, -0.85, -0.4, -0.12, 0, 0.12, 0.4, 0.85, 1.35]) {
    for (const r of [0, 0.25, 0.5, 0.75, 1]) {
      const t = P.pickWalkTarget(x, r);
      assert.ok(t >= -P.WALK_RANGE && t <= P.WALK_RANGE, `target in corridor (${x}, ${r} -> ${t})`);
      assert.ok(Math.abs(t - x) >= 0.65, `target is a real walk (${x}, ${r} -> ${t})`);
    }
  }
  assert.ok(P.pickWalkTarget(0.85, 0) < 0.85, 'from the right side it walks back left');
  assert.ok(P.pickWalkTarget(-0.85, 0) > -0.85, 'from the left side it walks back right');
  assert.strictEqual(P.walkSpeedFactor(0), 0.3, 'gentle arrival floor');
  assert.strictEqual(P.walkSpeedFactor(0.3), 1);
  assert.strictEqual(P.walkSpeedFactor(2), 1);
  assert.ok(P.walkSpeedFactor(0.15) > 0.3 && P.walkSpeedFactor(0.15) < 1, 'eases in between');
});

// ---- fallback ----------------------------------------------------------------
test('emissive masking: unmasked outfit emission gets the diffuse mask, others untouched', () => {
  const hood = { emissive: { r: 1, g: 0.48, b: 0.1 }, emissiveIntensity: 2.7, map: { id: 'diffuse' }, emissiveMap: null };
  const hem = { emissive: { r: 0.75, g: 0.39, b: 0.09 }, emissiveIntensity: 1, map: null, emissiveMap: null };
  const head = { emissive: { r: 0, g: 0, b: 0 }, emissiveIntensity: 1, map: { id: 'diffuse' }, emissiveMap: null };
  const already = { emissive: { r: 1, g: 0.5, b: 0.1 }, emissiveIntensity: 1, map: { id: 'd' }, emissiveMap: { id: 'e' } };
  const meshes = [hood, hem, head, already].map((m) => ({ isMesh: true, material: m }));
  const rootObj = { traverse(cb) { meshes.forEach(cb); cb({ isMesh: false }); } };
  const n = P.maskEmissiveWithDiffuse(rootObj);
  assert.equal(n, 1);
  assert.equal(hood.emissiveMap, hood.map, 'hood emission masked by its diffuse');
  assert.equal(hem.emissiveMap, null, 'no diffuse map -> flat emission kept');
  assert.equal(head.emissiveMap, null, 'black emissive untouched');
  assert.equal(already.emissiveMap.id, 'e', 'existing emissive map untouched');
  assert.equal(P.maskEmissiveWithDiffuse(null), 0);
});

test('fallback: no three.js -> flame mark state, island calls stay safe', () => {
  const api = DN3.create({ isVisible: () => true, reducedMotion: () => false, loadBytes: () => Promise.reject(new Error('no bridge')) });
  const host = makeEl();
  const view = api.attach(host);
  api.start();
  assert.equal(api._state.modelStatus, 'failed');
  assert.ok(view.fb.classList.contains('on'), 'fallback flame mark shown');
  // every call the island makes must be a safe no-op on the fallback path
  api.setEmote('siaga'); api.setEmote('nope');
  assert.strictEqual(api.setCostume('chef'), true);
  assert.strictEqual(api.setCostume('nope'), false);
  assert.strictEqual(api.setGesture('point'), true);
  assert.strictEqual(api.setGesture('spin'), false);
  api.setSpeaking(true); api.setSpeechLevel(0.8); api.setSpeaking(false);
  api.celebrate(); api.dance(); api.greet();
  assert.ok(['squash', 'annoyed', 'dizzy'].includes(api.poke()));
  api.setGaze(1, 1); api.setHover(true); api.relayout(); api.stop();
  api.playIntro(); api.playGreet(); api.reactError(); api.reactQuestion();
  api.setMediaPlaying(true); api.setMediaPlaying(false);
  // stroll API on the fallback path: no stage view -> safe refusal; the
  // PERCH-era perchLayout() API is gone with the apron (Owner correction).
  assert.strictEqual(api.stroll(), false, 'no stage view, no stroll');
  assert.strictEqual(api.perchLayout, undefined, 'perchLayout removed with the perch');
});
test('fallback: model bytes rejected -> failed state, no throw', async () => {
  const fakeThree = { GLTFLoader: function () {}, SkeletonUtils: { clone: x => x } };
  const api = DN3.create({ THREE: fakeThree, isVisible: () => true, reducedMotion: () => false, loadBytes: () => Promise.reject(new Error('ipc down')) });
  api.attach(makeEl());
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(api._state.modelStatus, 'failed');
});

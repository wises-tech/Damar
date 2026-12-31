/* damar-iron.js — Presence 3D viewer for the owner-supplied damar-iron.glb.
 * Classic scripts (vendor/three.min.js + vendor/GLTFLoader.js, global THREE).
 * Procedural animation (the GLB has no rig/animations) + emotion state machine
 * + lip-sync hook driven by an amplitude value or an attached MediaStream.
 *
 * API (window.damarIron):
 *   setState('idle'|'listen'|'speak'|'think')
 *   setEmotion('neutral'|'happy'|'angry'|'focus'|'curious')
 *   setAmplitude(0..1)          — lip-sync level for the current frame window
 *   attachAudio(mediaStream)    — compute the level from a WebAudio analyser
 *   say(ms)                     — enter speak state and auto-return to idle
 *   getState() / getEmotion() / loaded
 * Also reacts to postMessage({type:'damar-iron-state'|'damar-iron-emotion', ...}).
 */
(function () {
  'use strict';
  var stage = document.getElementById('stage');
  var stateEl = document.getElementById('state');
  var errEl = document.getElementById('err');

  var STATES = ['idle', 'listen', 'speak', 'think'];
  var EMOTIONS = {
    neutral: { life: 0xcfe3ff, key: 0xffe2b0, rim: 0x7fb2ff, bob: 1.0, tilt: 0.00, yaw: 0.10 },
    happy:   { life: 0xfff0c0, key: 0xffd980, rim: 0xffb040, bob: 1.4, tilt: 0.00, yaw: 0.16 },
    angry:   { life: 0xffd0c0, key: 0xff9a70, rim: 0xff4020, bob: 1.2, tilt: 0.05, yaw: 0.05 },
    focus:   { life: 0xdff0ff, key: 0xe8f0ff, rim: 0x80c0ff, bob: 0.5, tilt: 0.03, yaw: 0.02 },
    curious: { life: 0xe8dcff, key: 0xf0d8ff, rim: 0xb080ff, bob: 1.1, tilt: 0.10, yaw: 0.22 }
  };

  var state = 'idle';
  var emotion = 'neutral';
  var amplitude = 0;
  var amplitudeDecay = 0.90;
  var speakUntil = 0;
  var analyser = null, audioData = null;

  if (typeof THREE === 'undefined' || typeof THREE.GLTFLoader === 'undefined') {
    errEl.style.display = 'flex';
    errEl.textContent = 'three.js / GLTFLoader tidak termuat.';
    return;
  }

  var renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  stage.appendChild(renderer.domElement);

  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.01, 1000);
  camera.position.set(0, 0.4, 3.2);

  var hemi = new THREE.HemisphereLight(0xcfe3ff, 0x1a1410, 0.9);
  scene.add(hemi);
  var key = new THREE.DirectionalLight(0xffe2b0, 1.6);
  key.position.set(3, 5, 4);
  scene.add(key);
  var rim = new THREE.DirectionalLight(0x7fb2ff, 0.9);
  rim.position.set(-4, 2, -3);
  scene.add(rim);

  var root = new THREE.Group();
  scene.add(root);
  var model = null;
  var clock = new THREE.Clock();
  var baseY = 0;

  var loader = new THREE.GLTFLoader();
  loader.load('./assets/damar-iron.glb', function (gltf) {
    model = gltf.scene || gltf.scenes[0];
    var box = new THREE.Box3().setFromObject(model);
    var size = box.getSize(new THREE.Vector3());
    var centre = box.getCenter(new THREE.Vector3());
    var maxDim = Math.max(size.x, size.y, size.z) || 1;
    model.position.sub(centre);
    model.scale.setScalar(2.2 / maxDim);
    root.add(model);
    box.setFromObject(model);
    var h = (box.max.y - box.min.y) || 1;
    camera.position.set(0, 0.05 * h, Math.max(2.4, h * 1.55));
    camera.lookAt(0, 0, 0);
    window.damarIron.loaded = true;
    window.postMessage({ type: 'damar-iron-ready' }, '*');
  }, undefined, function (e) {
    errEl.style.display = 'flex';
    errEl.textContent = 'Gagal memuat damar-iron.glb — ' + (e && e.message ? e.message : e);
  });

  function paintHud() {
    if (stateEl) stateEl.textContent = state + (emotion !== 'neutral' ? ' · ' + emotion : '');
  }

  function setState(next) {
    if (STATES.indexOf(next) < 0) return;
    state = next;
    if (next === 'speak' && !speakUntil) speakUntil = performance.now() + 2500;
    if (next !== 'speak') speakUntil = 0;
    paintHud();
  }

  function setEmotion(next) {
    if (!EMOTIONS[next]) return;
    emotion = next;
    var e = EMOTIONS[emotion];
    hemi.color.setHex(e.life);
    key.color.setHex(e.key);
    rim.color.setHex(e.rim);
    paintHud();
  }

  function setAmplitude(v) {
    var n = Number(v);
    if (!isFinite(n)) return;
    amplitude = Math.max(0, Math.min(1, n));
    if (state !== 'speak') { state = 'speak'; paintHud(); }
    speakUntil = performance.now() + 900;
  }

  function attachAudio(stream) {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      var ctx = new Ctx();
      var src = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      src.connect(analyser);
      audioData = new Uint8Array(analyser.fftSize);
      return true;
    } catch (e) { analyser = null; return false; }
  }

  function say(ms) {
    state = 'speak';
    speakUntil = performance.now() + (Number(ms) > 0 ? Number(ms) : 2000);
    paintHud();
  }

  window.damarIron = {
    setState: setState, getState: function () { return state; },
    setEmotion: setEmotion, getEmotion: function () { return emotion; },
    setAmplitude: setAmplitude, attachAudio: attachAudio, say: say,
    loaded: false
  };

  window.addEventListener('message', function (ev) {
    var d = ev && ev.data;
    if (!d) return;
    if (d.type === 'damar-iron-state' && d.state) setState(d.state);
    if (d.type === 'damar-iron-emotion' && d.emotion) setEmotion(d.emotion);
    if (d.type === 'damar-iron-amplitude') setAmplitude(d.value);
  });

  window.addEventListener('resize', function () {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  function frame() {
    requestAnimationFrame(frame);
    var t = clock.getElapsedTime();
    var now = performance.now();

    // Lip-sync: prefer the live analyser, else decay the last amplitude.
    if (analyser && audioData) {
      analyser.getByteTimeDomainData(audioData);
      var sum = 0;
      for (var i = 0; i < audioData.length; i++) {
        var x = (audioData[i] - 128) / 128;
        sum += x * x;
      }
      var rms = Math.sqrt(sum / audioData.length);
      amplitude = Math.min(1, rms * 3.2);
      if (amplitude > 0.02) { state = 'speak'; speakUntil = now + 900; paintHud(); }
    } else if (amplitude > 0.001) {
      amplitude *= amplitudeDecay;
    }

    // Speech window expiry: return to idle when talk finishes.
    if (state === 'speak' && speakUntil && now > speakUntil && amplitude < 0.05) {
      state = 'idle';
      speakUntil = 0;
      amplitude = 0;
      paintHud();
    }

    var em = EMOTIONS[emotion] || EMOTIONS.neutral;
    if (model) {
      var bobAmp = (state === 'speak' ? 0.03 : state === 'listen' ? 0.012 : state === 'think' ? 0.008 : 0.018) * em.bob;
      var bobFreq = state === 'speak' ? 3.2 : state === 'think' ? 0.6 : 1.1;
      root.position.y = baseY + Math.sin(t * bobFreq) * bobAmp;
      root.rotation.y = Math.sin(t * 0.35) * (state === 'listen' ? 0.18 : em.yaw);
      root.rotation.x = (state === 'listen' ? 0.04 : 0) + em.tilt;
      if (state === 'speak') {
        var lip = amplitude * 0.06;
        var s = 1 + Math.sin(t * 9.0) * 0.008 + lip;
        root.scale.set(1 + lip * 0.4, s, 1 + lip * 0.4);
      } else if (root.scale.x !== 1) {
        root.scale.set(1, 1, 1);
      }
    }
    renderer.render(scene, camera);
  }
  frame();
})();

// Local, owner-supplied GLB. The existing Presence call controller owns audio.
(() => {
  'use strict';
  const schedule = window.requestAnimationFrame.bind(window),
    unschedule = window.cancelAnimationFrame.bind(window);
  const assetBase = document.currentScript.src;
  let active = null;
  const labels = {
    listening: 'Mendengarkan',
    thinking: 'Berpikir',
    speaking: 'Berbicara',
    confirming: 'Menunggu jawaban',
    ending: 'Mengakhiri',
  };

  // Coordinates refer to the unposed Meshy mesh, in metres. Skinning then
  // carries the expression with the neck, even when the torso turns.
  function setupFace(T, avatar) {
    const material = avatar.material;
    const face = new T.Vector4(),
      lips = new T.Vector3();
    const sweep = { value: -1 };
    const keys = avatar.morphTargetDictionary,
      weights = avatar.morphTargetInfluences;
    function move(name, value) {
      if (keys?.[name] != null) weights[keys[name]] = value;
    }
    function drive(thinking, listen, t, still) {
      move('mouthOpen', face.x);
      move('mouthSmile', Math.min(1, face.w * (1 - face.y) + lips.x * 0.32));
      move('eyeBlinkLeft', face.z);
      move('eyeBlinkRight', face.z);
      sweep.value = still ? 1 : T.MathUtils.smoothstep(t, 0.05, 0.94);
    }
    material.onBeforeCompile = (shader) => {
      shader.uniforms.callFace = { value: face };
      shader.uniforms.callLips = { value: lips };
      shader.uniforms.callSweep = sweep;
      shader.vertexShader =
        'varying vec3 restPoint; uniform float callSweep;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nrestPoint=position;',
        );
      shader.fragmentShader =
        'varying vec3 restPoint; uniform vec4 callFace; uniform vec3 callLips; uniform float callSweep;\n' +
        shader.fragmentShader.replace(
          '#include <output_fragment>',
          `
        // The transparent window has no environment map. Give only metal
        // texels broad studio reflections using the normal-mapped surface.
        vec3 ray=reflect(vec3(0.,0.,-1.),normal);
        float key=pow(max(dot(ray,normalize(vec3(-.6,.8,.65))),0.),5.);
        float strip=exp(-18.*pow(abs(ray.x-.68),2.))*smoothstep(-.65,.4,ray.z);
        vec3 studio=vec3(.53,.52,.50)+vec3(1.,.95,.85)*key+
          vec3(.63,.76,1.)*strip;
        studio*=.56+.58*smoothstep(-.56,.78,normal.y+.22*normal.z);
        outgoingLight+=metalnessFactor*diffuseColor.rgb*studio;
        if(callSweep<=0.)discard;
        float front=callSweep*2.6-restPoint.y;
        float openLip=callFace.x, roundLip=callFace.y, smile=callFace.w;
        vec2 p=vec2(abs(restPoint.x),restPoint.y);
        if(restPoint.z>.32 && p.x<.075 && abs(p.y-.93)<.062){
          float width=.032+.009*smile+.006*openLip-.012*roundLip+.009*callLips.x;
          float x=p.x/width;
          float y=p.y-.932+.009*openLip-(.002+.009*smile)*(1.-roundLip)*x*x;
          float height=.0025+.022*openLip;
          float dist=length(vec2(x,(y/height)*(1.+.20*x*x)));
          float edge=max(.045,.0018/height);
          vec3 inside=mix(vec3(.054,.009,.014),vec3(.57,.095,.104),1.-smoothstep(-.9,-.34,y/height));
          inside=mix(inside,vec3(.98,.87,.72),smoothstep(.7-.51*callLips.y,.89-.51*callLips.y,y/height)*smoothstep(.04,.17,openLip)*(1.-roundLip));
          float tongue=length(vec2(x*1.65,(y/height+.73-.53*callLips.z)*1.6));
          inside=mix(inside,vec3(.8,.18,.17),(1.-smoothstep(.78,1.,tongue))*callLips.z);
          // Keep Entity's sculpted neutral lips. Accent only the active phoneme.
          outgoingLight=mix(outgoingLight,inside,.65*smoothstep(.02,.28,openLip)*(1.-smoothstep(1.-edge,1.+edge,dist)));
        }
        // Reveal the lit material without an emissive outline.
        float heat=1.-smoothstep(-.25,.42,front);
        outgoingLight*=mix(vec3(1.),vec3(1.,.81,.59),heat);
        #include <output_fragment>`,
        );
    };
    return { face, lips, drive };
  }

  // Adapted from the owner's damar-entity-tauri-v3/src/app.js.
  // Presence owns the window, voice and call lifecycle. Entity owns the pose.
  function createLivingEntity(THREE, avatar) {
    function orgNoise(t, seed = 0) {
      return (
        Math.sin(t * 1.13 + seed) * 0.52 +
        Math.sin(t * 2.47 + seed * 1.7) * 0.31 +
        Math.sin(t * 4.19 + seed * 2.9) * 0.17
      );
    }
    function springStep(st, target, k, damp, dt) {
      const f = (target - st.v) * k - st.vel * damp;
      st.vel += f * dt;
      st.v += st.vel * dt;
      return st.v;
    }

    // --- Character-Space 33-Bone Native 3D Morph Living Entity ---
    class LivingEntity {
      constructor() {
        this.bones = {};
        this.restLocalPos = {};
        this.restLocalQuat = {};
        this.invRestWorldQuat = {};
        avatar.updateWorldMatrix(true, false);
        for (const bone of avatar.skeleton.bones) {
          // GLTFLoader sanitises colons in Mixamo node names.
          const key = bone.name.replace(/^mixamorig:?/, 'mixamorig:');
          this.bones[key] = bone;
          this.restLocalPos[key] = bone.position.clone();
          this.restLocalQuat[key] = bone.quaternion.clone();
          this.invRestWorldQuat[key] = bone.getWorldQuaternion(new THREE.Quaternion()).invert();
        }
        this.time = 0;
        this.nextBlink = 1.5;
        this.blinkVal = 0;
        this.blinkStage = 0;
        this.cursorWorld = new THREE.Vector3(0, 1, 0);
        this.pos = new THREE.Vector3();
        this.lastCursorMove = -5;
        this.idleSub = 'akimbo';
        this.idleSubTimer = 4;

        this.gazeTarget = { x: 0, y: 0 };
        this.nextGazeShift = 1.6;
        this.sprHeadY = { v: 0, vel: 0 };
        this.sprHeadX = { v: 0, vel: 0 };
        this.sprSpineZ = { v: 0, vel: 0 };
        this.sprHeadZ = { v: 0, vel: 0 };
      }
      poseBone(name, pitchX, yawY, rollZ, alpha = 0.16) {
        const bone = this.bones[name];
        const restQ = this.restLocalQuat[name];
        const invW = this.invRestWorldQuat[name];
        if (!bone || !restQ || !invW) return;
        const charQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitchX, yawY, rollZ, 'YXZ'));
        const wQ = invW.clone().invert();
        const localDelta = invW.clone().multiply(charQ).multiply(wQ);
        bone.quaternion.slerp(restQ.clone().multiply(localDelta), alpha);
      }

      poseFingers(side, baseCurl, waveAmp = 0.0, alpha = 0.22) {
        const s = side === 'L' ? 'Left' : 'Right';
        const dir = side === 'L' ? -1 : 1;
        const t = this.time;
        const c1 = THREE.MathUtils.clamp(baseCurl + Math.sin(t * 3.4) * waveAmp, 0, 1);
        const c2 = THREE.MathUtils.clamp(baseCurl + Math.sin(t * 3.4 - 0.7) * waveAmp, 0, 1);
        const ct = THREE.MathUtils.clamp(baseCurl * 0.8 + Math.sin(t * 3.4 - 1.3) * waveAmp, 0, 1);
        this.poseBone(`mixamorig:${s}HandIndex1`, 0, dir * c1 * 0.12, dir * c1 * 0.78, alpha);
        this.poseBone(`mixamorig:${s}HandIndex3`, 0, 0, dir * c1 * 0.9, alpha);
        this.poseBone(`mixamorig:${s}HandMiddle1`, 0, dir * c2 * 0.1, dir * c2 * 0.82, alpha);
        this.poseBone(`mixamorig:${s}HandMiddle3`, 0, 0, dir * c2 * 0.95, alpha);
        this.poseBone(`mixamorig:${s}HandThumb1`, ct * 0.36, -dir * ct * 0.32, 0, alpha);
        this.poseBone(`mixamorig:${s}HandThumb3`, ct * 0.48, 0, 0, alpha);
      }
      pickIdleSub() {
        const subs = ['akimbo', 'inspect_palm', 'stretch', 'groove', 'curious'];
        let next = subs[Math.floor(Math.random() * subs.length)];
        if (next === this.idleSub) next = subs[(subs.indexOf(next) + 1) % subs.length];
        this.idleSub = next;
        this.idleSubTimer = 3.0 + Math.random() * 2.4;
      }

      update(t, dt, phase, attention, level) {
        const sDt = Math.min(0.05, dt);
        this.time = t;
        const isSpeaking = phase === 'speaking';
        if (!this.controlled) this.mode = t < 3.34 ? 'wave' : 'idle';
        const tracking = attention && performance.now() - attention.at < 1600;
        if (tracking) {
          this.lastCursorMove = t;
          this.cursorWorld.set(
            attention.wx ?? attention.x * 1.6,
            attention.wy ?? 1.15 - attention.y * 1.18,
            0,
          );
        }
        this.cursorNear = tracking && Math.hypot(attention.x, attention.y) < 0.36;
        if (phase === 'thinking') this.idleSub = 'inspect_palm';
        else if ((this.idleSubTimer -= sDt) <= 0) this.pickIdleSub();
        const breath = Math.sin(t * 2.15) * 0.72 + Math.sin(t * 4.3 + 0.8) * 0.18 + orgNoise(t, 1.3) * 0.15;
        this.nextGazeShift -= sDt;
        if (this.nextGazeShift <= 0) {
          this.nextGazeShift = 1.4 + Math.random() * 2.4;
          this.gazeTarget.x = (Math.random() - 0.5) * 0.78;
          this.gazeTarget.y = (Math.random() - 0.42) * 0.34;
        }
        const cursorActive = t - this.lastCursorMove < 2.4;
        const rawLookX = cursorActive
          ? THREE.MathUtils.clamp((this.cursorWorld.x - this.pos.x) * 0.38, -0.62, 0.62)
          : this.gazeTarget.x;
        const rawLookY = cursorActive
          ? THREE.MathUtils.clamp((this.cursorWorld.y - (this.pos.y + 1.15)) * 0.32, -0.32, 0.32)
          : this.gazeTarget.y;
        const lookDx = springStep(this.sprHeadY, rawLookX, 34, 8.5, sDt);
        const lookDy = springStep(this.sprHeadX, rawLookY, 34, 8.5, sDt);
        const hips = this.bones['mixamorig:Hips'];
        const hr = this.restLocalPos['mixamorig:Hips'];

        if (this.mode === 'walk' || (this.mode === 'chase' && this.pos.y < 0.15)) {
          const w = this.walkPhase,
            s = Math.sin(w),
            sLag = Math.sin(w - 0.5),
            c = Math.cos(w);
          if (hips && hr) {
            hips.position.x = hr.x;
            hips.position.y = hr.y - 0.02 + Math.abs(c) * 0.028;
          }
          this.poseBone('mixamorig:Hips', 0.06, -s * 0.15, c * 0.05, 0.24);
          this.poseBone('mixamorig:Spine', 0.05, s * 0.11, -c * 0.03, 0.2);
          this.poseBone('mixamorig:Spine1', 0.03, s * 0.09, 0, 0.2);
          this.poseBone('mixamorig:Spine2', 0.03, s * 0.09, 0, 0.2);
          this.poseBone('mixamorig:Neck', -0.05, lookDx * 0.4, 0, 0.18);
          this.poseBone('mixamorig:LeftArm', s * 0.58, 0, -0.56, 0.24);
          this.poseBone('mixamorig:LeftForeArm', -0.38 - Math.max(0, -sLag) * 0.48, 0, 0, 0.24);
          this.poseBone('mixamorig:RightArm', -s * 0.58, 0, 0.56, 0.24);
          this.poseBone('mixamorig:RightForeArm', -0.38 - Math.max(0, sLag) * 0.48, 0, 0, 0.24);
          this.poseFingers('L', 0.62, 0.12);
          this.poseFingers('R', 0.62, 0.12);
          this.poseBone('mixamorig:LeftUpLeg', -s * 0.58, 0, 0, 0.28);
          this.poseBone('mixamorig:LeftLeg', Math.max(0, -c) * 0.78, 0, 0, 0.28);
          this.poseBone('mixamorig:LeftFoot', sLag * 0.3, 0, 0, 0.26);
          this.poseBone('mixamorig:RightUpLeg', s * 0.58, 0, 0, 0.28);
          this.poseBone('mixamorig:RightLeg', Math.max(0, c) * 0.78, 0, 0, 0.28);
          this.poseBone('mixamorig:RightFoot', -sLag * 0.3, 0, 0, 0.26);
        } else if (this.mode === 'sit') {
          const swingL = Math.sin(t * 2.8),
            swingR = Math.sin(t * 2.8 + 1.35),
            lean = Math.sin(t * 1.1) * 0.05;
          if (hips && hr) {
            hips.position.x = hr.x;
            hips.position.y = THREE.MathUtils.lerp(hips.position.y, hr.y, 0.16);
          }
          this.poseBone('mixamorig:Hips', -0.05, 0, lean * 0.5, 0.16);
          this.poseBone('mixamorig:Spine', 0.12 + breath * 0.025, 0, lean, 0.16);
          this.poseBone('mixamorig:Spine2', 0.04, lookDx * 0.25, 0, 0.16);
          this.poseBone('mixamorig:Neck', -lookDy * 0.3, lookDx * 0.65, Math.sin(t * 0.9) * 0.1, 0.16);
          this.poseBone('mixamorig:LeftArm', 0.18, 0.12, -0.44, 0.16);
          this.poseBone('mixamorig:LeftForeArm', -0.28, 0, 0.12, 0.16);
          this.poseFingers('L', 0.18, 0.08);
          this.poseBone('mixamorig:RightArm', -0.52, -0.18, 0.54, 0.16);
          this.poseBone('mixamorig:RightForeArm', -0.72, 0, 0, 0.16);
          this.poseFingers('R', 0.36, 0.25);
          this.poseBone('mixamorig:LeftUpLeg', -1.3, 0.14, 0, 0.18);
          this.poseBone('mixamorig:LeftLeg', 1.04 + swingL * 0.16, 0, 0, 0.18);
          this.poseBone('mixamorig:LeftFoot', 0.18 + swingL * 0.18, 0, 0, 0.18);
          this.poseBone('mixamorig:RightUpLeg', -1.3, -0.14, 0, 0.18);
          this.poseBone('mixamorig:RightLeg', 1.04 + swingR * 0.16, 0, 0, 0.18);
          this.poseBone('mixamorig:RightFoot', 0.18 + swingR * 0.18, 0, 0, 0.18);
        } else if (this.mode === 'wave') {
          const wv = Math.sin(t * 9.5);
          if (hips && hr) hips.position.copy(hr);
          this.poseBone('mixamorig:Hips', 0, 0, 0, 0.25);
          this.poseBone('mixamorig:Spine', -0.04, 0.08, -0.06, 0.16);
          this.poseBone('mixamorig:Neck', -0.06 - lookDy * 0.2, lookDx * 0.5, 0.14, 0.18);
          this.poseBone('mixamorig:LeftArm', 0.12, 0, -0.42, 0.18);
          this.poseBone('mixamorig:LeftForeArm', -0.95, 0, -0.35, 0.18);
          this.poseFingers('L', 0.55, 0.05);
          this.poseBone('mixamorig:RightArm', -0.55, -0.2, -0.78 + wv * 0.14, 0.22);
          this.poseBone('mixamorig:RightForeArm', -1.15, 0, -0.25 + wv * 0.34, 0.24);
          this.poseBone('mixamorig:RightHand', 0, 0.15, wv * 0.35, 0.26);
          this.poseFingers('R', 0.06, 0.12);
          ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'].forEach((b) =>
            this.poseBone(`mixamorig:${b}`, 0, 0, 0, 0.25),
          );
        } else if (this.mode === 'hero') {
          if (hips && hr) hips.position.copy(hr);
          this.poseBone('mixamorig:Hips', 0.05, -0.35, 0, 0.18);
          this.poseBone('mixamorig:Spine2', 0.02, 0.22, 0, 0.18);
          this.poseBone('mixamorig:Neck', -0.05, 0.28 + lookDx * 0.3, -0.06, 0.18);
          this.poseBone('mixamorig:RightArm', -1.42, -0.1, 0.18, 0.22);
          this.poseBone('mixamorig:RightForeArm', -0.12, 0, 0, 0.22);
          this.poseBone('mixamorig:RightHand', -0.82, 0, 0, 0.24);
          this.poseFingers('R', 0.04, 0.08);
          this.poseBone('mixamorig:LeftArm', 0.28, 0, -0.45, 0.18);
          this.poseBone('mixamorig:LeftForeArm', -0.58, 0, 0, 0.18);
          this.poseFingers('L', 0.88, 0.0);
        } else if (this.mode === 'dance') {
          const b = t * 7.5,
            sb = Math.sin(b),
            cb = Math.cos(b),
            sb2 = Math.sin(b * 0.5);
          if (hips && hr) {
            hips.position.x = hr.x + sb2 * 0.03;
            hips.position.y = hr.y - Math.abs(sb) * 0.03;
          }
          this.poseBone('mixamorig:Hips', 0.05, sb2 * 0.28, sb2 * 0.1, 0.24);
          this.poseBone('mixamorig:Spine2', 0.04, sb2 * 0.22, sb * 0.08, 0.24);
          this.poseBone('mixamorig:Neck', Math.abs(sb) * 0.12, -sb2 * 0.3, sb * 0.16, 0.24);
          this.poseBone('mixamorig:LeftArm', -0.75 + sb * 0.45, 0.2, -0.35 + cb * 0.35, 0.26);
          this.poseBone('mixamorig:LeftForeArm', -1.1 + cb * 0.35, 0, 0, 0.26);
          this.poseBone('mixamorig:RightArm', -0.75 - sb * 0.45, -0.2, 0.35 - cb * 0.35, 0.26);
          this.poseBone('mixamorig:RightForeArm', -1.1 - cb * 0.35, 0, 0, 0.26);
          this.poseFingers('L', 0.15, 0.35);
          this.poseFingers('R', 0.15, 0.35);
          this.poseBone('mixamorig:LeftUpLeg', -0.15 - Math.max(0, sb) * 0.22, 0.1, 0, 0.24);
          this.poseBone('mixamorig:LeftLeg', 0.3 + Math.max(0, sb) * 0.38, 0, 0, 0.24);
          this.poseBone('mixamorig:RightUpLeg', -0.15 - Math.max(0, -sb) * 0.22, -0.1, 0, 0.24);
          this.poseBone('mixamorig:RightLeg', 0.3 + Math.max(0, -sb) * 0.38, 0, 0, 0.24);
        } else if (this.mode === 'sleep') {
          const sb = Math.sin(t * 1.15);
          if (hips && hr) hips.position.copy(hr);
          this.poseBone('mixamorig:Hips', 0, 0, 0, 0.15);
          this.poseBone('mixamorig:Spine', 0.12 + sb * 0.04, 0, 0, 0.12);
          this.poseBone('mixamorig:Neck', 0.36 + sb * 0.06, 0, 0.12, 0.12);
          this.poseBone('mixamorig:LeftArm', 0.16, 0, -0.68, 0.12);
          this.poseBone('mixamorig:RightArm', 0.16, 0, 0.68, 0.12);
        } else if (this.mode === 'hover' || (this.mode === 'chase' && this.pos.y >= 0.15)) {
          const hov = Math.sin(t * 3.8);
          if (hips && hr) hips.position.copy(hr);
          this.poseBone('mixamorig:Hips', 0.18, 0, hov * 0.04, 0.15);
          this.poseBone('mixamorig:Neck', -0.15 - lookDy * 0.25, lookDx * 0.55, 0, 0.16);
          this.poseBone('mixamorig:LeftArm', 0.24 + hov * 0.06, 0, -0.35, 0.16);
          this.poseBone('mixamorig:RightArm', 0.24 - hov * 0.06, 0, 0.35, 0.16);
          this.poseBone('mixamorig:LeftUpLeg', -0.26 + hov * 0.06, 0, 0, 0.16);
          this.poseBone('mixamorig:LeftLeg', 0.52, 0, 0, 0.16);
          this.poseBone('mixamorig:RightUpLeg', -0.08 - hov * 0.06, 0, 0, 0.16);
          this.poseBone('mixamorig:RightLeg', 0.18, 0, 0, 0.16);
        } else if (this.mode === 'picked' || this.mode === 'hop') {
          const kick = Math.sin(t * 11.5);
          this.poseBone('mixamorig:LeftArm', -0.75, 0, 0.25, 0.22);
          this.poseBone('mixamorig:RightArm', -0.75, 0, -0.25, 0.22);
          this.poseBone(
            'mixamorig:LeftUpLeg',
            -0.35 + (this.mode === 'picked' ? kick * 0.35 : 0),
            0,
            0,
            0.22,
          );
          this.poseBone(
            'mixamorig:RightUpLeg',
            -0.35 - (this.mode === 'picked' ? kick * 0.35 : 0),
            0,
            0,
            0.22,
          );
          this.poseBone('mixamorig:LeftLeg', 0.55, 0, 0, 0.22);
          this.poseBone('mixamorig:RightLeg', 0.55, 0, 0, 0.22);
        } else {
          const sway = orgNoise(t * 0.85, 2.1);
          const isGroove =
            this.idleSub === 'groove' && !isSpeaking && !this.cursorNear && this.mode !== 'pet';
          const grv = isGroove ? Math.sin(t * 5.2) : 0;
          if (hips && hr) hips.position.copy(hr);
          this.poseBone('mixamorig:Hips', 0, 0, 0, 0.25);
          const spZ = springStep(this.sprSpineZ, sway * 0.05 + grv * 0.06, 22, 6.5, sDt);
          this.poseBone(
            'mixamorig:Spine',
            breath * 0.035 + Math.abs(grv) * 0.04,
            lookDx * 0.2 + grv * 0.08,
            spZ,
            0.16,
          );
          this.poseBone('mixamorig:Spine2', breath * 0.045, lookDx * 0.28, -spZ * 0.3, 0.16);
          const talkNod = isSpeaking ? Math.sin(t * 7.8) * 0.045 + level * 0.06 : 0;
          const headRoll = springStep(
            this.sprHeadZ,
            this.mode === 'pet' ? Math.sin(t * 4.5) * 0.16 : orgNoise(t * 0.7, 5.2) * 0.14 - grv * 0.12,
            28,
            7.0,
            sDt,
          );
          this.poseBone(
            'mixamorig:Neck',
            -lookDy * 0.38 + talkNod + (this.mode === 'pet' ? 0.12 : 0),
            lookDx * 0.7,
            headRoll,
            0.18,
          );

          if (isSpeaking && this.mode !== 'pet') {
            const g1 = Math.sin(t * 5.8),
              g2 = Math.cos(t * 4.4);
            this.poseBone('mixamorig:LeftArm', -0.68 - g1 * 0.25, 0.18, -0.45, 0.18);
            this.poseBone('mixamorig:LeftForeArm', -0.92 - g2 * 0.28, 0, 0, 0.18);
            this.poseBone('mixamorig:RightArm', -0.76 + g1 * 0.28, -0.18, 0.45, 0.18);
            this.poseBone('mixamorig:RightForeArm', -0.98 + g2 * 0.28, 0, 0, 0.18);
            this.poseFingers('L', 0.22, 0.24);
            this.poseFingers('R', 0.22, 0.24);
          } else if (this.cursorNear) {
            const wv = Math.sin(t * 6.5);
            this.poseBone('mixamorig:LeftArm', 0.08, 0, -0.58, 0.16);
            this.poseBone('mixamorig:RightArm', -0.62 - lookDy * 0.35, -0.15 + lookDx * 0.3, 0.22, 0.18);
            this.poseBone('mixamorig:RightForeArm', -0.88, 0, wv * 0.18, 0.18);
            this.poseFingers('R', 0.12, 0.22);
          } else if (this.idleSub === 'inspect_palm') {
            this.poseBone('mixamorig:LeftArm', 0.08, 0, -0.62, 0.14);
            this.poseBone('mixamorig:RightArm', -0.82, -0.32, 0.46, 0.14);
            this.poseBone('mixamorig:RightForeArm', -1.18, 0, -0.25, 0.14);
            this.poseFingers('R', 0.18, 0.28);
          } else if (isGroove) {
            const gl = Math.sin(t * 5.2),
              gr = Math.sin(t * 5.2 - 0.5);
            this.poseBone('mixamorig:LeftArm', -0.48 + gl * 0.22, 0.15, -0.48, 0.18);
            this.poseBone('mixamorig:LeftForeArm', -0.95 + gr * 0.28, 0, 0, 0.18);
            this.poseBone('mixamorig:RightArm', -0.48 - gl * 0.22, -0.15, 0.48, 0.18);
            this.poseBone('mixamorig:RightForeArm', -0.95 - gr * 0.28, 0, 0, 0.18);
            this.poseFingers('L', 0.22, 0.3);
            this.poseFingers('R', 0.22, 0.3);
          } else {
            this.poseBone('mixamorig:LeftArm', 0.12, 0.1, -0.42, 0.14);
            this.poseBone('mixamorig:LeftForeArm', -0.92, 0, -0.32, 0.14);
            this.poseBone(
              'mixamorig:RightArm',
              0.06 + Math.sin(t * 1.4) * 0.08,
              0,
              0.62 - breath * 0.04,
              0.14,
            );
            this.poseBone('mixamorig:RightForeArm', -0.38 - Math.sin(t * 1.4) * 0.1, 0, 0, 0.14);
            this.poseFingers('L', 0.52, 0.1);
            this.poseFingers('R', 0.38, 0.22);
          }
          ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'].forEach((b) =>
            this.poseBone(`mixamorig:${b}`, 0, 0, 0, 0.25),
          );
        }
        if (this.blinkStage === 0) {
          this.nextBlink -= sDt;
          if (this.nextBlink <= 0) this.blinkStage = 1;
        } else if (this.blinkStage === 1) {
          this.blinkVal += sDt * 15.0;
          if (this.blinkVal >= 1) {
            this.blinkVal = 1;
            this.blinkStage = 2;
          }
        } else {
          this.blinkVal -= sDt * 10.0;
          if (this.blinkVal <= 0) {
            this.blinkVal = 0;
            this.blinkStage = 0;
            this.nextBlink = Math.random() < 0.24 ? 0.22 : 2.0 + Math.random() * 2.4;
          }
        }
        return this.mode === 'pet' || this.mode === 'sleep' ? 1 : this.blinkVal;
      }
    }
    return new LivingEntity();
  }

  function rig(T, avatar, interaction) {
    if (!avatar.isSkinnedMesh) throw Error('Living Entity skin missing');
    const entity = createLivingEntity(T, avatar);
    const { face, lips, drive } = setupFace(T, avatar);
    let last = 0,
      listening = 0,
      thinking = 0,
      talking = 0;
    const smooth = (a, b, t) => T.MathUtils.smoothstep(t, a, b);
    const ease = (v, to, dt, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
    function pose(t, phase, amp, still) {
      const dt = Math.min(0.1, Math.max(0, t - last));
      last = t;
      const speaking = phase === 'speaking';
      const output = window.__DAMAR_VOICE_OUTPUT_LEVEL__;
      const live = output?.active && performance.now() - output.at < 150;
      const level = speaking ? (live ? output.amp : output?.active ? 0 : amp) : 0;
      const [low, mid, high, air] = (live && output.bands) || [0, 0, 0, 0];
      // Approximate vowel rounding and consonant closure from the TTS
      // spectrum. Use the playback envelope alone on older voice backends.
      const rounded = smooth(-0.12, 0.52, (low + mid - high - air) * 0.5);
      const hiss = smooth(0.08, 0.48, air - mid);
      const target = Math.sqrt(smooth(0.012, 0.48, level)) * (1 - 0.68 * hiss);
      const viseme = speaking ? active?.track?.() : null;
      const [open, pucker, spread, teeth, tongue] = viseme || [target, rounded * target, 0, 0.45 * target, 0];
      face.x = ease(face.x, open, dt, viseme ? (open === 0 ? 0.012 : 0.022) : 0.045);
      face.y = ease(face.y, pucker, dt, 0.036);
      lips.x = ease(lips.x, spread, dt, 0.032);
      lips.y = ease(lips.y, teeth, dt, 0.025);
      lips.z = ease(lips.z, tongue, dt, 0.029);
      listening = ease(listening, +(phase === 'listening' || phase === 'confirming'), dt, 0.32);
      thinking = ease(thinking, +(phase === 'thinking'), dt, 0.37);
      talking = ease(talking, +speaking, dt, 0.28);
      face.w = ease(
        face.w,
        0.22 + 0.45 * listening + 0.45 * talking * (1 - face.y) - 0.21 * thinking,
        dt,
        0.26,
      );
      const blink = still ? 0 : entity.update(t, dt, phase, interaction.attention, level);
      face.z = ease(face.z, blink, dt, blink > face.z ? 0.018 : 0.03);
      if (entity.mode === 'pet' || entity.mode === 'wave') face.w = Math.max(face.w, 0.9);
      if (!speaking && ['hop', 'picked'].includes(entity.mode)) face.x = 0.69;
      drive(thinking, listening, t, still);
    }
    return { avatar, pose, entity };
  }

  function entityEffects(THREE, scene, entity) {
    let audioCtx = null;
    const soundOn = true;
    function ensureAudio() {
      if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    }

    function playChirp(type = 'happy') {
      if (!soundOn) return;
      ensureAudio();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (type === 'happy') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(920, now + 0.12);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.19);
      } else if (type === 'poke') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(720, now);
        osc.frequency.exponentialRampToValueAtTime(340, now + 0.11);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.start(now);
        osc.stop(now + 0.16);
      } else if (type === 'boost') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(115, now);
        osc.frequency.exponentialRampToValueAtTime(310, now + 0.28);
        gain.gain.setValueAtTime(0.028, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
        osc.start(now);
        osc.stop(now + 0.35);
      } else if (type === 'land') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.exponentialRampToValueAtTime(52, now + 0.1);
        gain.gain.setValueAtTime(0.065, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.13);
      }
    }
    function makeGlowTex(c0, c1, c2) {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
      gr.addColorStop(0.0, c0);
      gr.addColorStop(0.3, c1);
      gr.addColorStop(0.68, c2);
      gr.addColorStop(1.0, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    }
    const plasmaTex = makeGlowTex('#ffffff', 'rgba(186,230,253,0.92)', 'rgba(245,158,11,0.32)');
    const emberTex = makeGlowTex('#fffbeb', 'rgba(251,191,36,0.9)', 'rgba(234,88,12,0.22)');

    const particles = [];
    function spawnSpark(pos, vel, isPlasma = true, life = 0.42, size = 0.2) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: isPlasma ? plasmaTex : emberTex,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          opacity: 0.9,
        }),
      );
      sp.position.copy(pos);
      sp.scale.set(size, size, 1);
      scene.add(sp);
      particles.push({ sp, vel: vel.clone(), life, maxLife: life, size, isPlasma });
    }

    function updateParticles(dt) {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          scene.remove(p.sp);
          p.sp.material.dispose();
          particles.splice(i, 1);
          continue;
        }
        p.sp.position.addScaledVector(p.vel, dt);
        const r = p.life / p.maxLife;
        p.sp.material.opacity = r * 0.85;
        const s = p.size * (0.45 + r * 0.85);
        p.sp.scale.set(s, s * (p.isPlasma ? 1.5 : 1.0), 1);
      }
    }

    // The beam is a tapered, camera-facing strip in scene space. Its
    // centre and halo share a single moving wavefront.
    const uniforms = { power: { value: 0 }, clock: { value: 0 } };
    const laserBeam = new THREE.Mesh(
      new THREE.PlaneGeometry(0.19, 1),
      new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying vec2 beamUV;
        void main(){beamUV=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec2 beamUV; uniform float power,clock;
        void main(){
          float y=beamUV.y;
          float x=abs(beamUV.x-.5)*2.;
          float pulse=pow(.5+.5*cos(16.*y-32.*clock),6.);
          float r=x/(.75+.35*power+.45*exp(-y*9.)+.14*pulse);
          float white=exp(-180.*r*r);
          float gold=exp(-34.*r*r);
          float haze=exp(-6.*r*r);
          vec3 col=vec3(1.,.29,.034)*(.25*haze+.85*gold)+vec3(1.,.87,.57)*white;
          gl_FragColor=vec4(col,power*min(1.,gold+1.25*haze)*(1.-smoothstep(.76,1.,x)));
        }`,
      }),
    );
    const target = new THREE.Vector3();
    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: emberTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const flash = new THREE.PointLight(0xffaa45, 0, 1.24);
    laserBeam.visible = flare.visible = false;
    scene.add(laserBeam, flare, flash);
    let hit = false;
    const chestPulse = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.1, 28),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    chestPulse.visible = false;
    scene.add(chestPulse);
    let pulseLife = 0;

    const sitBench = new THREE.Group();
    const benchTop = new THREE.Mesh(
      new THREE.BoxGeometry(0.76, 0.052, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x171923, metalness: 0.68, roughness: 0.3 }),
    );
    benchTop.position.set(0, 0.265, 0);
    benchTop.castShadow = true;
    benchTop.receiveShadow = true;
    const benchTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.78, 0.014, 0.252),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.82 }),
    );
    benchTrim.position.set(0, 0.285, 0);
    const pedMat = new THREE.MeshStandardMaterial({ color: 0x0e1018, metalness: 0.75, roughness: 0.32 });
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.095, 0.24, 20), pedMat);
    pedestal.position.set(0, 0.12, -0.02);
    pedestal.castShadow = true;
    const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.022, 24), pedMat);
    basePlate.position.set(0, 0.011, -0.02);
    basePlate.receiveShadow = true;
    sitBench.add(benchTop, benchTrim, pedestal, basePlate);
    sitBench.position.y = -0.5;
    sitBench.visible = false;
    scene.add(sitBench);

    // --- Custom-GLSL Volumetric Plasma Boot Thrusters ---
    const flameVert = `
  uniform float uTime;
  uniform float uPower;
  uniform vec2 uBend;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    float down = 1.0 - uv.y;
    vec3 p = position;
    float w1 = sin(down * 10.0 - uTime * 28.0 + position.x * 14.0) * 0.016 * down;
    float w2 = cos(down * 15.0 - uTime * 36.0 + position.z * 16.0) * 0.012 * down;
    float mach = 1.0 + 0.16 * sin(down * 18.0 - uTime * 22.0) * (1.0 - down);
    p.x = p.x * mach + w1 + uBend.x * down * down * 0.42;
    p.z = p.z * mach + w2 + uBend.y * down * down * 0.42;
    p.y *= (0.35 + uPower * 0.95);
    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalV = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;
    const flameFrag = `
  uniform float uTime;
  uniform float uPower;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float down = 1.0 - vUv.y;
    float n1 = noise(vec2(vUv.x * 8.0, down * 5.0 - uTime * 11.5));
    float n2 = noise(vec2(vUv.x * 16.0 + 3.1, down * 10.0 - uTime * 19.0));
    float turb = n1 * 0.65 + n2 * 0.35;
    vec3 vDir = normalize(vViewPos);
    float fresnel = pow(abs(dot(normalize(vNormalV), vDir)), 1.35);
    vec3 cCore = vec3(0.88, 0.97, 1.0);
    vec3 cMid  = vec3(1.0, 0.72, 0.18);
    vec3 cTip  = vec3(0.95, 0.28, 0.04);
    vec3 col = mix(cCore, cMid, smoothstep(0.08, 0.48, down + (turb - 0.5) * 0.22));
    col = mix(col, cTip, smoothstep(0.45, 0.92, down + (turb - 0.5) * 0.28));
    float diamond = pow(max(0.0, sin(down * 20.0 - uTime * 24.0)), 4.0) * (1.0 - down) * 0.55;
    col += vec3(0.65, 0.9, 1.0) * diamond;
    float tipFade = smoothstep(1.0, 0.18, down + (0.5 - turb) * 0.32);
    float nozzleFade = smoothstep(0.0, 0.08, down);
    float alpha = tipFade * nozzleFade * fresnel * (0.65 + turb * 0.45) * uPower;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

    function createBootJet() {
      const g = new THREE.Group();
      const outerGeo = new THREE.CylinderGeometry(0.068, 0.012, 0.54, 20, 18, true);
      outerGeo.translate(0, -0.27, 0);
      const uniforms = {
        uTime: { value: 0 },
        uPower: { value: 0 },
        uBend: { value: new THREE.Vector2(0, 0) },
      };
      const outerMat = new THREE.ShaderMaterial({
        vertexShader: flameVert,
        fragmentShader: flameFrag,
        uniforms,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const outerPlume = new THREE.Mesh(outerGeo, outerMat);
      const innerGeo = new THREE.CylinderGeometry(0.036, 0.005, 0.32, 16, 12, true);
      innerGeo.translate(0, -0.16, 0);
      const innerPlume = new THREE.Mesh(innerGeo, outerMat);
      const bloom = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: plasmaTex,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          opacity: 0.9,
        }),
      );
      bloom.scale.set(0.28, 0.28, 1);
      g.add(outerPlume, innerPlume, bloom);
      g.userData = { uniforms, bloom };
      g.visible = false;
      scene.add(g);
      return g;
    }

    const groundWash = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.48, 32),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    groundWash.rotation.x = -Math.PI / 2;
    groundWash.position.y = 0.006;
    scene.add(groundWash);
    const thrustLight = new THREE.PointLight(0xf59e0b, 0, 3.6);
    scene.add(thrustLight);

    const palmGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: emberTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0,
      }),
    );
    palmGlow.scale.set(0.28, 0.28, 1);
    scene.add(palmGlow);

    const orbGroup = new THREE.Group();
    const orbSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: emberTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    orbSprite.scale.set(0.45, 0.45, 1);
    orbGroup.add(orbSprite, new THREE.PointLight(0xf59e0b, 2.2, 4));
    orbGroup.visible = false;
    scene.add(orbGroup);
    const boots = [createBootJet(), createBootJet()];
    const bone = (name) => entity.bones['mixamorig:' + name].getWorldPosition(new THREE.Vector3());
    let laserLife = 0,
      previousX = 0,
      thrust = 0,
      sparkTime = 0,
      sleepTime = 0;
    function burst(point) {
      for (let i = 0; i < 14; i++) {
        const a = (i * Math.PI) / 7;
        spawnSpark(
          point,
          new THREE.Vector3(Math.cos(a) * 0.72, Math.sin(a) * 0.72, 0.2),
          i % 3 === 0,
          0.55,
          0.13,
        );
      }
    }
    function cancelLaser() {
      laserBeam.visible = flare.visible = false;
      flash.intensity = 0;
      palmGlow.scale.setScalar(0.23);
      laserLife = 0;
    }
    function tick(dt, t, mode, pos, size) {
      const flying = mode === 'picked' || mode === 'hover' || (mode === 'chase' && pos.y > 0.12);
      const dx = (pos.x - previousX) / Math.max(0.01, dt);
      previousX = pos.x;
      const p = bone('Spine2');
      p.z = 0.55;
      const palm = bone('RightHand').lerp(bone('RightHandMiddle1'), 0.76);
      palm.z = 0.55;
      sitBench.visible = mode === 'sit';
      sitBench.position.set(pos.x, pos.y, -0.12);
      sitBench.scale.setScalar(size);
      if (orbGroup.visible) orbSprite.position.y = Math.sin(t * 6) * 0.06;
      if (pulseLife > 0) {
        pulseLife = Math.max(0, pulseLife - dt);
        chestPulse.position.copy(p);
        chestPulse.scale.setScalar(1 + (1 - pulseLife / 0.55) * 6);
        chestPulse.material.opacity = pulseLife / 0.55;
        chestPulse.visible = pulseLife > 0;
      }
      palmGlow.visible = laserLife > 0 || (entity.idleSub === 'inspect_palm' && mode === 'idle');
      if (palmGlow.visible) {
        palmGlow.position.copy(palm);
        palmGlow.material.opacity = 0.74 + Math.sin(t * 18) * 0.1;
      }
      if (laserLife > 0) {
        laserLife -= dt;
        const age = 1.4 - laserLife;
        const smooth = THREE.MathUtils.smoothstep;
        const charge = smooth(age, 0, 0.36),
          reach = smooth(age, 0.33, 0.48);
        const power = (0.95 + 0.05 * Math.sin(age * 60)) * (1 - smooth(age, 0.86, 1.24));
        const ray = target.clone().sub(palm);
        laserBeam.visible = flare.visible = reach > 0 && power > 0;
        laserBeam.position.copy(palm).addScaledVector(ray, reach * 0.5);
        laserBeam.scale.y = ray.length() * reach;
        laserBeam.rotation.z = Math.atan2(-ray.x, ray.y);
        uniforms.power.value = power;
        uniforms.clock.value = age;
        flare.position.copy(palm).addScaledVector(ray, reach);
        flare.scale.setScalar(0.17 + 0.21 * Math.exp(-Math.abs(0.48 - age) * 14));
        flare.material.opacity = power;
        palmGlow.scale.setScalar(0.08 + 0.28 * charge * power);
        palmGlow.material.opacity = charge * power;
        flash.position.copy(palm);
        flash.intensity = 0.94 * charge * power;
        if (!hit && reach >= 1) {
          hit = true;
          for (let i = 0; i < 18; i++) {
            const angle = Math.random() * Math.PI * 2,
              speed = 0.18 + Math.random() * 0.85;
            spawnSpark(
              target,
              new THREE.Vector3(Math.cos(angle) * speed, Math.sin(angle) * speed, 0),
              false,
              0.14 + Math.random() * 0.34,
              0.024 + Math.random() * 0.042,
            );
          }
        }
        if (laserLife <= 0) cancelLaser();
      }
      thrust = THREE.MathUtils.lerp(thrust, +flying, 0.18);
      sparkTime -= dt;
      sleepTime -= dt;
      if (mode === 'sleep' && sleepTime <= 0) {
        sleepTime = 0.65;
        spawnSpark(
          new THREE.Vector3(pos.x + 0.26, 1.4, 0.5),
          new THREE.Vector3(0.16, 0.49, 0),
          true,
          0.84,
          0.15,
        );
      }
      boots.forEach((jet, i) => {
        jet.visible = thrust > 0.04;
        if (!jet.visible) return;
        jet.position.copy(bone(i ? 'RightFoot' : 'LeftFoot'));
        jet.position.y -= 0.055 * size;
        jet.scale.setScalar(size);
        const u = jet.userData.uniforms;
        u.uTime.value = t + i * 1.7;
        u.uPower.value = thrust * (0.9 + 0.1 * Math.sin(38 * t + i));
        u.uBend.value.set(THREE.MathUtils.clamp(-dx * 0.27, -0.65, 0.65), 0.08 * Math.sin(9 * t + i));
        jet.userData.bloom.material.opacity = thrust * 0.8;
        if (sparkTime <= 0)
          spawnSpark(
            jet.position,
            new THREE.Vector3(-dx * 0.2 + Math.random() * 0.24 - 0.12, -1.4, 0),
            true,
            0.28,
            0.08,
          );
      });
      if (sparkTime <= 0) sparkTime = 0.045;
      groundWash.visible = thrust > 0.04;
      groundWash.position.set(pos.x, 0, 0);
      groundWash.material.opacity = thrust * 0.32;
      thrustLight.position.set(pos.x, pos.y, 0.3);
      thrustLight.intensity = thrust * 1.18;
      updateParticles(dt);
    }
    return {
      tick,
      burst,
      cancelLaser,
      orb: orbGroup,
      chirp: playChirp,
      pulse() {
        const p = bone('Spine2');
        p.z = 0.6;
        burst(p);
        pulseLife = 0.55;
        chestPulse.visible = true;
        playChirp('boost');
      },
      laser(p) {
        laserLife = 1.4;
        hit = false;
        target.set(p.x, p.y, 0.55);
      },
      dispose() {
        audioCtx?.close().catch(() => {});
        scene.traverse((o) => {
          if (!o.isSprite) o.geometry?.dispose();
          o.material?.dispose();
        });
        plasmaTex.dispose();
        emberTex.dispose();
      },
    };
  }
  // Logical CSS pixels and orthographic world units share one bottom origin.
  function dockFloor(x, k) {
    // Clear the control bar locally. Keep the rest of the desktop accessible.
    const t = Math.min(1, Math.max(0, (Math.abs(x) * k - 210) / 115));
    return ((1 - t * t * (3 - 2 * t)) * 78) / k;
  }
  function desktopBounds(width, height) {
    const k = Math.max(1, Math.min(252, height / 2.15, width / 1.9));
    const half = width / (2 * k),
      top = height / k - 0.094;
    return { k, half, top, side: half - 0.04, ceiling: top - 0.05 };
  }

  function createMotion(THREE, session, entity, scene, root, camera, avatar) {
    const clamp = THREE.MathUtils.clamp;
    const signal = session.abort.signal;
    const stage = new THREE.Group();
    scene.add(stage);
    const fx = entityEffects(THREE, stage, entity);
    const pivot = new THREE.Group();
    scene.add(pivot);
    pivot.add(root);
    root.position.y = -0.95;
    entity.controlled = true;
    entity.walkPhase = 0;
    let action = 'wave',
      remaining = 3.34,
      follow = false,
      goalX = 0,
      goalY = 0,
      vy = 0,
      yaw = 0,
      spin = 0,
      size = 1,
      elapsed = 0,
      last = 0;
    let nextIdle = 8,
      press = null,
      pending,
      hold,
      pet = 0,
      lastStroke = -1,
      lastX,
      dir = 0,
      flips = 0;
    const pos = entity.pos;
    const limits = {
      wave: 3.1,
      walk: 4,
      hover: 5.4,
      sit: 7.2,
      hero: 2.2,
      dance: 5.5,
      flip: 1.6,
      sleep: 9,
      pet: 2.4,
      hop: 1.25,
      chase: 5,
      picked: Infinity,
      idle: 5,
    };
    const captions = {
      wave: 'Halo!',
      pet: 'Hehe, adem…',
      sleep: 'Zzz…',
      dance: 'Asyik!',
      flip: 'Wusss!',
      hero: 'Repulsor!',
      sit: 'Istirahat sebentar',
      hover: 'Terbang!',
      walk: 'Jalan dulu',
      picked: 'Wah, diangkat!',
      chase: 'Kejar Orb!',
    };
    const view = session.view;
    const tip = document.createElement('div');
    tip.className = 'oc-reaction';
    tip.setAttribute('role', 'status');
    view.append(tip);
    let hide;
    function say(text) {
      clearTimeout(hide);
      tip.textContent = text || '';
      tip.hidden = !text;
      hide = setTimeout(() => (tip.hidden = true), 1400);
    }
    tip.hidden = true;
    const menu = document.createElement('div');
    menu.className = 'oc-actions';
    menu.hidden = true;
    view.append(menu);
    const actions = {
      walk: 'Jalan',
      hover: 'Terbang',
      wave: 'Dadah',
      sit: 'Duduk',
      dance: 'Joget',
      flip: 'Salto',
      sleep: 'Tidur',
      follow: 'Ikuti kursor',
      hero: 'Laser',
      chase: 'Kejar Orb',
      pulse: 'Reaktor',
      idle: 'Santai',
    };
    for (const [name, label] of Object.entries(actions)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.dataset.action = name;
      button.onclick = () => {
        menu.hidden = true;
        run(name);
      };
      menu.append(button);
    }
    function run(name, point, automatic = false) {
      if (name === 'follow') {
        follow = !follow;
        name = 'idle';
        say(follow ? 'Mengikuti kursor' : 'Berhenti mengikuti');
      } else if (name === 'pulse') {
        fx.pulse();
        say('Reaktor aktif');
        return true;
      } else if (!Object.hasOwn(limits, name)) return false;
      else {
        follow = false;
        if (!automatic) say(captions[name]);
      }
      if (press?.drag && name !== 'picked') return false;
      clearTimeout(pending);
      pending = null;
      if (name !== 'chase') fx.orb.visible = false;
      if (name !== 'hero') fx.cancelLaser();
      action = name;
      elapsed = 0;
      remaining = limits[name];
      nextIdle = 7 + Math.random() * 5;
      const reach = session.space.side - 0.43;
      goalX = (pos.x > 0 ? -1 : 1) * reach;
      goalY = Math.max(0.2, (session.space.ceiling - 1.21) * 0.86);
      if (name === 'walk' || name === 'hover' || name === 'chase')
        remaining = Math.max(remaining, Math.abs(goalX - pos.x) / (name === 'walk' ? 1.08 : 2.6) + 1.4);
      if (name === 'hop') vy = 2.34;
      if (name === 'flip') vy = 3.35;
      if (name === 'chase') {
        goalX = point ? clamp(point.x, -reach, reach) : goalX;
        if (Math.abs(goalX - pos.x) < 0.25) goalX = pos.x > 0 ? -reach : reach;
        goalY = point
          ? clamp(point.y - 0.52, dockFloor(goalX, session.space.k), session.space.ceiling - 1.21)
          : 0.42;
        fx.orb.position.set(goalX, goalY + 0.52, 0.56);
        fx.orb.visible = true;
      }
      if (name === 'hero')
        fx.laser(
          point || { x: clamp(pos.x - 0.74, -session.space.side + 0.08, session.space.side - 0.08), y: 1.73 },
        );
      if (!automatic && !session.speaking)
        fx.chirp(
          name === 'hop' ? 'poke' : ['hover', 'picked', 'flip', 'hero'].includes(name) ? 'boost' : 'happy',
        );
      return true;
    }
    function tick(t, phase, still) {
      const dt = clamp(t - last, 0, 0.05);
      last = t;
      elapsed += dt;
      remaining -= dt;
      nextIdle -= dt;
      const { side, ceiling, k } = session.space;
      const floor = dockFloor(pos.x, k);
      const reach = side - 0.43;
      goalX = clamp(goalX, -reach, reach);
      goalY = clamp(goalY, 0, ceiling - 1.21);
      session.speaking = phase === 'speaking';
      if (action === 'sleep' && session.speaking) run('idle', null, true);

      if (remaining <= 0 && action !== 'idle' && action !== 'picked') {
        action = 'idle';
        elapsed = 0;
        fx.orb.visible = false;
      }
      if (
        action === 'idle' &&
        nextIdle <= 0 &&
        !follow &&
        !still &&
        !press &&
        menu.hidden &&
        phase === 'listening'
      ) {
        run(['walk', 'hover', 'sit', 'wave'][Math.floor(Math.random() * 4)], null, true);
      }
      if (follow && !press) {
        const a = session.attention;
        if (a) {
          goalX = clamp(a.wx, -reach, reach);
          goalY = clamp(a.wy - 0.65, 0, ceiling - 1.21);
          action = goalY > 0.13 ? 'hover' : Math.abs(goalX - pos.x) > 0.12 ? 'walk' : 'idle';
          remaining = 2;
        }
      }
      const travel = ['chase', 'walk', 'hover'].includes(action);
      const dtMove = 1 - Math.exp(-dt * 5);
      const dx = goalX - pos.x;
      let turn = 0;
      if (action === 'picked') {
        // Keep the grabbed point under the pointer during the scale transition.
        const gripSize = size + (0.615 - size) * (1 - Math.exp(-dt * 8));
        const limit = Math.max(0, side - 0.67 * gripSize);
        pos.x = clamp(press.targetX + press.gripX * (press.size - gripSize), -limit, limit);
        pos.y = clamp(press.targetY + press.gripY * (press.size - gripSize), 0.02, ceiling - 1.91 * gripSize);
      } else if (travel) {
        const step = action === 'walk' ? 1.08 : follow ? Math.max(2.8, Math.abs(dx) * 4) : 2.6;
        pos.x += clamp(dx, -step * dt, step * dt);
        pos.y += ((action === 'walk' ? 0 : goalY) - pos.y) * dtMove;
        entity.walkPhase += dt * (action === 'chase' ? 10 : 6.8);
        turn = clamp(dx * 3, -0.96, 0.96);
        if (action === 'walk' && Math.abs(dx) < 0.035) action = 'idle';
        if (action === 'chase' && Math.hypot(dx, goalY - pos.y) < 0.09) {
          fx.burst(fx.orb.position);
          run('hop', null, true);
          say('Dapat!');
        }
      } else if (action === 'hop' || action === 'flip') {
        vy -= 10 * dt;
        pos.y = Math.max(floor, pos.y + vy * dt);
        if (vy < 0 && pos.y <= floor) {
          vy = 0;
          fx.chirp('land');
          action = action === 'flip' ? 'hero' : 'idle';
          remaining = 1;
          elapsed = 0;
        }
      } else {
        pos.y += (0 - pos.y) * dtMove;
      }
      spin = action === 'flip' ? Math.min(Math.PI * 2, elapsed * 10) : 0;
      yaw += (turn - yaw) * dtMove;
      const moving = travel || ['flip', 'picked', 'hop'].includes(action);
      const desired = moving ? 0.615 : action === 'dance' ? 0.84 : 1;
      size += (desired - size) * (1 - Math.exp(-dt * 8));
      pos.x = clamp(pos.x, -reach, reach);
      pos.y = clamp(pos.y, dockFloor(pos.x, k), ceiling - 1.19);
      size = Math.min(size, (ceiling - pos.y) / 1.91, (side - Math.abs(pos.x)) / 0.65);
      if (spin) size = Math.min(size, 0.62);
      const motion =
        still || moving || side - Math.abs(pos.x) < 0.77 ? 0 : THREE.MathUtils.smoothstep(t, 1.6, 2.45);
      const sway = Math.sin(t * 0.92 + 0.37 * Math.cos(t * 0.64));
      const hover = Math.sin(t * 1.93 + 0.4 * Math.sin(t * 0.8));
      pivot.position.set(
        pos.x + motion * 0.068 * sway,
        0.95 * size + pos.y + motion * (0.016 + 0.028 * hover),
        0,
      );
      pivot.scale.setScalar(size);
      pivot.rotation.set(-spin, yaw + motion * 0.085 * sway, 0, 'YXZ');
      // Rise above the separate controls and settle on the desktop.
      if (!still && t < 1.24) {
        const rise = THREE.MathUtils.smoothstep(t, 0.04, 0.86);
        const land = THREE.MathUtils.smoothstep(t, 0.68, 1.24);
        const scale = 0.025 + 0.975 * rise;
        const arc = rise * (1 - land);
        pivot.scale.multiplyScalar(scale);
        pivot.position.y = floor + 0.95 * scale + 0.088 * arc;
        pivot.rotation.y += -0.98 * (1 - rise) + 0.21 * arc;
        pivot.rotation.x += 0.28 * (1 - rise) - 0.08 * arc;
      }
      entity.mode = action;
      view.dataset.action = action;
      entity.picked = action === 'picked';
      entity.effectsDt = dt;
    }

    // Support points of the deformed surface approximate its silhouette
    // with a handful of native polygons, leaving desktop gaps click-through.
    const groups = new Map();
    const attrs = avatar.geometry.attributes;
    const vertex = new THREE.Vector3(),
      temp = new THREE.Vector3();
    const axes = Array.from({ length: 16 }, (_, i) => [
      Math.cos((i * Math.PI) / 8),
      Math.sin((i * Math.PI) / 8),
    ]);
    // The denser eyelid topology is internal to the head silhouette.
    for (let i = 0; i < attrs.position.count; i += 7) {
      const p = vertex.fromBufferAttribute(attrs.position, i);
      if (p.z > 0.18 && p.y > 0.974 && p.y < 1.21 && Math.abs(p.x) < 0.28) continue;
      const bone = avatar.skeleton.bones[attrs.skinIndex.getX(i)].name;
      const part = /Hand|Arm/.test(bone)
        ? bone.includes('Left')
          ? 'leftHand'
          : 'rightHand'
        : p.y > 0.84
          ? 'head'
          : p.y < 0.42
            ? p.x > 0
              ? 'leftFoot'
              : 'rightFoot'
            : 'body';
      if (!groups.has(part)) groups.set(part, []);
      groups.get(part).push(i);
    }
    const surface = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    surface.setAttribute('class', 'oc-touch');
    surface.setAttribute('aria-hidden', 'true');
    view.append(surface);
    for (const [name, ids] of groups) {
      const poly = document.createElementNS(surface.namespaceURI, 'polygon');
      poly.dataset.zone = name;
      surface.append(poly);
      groups.set(name, { ids, poly });
    }
    const win = {};
    function region() {
      const rect = session.canvas.getBoundingClientRect();
      Object.assign(win, {
        x: rect.left + rect.width * 0.5,
        y: rect.bottom - 0.094 * session.space.k,
        k: session.space.k,
      });
      const shapes = [];
      if (press?.drag)
        shapes.push({
          kind: 'polygon',
          points: [
            [0, 0],
            [innerWidth, 0],
            [innerWidth, innerHeight],
            [0, innerHeight],
          ],
        });
      for (const { ids, poly } of groups.values()) {
        const support = axes.map(() => [-Infinity, 0, 0]);
        for (const id of ids) {
          avatar
            .boneTransform(id, vertex.fromBufferAttribute(attrs.position, id))
            .applyMatrix4(avatar.matrixWorld);
          const x = win.x + vertex.x * win.k,
            y = win.y - vertex.y * win.k;
          for (let i = 0; i < axes.length; i++) {
            const a = axes[i],
              dot = x * a[0] + y * a[1],
              v = support[i];
            if (dot > v[0]) {
              v[0] = dot;
              v[1] = x;
              v[2] = y;
            }
          }
        }
        const points = support.map((v, i) => [
          Math.round(v[1] + axes[i][0] * 2),
          Math.round(v[2] + axes[i][1] * 2),
        ]);
        poly.setAttribute('points', points.map((p) => p.join(',')).join(' '));
        shapes.push({ kind: 'polygon', points });
      }
      if (!menu.hidden) {
        const b = menu.getBoundingClientRect();
        shapes.push({
          kind: 'polygon',
          points: [
            [b.left, b.top],
            [b.right, b.top],
            [b.right, b.bottom],
            [b.left, b.bottom],
          ],
        });
      }
      const head = entity.bones['mixamorig:Neck'];
      head.getWorldPosition(temp);
      tip.style.left = clamp(win.x + temp.x * win.k, 74, innerWidth - 74) + 'px';
      tip.style.top = clamp(win.y - (temp.y + size * 1.09) * win.k - 30, 4, innerHeight - 38) + 'px';
      session.shapes = shapes;
    }
    const world = (e) => ({ x: (e.clientX - win.x) / win.k, y: (win.y - e.clientY) / win.k });
    const options = { signal };
    surface.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || !e.isPrimary || press) return;
        e.preventDefault();
        e.stopPropagation();
        menu.hidden = true;
        press = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          zone: e.target.dataset.zone,
          px: pos.x,
          py: pos.y,
          size,
          gripX: (world(e).x - pos.x) / size,
          gripY: (world(e).y - pos.y) / size,
        };
        surface.setPointerCapture(e.pointerId);
        hold = setTimeout(() => {
          if (press && !press.drag) {
            press.menu = true;
            menu.style.left =
              clamp(press.x, Math.min(innerWidth / 2, 206), Math.max(innerWidth / 2, innerWidth - 206)) +
              'px';
            menu.style.top =
              clamp(press.y > 190 ? press.y - 165 : press.y + 30, 10, innerHeight - 150) + 'px';
            menu.hidden = false;
            region();
          }
        }, 550);
      },
      options,
    );
    function cursor(x, y, zone) {
      if (!menu.hidden || press || !session.shapes) return;
      const now = performance.now(),
        dx = x - lastX;
      lastX = x;
      if (now - lastStroke > 550) {
        pet = 0;
        flips = 0;
      }
      if (Math.abs(dx) > 2) {
        lastStroke = now;
        if (zone === 'head' && Math.abs(dx) < 39) {
          pet += Math.abs(dx);
          if (pet >= 100 && action !== 'pet') {
            run('pet');
            fx.burst(new THREE.Vector3(pos.x, pos.y + 1.57 * size, 0.52));
            pet = 0;
            flips = 0;
          }
        } else if (Math.abs(dx) > 7 && Math.sign(dx) !== dir) {
          dir = Math.sign(dx);
          if (++flips >= 5) {
            flips = 0;
            run('wave');
          }
        }
      }
    }
    session.cursor = cursor;
    surface.addEventListener(
      'pointermove',
      (e) => {
        if (!press || e.pointerId !== press.id || press.menu) return;
        const dx = e.clientX - press.x,
          dy = e.clientY - press.y;
        if (!press.drag && Math.hypot(dx, dy) > 8) {
          clearTimeout(hold);
          clearTimeout(pending);
          pending = null;
          press.drag = true;
          run('picked');
          region();
        }
        if (press.drag) {
          press.targetX = press.px + dx / win.k;
          press.targetY = press.py - dy / win.k;
        }
      },
      options,
    );
    function up(e) {
      if (!press || press.id !== e.pointerId) return;
      clearTimeout(hold);
      const was = press;
      press = null;
      if (was.drag) {
        run('hop', null, true);
        vy = 0;
        say('Mendarat!');
        return;
      }
      if (was.menu || e.type !== 'pointerup') return;
      const p = world(e);
      if (pending) {
        clearTimeout(pending);
        pending = null;
        run('chase', p);
        return;
      }
      pending = setTimeout(() => {
        pending = null;
        if (was.zone === 'body') {
          run('pulse');
          return;
        }
        if (was.zone?.endsWith('Hand')) {
          run('wave');
          say('Tos!');
          fx.burst(new THREE.Vector3(p.x, p.y, 0.5));
          return;
        }
        run('hop');
        say(was.zone === 'head' ? 'Eh, helmku!' : 'Geli!');
      }, 310);
    }
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'])
      surface.addEventListener(name, up, options);
    surface.addEventListener(
      'contextmenu',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        run('hero', world(e));
      },
      options,
    );
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(pending);
        clearTimeout(hold);
        clearTimeout(hide);
        fx.dispose();
      },
      { once: true },
    );
    return {
      tick,
      region,
      run,
      effects(t) {
        pivot.updateMatrixWorld(true);
        fx.tick(entity.effectsDt, t, action, pos, size);
      },
    };
  }
  function command(text) {
    const input = String(text)
      .toLowerCase()
      .replace(/[.,!?]/g, '')
      .trim()
      .replace(/^(?:hey |hai )?damar\s+/, '')
      .replace(/^(?:coba|tolong|ayo|yuk)\s+/, '')
      .replace(/\s+(?:dong|dulu|bro|ya)$/, '');
    const names = {
      jalan: 'walk',
      'jalan-jalan': 'walk',
      berjalan: 'walk',
      terbang: 'hover',
      duduk: 'sit',
      salto: 'flip',
      joget: 'dance',
      menari: 'dance',
      tidur: 'sleep',
      dadah: 'wave',
      melambai: 'wave',
      laser: 'hero',
      'tembak laser': 'hero',
      'kejar orb': 'chase',
      'ikuti kursor': 'follow',
      berhenti: 'idle',
      'berhenti mengikuti': 'idle',
      bangun: 'idle',
      'nyalakan reaktor': 'pulse',
    };
    if (!active?.motion || !Object.hasOwn(names, input)) return false;
    return active.motion.run(names[input]);
  }

  async function load(session) {
    const T = window.THREE;
    if (!T?.GLTFLoader) throw Error('Three.js');
    const bridge = window.damarDesktop;
    let buffer;
    if (bridge?.getIronModel) {
      const data = await bridge.getIronModel();
      if (!data) throw Error('GLB');
      buffer = new Uint8Array(data).buffer;
    } else {
      const url = new URL('./assets/damar-entity.glb', assetBase);
      const res = await fetch(url, { signal: session.abort.signal });
      if (!res.ok) throw Error('GLB ' + res.status);
      buffer = await res.arrayBuffer();
    }
    if (session !== active) return;
    // Embedded textures use blob images. Electron forbids fetch under connect-src.
    const loader = new T.GLTFLoader();
    loader.register((parser) => {
      parser.textureLoader = new T.TextureLoader(parser.options.manager);
      return { name: 'DamarEmbeddedTextures' };
    });
    const gltf = await loader.parseAsync(buffer, '');
    const mesh = gltf.scene.getObjectByProperty('isMesh', true);
    if (!mesh) throw Error('mesh');
    session.disposeMesh = () => {
      mesh.geometry.dispose();
      for (const v of Object.values(mesh.material)) if (v?.isTexture) v.dispose();
      mesh.material.dispose();
    };
    if (session !== active) {
      session.disposeMesh();
      return;
    }
    const renderer = new T.WebGLRenderer({
      canvas: session.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
    session.renderer = renderer;
    renderer.outputEncoding = T.sRGBEncoding;

    const scene = new T.Scene();
    const camera = new T.OrthographicCamera(-1.075, 1.075, 1.075, -1.075, 0.01, 8);
    camera.position.set(0, 0, 3.5);
    function fitDesktop() {
      const w = session.canvas.clientWidth || 1,
        h = session.canvas.clientHeight || 1;
      const { top, half } = (session.space = desktopBounds(w, h));
      Object.assign(camera, { left: -half, right: half, bottom: -0.094, top });
      camera.updateProjectionMatrix();
      const ratio = Math.min(1.25, 2560 / w, 1600 / h);
      renderer.setSize(Math.round(w * ratio), Math.round(h * ratio), false);
    }
    fitDesktop();
    window.addEventListener('resize', fitDesktop, { signal: session.abort.signal });
    mesh.material.vertexColors = true;
    const { avatar, pose, entity } = rig(T, mesh, session);
    session.avatar = avatar;
    scene.add(gltf.scene, new T.HemisphereLight(0xfff6eb, 0x9691a1, 1.05));
    for (const [color, k, x, y, z] of [
      [0xffead7, 1.06, 2, 3, 4],
      [0xffac36, 2.3, -3, 1, -1],
      [0xffca88, 0.63, 0, -3, 2],
    ]) {
      const lamp = new T.DirectionalLight(color, k);
      lamp.position.set(x, y, z);
      scene.add(lamp);
    }
    const motion = (session.motion = createMotion(T, session, entity, scene, gltf.scene, camera, avatar));
    session.pose = (t, phase, amp, still) => {
      motion.tick(t, phase, still);
      pose(t, phase, amp, still && ['idle', 'wave'].includes(entity.mode));

      motion.effects(t);
      renderer.render(scene, camera);
      if (still || t >= 1.22) motion.region();
    };
    session.pose(0, 'idle', 0, session.still);
    session.view.dataset.model = 'ready';
    if (!session.still)
      await new Promise((resolve) => {
        session.revealed = () => {
          session.revealed = null;
          resolve();
        };
        session.abort.signal.addEventListener('abort', resolve, { once: true });
      });
  }

  function close() {
    const s = active;
    if (!s) return;
    active = null;
    s.abort.abort();
    unschedule(s.frame);

    s.avatar?.skeleton.dispose();
    s.disposeMesh?.();
    s.renderer?.dispose();
    s.renderer?.forceContextLoss();
    s.unsubscribe?.();
    s.view.remove();
    delete document.body.dataset.orbCall;
    window.__DAMAR_ISLAND__?.voiceEnd?.();
    window.__DAMAR_ISLAND__?.syncWindowState();
  }

  function open(read, end, setMuted) {
    if (active) return;
    const view = document.createElement('section');
    view.id = 'orbHologram';
    view.setAttribute('aria-label', 'Panggilan Damar');
    view.innerHTML = `
      <div class="oc-project">
        <div class="oc-figure"><canvas></canvas></div>
        <div class="oc-load">Memuat hologram…</div>
      </div>
      <div class="oc-bar" role="group" aria-label="Kontrol panggilan">
        <div class="oc-detail"><strong>Damar</strong><time>00:00</time><span role="status"></span></div>
        <button type="button" id="orbMute" aria-label="Bisukan mikrofon" title="Bisukan mikrofon" aria-pressed="false">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6"/><path class="oc-slash" d="M3 3l18 18" stroke-width="2.5"/>
          </svg>
        </button>
        <button type="button" id="orbHangup" title="Akhiri panggilan" aria-label="Akhiri panggilan">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M1 12Q12 2 23 12Q24 13 23 14L20 17Q19 18 18 17L15 15V12Q12 11 9 12V15L6 17Q5 18 4 17L1 14Q0 13 1 12"/></svg>
        </button>
      </div>`;
    const s = (active = {
      view,
      canvas: view.querySelector('.oc-figure canvas'),
      abort: new AbortController(),
    });
    const timer = view.querySelector('time'),
      label = view.querySelector('span');
    const still =
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('damar-reduced-motion');
    s.still = still;
    view.querySelector('#orbHangup').onclick = end;
    const mic = view.querySelector('#orbMute');
    let muted = false;
    mic.onclick = () => {
      muted = !muted;
      setMuted(muted);
      mic.setAttribute('aria-pressed', String(muted));
      mic.title = muted ? 'Aktifkan mikrofon' : 'Bisukan mikrofon';
      mic.setAttribute('aria-label', mic.title);
    };
    // Accept only cursor samples within the call, including native
    // click-through events. Never intercept input aimed at the desktop.
    function attend(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > innerWidth || y < 0 || y > innerHeight)
        return;
      s.cursor?.(x, y, document.elementFromPoint(x, y)?.dataset.zone);
      const space = s.space || desktopBounds(innerWidth, innerHeight);
      s.attention = {
        wx: (x - innerWidth / 2) / space.k,
        wy: (innerHeight - y) / space.k - 0.094,
        x: (2 * x) / innerWidth - 1,
        y: (2 * y) / innerHeight - 1,
        at: performance.now(),
      };
    }
    window.addEventListener('pointermove', (e) => attend(e.clientX, e.clientY), { signal: s.abort.signal });
    s.unsubscribe = window.damarDesktop?.onDropMove?.((p) =>
      attend(p?.x - window.screenX, p?.y - window.screenY),
    );
    document.body.append(view);
    document.body.dataset.orbCall = 'active';
    window.__DAMAR_ISLAND__?.syncWindowState();
    // Reduced motion parks the normal UI loop. Keep the speech clock live.
    const start = performance.now();
    let age = 0;

    let last = -100;
    function frame(now) {
      if (active !== s) return;
      s.frame = schedule(frame);
      if (now - last < 32 || document.hidden) return;
      // Keep the reveal visible even if the first GPU upload stalls a frame.
      if (s.pose && now - start > 260) age += Math.min(age < 1.96 ? 0.068 : 0.16, (now - last) / 1000);
      last = now;
      const { phase, amp } = read();
      const t = (now - start) / 1000;
      const status = muted ? 'muted' : phase;
      if (view.dataset.phase !== status) {
        view.dataset.phase = status;
        label.textContent = muted ? 'Mikrofon dibisukan' : labels[phase] || 'Menghubungkan';
      }
      const elapsed = [Math.floor(t / 60), Math.floor(t % 60)]
        .map((x) => String(x).padStart(2, '0'))
        .join(':');
      if (timer.textContent !== elapsed) timer.textContent = elapsed;

      s.phase = still ? 0 : t * 1.86;
      if (s.pose) {
        s.pose(age, phase, amp, still);
        if (age >= 1.22) s.revealed?.();
      }
      window.dispatchEvent(new Event('damar-orb-position'));
    }
    frame(start);
    s.ready = load(s).catch((err) => {
      if (active !== s) return;
      view.dataset.model = 'failed';
      view.querySelector('.oc-load').textContent = 'Hologram tidak tersedia · Audio aktif';
      console.warn('Orb hologram', err.message);
    });
    return s;
  }
  function bindSpeech(source, text) {
    const s = active;
    if (!s) return;
    s.track = null;
    const aligned = window.DamarPhonemes?.align(text, source.buffer);
    if (!aligned || active !== s) return;
    const ctx = source.context,
      start = ctx.currentTime;
    const track = () => aligned.sample(ctx.currentTime - start + 0.022);
    s.track = track;
    source.addEventListener(
      'ended',
      () => {
        if (s.track === track) s.track = null;
      },
      { once: true, signal: s.abort.signal },
    );
  }
  function stopSpeech() {
    if (active) active.track = null;
  }
  window.DamarOrbCall = {
    open,
    close,
    bindSpeech,
    stopSpeech,
    command,
    get regions() {
      return active?.shapes || [];
    },
    get phase() {
      return active?.phase ?? -1;
    },
  };
})();

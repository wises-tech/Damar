'use strict';
/* DAMAR-only Electron adaptation of Coucou's generic Island lifecycle.
 * Owner directives (pre-production):
 * 1. Notch = iPhone 12 Pro Max style: flush to the top edge, center-top,
 *    zero gap, rounded lower corners only, never a floating pill.
 * 2. The standby orb morphs into the notch and they are never visible
 *    together; after the morph the orb never returns.
 * 3. The notch reacts to mouse activity ONLY: expand on pointer entry,
 *    hide on pointer exit / outside click. No inactivity timers, no
 *    user interval settings. */
(() => {
  if (window.__DAMAR_ISLAND__) return;
  const fsm = new window.DamarIslandFSM();

  const style = document.createElement('style');
  style.textContent = `
    #damarIsland { position:fixed; z-index:2147483000; top:0; left:50%; transform:translateX(-50%) translateY(-100%); width:186px; height:34px; overflow:hidden; border:0; border-radius:0 0 20px 20px; background:#08080c; color:#f6f2e9; box-shadow:inset 0 -1px 0 rgba(229,193,101,.40); font:600 12px/1.2 'Segoe UI',sans-serif; transition:width .26s cubic-bezier(.16,1,.3,1),height .26s cubic-bezier(.16,1,.3,1),border-radius .26s ease,transform .3s cubic-bezier(.16,1,.3,1),opacity .22s ease; opacity:1; pointer-events:auto; }
    #damarIsland[data-state="hidden"] { transform:translateX(-50%) translateY(-102%); opacity:0; pointer-events:none; }
    #damarIsland[data-state="orb"] { transform:translateX(-50%) translateY(-102%); opacity:0; pointer-events:none; }
    #damarIsland[data-state="morph"] { transform:translateX(-50%) translateY(0); width:112px; height:30px; border-radius:0 0 17px 17px; opacity:.92; }
    #damarIsland[data-state="compact"] { transform:translateX(-50%) translateY(0); width:186px; height:34px; border-radius:0 0 20px 20px; }
    #damarIsland[data-state="expanded"] { transform:translateX(-50%) translateY(0); width:min(420px,calc(100vw - 24px)); height:158px; border-radius:0 0 22px 22px; }
    #damarIsland .di-head { height:32px; display:flex; align-items:center; justify-content:center; gap:6px; color:#f2d987; cursor:pointer; }
    #damarIsland #damarIslandChar { width:52px; height:32px; display:block; }
    #damarIsland[data-state="expanded"] #damarIslandChar { width:88px; height:64px; }
    #damarIsland .di-char-stage { position:relative; width:100%; height:calc(100% - 32px); overflow:hidden; display:none; }
    #damarIsland[data-state="expanded"] .di-char-stage { display:block; }
    #damarIsland .di-char-stage canvas { position:absolute; inset:0; margin:auto; }
    #damarIsland[data-state="morph"] .di-head { color:rgba(242,217,135,.55); }
    #damarIsland .di-body { display:none; padding:5px 12px 10px; }
    #damarIsland[data-state="expanded"] .di-body { display:block; }
    #damarIsland .di-status { margin:1px 0 9px; color:#c7c0b2; font-size:11px; }
    #damarIsland .di-controls { display:flex; gap:7px; align-items:center; flex-wrap:wrap; }
    #damarIsland button { min-height:32px; border:1px solid rgba(229,193,101,.45); border-radius:7px; padding:5px 9px; background:#151319; color:#f6f2e9; font:600 11px 'Segoe UI',sans-serif; cursor:pointer; }
    #damarIsland button:focus-visible { outline:2px solid #f7df94; outline-offset:2px; }
    #damarIslandWake { position:fixed; z-index:2147482999; top:0; left:50%; transform:translateX(-50%); width:210px; height:10px; pointer-events:none; }
    /* Owner directive: saat notch aktif (morph/compact/expanded), orb standby
       di bawah ikut morph-out — tidak ada state final dengan keduanya tampil. */
    body.siri-dock-active #siriOrbDock { transition: top .5s cubic-bezier(.16,1,.3,1), width .4s ease, height .4s ease, transform .5s cubic-bezier(.16,1,.3,1), opacity .4s ease; }
    body.siri-dock-active[data-island-notch="morph"] #siriOrbDock,
    body.siri-dock-active[data-island-notch="compact"] #siriOrbDock,
    body.siri-dock-active[data-island-notch="expanded"] #siriOrbDock {
      top: 14px !important;
      transform: translate(-50%, -50%) scale(.34) !important;
      opacity: 0 !important;
      pointer-events: none !important;
      filter: none !important;
    }
  `;
  document.head.appendChild(style);
  const wake = document.createElement('div'); wake.id = 'damarIslandWake'; wake.setAttribute('aria-hidden','true');
  const island = document.createElement('section');
  island.id = 'damarIsland'; island.dataset.state = 'hidden'; island.setAttribute('aria-label','DAMAR Companion Island');
  island.innerHTML = `<div class="di-head" role="button" tabindex="0" aria-label="DAMAR Companion Island"><canvas id="damarIslandChar" width="176" height="112" aria-hidden="true"></canvas></div><div class="di-char-stage"><canvas id="damarIslandCharStage" width="396" height="240" aria-hidden="true"></canvas></div><div class="di-body"><p class="di-status">Idle Presence · local status only</p><div class="di-controls"><button type="button" data-action="presence">Return to Presence</button><button type="button" data-action="dashboard">Dashboard</button></div></div>`;
  document.body.append(wake, island);
  const head = island.querySelector('.di-head');
  const desktop = () => window.damarDesktop;
  let pointerInside = false;

  const NOTCH_STATES = new Set(['morph', 'compact', 'expanded']);
  // Owner rule: setelah orb pernah morph menjadi notch, jangan pernah kembali
  // ke orb kecil lagi. Orb hanya untuk standby awal sebelum notch pertama.
  let orbPhaseDone = false;
  function syncOrbMorph(state) {
    if (state === 'morph') orbPhaseDone = true;
    if (NOTCH_STATES.has(state)) document.body.dataset.islandNotch = state;
    else delete document.body.dataset.islandNotch;
  }
  function orbVisible() {
    const orb = document.getElementById('siriOrbDock');
    if (!orb) return false;
    const cs = getComputedStyle(orb);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const rect = orb.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    return Number(cs.opacity) > 0.05;
  }
  function assertNoCoexistence(state) {
    // Invariant Owner: notch aktif => orb standby tidak terlihat.
    if (NOTCH_STATES.has(state) && document.body.classList.contains('siri-dock-active') && orbVisible()) {
      document.body.dataset.islandNotchViolation = 'orb-visible-during-notch';
    } else {
      delete document.body.dataset.islandNotchViolation;
    }
  }
  function setClickThrough(ignore) {
    const api = desktop();
    if (api?.setIgnoreMouse) api.setIgnoreMouse(Boolean(ignore));
  }
  function setStandbyMode(standby) {
    desktop()?.setStandbyMode?.(Boolean(standby));
    setClickThrough(Boolean(standby));
    assertNoCoexistence(fsm.state);
  }
  function render(from, to) {
    island.dataset.state = to;
    island.setAttribute('aria-expanded', String(to === 'expanded'));
    syncOrbMorph(to);
    assertNoCoexistence(to);
    if (to === 'expanded') setClickThrough(false);
    if (to === 'hidden' || to === 'compact') updateHitTest();
    window.dispatchEvent(new CustomEvent('damar-island-state', { detail: { from, to } }));
  }
  function updateHitTest(event) {
    const standbyMode = document.body.classList.contains('siri-dock-active');
    if (!standbyMode) { setClickThrough(false); return; }
    const x = event?.clientX, y = event?.clientY;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const islandRect = island.getBoundingClientRect();
      const orb = document.getElementById('siriOrbDock');
      const orbRect = orb?.getBoundingClientRect();
      const within = (r) => r && x >= r.left - 10 && x <= r.right + 10 && y >= r.top - 10 && y <= r.bottom + 10;
      pointerInside = within(islandRect);
      const notchActive = NOTCH_STATES.has(fsm.state);
      const standbyInteractive = !notchActive && !orbPhaseDone && within(orbRect);
      setClickThrough(!(pointerInside || standbyInteractive));
      // Aktivitas pointer di area orb/notch memperpanjang jendela Owner:
      // orb -> 10 detik (menuju morph). Notch TIDAK pakai timer.
      if (standbyInteractive && fsm.state === 'orb') fsm.orbActivity();
      // Hover wake: pointer ke area notch saat hidden (auto-hidden) -> compact lagi.
      if (island.dataset.state === 'hidden' && y <= 12 && Math.abs(x - innerWidth / 2) <= 110) {
        fsm.reveal();
        return; // jangan jalankan compact-check dengan rect/pointerInside lama pada event yang sama
      }
      // Mouse-only close: pointer terlacak jauh dari notch saat compact -> hidden,
      // tapi HANYA bila state compact sudah stabil (bukan sisa event mouseleave
      // yang baru saja collapse expanded->compact pada pointermove yang sama).
      const seqAtEntry = transitionSeq;
      if (fsm.state === 'compact' && !pointerInside && y > islandRect.bottom + 24) {
        setTimeout(() => {
          if (fsm.state === 'compact' && transitionSeq === seqAtEntry) fsm.pointerLeft();
        }, 90);
      }
    }
  }
  let transitionSeq = 0;
  fsm.onTransition = (from, to) => { transitionSeq++; render(from, to); };
  setClickThrough(false);
  document.addEventListener('mousemove', updateHitTest, { passive: true });
  // Mouse-only lifecycle: pointer masuk/keluar mengendalikan notch penuh.
  island.addEventListener('mouseenter', () => fsm.pointerEntered());
  island.addEventListener('mouseleave', () => fsm.pointerLeft());
  // Klik di luar notch menutupnya (tanpa timer). Klik pada orb standby dikecualikan:
  // itu pemicu morph orb -> notch.
  document.addEventListener('click', event => {
    if (event.target.closest('#siriOrbDock')) return;
    if (!island.contains(event.target)) fsm.dismiss();
  }, true);
  // Klik orb standby: morph orb -> notch (bukan coexistence).
  document.addEventListener('click', event => {
    if (!document.body.classList.contains('siri-dock-active') || !event.target.closest('#siriOrbDock')) return;
    event.preventDefault(); event.stopImmediatePropagation();
    fsm.reveal();
  }, true);
  const activate = () => { if (fsm.state === 'hidden' || fsm.state === 'orb') fsm.reveal(); else fsm.toggle(); };
  head.addEventListener('click', activate);
  head.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } });
  island.addEventListener('click', async event => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'dashboard') {
      fsm.hide();
      if (desktop()?.navigateSurface) await desktop().navigateSurface('dashboard');
      else window.location.assign('/cc2?r9r2-demo=1');
    } else if (action === 'presence') {
      fsm.hide();
      if (typeof window.wakeFromMiniOrb === 'function') window.wakeFromMiniOrb();
      else if (desktop()?.navigateSurface) await desktop().navigateSurface('presence');
      else window.location.assign('/s/idle_presence?r9r2-demo=1');
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (fsm.state === 'expanded' || fsm.state === 'compact')) { fsm.dismiss(); event.preventDefault(); }
    if (event.altKey && event.key.toLowerCase() === 'd') fsm.toggle();
  });
  desktop()?.on?.('toggle-standby-orb', activate);
  desktop()?.on?.('window-restored', () => { setClickThrough(false); updateHitTest(); });
  window.addEventListener('blur', () => { if (fsm.state === 'expanded') fsm.pointerLeft(); });
  window.addEventListener('beforeunload', () => { fsm.cancelTimers(); setClickThrough(false); });
  const standbyObserver = new MutationObserver(() => {
    const standby = document.body.classList.contains('siri-dock-active');
    setStandbyMode(standby);
    // Alur Owner final: Idle Presence penuh -> (idle pemicu prototipe) -> orb;
    // FSM memegang timer 10s orb->morph; notch tidak punya timer (pointer/klik
    // luar yang menutup). Setelah notch, TIDAK kembali ke orb; hover area notch
    // memunculkan kembali.
    if (standby && fsm.state === 'hidden' && !orbPhaseDone) fsm.enterOrb();
    else if (!standby && (fsm.state === 'orb' || fsm.state === 'compact' || fsm.state === 'expanded')) fsm.hide();
    if (!standby && fsm.state === 'hidden') orbPhaseDone = false; // fase orb di-reset hanya dari Idle Presence penuh
    assertNoCoexistence(fsm.state);
  });
  standbyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  setStandbyMode(document.body.classList.contains('siri-dock-active'));
  if (document.body.classList.contains('siri-dock-active') && fsm.state === 'hidden') fsm.enterOrb();
  window.addEventListener('pagehide', () => { standbyObserver.disconnect(); setStandbyMode(false); }, { once: true });

  // ===== Argon (Mochi Damar) character rendering di dalam notch =====
  // Sumber: design/prototype/notch-buddy.html (aset & engine disetujui Owner),
  // dipotong ke ui-prototypes/w5/argon-character-engine.js. Emote mengikuti
  // state island; orb standby memakai drawOrbStandby60fps.
  const charCanvas = document.getElementById('damarIslandChar');
  const stageCanvas = document.getElementById('damarIslandCharStage');
  const orbCanvas = document.getElementById('siriGlCanvas');
  let argonRaf = 0, argonStart = performance.now();
  function emoteForState(state) {
    if (state === 'orb') return 'orbStandby';
    if (state === 'morph') return 'siaga';
    if (state === 'expanded') return 'senang';
    return 'siaga';
  }
  function argonFrame(now) {
    const t = (now - argonStart) / 1000;
    try {
      if (typeof window.drawMochiDamar60fps === 'function') {
        if (fsm.state === 'orb' && orbCanvas) {
          const octx = orbCanvas.getContext('2d');
          octx.save();
          octx.clearRect(0, 0, orbCanvas.width, orbCanvas.height);
          octx.translate(orbCanvas.width / 2, orbCanvas.height / 2);
          window.drawOrbStandby60fps(octx, t);
          octx.restore();
        }
        const compactish = fsm.state === 'compact' || fsm.state === 'morph';
        if (compactish && charCanvas) {
          const cctx = charCanvas.getContext('2d');
          window.drawMochiDamar60fps(cctx, charCanvas.width, charCanvas.height, t, true);
        }
        if (fsm.state === 'expanded' && stageCanvas) {
          const sctx = stageCanvas.getContext('2d');
          window.drawMochiDamar60fps(sctx, stageCanvas.width, stageCanvas.height, t, false);
        }
      }
    } catch {}
    argonRaf = requestAnimationFrame(argonFrame);
  }
  if (typeof window.drawMochiDamar60fps === 'function') {
    argonRaf = requestAnimationFrame(argonFrame);
    window.addEventListener('pagehide', () => cancelAnimationFrame(argonRaf), { once: true });
  }

  window.__DAMAR_ISLAND__ = Object.freeze({
    fsm, reveal: () => fsm.reveal(), hide: () => fsm.hide(), getState: () => fsm.state,
    enterOrb: () => fsm.enterOrb(), wakeFromOrb: () => fsm.wakeFromOrb(), dismiss: () => fsm.dismiss()
  });
})();

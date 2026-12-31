'use strict';
// Shared iframe bridge + fluid canvas ResizeObserver + honest freshness helpers
// for DAMAR Presence module stages (served on damar-presence://app/modules/*).
(function (root) {
  const esc = v => String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  function formatAge(ts, now = Date.now()) {
    if (ts == null) return 'belum tersinkron';
    const ms = typeof ts === 'number' ? ts : Date.parse(ts);
    if (!Number.isFinite(ms)) return 'waktu tidak valid';
    const diff = Math.max(0, Math.floor((now - ms) / 1000));
    if (diff < 5) return 'baru saja';
    if (diff < 60) return diff + ' dtk lalu';
    const mins = Math.floor(diff / 60);
    if (mins < 60) return mins + ' mnt lalu';
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + ' jam lalu';
    const days = Math.floor(hrs / 24);
    return days + ' hari lalu';
  }

  function formatTime(ts) {
    if (ts == null) return '-';
    const ms = typeof ts === 'number' ? ts : Date.parse(ts);
    if (!Number.isFinite(ms)) return '-';
    try { return new Date(ms).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'medium' }); }
    catch { return new Date(ms).toISOString(); }
  }

  function freshnessBadge(connected, ts, staleMs = 60000, now = Date.now()) {
    if (!connected) return { cls: 'crit', label: 'Core Terputus' };
    if (ts == null) return { cls: 'muted', label: 'Belum Ada Data' };
    const ms = typeof ts === 'number' ? ts : Date.parse(ts);
    if (!Number.isFinite(ms)) return { cls: 'muted', label: 'Umur Tidak Diketahui' };
    const age = Math.max(0, now - ms);
    if (age > staleMs) return { cls: 'warn', label: 'Stale · ' + formatAge(ms, now) };
    return { cls: 'ok', label: 'Segar · ' + formatAge(ms, now) };
  }

  function observeCanvas(canvas, drawFn) {
    if (!canvas || typeof drawFn !== 'function') return () => {};
    let raf = 0;
    const render = () => {
      raf = 0;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(10, Math.floor(rect.width));
      const h = Math.max(10, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);
      try { drawFn(ctx, w, h); } finally { ctx.restore(); }
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(render); };
    let ro = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(schedule);
      ro.observe(canvas);
    }
    window.addEventListener('resize', schedule);
    schedule();
    return {
      redraw: schedule,
      disconnect: () => {
        if (raf) cancelAnimationFrame(raf);
        if (ro) ro.disconnect();
        window.removeEventListener('resize', schedule);
      },
    };
  }

  function connect(moduleKey, onData) {
    const allowedOrigin = window.location.origin;
    window.addEventListener('message', (ev) => {
      if (ev.origin !== allowedOrigin) return;
      if (!ev.data || ev.data.type !== 'damar-module-data') return;
      if (ev.data.module && ev.data.module !== moduleKey) return;
      onData(ev.data.truth || null, ev.data.sentAt || Date.now());
    });
    const requestData = () => {
      try {
        window.parent.postMessage({ type: 'damar-module-request', module: moduleKey }, allowedOrigin);
      } catch {}
    };
    requestData();
    return {
      requestData,
      postAction: (action, payload) => {
        try {
          window.parent.postMessage({ type: 'damar-module-action', module: moduleKey, action, payload }, allowedOrigin);
        } catch {}
      },
    };
  }

  document.addEventListener('scroll', (ev) => {
    const t = ev.target;
    if (!t || !t.classList || t === document) return;
    t.classList.add('is-scrolling');
    clearTimeout(t._scrollHintTimer);
    t._scrollHintTimer = setTimeout(() => t.classList.remove('is-scrolling'), 700);
  }, true);
  const scrollableFrom = (el) => {
    for (let n = el && el.nodeType === 1 ? el : null; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1) return n;
    }
    return null;
  };
  document.addEventListener('mouseover', (ev) => { const t = scrollableFrom(ev.target); if (t) t.classList.add('is-hovering'); });
  document.addEventListener('mouseout', (ev) => {
    const t = scrollableFrom(ev.target);
    if (t && (!ev.relatedTarget || !t.contains(ev.relatedTarget))) t.classList.remove('is-hovering');
  });

  // Core mutations require the persistent Owner token. Modules run in
  // same-origin iframes, so recover the token once and attach it to
  // same-origin mutations. Reads stay plain fetches.
  const rawFetch = root.fetch.bind(root);
  let ownerTok = '';
  async function recoverOwner(force) {
    if (ownerTok && !force) return ownerTok;
    // A forced recover after a 401 must drop the stale token first, or a
    // failed recover would retry the same rejected credential.
    if (force) ownerTok = '';
    try {
      const r = await rawFetch('/api/r9/control/session-recover', { method: 'POST',
        headers: { 'x-damar-control-recover': '1' }, cache: 'no-store' });
      const j = r.ok ? await r.json().catch(() => null) : null;
      if (j && j.data && typeof j.data.owner === 'string') ownerTok = j.data.owner;
    } catch {}
    return ownerTok;
  }
  // Under damar-presence:// (Electron) CSP connect-src 'none' blocks every
  // direct fetch; module API calls ride the parent bridge instead, which
  // brokers them through the preload/main IPC to Core. On the Core origin
  // (Tauri) plain fetch already works and stays untouched.
  const bridgeFetch = (url, opts) => new Promise((resolve, reject) => {
    const id = 'mf' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const timer = setTimeout(() => { window.removeEventListener('message', onMsg); reject(new Error('MODULE_BRIDGE_TIMEOUT')); }, 30000);
    const onMsg = ev => {
      if (ev.origin !== window.location.origin || !ev.data || ev.data.type !== 'damar-module-fetch-result' || ev.data.id !== id) return;
      clearTimeout(timer); window.removeEventListener('message', onMsg);
      const body = ev.data.body ?? null;
      resolve({
        ok: ev.data.ok === true, status: ev.data.status || 0,
        json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      });
    };
    window.addEventListener('message', onMsg);
    let parsedBody;
    try { parsedBody = opts.body ? JSON.parse(opts.body) : undefined; } catch { parsedBody = undefined; }
    window.parent.postMessage({ type: 'damar-module-fetch', id, path: url, method: String(opts.method || 'GET').toUpperCase(), body: parsedBody }, window.location.origin);
  });
  root.fetch = function damarAuthFetch(input, opts) {
    opts = opts || {};
    const method = String(opts.method || 'GET').toUpperCase();
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (window.location.protocol === 'damar-presence:' && url.startsWith('/api/')) return bridgeFetch(url, opts);
    const isMutation = method !== 'GET' && method !== 'HEAD';
    if (!isMutation || !url.startsWith('/api/') || url.startsWith('/api/r9/control/session-recover')) {
      return rawFetch(input, opts);
    }
    return (async () => {
      const run = async (tok) => {
        const headers = new Headers(opts.headers || {});
        if (tok && !headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + tok);
        return rawFetch(input, Object.assign({}, opts, { headers }));
      };
      let r = await run(await recoverOwner(false));
      if (r.status === 401) r = await run(await recoverOwner(true));
      return r;
    })();
  };

  root.DamarModuleShell = Object.freeze({ esc, formatAge, formatTime, freshnessBadge, observeCanvas, connect });
})(window);

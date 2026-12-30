(function voiceBrowser(request) {
  'use strict';
  const fail = code => ({ ok: false, code });
  if (!Number.isFinite(request.expiresAt) || Date.now() > request.expiresAt) return fail('VOICE_STALE');
  const visible = el => {
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
  };
  const action = request.action;
  if (action === 'up' || action === 'down') {
    const root = document.scrollingElement || document.documentElement;
    const before = root.scrollTop;
    root.scrollBy({ top: (action === 'up' ? -1 : 1) * Math.max(300, innerHeight * .8), behavior:'instant' });
    return { ok: root.scrollTop !== before, before, after:root.scrollTop };
  }
  const yt = /^(www\.|m\.|music\.)?youtube\.com$/i.test(location.hostname);
  const adShowing = () => Boolean(document.querySelector('#movie_player.ad-showing, .html5-video-player.ad-showing'));
  if (action === 'ad-status' || action === 'status') {
    const media = document.querySelector('video.html5-main-video,video,audio');
    return { ok:true, ad:adShowing(), time:media?.currentTime || 0, volume:media?.volume ?? null,
      muted:media?.muted ?? null, paused:media?.paused ?? null, readyState:media?.readyState || 0,
      duration:media?.duration || 0 };
  }
  if (action === 'skip-locate') {
    if (!yt) return fail('NOT_YOUTUBE');
    const adBefore = adShowing();
    const media = document.querySelector('video.html5-main-video,video,audio');
    if (!adBefore) return { ok:false, code:'NO_AD', adBefore:false, adAfter:false, clicked:false, time:media?.currentTime || 0 };
    const player = document.querySelector('#movie_player.ad-showing, .html5-video-player.ad-showing');
    const buttons = player?.querySelectorAll('button, [role="button"]') || [];
    const button = Array.from(buttons).find(b => visible(b) &&
      (b.matches('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern') ||
       /^(?:skip(?: ad| ads)?|lewati(?: iklan)?|lewatkan iklan)$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim())));
    if (!button) return { ok:false, code:'NO_SKIP_BUTTON', adBefore:true, adAfter:adShowing(), clicked:false, time:media?.currentTime || 0 };
    const r = button.getBoundingClientRect();
    return { ok:true, code:'SKIP_LOCATED', adBefore:true, clicked:false,
      x:r.left + r.width / 2, y:r.top + r.height / 2,
      rect:{left:r.left, top:r.top, width:r.width, height:r.height},
      viewport:{width:innerWidth, height:innerHeight}, devicePixelRatio:window.devicePixelRatio || 1,
      time:media?.currentTime || 0,
      buttonClass:String(button.className||'').slice(0,160),
      buttonText:(button.innerText||button.getAttribute('aria-label')||'').trim().slice(0,80) };
  }
  if (action === 'skip') {
    if (!yt) return fail('NOT_YOUTUBE');
    const adBefore = adShowing();
    if (!adBefore) return { ok:false, code:'NO_AD', adBefore:false, adAfter:false, clicked:false };
    const player = document.querySelector('#movie_player.ad-showing, .html5-video-player.ad-showing');
    const buttons = player?.querySelectorAll('button, [role="button"]') || [];
    const button = Array.from(buttons).find(b => visible(b) &&
      (b.matches('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern') ||
       /^(?:skip(?: ad| ads)?|lewati(?: iklan)?|lewatkan iklan)$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim())));
    if (!button) return { ok:false, code:'NO_SKIP_BUTTON', adBefore:true, adAfter:adShowing(), clicked:false };
    try { if (player && typeof player.skipAd === 'function') player.skipAd(); } catch (_) {}
    try { button.focus(); } catch (_) {}
    for (const type of ['keydown', 'keypress', 'keyup']) {
      button.dispatchEvent(new KeyboardEvent(type, { bubbles:true, cancelable:true, key:'Enter', code:'Enter', keyCode:13, which:13 }));
    }
    const r = button.getBoundingClientRect();
    const opts = { bubbles:true, cancelable:true, clientX:r.left + r.width / 2, clientY:r.top + r.height / 2, button:0 };
    button.dispatchEvent(new PointerEvent('pointerdown', opts));
    button.dispatchEvent(new MouseEvent('mousedown', opts));
    button.dispatchEvent(new PointerEvent('pointerup', opts));
    button.dispatchEvent(new MouseEvent('mouseup', opts));
    button.click();
    return { ok:false, code:'SKIP_CLICKED_UNVERIFIED', clicked:true, adBefore:true, adAfter:adShowing(), buttonClass:String(button.className||'').slice(0,160), buttonText:(button.innerText||button.getAttribute('aria-label')||'').trim().slice(0,80) };
  }
  if (action === 'youtube') return { ok:yt && document.readyState !== 'loading' };
  const result = document.querySelector('ytd-video-renderer a#video-title[href*="/watch?"], ytm-video-with-context-renderer a[href*="/watch?"]');
  if (action === 'search' || action === 'first') {
    if (!yt || location.pathname !== '/results' || new URL(location.href).searchParams.get('search_query') !== request.query || (!visible(result) && !window.ytInitialData)) return fail('WAIT_RESULTS');
    if (action === 'search') return { ok:true };
  }
  if (action === 'first' || (action === 'play' && yt && location.pathname === '/results')) {
    if (visible(result)) { result.click(); return {ok:true,selected:true}; }
    // Hidden or unrendered results pages still carry ytInitialData; take
    // the first real video id from it instead of waiting for layout.
    let videoId = null; let budget = 6000;
    const walk = (node, depth) => {
      if (videoId || !node || typeof node !== 'object' || depth > 14 || budget-- <= 0) return;
      const vr = node.videoRenderer || node.compactVideoRenderer;
      if (vr && typeof vr.videoId === 'string' && /^[\w-]{6,}$/.test(vr.videoId)) { videoId = vr.videoId; return; }
      for (const v of Object.values(node)) { walk(v, depth + 1); if (videoId || budget <= 0) return; }
    };
    walk(window.ytInitialData, 0);
    if (!videoId) return fail('NO_RESULT');
    location.assign('/watch?v=' + encodeURIComponent(videoId));
    return {ok:true,selected:true,videoId};
  }
  const media = document.querySelector('video.html5-main-video,video,audio');
  if (!media) return fail('NO_MEDIA');
  const beforeTime = media.currentTime, beforeVolume = media.volume, beforeMuted = media.muted;
  if (action === 'pause') media.pause();
  if (action === 'seek-forward') media.currentTime = Math.min((media.duration || beforeTime + 10), beforeTime + 10);
  if (action === 'seek-back') media.currentTime = Math.max(0, beforeTime - 10);
  if (action === 'volume-up') { media.muted = false; media.volume = Math.min(1, beforeVolume + 0.2); }
  if (action === 'volume-down') media.volume = Math.max(0, beforeVolume - 0.2);
  if (action === 'mute') media.muted = true;
  if (action === 'unmute') media.muted = false;
  if (action === 'play' && media.paused) {
    const p = media.play(); if (p && p.catch) p.catch(()=>{});
  }
  const ok = action === 'pause' ? media.paused
    : action === 'seek-forward' ? media.currentTime > beforeTime
    : action === 'seek-back' ? media.currentTime < beforeTime || beforeTime === 0
    : action === 'volume-up' ? media.volume > beforeVolume + 0.001
    : action === 'volume-down' ? media.volume < beforeVolume - 0.001
    : action === 'mute' ? media.muted
    : action === 'unmute' ? !media.muted
    : !media.paused && !media.ended;
  const code = ok ? null
    : action === 'volume-up' && beforeVolume >= 0.999 ? 'VOLUME_AT_MAX'
    : action === 'volume-down' && beforeVolume <= 0.001 ? 'VOLUME_AT_MIN'
    : 'MEDIA_STATE_UNCHANGED';
  return { ok, code, before:{time:beforeTime, volume:beforeVolume, muted:beforeMuted},
    after:{time:media.currentTime, volume:media.volume, muted:media.muted, paused:media.paused},
    time:media.currentTime, volume:media.volume, muted:media.muted,
    paused:media.paused, readyState:media.readyState, duration:media.duration || 0,
    ad:adShowing(), playerOnly:true };
})
